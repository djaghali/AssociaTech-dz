/* ===================== محرك المزامنة السحابية Firebase Realtime Database (مقيّد بالولاية + حل التعارضات) ===================== */
window.AT_SYNC = (() => {
  const U = window.AT_UTILS;
  const COLS = window.AT_CONFIG?.collections || {
    clubs: "associatech_dz_clubs",
    dossiers: "associatech_dz_dossiers",
    governance: "associatech_dz_governance",
    files: "associatech_dz_files",
    archive: "associatech_dz_archive",
    audit: "associatech_dz_audit",
    fieldReports: "associatech_dz_field_reports"
  };

  const DEFAULT_FB_DB_URL = "https://associatech-dz-djf-default-rtdb.europe-west1.firebasedatabase.app/";
  const STATE_PATH = window.AT_CONFIG?.statePath || "associatech_dz/portal_state";

  const inFlightOps = new Set();
  const seenDocMeta = new Map(); // docKey -> { updatedAt, rev }
  let lastSyncTime = null;
  let lastSyncError = "";
  let isSyncing = false;
  let overviewRequest = null, overviewExpiry = 0;
  let unsubscribers = [];

  function sanitizeKey(raw, fallback = "item") {
    const cleaned = String(raw ?? "")
      .trim()
      .replace(/[.#$/[\]]/g, "_")
      .replace(/\s+/g, "_");
    return cleaned || fallback;
  }

  function sanitizePayloadForRtdb(val, depth = 0) {
    if (val === undefined || typeof val === "function" || typeof val === "symbol") {
      return null;
    }
    if (val === null || typeof val !== "object") {
      return val;
    }
    if (depth > 25) return null;

    if (Array.isArray(val)) {
      return val.map(item => sanitizePayloadForRtdb(item, depth + 1));
    }

    const out = {};
    Object.keys(val).forEach((k, idx) => {
      const safeKey = sanitizeKey(k, `key_${idx}`);
      const nextVal = k==="name" && val.labelBox ? "عضو" : sanitizePayloadForRtdb(val[k], depth + 1);
      if (nextVal !== undefined) {
        out[safeKey] = nextVal;
      }
    });
    return out;
  }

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

  function scopedCollectionRef(colName, wilaya) {
    const safeCol = sanitizeKey(colName, "col");
    const nodeRef = window.FB.ref(window.FB.db, safeCol);
    if (!wilaya || wilaya === "00" || typeof window.FB.query !== "function") return nodeRef;
    return window.FB.query(nodeRef, window.FB.orderByChild("wilaya"), window.FB.equalTo(String(wilaya)));
  }

  function getDataSyncQueue() {
    return window.AT_STATE.getSyncQueue().filter(op => op.kind !== "EMAIL_NOTICE");
  }

  function getNoticeQueue() {
    return window.AT_STATE.getSyncQueue().filter(op => op.kind === "EMAIL_NOTICE");
  }

  function setCloud(ok, label = "") {
    const el = U.$("cloudStatus");
    if (!el) return;
    if (label) {
      el.textContent = label;
      return;
    }
    const dirtyCount = Number(window.state?.sessionDirty?.count || 0);
    const queueCount = getDataSyncQueue().length;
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
      const wKey = sanitizeKey(a.wilaya || "00", "00");
      clubsByWilaya[wKey] = (clubsByWilaya[wKey] || 0) + 1;
    });
    (window.state.archive || []).forEach(r => {
      const wKey = sanitizeKey(r.wilaya || "00", "00");
      heldByWilaya[wKey] = (heldByWilaya[wKey] || 0) + 1;
    });
    (window.state.results || []).filter(r => r.accredited).forEach(r => {
      if (!window.state.archive.some(arc => arc.pvId === r.id)) {
        const wKey = sanitizeKey(r.wilaya || "00", "00");
        heldByWilaya[wKey] = (heldByWilaya[wKey] || 0) + 1;
      }
    });
    return sanitizePayloadForRtdb({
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
      settings: window.AT_PERMS.withoutBridgeSecrets(window.state.settings)
    });
  }

  function shouldAcceptDoc(docKey, data) {
    if (!data) return false;
    const myDevice = U.getDeviceId();
    if (data.opId && inFlightOps.has(data.opId)) return false;
    const seen = seenDocMeta.get(docKey);
    if (data.originDevice === myDevice && seen && !window.AT_STATE.isNewerRecord(data.updatedAt, seen.updatedAt, data.rev, seen.rev)) {
      return false;
    }
    if (seen && !window.AT_STATE.isNewerRecord(data.updatedAt, seen.updatedAt, data.rev, seen.rev)) {
      return false;
    }
    seenDocMeta.set(docKey, { updatedAt: data.updatedAt || "", rev: Number(data.rev || 0) });
    return true;
  }

  async function flushSessionChanges(forceAll = false) {
    if (!window.FB) {
      setCloud(false);
      return false;
    }
    const dirty = window.AT_STATE.normalizeDirty(window.state.sessionDirty);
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

      window.state.meta = {
        ...window.state.meta, // retain the local model label and backup reference
        schemaVersion: window.AT_STATE.SCHEMA_VERSION,
        rev: nextRev,
        updatedAt: nowIso,
        originDevice: myDevice,
        actor: window.currentUser?.username || "system"
      };

      // 1) الجمعيات المتأثرة + المحذوفة
      const affectedClubIds = forceAll
        ? window.state.associations.map(a => a.id)
        : Array.from(new Set([
            ...(dirty.clubs || []),
            ...(dirty.deletedClubs || []),
            ...window.state.dossiers.filter(d => (dirty.dossiers || []).includes(d.id)).map(d => d.assocId)
          ]));

      const existingClubIds = new Set(window.state.associations.map(a => a.id));
      affectedClubIds.forEach(cid => {
        const safeCid = sanitizeKey(cid, "club_unknown");
        const docKey = `club:${safeCid}`;
        seenDocMeta.set(docKey, { updatedAt: nowIso, rev: nextRev });

        const club = window.state.associations.find(a => a.id === cid);
        if (!club || !existingClubIds.has(cid)) {
          const wFallback = window.currentUser?.wilaya || (dirty.wilayas && dirty.wilayas[0]) || "00";
          updates[`${COLS.clubs}/${safeCid}`] = sanitizePayloadForRtdb({
            clubId: cid,
            wilaya: wFallback,
            deleted: true,
            updatedAt: nowIso,
            rev: nextRev,
            originDevice: myDevice,
            opId
          });
          return;
        }

        const clubDossiers = window.state.dossiers.filter(d => d.assocId === cid);
        const clubCandidates = window.state.candidates.filter(c => c.assocId === cid);
        const clubAppeals = window.state.appeals.filter(p => p.assocId === cid);
        const clubResults = window.state.results.filter(r => r.assocId === cid);

        updates[`${COLS.clubs}/${safeCid}`] = sanitizePayloadForRtdb({
          clubId: club.id,
          wilaya: club.wilaya,
          status: club.status,
          club,
          dossiers: clubDossiers,
          candidates: clubCandidates,
          appeals: clubAppeals,
          results: clubResults,
          updatedAt: nowIso,
          rev: nextRev,
          originDevice: myDevice,
          opId
        });

        clubDossiers.forEach(d => {
          const safeDid = sanitizeKey(d.id, "dossier");
          updates[`${COLS.dossiers}/${safeDid}`] = sanitizePayloadForRtdb({
            dossierId: d.id,
            assocId: d.assocId,
            wilaya: d.wilaya,
            status: d.status,
            type: d.type,
            assemblyNumber:d.assemblyNumber||"",fiscalYear:d.fiscalYear||"",fiscalPeriod:d.fiscalPeriod||"",
            inspectionVisa:d.inspectionVisa||"",approvedReportId:d.approvedReportId||"",approvedArchiveId:d.approvedArchiveId||"",
            submittedAt: d.submittedAt,
            updatedAt: nowIso
          });
        });
      });

      // 2) الحوكمة والإعدادات ومصفوفة الصلاحيات
      if (forceAll || dirty.governance || (dirty.wilayas || []).length) {
        const scopeWilayas = forceAll ? ["00"] : (dirty.wilayas?.length ? dirty.wilayas : [window.currentUser?.wilaya || "00"]);
        scopeWilayas.forEach(w => {
          const isNatScope = !w || w === "00";
          const safeW = sanitizeKey(w || "00", "00");
          const govDocId = isNatScope ? "national_summary" : `wilaya_${safeW}`;
          seenDocMeta.set(`gov:${govDocId}`, { updatedAt: nowIso, rev: nextRev });

          updates[`${COLS.governance}/${govDocId}`] = sanitizePayloadForRtdb({
            scope: govDocId,
            wilaya: w || "00",
            accounts: isNatScope ? window.state.accounts : window.state.accounts.filter(a => a.wilaya === w),
            entities: isNatScope ? window.state.entities : window.state.entities.filter(e => e.wilaya === w),
            directorates: isNatScope ? window.state.directorates : window.state.directorates.filter(d => d.wilaya === w),
            representatives: isNatScope ? window.state.representatives : window.state.representatives.filter(r => r.wilaya === w),
            notifications: window.state.notifications.slice(0, 150),
            settings: window.AT_PERMS.withoutBridgeSecrets(window.state.settings),
            permissions: window.state.permissions,
            updatedAt: nowIso,
            rev: nextRev,
            originDevice: myDevice,
            opId
          });
        });
      }

      // 3) الملفات الوصفية
      if (forceAll || dirty.files || (dirty.deletedFiles || []).length) {
        window.state.files.slice(0, 80).forEach(f => {
          const safeFid = sanitizeKey(f.id, "file");
          const { dataBase64, ...cleanMeta } = f;
          seenDocMeta.set(`file:${safeFid}`, { updatedAt: nowIso, rev: nextRev });
          updates[`${COLS.files}/${safeFid}`] = sanitizePayloadForRtdb({
            fileId: f.id,
            wilaya: f.wilaya || "00",
            assocId: f.assocId || "",
            deleted: Boolean(f.deleted),
            file: cleanMeta,
            updatedAt: nowIso,
            rev: nextRev,
            originDevice: myDevice,
            opId
          });
        });
        (dirty.deletedFiles || []).forEach(fid => {
          const safeFid = sanitizeKey(fid, "file");
          seenDocMeta.set(`file:${safeFid}`, { updatedAt: nowIso, rev: nextRev });
          updates[`${COLS.files}/${safeFid}`] = sanitizePayloadForRtdb({
            fileId: fid,
            wilaya: window.currentUser?.wilaya || "00",
            deleted: true,
            updatedAt: nowIso,
            rev: nextRev,
            originDevice: myDevice,
            opId
          });
        });
      }

      // 4) الأرشيف الدائم
      // Corrections append a single child. A normal approval writes only its new archive.
      for (const arc of window.state.archive || []) {
        const path = `${COLS.archive}/${sanitizeKey(arc.id, "arc")}`;
        if (forceAll || dirty.archive || dirty.archiveIds.includes(arc.id)) {
          seenDocMeta.set(`arc:${arc.id}`, { updatedAt: nowIso, rev: nextRev });
          updates[path] = sanitizePayloadForRtdb({ ...arc, updatedAt: nowIso });
        } else if (dirty.correctionIds.length) {
          for (const id of dirty.correctionIds) {
            const item = arc.corrections?.[id];
            if (item?.originalArchiveId !== arc.id) continue;
            updates[`${path}/corrections/${sanitizeKey(id)}`] = sanitizePayloadForRtdb(item);
          }
        }
      }

      // 5) السجل الرقمي
      if (forceAll || dirty.audit) {
        const w = window.currentUser?.wilaya || "00";
        const safeW = sanitizeKey(w, "00");
        const ym = new Date().toISOString().slice(0, 7).replace("-", "");
        updates[`${COLS.audit}/logs_${safeW}_${ym}`] = sanitizePayloadForRtdb({
          wilaya: w,
          logs: window.state.auditLogs.filter(l => w === "00" || l.wilaya === w).slice(0, 60),
          updatedAt: nowIso
        });
      }

      // 6) ملخص المنصة الخفيف
      updates[STATE_PATH] = sanitizePayloadForRtdb({
        summary: buildPlatformSummary(),
        rev: nextRev,
        updatedAt: nowIso
      });

      await window.FB.update(window.FB.ref(window.FB.db), updates);

      window.state.sessionDirty = window.AT_STATE.emptyDirty();
      window.AT_STATE.dequeueSyncOp("RTDB_FLUSH");
      window.AT_STATE.dequeueSyncOp("FIRESTORE_FLUSH");
      window.AT_STATE.persistLocal();
      lastSyncTime = new Date().toLocaleTimeString("fr-DZ");
      lastSyncError = "";
      setCloud(true);
      window.AT_STATE.emit("sync:status", { ok: true, lastSyncTime });
      return true;
    } catch (err) {
      lastSyncError = err?.message || "تعذّر الحفظ في Realtime Database";
      console.warn("تعذرت المزامنة السحابية:", err);
      window.AT_STATE.enqueueSyncOp({
        id: "RTDB_FLUSH",
        kind: "RTDB_BATCH",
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

  function iterateSnapshotDocs(snap, callback) {
    if (!snap || !snap.exists()) return;
    if (typeof snap.forEach === "function") {
      snap.forEach(childSnap => {
        const val = childSnap.val();
        if (val && typeof val === "object") {
          callback(val, childSnap.key);
        }
      });
    } else {
      const val = snap.val();
      if (val && typeof val === "object") {
        callback(val, snap.key);
      }
    }
  }

  function mergeClubSnapshot(clubsSnap) {
    if (!clubsSnap || !clubsSnap.exists()) return false;
    let changed = false;
    const clubMap = new Map(window.state.associations.map(a => [a.id, a]));
    const dossierMap = new Map(window.state.dossiers.map(d => [d.id, d]));
    const candMap = new Map(window.state.candidates.map(c => [c.id, c]));
    const appealMap = new Map(window.state.appeals.map(p => [p.id, p]));
    const resMap = new Map(window.state.results.map(r => [r.id, r]));
    const deletedIds = new Set();

    iterateSnapshotDocs(clubsSnap, (data, key) => {
      const docKey = `club:${data?.clubId || key}`;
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
      if (Array.isArray(data.dossiers)) data.dossiers.forEach(d => d?.id && dossierMap.set(d.id, d));
      if (Array.isArray(data.candidates)) data.candidates.forEach(c => c?.id && candMap.set(c.id, c));
      if (Array.isArray(data.appeals)) data.appeals.forEach(p => p?.id && appealMap.set(p.id, p));
      if (Array.isArray(data.results)) data.results.forEach(r => r?.id && resMap.set(r.id, r));
    });

    if (!changed) return false;
    window.state.associations = Array.from(clubMap.values());
    window.state.dossiers = Array.from(dossierMap.values()).filter(d => !deletedIds.has(d.assocId));
    window.state.candidates = Array.from(candMap.values()).filter(c => !deletedIds.has(c.assocId));
    window.state.appeals = Array.from(appealMap.values()).filter(p => !deletedIds.has(p.assocId));
    window.state.results = Array.from(resMap.values()).filter(r => !deletedIds.has(r.assocId));
    // RTDB listeners may deliver reports before the associated club is loaded.
    const knownReports = (window.state.fieldReports || []).filter(r => !deletedIds.has(r.assocId));
    if (knownReports.length) mergeFieldReports({
      exists: () => true,
      forEach: fn => knownReports.forEach(r => fn({ key: sanitizeKey(r.id), val: () => r }))
    }, true);
    return true;
  }

  function mergeGovDocs(docSnapshots) {
    let changed = false;
    const repMap = new Map(window.state.representatives.map(r => [r.id, r]));
    const accMap = new Map(window.state.accounts.map(a => [a.username, a]));
    const entMap = new Map(window.state.entities.map(e => [e.id, e]));
    const nMap = new Map(window.state.notifications.map(n => [n.id, n]));
    const stampOf = (rec, docStamp = "") => String(rec?.mailUpdatedAt || rec?.updatedAt || rec?.approvedAt || rec?.rejectedAt || docStamp || "");
    const shouldReplace = (prev, next, docStamp = "") => !prev || stampOf(next, docStamp) >= stampOf(prev);

    const processSingleGovObj = (g, idKey) => {
      if (!g || typeof g !== "object") return;
      if (!shouldAcceptDoc(`gov:${idKey || g.scope || "gov"}`, g)) return;
      changed = true;
      const docStamp = String(g.updatedAt || "");
      if (Array.isArray(g.accounts)) g.accounts.forEach(a => {
        if (a?.username && shouldReplace(accMap.get(a.username), a, docStamp)) accMap.set(a.username, { ...a, updatedAt: a.updatedAt || docStamp });
      });
      if (Array.isArray(g.entities)) g.entities.forEach(e => {
        if (e?.id && shouldReplace(entMap.get(e.id), e, docStamp)) entMap.set(e.id, { ...e, updatedAt: e.updatedAt || docStamp });
      });
      if (Array.isArray(g.representatives)) g.representatives.forEach(r => {
        if (r?.id && shouldReplace(repMap.get(r.id), r, docStamp)) repMap.set(r.id, { ...r, updatedAt: r.updatedAt || docStamp });
      });
      if (Array.isArray(g.notifications)) g.notifications.forEach(n => n?.id && nMap.set(n.id, n));
      if (g.scope === "national_summary" || idKey === "national_summary") {
        if (g.settings) window.state.settings = { ...window.state.settings, ...window.AT_PERMS.withoutBridgeSecrets(g.settings) };
        if (g.permissions) window.state.permissions = { ...window.state.permissions, ...g.permissions };
      }
    };

    docSnapshots.forEach(snap => {
      if (!snap || !snap.exists()) return;
      iterateSnapshotDocs(snap, (data, key) => processSingleGovObj(data, key));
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
    if (!filesSnap || !filesSnap.exists()) return false;
    let changed = false;
    const fMap = new Map(window.state.files.map(f => [f.id, f]));
    iterateSnapshotDocs(filesSnap, (fd, key) => {
      const fid = fd?.fileId || fd?.file?.id || key;
      if (!shouldAcceptDoc(`file:${key}`, fd)) return;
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
    if (!archiveSnap || !archiveSnap.exists()) return false;
    let changed = false;
    const arcMap = new Map((window.state.archive || []).map(x => [x.id, x]));
    iterateSnapshotDocs(archiveSnap, (ad, key) => {
      if (!ad?.id) return;
      const old = arcMap.get(ad.id);
      const incoming = shouldAcceptDoc(`arc:${ad.id}`, ad);
      const corrections = { ...old?.corrections, ...ad.corrections };
      // An appended correction doesn't change the original timestamp.
      if (!incoming && old && Object.keys(corrections).length === Object.keys(old.corrections || {}).length) return;
      const merged = { ...(incoming || !old ? ad : old) };
      if (Object.keys(corrections).length) merged.corrections = corrections;
      arcMap.set(ad.id, merged);
      changed = true;
    });
    if (changed) window.state.archive = Array.from(arcMap.values());
    return changed;
  }

  function mergeFieldReports(reportsSnap, replay = false) {
    if (!reportsSnap || !reportsSnap.exists()) return false;
    let changed = false;
    const results = new Map(window.state.results.map(r => [r.id, r]));
    const dossiers = new Map(window.state.dossiers.map(d => [d.id, d]));
    const fieldReportsMap = new Map((window.state.fieldReports || []).map(r => [r.id, r]));

    iterateSnapshotDocs(reportsSnap, (report, key) => {
      if (!report?.id || !report.assocId || (!replay && !shouldAcceptDoc(`field-report:${key}`, report))) return;

      fieldReportsMap.set(report.id, {
        ...report,
        source: "APP",
        accredited: false,
        documentKind: report.documentKind || (report.isCancelledForQuorum ? "NO_QUORUM" : "PV"),
        place: report.place || report.reportData?.place || "",
        presentCount: Number(report.presentCount ?? report.reportData?.presentCount ?? 0),
        quorumRequired: Number(report.quorumRequired ?? report.reportData?.quorumRequired ?? 0),
        updatedAt: report.updatedAt || report.submittedAt
      });

      const existing = results.get(report.id);
      const dossier = dossiers.get(report.dossierId);
      const round = Number(report.convocationRound || 1);
      const currentRound = Number(dossier?.convocationRound || 1);
      const accredited = existing?.accredited || (window.state.archive || []).some(a => a.pvId === report.id);
      const currentAssignment = dossier && dossier.assocId === report.assocId && dossier.wilaya === report.wilaya &&
        (!dossier.repId || dossier.repId === report.repId) && round === currentRound &&
        (!dossier.repSession || report.sessionId === "RS-" + dossier.repSession.codeHash.slice(0, 32));
      const expectedStatus = report.documentKind === "NO_QUORUM" || report.isCancelledForQuorum ? "POSTPONED" : "HELD";
      const applicable = currentAssignment && ["APPROVED", expectedStatus].includes(dossier.status) &&
        report.dossierStatus === expectedStatus &&
        !Array.from(results.values()).some(r => r.id !== report.id && r.dossierId === dossier.id &&
          Number(r.convocationRound || 1) === round);
      // Retain stale submissions in the field log, not in the inspection approval queue.
      if (!accredited && applicable) {
        results.set(report.id, { ...fieldReportsMap.get(report.id) });
        dossiers.set(dossier.id, {
          ...dossier, status: expectedStatus,
          outcome: report.outcome || dossier.outcome,
          ...(expectedStatus === "POSTPONED" && round === 1 ? {
            secondConvocationDate: report.secondConvocationDate || dossier.secondConvocationDate,
            noQuorumReportId: report.id
          } : {})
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

      const stateRefTarget = window.FB.stateRef || window.FB.ref(window.FB.db, STATE_PATH);
      const stateSnap = await window.FB.get(stateRefTarget);
      if (stateSnap.exists() && stateSnap.val()?.summary) {
        const sum = stateSnap.val().summary;
        window.state.cloudSummary = sum;
        if (sum.rev) window.state.meta.rev = Math.max(Number(window.state.meta.rev || 1), Number(sum.rev));
        if (sum.settings) window.state.settings = { ...window.state.settings, ...window.AT_PERMS.withoutBridgeSecrets(sum.settings) };
      }

      if (scope.preLogin) {
        const govSnap = await window.FB.get(window.FB.ref(window.FB.db, COLS.governance));
        mergeGovDocs([govSnap]);
        if (!stateSnap.exists() && (!govSnap.exists() || !govSnap.hasChildren())) {
          await flushSessionChanges(true);
        }
      } else if (scope.isNat) {
        const [clubsSnap, govSnap, filesSnap, archiveSnap, reportsSnap] = await Promise.all([
          window.FB.get(window.FB.ref(window.FB.db, COLS.clubs)),
          window.FB.get(window.FB.ref(window.FB.db, COLS.governance)),
          window.FB.get(window.FB.ref(window.FB.db, COLS.files)),
          window.FB.get(window.FB.ref(window.FB.db, COLS.archive)),
          window.FB.get(window.FB.ref(window.FB.db, COLS.fieldReports))
        ]);
        mergeClubSnapshot(clubsSnap);
        mergeGovDocs([govSnap]);
        mergeFilesSnapshot(filesSnap);
        mergeArchiveSnapshot(archiveSnap);
        mergeFieldReports(reportsSnap);
      } else {
        const w = scope.wilaya;
        const [clubsSnap, natGovSnap, wGovSnap, filesSnap, archiveSnap, reportsSnap] = await Promise.all([
          window.FB.get(scopedCollectionRef(COLS.clubs, w)),
          window.FB.get(window.FB.ref(window.FB.db, `${COLS.governance}/national_summary`)),
          window.FB.get(window.FB.ref(window.FB.db, `${COLS.governance}/wilaya_${sanitizeKey(w, "00")}`)),
          window.FB.get(scopedCollectionRef(COLS.files, w)),
          window.FB.get(scopedCollectionRef(COLS.archive, w)),
          window.FB.get(scopedCollectionRef(COLS.fieldReports, w))
        ]);
        mergeClubSnapshot(clubsSnap);
        mergeGovDocs([natGovSnap, wGovSnap]);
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
      void window.AT_FLOWS?.restoreMemberNames?.();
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

  // Local accounts receive two counts only, never other wilayas' records.
  async function loadNationalOverviewData() {
    if (!overviewRequest || Date.now() >= overviewExpiry) {
      overviewExpiry = Date.now() + 30000;
      overviewRequest = window.AT_MAIL.overviewTotals().then(data => data?.ok ? data : null).catch(() => null);
    }
    return overviewRequest;
  }

  function stopListeners() {
    unsubscribers.forEach(fn => { try { fn(); } catch {} });
    unsubscribers = [];
    overviewRequest = null;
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
      void window.AT_FLOWS?.restoreMemberNames?.();
    };

    try {
      const stateRefTarget = window.FB.stateRef || window.FB.ref(window.FB.db, STATE_PATH);
      unsubscribers.push(
        window.FB.onValue(stateRefTarget, snap => {
          if (!snap.exists()) return;
          const sum = snap.val()?.summary;
          if (!sum || sum.originDevice === U.getDeviceId()) return;
          window.state.cloudSummary = sum;
          if (sum.settings) window.state.settings = { ...window.state.settings, ...window.AT_PERMS.withoutBridgeSecrets(sum.settings) };
          onRemoteChange();
        })
      );

      if (scope.isNat) {
        unsubscribers.push(
          window.FB.onValue(window.FB.ref(window.FB.db, COLS.clubs), snap => {
            if (mergeClubSnapshot(snap)) onRemoteChange();
          }),
          window.FB.onValue(window.FB.ref(window.FB.db, COLS.governance), snap => {
            if (mergeGovDocs([snap])) onRemoteChange();
          }),
          window.FB.onValue(window.FB.ref(window.FB.db, COLS.files), snap => {
            if (mergeFilesSnapshot(snap)) onRemoteChange();
          }),
          window.FB.onValue(window.FB.ref(window.FB.db, COLS.archive), snap => {
            if (mergeArchiveSnapshot(snap)) onRemoteChange();
          }),
          window.FB.onValue(window.FB.ref(window.FB.db, COLS.fieldReports), snap => {
            if (mergeFieldReports(snap)) onRemoteChange();
          })
        );
      } else {
        const w = scope.wilaya;
        unsubscribers.push(
          window.FB.onValue(scopedCollectionRef(COLS.clubs, w), snap => {
            if (mergeClubSnapshot(snap)) onRemoteChange();
          }),
          window.FB.onValue(window.FB.ref(window.FB.db, `${COLS.governance}/national_summary`), snap => {
            if (mergeGovDocs([snap])) onRemoteChange();
          }),
          window.FB.onValue(window.FB.ref(window.FB.db, `${COLS.governance}/wilaya_${sanitizeKey(w, "00")}`), snap => {
            if (mergeGovDocs([snap])) onRemoteChange();
          }),
          window.FB.onValue(scopedCollectionRef(COLS.files, w), snap => {
            if (mergeFilesSnapshot(snap)) onRemoteChange();
          }),
          window.FB.onValue(scopedCollectionRef(COLS.archive, w), snap => {
            if (mergeArchiveSnapshot(snap)) onRemoteChange();
          }),
          window.FB.onValue(scopedCollectionRef(COLS.fieldReports, w), snap => {
            if (mergeFieldReports(snap)) onRemoteChange();
          })
        );
      }
    } catch (e) {
      console.warn("تعذر تشغيل المستمع اللحظي onValue:", e);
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
    const fsOk = await flushSessionChanges(false);
    const mailRes = window.AT_MAIL?.retryPendingFiles
      ? await window.AT_MAIL.retryPendingFiles(true)
      : { total: 0, succeeded: 0 };

    setCloud(Boolean(window.FB && fsOk));
    window.App?.render?.();
    const msg = `Firebase Realtime DB: ${fsOk ? "متزامن" : "معلّق"} | الملفات: ${mailRes.succeeded}/${mailRes.total}`;
    window.UI?.toast?.(msg, fsOk && mailRes.succeeded === mailRes.total ? "ok" : "warn");
  }

  let retryingNotices = false;

  async function retryEmailNotices(noticeId = "") {
    if (retryingNotices || !window.AT_MAIL?.canRetryNotices()) return;
    const user = window.currentUser;
    const noticeOps = getNoticeQueue().filter(op => op.payload && (!noticeId || noticeId === op.id));
    let noticesOk = 0;
    retryingNotices = true;
    try {
      for (const op of noticeOps) {
        if (user !== window.currentUser || !window.AT_MAIL.canRetryNotices()) break;
        const result = await window.AT_MAIL.postNotice(op.payload, op.id, true);
        if (user !== window.currentUser) return;
        if (result.ok && result.confirmed) {
          window.AT_STATE.dequeueSyncOp(op.id);
          await window.AT_MAIL.clearDeliveredRecipient?.(op.payload);
          noticesOk++;
        } else {
          window.AT_STATE.enqueueSyncOp({ ...op, lastError: result.error || "تعذّر تأكيد إرسال البريد" });
        }
      }
    } finally {
      retryingNotices = false;
    }
    openSyncQueueModal();
    window.UI?.toast?.(`تأكّد إرسال ${noticesOk} من ${noticeOps.length} إشعارًا بالبريد.`, noticesOk === noticeOps.length ? "ok" : "warn");
  }

  async function clearCloudDemoData() {
    if (!window.FB) return false;
    const removals = [
      window.FB.remove(window.FB.ref(window.FB.db, COLS.clubs)),
      window.FB.remove(window.FB.ref(window.FB.db, COLS.dossiers)),
      window.FB.remove(window.FB.ref(window.FB.db, COLS.governance)),
      window.FB.remove(window.FB.ref(window.FB.db, COLS.files)),
      window.FB.remove(window.FB.ref(window.FB.db, COLS.archive)),
      window.FB.remove(window.FB.ref(window.FB.db, COLS.audit)),
      window.FB.remove(window.FB.ref(window.FB.db, COLS.fieldReports)),
      window.FB.remove(window.FB.stateRef)
    ];
    await Promise.all(removals);
    return true;
  }

  function openSyncQueueModal() {
    const queue = getDataSyncQueue();
    const notices = getNoticeQueue();
    const driveOnly = window.AT_MAIL?.isDriveOnly();
    const canRetryNotices = window.AT_MAIL?.canRetryNotices();
    const demoNoticeRouting = window.AT_MAIL?.usesDemoNoticeRouting();
    const dirtyCount = Number(window.state?.sessionDirty?.count || 0);
    const mode = window.AT_PERMS.getSettings().syncMode || "realtime";
    const scope = getActiveScope();
    const mailErrors = {
      MAIL_ADDRESS_MISSING_OR_INVALID: "عنوان المستلم المسجّل مفقود أو غير صالح",
      MAIL_RECIPIENT_NOT_FOUND: "لم يجد الجسر سجل المستلم المحدد",
      MAIL_MODE_CHANGED: "تغيّر وضع التوجيه منذ إنشاء الإشعار. راجع الوجهة قبل إعادة إرساله.",
      BRIDGE_SESSION_REQUIRED: "يلزم ربط اعتماد الجسر لهذا الحساب",
      BRIDGE_OPERATION_FORBIDDEN: "اعتماد الجسر لا يتضمن صلاحية إرسال البريد (mail) أو الإجراء غير مسموح لهذا الحساب",
      BRIDGE_CREDENTIAL_REJECTED: "تم رفض اعتماد الجسر أو انتهت صلاحيته",
      BRIDGE_MAIL_SEND_FAILED: "تعذّر إرسال البريد من خادم Apps Script",
      DRIVE_STORAGE_NOT_CONFIRMED: "لم يؤكد الجسر حفظ الملف في Drive",
      MAIL_REPORT_NOT_FOUND: "المحضر غير متاح بعد في الأرشيف السحابي"
    };

    const renderRow = q => `<tr>
      <td><b>${U.esc(q.label)}</b><div class="small muted">${U.esc(q.kind)}</div></td>
      <td class="small">${U.esc(q.lastError === "BRIDGE_SESSION_REQUIRED" && q.kind === "FILE_UPLOAD" ? "يلزم ربط اعتماد Drive لهذا الحساب؛ الملف لم يُرفع بعد" : mailErrors[q.lastError] || q.lastError || "—")}</td>
      <td>${Number(q.retries || 1)}</td>
      <td class="small">${U.esc((q.updatedAt || "").replace("T", " ").slice(0, 19))}
        ${canRetryNotices && q.kind === "EMAIL_NOTICE" && q.payload ? `<button type="button" class="btn btn-sm" data-notice="${U.esc(q.id)}" onclick="AT_SYNC.retryEmailNotices(this.dataset.notice)">إعادة هذه الرسالة</button>` : ""}</td>
    </tr>`;
    const columns = ["العملية / الملف", "آخر خطأ مسجّل", "المحاولات", "آخر محاولة"];

    window.UI.openModal(
      "حالة المزامنة وطابور العمليات",
      `<div class="cards" style="margin-bottom:12px">
        <div class="stat"><b>${window.FB ? "متصل" : "محلي"}</b><span>Realtime DB</span></div>
        <div class="stat blue"><b>${mode === "realtime" ? "لحظية" : "جلسة"}</b><span>نمط المزامنة</span></div>
        <div class="stat ${dirtyCount ? "warn" : ""}"><b>${dirtyCount}</b><span>تعديلات غير مرفوعة</span></div>
        <div class="stat ${queue.length ? "dang" : ""}"><b>${queue.length}</b><span>عمليات بانتظار الإعادة</span></div>
      </div>
      <div class="alert alert-info">
        <b>نطاق الاستعلام الفعّال:</b> ${scope.isNat ? "الوطن كامل (صلاحية وطنية)" : `مقيّد بولاية ${U.esc(U.wName(scope.wilaya))}`}<br>
        <b>العنوان المعتمد:</b> <code class="ltr">${U.esc(window.FB?.dbUrl || window.AT_CONFIG?.firebase?.databaseURL || DEFAULT_FB_DB_URL)}</code><br>
        <b>آخر مزامنة ناجحة:</b> ${U.esc(lastSyncTime || "عند الفتح")}
        ${lastSyncError ? `<br><span style="color:var(--danger)"><b>آخر خطأ:</b> ${U.esc(lastSyncError)}</span>` : ""}
      </div>
      ${window.UI.table(columns, queue.map(renderRow), "لا توجد عمليات بيانات أو ملفات في طابور إعادة المحاولة.")}
      ${notices.length ? `
        <h3>إشعارات البريد غير المرسلة (${notices.length})</h3>
        <p class="small muted">${driveOnly ? "الإرسال بالبريد معطّل لهذا الحساب. بقيت هذه الإشعارات للمراجعة." : demoNoticeRouting ? "تُرسل إشعارات التجربة إلى بريد الفئة المستقبلة. قد تتطلّب العمليات الأخرى ربط الجسر." : canRetryNotices ? "يمكن إعادة محاولة إرسال الإشعارات من الزر أدناه." : "إعادة إرسال الإشعارات تتطلّب ربط اعتماد جسر يتيح البريد."}</p>
        ${window.UI.table(columns, notices.map(renderRow))}
      ` : ""}
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" onclick="AT_SYNC.retrySyncQueue()"><i class="fas fa-rotate"></i> مزامنة البيانات والملفات</button>
        ${canRetryNotices && notices.some(op => op.payload) ? '<button type="button" class="btn" onclick="AT_SYNC.retryEmailNotices()">إعادة إرسال إشعارات البريد</button>' : ""}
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
    getDataSyncQueue,
    retrySyncQueue,
    retryEmailNotices,
    clearCloudDemoData,
    openSyncQueueModal
  };
})();
