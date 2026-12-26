/* ===================== محرك المزامنة السحابية — Firebase Realtime Database فقط =====================
   - لا يوجد أي اعتماد على Firestore.
   - العنوان الوحيد المعتمد: AT_CONFIG.rtdb.databaseURL
   - كل وثيقة تُخزَّن كعقدة: حقول وصفية مسطّحة (wilaya, updatedAt, rev, ...) + حقل json يحمل الحمولة الكاملة.
     هذا يحافظ على المصفوفات الفارغة والقيم الفارغة (التي تحذفها RTDB) ويتيح الاستعلام بالولاية عبر .indexOn.
   - الاستماع اللحظي عبر onChildAdded / onChildChanged (تصل الوثائق المتغيرة فقط) مع تجميع الأحداث.
   ===================================================================================================== */
window.AT_SYNC = (() => {
  const U = window.AT_UTILS;
  const ROOT = window.AT_CONFIG.rtdb.root;
  const P = window.AT_CONFIG.paths;
  const SAVE_TIMEOUT_MS = 20000;
  const LISTEN_DEBOUNCE_MS = 200;
  const QUEUE_OP_ID = "RTDB_FLUSH";
  const LEGACY_QUEUE_OP_IDS = ["FIRESTORE_FLUSH"]; // عمليات قديمة عالقة في التخزين المحلي

  const inFlightOps = new Set();
  const seenDocMeta = new Map(); // docKey -> { updatedAt, rev, sig }
  let lastSyncTime = null;
  let lastSyncError = "";
  let isSyncing = false;
  let nationalLoaded = false;
  let unsubscribers = [];

  /* ---------- أدوات المسارات والتشفير ---------- */
  const path = (...parts) => [ROOT, ...parts].join("/");

  // مفاتيح RTDB لا تقبل . # $ [ ] / ولا محارف التحكم
  const safeKey = id => String(id ?? "").replace(/[.#$\[\]\/\u0000-\u001f\u007f]/g, "_") || "_";

  function withTimeout(promise, ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("انتهت مهلة الاتصال بقاعدة البيانات اللحظية")), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  function docSig(data) {
    let str;
    try { str = JSON.stringify(data) || ""; } catch { str = ""; }
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return `${str.length}:${h}`;
  }

  /* تحضير كتابة وثيقة داخل كائن التحديثات المتعدد المسارات (atomic multi-path update)
     replace=true  → استبدال العقدة كاملة (مثل set)
     replace=false → كتابة كل حقل على حدة (مثل set مع merge) */
  function stageDoc(updates, collection, id, meta, payload, replace) {
    const base = path(collection, safeKey(id));
    const fields = {};
    Object.entries(meta || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null) fields[k] = v;
    });
    if (payload !== undefined) fields.json = JSON.stringify(payload);
    if (replace) {
      updates[base] = fields;
      return;
    }
    Object.entries(fields).forEach(([k, v]) => { updates[`${base}/${k}`] = v; });
  }

  function unpackDoc(val) {
    if (!val || typeof val !== "object") return null;
    if (typeof val.json === "string") {
      try {
        const { json, ...meta } = val;
        return { ...JSON.parse(json), ...meta };
      } catch {
        return null;
      }
    }
    return val; // وثيقة كُتبت بصيغة أصلية (مثل تطبيقات الجوال)
  }

  /* واجهة وثائق/مجموعات متوافقة مع دوال الدمج (merge*) */
  function docSnap(id, val) {
    const data = unpackDoc(val);
    return {
      id,
      exists: () => data !== null,
      data: () => data,
      metadata: { hasPendingWrites: false }
    };
  }

  function colSnapFromDocs(docs) {
    return { empty: docs.length === 0, size: docs.length, docs, forEach: fn => docs.forEach(fn) };
  }

  async function fetchCollection(q) {
    const snap = await window.FB.get(q);
    const docs = [];
    snap.forEach(child => { docs.push(docSnap(child.key, child.val())); });
    return colSnapFromDocs(docs);
  }

  async function fetchDoc(refObj) {
    const snap = await window.FB.get(refObj);
    return docSnap(snap.key, snap.val());
  }

  function colRef(collection) {
    return window.FB.ref(window.FB.db, path(collection));
  }

  function docRef(collection, id) {
    return window.FB.ref(window.FB.db, path(collection, safeKey(id)));
  }

  function scopedCollectionQuery(collection, wilaya) {
    const r = colRef(collection);
    if (!wilaya || wilaya === "00") return r;
    return window.FB.query(r, window.FB.orderByChild("wilaya"), window.FB.equalTo(wilaya));
  }

  /* ---------- حالة الواجهة ---------- */
  function getLastSyncTime() {
    return lastSyncTime;
  }

  function isCloudLoading() {
    return isSyncing;
  }

  function getActiveScope() {
    const u = window.currentUser;
    if (!u) return { preLogin: true, isNat: false, wilaya: "00" };
    const isNat = window.AT_CONST.NATIONAL_ROLES.includes(u.role);
    return { preLogin: false, isNat, wilaya: u.wilaya || "00" };
  }

  function setCloud(ok, label = "") {
    const el = U.$("cloudStatus");
    if (!el) return;
    if (label) {
      el.textContent = label;
      return;
    }
    const dirtyCount = Number(window.state?.sessionDirty?.count || 0);
    const queueCount = window.AT_STATE.getSyncQueue().length;
    const mode = window.AT_PERMS.getSettings().syncMode || "realtime";

    if (!ok) {
      const pending = dirtyCount + queueCount;
      el.textContent = pending > 0
        ? `🟠 محلي (${pending} في الطابور)`
        : "🟠 وضع محلي (Offline-First)";
      return;
    }
    if (queueCount > 0) {
      el.textContent = `🟡 طابور إعادة المحاولة (${queueCount})`;
      return;
    }
    if (mode === "session" && dirtyCount > 0) {
      el.textContent = `🟡 جلسة محلية (${dirtyCount} بانتظار المزامنة)`;
    } else {
      el.textContent = mode === "realtime"
        ? "🟢 متزامن لحظياً"
        : "🟢 متزامن (وضع الجلسة)";
    }
  }

  function buildPlatformSummary() {
    const clubsByWilaya = {};
    const heldByWilaya = {};
    (window.state.associations || []).forEach(a => {
      clubsByWilaya[a.wilaya] = (clubsByWilaya[a.wilaya] || 0) + 1;
    });
    (window.state.archive || []).forEach(r => {
      heldByWilaya[r.wilaya] = (heldByWilaya[r.wilaya] || 0) + 1;
    });
    (window.state.results || []).filter(r => r.accredited).forEach(r => {
      if (!window.state.archive.some(arc => arc.pvId === r.id)) {
        heldByWilaya[r.wilaya] = (heldByWilaya[r.wilaya] || 0) + 1;
      }
    });
    return {
      rev: Number(window.state.meta?.rev || 1),
      updatedAt: new Date().toISOString(),
      originDevice: U.getDeviceId(),
      actor: window.currentUser?.username || "system",
      totals: {
        associations: window.state.associations.length,
        activeAssociations: window.state.associations.filter(a => a.status === "نشطة").length,
        dossiersPending: window.state.dossiers.filter(d => d.status === "PENDING").length,
        dossiersApproved: window.state.dossiers.filter(d => d.status === "APPROVED").length,
        resultsAccredited: window.state.results.filter(r => r.accredited).length,
        archiveTotal: (window.state.archive || []).length,
        appealsPending: window.state.appeals.filter(a => a.status === "PENDING").length,
        filesTotal: window.state.files.length
      },
      clubsByWilaya,
      heldByWilaya,
      settings: window.state.settings
    };
  }

  /* قبول الوثيقة الواردة: يمنع صدى كتابات هذا الجهاز وإعادة دمج وثيقة لم تتغير ويرفض الأقدم */
  function shouldAcceptDoc(docKey, data) {
    if (!data) return false;
    if (data.opId && inFlightOps.has(data.opId)) return false;
    const sig = docSig(data);
    const seen = seenDocMeta.get(docKey);
    if (seen) {
      if (seen.sig && seen.sig === sig) return false; // نفس المحتوى سبق دمجه
      const sameRev = data.rev === undefined || Number(data.rev) === Number(seen.rev);
      if (data.originDevice === U.getDeviceId() && data.updatedAt === seen.updatedAt && sameRev) return false; // صدى كتابة محلية
      if (!window.AT_STATE.isNewerRecord(data.updatedAt, seen.updatedAt, data.rev, seen.rev)) return false;
    }
    seenDocMeta.set(docKey, { updatedAt: data.updatedAt || "", rev: Number(data.rev || 0), sig });
    return true;
  }

  /* ---------- الكتابة ---------- */
  async function flushSessionChanges(forceAll = false) {
    if (!window.FB) {
      setCloud(false);
      return false;
    }
    const dirty = window.state.sessionDirty || window.AT_STATE.emptyDirty();
    if (!forceAll && Number(dirty.count || 0) === 0) {
      setCloud(true);
      return true;
    }

    const opId = U.uid("OP");
    inFlightOps.add(opId);

    try {
      const updates = {};
      const nowIso = new Date().toISOString();
      const myDevice = U.getDeviceId();
      const nextRev = Number(window.state.meta?.rev || 0) + 1;
      const common = { updatedAt: nowIso, rev: nextRev, originDevice: myDevice, opId };

      window.state.meta = {
        schemaVersion: window.AT_STATE.SCHEMA_VERSION,
        rev: nextRev,
        updatedAt: nowIso,
        originDevice: myDevice,
        actor: window.currentUser?.username || "system"
      };

      // مسح شامل نظيف للنماذج التجريبية: يحذف العقد السابقة قبل إعادة كتابة الحالة الجديدة.
      if (forceAll) {
        updates[path(P.clubs)] = {};
        updates[path(P.dossiers)] = {};
        updates[path(P.files)] = {};
        updates[path(P.archive)] = {};
        updates[path(P.fieldReports)] = {};
        updates[path(P.governance)] = {};
      }

      // 1) الجمعيات المتأثرة + المحذوفة (سجل حذف بالولاية لاستقبال المستمعين المقيّدين)
      const affectedClubIds = forceAll
        ? window.state.associations.map(a => a.id)
        : Array.from(new Set([
            ...(dirty.clubs || []),
            ...(dirty.deletedClubs || []),
            ...window.state.dossiers.filter(d => (dirty.dossiers || []).includes(d.id)).map(d => d.assocId)
          ]));

      const existingClubIds = new Set(window.state.associations.map(a => a.id));
      affectedClubIds.forEach(cid => {
        const club = window.state.associations.find(a => a.id === cid);
        seenDocMeta.set(`club:${cid}`, { updatedAt: nowIso, rev: nextRev });

        if (!club || !existingClubIds.has(cid)) {
          // سجل حذف: يُحدَّث على مستوى الحقول ليحتفظ بولاية الجمعية الأصلية (حتى يستقبله المستمعون المقيّدون بالولاية)
          const oldClub = window.state.associations.find(a => a.id === cid);
          stageDoc(updates, P.clubs, cid, {
            clubId: cid,
            wilaya: oldClub?.wilaya || window.currentUser?.wilaya || dirty.wilayas?.[0] || "00",
            deleted: true,
            ...common
          }, undefined, false);
          updates[`${path(P.clubs, safeKey(cid))}/json`] = null;
          return;
        }

        const clubDossiers = window.state.dossiers.filter(d => d.assocId === cid);
        const clubCandidates = window.state.candidates.filter(c => c.assocId === cid);
        const clubAppeals = window.state.appeals.filter(p => p.assocId === cid);
        const clubResults = window.state.results.filter(r => r.assocId === cid);

        stageDoc(updates, P.clubs, cid, {
          clubId: club.id, wilaya: club.wilaya, status: club.status, ...common
        }, {
          club,
          dossiers: clubDossiers,
          candidates: clubCandidates,
          appeals: clubAppeals,
          results: clubResults
        }, true);

        clubDossiers.forEach(d => {
          stageDoc(updates, P.dossiers, d.id, {
            dossierId: d.id,
            assocId: d.assocId,
            wilaya: d.wilaya,
            status: d.status,
            type: d.type,
            submittedAt: d.submittedAt,
            updatedAt: nowIso
          }, undefined, false);
        });
      });

      // 2) الحوكمة والإعدادات ومصفوفة الصلاحيات
      if (forceAll || dirty.governance || (dirty.wilayas || []).length) {
        const scopeWilayas = forceAll ? ["00"] : (dirty.wilayas?.length ? dirty.wilayas : [window.currentUser?.wilaya || "00"]);
        scopeWilayas.forEach(w => {
          const isNatScope = !w || w === "00";
          const govDocId = isNatScope ? "national_summary" : `wilaya_${w}`;
          seenDocMeta.set(`gov:${govDocId}`, { updatedAt: nowIso, rev: nextRev });

          stageDoc(updates, P.governance, govDocId, {
            scope: govDocId, wilaya: w || "00", ...common
          }, {
            accounts: isNatScope ? window.state.accounts : window.state.accounts.filter(a => a.wilaya === w),
            entities: isNatScope ? window.state.entities : window.state.entities.filter(e => e.wilaya === w),
            directorates: isNatScope ? window.state.directorates : window.state.directorates.filter(d => d.wilaya === w),
            representatives: isNatScope ? window.state.representatives : window.state.representatives.filter(r => r.wilaya === w),
            notifications: window.state.notifications.slice(0, 150),
            settings: window.state.settings,
            permissions: window.state.permissions
          }, false);
        });
      }

      // 3) الملفات: بيانات وصفية فقط (dataBase64 لا يُرفع إطلاقاً)
      if (forceAll || dirty.files) {
        window.state.files.slice(0, 80).forEach(f => {
          const { dataBase64, ...cleanMeta } = f;
          seenDocMeta.set(`file:${safeKey(f.id)}`, { updatedAt: nowIso, rev: nextRev });
          stageDoc(updates, P.files, f.id, {
            fileId: f.id,
            wilaya: f.wilaya || "00",
            assocId: f.assocId || "",
            deleted: Boolean(f.deleted),
            ...common
          }, { file: cleanMeta }, false);
        });
      }

      // 4) الأرشيف الدائم
      if (forceAll || dirty.archive) {
        (window.state.archive || []).slice(0, 120).forEach(arc => {
          seenDocMeta.set(`arc:${arc.id}`, { updatedAt: nowIso, rev: nextRev });
          stageDoc(updates, P.archive, arc.id, {
            id: arc.id, wilaya: arc.wilaya, updatedAt: nowIso, originDevice: myDevice, opId
          }, arc, false);
        });
      }

      // 5) السجل الرقمي (مقسّم حسب الولاية والشهر)
      if (forceAll || dirty.audit) {
        const w = window.currentUser?.wilaya || "00";
        const ym = new Date().toISOString().slice(0, 7).replace("-", "");
        stageDoc(updates, P.audit, `logs_${w}_${ym}`, {
          wilaya: w, updatedAt: nowIso
        }, {
          logs: window.state.auditLogs.filter(l => w === "00" || l.wilaya === w).slice(0, 60)
        }, false);
      }

      // 6) ملخص المنصة الخفيف
      const statePath = path(P.portalState);
      updates[`${statePath}/json`] = JSON.stringify({ summary: buildPlatformSummary() });
      updates[`${statePath}/rev`] = nextRev;
      updates[`${statePath}/updatedAt`] = nowIso;
      updates[`${statePath}/originDevice`] = myDevice;

      await withTimeout(window.FB.update(window.FB.ref(window.FB.db), updates), SAVE_TIMEOUT_MS);

      window.state.sessionDirty = window.AT_STATE.emptyDirty();
      window.AT_STATE.dequeueSyncOp(QUEUE_OP_ID);
      LEGACY_QUEUE_OP_IDS.forEach(id => window.AT_STATE.dequeueSyncOp(id));
      window.AT_STATE.persistLocal();
      lastSyncTime = new Date().toLocaleTimeString("fr-DZ");
      lastSyncError = "";
      setCloud(true);
      window.AT_STATE.emit("sync:status", { ok: true, lastSyncTime });
      return true;
    } catch (err) {
      lastSyncError = err?.message || "تعذّر الحفظ في قاعدة البيانات اللحظية";
      console.warn("تعذرت المزامنة السحابية:", err);
      window.AT_STATE.enqueueSyncOp({
        id: QUEUE_OP_ID,
        kind: "RTDB_UPDATE",
        label: `دفعة تعديلات سحابية (${dirty.count || 1})`,
        lastError: lastSyncError
      });
      setCloud(false);
      window.AT_STATE.emit("sync:status", { ok: false, error: lastSyncError });
      return false;
    } finally {
      setTimeout(() => { inFlightOps.delete(opId); }, 1500);
    }
  }

  /* ---------- الدمج (قراءة) ---------- */
  function mergeClubSnapshot(clubsSnap) {
    if (!clubsSnap || clubsSnap.empty) return false;
    let changed = false;
    const dirtyIds = new Set(window.state.sessionDirty?.clubs || []);
    const deletedDirtyIds = new Set(window.state.sessionDirty?.deletedClubs || []);
    const clubMap = new Map(window.state.associations.map(a => [a.id, a]));
    const dossierMap = new Map(window.state.dossiers.map(d => [d.id, d]));
    const candMap = new Map(window.state.candidates.map(c => [c.id, c]));
    const appealMap = new Map(window.state.appeals.map(p => [p.id, p]));
    const resMap = new Map(window.state.results.map(r => [r.id, r]));
    const deletedIds = new Set();

    clubsSnap.forEach(docSnapItem => {
      const data = docSnapItem.data();
      const docKey = `club:${data?.clubId || docSnapItem.id}`;
      const assocId = data?.club?.id || data?.clubId || docSnapItem.id;
      if (dirtyIds.has(assocId) || deletedDirtyIds.has(assocId)) return;
      if (!shouldAcceptDoc(docKey, data)) return;

      changed = true;
      if (data.deleted && data.clubId) {
        clubMap.delete(data.clubId);
        deletedIds.add(data.clubId);
        return;
      }
      if (data.club && data.club.id) {
        const localClub = clubMap.get(data.club.id);
        if (!localClub || window.AT_STATE.isNewerRecord(data.updatedAt, localClub.updatedAt, data.rev)) {
          clubMap.set(data.club.id, { ...data.club, updatedAt: data.updatedAt || data.club.updatedAt });
        }
      }
      if (assocId) {
        // استبدال المصفوفات التابعة للجمعية، لا دمجها فقط؛ حتى لا يبقى ترشح أو طعن محذوف محلياً.
        if (Array.isArray(data.dossiers)) {
          [...dossierMap.values()].forEach(d => { if (d.assocId === assocId) dossierMap.delete(d.id); });
          data.dossiers.forEach(d => d?.id && dossierMap.set(d.id, d));
        }
        if (Array.isArray(data.candidates)) {
          [...candMap.values()].forEach(c => { if (c.assocId === assocId) candMap.delete(c.id); });
          data.candidates.forEach(c => c?.id && candMap.set(c.id, c));
        }
        if (Array.isArray(data.appeals)) {
          [...appealMap.values()].forEach(p => { if (p.assocId === assocId) appealMap.delete(p.id); });
          data.appeals.forEach(p => p?.id && appealMap.set(p.id, p));
        }
        if (Array.isArray(data.results)) {
          [...resMap.values()].forEach(r => { if (r.assocId === assocId) resMap.delete(r.id); });
          data.results.forEach(r => r?.id && resMap.set(r.id, r));
        }
      }
    });

    if (!changed) return false;
    window.state.associations = Array.from(clubMap.values());
    window.state.dossiers = Array.from(dossierMap.values()).filter(d => !deletedIds.has(d.assocId));
    window.state.candidates = Array.from(candMap.values()).filter(c => !deletedIds.has(c.assocId));
    window.state.appeals = Array.from(appealMap.values()).filter(p => !deletedIds.has(p.assocId));
    window.state.results = Array.from(resMap.values()).filter(r => !deletedIds.has(r.assocId));
    return true;
  }

  function mergeGovDocs(docSnapshots) {
    if (window.state.sessionDirty?.governance) return false;
    let changed = false;
    const repMap = new Map(window.state.representatives.map(r => [r.id, r]));
    const accMap = new Map(window.state.accounts.map(a => [a.username, a]));
    const entMap = new Map(window.state.entities.map(e => [e.id, e]));
    const nMap = new Map(window.state.notifications.map(n => [n.id, n]));

    docSnapshots.forEach(docSnapItem => {
      if (!docSnapItem || !docSnapItem.exists?.()) return;
      const g = docSnapItem.data();
      if (!shouldAcceptDoc(`gov:${docSnapItem.id}`, g)) return;
      changed = true;
      if (Array.isArray(g.accounts)) g.accounts.forEach(a => a?.username && accMap.set(a.username, a));
      if (Array.isArray(g.entities)) g.entities.forEach(e => e?.id && entMap.set(e.id, e));
      if (Array.isArray(g.representatives)) g.representatives.forEach(r => r?.id && repMap.set(r.id, r));
      if (Array.isArray(g.notifications)) g.notifications.forEach(n => n?.id && nMap.set(n.id, n));
      if (g.scope === "national_summary") {
        if (g.settings) window.state.settings = { ...window.state.settings, ...g.settings };
        if (g.permissions) window.state.permissions = { ...window.state.permissions, ...g.permissions };
      }
    });

    repMap.forEach(rep => {
      if (!rep || rep.status !== "PENDING") return;
      const noticeId = `NOTICE-${rep.id}`;
      if (nMap.has(noticeId)) return;
      nMap.set(noticeId, {
        id: noticeId,
        repId: rep.id,
        title: "طلب تسجيل ممثل مديرية جديد",
        body: `${rep.fullName || "ممثل جديد"} — ${rep.grade || "ممثل مديرية"} — الولاية ${rep.wilaya || ""}. يرجى مراجعة الطلب في إطار ممثلي المديرية.`,
        target: `ROLE:DJS-BUREAU:W:${rep.wilaya || "00"}`,
        sentAt: rep.submittedAt || new Date().toISOString(),
        by: "تطبيق ممثل المديرية"
      });
      changed = true;
    });

    if (!changed) return false;
    window.state.accounts = Array.from(accMap.values());
    window.state.entities = Array.from(entMap.values());
    window.state.representatives = Array.from(repMap.values());
    window.state.notifications = Array.from(nMap.values()).slice(0, 150);
    return true;
  }

  function mergeFilesSnapshot(filesSnap) {
    if (!filesSnap || filesSnap.empty) return false;
    if (window.state.sessionDirty?.files) return false;
    let changed = false;
    const fMap = new Map(window.state.files.map(f => [f.id, f]));
    filesSnap.forEach(docSnapItem => {
      const fd = docSnapItem.data();
      const fid = fd?.fileId || fd?.file?.id || docSnapItem.id;
      if (!shouldAcceptDoc(`file:${docSnapItem.id}`, fd)) return;
      if (fd.deleted) {
        if (fMap.delete(fid)) changed = true;
        return;
      }
      if (fd.file && fd.file.id) {
        const localF = fMap.get(fd.file.id);
        if (!localF || window.AT_STATE.isNewerRecord(fd.updatedAt, localF.updatedAt, fd.rev)) {
          fMap.set(fd.file.id, { ...fd.file, updatedAt: fd.updatedAt || fd.file.updatedAt });
          changed = true;
        }
      }
    });
    if (changed) window.state.files = Array.from(fMap.values());
    return changed;
  }

  function mergeArchiveSnapshot(archiveSnap) {
    if (!archiveSnap || archiveSnap.empty) return false;
    if (window.state.sessionDirty?.archive) return false;
    let changed = false;
    const arcMap = new Map((window.state.archive || []).map(x => [x.id, x]));
    archiveSnap.forEach(docSnapItem => {
      const ad = docSnapItem.data();
      if (ad?.deleted) {
        if (arcMap.delete(ad.id || docSnapItem.id)) changed = true;
        return;
      }
      if (ad?.id && shouldAcceptDoc(`arc:${ad.id}`, ad)) {
        // حقلا المزامنة الداخليان لا يُحفظان داخل سجل الأرشيف المحلي
        const { opId, originDevice, ...record } = ad;
        arcMap.set(ad.id, record);
        changed = true;
      }
    });
    if (changed) window.state.archive = Array.from(arcMap.values());
    return changed;
  }

  function mergeFieldReports(reportsSnap) {
    if (!reportsSnap || reportsSnap.empty) return false;
    let changed = false;
    const results = new Map(window.state.results.map(r => [r.id, r]));
    const dossiers = new Map(window.state.dossiers.map(d => [d.id, d]));
    const fieldReportsMap = new Map((window.state.fieldReports || []).map(r => [r.id, r]));

    reportsSnap.forEach(docSnapItem => {
      const report = docSnapItem.data();
      if (!report?.id || !report.assocId || !shouldAcceptDoc(`field-report:${docSnapItem.id}`, report)) return;

      const normalized = {
        ...report,
        source: "APP",
        accredited: false,
        documentKind: report.documentKind || (report.isCancelledForQuorum ? "NO_QUORUM" : "PV"),
        place: report.place || report.reportData?.place || "",
        presentCount: Number(report.presentCount ?? report.reportData?.presentCount ?? 0),
        quorumRequired: Number(report.quorumRequired ?? report.reportData?.quorumRequired ?? 0),
        updatedAt: report.updatedAt || report.submittedAt
      };
      fieldReportsMap.set(report.id, normalized);

      const existing = results.get(report.id);
      if (!existing || !existing.accredited) results.set(report.id, normalized);

      const dossier = dossiers.get(report.dossierId);
      if (dossier && report.dossierStatus) {
        dossiers.set(dossier.id, {
          ...dossier,
          status: report.dossierStatus,
          secondConvocationDate: report.secondConvocationDate || dossier.secondConvocationDate
        });
      }
      changed = true;
    });

    if (changed) {
      window.state.fieldReports = Array.from(fieldReportsMap.values());
      window.state.results = Array.from(results.values());
      window.state.dossiers = Array.from(dossiers.values());
    }
    return changed;
  }

  /* ---------- القراءة الأولية ---------- */
  async function pullFromCloudOnStartup() {
    if (!window.FB) {
      setCloud(false);
      return false;
    }

    const scope = getActiveScope();
    isSyncing = true;
    setCloud(true, "🔄 جارٍ المزامنة مع السحابة...");
    window.AT_STATE.emit("sync:loading", true);

    try {
      if (Number(window.state.sessionDirty?.count || 0) > 0) {
        await flushSessionChanges(false);
      }

      const stateDoc = await withTimeout(fetchDoc(window.FB.stateRef), SAVE_TIMEOUT_MS);
      const stateData = stateDoc.exists() ? stateDoc.data() : null;
      if (stateData?.summary) {
        const sum = stateData.summary;
        window.state.cloudSummary = sum;
        if (sum.rev) window.state.meta.rev = Math.max(Number(window.state.meta.rev || 1), Number(sum.rev));
        if (sum.settings) window.state.settings = { ...window.state.settings, ...sum.settings };
      }

      if (scope.preLogin) {
        const govSnap = await withTimeout(fetchCollection(colRef(P.governance)), SAVE_TIMEOUT_MS);
        mergeGovDocs(govSnap.docs || []);
        if (!stateData && govSnap.empty) {
          await flushSessionChanges(true);
        }
      } else if (scope.isNat) {
        const [clubsSnap, govSnap, filesSnap, archiveSnap, reportsSnap] = await withTimeout(Promise.all([
          fetchCollection(colRef(P.clubs)),
          fetchCollection(colRef(P.governance)),
          fetchCollection(colRef(P.files)),
          fetchCollection(colRef(P.archive)),
          fetchCollection(colRef(P.fieldReports))
        ]), SAVE_TIMEOUT_MS);
        mergeClubSnapshot(clubsSnap);
        mergeGovDocs(govSnap.docs || []);
        mergeFilesSnapshot(filesSnap);
        mergeArchiveSnapshot(archiveSnap);
        mergeFieldReports(reportsSnap);
        nationalLoaded = true;
      } else {
        const w = scope.wilaya;
        const [clubsSnap, natGovDoc, wGovDoc, filesSnap, archiveSnap, reportsSnap] = await withTimeout(Promise.all([
          fetchCollection(scopedCollectionQuery(P.clubs, w)),
          fetchDoc(docRef(P.governance, "national_summary")),
          fetchDoc(docRef(P.governance, `wilaya_${w}`)),
          fetchCollection(scopedCollectionQuery(P.files, w)),
          fetchCollection(scopedCollectionQuery(P.archive, w)),
          fetchCollection(scopedCollectionQuery(P.fieldReports, w))
        ]), SAVE_TIMEOUT_MS);
        mergeClubSnapshot(clubsSnap);
        mergeGovDocs([natGovDoc, wGovDoc]);
        mergeFilesSnapshot(filesSnap);
        mergeArchiveSnapshot(archiveSnap);
        mergeFieldReports(reportsSnap);
      }

      window.AT_STATE.persistLocal();
      lastSyncTime = new Date().toLocaleTimeString("fr-DZ");
      lastSyncError = "";
      isSyncing = false;
      setCloud(true);
      window.AT_STATE.emit("sync:loading", false);
      window.AT_STATE.emit("state:changed", { source: "remote" });
      return true;
    } catch (e) {
      lastSyncError = e?.message || "فشلت المزامنة الأولية";
      console.warn("فشلت المزامنة الأولية:", e);
      isSyncing = false;
      setCloud(false);
      window.AT_STATE.emit("sync:loading", false);
      return false;
    }
  }

  async function loadNationalOverviewData() {
    if (!window.FB || nationalLoaded) return false;
    try {
      const [clubsSnap, archiveSnap] = await withTimeout(Promise.all([
        fetchCollection(colRef(P.clubs)),
        fetchCollection(colRef(P.archive))
      ]), SAVE_TIMEOUT_MS);
      mergeClubSnapshot(clubsSnap);
      mergeArchiveSnapshot(archiveSnap);
      nationalLoaded = true;
      window.AT_STATE.persistLocal();
      window.AT_STATE.emit("state:changed", { source: "remote" });
      return true;
    } catch {
      return false;
    }
  }

  /* ---------- الاستماع اللحظي ---------- */
  function stopListeners() {
    unsubscribers.forEach(fn => { try { fn(); } catch {} });
    unsubscribers = [];
    nationalLoaded = false;
  }

  function attachRealtimeListeners() {
    stopListeners();
    if (!window.FB) return;
    const mode = window.AT_PERMS.getSettings().syncMode || "realtime";
    if (mode !== "realtime") return;

    const scope = getActiveScope();
    if (scope.preLogin) return;

    const onRemoteChange = () => {
      lastSyncTime = new Date().toLocaleTimeString("fr-DZ");
      window.AT_STATE.persistLocal();
      setCloud(true);
      window.AT_STATE.emit("state:changed", { source: "remote" });
    };

    const onListenError = err => {
      lastSyncError = err?.message || "تعذّر الاستماع للتغييرات اللحظية";
      console.warn("خطأ في المستمع اللحظي:", err);
      setCloud(false);
    };

    // مجموعة: تصل الوثائق المتغيرة فقط، وتُجمَّع الأحداث المتقاربة في دفعة واحدة
    const listenCollection = (queryRef, mergeFn) => {
      let pending = new Map();
      let timer = null;
      const flush = () => {
        timer = null;
        const docs = Array.from(pending.values());
        pending = new Map();
        if (docs.length && mergeFn(colSnapFromDocs(docs))) onRemoteChange();
      };
      const handler = child => {
        pending.set(child.key, docSnap(child.key, child.val()));
        if (!timer) timer = setTimeout(flush, LISTEN_DEBOUNCE_MS);
      };
      const removalHandler = child => {
        const tombstone = docSnap(child.key, {
          clubId: child.key,
          fileId: child.key,
          id: child.key,
          deleted: true,
          updatedAt: new Date().toISOString()
        });
        pending.set(child.key, tombstone);
        if (!timer) timer = setTimeout(flush, LISTEN_DEBOUNCE_MS);
      };
      unsubscribers.push(
        window.FB.onChildAdded(queryRef, handler, onListenError),
        window.FB.onChildChanged(queryRef, handler, onListenError),
        window.FB.onChildRemoved(queryRef, removalHandler, onListenError),
        () => { if (timer) clearTimeout(timer); }
      );
    };

    // وثيقة منفردة
    const listenDoc = (refObj, mergeFn) => {
      unsubscribers.push(
        window.FB.onValue(refObj, snap => {
          if (!snap.exists()) return;
          if (mergeFn(docSnap(snap.key, snap.val()))) onRemoteChange();
        }, onListenError)
      );
    };

    try {
      listenDoc(window.FB.stateRef, d => {
        const sum = d.data()?.summary;
        if (!sum || sum.originDevice === U.getDeviceId()) return false;
        window.state.cloudSummary = sum;
        if (sum.settings) window.state.settings = { ...window.state.settings, ...sum.settings };
        return true;
      });

      if (scope.isNat) {
        listenCollection(colRef(P.clubs), mergeClubSnapshot);
        listenCollection(colRef(P.governance), snap => mergeGovDocs(snap.docs || []));
        listenCollection(colRef(P.files), mergeFilesSnapshot);
        listenCollection(colRef(P.archive), mergeArchiveSnapshot);
        listenCollection(colRef(P.fieldReports), mergeFieldReports);
      } else {
        const w = scope.wilaya;
        listenCollection(scopedCollectionQuery(P.clubs, w), mergeClubSnapshot);
        listenDoc(docRef(P.governance, "national_summary"), d => mergeGovDocs([d]));
        listenDoc(docRef(P.governance, `wilaya_${w}`), d => mergeGovDocs([d]));
        listenCollection(scopedCollectionQuery(P.files, w), mergeFilesSnapshot);
        listenCollection(scopedCollectionQuery(P.archive, w), mergeArchiveSnapshot);
        listenCollection(scopedCollectionQuery(P.fieldReports, w), mergeFieldReports);
      }
    } catch (e) {
      console.warn("تعذر تشغيل المستمع اللحظي لقاعدة البيانات:", e);
    }
  }

  async function onSessionOpened() {
    await pullFromCloudOnStartup();
    attachRealtimeListeners();
  }

  function startRealtime() {
    if (startRealtime.started) return;
    startRealtime.started = true;
    pullFromCloudOnStartup().then(() => attachRealtimeListeners());
  }

  async function retrySyncQueue() {
    window.UI?.toast?.("جارٍ إعادة محاولة مزامنة الطابور العالق…");
    const dbOk = await flushSessionChanges(false);
    const mailRes = window.AT_MAIL?.retryPendingFiles
      ? await window.AT_MAIL.retryPendingFiles()
      : { total: 0, succeeded: 0 };

    const noticeOps = window.AT_STATE.getSyncQueue().filter(x => x.kind === "EMAIL_NOTICE" && x.payload);
    let noticesOk = 0;
    for (const op of noticeOps) {
      const r = await window.AT_MAIL.postNotice(op.payload, op.id, true);
      if (r.ok && r.confirmed) {
        window.AT_STATE.dequeueSyncOp(op.id);
        noticesOk++;
      }
    }

    setCloud(Boolean(window.FB && dbOk));
    window.App?.render?.();
    const msg = `قاعدة البيانات: ${dbOk ? "متزامنة" : "معلّقة"} | الملفات: ${mailRes.succeeded}/${mailRes.total} | البريد: ${noticesOk}/${noticeOps.length}`;
    window.UI?.toast?.(msg, dbOk && mailRes.succeeded === mailRes.total ? "ok" : "warn");
  }

  function openSyncQueueModal() {
    const queue = window.AT_STATE.getSyncQueue();
    const dirtyCount = Number(window.state?.sessionDirty?.count || 0);
    const mode = window.AT_PERMS.getSettings().syncMode || "realtime";
    const scope = getActiveScope();

    const rows = queue.map(q => `<tr>
      <td><b>${U.esc(q.label)}</b><div class="small muted">${U.esc(q.kind)}</div></td>
      <td class="small">${U.esc(q.lastError || "—")}</td>
      <td>${Number(q.retries || 1)}</td>
      <td class="small">${U.esc((q.updatedAt || "").replace("T", " ").slice(0, 19))}</td>
    </tr>`);

    window.UI.openModal(
      "حالة المزامنة وطابور العمليات",
      `<div class="cards" style="margin-bottom:12px">
        <div class="stat"><b>${window.FB ? "متصل" : "محلي"}</b><span>Realtime Database</span></div>
        <div class="stat blue"><b>${mode === "realtime" ? "لحظية" : "جلسة"}</b><span>نمط المزامنة</span></div>
        <div class="stat ${dirtyCount ? "warn" : ""}"><b>${dirtyCount}</b><span>تعديلات غير مرفوعة</span></div>
        <div class="stat ${queue.length ? "dang" : ""}"><b>${queue.length}</b><span>عمليات بانتظار الإعادة</span></div>
      </div>
      <div class="alert alert-info">
        <b>نطاق الاستعلام الفعّال:</b> ${scope.isNat ? "الوطن كامل (صلاحية وطنية)" : `مقيّد بولاية ${U.esc(U.wName(scope.wilaya))}`}<br>
        <b>آخر مزامنة ناجحة:</b> ${U.esc(lastSyncTime || "لم تتم بعد")}
        ${lastSyncError ? `<br><span style="color:var(--danger)"><b>آخر خطأ:</b> ${U.esc(lastSyncError)}</span>` : ""}
      </div>
      ${window.UI.table(["العملية / الملف", "تفاصيل الخطأ", "المحاولات", "آخر محاولة"], rows, "طابور إعادة المحاولة فارغ — جميع العمليات متزامنة.")}
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" onclick="AT_SYNC.retrySyncQueue()"><i class="fas fa-rotate"></i> إعادة محاولة المزامنة الآن</button>
        <button type="button" class="btn" onclick="UI.closeModal()">إغلاق</button>
      </div>`,
      true
    );
  }

  return {
    getLastSyncTime,
    isCloudLoading,
    setCloud,
    flushSessionChanges,
    pullFromCloudOnStartup,
    loadNationalOverviewData,
    attachRealtimeListeners,
    stopListeners,
    onSessionOpened,
    startRealtime,
    retrySyncQueue,
    openSyncQueueModal
  };
})();
