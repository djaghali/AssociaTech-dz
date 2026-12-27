/* ===================== محرك المزامنة السحابية Firebase Firestore (مقيّد بالولاية + حل التعارضات) ===================== */
window.AT_SYNC = (() => {
  const U = window.AT_UTILS;
  const COLS = window.AT_CONFIG.collections;

  const inFlightOps = new Set();
  const seenDocMeta = new Map(); // docKey -> { updatedAt, rev }
  let lastSyncTime = null;
  let lastSyncError = "";
  let isSyncing = false;
  let nationalLoaded = false;
  let unsubscribers = [];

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

  function scopedCollectionQuery(colName, wilaya) {
    const colRef = window.FB.collection(window.FB.db, colName);
    if (!wilaya || wilaya === "00" || typeof window.FB.query !== "function") return colRef;
    return window.FB.query(colRef, window.FB.where("wilaya", "==", wilaya));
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
    const dirty = window.state.sessionDirty || window.AT_STATE.emptyDirty();
    if (!forceAll && Number(dirty.count || 0) === 0) {
      setCloud(true);
      return true;
    }

    const opId = U.uid("OP");
    inFlightOps.add(opId);

    try {
      const batch = window.FB.writeBatch(window.FB.db);
      const nowIso = new Date().toISOString();
      const myDevice = U.getDeviceId();
      const nextRev = Number(window.state.meta?.rev || 0) + 1;

      window.state.meta = {
        schemaVersion: window.AT_STATE.SCHEMA_VERSION,
        rev: nextRev,
        updatedAt: nowIso,
        originDevice: myDevice,
        actor: window.currentUser?.username || "system"
      };

      // 1) الجمعيات المتأثرة + المحذوفة (مع إدراج الولاية في سجل الحذف لاستقبال المستمعين المقيّدين)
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
        const clubRef = window.FB.doc(window.FB.db, COLS.clubs, cid);
        const docKey = `club:${cid}`;
        seenDocMeta.set(docKey, { updatedAt: nowIso, rev: nextRev });

        if (!club || !existingClubIds.has(cid)) {
          const wFallback = window.currentUser?.wilaya || (dirty.wilayas && dirty.wilayas[0]) || "00";
          batch.set(clubRef, {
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

        batch.set(clubRef, {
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
          const dRef = window.FB.doc(window.FB.db, COLS.dossiers, d.id);
          batch.set(dRef, {
            dossierId: d.id,
            assocId: d.assocId,
            wilaya: d.wilaya,
            status: d.status,
            type: d.type,
            submittedAt: d.submittedAt,
            updatedAt: nowIso
          }, { merge: true });
        });
      });

      // 2) الحوكمة والإعدادات ومصفوفة الصلاحيات
      if (forceAll || dirty.governance || (dirty.wilayas || []).length) {
        const scopeWilayas = forceAll ? ["00"] : (dirty.wilayas?.length ? dirty.wilayas : [window.currentUser?.wilaya || "00"]);
        scopeWilayas.forEach(w => {
          const isNatScope = !w || w === "00";
          const govDocId = isNatScope ? "national_summary" : `wilaya_${w}`;
          const govRef = window.FB.doc(window.FB.db, COLS.governance, govDocId);
          seenDocMeta.set(`gov:${govDocId}`, { updatedAt: nowIso, rev: nextRev });

          batch.set(govRef, {
            scope: govDocId,
            wilaya: w || "00",
            accounts: isNatScope ? window.state.accounts : window.state.accounts.filter(a => a.wilaya === w),
            entities: isNatScope ? window.state.entities : window.state.entities.filter(e => e.wilaya === w),
            directorates: isNatScope ? window.state.directorates : window.state.directorates.filter(d => d.wilaya === w),
            representatives: isNatScope ? window.state.representatives : window.state.representatives.filter(r => r.wilaya === w),
            notifications: window.state.notifications.slice(0, 80),
            settings: window.state.settings,
            permissions: window.state.permissions,
            updatedAt: nowIso,
            rev: nextRev,
            originDevice: myDevice,
            opId
          }, { merge: true });
        });
      }

      // 3) الملفات الوصفية فقط (تجريد dataBase64 قبل الرفع إلى Firestore)
      if (forceAll || dirty.files) {
        window.state.files.slice(0, 80).forEach(f => {
          const fRef = window.FB.doc(window.FB.db, COLS.files, f.id);
          const { dataBase64, ...cleanMeta } = f;
          seenDocMeta.set(`file:${f.id}`, { updatedAt: nowIso, rev: nextRev });
          batch.set(fRef, {
            fileId: f.id,
            wilaya: f.wilaya || "00",
            assocId: f.assocId || "",
            file: cleanMeta,
            updatedAt: nowIso,
            rev: nextRev,
            originDevice: myDevice,
            opId
          }, { merge: true });
        });
      }

      // 4) الأرشيف الدائم
      if (forceAll || dirty.archive) {
        (window.state.archive || []).slice(0, 120).forEach(arc => {
          const aRef = window.FB.doc(window.FB.db, COLS.archive, arc.id);
          seenDocMeta.set(`arc:${arc.id}`, { updatedAt: nowIso, rev: nextRev });
          batch.set(aRef, { ...arc, updatedAt: nowIso }, { merge: true });
        });
      }

      // 5) السجل الرقمي (مقسم حسب الولاية والشهر)
      if (forceAll || dirty.audit) {
        const w = window.currentUser?.wilaya || "00";
        const ym = new Date().toISOString().slice(0, 7).replace("-", "");
        const logRef = window.FB.doc(window.FB.db, COLS.audit, `logs_${w}_${ym}`);
        batch.set(logRef, {
          wilaya: w,
          logs: window.state.auditLogs.filter(l => w === "00" || l.wilaya === w).slice(0, 60),
          updatedAt: nowIso
        }, { merge: true });
      }

      // 6) ملخص المنصة الخفيف
      batch.set(window.FB.stateRef, {
        summary: buildPlatformSummary(),
        rev: nextRev,
        updatedAt: nowIso
      }, { merge: true });

      await batch.commit();
      window.state.sessionDirty = window.AT_STATE.emptyDirty();
      window.AT_STATE.dequeueSyncOp("FIRESTORE_FLUSH");
      window.AT_STATE.persistLocal();
      lastSyncTime = new Date().toLocaleTimeString("fr-DZ");
      lastSyncError = "";
      setCloud(true);
      window.AT_STATE.emit("sync:status", { ok: true, lastSyncTime });
      return true;
    } catch (err) {
      lastSyncError = err?.message || "تعذّر الحفظ في Firestore";
      console.warn("تعذرت المزامنة السحابية:", err);
      window.AT_STATE.enqueueSyncOp({
        id: "FIRESTORE_FLUSH",
        kind: "FIRESTORE_BATCH",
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

  function mergeClubSnapshot(clubsSnap) {
    if (!clubsSnap || clubsSnap.empty) return false;
    let changed = false;
    const clubMap = new Map(window.state.associations.map(a => [a.id, a]));
    const dossierMap = new Map(window.state.dossiers.map(d => [d.id, d]));
    const candMap = new Map(window.state.candidates.map(c => [c.id, c]));
    const appealMap = new Map(window.state.appeals.map(p => [p.id, p]));
    const resMap = new Map(window.state.results.map(r => [r.id, r]));
    const deletedIds = new Set();

    clubsSnap.forEach(docSnap => {
      if (docSnap.metadata?.hasPendingWrites) return;
      const data = docSnap.data();
      const docKey = `club:${data?.clubId || docSnap.id}`;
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
    return true;
  }

  function mergeGovDocs(docSnapshots) {
    let changed = false;
    const repMap = new Map(window.state.representatives.map(r => [r.id, r]));
    const accMap = new Map(window.state.accounts.map(a => [a.username, a]));
    const entMap = new Map(window.state.entities.map(e => [e.id, e]));
    const nMap = new Map(window.state.notifications.map(n => [n.id, n]));

    docSnapshots.forEach(docSnap => {
      if (!docSnap || !docSnap.exists?.() || docSnap.metadata?.hasPendingWrites) return;
      const g = docSnap.data();
      if (!shouldAcceptDoc(`gov:${docSnap.id}`, g)) return;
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

    // Backfill one in-app notice for pending requests created by app builds that
    // saved the representative but did not include a notification yet.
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
    let changed = false;
    const fMap = new Map(window.state.files.map(f => [f.id, f]));
    filesSnap.forEach(docSnap => {
      if (docSnap.metadata?.hasPendingWrites) return;
      const fd = docSnap.data();
      if (!shouldAcceptDoc(`file:${docSnap.id}`, fd)) return;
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
    let changed = false;
    const arcMap = new Map((window.state.archive || []).map(x => [x.id, x]));
    archiveSnap.forEach(docSnap => {
      if (docSnap.metadata?.hasPendingWrites) return;
      const ad = docSnap.data();
      if (ad?.id && shouldAcceptDoc(`arc:${ad.id}`, ad)) {
        arcMap.set(ad.id, ad);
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
    reportsSnap.forEach(docSnap => {
      if (docSnap.metadata?.hasPendingWrites) return;
      const report = docSnap.data();
      if (!report?.id || !report.assocId || !shouldAcceptDoc(`field-report:${docSnap.id}`, report)) return;
      // Keep a later official/accredited result from the club snapshot authoritative.
      const existing = results.get(report.id);
      if (!existing || !existing.accredited) {
        results.set(report.id, {
          ...report,
          source: "APP",
          accredited: false,
          documentKind: report.documentKind || (report.isCancelledForQuorum ? "NO_QUORUM" : "PV"),
          place: report.place || report.reportData?.place || "",
          presentCount: Number(report.presentCount ?? report.reportData?.presentCount ?? 0),
          quorumRequired: Number(report.quorumRequired ?? report.reportData?.quorumRequired ?? 0),
          updatedAt: report.updatedAt || report.submittedAt
        });
      }
      const dossier = dossiers.get(report.dossierId);
      if (dossier && report.dossierStatus) {
        dossiers.set(dossier.id, { ...dossier, status: report.dossierStatus,
          secondConvocationDate: report.secondConvocationDate || dossier.secondConvocationDate });
      }
      changed = true;
    });
    if (changed) {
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

      const stateSnap = await window.FB.getDoc(window.FB.stateRef);
      if (stateSnap.exists() && stateSnap.data()?.summary) {
        const sum = stateSnap.data().summary;
        window.state.cloudSummary = sum;
        if (sum.rev) window.state.meta.rev = Math.max(Number(window.state.meta.rev || 1), Number(sum.rev));
        if (sum.settings) window.state.settings = { ...window.state.settings, ...sum.settings };
      }

      if (scope.preLogin) {
        // قبل تسجيل الدخول: جلب وثائق الحوكمة والحسابات فقط لتقليل القراءات
        const govSnap = await window.FB.getDocs(window.FB.collection(window.FB.db, COLS.governance));
        mergeGovDocs(govSnap.docs || []);
        if (!stateSnap.exists() && govSnap.empty) {
          await flushSessionChanges(true);
        }
      } else if (scope.isNat) {
        // صلاحية وطنية: جلب كامل المجموعات
        const [clubsSnap, govSnap, filesSnap, archiveSnap, reportsSnap] = await Promise.all([
          window.FB.getDocs(window.FB.collection(window.FB.db, COLS.clubs)),
          window.FB.getDocs(window.FB.collection(window.FB.db, COLS.governance)),
          window.FB.getDocs(window.FB.collection(window.FB.db, COLS.files)),
          window.FB.getDocs(window.FB.collection(window.FB.db, COLS.archive)),
          window.FB.getDocs(window.FB.collection(window.FB.db, COLS.fieldReports))
        ]);
        mergeClubSnapshot(clubsSnap);
        mergeGovDocs(govSnap.docs || []);
        mergeFilesSnapshot(filesSnap);
        mergeArchiveSnapshot(archiveSnap);
        mergeFieldReports(reportsSnap);
        nationalLoaded = true;
      } else {
        // صلاحية ولائية: تقييد جميع الاستعلامات بالولاية المعنية فقط + national_summary للإعدادات
        const w = scope.wilaya;
        const [clubsSnap, natGovSnap, wGovSnap, filesSnap, archiveSnap, reportsSnap] = await Promise.all([
          window.FB.getDocs(scopedCollectionQuery(COLS.clubs, w)),
          window.FB.getDoc(window.FB.doc(window.FB.db, COLS.governance, "national_summary")),
          window.FB.getDoc(window.FB.doc(window.FB.db, COLS.governance, `wilaya_${w}`)),
          window.FB.getDocs(scopedCollectionQuery(COLS.files, w)),
          window.FB.getDocs(scopedCollectionQuery(COLS.archive, w)),
          window.FB.getDocs(scopedCollectionQuery(COLS.fieldReports, w))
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

  /* تحميل البيانات الوطنية عند الطلب فقط (مثلاً عند تبديل مدير الولاية إلى النطاق الوطني) */
  async function loadNationalOverviewData() {
    if (!window.FB || nationalLoaded) return false;
    try {
      const [clubsSnap, archiveSnap] = await Promise.all([
        window.FB.getDocs(window.FB.collection(window.FB.db, COLS.clubs)),
        window.FB.getDocs(window.FB.collection(window.FB.db, COLS.archive))
      ]);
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

  function stopListeners() {
    unsubscribers.forEach(fn => { try { fn(); } catch {} });
    unsubscribers = [];
  }

  function attachRealtimeListeners() {
    stopListeners();
    if (!window.FB) return;
    const mode = window.AT_PERMS.getSettings().syncMode || "realtime";
    if (mode !== "realtime") return;

    const scope = getActiveScope();
    if (scope.preLogin) return; // يتم تفعيل المستمعات المقيّدة فور فتح الجلسة

    const onRemoteChange = () => {
      lastSyncTime = new Date().toLocaleTimeString("fr-DZ");
      window.AT_STATE.persistLocal();
      setCloud(true);
      window.AT_STATE.emit("state:changed", { source: "remote" });
    };

    try {
      unsubscribers.push(
        window.FB.onSnapshot(window.FB.stateRef, snap => {
          if (!snap.exists() || snap.metadata?.hasPendingWrites) return;
          const sum = snap.data()?.summary;
          if (!sum || sum.originDevice === U.getDeviceId()) return;
          window.state.cloudSummary = sum;
          if (sum.settings) window.state.settings = { ...window.state.settings, ...sum.settings };
          onRemoteChange();
        })
      );

      if (scope.isNat) {
        unsubscribers.push(
          window.FB.onSnapshot(window.FB.collection(window.FB.db, COLS.clubs), snap => {
            if (mergeClubSnapshot(snap)) onRemoteChange();
          }),
          window.FB.onSnapshot(window.FB.collection(window.FB.db, COLS.governance), snap => {
            if (mergeGovDocs(snap.docs || [])) onRemoteChange();
          }),
          window.FB.onSnapshot(window.FB.collection(window.FB.db, COLS.files), snap => {
            if (mergeFilesSnapshot(snap)) onRemoteChange();
          }),
          window.FB.onSnapshot(window.FB.collection(window.FB.db, COLS.archive), snap => {
            if (mergeArchiveSnapshot(snap)) onRemoteChange();
          }),
          window.FB.onSnapshot(window.FB.collection(window.FB.db, COLS.fieldReports), snap => {
            if (mergeFieldReports(snap)) onRemoteChange();
          })
        );
      } else {
        const w = scope.wilaya;
        unsubscribers.push(
          window.FB.onSnapshot(scopedCollectionQuery(COLS.clubs, w), snap => {
            if (mergeClubSnapshot(snap)) onRemoteChange();
          }),
          window.FB.onSnapshot(window.FB.doc(window.FB.db, COLS.governance, "national_summary"), snap => {
            if (mergeGovDocs([snap])) onRemoteChange();
          }),
          window.FB.onSnapshot(window.FB.doc(window.FB.db, COLS.governance, `wilaya_${w}`), snap => {
            if (mergeGovDocs([snap])) onRemoteChange();
          }),
          window.FB.onSnapshot(scopedCollectionQuery(COLS.files, w), snap => {
            if (mergeFilesSnapshot(snap)) onRemoteChange();
          }),
          window.FB.onSnapshot(scopedCollectionQuery(COLS.archive, w), snap => {
            if (mergeArchiveSnapshot(snap)) onRemoteChange();
          }),
          window.FB.onSnapshot(scopedCollectionQuery(COLS.fieldReports, w), snap => {
            if (mergeFieldReports(snap)) onRemoteChange();
          })
        );
      }
    } catch (e) {
      console.warn("تعذر تشغيل المستمع اللحظي onSnapshot:", e);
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
      ? await window.AT_MAIL.retryPendingFiles()
      : { total: 0, succeeded: 0 };

    // The live bridge sends these messages successfully, but its legacy
    // {status:"OK"} response was misread as BRIDGE_REJECTED. Clear those
    // false failures instead of sending duplicates during recovery.
    const legacySentNotices = window.AT_STATE.getSyncQueue().filter(
      x => x.kind === "EMAIL_NOTICE" && x.lastError === "BRIDGE_REJECTED"
    );
    legacySentNotices.forEach(op => window.AT_STATE.dequeueSyncOp(op.id));

    // إعادة محاولة إشعارات البريد التي لم تُرسل فعلاً فقط
    const noticeOps = window.AT_STATE.getSyncQueue().filter(x => x.kind === "EMAIL_NOTICE" && x.payload);
    let noticesOk = 0;
    for (const op of noticeOps) {
      const r = await window.AT_MAIL.bridgePost(op.payload);
      if (r.ok && r.confirmed) {
        window.AT_STATE.dequeueSyncOp(op.id);
        noticesOk++;
      }
    }

    setCloud(Boolean(window.FB && fsOk));
    window.App?.render?.();
    const msg = `Firebase: ${fsOk ? "متزامن" : "معلّق"} | الملفات: ${mailRes.succeeded}/${mailRes.total} | البريد: ${noticesOk}/${noticeOps.length} | إشعارات سابقة مؤكدة: ${legacySentNotices.length}`;
    window.UI?.toast?.(msg, fsOk && mailRes.succeeded === mailRes.total ? "ok" : "warn");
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
        <div class="stat"><b>${window.FB ? "متصل" : "محلي"}</b><span>Firebase</span></div>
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
