const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const crypto = require("node:crypto");

// 1. Verify Code.gs authorize canMail + REP_APPROVED registeredNotice + mailUpdatedAt precedence
const props = new Map();
const mail = [];
const records = {};
const cache = new Map();
let lock = false;

const gsCtx = vm.createContext({
  console, Date, JSON,
  ContentService: { MimeType: { JSON: "json" }, createTextOutput: s => ({ setMimeType() { return JSON.parse(s); } }) },
  PropertiesService: {
    getScriptProperties: () => ({
      getProperty: k => props.get(k),
      setProperty: (k, v) => props.set(k, v),
      getProperties: () => Object.fromEntries(props),
      setProperties: x => Object.entries(x).forEach(([k, v]) => props.set(k, v)),
      deleteProperty: k => props.delete(k)
    })
  },
  LockService: { getScriptLock: () => ({ tryLock() { if (lock) return false; lock = true; return true; }, releaseLock() { lock = false; } }) },
  CacheService: { getScriptCache: () => ({ get: k => cache.get(k), put: (k, v) => cache.set(k, v), remove: k => cache.delete(k) }) },
  DriveApp: { getFoldersByName: () => ({ hasNext: () => false }) },
  UrlFetchApp: {
    fetch: url => {
      const path = url.replace(/^.*app\//, "").replace(/\.json$/, "");
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(records[path] || null), getAllHeaders: () => ({}) };
    }
  },
  Utilities: {
    computeDigest: (alg, s) => Array.from(crypto.createHash("sha256").update(s).digest()),
    DigestAlgorithm: { SHA_256: "sha256" },
    Charset: { UTF_8: "utf8" }
  }
});
vm.runInContext(fs.readFileSync("apps-script/Code.gs", "utf8"), gsCtx);
gsCtx.sendGmail_=(...args)=>mail.push(args);
const send = p => gsCtx.doPost({ postData: { contents: JSON.stringify(p) } });

const mailCred = "M".repeat(43);
const driveCred = "D".repeat(43);
props.set("PORTAL_STATIC_BRIDGE_GRANTS", JSON.stringify([
  { role: "DJS-BUREAU", username: "DJS-MODEL_2-04", wilaya: "04", allow: ["mail", "upload", "file"], tokenHash: gsCtx.bridgeDigest_(mailCred) },
  { role: "DJS-DIRECTOR", username: "DIR-04", wilaya: "04", allow: ["upload", "file"], tokenHash: gsCtx.bridgeDigest_(driveCred) }
]));

const authMail = send({ action: "authorize", portalAuth: { credential: mailCred, role: "DJS-BUREAU", username: "DJS-MODEL_2-04" } });
assert.deepEqual(authMail, { ok: true, driveOnly: false, canMail: true, personal: false });

const authNoMail = send({ action: "authorize", portalAuth: { credential: driveCred, role: "DJS-DIRECTOR", username: "DIR-04" } });
assert.deepEqual(authNoMail, { ok: true, driveOnly: false, canMail: false, personal: false });

records["associatech_dz_governance/national_summary/representatives"] = [
  { id: "REP-1", wilaya: "04", status: "PENDING", email: "old@example.invalid" }
];
records["associatech_dz_governance/wilaya_04/representatives"] = [
  { id: "REP-1", wilaya: "04", status: "APPROVED", accessCode: "REP-04-ABC123", email: "new@example.com", mailUpdatedAt: "2026-12-26T10:00:00.000Z" }
];

const forbiddenNotice = send({
  action: "registeredNotice",
  mode: "registered",
  noticeId: "MAIL-NOTICE-REP-1",
  routeKind: "representative",
  recipient: { kind: "representative", id: "REP-1", wilaya: "04" },
  subject: "[AssociaTech-DZ] اعتمادكم كممثل لمديرية الشباب والرياضة",
  body: "رمز الدخول: REP-04-ABC123",
  portalAuth: { credential: driveCred, role: "DJS-DIRECTOR", username: "DIR-04" }
});
assert.equal(forbiddenNotice.ok, false);
assert.equal(forbiddenNotice.error, "BRIDGE_OPERATION_FORBIDDEN");

const okNotice = send({
  action: "registeredNotice",
  mode: "registered",
  noticeId: "MAIL-NOTICE-REP-2",
  routeKind: "representative",
  recipient: { kind: "representative", id: "REP-1", wilaya: "04" },
  subject: "[AssociaTech-DZ] اعتمادكم كممثل لمديرية الشباب والرياضة",
  body: "رمز الدخول: REP-04-ABC123",
  portalAuth: { credential: mailCred, role: "DJS-BUREAU", username: "DJS-MODEL_2-04" }
});
assert.equal(okNotice.ok, true,okNotice.error);
assert.equal(okNotice.mailSent, true);
assert.equal(mail.at(-1)[0], "new@example.com");

const retry = (id,body) => send({
  action:"registeredNotice",mode:"registered",noticeId:"MAIL-NOTICE-"+id,
  routeKind:"representative",recipient:{kind:"representative",id:"REP-1",wilaya:"04"},
  subject:"[AssociaTech-DZ] رمز تطبيق الممثل",body,
  portalAuth:{credential:mailCred,role:"DJS-BUREAU",username:"DJS-MODEL_2-04",wilaya:"04"}
});
const count=mail.length;
assert.equal(retry("OLD","رمز الدخول: REP-04-111111").error,"CODE_SUPERSEDED");
assert.equal(retry("REPEAT","رمز الدخول: REP-04-ABC123").duplicate,true);
assert.equal(mail.length,count);
const grant={role:"DJS-BUREAU",wilaya:"04",allow:["file","upload","mail"],loginEmail:"test@example.invalid"};
for(let i=1;i<=13;i++){
  const auth={idToken:true,role:grant.role,wilaya:"04",username:"DJS-MODEL_"+i+"-04"};
  const can=a=>gsCtx.resolveOfficeGrant_([grant],a,grant.loginEmail,null);
  assert.equal(can(auth),grant);
  assert.equal(can({...auth,wilaya:"16"}),undefined);
  assert.equal(can({...auth,role:"ADMIN-ALL"}),undefined);
  assert.equal(gsCtx.resolveOfficeGrant_([grant],auth,"",null),undefined);
}
// 2. Verify email-bridge.js registered mode + canMail handling
(async () => {
  const user = { role: "DJS-DIRECTOR", wilaya: "04", username: "DIR-04" };
  const window = {
    currentUser: user,
    getPortalBridgeToken: async interactive => interactive ? "mock.google.session" : null,
    AT_CONFIG: { firebase: {apiKey:"mock"}, staticBridgeUrl: "https://example.invalid/exec", demoBridgeKey: "ATDZ-PAGES-DEMO-V1" },
    AT_UTILS: { uid: () => "MAIL-NOTICE-TEST", roleLabel: () => "role" },
    AT_PERMS: { getSettings: () => ({}) },
    AT_STATE: { enqueueSyncOp: () => {}, dequeueSyncOp: () => {} },
    UI: { formModal: async () => assert.fail("manual credential prompt"), toast: () => {} },
    App: { render: () => {} }
  };
  const mailCtx = vm.createContext({
    window,
    console,
    fetch: async (url, opt) => {
      const req = JSON.parse(opt.body);
      if (req.action === "noticeRouting") return { ok: true, json: async () => ({ ok: true, mode: "registered" }) };
      if (req.action === "authorize") assert.equal(req.portalAuth.idToken,"mock.google.session");
      if (req.action === "authorize") return { ok: true, json: async () => ({ ok: true, driveOnly: false, canMail: false }) };
      return { ok: true, json: async () => ({ ok: false, error: "BRIDGE_OPERATION_FORBIDDEN" }) };
    }
  });
  vm.runInContext(fs.readFileSync("js/email-bridge.js", "utf8"), mailCtx);
  const M = window.AT_MAIL;
  assert.equal((await M.bridgeGet({ action: "file", id: "F-1" })).error, "BRIDGE_SESSION_REQUIRED");
  assert.equal(await M.connectBridge(), true);
  assert.equal(M.canRetryNotices(), false);
  const denied = await M.sendMail("اعتمادكم كممثل لمديرية الشباب والرياضة", "body", {
    routeKind: "representative",
    recipient: { kind: "representative", id: "REP-1", wilaya: "04" }
  }, "REP_APPROVED");
  assert.equal(denied.ok, false);
  assert.match(denied.error, /mail/);

  // 3. Verify firebase-sync.js mergeGovDocs preserves newer wilaya approval over older national_summary
  const syncWindow = {
    currentUser: { role: "DJS-BUREAU", wilaya: "04", username: "DJS-MODEL_2-04" },
    AT_CONFIG: { collections: { clubs: "associatech_dz_clubs", dossiers: "associatech_dz_dossiers", governance: "associatech_dz_governance", files: "associatech_dz_files", archive: "associatech_dz_archive", audit: "associatech_dz_audit", fieldReports: "associatech_dz_field_reports" } },
    AT_UTILS: { getDeviceId: () => "DEV-1", uid: () => "OP-1" },
    AT_PERMS: { getSettings: () => ({}), withoutBridgeSecrets: x => x || {} },
    AT_STATE: {
      isNewerRecord: (a, b) => String(a || "") > String(b || ""),
      normalizeDirty: d => d || { count: 0 },
      persistLocal: () => {},
      emit: () => {},
      getSyncQueue: () => []
    },
    state: {
      associations: [], dossiers: [], candidates: [], appeals: [], results: [],
      files: [], archive: [], fieldReports: [], accounts: [], entities: [],
      representatives: [], notifications: [], settings: {}, permissions: {}
    }
  };
  const syncCtx = vm.createContext({ window: syncWindow, console, Date, setTimeout, clearTimeout });
  vm.runInContext(
    fs.readFileSync("js/firebase-sync.js", "utf8").replace("    getLastSyncTime,", "    mergeGovDocs, getLastSyncTime,"),
    syncCtx
  );
  const wSnap = {
    exists: () => true,
    key: "wilaya_04", forEach(){assert.fail("Do not treat a wilaya document as a collection");},
    val: () => ({
      scope: "wilaya_04",
      updatedAt: "2026-12-26T09:00:00.000Z",
      representatives: [{ id: "REP-1", wilaya: "04", status: "APPROVED", accessCode: "REP-04-NEW", mailUpdatedAt: "2026-12-26T09:00:00.000Z" }]
    })
  };
  const natSnap = {
    exists: () => true,
    key: "national_summary",
    val: () => ({
      scope: "national_summary",
      updatedAt: "2026-12-26T10:00:00.000Z",
      representatives: [{ id: "REP-1", wilaya: "04", status: "PENDING", mailUpdatedAt: "2026-12-25T10:00:00.000Z" }]
    })
  };
  syncWindow.AT_SYNC.mergeGovDocs([wSnap, natSnap]);
  assert.equal(syncWindow.state.representatives[0].status, "APPROVED");
  assert.equal(syncWindow.state.representatives[0].accessCode, "REP-04-NEW");

  console.log("PASS: rep approval mail routing, authorize canMail, registered file auth, and gov merge freshness");
})().catch(e => { console.error(e); process.exitCode = 1; });
