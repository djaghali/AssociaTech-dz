const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

// Isolated unit tests for Track 2 reliability upgrades:
// 1. Privacy-safe bounded in-memory error log (no localStorage writes)
// 2. IndexedDB mirror & QuotaExceededError fallback recovery
// 3. Guard against overwriting newer unsynced local edits
// 4. Health panel rendering storage status + error log (ADMIN-ALL only)

const lsMap = new Map();
let throwQuota = false;
const toasts = [];
const idbStores = new Map(); // dbName -> Set(storeNames)
const idbData = new Map();   // dbName:store:key -> value

function makeIdb() {
  return {
    open(name) {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        if (!idbStores.has(name)) idbStores.set(name, new Set());
        const storeSet = idbStores.get(name);
        const db = {
          objectStoreNames: { contains: s => storeSet.has(s) },
          createObjectStore: s => { storeSet.add(s); return {}; },
          close() {},
          transaction(storeName) {
            const tx = {
              oncomplete: null,
              onerror: null,
              objectStore() {
                return {
                  put(val, key) {
                    idbData.set(`${name}:${storeName}:${key}`, val);
                    return { result: key };
                  },
                  get(key) {
                    const gReq = { result: undefined, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      gReq.result = idbData.get(`${name}:${storeName}:${key}`);
                      gReq.onsuccess?.();
                    });
                    return gReq;
                  }
                };
              }
            };
            queueMicrotask(() => tx.oncomplete?.());
            return tx;
          }
        };
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    }
  };
}

const localStorageMock = {
  get length() { return lsMap.size; },
  key(i) { return Array.from(lsMap.keys())[i] ?? null; },
  getItem(k) { return lsMap.has(k) ? lsMap.get(k) : null; },
  setItem(k, v) {
    if (throwQuota) {
      const err = new Error("QuotaExceededError");
      err.name = "QuotaExceededError";
      throw err;
    }
    lsMap.set(k, String(v));
  },
  removeItem(k) { lsMap.delete(k); }
};

const w = {
  App: { role: () => w.currentUser?.role || "" },
  UI: { toast: (m, t) => toasts.push([t, m]) },
  AT_MAIL: { bridgeConnected: () => true },
  AT_SYNC: { isCloudLoading: () => false, getLastSyncTime: () => "10:00" }
};
const ctx = vm.createContext({
  window: w,
  console,
  Date,
  JSON,
  Map,
  Set,
  Promise,
  Intl,
  Math,
  Number,
  String,
  Array,
  Object,
  RegExp,
  Error,
  encodeURIComponent,
  queueMicrotask,
  setTimeout,
  clearTimeout,
  indexedDB: makeIdb(),
  localStorage: localStorageMock,
  document: { getElementById: () => null },
  crypto: require("node:crypto").webcrypto
});

vm.runInContext(fs.readFileSync("js/config.js", "utf8"), ctx);
vm.runInContext(fs.readFileSync("js/permissions.js", "utf8"), ctx);
vm.runInContext(fs.readFileSync("js/seed.js", "utf8"), ctx);
vm.runInContext(fs.readFileSync("js/state.js", "utf8"), ctx);
vm.runInContext(fs.readFileSync("js/health.js", "utf8"), ctx);

(async () => {
  const U = w.AT_UTILS;
  const S = w.AT_STATE;

  // 1) Error log masks NINs, strips URLs, caps at 50, never touches localStorage
  const lsBefore = lsMap.size;
  for (let i = 0; i < 60; i++) {
    U.recordError("test.scope", `Fail ${i} NIN 123456789012345678 at https://secret.example.com/tok`, "ERR");
  }
  assert.equal(lsMap.size, lsBefore, "error log must not write to localStorage");
  const errs = U.getErrors();
  assert.equal(errs.length, 50, "error log must be capped at 50");
  assert.doesNotMatch(errs[0].message, /123456789012345678/);
  assert.doesNotMatch(errs[0].message, /secret\.example\.com/);
  assert.match(errs[0].message, /\[URL\]/);
  U.clearErrors();
  assert.equal(U.getErrors().length, 0);

  // 2) QuotaExceededError activates IndexedDB fallback and records error + warning toast
  w.state = S.loadLocal();
  w.state.meta.rev = 7;
  w.state.meta.demoModel = "MODEL_5";
  delete w.state.meta.fallbackSeed;
  w.state.pendingQueue = [{ id: "OP-1", kind: "RTDB_BATCH", label: "Queued edit", retries: 1 }];
  w.state.sessionDirty = S.emptyDirty();
  w.state.sessionDirty.count = 1;

  throwQuota = true;
  S.persistLocal();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(S.getStorageStatus().idbFallback, true);
  assert.ok(U.getErrors().some(e => e.scope === "state.localStorage" && e.code === "QuotaExceededError"));
  assert.equal(toasts.length, 1);

  // 3) Fresh boot with empty localStorage recovers full state from IndexedDB mirror
  throwQuota = false;
  lsMap.clear();
  w.state = S.loadLocal();
  assert.equal(w.state.meta.fallbackSeed, true);
  const restored = await S.restoreStateFromIdb();
  assert.equal(restored, true);
  assert.equal(w.state.meta.demoModel, "MODEL_5");
  assert.equal(w.state.meta.rev, 7);
  assert.equal(w.state.pendingQueue.length, 1);
  assert.equal(w.state.pendingQueue[0].id, "OP-1");

  // 4) Does NOT overwrite newer unsynced local edits
  w.state.meta.rev = 2;
  w.state.sessionDirty = S.emptyDirty();
  w.state.sessionDirty.count = 1;
  delete w.state.meta.fallbackSeed;
  const overwritten = await S.restoreStateFromIdb();
  assert.equal(overwritten, false);
  assert.equal(w.state.meta.rev, 2);

  // 5) Health panel renders fallback warning & sanitized local errors for ADMIN-ALL only
  w.currentUser = { role: "DJS-BUREAU", wilaya: "04" };
  assert.equal(w.AT_HEALTH.render(), "");
  w.currentUser = { role: "ADMIN-ALL", wilaya: "00" };
  const html = w.AT_HEALTH.render();
  assert.match(html, /وضع احتياطي \(IndexedDB\)/);
  assert.match(html, /QuotaExceededError/);
  assert.match(html, /سجل الأخطاء المحلية/);
  w.AT_HEALTH.clearErrors();
  assert.equal(U.getErrors().length, 0);

  // Same RTDB revision, older non-empty localStorage, newer offline edit in IDB.
  w.state.meta.rev=9;
  w.state.sessionDirty=S.emptyDirty();
  w.state.pendingQueue=[];
  assert.equal(await S.persistLocal(),true);
  throwQuota=true;
  S.markSessionDirty({files:true,fileIds:["offline-item"]});
  S.enqueueSyncOp({id:"FILE:offline-item",kind:"FILE_UPLOAD",targetId:"offline-item"});
  assert.equal(await S.persistLocal(),true);
  w.state=S.loadLocal();
  assert.equal(w.state.pendingQueue.length,0);
  assert.equal(await S.restoreStateFromIdb(),true);
  assert.equal(w.state.meta.rev,9);
  assert.equal(w.state.pendingQueue[0].targetId,"offline-item");
  assert.equal(w.state.sessionDirty.count,1);
  assert.equal(w.state._localSeq,undefined);

  // A decision grows the snapshot beyond quota after the preflight succeeded.
  throwQuota=false;
  assert.equal(await S.persistLocal(),true);
  const row={id:"demo",status:"PENDING"};
  w.state.results=[row];
  const before=w.state.sessionDirty.count, length=w.state.archive.length;
  const commit=S.decision(row);
  row.status="APPROVED";
  w.state.archive.unshift({id:"test"});
  throwQuota=true;
  ctx.indexedDB=undefined;
  let writes=0;
  w.FB={};
  w.AT_SYNC.flushSessionChanges=async()=>{writes++;return true;};
  await assert.rejects(commit({archive:true}),/LOCAL_SAVE_FAILED/);
  assert.equal(writes,0);
  assert.equal(row.status,"PENDING");
  assert.equal(w.state.archive.length,length);
  assert.equal(w.state.sessionDirty.count,before);
  assert.equal(S.getStorageStatus().idbFallback,false);
  assert.equal(S.getStorageStatus().status,"failed");
  assert.equal(S.savingDecision(),false);
  assert.equal(await S.persistLocal(),false);
  throwQuota=false;
  assert.equal(await S.persistLocal(),true);
  assert.equal(S.getStorageStatus().status,"localStorage");
  const ok=S.decision(row);
  row.status="APPROVED";
  await ok({archive:true});
  assert.equal(row.status,"APPROVED");
  U.recordError("mail.upload","PrivateName@example.com");
  assert.doesNotMatch(JSON.stringify(U.diagnostics()),/PrivateName|example.com/);
  console.log("PASS same-revision recovery, no storage, rollback, recovery, sanitized counters");
  console.log("PASS track2-reliability: error log, IDB mirror/fallback, dirty guard, and health panel");
})().catch(e => {
  console.error(e);
  process.exit(1);
});
