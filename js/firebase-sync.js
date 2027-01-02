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

  const DEFAULT_FB_DB_URL = window.AT_CONFIG?.firebase?.databaseURL || "";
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

  function currentNotice(op){
    const p=op.payload;
    if(op.kind!=="EMAIL_NOTICE"||!p?.meetingId)return true;
    const d=window.state.dossiers.find(x=>x.id===p.meetingId);
    return !!d && window.AT_STATE.activeAppointment(d) && !window.AT_STATE.fieldLock(d.assocId) &&
      p.schedule===d.submittedAt+" "+d.time && (p.stage==="final")===!!d.appointmentConfirmed;
  }
  function getNoticeQueue() {
    return window.AT_STATE.getSyncQueue().filter(op => op.kind === "EMAIL_NOTICE" && currentNotice(op));
  }

  function setCloud(ok, label = "") {
    const el = U.$("cloudStatus");
    if (!el) return;
    if (label) {
      el.textContent = label;
      return;
    }
    const dirtyCount = Number(window.state?.sessionDirty?.count || 0);
    const storage=window.AT_STATE.getStorageStatus?.();
    if(storage?.status==="failed"){el.textContent="🔴 تعذّر الحفظ المحلي";return;}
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
    if (dirtyCount > 0) {
      el.textContent = `🟡 تغييرات محلية (${dirtyCount} بانتظار المزامنة)`;
    } else {
      el.textContent = mode === "realtime"
        ? "🟢 متزامن لحظياً"
        : "🟢 متزامن (وضع الجلسة)";
    }
  }

  function buildPlatformSummary(state) {
    const clubsByWilaya = {};
    const heldByWilaya = {};
    (state.associations || []).forEach(a => {
      const wKey = sanitizeKey(a.wilaya || "00", "00");
      clubsByWilaya[wKey] = (clubsByWilaya[wKey] || 0) + 1;
    });
    (state.archive || []).forEach(r => {
      const wKey = sanitizeKey(r.wilaya || "00", "00");
      heldByWilaya[wKey] = (heldByWilaya[wKey] || 0) + 1;
    });
    (state.results || []).filter(r => r.accredited).forEach(r => {
      if (!state.archive.some(arc => arc.pvId === r.id)) {
        const wKey = sanitizeKey(r.wilaya || "00", "00");
        heldByWilaya[wKey] = (heldByWilaya[wKey] || 0) + 1;
      }
    });
    return sanitizePayloadForRtdb({
      rev: Number(state.meta?.rev || 1),
      updatedAt: new Date().toISOString(),
      originDevice: U.getDeviceId(),
      actor: window.currentUser?.username || "system",
      totals: {
        associations: state.associations.length,
        activeAssociations: state.associations.filter(a => a.status === "نشطة").length,
        dossiersPending: state.dossiers.filter(d => d.status === "PENDING").length,
        dossiersApproved: state.dossiers.filter(d => window.AT_STATE.activeAppointment(d,state)).length,
        resultsAccredited: state.results.filter(r => r.accredited).length,
        archiveTotal: (state.archive || []).length,
        appealsPending: state.appeals.filter(a => a.status === "PENDING").length,
        filesTotal: state.files.length
      },
      clubsByWilaya,
      heldByWilaya,
      settings: window.AT_PERMS.withoutBridgeSecrets(state.settings)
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

  // A queued edit may predate the device claim. Re-read the actual assignment
  // and the bridge's small status record before replaying a club write.
  async function checkFieldWrites(ids,updates){
    for(const id of ids){
      const path=COLS.clubs+"/"+sanitizeKey(id,"club_unknown");
      const get=async key=>(await window.FB.get(window.FB.ref(window.FB.db,key))).val();
      const club=await get(path);
      const before=club?.club, after=updates[path]?.club, user=window.currentUser;
      if(user?.role==="CLUB" && (user.assocId!==id || !before?.accessCode ||
         before.accessCode!==user.code || after?.accessCode!==user.code))
        throw Error("تغيّر رمز الدخول. أعد تسجيل الدخول بالرمز الحالي.");
      if(before?.boardRevision && after && before.boardRevision!==after.boardRevision &&
         before.boardRevision!==after.previousBoardRevision)
        throw Error("تغيّر ملف المكتب التنفيذي على المنصة. حدّث البيانات قبل المتابعة.");
      if(before?.boardTransition?.installation && after && before.boardRevision===after.boardRevision &&
         !after.boardTransition?.installation)
        throw Error("وصل محضر تنصيب أحدث. حدّث بيانات الجمعية.");
      for(const d of Object.values(club?.dossiers||{})){
        if(d?.status!=="APPROVED" || !d.repSession?.codeHash)continue;
        const sid="RS-"+d.repSession.codeHash.slice(0,32);
        const live=await get(COLS.fieldReports+"/LIVE-"+sid);
        if(!live || live.sessionId!==sid || live.assocId!==id || live.dossierId!==d.id)continue;
        const out=Object.values(updates[path]?.dossiers||{}).find(x=>x.id===d.id);
        if(["EMERGENCY","NOT_HELD"].includes(live.phase) && out &&
          ((out.status==="CANCELED" && out.cancelReason?.trim()) ||
           Object.values(out.fieldHistory||{}).some(h=>h.sessionId===sid && h.decision==="RESCHEDULE")))continue;
        const pv=await get(COLS.fieldReports+"/PV-"+sid);
        if(pv && !pv.deleted && pv.assocId===id && pv.dossierId===d.id && pv.sessionId===sid &&
           ["PV","NO_QUORUM"].includes(pv.documentKind) && out && (out.status!=="APPROVED" ||
           Number(out.convocationRound)>Number(d.convocationRound||1)))continue;
        throw Error("توقفت مزامنة تعديل سابق لأن التكليف مقفل. راجع سجل الجلسة وحدّث البيانات.");
      }
    }
  }

  // Serialize manual, reconnect and autosave requests. Never apply a queued write to a new session.
  let writer = Promise.resolve();
  function flushSessionChanges(forceAll = false, replacement = null) {
    const user = window.currentUser, source = window.state;
    const run = () => source === window.state && user === window.currentUser
      ? writeChanges(forceAll, replacement, user, source) : false;
    writer = writer.then(run, run);
    return writer;
  }

  async function writeChanges(forceAll, replacement, user, source) {
    const stillHere = () => source === window.state && user === window.currentUser;
    if(window.AT_STATE.savingDecision?.())return false;
    const state=replacement || window.state;
    if(replacement && (!forceAll || window.currentUser?.role!=="ADMIN-ALL" || !window.AT_PERMS.hasPerm("settings.manage")))return false;
    if (!window.FB) {
      setCloud(false);
      return false;
    }
    const snapshot = state.sessionDirty;
    const dirty = window.AT_STATE.normalizeDirty(snapshot);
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
      const nextRev = Number(state.meta?.rev || 0) + 1;

      state.meta = {
        ...state.meta, // retain the local model label and backup reference
        schemaVersion: window.AT_STATE.SCHEMA_VERSION,
        rev: nextRev,
        updatedAt: nowIso,
        originDevice: myDevice,
        actor: window.currentUser?.username || "system"
      };

      // 1) الجمعيات المتأثرة + المحذوفة
      const affectedClubIds = forceAll
        ? state.associations.map(a => a.id)
        : Array.from(new Set([
            ...(dirty.clubs || []),
            ...(dirty.deletedClubs || []),
            ...state.dossiers.filter(d => (dirty.dossiers || []).includes(d.id)).map(d => d.assocId)
          ]));

      const existingClubIds = new Set(state.associations.map(a => a.id));
      affectedClubIds.forEach(cid => {
        const safeCid = sanitizeKey(cid, "club_unknown");
        const docKey = `club:${safeCid}`;
        if(!replacement)seenDocMeta.set(docKey, { updatedAt: nowIso, rev: nextRev });

        const club = state.associations.find(a => a.id === cid);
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

        const clubDossiers = state.dossiers.filter(d => d.assocId === cid);
        const clubCandidates = state.candidates.filter(c => c.assocId === cid);
        const clubAppeals = state.appeals.filter(p => p.assocId === cid);
        const clubResults = state.results.filter(r => r.assocId === cid);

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
          if(!replacement)seenDocMeta.set(`gov:${govDocId}`, { updatedAt: nowIso, rev: nextRev });

          updates[`${COLS.governance}/${govDocId}`] = sanitizePayloadForRtdb({
            scope: govDocId,
            demoEmpty: state.meta.demoEmpty===true,
            demoModelId: state.meta.demoModelId || state.meta.demoModel || "",
            wilaya: w || "00",
            accounts: isNatScope ? state.accounts : state.accounts.filter(a => a.wilaya === w),
            entities: isNatScope ? state.entities : state.entities.filter(e => e.wilaya === w),
            directorates: isNatScope ? state.directorates : state.directorates.filter(d => d.wilaya === w),
            representatives: isNatScope ? state.representatives : state.representatives.filter(r => r.wilaya === w),
            notifications: state.notifications.slice(0, 150),
            settings: window.AT_PERMS.withoutBridgeSecrets(state.settings),
            permissions: state.permissions,
            updatedAt: nowIso,
            rev: nextRev,
            originDevice: myDevice,
            opId
          });
        });
      }

      // 3) الملفات الوصفية
      if (forceAll || dirty.files || (dirty.deletedFiles || []).length) {
        const wanted = new Set(dirty.fileIds);
        const selected = forceAll ? state.files : state.files.filter(f => wanted.has(f.id));
        if (!forceAll && selected.length !== wanted.size) throw Error("FILE_METADATA_MISSING");
        selected.forEach(f => {
          const safeFid = sanitizeKey(f.id, "file");
          const { dataBase64, ...cleanMeta } = f;

          if (updates[`${COLS.files}/${safeFid}`]) throw Error("FILE_KEY_CONFLICT");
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

          if (updates[`${COLS.files}/${safeFid}`]) throw Error("FILE_KEY_CONFLICT");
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
      for (const arc of state.archive || []) {
        const path = `${COLS.archive}/${sanitizeKey(arc.id, "arc")}`;
        if (forceAll || dirty.archive || dirty.archiveIds.includes(arc.id)) {
          if(!replacement)seenDocMeta.set(`arc:${arc.id}`, { updatedAt: nowIso, rev: nextRev });
          updates[path] = sanitizePayloadForRtdb({ ...arc, updatedAt: nowIso });
        } else if (dirty.correctionIds.length) {
          for (const id of dirty.correctionIds) {
            const item = arc.corrections?.[id];
            if (item?.originalArchiveId !== arc.id) continue;
            updates[`${path}/corrections/${sanitizeKey(id)}`] = sanitizePayloadForRtdb(item);
          }
        }
      }

      const pendingAlerts=[];
      // 5) السجل الرقمي
      if ((forceAll || dirty.audit) && (!replacement || state.auditLogs.length)) {
        const w = window.currentUser?.wilaya || "00";
        const safeW = sanitizeKey(w, "00");
        const ym = new Date().toISOString().slice(0, 7).replace("-", "");
        if(!replacement){
          for(const log of state.auditLogs){
            if(!log.pendingAlert||!log.alert)continue;
            const path=COLS.audit+"/watch/"+sanitizeKey(log.office+"_"+log.actorRole);
            if(!updates[path])updates[path]=sanitizePayloadForRtdb({...log.alert,document:"logs_"+safeW+"_"+ym});
            pendingAlerts.push(log);
          }
        }
        updates[`${COLS.audit}/logs_${safeW}_${ym}`] = sanitizePayloadForRtdb({
          wilaya: w,
          logs: state.auditLogs.filter(l => w === "00" || l.wilaya === w).slice(0, 60).map(({pendingAlert,...entry})=>entry),
          updatedAt: nowIso
        });
      }

      // 6) ملخص المنصة الخفيف
      updates[STATE_PATH] = sanitizePayloadForRtdb({
        summary: buildPlatformSummary(state),
        rev: nextRev,
        updatedAt: nowIso
      });

      if(replacement){
        // Replace all active test collections in one atomic update. Never clear first.
        const roots={ [STATE_PATH]:updates[STATE_PATH] };
        for(const root of Object.values(COLS))roots[root]=null;
        for(const [path,value] of Object.entries(updates)){
          if(path===STATE_PATH)continue;
          const [root,id]=path.split("/");
          if(!id || !Object.hasOwn(roots,root))throw Error("Unexpected model path");
          (roots[root] ||= {})[id]=value;
        }
        for(const report of state.fieldReports||[]){
          if(report?.id)(roots[COLS.fieldReports] ||= {})[sanitizeKey(report.id)]=sanitizePayloadForRtdb(report);
        }
        if (!stillHere() || source.sessionDirty?.count) return false;
        await window.FB.update(window.FB.ref(window.FB.db),roots);
        seenDocMeta.clear();
        window.state=state;
      }else {
        if(window.AT_DEMO && (state.meta.demoEmpty || state.meta.demoModelId || state.meta.demoModel)){
          const remote=(await window.FB.get(window.FB.ref(window.FB.db,COLS.governance+"/national_summary"))).val();
          if(remote && (remote.demoEmpty ? !state.meta.demoEmpty : remote.demoModelId && remote.demoModelId!==window.AT_DEMO.idOf(state)))
            throw Error("تغيّرت بيئة التجربة. أعد تحميل بيانات المنصة قبل المزامنة.");
        }
        await checkFieldWrites(affectedClubIds,updates);
        // RTDB acknowledges the entire multi-path update atomically. Keep related
        // non-file records and the summary for the final write only.
        const paths = Object.keys(updates).filter(path => path.startsWith(COLS.files + "/"));
        const limit = 50;
        for (let offset = 0; ; offset += limit) {
          if (!stillHere()) return false;
          const keys = paths.slice(offset, offset + limit);
          const last = offset + limit >= paths.length;
          const batch = last ? updates : Object.fromEntries(keys.map(k => [k,updates[k]]));
          await window.FB.update(window.FB.ref(window.FB.db), batch);
          if (!stillHere()) return false;
          const confirmed = new Set();
          for (const key of keys) {
            confirmed.add(batch[key].fileId);
            seenDocMeta.set("file:" + key.slice(COLS.files.length + 1), {updatedAt: nowIso, rev: nextRev});
            delete updates[key];
          }
          if (last) break;
          if (!forceAll && state.sessionDirty === snapshot) {
            snapshot.fileIds = dirty.fileIds = dirty.fileIds.filter(id => !confirmed.has(id));
            snapshot.deletedFiles = dirty.deletedFiles = dirty.deletedFiles.filter(id => !confirmed.has(id));
            window.AT_STATE.persistLocal();
          }
        }
        if (state.sessionDirty !== snapshot) {
          // A new edit arrived while waiting for the server. It must survive this acknowledgement.
          setCloud(true);
          return false;
        }
      }

      for(const log of pendingAlerts)delete log.pendingAlert;
      if(replacement)window.AT_STATE.receiveAlerts?.([]);
      window.state.sessionDirty = window.AT_STATE.emptyDirty();
      window.AT_STATE.dequeueSyncOp("RTDB_FLUSH");
      window.AT_STATE.dequeueSyncOp("FIRESTORE_FLUSH");
      window.AT_STATE.persistLocal();
      lastSyncTime = new Date().toLocaleTimeString("fr-DZ");
      U.resolved?.("sync.write");
      lastSyncError = "";
      setCloud(true);
      window.AT_STATE.emit("sync:status", { ok: true, lastSyncTime });
      return true;
    } catch (err) {
      if (!stillHere()) return false;
      U.recordError?.("sync.write",err);
      lastSyncError = err?.message || "تعذّر الحفظ في Realtime Database";
      console.warn("تعذرت المزامنة السحابية:", err);
      if(!replacement)window.AT_STATE.enqueueSyncOp({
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

  async function replaceDemoModel(next){
    if(!window.FB || !window.AT_PERMS.hasPerm("settings.manage") || isSyncing ||
       window.currentUser?.role!=="ADMIN-ALL" ||
       (next?.meta?.demoEmpty ? next.associations.length || next.dossiers.length || next.meta.demoModelId :
         !window.AT_SEED.DEMO_MODELS[next?.meta?.demoModelId]) || window.state.sessionDirty?.count)return false;
    stopListeners();
    const ok=await flushSessionChanges(true,next);
    if(!ok)attachRealtimeListeners();
    return ok;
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
    window.AT_SEED?.cleanDemoNames?.(window.state);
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
    // The offline starter model is not part of an already populated cloud model.
    const state=window.state;
    if(state.meta){
      for(const snap of docSnapshots){
        if(!snap?.exists() || /^wilaya_/.test(snap.key||""))continue;
        const g=snap.key==="national_summary"?snap.val():snap.val()?.national_summary;
        if(!g)continue;
        if((g.demoEmpty && !state.meta.demoEmpty) ||
           (g.demoModelId && window.AT_SEED.DEMO_MODELS[g.demoModelId] &&
             (state.meta.demoEmpty || g.demoModelId!==(state.meta.demoModelId||state.meta.demoModel)))){
          if(state.sessionDirty?.count)throw Error("تغيّر النموذج مع وجود تغييرات محلية. راجع المزامنة.");
          seenDocMeta.clear();
          state.pendingQueue=[];
          state.sessionDirty=window.AT_STATE.emptyDirty();
          state.meta.fallbackSeed=true;
        }
      }
    }
    if(state.meta?.fallbackSeed && !state.sessionDirty?.count && !state.pendingQueue?.length){
      for(const snap of docSnapshots){
        if(!snap?.exists())continue;
        const gov=snap.key==="national_summary"?snap.val():snap.val()?.national_summary;
        const bureau=gov?.accounts?.find?.(a=>a?.role==="DJS-BUREAU" && /^DJS-MODEL_\d+-\d{2}$/.test(a.username));
        const model=gov?.demoEmpty?"":gov?.demoModelId || bureau?.username.split("-")[1];
        if(!gov?.demoEmpty && (!model || !window.AT_SEED.DEMO_MODELS[model]))continue;
        for(const key of ["accounts","entities","directorates","representatives","associations","dossiers","candidates","appeals","results","archive","files","notifications","auditLogs","inboxAttachments","fieldReports"])state[key]=[];
        state.meta.demoEmpty=!!gov?.demoEmpty;
        delete state.meta.previousModel;
        state.meta.demoModelId=model;
        state.meta.demoModel=model;
        state.meta.demoModelLabel=gov?.demoEmpty?"لا يوجد نموذج نشط":window.AT_SEED.DEMO_MODELS[model].label;
        delete state.meta.fallbackSeed;
        break;
      }
    }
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
      if (Array.isArray(g.directorates)) {
        const byId=new Map(window.state.directorates.map(d=>[d.id,d]));
        g.directorates.forEach(d=>{if(d?.id)byId.set(d.id,d);});
        window.state.directorates=Array.from(byId.values());
      }
      if (Array.isArray(g.entities)) g.entities.forEach(e => {
        if (!e?.id)return;
        const old=entMap.get(e.id);
        const base=shouldReplace(old,e,docStamp)?{...e,updatedAt:e.updatedAt||docStamp}:old;
        const route=(old?.notificationUpdatedAt||"")>(e.notificationUpdatedAt||"")?old:e;
        if(base) entMap.set(e.id,route.notificationUpdatedAt?{...base,notificationEmail:route.notificationEmail||"",notificationUpdatedAt:route.notificationUpdatedAt}:base);
      });
      if(g.representatives) Object.values(g.representatives).forEach(r => {
        if(repMap.get(r?.id)?.status==="DELETED" && r?.status!=="DELETED")return;
        if (r?.id && shouldReplace(repMap.get(r.id), r, docStamp)) repMap.set(r.id, { ...r, updatedAt: r.updatedAt || docStamp });
      });
      if (Array.isArray(g.notifications)) g.notifications.forEach(n => n?.id && nMap.set(n.id, n));
      if (g.scope === "national_summary" || idKey === "national_summary") {
        if (g.settings) window.state.settings = { ...window.state.settings, ...window.AT_PERMS.getSettings(g.settings) };
        if (g.permissions) window.state.permissions = { ...window.state.permissions, ...g.permissions };
      }
    };

    docSnapshots.forEach(snap => {
      if (!snap || !snap.exists()) return;
      // A single RTDB document also implements forEach, which iterates its fields.
      if (/^(national_summary|wilaya_[0-9]{2})$/.test(snap.key||"")) processSingleGovObj(snap.val(),snap.key);
      else iterateSnapshotDocs(snap, processSingleGovObj);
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
    window.state.accounts = Array.from(accMap.values()).filter(a=>
      a.role!=="REP" || !a.entityId || repMap.get(a.entityId)?.status!=="DELETED");
    for(const a of window.state.accounts) {
      const r=a.role==="REP" && repMap.get(a.entityId);
      if(r && r.status==="APPROVED" && r.wilaya===a.wilaya && r.accessCode)a.code=r.accessCode;
    }
    for(const r of repMap.values())window.AT_MAIL?.discardOldCodes?.(r);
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
      if (window.state.sessionDirty?.fileIds?.includes(fid) || window.state.sessionDirty?.deletedFiles?.includes(fid)) return;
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

      if(["SESSION_PROGRESS","NOT_HELD"].includes(report.documentKind)){
        changed=true;
        return;
      }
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
        const result={...fieldReportsMap.get(report.id)};
        // Keep the submitted report intact. Resolve only the designated model participant.
        if(dossier.source==="MODEL" && dossier.practiceMemberId && dossier.repSession &&
           dossier.repSession.repId===report.repId && result.attendanceSheet){
          const members=Object.values(dossier.members||{});
          const index=members.findIndex(m=>m.mailId===dossier.practiceMemberId && m.name===dossier.repName);
          if(index>=0)result.attendanceSheet=Object.values(result.attendanceSheet).map(row=>
            row.memberId==="M-"+(index+1) && row.name==="عضو" ? {...row,name:members[index].name} : row);
        }
        results.set(report.id,result);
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
      if(window.state.pendingQueue?.length)window.state.pendingQueue=window.state.pendingQueue.filter(currentNotice);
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
        if (sum.settings) window.state.settings = { ...window.state.settings, ...window.AT_PERMS.getSettings(sum.settings) };
      }

      if (scope.preLogin) {
        const govSnap = await window.FB.get(window.FB.ref(window.FB.db, COLS.governance));
        mergeGovDocs([govSnap]);
        // Pre-login reads never seed the cloud automatically.
      } else if (scope.isNat) {
        const [clubsSnap, govSnap, filesSnap, archiveSnap, reportsSnap] = await Promise.all([
          window.FB.get(window.FB.ref(window.FB.db, COLS.clubs)),
          window.FB.get(window.FB.ref(window.FB.db, COLS.governance)),
          window.FB.get(window.FB.ref(window.FB.db, COLS.files)),
          window.FB.get(window.FB.ref(window.FB.db, COLS.archive)),
          window.FB.get(window.FB.ref(window.FB.db, COLS.fieldReports))
        ]);
        mergeGovDocs([govSnap]);
        mergeClubSnapshot(clubsSnap);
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
        mergeGovDocs([natGovSnap, wGovSnap]);
        mergeClubSnapshot(clubsSnap);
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
    unsubscribers.forEach(fn => { try { fn(); } catch (e) { U?.recordError?.("sync.stopListeners", e); } });
    unsubscribers = [];
    overviewRequest = null;
  }

  function removeClubByKey(clubId) {
    if (!clubId || !window.state) return false;
    const prev = window.state.associations.length;
    window.state.associations = window.state.associations.filter(a => a.id !== clubId && sanitizeKey(a.id, "club") !== clubId);
    if (window.state.associations.length === prev) return false;
    const keep = x => x.assocId !== clubId && sanitizeKey(x.assocId, "club") !== clubId;
    window.state.dossiers = window.state.dossiers.filter(keep);
    window.state.candidates = window.state.candidates.filter(keep);
    window.state.appeals = window.state.appeals.filter(keep);
    window.state.results = window.state.results.filter(keep);
    seenDocMeta.delete(`club:${clubId}`);
    return true;
  }

  function removeFileByKey(fileKey) {
    if (!fileKey || !window.state) return false;
    if (window.state.sessionDirty?.fileIds?.some(id => sanitizeKey(id,"file") === fileKey)) return false;
    const prev = window.state.files.length;
    window.state.files = window.state.files.filter(f => f.id !== fileKey && sanitizeKey(f.id, "file") !== fileKey);
    seenDocMeta.delete(`file:${fileKey}`);
    return window.state.files.length !== prev;
  }

  function removeArchiveByKey(arcKey) {
    if (!arcKey || !window.state) return false;
    const prev = (window.state.archive || []).length;
    window.state.archive = (window.state.archive || []).filter(a => a.id !== arcKey && sanitizeKey(a.id, "arc") !== arcKey);
    seenDocMeta.delete(`arc:${arcKey}`);
    return (window.state.archive || []).length !== prev;
  }

  function removeFieldReportByKey(reportKey) {
    if (!reportKey || !window.state) return false;
    const prev = (window.state.fieldReports || []).length;
    window.state.fieldReports = (window.state.fieldReports || []).filter(r => r.id !== reportKey && sanitizeKey(r.id, "rep") !== reportKey);
    seenDocMeta.delete(`field-report:${reportKey}`);
    return (window.state.fieldReports || []).length !== prev;
  }

  function listenCollectionChanges(targetRef, mergeFn, onRemoveFn, schedule) {
    const canChild = typeof window.FB.onChildAdded === "function" && typeof window.FB.onChildChanged === "function";
    if (!canChild) {
      unsubscribers.push(window.FB.onValue(targetRef, snap => {
        if (mergeFn === mergeGovDocs ? mergeGovDocs([snap]) : mergeFn(snap)) schedule();
      }));
      return;
    }
    // RTDB replays every existing child at startup. Merge a burst as one
    // collection, retaining the latest value for each key, including re-adds.
    const pending = new Map();
    const removed = new Set();
    const flush = () => {
      let changed = false;
      for (const key of removed) if (onRemoveFn(key)) changed = true;
      removed.clear();
      if (!pending.size) return changed;
      const rows = Array.from(pending.values());
      pending.clear();
      const snapshot = {exists: () => true, forEach: fn => rows.forEach(fn)};
      // Governance needs the individual document keys for scope/model changes.
      return (mergeFn === mergeGovDocs ? mergeGovDocs(rows) : mergeFn(snapshot)) || changed;
    };
    const handleChild = childSnap => {
      pending.set(childSnap.key, childSnap);
      schedule(flush, mergeFn === mergeGovDocs);
    };
    unsubscribers.push(
      window.FB.onChildAdded(targetRef, handleChild),
      window.FB.onChildChanged(targetRef, handleChild)
    );
    if (typeof window.FB.onChildRemoved === "function" && typeof onRemoveFn === "function") {
      unsubscribers.push(window.FB.onChildRemoved(targetRef, childSnap => {
        pending.delete(childSnap.key);
        removed.add(childSnap.key);
        schedule(flush);
      }));
    }
  }

  function attachRealtimeListeners() {
    stopListeners();
    if (!window.FB) return;
    const mode = window.AT_PERMS.getSettings().syncMode || "realtime";
    if (mode !== "realtime") return;

    const scope = getActiveScope();
    if (scope.preLogin) return;

    const owner = window.currentUser;
    const state = window.state;
    const batches = new Set();
    let timer = null, active = true, changed = false, governance = null;
    unsubscribers.push(() => {
      active = false;
      if (timer !== null) clearTimeout(timer);
      batches.clear();
      governance = null;
    });
    const commitBatch = () => {
      timer = null;
      if (!active || window.currentUser !== owner || window.state !== state) return;
      const work = Array.from(batches);
      batches.clear();
      // A model change can clear stale records, so process it before its clubs.
      if (governance) work.unshift(governance);
      governance = null;
      for (const merge of work) if (merge()) changed = true;
      if (!changed) return;
      changed = false;
      lastSyncTime = new Date().toLocaleTimeString("fr-DZ");
      window.AT_STATE.persistLocal();
      setCloud(true);
      window.AT_STATE.emit("state:changed", { source: "remote" });
      void window.AT_FLOWS?.restoreMemberNames?.();
    };
    // Fixed window rather than a trailing debounce: a continuous stream
    // cannot postpone a checkpoint or removal indefinitely.
    const onRemoteChange = (merge, first = false) => {
      if (!active) return;
      if (first) governance = merge;
      else if (merge) batches.add(merge);
      else changed = true;
      if (timer === null) timer = setTimeout(commitBatch, 32);
    };

    try {
      const stateRefTarget = window.FB.stateRef || window.FB.ref(window.FB.db, STATE_PATH);
      unsubscribers.push(
        window.FB.onValue(stateRefTarget, snap => {
          if (!snap.exists()) return;
          const sum = snap.val()?.summary;
          if (!sum || sum.originDevice === U.getDeviceId()) return;
          window.state.cloudSummary = sum;
          if (sum.settings) window.state.settings = { ...window.state.settings, ...window.AT_PERMS.getSettings(sum.settings) };
          onRemoteChange();
        })
      );

      if(window.currentUser?.role==="ADMIN-ALL"){
        const actor=window.currentUser;
        unsubscribers.push(window.FB.onValue(window.FB.ref(window.FB.db,COLS.audit+"/watch"),snap=>{
          if(actor!==window.currentUser)return;
          window.AT_STATE.receiveAlerts?.(snap.val());
          if(document.getElementById("auditWatch"))window.App?.render?.(true);
        },()=>window.UI?.toast?.("تعذّر تحديث تنبيهات السجل","warn")));
      }
      if (scope.isNat) {
        listenCollectionChanges(window.FB.ref(window.FB.db, COLS.governance), mergeGovDocs, null, onRemoteChange);
        listenCollectionChanges(window.FB.ref(window.FB.db, COLS.clubs), mergeClubSnapshot, removeClubByKey, onRemoteChange);
        listenCollectionChanges(window.FB.ref(window.FB.db, COLS.files), mergeFilesSnapshot, removeFileByKey, onRemoteChange);
        listenCollectionChanges(window.FB.ref(window.FB.db, COLS.archive), mergeArchiveSnapshot, removeArchiveByKey, onRemoteChange);
        listenCollectionChanges(window.FB.ref(window.FB.db, COLS.fieldReports), mergeFieldReports, removeFieldReportByKey, onRemoteChange);
      } else {
        const w = scope.wilaya;
        listenCollectionChanges(scopedCollectionRef(COLS.clubs, w), mergeClubSnapshot, removeClubByKey, onRemoteChange);
        unsubscribers.push(
          window.FB.onValue(window.FB.ref(window.FB.db, `${COLS.governance}/national_summary`), snap => {
            if (mergeGovDocs([snap])) onRemoteChange();
          }),
          window.FB.onValue(window.FB.ref(window.FB.db, `${COLS.governance}/wilaya_${sanitizeKey(w, "00")}`), snap => {
            if (mergeGovDocs([snap])) onRemoteChange();
          })
        );
        listenCollectionChanges(scopedCollectionRef(COLS.files, w), mergeFilesSnapshot, removeFileByKey, onRemoteChange);
        listenCollectionChanges(scopedCollectionRef(COLS.archive, w), mergeArchiveSnapshot, removeArchiveByKey, onRemoteChange);
        listenCollectionChanges(scopedCollectionRef(COLS.fieldReports, w), mergeFieldReports, removeFieldReportByKey, onRemoteChange);
      }
    } catch (e) {
      console.warn("تعذر تشغيل المستمعات اللحظية:", e);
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
    const user = window.currentUser, state = window.state;
    let fsOk = await flushSessionChanges(false);
    if (user !== window.currentUser || state !== window.state) return;
    const mailRes = window.AT_MAIL?.retryPendingFiles
      ? await window.AT_MAIL.retryPendingFiles(true)
      : { total: 0, succeeded: 0 };

    if (user !== window.currentUser || state !== window.state) return;
    // A manual retry in session mode also needs an acknowledgement for the new Drive IDs.
    if (mailRes.total && window.AT_PERMS.getSettings().syncMode === "session" && state.sessionDirty?.count) {
      fsOk = await flushSessionChanges(false);
      if (user !== window.currentUser || state !== window.state) return;
    }
    const queue=getDataSyncQueue();
    const complete = Boolean(window.FB && fsOk && !window.state.sessionDirty?.count &&
      !queue.some(x=>!["FILE_UPLOAD","FILE_MAIL"].includes(x.kind)));
    const uploads=queue.filter(x=>x.kind==="FILE_UPLOAD").length;
    const letters=queue.filter(x=>x.kind==="FILE_MAIL").length+getNoticeQueue().length;
    setCloud(complete);
    window.App?.render?.();
    const msg = `Firebase Realtime DB: ${complete ? "متزامن" : "معلّق"} | الملفات: ${mailRes.succeeded}/${mailRes.total} | Drive معلّق: ${uploads} | بريد معلّق: ${letters}`;
    window.UI?.toast?.(msg, complete && !uploads && !letters && mailRes.total===mailRes.succeeded ? "ok" : "warn");
  }

  let retryingNotices = false;
  function ownMinutes(op,user) {
    const p=op.payload, r=p?.recipient;
    return user?.role==="INSPECTION" && p?.type==="PV_ACCREDITED" && p.reportId &&
      p.owner===user.username && r?.wilaya===user.wilaya &&
      ["association","representative"].includes(r.kind);
  }

  let resumeTimer;
  function resumeMinutes() {
    const user=window.currentUser;
    if(user?.role!=="INSPECTION")return;
    clearTimeout(resumeTimer);
    resumeTimer=setTimeout(async()=>{
      if(user!==window.currentUser || !getNoticeQueue().some(op=>ownMinutes(op,user) && op.retries<5))return;
      if(await window.AT_MAIL.ensureBridge() && user===window.currentUser)await retryEmailNotices("",true);
    },1200);
  }
  window.addEventListener?.("online",resumeMinutes);
  window.addEventListener?.("focus",resumeMinutes);

  async function retryEmailNotices(noticeId = "", automatic=false) {
    if (retryingNotices || !window.AT_MAIL?.canRetryNotices()) return;
    const user = window.currentUser;
    const noticeOps=getNoticeQueue().filter(op=>op.payload && (!noticeId || noticeId===op.id) &&
      (!op.payload.reportId || !op.payload.owner || ownMinutes(op,user)) &&
      (!automatic || (ownMinutes(op,user) && op.retries<5 &&
       /^(BRIDGE_SESSION_REQUIRED|BRIDGE_CREDENTIAL_REJECTED|BRIDGE_NETWORK_ERROR|BRIDGE_BUSY_LOCK_TIMEOUT|MAIL_REPORT_NOT_FOUND|HTTP_5\d\d)$/.test(op.lastError))));
    let noticesOk = 0;
    retryingNotices = true;
    try {
      for (const op of noticeOps) {
        if (user !== window.currentUser || !window.AT_MAIL.canRetryNotices()) break;
        const result = await window.AT_MAIL.postNotice(op.payload, op.id, true);
        if (user !== window.currentUser) return;
        if(["CODE_SUPERSEDED","MEETING_EXPIRED"].includes(result.error)){
          window.AT_STATE.dequeueSyncOp(op.id);
          continue;
        }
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
    if(automatic){
      if(noticesOk) window.UI?.toast?.(`تأكد إرسال ${noticesOk} من إشعارات المحاضر المعلقة.`,"ok");
      return;
    }
    openSyncQueueModal();
    window.UI?.toast?.(`تأكّد إرسال ${noticesOk} من ${noticeOps.length} إشعارًا بالبريد.`, noticesOk === noticeOps.length ? "ok" : "warn");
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
      REP_SYNC_REQUIRED: "انتظر مزامنة سجل الممثل مع الولاية قبل إرسال الرمز",
      BRIDGE_SESSION_REQUIRED: "تحقق من جلسة Google وصلاحيات الدور",
      BRIDGE_OPERATION_FORBIDDEN: "اعتماد الجسر لا يتضمن صلاحية إرسال البريد (mail) أو الإجراء غير مسموح لهذا الحساب",
      BRIDGE_CREDENTIAL_REJECTED: "لم يتم تأكيد هوية الحساب وصلاحياته",
      BRIDGE_MAIL_SEND_FAILED: "تعذّر إرسال البريد من خادم Apps Script",
      DRIVE_STORAGE_NOT_CONFIRMED: "لم يؤكد الجسر حفظ الملف في Drive",
    MAIL_UNCONFIRMED: "لم يؤكد الجسر إرسال البريد",
      MAIL_REPORT_PDF_FAILED: "تعذر إنشاء ملف المحضر",
            MAIL_REPORT_NOT_FOUND: "المحضر غير متاح بعد في الأرشيف السحابي"
    };

    const storage=window.AT_STATE.getStorageStatus?.()?.status;
    const localLabel=({failed:"تعذّر الحفظ",pending:"بانتظار التأكيد",indexedDB:"محفوظ في IndexedDB",localStorage:"محفوظ محليًا"})[storage]||"غير مؤكّد";
    const renderRow = q => `<tr>
      <td><b>${U.esc(q.label)}</b><div class="small muted">${U.esc(q.kind)}</div>
        ${q.payload?.reportId ? `<div>${q.payload.recipient?.kind==="representative"?"ممثل المديرية":"الجمعية"} · ${U.esc(q.payload.reportId)}</div>
        <div class="small">تاريخ الإنشاء ${U.esc(q.createdAt?.replace("T"," ").slice(0,19)||"غير مسجل")}</div>`:""}</td>
      <td class="small">${U.esc(q.lastError === "BRIDGE_SESSION_REQUIRED" && q.kind === "FILE_UPLOAD" ? "تحقّق من جلسة Google وصلاحيات Drive. الملف لم يُرفع بعد" : mailErrors[q.lastError] || q.lastError || "—")}</td>
      <td>${Number(q.retries || 1)}</td>
      <td class="small">${U.esc((q.updatedAt || "").replace("T", " ").slice(0, 19))}
        ${canRetryNotices && q.kind === "EMAIL_NOTICE" && q.payload ? `<button type="button" class="btn btn-sm" data-notice="${U.esc(q.id)}" onclick="AT_SYNC.retryEmailNotices(this.dataset.notice)">إعادة هذه الرسالة</button>` : ""}</td>
    </tr>`;
    const columns = ["العملية / الملف", "آخر خطأ مسجّل", "المحاولات", "آخر محاولة"];

    window.UI.openModal(
      "حالة المزامنة وطابور العمليات",
      `<div class="cards" style="margin-bottom:12px">
        <div class="stat"><b>${window.FB ? "مهيّأ" : "محلي"}</b><span>Realtime DB</span></div>
        <div class="stat blue"><b>${mode === "realtime" ? "لحظية" : "جلسة"}</b><span>نمط المزامنة</span></div>
        <div class="stat ${dirtyCount ? "warn" : ""}"><b>${dirtyCount}</b><span>تعديلات غير مرفوعة</span></div>
        <div class="stat ${queue.length ? "dang" : ""}"><b>${queue.length}</b><span>عمليات بانتظار الإعادة</span></div>
      </div>
      <div class="alert alert-info">
        <b>الحفظ على الجهاز</b> ${U.esc(localLabel)} ·
        <b>Firebase</b> ${dirtyCount||queue.some(x=>!["FILE_MAIL","FILE_UPLOAD"].includes(x.kind))?"تعديلات معلّقة":lastSyncTime&&!lastSyncError?"آخر مزامنة مؤكدة":"بانتظار التأكيد"} ·
        <b>Drive</b> ${queue.filter(x=>x.kind==="FILE_UPLOAD").length} بانتظار الرفع ·
        <b>البريد</b> ${notices.length+queue.filter(x=>x.kind==="FILE_MAIL").length} بانتظار الإرسال<br>
        <b>نطاق الاستعلام الفعّال:</b> ${scope.isNat ? "الوطن كامل (صلاحية وطنية)" : `مقيّد بولاية ${U.esc(U.wName(scope.wilaya))}`}<br>
        <b>العنوان المعتمد:</b> <code class="ltr">${U.esc(window.FB?.dbUrl || window.AT_CONFIG?.firebase?.databaseURL || DEFAULT_FB_DB_URL)}</code><br>
        <b>آخر مزامنة ناجحة:</b> ${U.esc(lastSyncTime || "لم تتأكد بعد")}
        ${lastSyncError ? `<br><span style="color:var(--danger)"><b>آخر خطأ:</b> ${U.esc(lastSyncError)}</span>` : ""}
      </div>
      ${window.UI.table(columns, queue.map(renderRow), "لا توجد عمليات بيانات أو ملفات في طابور إعادة المحاولة.")}
      ${notices.length ? `
        <h3>إشعارات البريد غير المرسلة (${notices.length})</h3>
        <p class="small muted">${driveOnly ? "الإرسال بالبريد معطّل لهذا الحساب. بقيت هذه الإشعارات للمراجعة." : demoNoticeRouting ? "تُرسل إشعارات التجربة إلى بريد الفئة المستقبلة. تخضع العمليات لصلاحيات حساب Google." : canRetryNotices ? "يمكن إعادة محاولة إرسال الإشعارات من الزر أدناه." : "تحقّق من صلاحية إرسال البريد لهذا الحساب."}</p>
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
    resumeMinutes,
    replaceDemoModel,
    openSyncQueueModal
  };
})();
