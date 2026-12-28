/**
 * AssociaTech-DZ — جسر البريد الإلكتروني و Google Drive ثنائي الاتجاه (Google Apps Script)
 * 1) Outbound: إرسال الإشعارات، بيانات الدخول، الاستدعاءات، وحفظ المرفقات في Drive.
 * 2) Inbound: قراءة الرسائل غير الموسومة بـ ATDZ_PROCESSED مع استخراج [CAND:...] / [APPEAL:...] و NIN وحالة التحقق.
 */

const PROJECT_ID = "associatech-dz-djf";
const RTDB_URL = "https://associatech-dz-djf-default-rtdb.europe-west1.firebasedatabase.app/";
const BRIDGE_HASH_PROPERTY = "PORTAL_BRIDGE_SECRET_SHA256";
const CENTRAL_EMAIL = "djaghalifateh@gmail.com";
const TEST_MAIL_ROUTING = {
  central: "djaghalifateh@gmail.com",
  representative: "billallouaar81@gmail.com",
  association: "champdetirainmlila@gmail.com",
  members: "popip0001000@gmail.com"
};
const DRIVE_FOLDER_NAME = "AssociaTech-DZ-Files";
const PROCESSED_LABEL = "ATDZ_PROCESSED";
const PROCESSED_PROP_KEY = "ATDZ_PROCESSED_MSG_IDS";
const MAX_INBOX_THREADS = 50;
const MAX_BODY_CHARS = 1500;
const MAX_STORED_IDS = 500;
const MAX_EMAIL_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB
const DEMO_NOTICE_ROUTES = {
  central: TEST_MAIL_ROUTING.central,
  members: TEST_MAIL_ROUTING.members,
  inspection: TEST_MAIL_ROUTING.representative,
  representative: TEST_MAIL_ROUTING.representative,
  directorate: TEST_MAIL_ROUTING.representative,
  association: TEST_MAIL_ROUTING.association
};
const NOTICE_SETTINGS_PROPERTY = "PORTAL_NOTICE_ROUTING";
// This identifier is intentionally public and grants only bounded demo operations.
// The actual bridge secret and private grants remain server-side.
const PUBLIC_DEMO_KEY = "ATDZ-PAGES-DEMO-V1";
const DEMO_DAILY_LIMITS = { upload: 60, notice: 100, file: 200 };

function getOrCreateFolder_() {
  const it = DriveApp.getFoldersByName(DRIVE_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(DRIVE_FOLDER_NAME);
}

function getOrCreateLabel_(name) {
  return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
}

function getProcessedMsgIds_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(PROCESSED_PROP_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function saveProcessedMsgIds_(ids) {
  try {
    const trimmed = Array.isArray(ids) ? ids.slice(-MAX_STORED_IDS) : [];
    PropertiesService.getScriptProperties().setProperty(PROCESSED_PROP_KEY, JSON.stringify(trimmed));
  } catch (e) {
    // تجاهل خطأ تجاوز سعة الخصائص
  }
}

function withScriptLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return jsonOut_({ ok: false, error: "BRIDGE_BUSY_LOCK_TIMEOUT" });
  }
  try {
    return fn();
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {
      // تجاهل خطأ تحرير القفل
    }
  }
}

function extractInboundMeta_(subject, body, from) {
  const subj = String(subject || "");
  const text = String(body || "");
  const candMatch = subj.match(/\[CAND:([^\]]+)\]/i) || text.match(/\[CAND:([^\]]+)\]/i);
  const appealMatch = subj.match(/\[APPEAL:([^\]]+)\]/i) || text.match(/\[APPEAL:([^\]]+)\]/i);
  const tagType = candMatch ? "CAND" : appealMatch ? "APPEAL" : "GENERAL";
  const dossierRef = String((candMatch && candMatch[1]) || (appealMatch && appealMatch[1]) || "").trim();

  const ninMatch = text.match(/(?:NIN|رقم\s*التعريف(?:\s*الوطني)?)\s*[:\-]\s*(\d{8,20})/i)
    || text.match(/\b(\d{15,18})\b/);
  const nin = ninMatch ? String(ninMatch[1]).trim() : "";

  const nameMatch = text.match(/(?:الاسم\s*واللقب|الاسم|المترشح|الطاعن|Name)\s*[:\-]\s*([^\r\n]+)/i);
  const senderName = nameMatch ? String(nameMatch[1]).trim() : "";

  const posMatch = text.match(/(?:المنصب|الصفة|Position)\s*[:\-]\s*([^\r\n]+)/i);
  const position = posMatch ? String(posMatch[1]).trim() : "";

  const reasons = [];
  if (tagType !== "GENERAL" && !dossierRef) {
    reasons.push("مرجع الملف مفقود داخل الوسم");
  }
  if (!nin) {
    reasons.push("رقم التعريف الوطني (NIN) مفقود");
  } else if (nin.length < 15 || nin.length > 18) {
    reasons.push("طول رقم التعريف الوطني غير قياسي (" + nin.length + " أرقام)");
  }
  if (!senderName && tagType !== "GENERAL") {
    reasons.push("تعذّر استخراج الاسم تلقائياً من نص الرسالة");
  }

  return {
    tagType: tagType,
    dossierRef: dossierRef,
    nin: nin,
    senderName: senderName,
    position: position,
    from: String(from || "").trim(),
    verificationStatus: reasons.length === 0 ? "verified" : "needs_review",
    verificationReasons: reasons
  };
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function validBridgeKey_(key) {
  const expected = PropertiesService.getScriptProperties().getProperty(BRIDGE_HASH_PROPERTY);
  if (!/^[a-f0-9]{64}$/.test(expected || "") || !/^[A-Za-z0-9_-]{43}$/.test(key || "")) return false;
  const actual = bridgeDigest_(key);
  let difference = 0;
  for (let i = 0; i < actual.length; i++) difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}

function storeScope_(file, scope, uploadId, demo) {
  file.setDescription(JSON.stringify({
    associatechScope: true,
    wilaya: scope.wilaya === "*" ? "00" : scope.wilaya,
    assocId: scope.assocId || "",
    ...(uploadId ? { uploadId: uploadId } : {}),
    ...(demo ? { publicDemo: true } : {})
  }));
}

function existingUpload_(folder, name, scope, uploadId, demo) {
  if (!uploadId) return null;
  const files = folder.getFilesByName(name);
  while (files.hasNext()) {
    const file = files.next();
    try {
      const stored = JSON.parse(file.getDescription() || "{}");
      if (stored.associatechScope === true && stored.uploadId === uploadId && Boolean(stored.publicDemo) === Boolean(demo) &&
          stored.wilaya === (scope.wilaya === "*" ? "00" : scope.wilaya) &&
          stored.assocId === (scope.assocId || "")) return file;
    } catch (ignore) {}
  }
  return null;
}

function canReadFile_(file, scope) {
  const folders = file.getParents();
  const allowedFolders = DriveApp.getFoldersByName(DRIVE_FOLDER_NAME);
  const ids = {};
  while (allowedFolders.hasNext()) ids[allowedFolders.next().getId()] = true;
  let managed = false;
  while (folders.hasNext()) if (ids[folders.next().getId()]) managed = true;
  if (!managed || !scope) return false;
  if (scope.wilaya === "*") return true;
  try {
    const saved = JSON.parse(file.getDescription() || "{}");
    return saved.associatechScope === true && saved.wilaya === scope.wilaya &&
      (!scope.assocId || saved.assocId === scope.assocId);
  } catch (error) {
    return false;
  }
}

function isPublicDemoFile_(file) {
  try { return JSON.parse(file.getDescription() || "{}").publicDemo === true; }
  catch (error) { return false; }
}

function doGet() {
  return jsonOut_({ ok: false, error: "USE_GATEWAY", identityMatchVersion: repIdentityCheck_()?2:0 });
}

function handleRead_(p) {
  const action = String(p.action || "ping");
  if (action === "ping") {
    return jsonOut_({
      ok: true,
      projectId: PROJECT_ID,
      databaseURL: RTDB_URL,
      central: CENTRAL_EMAIL,
      processedLabel: PROCESSED_LABEL,
      time: new Date().toISOString()
    });
  }

  if (action === "file") {
    const fileId = String(p.id || "").trim();
    if (!fileId) return jsonOut_({ ok: false, error: "MISSING_FILE_ID" });
    try {
      const f = DriveApp.getFileById(fileId);
      if (p.publicDemo && !isPublicDemoFile_(f)) return jsonOut_({ ok: false, error: "FILE_SCOPE_FORBIDDEN" });
      if (!canReadFile_(f, p.scope)) return jsonOut_({ ok: false, error: "FILE_SCOPE_FORBIDDEN" });
      const b64 = Utilities.base64Encode(f.getBlob().getBytes());
      return jsonOut_({
        ok: true,
        id: f.getId(),
        name: f.getName(),
        mime: f.getMimeType(),
        data: b64,
        url: f.getUrl()
      });
    } catch (err) {
      return jsonOut_({ ok: false, error: String(err) });
    }
  }

  if (action === "inbox") {
    const allowed = Array.isArray(p.senders) ? p.senders : [];
    const unrestricted = p.inboxAll === true && p.scope && p.scope.wilaya === "*";
    if (!p.scope || (!unrestricted && !allowed.length)) {
      return jsonOut_({ ok: false, error: "INBOX_SCOPE_FORBIDDEN" });
    }
    return withScriptLock_(function() {
      try {
        const query = "in:inbox -label:" + PROCESSED_LABEL + ' (subject:"[CAND:" OR subject:"[APPEAL:" OR has:attachment)';
        const threads = GmailApp.search(query, 0, MAX_INBOX_THREADS);
        const folder = getOrCreateFolder_();
        const label = getOrCreateLabel_(PROCESSED_LABEL);
        const processedList = getProcessedMsgIds_();
        const processedSet = {};
        processedList.forEach(function(id) { processedSet[id] = true; });
        const items = [];

        threads.forEach(function(t) {
          let threadProcessedAny = false;
          t.getMessages().forEach(function(m) {
            const msgId = m.getId();
            if (processedSet[msgId]) return;

            const subj = m.getSubject() || "";
            const body = m.getPlainBody() || "";
            const from = m.getFrom() || "";
            const sender = (from.match(/<([^<>]+)>/) || [null, from])[1].trim().toLowerCase();
            if (!unrestricted && allowed.indexOf(sender) < 0) return;
            const parsed = extractInboundMeta_(subj, body, from);

            const atts = m.getAttachments().map(function(att) {
              const saved = folder.createFile(att.copyBlob());
              storeScope_(saved, p.scope);
              return {
                id: saved.getId(),
                name: att.getName(),
                mime: att.getContentType(),
                size: att.getSize(),
                url: saved.getUrl()
              };
            });

            items.push({
              messageId: msgId,
              from: from,
              subject: subj,
              body: body.slice(0, MAX_BODY_CHARS),
              tagType: parsed.tagType,
              dossierRef: parsed.dossierRef,
              nin: parsed.nin,
              senderName: parsed.senderName,
              position: parsed.position,
              verificationStatus: parsed.verificationStatus,
              verificationReasons: parsed.verificationReasons,
              receivedAt: m.getDate().toISOString(),
              attachments: atts
            });

            processedSet[msgId] = true;
            processedList.push(msgId);
            threadProcessedAny = true;
          });

          if (threadProcessedAny && t.getMessages().every(function(m) { return processedSet[m.getId()]; })) {
            t.addLabel(label);
          }
        });

        saveProcessedMsgIds_(processedList);
        return jsonOut_({
          ok: true,
          items: items,
          count: items.length,
          processedLabel: PROCESSED_LABEL
        });
      } catch (err) {
        return jsonOut_({ ok: false, error: String(err) });
      }
    });
  }

  return jsonOut_({ ok: false, error: "UNKNOWN_ACTION" });
}

function bridgeDigest_(key) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key, Utilities.Charset.UTF_8)
    .map(function(byte) { return ("0" + (byte & 255).toString(16)).slice(-2); }).join("");
}

function bridgeGoogleEmail_(token,props) {
  const key=props.getProperty("PORTAL_FIREBASE_WEB_API_KEY");
  if(!key || typeof token!=="string" || token.length>8192)return "";
  try{
    const claims=JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(token.split(".")[1])).getDataAsString());
    if(claims.aud!==PROJECT_ID || claims.iss!=="https://securetoken.google.com/"+PROJECT_ID ||
       claims.firebase?.sign_in_provider!=="google.com" || claims.exp*1000<=Date.now())return "";
    const response=UrlFetchApp.fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key="+encodeURIComponent(key),
      {method:"post",contentType:"application/json",payload:JSON.stringify({idToken:token}),muteHttpExceptions:true});
    if(response.getResponseCode()!==200)return "";
    const user=JSON.parse(response.getContentText()).users?.[0];
    return user && !user.disabled && user.emailVerified && user.localId===claims.sub &&
      claims.email_verified && user.email===claims.email ? user.email.toLowerCase() : "";
  }catch(e){return "";}
}
function resolveOfficeGrant_(grants,auth,email,digest) {
  return grants.find(function(entry) {
    if(!entry || (entry.expiresAt && !(Date.parse(entry.expiresAt)>Date.now())))return false;
    if(auth.idToken){
      if(!email || String(entry.loginEmail||"").toLowerCase()!==email ||
         entry.role!==auth.role || (entry.wilaya!=="*" && entry.wilaya!==auth.wilaya) ||
         (entry.username && entry.username!==auth.username) ||
         (entry.assocId||"")!==(auth.assocId||""))return false;
      if(entry.role==="DJS-BUREAU" && !auth.username)return false;
      return true;
    }
    return !!digest && entry.tokenHash===digest &&
      (!auth.role||entry.role===auth.role) && (!auth.wilaya||entry.wilaya==="*"||entry.wilaya===auth.wilaya) &&
      (!entry.username||!auth.username||entry.username===auth.username) &&
      (!auth.assocId||entry.assocId===auth.assocId);
  });
}

// Opt-in by project owner. Existing grants and mobile authorization stay separate.
function inspectionMinutesGrant_(auth,email,props) {
  if (!email || !auth.idToken || auth.role!=="INSPECTION" || auth.assocId ||
      !/^(0[1-9]|[1-6][0-9])$/.test(auth.wilaya||"") ||
      !/^INS-(?:MODEL_\d+-)?\d{2}$/.test(auth.username||"") ||
      !auth.username.endsWith("-"+auth.wilaya) ||
      props.getProperty("INSPECTION_MINUTES_OWNER_SHA256")!==bridgeDigest_(email)) return null;
  return {role:"INSPECTION",username:auth.username,wilaya:auth.wilaya,allow:["minutesOnly"]};
}

function staticBridgeRequest_(request) {
  const auth = request.portalAuth;
  if (!auth || (!auth.idToken && (typeof auth.credential !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(auth.credential)))) {
    return { error: "BRIDGE_CREDENTIAL_REJECTED" };
  }
  const props = PropertiesService.getScriptProperties();
  let grants;
  try {
    grants = JSON.parse(props.getProperty("PORTAL_STATIC_BRIDGE_GRANTS") || "[]");
  } catch (error) {
    return { error: "BRIDGE_CONFIGURATION_INVALID" };
  }
  if (!Array.isArray(grants)) return { error: "BRIDGE_CONFIGURATION_INVALID" };

  const email=auth.idToken ? bridgeGoogleEmail_(auth.idToken,props) : "";
  const digest=auth.idToken ? null : bridgeDigest_(auth.credential);
  const grant = resolveOfficeGrant_(grants,auth,email,digest) || inspectionMinutesGrant_(auth,email,props);
  const national = grant && ["ADMIN-ALL", "MJS-MINISTER", "MJS-ADMIN"].indexOf(grant.role) >= 0;
  const validRole = grant && ["ADMIN-ALL", "MJS-MINISTER", "MJS-ADMIN", "DJS-DIRECTOR", "DJS-BUREAU", "INSPECTION", "CLUB", "REP"].indexOf(grant.role) >= 0;
  const identifier = /^[A-Za-z0-9_-]{1,180}$/;
  if (!grant || !validRole || !Array.isArray(grant.allow) ||
      (national ? grant.wilaya !== "*" : !/^[0-9]{2}$/.test(grant.wilaya || "")) ||
      (grant.assocId && !identifier.test(grant.assocId)) ||
      (["CLUB", "REP"].indexOf(grant.role) >= 0 && !grant.assocId)) {
    return { error: "BRIDGE_CREDENTIAL_REJECTED" };
  }
  const action = request.action;
  const driveOnly = grant.driveOnly === true;
  // This grant cannot call generic mail, Drive, inbox or settings.
  if (grant.allow.includes("minutesOnly")) {
    if (driveOnly || grant.role!=="INSPECTION" || !auth.idToken ||
        !auth.username || grant.wilaya!==auth.wilaya) return {error:"BRIDGE_OPERATION_FORBIDDEN"};
    if (action==="authorize") return {action,driveOnly:false,canMail:true};
    if (action!=="registeredNotice" || request.mode!=="registered" ||
        !identifier.test(request.reportId || "") || !["association","representative"].includes(request.recipient?.kind) ||
        request.recipient.wilaya!==grant.wilaya) return {error:"BRIDGE_OPERATION_FORBIDDEN"};
    return {action,request,grant};
  }
  if (action === "authorize") return { action: action, driveOnly: driveOnly, canMail: !driveOnly && grant.allow.indexOf("mail") >= 0 };
  if (["registeredNotice", "noticeSettings"].indexOf(action) >= 0) {
    if (driveOnly || grant.allow.indexOf("mail") < 0 ||
        (action === "noticeSettings" && grant.role !== "MJS-ADMIN")) {
      return { error: "BRIDGE_OPERATION_FORBIDDEN" };
    }
    return { action: action, request: request, grant: grant };
  }
  if (driveOnly && ["mail", "inbox"].indexOf(action) >= 0) return { error: "BRIDGE_OPERATION_FORBIDDEN" };
  if (grant.allow.indexOf(action) < 0) return { error: "BRIDGE_OPERATION_FORBIDDEN" };

  const scope = { wilaya: grant.wilaya, assocId: grant.assocId || "" };
  if (action === "ping") return { action: action };
  if (action === "file") return identifier.test(request.id || "") ?
    { action: action, id: request.id, scope: scope } : { error: "BRIDGE_PAYLOAD_REJECTED" };
  if (action === "inbox") {
    const senders = normalizedBridgeAddresses_(grant.inboxSenders);
    const inboxAll = national && grant.inboxAll === true;
    return senders.length || inboxAll ?
      { action: action, scope: scope, senders: senders, inboxAll: inboxAll } :
      { error: "INBOX_SCOPE_FORBIDDEN" };
  }

  if (["upload", "mail"].indexOf(action) < 0) return { error: "UNKNOWN_ACTION" };
  let to = driveOnly ? [] : Array.isArray(request.to) ? request.to : request.to ? [request.to] : [];
  const allowed = normalizedBridgeAddresses_(grant.recipients);
  let routingError = "";
  let verifiedTarget = false;
  if (action === "upload" && !driveOnly && request.routeKind) {
    try {
      const routing = noticeRouting_();
      const key = request.routeKind === "bureau" ? "directorate" : request.routeKind;
      if (!Object.prototype.hasOwnProperty.call(routing.addresses, key)) routingError = "MAIL_RECIPIENT_NOT_FOUND";
      else if (routing.mode === "demo") to = [routing.addresses[key]];
      else if (key === "central" && !request.recipient) {
        to = normalizedBridgeAddresses_(to);
        if (!to.length) routingError = "MAIL_ADDRESS_MISSING_OR_INVALID";
      } else {
        const ref = request.recipient;
        const target = ref && ref.kind === request.routeKind && registeredNoticeTarget_(ref, grant);
        to = normalizedBridgeAddresses_([target && target.email]);
        if (!target) routingError = "MAIL_RECIPIENT_NOT_FOUND";
        else if (!to.length) routingError = "MAIL_ADDRESS_MISSING_OR_INVALID";
        verifiedTarget = Boolean(target && grant.allow.indexOf("mail") >= 0);
      }
    } catch (error) { routingError = "BRIDGE_NOTICE_ROUTING_FAILED"; }
  }
  const recipientForbidden = to.length > 50 || (!verifiedTarget && !to.every(function(value) {
    return typeof value === "string" && allowed.indexOf(value.toLowerCase()) >= 0;
  }));
  if (recipientForbidden || routingError) {
    if (action !== "upload") return { error: routingError || "BRIDGE_RECIPIENT_FORBIDDEN" };
    // Do not let an email destination failure prevent an authorized Drive upload.
    routingError = routingError || "BRIDGE_RECIPIENT_FORBIDDEN";
    to = [];
  }

  if (typeof request.subject !== "string" || request.subject.length > 350 ||
      typeof request.body !== "string" || request.body.length > 24000) return { error: "BRIDGE_PAYLOAD_REJECTED" };
  const payload = { action: action, to: to, testRouting: false, subject: request.subject, body: request.body, routingError: routingError };
  if (action === "mail") return to.length && request.subject ?
    Object.assign(payload, { type: "NOTICE" }) : { error: "BRIDGE_PAYLOAD_REJECTED" };

  const maxKB = Number(grant.maxFileKB || 700);
  if (!Number.isInteger(maxKB) || maxKB < 1 || maxKB > 7168 ||
      typeof request.fileName !== "string" || !request.fileName.trim() || request.fileName.length > 200 ||
      typeof request.dataBase64 !== "string" || request.dataBase64.length > Math.ceil(maxKB * 1024 / 3) * 4 ||
      request.dataBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(request.dataBase64)) {
    return { error: "BRIDGE_PAYLOAD_REJECTED" };
  }
  const bytes = request.dataBase64.length / 4 * 3 - (request.dataBase64.endsWith("==") ? 2 : request.dataBase64.endsWith("=") ? 1 : 0);
  if (bytes > maxKB * 1024) return { error: "BRIDGE_PAYLOAD_REJECTED" };
  const meta = request.meta || {};
  if (national) scope.wilaya = /^[0-9]{2}$/.test(meta.wilaya || "") ? meta.wilaya : "00";
  if (!scope.assocId && identifier.test(meta.assocId || "")) scope.assocId = meta.assocId;
  return Object.assign(payload, {
    type: "FILE", scope: scope, fileName: request.fileName,
    mimeType: typeof request.mimeType === "string" ? request.mimeType.slice(0, 120) : "application/octet-stream",
    dataBase64: request.dataBase64,
    uploadId: identifier.test(meta.id || "") ? meta.id : ""
  });
}

function normalizedBridgeAddresses_(values) {
  return Array.isArray(values) ? values.filter(function(value) {
    return typeof value === "string" && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(value);
  }).map(function(value) { return value.toLowerCase(); }) : [];
}

function noticeRouting_() {
  const raw = PropertiesService.getScriptProperties().getProperty(NOTICE_SETTINGS_PROPERTY);
  if (!raw) return { mode: "registered", addresses: {} };
  const saved = JSON.parse(raw);
  if (!saved || ["demo", "registered"].indexOf(saved.mode) < 0 || !saved.addresses) throw new Error("Invalid notice settings");
  const addresses = {};
  Object.keys(DEMO_NOTICE_ROUTES).forEach(function(kind) {
    if (Object.prototype.hasOwnProperty.call(saved.addresses, kind)) {
      const address = normalizedBridgeAddresses_([saved.addresses[kind]])[0];
      if (!address) throw new Error("Invalid notice address");
      addresses[kind] = address;
    }
  });
  return { mode: "registered", addresses: saved.mode==="registered" ? addresses : {} };
}

function updateNoticeRouting_(data) {
  if (!data.settings) return jsonOut_({ ok: true, routing: noticeRouting_() });
  const settings = data.settings;
  if (settings.mode !== "registered" || !settings.addresses) {
    return jsonOut_({ ok: false, error: "BRIDGE_PAYLOAD_REJECTED" });
  }
  const addresses = {};
  const valid = Object.keys(DEMO_NOTICE_ROUTES).every(function(kind) {
    const address = normalizedBridgeAddresses_([settings.addresses[kind]])[0];
    if (!address) return false;
    addresses[kind] = address;
    return true;
  });
  if (!valid) return jsonOut_({ ok: false, error: "MAIL_ADDRESS_INVALID" });
  const routing = { mode: settings.mode, addresses: addresses };
  PropertiesService.getScriptProperties().setProperty(NOTICE_SETTINGS_PROPERTY, JSON.stringify(routing));
  return jsonOut_({ ok: true, routing: routing });
}

function firebaseMailRecord_(path) {
  const response = UrlFetchApp.fetch(RTDB_URL + path + ".json", { muteHttpExceptions: true });
  if (response.getResponseCode() !== 200) throw new Error("Firebase mail lookup failed");
  return JSON.parse(response.getContentText());
}

function registeredNoticeTarget_(ref, grant) {
  const id = /^[A-Za-z0-9_-]{1,180}$/;
  if (!ref || !id.test(ref.id || "") || !/^[0-9]{2}$/.test(ref.wilaya || "") ||
      (grant.wilaya !== "*" && grant.wilaya !== ref.wilaya)) return null;

  if (ref.kind === "members" || ref.kind === "association" || ref.kind === "appeal") {
    const assocId = ref.kind === "association" ? ref.id : ref.assocId;
    if (!id.test(assocId || "") || (grant.assocId && assocId !== grant.assocId)) return null;
    const doc = firebaseMailRecord_("associatech_dz_clubs/" + assocId);
    if (!doc || doc.deleted || doc.wilaya !== ref.wilaya || !doc.club) return null;
    if (ref.kind === "association") return doc.club;
    if (ref.kind === "appeal") {
      if (grant.role !== "DJS-DIRECTOR") return null;
      const target = (doc.club.appealMailRecipients || {})[ref.id];
      return target && target.id === ref.id ? target : null;
    }
    const dossier = Object.values(doc.dossiers || {}).find(function(row) { return row && row.id === ref.dossierId; });
    return dossier && Object.values(dossier.members || {}).find(function(row) { return row && row.mailId === ref.id; });
  }

  const typeByRoute = { inspection: "INSPECTION", directorate: "DIRECTORATE", bureau: "BUREAU" };
  const type = typeByRoute[ref.kind];
  if (ref.kind !== "representative" && !type) return null;
  if (grant.assocId && ref.kind === "representative" && ref.id !== grant.entityId) return null;
  const collection = ref.kind === "representative" ? "representatives" : "entities";
  const matches = [];
  for (const scope of ["national_summary", "wilaya_" + ref.wilaya]) {
    const records = firebaseMailRecord_("associatech_dz_governance/" + scope + "/" + collection);
    const target = Object.values(records || {}).find(function(row) {
      return row && row.id === ref.id && row.wilaya === ref.wilaya &&
        (ref.kind === "representative" || row.type === type);
    });
    if (target) matches.push(target);
  }
  matches.sort(function(a, b) { return (b.mailUpdatedAt || "").localeCompare(a.mailUpdatedAt || ""); });
  return matches[0] && matches[0].active !== false ? matches[0] : null;
}

function repNoticeGuard_(data,recipient) {
  const ref=data.recipient;
  if(ref?.kind!=="representative" || data.reportId ||
    !(/\bREP-\d{2}-[a-z0-9]+/i.test(data.body) ||
      /رمز تطبيق الممثل|اعتمادكم كممثل|تسجيلكم كممثل/.test(data.subject)))return null;
  const records=firebaseMailRecord_("associatech_dz_governance/wilaya_"+ref.wilaya+"/representatives");
  const found=Object.values(records||{}).filter(r=>r&&r.id===ref.id&&r.wilaya===ref.wilaya);
  const rep=found.length===1?found[0]:null;
  if(!rep || rep.status!=="APPROVED" || rep.active===false || rep.deleted || !rep.accessCode ||
     normalizedBridgeAddresses_([rep.email])[0]!==recipient ||
     !data.body.trimEnd().endsWith(": "+rep.accessCode))return {error:"CODE_SUPERSEDED"};
  const codes=data.body.match(/\bREP-\d{2}-[a-z0-9]+/gi)||[];
  if(codes.some(code=>code!==rep.accessCode))return {error:"CODE_SUPERSEDED"};
  return {key:"REP_MAIL_LAST_"+bridgeDigest_(ref.wilaya+"|"+ref.id),
          value:bridgeDigest_(recipient+"|"+rep.id+"|"+rep.accessCode)};
}

function sendNoticeMessage_(data, recipient, attachment) {
  if (!recipient || typeof data.noticeId !== "string" || !/^MAIL-NOTICE-[A-Z0-9-]{1,80}$/i.test(data.noticeId) ||
      typeof data.subject !== "string" || !data.subject.startsWith("[AssociaTech-DZ] ") || data.subject.length > 350 ||
      /[\r\n]/.test(data.subject) || typeof data.body !== "string" || !data.body.trim() || data.body.length > 24000) {
    return jsonOut_({ ok: false, error: "BRIDGE_PAYLOAD_REJECTED" });
  }
  return withScriptLock_(function() {
    const cache = CacheService.getScriptCache();
    const key = "test-notice:" + data.noticeId + (data.reportId&&data.recipient?.kind==="representative"?":rep":"");
    const guard=data.reportId && attachment ? {
      key:"PV_SENT_"+bridgeDigest_(JSON.stringify([data.reportId,data.correctionId||"",data.recipient.kind,data.recipient.id])),
      value:bridgeDigest_(recipient)
    } : repNoticeGuard_(data,recipient);
    if(guard?.error)return jsonOut_({ok:false,error:guard.error});
    const props=guard?PropertiesService.getScriptProperties():null;
    if(guard && props.getProperty(guard.key)===guard.value)
      return jsonOut_({ok:true,mailSent:true,duplicate:true});
    if (!data.reportId && cache.get(key)) return jsonOut_({ ok: true, mailSent: true });
    try {
      if (attachment) MailApp.sendEmail(recipient, data.subject, data.body, { attachments: [attachment] });
      else MailApp.sendEmail(recipient, data.subject, data.body);
    } catch (error) {
      console.error("Demo notice failed", error);
      return jsonOut_({ ok: false, error: "BRIDGE_MAIL_SEND_FAILED" });
    }
    if(guard)props.setProperty(guard.key,guard.value);
    cache.put(key, "1", 21600);
    return jsonOut_({ ok: true, mailSent: true });
  });
}

function pdfEscape_(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, function(c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

// Minutes formatting shared with the PDF renderer. Only the public report fields are used.
function periodText(r) {
  const year = String(r.fiscalYear || String(r.heldAt || r.submittedAt || "").slice(0,4));
  const label = r.fiscalPeriod==="H1" ? "للسداسي الأول" : r.fiscalPeriod==="H2" ? "للسداسي الثاني" : "";
  return (label ? label + " " : "") + "لسنة " + year;
}
function feeItem(title) {
  return /(?:مبلغ|قيمة|تحديد|تعديل|تثبيت|رفع|تخفيض|تسعيرة).{0,25}الاشتراك|^الاشتراك السنوي/u.test(String(title||""));
}
function feeValue(value) {
  const amount = String(value ?? "").trim().replace(",",".");
  return /^\d{1,9}(?:\.\d{1,2})?$/.test(amount) ? amount : "";
}
function sharedExclusion(r) {
  const votes=Object.values(r.voteItems||{}).concat(Object.values(r.electionResults||{}));
  const excluded=votes.filter(v=>v.executiveAllowed===false);
  if(r.documentKind==="NO_QUORUM" || !Number(r.execPresentCount) || !excluded.length)return "";
  const scope=excluded.length===votes.length ? "جميع البنود" : excluded.map(v=>"«"+v.title+"»").join("، ");
  const cap=excluded[0].eligibleVoterCount;
  return "استُثني " + r.execPresentCount + " من أعضاء المكتب التنفيذي الحاضرين المسددين من التصويت على " + scope +
    (Number.isInteger(cap)&&excluded.every(v=>v.eligibleVoterCount===cap) ? "، وبلغ عدد المخوّلين بالتصويت " + cap : "") + ".";
}
function voteSentence(v,r) {
  const y=Number(v.yes||0), n=Number(v.no||0), a=Number(v.abstain||0);
  const cap=Number(v.eligibleVoterCount ?? y+n+a);
  const unanimous=y>0 && n===0 && !a && y===cap;
  const outcome=unanimous ? "تمت المصادقة بالإجماع" : y>n ? "تمت المصادقة بالأغلبية"
    : n>y ? "رُفض المقترح بالأغلبية" : "لم تتحقق الأغلبية المطلوبة";
  const amount=feeItem(v.title) && feeValue(v.proposedFee || r.subscriptionFee);
  const subject = "«" + String(v.title||"").replace(/^المصادقة على\s+/u,"") + "»" + (amount ? " بمبلغ مقترح قدره " + amount + " دج" : "");
  if (unanimous) return "تمت المصادقة بالإجماع على " + subject + " (موافقون " + y + ").";
  return "بعد مناقشة " + subject + "، " + outcome + " (" + y + " نعم، " + n + " لا، " + a + " امتناع).";
}
function meetingDay(date) {
  const value=String(date||"").slice(0,10);
  const day=new Date(value+"T00:00:00Z");
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0,10)!==value) return String(date||"—");
  const weekday=["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"][day.getUTCDay()];
  return weekday+" الموافق "+value.split("-").reverse().join("/");
}
function proxyBreakdown(r = {}) {
  const proxies = Array.isArray(r.proxies) ? r.proxies : Object.values(r.proxies || {});
  const activeProxies = proxies.filter(p => p && p.status === "ACTIVE");
  const cancelledProxies = proxies.filter(p => p && p.status === "CANCELLED_PERSONAL");
  const presentPaid = Number(r.presentCount ?? r.openingPresentCount) || 0;
  const represented = r.representedCount != null ? Number(r.representedCount) || 0 : activeProxies.length;
  const personal = Math.max(0, presentPaid - represented);
  const cancelled = r.cancelledProxyCount != null ? Number(r.cancelledProxyCount) || 0 : cancelledProxies.length;
  return { proxies, activeProxies, cancelledProxies, presentPaid, personal, represented, cancelled };
}
function memberAttendance(r) {
  const members=Object.values(r.attendanceSheet||{}).filter(m=>m.category && m.category!=="NON_VOTING");
  const paid=Number(r.totalVotingCount ?? members.filter(m=>m.paid===true).length);
  const unpaid=members.filter(m=>m.paid===false).length;
  const total=Number(r.totalMemberCount ?? (members.length && members.length===paid+unpaid ? members.length : 0));
  const { presentPaid, personal, represented, cancelled } = proxyBreakdown(r);
  const proxyDetail = (represented > 0 || cancelled > 0)
    ? ` (منهم ${personal} حضورًا شخصيًا و${represented} بالوكالة${cancelled > 0 ? `، كما أُلغيت ${cancelled} وكالة لحضور الموكِّل شخصيًا` : ""})`
    : "";
  if (!total || total<paid || presentPaid>total) return `وذلك بحضور ${presentPaid} عضوًا مسددًا${proxyDetail}.`;
  return `وذلك بحضور ${presentPaid} عضوًا مسددًا${proxyDetail} من أصل ${paid} مسددًا (${total} إجمالًا في الجمعية العامة` +
    (total>paid ? `، منهم ${total-paid} غير مسددين لا يُحتسبون في النصاب).` : "، جميعهم مسددون للاشتراك السنوي).");
}
function quorumSentence(r) {
  const present=Number(r.presentCount ?? r.openingPresentCount) || 0;
  const paid=Number(r.totalVotingCount ?? Object.values(r.attendanceSheet||{}).filter(m=>m.paid && m.category!=="NON_VOTING").length);
  const ratio=paid || r.totalVotingCount===0 ? " ("+present+" من أصل "+paid+" عضوًا مسددًا)" : "";
  if(r.documentKind==="NO_QUORUM" || r.quorumMet===false)
    return "لم يكتمل النصاب"+ratio+(r.quorumRequired ? "، إذ يتطلب انعقاد الجلسة حضور "+r.quorumRequired+" أعضاء على الأقل." : ".");
  const by=String(r.openedBy||"").trim();
  const legacy=String(r.openingNote||"").trim();
  const phrase=by ? "افتُتحت الجلسة من طرف "+by+"." : (/^افت[ُ]?تحت/.test(legacy)?legacy:"افتُتحت الجلسة.");
  return "وعند اكتمال النصاب"+ratio+"، "+phrase;
}
function eligibleGuest(m,d) {
  if (m.category!=="NON_VOTING") return true;
  if (d.source==="MODEL" && d.modelCase && !d.guestProofRequired && /^عضو\//.test(m.name)) return true;
  return !!(m.name && m.nin && m.nin!=="—" && m.position && m.position!=="عضو جمعية عامة" &&
    m.position!=="حاضر دون تصويت" && m.proofFileId &&
    Object.values(d.attachments||{}).some(f=>(f.id||f.fileId)===m.proofFileId && f.category==="إثبات الصفة"));
}
function canAttend(m,d,settings) {
  if (m.category==="NON_VOTING") return eligibleGuest(m,d);
  return m.paid===true || (settings.allowUnpaidAttendance!==false && d.allowUnpaidAttendance!==false);
}
// End shared minutes formatting.

function reportPdfHtml_(report, club) {
  const e = pdfEscape_;
  const text = function(value, fallback) { return e(value == null || value === "" ? (fallback || "—") : value); };
  const rows = function(values) { return Object.values(values || {}); };
  const kind = report.type === "AGE" ? "الانتخابية" : report.type === "AGEx" ? "الاستثنائية" : "العادية";
  const noQuorum = report.documentKind === "NO_QUORUM";
  const title = (report.originalVisa ? "محضر تصحيحي — " : "") +
    (noQuorum ? "محضر إثبات عدم اكتمال النصاب" : "محضر الجمعية العامة " + kind);
  const exclusion=sharedExclusion(report);
  const qr = typeof report.qrImage === "string" && report.qrImage.length <= 100000 &&
    /^data:image\/(gif|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(report.qrImage) ?
      '<img width="128" height="128" alt="QR" src="' + report.qrImage + '">' : "";
  const agenda = rows(report.agenda).map(function(item) { return "<li>" + e(item) + "</li>"; }).join("");
  const votes = rows(report.voteItems).map(v=>"<p>"+e(voteSentence(v,report))+"</p>").join("");
  const elections=rows(report.electionResults).map(item=>"<h3>"+e(item.title)+"</h3><p>عدد المقاعد: "+e(item.seats)+" — المؤهلون: "+e(item.eligibleVoterCount)+"</p>"+rows(item.rounds).map(r=>"<p>الاقتراع "+e(r.round)+": "+e(r.ballotsCast)+" أوراق، منها "+e(r.blank)+" بيضاء / ملغاة</p><ul>"+rows(r.candidateVotes).map(c=>"<li>"+e(c.name)+": "+e(c.votes)+" صوت</li>").join("")+"</ul>").join("")+"<p><b>المنتخبون: "+rows(item.elected).map(c=>e(c.name)).join(" • ")+"</b></p>").join("");
  const pb = proxyBreakdown(report);
  const meta = [
    ["المحضر الأصلي", report.originalVisa],
    ["تعليل التصحيح", report.correctionReason],
    ["رقم الجمعية العامة", report.assemblyNumber],
    ["رقم التأشيرة", report.inspectionVisa, "ltr"],
    ["تاريخ الاعتماد", report.visaDate || report.accreditedAt],
    pb.represented > 0 || pb.cancelled > 0 ? ["الحضور الشخصي (مسددون)", String(pb.personal)] : null,
    pb.represented > 0 || pb.cancelled > 0 ? ["الممثَّلون بالوكالة", String(pb.represented)] : null,
    pb.cancelled > 0 ? ["وكالات ملغاة (حضور شخصي)", String(pb.cancelled)] : null,
    ["رئيس النادي", report.presidentName],
    ["ملاحظات المفتشية", report.inspectionNote]
  ].filter(function(item) { return item && item[1] != null && item[1] !== ""; })
    .map(function(item) { return "<tr><th>" + e(item[0]) + (item[2] === "ltr" ? '</th><td dir="ltr">' : "</th><td>") + e(item[1]) + "</td></tr>"; }).join("");
  const repName=String(report.repName||"").trim();
  const rep=repName && !/^ممثل (مديرية )?الشباب والرياضة$/.test(repName) ? "، السيد "+repName : "";
  const intro="<p>"+(noQuorum?"اجتمعت":"انعقدت")+" الجمعية العامة "+kind+" يوم <b>"+e(meetingDay(report.heldAt))+"</b>"+
    (report.startTime ? " على الساعة <b>"+e(report.startTime)+"</b>" : "") +
    " في " + text(report.place,"مقر النادي") + (report.attendanceMode==="ADMIN_MANUAL" ? "، محضر تجريبي — سجّل المدير الحضور يدويًا ("+e(report.adminOperator)+")" : " بحضور ممثل مديرية الشباب والرياضة" + e(rep)) +
    "، "+e(memberAttendance(report))+"</p><p>"+e(quorumSentence(report))+"</p>";
  const paragraphs = noQuorum ? intro : intro +
    (agenda ? "<ul>" + agenda + "</ul>" : "") + votes + elections +
    "<p>جرى التصويت عن طريق <b>" + text(report.votingMethod, report.type==="AGE" ? "الاقتراع السري" : "التصويت بالرمز الإلكتروني") + "</b>.</p><p style='text-align:left'>رفعت الجلسة في تمام الساعة <b>" + text(report.endTime, "19:00") + "</b>.</p>";
  return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>' +
    '@page{size:A4;margin:18mm} body{direction:rtl;font-family:Arial,Tahoma,sans-serif;font-size:15px;line-height:1.6;color:#111}' +
    'h1{font-size:20px;margin:2px 0} p{text-align:justify;margin:7px 0;page-break-inside:avoid} table{width:100%;border-collapse:collapse} th,td{padding:5px 8px;text-align:right;vertical-align:top} .meta{border-top:1px dashed #777;margin-top:14px} .meta tr{border-bottom:1px solid #ddd} .header{border-bottom:2px solid #777;margin-bottom:15px} li{margin:4px 0}</style></head><body>' +
    '<div style="text-align:center;font-weight:bold;line-height:1.5">الجمهورية الجزائرية الديمقراطية الشعبية<br>وزارة الشباب والرياضة<br>ولاية ' +
    text(report.wilayaName || report.wilaya) + '<br>مديرية الشباب والرياضة</div>' +
    '<table class="header"><tr><td style="text-align:center;vertical-align:middle"><h1>' + title + ' ' + e(periodText(report)) +
    '</h1><b>' + text(report.assocName) + '</b><div>رقم الاعتماد: ' + text(report.accreditation || (club && club.accreditation)) +
    '</div></td><td style="width:138px;text-align:center">' + qr + '<div dir="ltr" style="direction:ltr;font-size:12px">' + text(report.inspectionVisa) + '</div></td></tr></table>' +
    paragraphs + (report.summary && (noQuorum || !report.minutesVersion) ? "<p><b>الخلاصة:</b> " + e(report.summary) + "</p>" : "") +
    '<table class="meta">' + meta + '</table>' +
    (exclusion ? '<p style="font-size:12px;line-height:1.5;color:#444">ملاحظة: '+e(exclusion)+'</p>' : '') + '</body></html>';
}

function reportPdf_(report, club, reportId) {
  const html = reportPdfHtml_(report, club);
  const pdf = Utilities.newBlob(html, "text/html", "PV-" + reportId + ".html").getAs("application/pdf");
  return pdf.setName("PV-" + reportId + ".pdf");
}

function sendRoutedNotice_(data, grant, publicDemo) {
  try {
    const routing = noticeRouting_();
    const mode = data.mode || "demo";
    if ((publicDemo && routing.mode !== "demo") || routing.mode !== mode) return jsonOut_({ ok: false, error: "MAIL_MODE_CHANGED" });
    const ref = data.recipient;
    const kind = ref ? ref.kind : data.routeKind;
    const key = kind === "bureau" ? "directorate" : kind === "appeal" ? "members" : kind;
    if (mode === "demo" && !Object.prototype.hasOwnProperty.call(routing.addresses, key)) {
      return jsonOut_({ ok: false, error: "BRIDGE_PAYLOAD_REJECTED" });
    }
    let recipient = routing.addresses[key];
    let registeredTarget;
    if (mode === "registered" || data.reportId) {
      if (!grant) return jsonOut_({ ok: false, error: "BRIDGE_CREDENTIAL_REJECTED" });
      const target = registeredNoticeTarget_(ref, grant);
      registeredTarget = target;
      if (!target) return jsonOut_({ ok: false, error: "MAIL_RECIPIENT_NOT_FOUND" });
      if (mode === "registered") {
        recipient = normalizedBridgeAddresses_([target.email])[0];
        if (!recipient) return jsonOut_({ ok: false, error: "MAIL_ADDRESS_MISSING_OR_INVALID" });
      }
    }
    let attachment;
    if (data.reportId) {
      if (!/^[A-Za-z0-9_-]{1,180}$/.test(data.reportId) || !["association","representative"].includes(ref.kind)) {
        return jsonOut_({ ok: false, error: "BRIDGE_PAYLOAD_REJECTED" });
      }
      const report = firebaseMailRecord_("associatech_dz_archive/" + data.reportId);
      if (!report || report.assocId !== (ref.kind==="association"?ref.id:ref.assocId) || report.wilaya !== ref.wilaya) {
        return jsonOut_({ ok: false, error: "MAIL_REPORT_NOT_FOUND" });
      }
      if (!report.inspectionVisa || !report.accreditedAt) return jsonOut_({ ok: false, error: "MAIL_REPORT_NOT_ACCREDITED" });
      if(ref.kind==="representative"){
        if(grant.role!=="INSPECTION" || !report.repId || ref.id!==report.repId || report.documentKind==="NO_QUORUM" ||
            registeredTarget.deleted || registeredTarget.status!=="APPROVED" || !repIdOk_(report.dossierId))return jsonOut_({ok:false,error:"BRIDGE_OPERATION_FORBIDDEN"});
        const doc=firebaseMailRecord_("associatech_dz_clubs/"+report.assocId);
        const d=repList_(doc?.dossiers).find(x=>x.id===report.dossierId);
        if(!doc?.club||doc.deleted||doc.wilaya!==report.wilaya||!d||d.repId!==ref.id||d.assocId!==report.assocId||
           d.wilaya!==report.wilaya||(d.approvedArchiveId&&d.approvedArchiveId!==data.reportId))
          return jsonOut_({ok:false,error:"MAIL_REPORT_NOT_FOUND"});
        registeredTarget=doc.club;
      }
      let printable = report;
      if (data.correctionId) {
        const cid = data.correctionId;
        if (grant.role !== "INSPECTION" || !/^COR-[A-Z0-9_-]{1,100}$/.test(cid)) return jsonOut_({ok:false,error:"BRIDGE_OPERATION_FORBIDDEN"});
        const c = (report.corrections || {})[cid];
        if (!c || c.id !== cid || c.originalArchiveId !== data.reportId || c.wilaya !== report.wilaya ||
            c.assocId !== report.assocId || !c.visaDate || !c.inspectionVisa || (!c.reason && !Object.keys(c.evidence || {}).length)) {
          return jsonOut_({ok:false,error:"MAIL_REPORT_NOT_FOUND"});
        }
        printable = Object.assign({}, report, {
          originalVisa: report.inspectionVisa, correctionReason: c.reason || "مستند مؤيد محفوظ لدى المفتشية",
          place: c.place, inspectionNote: c.inspectionNote || "", issuerRole: c.issuerRole,
          inspectionVisa: c.inspectionVisa, visaDate: c.visaDate, qrImage: c.qrImage
        });
      }
      if (grant.allow?.includes("minutesOnly")) {
        if(report.id!==data.reportId || !report.paperDocumentsConfirmed || report.deleted) return jsonOut_({ok:false,error:"MAIL_REPORT_NOT_ACCREDITED"});
        const title=data.correctionId?"محضر تصحيحي":"اعتماد رسمي لمحضر الجمعية العامة";
        data.subject="[AssociaTech-DZ] "+title+" — "+report.assocName+" ("+printable.inspectionVisa+")";
        data.body="رقم المحضر: "+printable.inspectionVisa+"\nتاريخ الاعتماد: "+printable.visaDate;
      }
      attachment = reportPdf_(printable, registeredTarget, data.correctionId || data.reportId);
      if (!attachment) return jsonOut_({ok:false,error:"MAIL_REPORT_PDF_FAILED"});
    }
    return sendNoticeMessage_(data, recipient, attachment);
  } catch (error) {
    console.error("Notice routing failed", error);
    return jsonOut_({ ok: false, error: "BRIDGE_NOTICE_ROUTING_FAILED" });
  }
}

function consumeDemoBudget_(operation) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return false;
  try {
    const props = PropertiesService.getScriptProperties();
    const key = "PORTAL_DEMO_BUDGET";
    const day = new Date().toISOString().slice(0, 10);
    let count;
    try { count = JSON.parse(props.getProperty(key) || "{}"); } catch (error) { count = {}; }
    if (count.day !== day) count = { day: day };
    if (Number(count[operation] || 0) >= DEMO_DAILY_LIMITS[operation]) return false;
    count[operation] = Number(count[operation] || 0) + 1;
    props.setProperty(key, JSON.stringify(count));
    return true;
  } finally { lock.releaseLock(); }
}

function publicDemoRequest_(request) {
  if (request.demoKey !== PUBLIC_DEMO_KEY) return { error: "INVALID_DEMO_KEY" };
  const routing = noticeRouting_();
  if (routing.mode !== "demo") return { error: "MAIL_MODE_CHANGED" };
  const role = request.demoRole;
  const national = ["ADMIN-ALL", "MJS-MINISTER", "MJS-ADMIN"].indexOf(role) >= 0;
  const roleOk = national || ["DJS-DIRECTOR", "DJS-BUREAU", "INSPECTION", "CLUB", "REP"].indexOf(role) >= 0;
  const id = /^[A-Za-z0-9_-]{1,180}$/;
  if (!roleOk || (!national && !/^[0-9]{2}$/.test(request.demoWilaya || ""))) return { error: "BRIDGE_PAYLOAD_REJECTED" };
  const w = national ? "*" : request.demoWilaya;
  const operation = request.operation;
  if (!Object.prototype.hasOwnProperty.call(DEMO_DAILY_LIMITS, operation)) return { error: "BRIDGE_OPERATION_FORBIDDEN" };
  const scope = { wilaya: w, assocId: role === "CLUB" ? request.demoAssocId : "" };
  if (role === "CLUB" && !id.test(scope.assocId || "")) return { error: "BRIDGE_PAYLOAD_REJECTED" };

  if (operation === "file") {
    if (!id.test(request.id || "")) return { error: "BRIDGE_PAYLOAD_REJECTED" };
    if (!consumeDemoBudget_(operation)) return { error: "DEMO_DAILY_LIMIT" };
    return { action: "file", id: request.id, scope: scope, publicDemo: true };
  }

  if (operation === "notice") {
    if (role === "ADMIN-ALL") return { error: "MAIL_DISABLED" };
    const types = ["NOTICE", "INVITES", "REP_ASSIGN", "GA_REQUEST", "PV_ACCREDITED", "APPEAL_DECISION", "ENTITY_REGISTERED", "CODE_REGEN", "REP_APPROVED", "REP_REJECTED", "ENTITY_CODE_REGEN", "REP_CODE_REGEN"];
    const kind = request.recipient ? request.recipient.kind : request.routeKind;
    const key = kind === "bureau" ? "directorate" : kind === "appeal" ? "members" : kind;
    if (types.indexOf(request.noticeType) < 0 || !Object.prototype.hasOwnProperty.call(routing.addresses, key)) return { error: "BRIDGE_PAYLOAD_REJECTED" };
    if (request.reportId) {
      if (role !== "INSPECTION" || request.noticeType !== "PV_ACCREDITED" || !request.recipient ||
          !["association","representative"].includes(request.recipient.kind) || !id.test(request.reportId) ||
          !id.test(request.recipient.id || "") || request.recipient.wilaya !== w) return { error: "BRIDGE_OPERATION_FORBIDDEN" };
    } else if (request.noticeType === "PV_ACCREDITED") return { error: "MAIL_REPORT_NOT_FOUND" };
    if (!consumeDemoBudget_(operation)) return { error: "DEMO_DAILY_LIMIT" };
    return { action: "demoRoutedNotice", request: request, grant: { wilaya: w, role: role, assocId: scope.assocId }, publicDemo: true };
  }

  if (["ADMIN-ALL", "MJS-ADMIN", "DJS-BUREAU", "INSPECTION", "CLUB"].indexOf(role) < 0) return { error: "BRIDGE_OPERATION_FORBIDDEN" };
  const meta = request.meta || {};
  const rawBytes = request.dataBase64;
  if (!id.test(meta.id || "") || !/^[0-9]{2}$/.test(meta.wilaya || "") ||
      (w !== "*" && meta.wilaya !== w) || (scope.assocId && meta.assocId !== scope.assocId) ||
      (meta.assocId && !id.test(meta.assocId)) || typeof request.fileName !== "string" || !request.fileName.trim() ||
      request.fileName.length > 200 || typeof rawBytes !== "string" || rawBytes.length > Math.ceil(700 * 1024 / 3) * 4 ||
      rawBytes.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(rawBytes) ||
      rawBytes.length / 4 * 3 - (rawBytes.endsWith("==") ? 2 : rawBytes.endsWith("=") ? 1 : 0) > 700 * 1024 ||
      typeof request.subject !== "string" || !request.subject.startsWith("[AssociaTech-DZ] ") || request.subject.length > 350 ||
      typeof request.body !== "string" || request.body.length > 24000) return { error: "BRIDGE_PAYLOAD_REJECTED" };
  if (!consumeDemoBudget_(operation)) return { error: "DEMO_DAILY_LIMIT" };
  const key = request.routeKind === "bureau" ? "directorate" : request.routeKind;
  const address = routing.addresses[key];
  const driveOnly = role === "ADMIN-ALL" || request.storageOnly === true;
  return { action: "upload", type: "FILE", subject: request.subject, body: request.body,
    scope: { wilaya: meta.wilaya, assocId: meta.assocId || "" }, uploadId: meta.id,
    publicDemo: true, fileName: request.fileName, mimeType: String(request.mimeType || "application/octet-stream").slice(0, 120),
    dataBase64: rawBytes, to: driveOnly || !address ? [] : [address],
    routingError: !driveOnly && !address ? "MAIL_RECIPIENT_NOT_FOUND" : "" };
}

function overviewTotals_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get("overview-totals-v1");
  if (cached) return JSON.parse(cached);
  const clubs = new Set(), assemblies = new Set();
  const documents = firebaseMailRecord_("associatech_dz_clubs");
  for (const doc of Object.values(documents || {})) {
    if (!doc || doc.deleted || !doc.club || !doc.club.id) continue;
    clubs.add(doc.club.id);
    for (const d of Object.values(doc.dossiers || {})) {
      if (d && d.id && !d.deleted && (!d.assocId || d.assocId === doc.club.id)) assemblies.add(d.id);
    }
  }
  const totals = {ok:true, associations:clubs.size, assemblies:assemblies.size};
  cache.put("overview-totals-v1", JSON.stringify(totals), 20);
  return totals;
}

// Separate display-name key for one association. Never unlocks identityBox.
// Keep the demo credentials and database rules separate from the private root.
function memberLabelKey_(p){
  const fail={ok:false,error:"MEMBER_SCOPE_DENIED"};
  try{
    if(!repIdOk_(p.assocId)||!/^\d{2}$/.test(p.wilaya||"")||typeof p.code!=="string"||!p.code||p.code.length>200)return fail;
    const club=firebaseMailRecord_("associatech_dz_clubs/"+p.assocId);
    if(!club||club.deleted||club.wilaya!==p.wilaya||club.club?.id!==p.assocId)return fail;
    if(p.role==="CLUB"){
      if(club.club.accessCode!==p.code)return fail;
    }else{
      const nat=["ADMIN-ALL","MJS-ADMIN","MJS-MINISTER"].includes(p.role);
      if(!nat&&!["DJS-DIRECTOR","DJS-BUREAU","INSPECTION"].includes(p.role))return fail;
      const gov=firebaseMailRecord_("associatech_dz_governance/national_summary");
      const allowed=a=>a.username===p.username && a.role===p.role && a.code===p.code && (nat||a.wilaya===p.wilaya)&&a.active!==false;
      const local=!nat&&firebaseMailRecord_("associatech_dz_governance/wilaya_"+p.wilaya);
      const users=repList_(local?.accounts).filter(a=>a.username===p.username);
      if(!(users.length?users:repList_(gov?.accounts)).some(allowed))return fail;
    }
    const prop=PropertiesService.getScriptProperties(),id="MEMBER_LABEL_ROOT_V2";
    let root=prop.getProperty(id);
    if(!root)root=withScriptLock_(function(){
      const current=prop.getProperty(id);
      if(current)return current;
      const value=Utilities.getUuid()+Utilities.getUuid();
      prop.setProperty(id,value);return value;
    });
    if(typeof root!=="string"||!root)return fail;
    const key=Utilities.computeHmacSha256Signature("ATDZ-LABEL2|"+p.wilaya+"|"+p.assocId,root,Utilities.Charset.UTF_8);
    return {ok:true,key:Utilities.base64Encode(key)};
  }catch(e){return fail;}
}

function doPost(e) {
  let data;
  try {
    data = JSON.parse((e && e.postData && e.postData.contents) || "{}");
  } catch (error) {
    return jsonOut_({ ok: false, error: "INVALID_BODY" });
  }
  if (!data || typeof data !== "object") return jsonOut_({ ok: false, error: "INVALID_BODY" });
  if(data.action==="memberLabelKey")return jsonOut_(memberLabelKey_(data));
  if (data.action === "overviewTotals") {
    try { return jsonOut_(overviewTotals_()); }
    catch (error) { return jsonOut_({ok:false,error:"OVERVIEW_UNAVAILABLE"}); }
  }
  if (data.action === "repMobile") return repMobile_(data);
  if (data.action === "noticeRouting") {
    try {
      return jsonOut_({ ok: true, mode: noticeRouting_().mode });
    } catch (error) {
      return jsonOut_({ ok: false, error: "BRIDGE_CONFIGURATION_INVALID" });
    }
  }
  if (data.action === "demoNotice") {
    if (data.reportId || (data.mode && data.mode !== "demo")) return jsonOut_({ ok: false, error: "BRIDGE_PAYLOAD_REJECTED" });
    if (!consumeDemoBudget_("notice")) return jsonOut_({ ok: false, error: "DEMO_DAILY_LIMIT" });
    return sendRoutedNotice_(data);
  }
  if (data.action === "demoBridge") {
    try { data = publicDemoRequest_(data); }
    catch (error) { return jsonOut_({ ok: false, error: "BRIDGE_NOTICE_ROUTING_FAILED" }); }
    if (data.error) return jsonOut_({ ok: false, error: data.error });
    if (data.action === "demoRoutedNotice") return sendRoutedNotice_(data.request, data.grant, true);
  } else if (data.portalAuth) {
    data = staticBridgeRequest_(data);
    if (data.error) return jsonOut_({ ok: false, error: data.error });
    if (data.action === "authorize") return jsonOut_({ ok: true, driveOnly: data.driveOnly, canMail: data.canMail });
    if (data.action === "registeredNotice") return sendRoutedNotice_(data.request, data.grant);
    if (data.action === "noticeSettings") {
      try { return updateNoticeRouting_(data.request); }
      catch (error) { return jsonOut_({ ok: false, error: "BRIDGE_CONFIGURATION_INVALID" }); }
    }
  } else if (!validBridgeKey_(data.key)) {
    return jsonOut_({ ok: false, error: "INVALID_KEY" });
  }
  if (["ping", "file", "inbox"].indexOf(data.action) >= 0) return handleRead_(data);
  if (["upload", "mail"].indexOf(data.action) < 0) return jsonOut_({ ok: false, error: "UNKNOWN_ACTION" });
  return withScriptLock_(function() {
    try {
      let driveId = "";
      let driveUrl = "";
      let attachedViaDriveLink = false;
      const options = {};

      if (data.type === "FILE") {
        if (!data.dataBase64 || !data.fileName || !data.scope) {
          return jsonOut_({ ok: false, error: "MISSING_FILE_PAYLOAD" });
        }
        const bytes = Utilities.base64Decode(data.dataBase64);
        const blob = Utilities.newBlob(bytes, data.mimeType || "application/octet-stream", String(data.fileName));
        const folder = getOrCreateFolder_();
        const file = existingUpload_(folder, String(data.fileName), data.scope, data.uploadId, data.publicDemo) || folder.createFile(blob);
        storeScope_(file, data.scope, data.uploadId, data.publicDemo);
        driveId = file.getId();
        driveUrl = file.getUrl();
        if (bytes.length <= MAX_EMAIL_ATTACHMENT_BYTES) {
          options.attachments = [blob];
        } else {
          attachedViaDriveLink = true;
        }
      }

      const routedRecipient = data.testRouting === true
        && Object.prototype.hasOwnProperty.call(TEST_MAIL_ROUTING, data.routeKind)
        ? TEST_MAIL_ROUTING[data.routeKind]
        : (data.to || CENTRAL_EMAIL);
      const recipients = Array.isArray(routedRecipient)
        ? routedRecipient.map(function(x) { return String(x || "").trim(); }).filter(Boolean).join(",")
        : String(routedRecipient || "").trim();

      let finalBody = String(data.body || "");
      if (attachedViaDriveLink && driveUrl) {
        finalBody += (finalBody ? "\n\n" : "") + "رابط الملف المرفق على Google Drive: " + driveUrl;
      }

      let mailError = data.routingError || "";
      let mailSent = false;
      if (recipients) {
        try {
          const cache = CacheService.getScriptCache();
          const sentKey = driveId && data.uploadId ? "upload-mail:" + bridgeDigest_(driveId + "|" + recipients) : "";
          if (!sentKey || !cache.get(sentKey)) {
            MailApp.sendEmail(recipients, String(data.subject || "[AssociaTech-DZ]"), finalBody, options);
            if (sentKey) cache.put(sentKey, "1", 21600);
          }
          mailSent = true;
        } catch (error) {
          if (!driveId) return jsonOut_({ ok: false, error: "BRIDGE_MAIL_SEND_FAILED" });
          // Keep the successful Drive result even when mail fails.
          mailError = "BRIDGE_MAIL_SEND_FAILED";
        }
      }

      return jsonOut_({
        ok: true,
        id: driveId,
        url: driveUrl,
        attachedViaDriveLink: attachedViaDriveLink,
        mailError: mailError,
        mailSent: mailSent,
        mailTo: mailSent ? recipients : "",
        sentAt: new Date().toISOString()
      });
    } catch (err) {
      return jsonOut_({ ok: false, error: String(err) });
    }
  });
}

// Directorate mobile integration v1. Demo environment only: the existing RTDB
// is publicly readable/writable. These grants isolate bridge operations, not Firebase.
// Draft Q3: deploy only together with the updated platform and Android contract.
const REP_RULES_VERSION = "ATDZ-2026-12-16-Q3";
function repList_(value) { return Object.values(value || {}).filter(x => x && typeof x === "object"); }
function repIdOk_(x) { return typeof x === "string" && /^[A-Za-z0-9_-]{1,180}$/.test(x); }
function repFail_(code) { throw new Error(code); }
function repSessionTypeCode_(type) {
  return type === "AGO" ? "AGO" : type === "AGEx" ? "AGX" : type === "AGE" ? "AGE" : "";
}
function repActivationParamsValid_(p) {
  const allowed = ["action","operation","demoKey","portalAuth","wilaya","assocId","dossierId","repId","repCode","sessionCode","deviceId"];
  return Object.keys(p || {}).every(key => allowed.includes(key));
}
function repFetch_(path, options) {
  const res = UrlFetchApp.fetch(RTDB_URL + path + ".json", Object.assign({muteHttpExceptions:true},options || {}));
  if (res.getResponseCode() < 200 || res.getResponseCode() >= 300) repFail_("REP_FIREBASE_" + res.getResponseCode());
  return res;
}
function repCreate_(path, data) {
  const r = repFetch_(path,{headers:{"X-Firebase-ETag":"true"}});
  if (JSON.parse(r.getContentText()) !== null) return false;
  const h = r.getAllHeaders();
  const etag = h.ETag || h.Etag || h.etag;
  if (!etag) repFail_("REP_ETAG_REQUIRED");
  repFetch_(path,{method:"put",contentType:"application/json",headers:{"if-match":etag},payload:JSON.stringify(data)});
  return true;
}
// Mirror AT_STATE.agendaPolicyKey/executiveVoteAllowed; keep parity tests.
function repAgendaPolicyKey_(value) {
  return String(value == null ? "" : value).normalize("NFKC").trim().replace(/^\[إلزامي\]\s*/u, "").replace(/\s+/gu, " ").trim();
}
function repExecutiveVoteAllowed_(type,title,settings) {
  if (!["AGO","AGEx"].includes(type)) return true;
  const entry = settings && settings.executiveVotePolicy && settings.executiveVotePolicy[type] || {};
  const key = repAgendaPolicyKey_(title);
  const keys = values => Object.values(values || {}).map(repAgendaPolicyKey_).filter(Boolean);
  if (key && keys(entry.denyTitles).includes(key)) return false;
  if (key && keys(entry.allowTitles).includes(key)) return true;
  return entry.defaultAllowed === true;
}
function repAgendaEligible_(attendance, item) {
  return attendance.filter(m=>m.signed===true&&m.paid===true&&m.category!=="NON_VOTING"&&
    (!m.byProxy||(m.proxyVoteAllowed&&(item.executiveAllowed===true||m.proxyAgentCategory!=="EXECUTIVE"||m.proxyExecAllowed===true))) &&
    (item.executiveAllowed===true||m.category!=="EXECUTIVE")).length;
}
  // Shared ballot rules (mirrored verbatim in the Apps Script bridge).
  function candidateGroup(c) {
    if (["PRESIDENT","EXECUTIVE"].includes(c.candidateGroup)) return c.candidateGroup;
    const p = String(c.position || "").trim();
    if (["رئيس الجمعية","رئيس","رئاسة الجمعية"].includes(p)) return "PRESIDENT";
    if (["عضو المكتب التنفيذي","المكتب التنفيذي","عضو تنفيذي","نائب الرئيس","الأمين العام","أمين المال","نائب الأمين العام"].includes(p)) return "EXECUTIVE";
    return "";
  }
  function auditorNames(value) {
    const input = typeof value === "string" ? value.split(/\r?\n/) : Object.values(value || {});
    return [...new Set(input.map(x => String(x || "").normalize("NFKC").trim().replace(/\s+/gu," ")).filter(Boolean))];
  }
  function ballotPlan(d, candidates, allowExecutive) {
    const agenda = Object.values(d.agenda || {}).map(String);
    const auditorTitle = "انتخاب محافظ الحسابات";
    const isAuditor = x => /(?:انتخاب|اختيار|تعيين|اقتراح).*(?:محافظ|محافظي|محافظو) الحسابات/u.test(x);
    const isElection = x => /انتخاب.*(?:رئيس|رئاسة|المكتب التنفيذي)/u.test(x);
    const names = auditorNames(d.auditorCandidates);
    const items = [];
    const add = (title,kind,options=[],seats=1) => items.push({id:"A-"+(items.length+1),title,kind,executiveAllowed:allowExecutive(d.type,title),candidates:options,seats});
    let auditorAdded=false;
    for (const title of agenda) {
      if (d.type==="AGE" && isElection(title)) continue;
      if (isAuditor(title)) {
        if (!auditorAdded) {
          if(names.length<3||names.length>100||names.some(n=>n.length>180))throw Error("REP_AUDITOR_CANDIDATES_REQUIRED");
          add(title,"AUDITOR",names.map((name,i)=>({id:"AUD-"+(i+1),name})));auditorAdded=true;
        }
      } else add(title,"YES_NO_ABSTAIN");
    }
    if(names.length && !auditorAdded) {
      if(names.length<3||names.length>100||names.some(n=>n.length>180))throw Error("REP_AUDITOR_CANDIDATES_REQUIRED");
      add(auditorTitle,"AUDITOR",names.map((name,i)=>({id:"AUD-"+(i+1),name})));
    }
    if(d.type==="AGE"){
      const seats=Number(d.executiveSeats);
      if(!Number.isInteger(seats)||seats<1||seats>100)throw Error("REP_EXECUTIVE_SEATS_REQUIRED");
      const approved=Object.values(candidates||{}).filter(c=>c&&c.status==="APPROVED"&&c.dossierId===d.id);
      const options=group=>approved.filter(c=>candidateGroup(c)===group).map(c=>({id:String(c.id),name:String(c.name||"")}));
      const presidents=options("PRESIDENT"), executives=options("EXECUTIVE");
      if(!presidents.length||executives.length<seats||
          [...presidents,...executives].some(c=>!/^[A-Za-z0-9_-]{1,180}$/.test(c.id)||!c.name)||
          new Set([...presidents,...executives].map(c=>c.id)).size!==presidents.length+executives.length)throw Error("REP_ELECTION_CANDIDATES_REQUIRED");
      add("انتخاب رئيس الجمعية","PRESIDENT",presidents);
      add("انتخاب أعضاء المكتب التنفيذي","EXECUTIVE",executives,seats);
    }
    return items;
  }
  // Each runoff is limited to the tied/remaining candidates and remaining seats.
  function evaluateBallot(item, rounds, cap) {
    let pool=item.candidates.slice(), remaining=item.seats, elected=[], history=[];
    const validInt=x=>Number.isInteger(x)&&x>=0;
    if (!Array.isArray(rounds)||rounds.length<1||rounds.length>20) throw Error("REP_BALLOT_INVALID");
    for(const [index,r] of rounds.entries()){
      if(!remaining||!pool.length||!r||!validInt(r.ballotsCast)||!validInt(r.blank)||r.ballotsCast>cap||r.blank>r.ballotsCast)throw Error("REP_BALLOT_INVALID");
      const expressed=r.ballotsCast-r.blank, votes=Array.isArray(r.candidateVotes)?r.candidateVotes:[];
      if(votes.length!==pool.length||new Set(votes.map(v=>v.candidateId)).size!==pool.length||
        votes.some(v=>!pool.some(c=>c.id===v.candidateId)||!validInt(v.votes)||v.votes>expressed))throw Error("REP_BALLOT_INVALID");
      const sum=votes.reduce((n,v)=>n+v.votes,0);
      if(sum<expressed||sum>expressed*remaining)throw Error("REP_BALLOT_INVALID");
      const ranked=pool.map(c=>({...c,votes:votes.find(v=>v.candidateId===c.id).votes})).sort((a,b)=>b.votes-a.votes);
      const positive=ranked.filter(c=>c.votes>0);
      const cutoff=positive.length>=remaining?positive[remaining-1].votes:0;
      const secure=positive.filter(c=>c.votes>cutoff);
      const tied=ranked.filter(c=>c.votes===cutoff);
      const slots=remaining-secure.length;
      const winners=tied.length<=slots&&cutoff>0?[...secure,...tied]:secure;
      elected.push(...winners.map(({id,name})=>({id,name})));
      remaining-=winners.length;
      pool=remaining?(cutoff>0?tied.filter(c=>!winners.some(w=>w.id===c.id)):ranked.filter(c=>!winners.some(w=>w.id===c.id))):[];
      history.push({round:index+1,ballotsCast:r.ballotsCast,blank:r.blank,candidateVotes:ranked.map(c=>({candidateId:c.id,name:c.name,votes:c.votes})),elected:winners.map(c=>c.id),remainingSeats:remaining});
    }
    return {ballotId:item.id,title:item.title,kind:item.kind,seats:item.seats,executiveAllowed:item.executiveAllowed,eligibleVoterCount:cap,rounds:history,elected,remainingSeats:remaining,nextCandidates:pool.map(({id,name})=>({id,name})),resolved:remaining===0};
  }

// Identity v1. Preserve leading zeroes. Never infer a numeric ID or a century.
function idText_(value) {
  return typeof value==="string" ? value.trim().replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15)) : "";
}
function idNin_(value) {
  const n=idText_(value).replace(/[\s-]/g,"");
  return /^\d{15,18}$/.test(n) ? n : "";
}
// Only forward canonical encrypted fields. No decryption or image transfer on the bridge.
function repBox_(box){
  if(!box||box.v!==2||!["FULL","NIN"].includes(box.mode)||typeof box.salt!=="string"||typeof box.iv!=="string"||typeof box.data!=="string"||
    !/^[a-zA-Z0-9+/]{22}==$/.test(box.salt)||!/^[a-zA-Z0-9+/]{16}$/.test(box.iv)||
    !/^[a-zA-Z0-9+/]{44,2048}={0,2}$/.test(box.data)||box.data.length%4!==0)return null;
  return {v:2,mode:box.mode,salt:box.salt,iv:box.iv,data:box.data};
}
function repIdentityRows_(source) {
  const counts=new Map();
  const keys=source.map(m=>{
    const n=idNin_(m.nin);
    const tag=n?bridgeDigest_("ATDZ-NIN2|"+n):m.ninTag;
    if(typeof tag!=="string"||!/^[0-9a-f]{64}$/.test(tag))return "";
    counts.set(tag,(counts.get(tag)||0)+1);
    return tag;
  });
  return source.map((m,i)=>{
    const tag=keys[i];
    if(!tag||counts.get(tag)!==1||[m.cardNumber,m.documentNumber,m.birthDate,m.dateOfBirth,m.expiryDate,m.identityDigest].some(x=>x!=null&&x!==""))return null;
    if(m.identityBox==null)return idNin_(m.nin)&&!m.ninTag?{mode:"NIN",tag}:null;
    const box=repBox_(m.identityBox);
    return box&&tag===m.ninTag?{mode:box.mode,tag,box}:null;
  });
}
function repIdentityRef_(row,sessionId,token) {
  if(!row)return {mode:"UNAVAILABLE"};
  const msg="ATDZ-MATCH2|"+sessionId+"|"+row.mode+"|"+row.tag;
  const ref=Utilities.computeHmacSha256Signature(msg,token,Utilities.Charset.UTF_8)
    .map(x=>("0"+(x&255).toString(16)).slice(-2)).join("");
  return row.box?{mode:row.mode,ref,box:row.box}:{mode:row.mode,ref};
}
function repIdentityCheck_(){
  const identityBox={"v": 2, "mode": "FULL", "salt": "AQEBAQEBAQEBAQEBAQEBAQ==", "iv": "AgICAgICAgICAgIC", "data": "c6gXCQ2NtutvlENEr6sAEzmiCiXHajmkr8na+njqyQjB+wGTNNGcHeDgsInGOJ9Uz0GFL5M7NKFn5qDzaRocx6kcWOaXPXyZxxM0SWELSRGrkcTm7oP/dcVU/ovX/DPPrg=="};
  const row=repIdentityRows_([{ninTag:bridgeDigest_("ATDZ-NIN2|000000000000000001"),identityBox}])[0];
  const m=repIdentityRef_(row,"RS-TEST","a".repeat(64));
  return m.ref==="88b7493c6bf934fd3955d07698e8224eccc43e24dbb855dd8ef5b8350a168004"&&m.box.data===identityBox.data;
}
function repIdentitySnapshot_(d){
  return bridgeDigest_(JSON.stringify(repList_(d.members).map(m=>[m.nin,m.ninTag,m.identityBox?.v,m.identityBox?.mode,m.identityBox?.salt,m.identityBox?.iv,m.identityBox?.data,m.identityBox!=null,m.identityDigest,m.cardNumber,m.documentNumber,m.birthDate,m.dateOfBirth,m.expiryDate])));
}
function repAssignment_(ref, allowClosed) {
  if (!repIdOk_(ref.assocId) || !repIdOk_(ref.dossierId) || !repIdOk_(ref.repId) || !/^[0-9]{2}$/.test(ref.wilaya || "")) repFail_("REP_BAD_SCOPE");
  const doc = firebaseMailRecord_("associatech_dz_clubs/" + ref.assocId);
  const d = doc && repList_(doc.dossiers).find(x => x.id === ref.dossierId);
  if (!d || !["AGO","AGEx","AGE"].includes(d.type) || !/^\d{4}-\d{2}-\d{2}$/.test(d.submittedAt||"") || doc.deleted || doc.wilaya !== ref.wilaya || d.wilaya !== ref.wilaya || d.assocId !== ref.assocId ||
      d.repId !== ref.repId || !d.repSession || d.repSession.repId !== ref.repId ||
      Number(d.repSession.round) !== Number(d.convocationRound || 1) ||
      !/^[a-f0-9]{64}$/.test(d.repSession.codeHash || "") || !(Date.parse(d.repSession.expiresAt) > Date.now()) ||
      !(allowClosed ? ["APPROVED","HELD","POSTPONED"].includes(d.status) : d.status === "APPROVED")) repFail_("REP_ASSIGNMENT_UNAVAILABLE");
  const gov = firebaseMailRecord_("associatech_dz_governance/wilaya_" + ref.wilaya);
  const nat = firebaseMailRecord_("associatech_dz_governance/national_summary");
  const rep = repList_(gov && gov.representatives).concat(repList_(nat && nat.representatives)).find(x => x.id === ref.repId && x.wilaya === ref.wilaya);
  if (!rep || rep.status !== "APPROVED") repFail_("REP_NOT_APPROVED");
  const settings = (nat && nat.settings) || {};
  const locked = d.type === "AGE" && settings.enforceAgeAppealLock !== false && repList_(doc.appeals).some(x => x.status === "PENDING" && (x.assocId === d.assocId || x.dossierId === d.id));
  if (locked && !allowClosed) repFail_("REP_APPEAL_LOCKED");
  const members = repList_(d.members).map((m,i) => ({id:"M-"+(i+1),name:m.identityBox?"عضو":String(m.name||""),position:String(m.position||""),category:m.category||"GENERAL",paid:m.paid===true}));
  const attendanceFlags=repList_(d.members).map(m=>canAttend(m,d,settings));
  const numerator = Math.max(1,Number(settings.quorumNumerator)||2), denominator = Math.max(1,Number(settings.quorumDenominator)||3);
  const round = Number(d.convocationRound || 1);
  const bundle = {contractVersion:2,rulesVersion:REP_RULES_VERSION,sessionId:"RS-"+d.repSession.codeHash.slice(0,32),dossierId:d.id,assocId:d.assocId,wilaya:d.wilaya,
    assocName:d.assocName,repId:d.repId,repName:d.repName||rep.fullName||"",type:d.type,convocationRound:round,heldAt:d.submittedAt,time:d.time,place:d.place,
    status:d.status,members,agenda:ballotPlan(d,doc.candidates,(type,title)=>repExecutiveVoteAllowed_(type,title,settings)),
    approvedCandidates:repList_(doc.candidates).filter(x=>x.status==="APPROVED"&&x.dossierId===d.id).map(x=>({id:x.id,name:x.name,candidateGroup:candidateGroup(x)})),
    ageAppealLocked:locked,rules:{quorumNumerator:numerator,quorumDenominator:denominator,secondRoundMinPaidPresent:1,zeroEligibleFirstRound:"BLOCK",majority:"STRICT_HALF_EXPRESSED",allowLateAttendance:true,executiveVotePolicy:"PER_AGENDA_ITEM"},
    expiresAt:d.repSession.expiresAt,isDemo:false};
  bundle.proxyPolicy={allowed:settings.allowProxies===true,limit:Math.max(1,Math.floor(Number(settings.proxyLimit)||1)),canVote:settings.allowProxies===true&&(settings.proxyVoteTypes||[]).includes(d.type),allowExecutiveAgentVote:settings.allowProxies===true&&settings.allowExecutiveProxyVote===true};
  bundle.fiscalYear=String(d.fiscalYear||d.submittedAt.slice(0,4));
  bundle.fiscalPeriod=d.fiscalPeriod||"YEAR";
  bundle.assemblyNumber=d.assemblyNumber||"";
  bundle.reportCode="REP-"+bundle.sessionId.slice(3).toUpperCase();
  bundle.allowUnpaidAttendance=settings.allowUnpaidAttendance!==false && d.allowUnpaidAttendance!==false;
  bundle.members.forEach((m,i)=>{ if(!attendanceFlags[i]) m.attendanceAllowed=false; });
  const fingerprint = bridgeDigest_(JSON.stringify({members:bundle.members,agenda:bundle.agenda,candidates:bundle.approvedCandidates,rules:bundle.rules,fiscalYear:d.fiscalYear,fiscalPeriod:d.fiscalPeriod,heldAt:bundle.heldAt,time:bundle.time,place:bundle.place}));
  // Additive contract metadata, outside the assignment fingerprint for existing grants.
  bundle.sessionFlow={quorum:"FINAL_PAID_PRESENT",closeVoting:"LAST_ELIGIBLE_BALLOT",confirmEnd:"REPRESENTATIVE",notesRequired:false};
  return {d,rep,bundle,fingerprint,settings};
}
function repGrant_(p, allowClosed) {
  if (!/^[a-f0-9]{64}$/.test(p.grant || "") || !repIdOk_(p.deviceId)) repFail_("REP_GRANT_REQUIRED");
  const key = "REP_GRANT_" + bridgeDigest_(p.grant);
  const raw = PropertiesService.getScriptProperties().getProperty(key);
  if (!raw) repFail_("REP_GRANT_REQUIRED");
  const g = JSON.parse(raw);
  if (g.deviceId !== p.deviceId || !(Date.parse(g.expiresAt) > Date.now())) repFail_("REP_GRANT_EXPIRED");
  const a = repAssignment_(g,allowClosed);
  if (a.bundle.sessionId !== g.sessionId || a.fingerprint !== g.fingerprint || (g.identitySnapshot && g.identitySnapshot!==repIdentitySnapshot_(a.d)) || a.bundle.ageAppealLocked) repFail_("REP_SESSION_CHANGED");
  return {g,a};
}
function repBytes_(p) {
  if (!repIdOk_(p.fileId) || typeof p.fileName !== "string" || !p.fileName.trim() || p.fileName.length>180 ||
      !["application/pdf","image/jpeg","image/png","text/plain"].includes(p.mimeType) ||
      typeof p.dataBase64!=="string" || p.dataBase64.length>Math.ceil(700*1024/3)*4 ||
      p.dataBase64.length%4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(p.dataBase64)) repFail_("REP_FILE_INVALID");
  const bytes=Utilities.base64Decode(p.dataBase64);
  if (!bytes.length || bytes.length>700*1024) repFail_("REP_FILE_INVALID");
  return bytes;
}
function repUpload_(p,g,a) {
  const bytes=repBytes_(p);
  const scope={wilaya:g.wilaya,assocId:g.assocId};
  const fileId=g.sessionId+"-"+p.fileId;
  if(!repIdOk_(fileId))repFail_("REP_FILE_INVALID");
  const path="associatech_dz_files/"+fileId;
  const old=firebaseMailRecord_(path);
  const b64=Utilities.base64Encode(bytes), hash=bridgeDigest_(b64);
  if(old) {
    if(old.file?.contentDigest!==hash || old.file?.dossierId!==g.dossierId || old.file?.name!==p.fileName) repFail_("REP_FILE_CONFLICT");
    return {ok:true,fileId,driveId:old.file.driveId,url:old.file.driveUrl,mailSent:false,duplicate:true};
  }
  const folder=getOrCreateFolder_();
  let f=existingUpload_(folder,p.fileName,scope,fileId,false);
  if(f && Utilities.base64Encode(f.getBlob().getBytes())!==b64) repFail_("REP_FILE_CONFLICT");
  if(!f) {f=folder.createFile(Utilities.newBlob(bytes,p.mimeType,p.fileName));storeScope_(f,scope,fileId,false);}
  const now=new Date().toISOString();
  const meta={id:fileId,name:p.fileName,mime:p.mimeType,size:bytes.length,subject:"محضر أو مرفق ميداني",category:"محضر",fromUser:g.adminUser||g.repId,fromRole:g.adminUser?"ADMIN-ALL":"REP",fromName:g.adminUser||a.bundle.repName,
    dossierId:g.dossierId,sessionId:g.sessionId,assocId:g.assocId,wilaya:g.wilaya,toLabel:"المفتشية",source:"APP",status:"STORED",driveId:f.getId(),driveUrl:f.getUrl(),updatedAt:now,createdAt:now,contentDigest:hash};
  if(!repCreate_(path,{fileId,wilaya:g.wilaya,assocId:g.assocId,deleted:false,file:meta,updatedAt:now,rev:1,originDevice:g.deviceId,opId:fileId})) repFail_("REP_FILE_CONFLICT");
  return {ok:true,fileId,driveId:f.getId(),url:f.getUrl(),mailSent:false};
}
function repRouteDigest_(routing,a) {
  const route=routing.mode==="demo" ? routing.addresses.members : repList_(a.d.members).map(m=>String(m.email||"").trim().toLowerCase());
  return bridgeDigest_(JSON.stringify(route));
}
// One ticket for a whole ballot. This operation never receives individual choices.
function repCodeValid_(code,type) {
  if(typeof code!=="string")return false;
  if(/^VT-(?:[A-F0-9]{4}-){3}[A-F0-9]{4}$/.test(code))return true;
  const match=/^(AGO|AGX|AGE)-([A-Z0-9]{3})$/.exec(code);
  return !!match && match[1]===repSessionTypeCode_(type) && /[A-Z]/.test(match[2]) && /[0-9]/.test(match[2]);
}
function repReceipt_(p,g,a,routing) {
  if (p.mode !== routing.mode || p.sessionId !== g.sessionId || (g.receiptRoute && g.receiptRoute!==repRouteDigest_(routing,a))) repFail_("REP_RECEIPT_SCOPE");
  const allowed = ["action","operation","demoKey","portalAuth","grant","deviceId","mode","sessionId","memberId","voteCode"];
  if (Object.keys(p).some(k=>!allowed.includes(k)) || !repCodeValid_(p.voteCode,a.bundle.type)) repFail_("REP_RECEIPT_INVALID");
  const b=a.bundle, i=b.members.findIndex(m=>m.id===p.memberId), m=b.members[i];
  if (!m || !m.paid || m.category==="NON_VOTING" ||
      !b.agenda.some(x=>x.executiveAllowed || m.category!=="EXECUTIVE")) repFail_("REP_RECEIPT_INELIGIBLE");
  const source=repList_(a.d.members)[i];
  const target=routing.mode==="demo" ? routing.addresses.members : source.email;
  const email=normalizedBridgeAddresses_([String(target||"").trim()])[0];
  if (!email) repFail_("REP_RECEIPT_ADDRESS");
  if(routing.mode==="registered" && repList_(a.d.members).filter(row=>String(row.email||"").trim().toLowerCase()===email).length!==1)
    repFail_("REP_RECEIPT_SHARED_ADDRESS");
  const props=PropertiesService.getScriptProperties();
  const prefix="REP_RECEIPT_"+bridgeDigest_(g.sessionId).slice(0,24)+"_";
  // Separate opaque markers. No member -> vote code table, no mail body in storage.
  const codeKey=prefix+"C"+bridgeDigest_(p.voteCode), memberKey=prefix+"M"+bridgeDigest_(m.id);
  const sentCode=props.getProperty(codeKey), sentMember=props.getProperty(memberKey);
  if (sentCode && sentMember) return {ok:true,mailSent:true,duplicate:true};
  if (sentCode || sentMember) repFail_("REP_RECEIPT_CONFLICT");
  const report=firebaseMailRecord_("associatech_dz_field_reports/PV-"+g.sessionId);
  if (report && (report.documentKind!=="PV" || !repList_(report.attendanceSheet).some(x=>x.memberId===m.id&&x.signed) ||
      !repList_(report.voteCodesSheet).some(x=>x.voteCode===p.voteCode))) repFail_("REP_RECEIPT_SCOPE");
  const subject="[AssociaTech-DZ] إيصال التصويت الإلكتروني";
  const body=["إيصال التصويت الإلكتروني",String(b.assocName||"").replace(/[\r\n]/g," ").slice(0,160),
    "تاريخ الجمعية العامة "+b.heldAt, "رمز ورقة التصويت", p.voteCode,
    "احتفظ بهذا الرمز للتحقق من جميع اختياراتك في ملحق المحضر بعد اعتماده.",
    "لا تشارك الرمز مع أي شخص."].join("\n");
  let mailSent = false;
  try {
    MailApp.sendEmail(email, subject, body);
    mailSent = true;
  } catch (err) {
    console.warn("MailApp sendEmail failed: " + err.message);
    mailSent = false;
  }
  try { props.setProperties({[codeKey]:g.expiresAt,[memberKey]:g.expiresAt}); }
  catch (_) { return {ok:true,mailSent:mailSent,warning:"REP_RECEIPT_MARKER_FAILED"}; }
  return {ok:true,mailSent:mailSent};
}

// Only planned agenda values can enter the public, code-only minutes annex.
function repVoteSheet_(r,b,attendance,votes,elections) {
  if (r.voteCodesSheet===undefined) return undefined; // legacy client
  const sheet=r.voteCodesSheet, invalid=()=>repFail_("REP_VOTE_SHEET_INVALID");
  const eligible=attendance.filter(x=>x.signed&&x.paid&&x.category!=="NON_VOTING"&&(!x.byProxy||(x.proxyVoteAllowed&&b.agenda.some(i=>i.executiveAllowed||(x.category!=="EXECUTIVE"&&(x.proxyAgentCategory!=="EXECUTIVE"||x.proxyExecAllowed===true)))))&&b.agenda.some(i=>i.executiveAllowed||x.category!=="EXECUTIVE"));
  if (!Array.isArray(sheet) || sheet.length!==eligible.length || r.documentKind!=="PV") invalid();
  const codeSet=new Set(), plan=[], labels={yes:"نعم",no:"لا",abstain:"امتناع"};
  let n=0;
  for(const item of b.agenda){
    if(item.kind==="YES_NO_ABSTAIN"){
      const v=votes[n++];
      plan.push({key:item.id,title:item.title,left:{yes:v.yes,no:v.no,abstain:v.abstain}});
    } else {
      const election=elections.find(x=>x.ballotId===item.id);
      let seats=item.seats;
      for(const round of election.rounds){
        plan.push({key:item.id+"-R"+round.round,title:item.title+" (الدور "+round.round+")",seats,
          cast:round.ballotsCast,blank:round.blank,pool:new Map(round.candidateVotes.map(c=>[c.candidateId,{name:c.name,left:c.votes}]))});
        seats=round.remainingSeats;
      }
    }
  }
  const result=sheet.map(row=>{
    if(!row || !repCodeValid_(row.voteCode,b.type) || codeSet.has(row.voteCode) ||
       Object.keys(row).some(k=>!["voteCode","choices"].includes(k)) ||
       !row.choices || typeof row.choices!=="object" || Array.isArray(row.choices)) invalid();
    codeSet.add(row.voteCode);
    const choices={};
    let count=0;
    for(const x of plan){
      if(!Object.prototype.hasOwnProperty.call(row.choices,x.key)) continue;
      const value=row.choices[x.key];
      let label;
      if(x.left){
        if(typeof value!=="string"||!Object.prototype.hasOwnProperty.call(labels,value)||--x.left[value]<0)invalid();
        label=labels[value];
      }else{
        if(!Array.isArray(value)||value.length>x.seats||new Set(value).size!==value.length||--x.cast<0)invalid();
        if(!value.length&&--x.blank<0)invalid();
        label=value.map(id=>{
          const c=x.pool.get(id);
          if(!c||--c.left<0)invalid();
          return c.name;
        }).join("، ")||"بيضاء / ملغاة";
      }
      // Stable keys, even for repeated titles or forbidden Firebase key characters.
      choices[x.key]=x.title+" — "+label;
      count++;
    }
    if(!count||count!==Object.keys(row.choices).length)invalid();
    return {voteCode:row.voteCode,choices};
  });
  for(const x of plan){
    if(x.left ? Object.values(x.left).some(v=>v!==0) : x.cast||x.blank||Array.from(x.pool.values()).some(c=>c.left))invalid();
  }
  return result.sort((x,y)=>x.voteCode.localeCompare(y.voteCode));
}

function repProxies_(report, bundle, attendance, refs) {
  const proxies=report.proxies || [];
  if(!Array.isArray(proxies))repFail_("REP_PROXY_INVALID");
  const principals=new Set(), counts=new Map(), images=new Set();
  const personal=new Set(attendance.filter(row=>row.signed).map(row=>row.memberId));
  const records=proxies.map(entry=>{
    const principal=attendance.find(row=>row.memberId===entry.principalId);
    const agent=attendance.find(row=>row.memberId===entry.agentId);
    if(!bundle.proxyPolicy.allowed || !principal || !agent || principal===agent ||
        !principal.paid || !agent.paid || principal.category==="NON_VOTING" || agent.category==="NON_VOTING" ||
        !principal.signed || !agent.signed || principals.has(principal.memberId) ||
        !["ACTIVE","CANCELLED_PERSONAL"].includes(entry.status) ||
        !refs.some(ref=>ref.fileId===entry.fileId) || images.has(entry.fileId))repFail_("REP_PROXY_INVALID");
    principals.add(principal.memberId);
    images.add(entry.fileId);
    if(entry.status==="ACTIVE"){
      personal.delete(principal.memberId);
      const count=(counts.get(agent.memberId)||0)+1;
      if(count>bundle.proxyPolicy.limit)repFail_("REP_PROXY_LIMIT");
      counts.set(agent.memberId,count);
    }
    return {principalId:principal.memberId,principalName:principal.name,agentId:agent.memberId,agentName:agent.name,status:entry.status,fileId:entry.fileId};
  });
  if(records.some(record=>!personal.has(record.agentId)))repFail_("REP_PROXY_INVALID");
  return records;
}
function repDeliveryAck_(result,g,a,p){
  const id='PV-'+g.sessionId;
  const stored=firebaseMailRecord_('associatech_dz_field_reports/'+id);
  const expected=p.report.documentKind==='NO_QUORUM'?'POSTPONED':'HELD';
  if(!result.ok||result.reportId!==id||result.reportStatus!=='RECEIVED'||!stored||stored.deleted||stored.id!==id||
     stored.sessionId!==g.sessionId||stored.wilaya!==g.wilaya||stored.assocId!==g.assocId||stored.dossierId!==g.dossierId||
     stored.repId!==g.repId||stored.source!=='APP'||stored.documentKind!==p.report.documentKind||stored.dossierStatus!==expected||
     Number(stored.convocationRound)!==Number(a.bundle.convocationRound)||stored.contentDigest!==bridgeDigest_(JSON.stringify(p.report))||
     !['APPROVED',expected].includes(a.d.status))repFail_('REP_DELIVERY_PENDING');
  result.inspectionReceived=true;
  result.sessionId=g.sessionId;
  return result;
}
function repReport_(p,g,a) {
  const b=a.bundle,r=p.report||{}, reportId="PV-"+g.sessionId;
  if(r.rulesVersion!==REP_RULES_VERSION || r.sessionId!==g.sessionId || Number(r.convocationRound)!==b.convocationRound ||
      !["PV","NO_QUORUM"].includes(r.documentKind) || typeof (r.summary??"")!=="string" || (r.summary||"").length>12000) repFail_("REP_REPORT_INVALID");
  // Never store a biometric payload or an arbitrary attendance attachment in the report.
  if(/"(?:identityMatch|identityBox|identityDigest|expiryDate|ninTag|labelBox|nin|cardNumber|birthDate|dateOfBirth|documentNumber|photo|portrait|cardImage|faceImage|facePhoto|faceTemplate|faceEmbedding|biometrics?|dataBase64|imageBase64)"\s*:/i.test(JSON.stringify(r)))repFail_("REP_REPORT_INVALID");
  const submitted=repList_(r.attendanceSheet), wanted=new Set(submitted.filter(x=>x.signed===true).map(x=>x.memberId));
  if(submitted.some(x=>!b.members.some(m=>m.id===x.memberId)) || new Set(submitted.map(x=>x.memberId)).size!==submitted.length) repFail_("REP_ATTENDANCE_INVALID");
  const memberSources=repList_(a.d.members);
  const attendance=b.members.map((m,i)=>{
    const row=submitted.find(x=>x.memberId===m.id)||{};
    const source=memberSources[i];
    const label=source?.labelBox;
    const protectedName=label&&typeof label.iv==="string"&&typeof label.data==="string"&&label.data.length<=2048&&/^[a-f0-9]{64}$/.test(source.ninTag||"")?
      {labelBox:{iv:label.iv,data:label.data},ninTag:source.ninTag}:{};
    return {num:String(i+1),memberId:m.id,name:m.name,...protectedName,position:m.position,category:m.category,paid:m.paid,signed:wanted.has(m.id),
      arrivedAt:row.signed===true&&Number.isFinite(Date.parse(row.arrivedAt))?new Date(row.arrivedAt).toISOString():"",lateArrival:row.signed===true&&row.lateArrival===true};
  });
  if (attendance.some((row,i)=>row.signed && b.members[i].attendanceAllowed===false)) repFail_("REP_ATTENDANCE_FORBIDDEN");
  if (r.reportCode && r.reportCode!==b.reportCode)repFail_("REP_REPORT_INVALID");
  const present=attendance.filter(m=>m.signed&&m.paid&&m.category!=="NON_VOTING").length;
  const eligible=b.members.filter(m=>m.paid&&m.category!=="NON_VOTING").length;
  const q=b.convocationRound>=2?1:Math.max(1,Math.ceil(eligible*b.rules.quorumNumerator/b.rules.quorumDenominator));
  const openingPresent=attendance.filter(m=>m.signed&&m.paid&&m.category!=="NON_VOTING"&&!m.lateArrival).length;
  const met=present>=q;
  if((r.documentKind==="PV")!==met || (!met && !String(r.reason||"").trim())) repFail_("REP_QUORUM_INVALID");
  // submitFieldReport is the final confirmation, never a live progress update.
  if (r.sessionConfirmed===false || (met && r.votingClosed===false)) repFail_("REP_REPORT_NOT_FINAL");
  if (r.votingClosedAt!=null && (!met || typeof r.votingClosedAt!=="string" || !Number.isFinite(Date.parse(r.votingClosedAt)) ||
      attendance.some(m=>m.signed && m.arrivedAt && Date.parse(m.arrivedAt)>Date.parse(r.votingClosedAt)))) repFail_("REP_ATTENDANCE_INVALID");
  const refs=Object.values(r.attachmentRefs||{});
  if(refs.length>12 || refs.some(x=>!repIdOk_(x.fileId)||!x.fileId.startsWith(g.sessionId+"-"))) repFail_("REP_ATTACHMENT_INVALID");
  for(const x of refs){const f=firebaseMailRecord_("associatech_dz_files/"+x.fileId);if(!f||f.deleted||f.file?.sessionId!==g.sessionId||f.file?.driveId!==x.driveId)repFail_("REP_ATTACHMENT_INVALID");}
  const proxies=repProxies_(r,b,attendance,refs);
  const representedCount=proxies.filter(x=>x.status==="ACTIVE").length;
  for(const proxy of proxies){
    const row=attendance.find(x=>x.memberId===proxy.principalId);
    const agent=attendance.find(x=>x.memberId===proxy.agentId);
    if(proxy.status==="ACTIVE"){
      row.byProxy=true;
      row.proxyAgentId=agent.memberId;
      row.proxyAgentName=agent.name;
      row.proxyVoteAllowed=b.proxyPolicy.canVote;
      row.proxyAgentCategory=agent.category;
      row.proxyExecAllowed=b.proxyPolicy.allowExecutiveAgentVote===true;
    }else if(proxy.status==="CANCELLED_PERSONAL"){
      row.proxyCancelledPersonal=true;
    }
  }
  const normal=b.agenda.filter(x=>x.kind==="YES_NO_ABSTAIN");
  const ballots=b.agenda.filter(x=>x.kind!=="YES_NO_ABSTAIN");
  const votes=repList_(r.voteItems), elections=repList_(r.electionResults);
  if((!met&&(votes.length||elections.length)) || (met&&(votes.length!==normal.length||elections.length!==ballots.length)) ||
      votes.some((v,i)=>![v.yes,v.no,v.abstain].every(x=>Number.isInteger(x)&&x>=0)||v.yes+v.no+v.abstain<1||v.yes+v.no+v.abstain!==repAgendaEligible_(attendance,normal[i]))) repFail_("REP_VOTES_INVALID");
  const fees=votes.map((v,i)=>feeItem(normal[i].title)?feeValue(v.proposedFee ?? r.subscriptionFee):"");
  if (votes.some((v,i)=>feeItem(normal[i].title) && !fees[i] && (v.proposedFee!=null || r.reportCode))) repFail_("REP_FEE_INVALID");
  const electionResults=met?ballots.map(item=>{
    const matching=elections.filter(x=>x.ballotId===item.id);
    if(matching.length!==1)repFail_("REP_BALLOT_INVALID");
    const cap=repAgendaEligible_(attendance,item);
    const result=evaluateBallot(item,matching[0].rounds,cap);
    if(!cap || result.rounds.some(round=>round.ballotsCast!==cap))repFail_("REP_BALLOT_INVALID");
    if(!result.resolved)repFail_("REP_BALLOT_RUNOFF_REQUIRED");
    return result;
  }):[];
  const outcome=!met?"NO_QUORUM":votes.some(v=>v.no>v.yes)?"NO_CONFIDENCE":votes.some(v=>v.yes<=v.no)?"NO_MAJORITY":"APPROVED_BY_MAJORITY";
  const voteCodesSheet=repVoteSheet_(r,b,attendance,votes,electionResults);
  if(met){
    const prefix="REP_RECEIPT_"+bridgeDigest_(g.sessionId).slice(0,24)+"_C";
    const sent=Object.keys(PropertiesService.getScriptProperties().getProperties()).filter(k=>k.startsWith(prefix));
    const included=new Set((voteCodesSheet||[]).map(row=>prefix+bridgeDigest_(row.voteCode)));
    if(sent.some(k=>!included.has(k)))repFail_("REP_VOTE_SHEET_REQUIRED");
  }
  const digest=bridgeDigest_(JSON.stringify(r)), path="associatech_dz_field_reports/"+reportId;
  const old=firebaseMailRecord_(path);
  if(old){if(old.contentDigest!==digest)repFail_("REP_REPORT_CONFLICT");return {ok:true,reportId,reportCode:old.reportCode||reportId,reportStatus:"RECEIVED",duplicate:true};}
  if(a.d.status!=="APPROVED")repFail_("REP_SESSION_CLOSED");
  const now=new Date().toISOString();
  const secondDate=new Date(b.heldAt+"T12:00:00Z");secondDate.setUTCDate(secondDate.getUTCDate()+8);
  const report={id:reportId,sessionId:g.sessionId,dossierId:g.dossierId,assocId:g.assocId,wilaya:g.wilaya,assocName:b.assocName,repId:g.repId,repName:b.repName,type:b.type,
    ...(g.adminUser?{attendanceMode:"ADMIN_MANUAL",adminOperator:g.adminUser}:{}),
    ...(r.assistedEntry===true?{attendanceMode:'ASSISTED',confirmedByRep:true}:{}),
    documentKind:r.documentKind,convocationRound:b.convocationRound,rulesVersion:REP_RULES_VERSION,source:"APP",accredited:false,approvalStatus:"PENDING",dossierStatus:met?"HELD":"POSTPONED",
    heldAt:b.heldAt,place:b.place,startTime:String(r.startTime||b.time||"").slice(0,5),endTime:String(r.endTime||"").slice(0,5),fiscalYear:b.fiscalYear,
    fiscalPeriod:b.fiscalPeriod,assemblyNumber:b.assemblyNumber,reportCode:b.reportCode,
    carriedDocs:Object.values(r.carriedDocs||{}).filter(x=>typeof x==="string").map(x=>x.trim().slice(0,200)).filter(Boolean).slice(0,100),
    proxies,representedCount,personalPresentCount:Math.max(0,present-representedCount),cancelledProxyCount:proxies.filter(x=>x.status==="CANCELLED_PERSONAL").length,
    presentCount:present,openingPresentCount:openingPresent,totalVotingCount:eligible,quorumRequired:q,quorumMet:met,presentUnpaidCount:attendance.filter(m=>m.signed&&!m.paid&&m.category!=="NON_VOTING").length,
    presentNonVotingCount:attendance.filter(m=>m.signed&&m.category==="NON_VOTING").length,attendanceSheet:attendance,agenda:met?b.agenda.map(x=>x.title):[],voteItems:votes.map((v,i)=>({title:normal[i].title,yes:v.yes,no:v.no,abstain:v.abstain,
      ...(fees[i]?{proposedFee:fees[i]}:{}),
      executiveAllowed:normal[i].executiveAllowed,eligibleVoterCount:repAgendaEligible_(attendance,normal[i]),
      excludeExecNote:normal[i].executiveAllowed?"":"أعضاء المكتب التنفيذي مستثنون من التصويت وفق القاعدة المعتمدة لهذا البند."})),
    electionResults,
    execPresentCount:attendance.filter(m=>m.signed&&m.paid&&m.category==="EXECUTIVE").length,
    generalPresentCount:attendance.filter(m=>m.signed&&m.paid&&m.category==="GENERAL").length,
    totalMemberCount:b.members.filter(m=>m.category!=="NON_VOTING").length,
    openedBy:met?String(r.openedBy||"").trim().slice(0,180):"",
    discussedItems:repList_(r.discussedItems).filter(id=>b.agenda.some(item=>item.id===id)),auditorMode:["اختيار","تجديد الثقة"].includes(r.auditorMode)?r.auditorMode:"",auditorName:String(r.auditorName||"").slice(0,180),
    officialAttendees:repList_(r.officialAttendees).slice(0,100).map(x=>({name:String(x.name||"").slice(0,180),role:String(x.role||"").slice(0,180)})),directorRemarks:String(r.directorRemarks||"").slice(0,2000),
    outcome,summary:(r.summary||"").trim(),openingNote:String(r.openingNote||"").slice(0,2000),votingMethod:String(r.votingMethod||"").slice(0,100),subscriptionFee:fees.find((amount,i)=>amount&&votes[i].yes>votes[i].no)||"",presidentName:electionResults.find(x=>x.kind==="PRESIDENT")?.elected[0]?.name||String(r.presidentName||"").slice(0,200),reason:String(r.reason||"").slice(0,2000),attachmentRefs:refs,checkedDocs:[],updatedAt:now,submittedAt:now,rev:1,originDevice:g.deviceId,opId:reportId,contentDigest:digest};
  report.sessionConfirmed=true;
  if(met)report.votingClosed=true;
  if(r.votingClosedAt)report.votingClosedAt=new Date(r.votingClosedAt).toISOString();
  if(voteCodesSheet!==undefined)report.voteCodesSheet=voteCodesSheet;
  if(!met&&b.convocationRound===1) report.secondConvocationDate=secondDate.toISOString().slice(0,10);
  if(!repCreate_(path,report))repFail_("REP_REPORT_CONFLICT");
  return {ok:true,reportId,reportCode:report.reportCode,reportStatus:"RECEIVED",mailSent:false};
}
// Keep DEMO-1..6 identifiers stable for earlier Android builds. The selection is
// read-only and does not persist votes or bypass the assigned device or wilaya.
function repScenarios_() {
  const list=[
    ["AGO",1,false,"عادية","AGO","صوّت على التقريرين والاشتراكات والانخراطات"],
    ["AGEx",1,false,"استثنائية","AGEX","صوّت على الاستقالة وسحب الثقة"],
    ["AGE",1,false,"انتخابية","AGE","انتخب الرئيس والمكتب بشكل مستقل"],
    ["AGO",2,false,"الدعوة الثانية","SECOND","سجّل المصوت المسدد الوحيد"],
    ["AGE",1,true,"انتخابية مع طعن","APPEAL","يجب منع التصويت طالما الطعن معلق"],
    ["AGO",1,false,"نصاب غير مكتمل","NO_QUORUM","سجّل مصوتاً واحداً ثم أصدر محضر نقص النصاب"],
    ["AGE",1,false,"تعادل على الرئاسة","PRESIDENT_TIE","صوّت بالتساوي ثم أعد الاقتراع بين المتعادلين"],
    ["AGE",1,false,"تعادل عند آخر مقعد","EXECUTIVE_TIE","ثبّت الفائزين ثم أعد اقتراع المقاعد المتبقية"],
    ["AGO",1,false,"انتخاب محافظ الحسابات","AUDITOR","اختر واحداً من أربعة أسماء واختبر التعادل"],
    ["AGO",1,false,"انعدام الأعضاء المسددين","ZERO","يُمنع افتتاح التصويت"],
    ["AGO",1,false,"استثناء أعضاء المكتب","ELIGIBLE","تحقق من الأهلية حسب البند دون تغيير النصاب"],
    ["AGEx",1,false,"حضور متأخر أثناء التصويت","LATE","سجّل المتأخر قبل آخر صوت، ثم تحقق من الإغلاق التلقائي ومنع التصويت بعده"],
    ["AGO",1,false,"محضر ميداني وتمرير للمفتشية","REVIEW","راجع المحضر والمرفق؛ اختبار دائم منفصل"],
    ["AGO",1,false,"انقطاع الشبكة وإعادة المحاولة","OFFLINE","افصل الشبكة ثم اختبر الطابور والاسترجاع"],
    ["AGE",1,false,"تقييد الجهاز والهوية","DEVICE","تحقق فعلياً من البطاقة والوجه ورفض جهاز آخر"],
    ["AGEx",2,false,"الدورة الكاملة","LIFECYCLE","حضور وتصويت وإغلاق صريح وملف مؤقت"],
    ["AGO",1,false,"الدعوة الأولى: النصاب المكتمل","FIRST","سجّل حضوراً كافياً وقارن النصاب المحسوب"],
    ["AGEx",1,false,"أعضاء دون حق التصويت","NON_VOTING","اسمح بالحضور ولا تحسب غير المؤهلين في الاقتراع"]
  ];
  return list.map((x,i)=>({scenarioId:"DEMO-"+(i+1),type:x[0],convocationRound:x[1],ageAppealLocked:x[2],title:x[3],testCase:x[4],testInstruction:x[5]}));
}
function repDemoBundle_(p,g,a) {
  const sc=repScenarios_().find(x=>x.scenarioId===p.scenarioId);if(!sc)repFail_("REP_SCENARIO_UNKNOWN");
  const caseId=sc.testCase,seats=caseId==="EXECUTIVE_TIE"?2:3;
  const candidates=sc.type==="AGE"?[{id:"C-P1",name:"مترشح افتراضي 1",candidateGroup:"PRESIDENT"},{id:"C-P2",name:"مترشح افتراضي 2",candidateGroup:"PRESIDENT"},...Array.from({length:seats+2},(_,i)=>({id:"C-E"+i,name:"عضو مترشح "+(i+1),candidateGroup:"EXECUTIVE"}))].map(c=>({...c,status:"APPROVED",dossierId:"TEST-"+sc.scenarioId})):[];
  const agenda=sc.type==="AGE"?["انتخاب رئيس الجمعية","انتخاب أعضاء المكتب التنفيذي"]:sc.type==="AGEx"?["استقالة أعضاء المكتب التنفيذي","سحب الثقة من الرئيس"]:["التقرير الأدبي","التقرير المالي","مبلغ الاشتراك السنوي","قبول الانخراطات","قبول الاستقالات"];
  const d={id:"TEST-"+sc.scenarioId,type:sc.type,agenda,executiveSeats:seats,auditorCandidates:["AGO","AUDITOR"].includes(caseId)?Array.from({length:4},(_,i)=>"محافظ افتراضي "+(i+1)):[]};
  const members=Array.from({length:10},(_,i)=>({id:"M-"+(i+1),name:"عضو افتراضي "+(i+1),category:i===9?"NON_VOTING":i<2?"EXECUTIVE":"GENERAL",paid:caseId==="ZERO"?false:caseId==="SECOND"?i===2:i<8}));
  return Object.assign({},sc,{contractVersion:2,rulesVersion:REP_RULES_VERSION,sessionId:"TEST-"+g.sessionId+"-"+sc.scenarioId,assocId:"TEST-ASSOC",dossierId:d.id,wilaya:g.wilaya,repId:g.repId,
    assocName:"جمعية اصطناعية",heldAt:a.bundle.heldAt,place:"قاعة اختبار",status:"APPROVED",isDemo:true,rules:a.bundle.rules,sessionFlow:a.bundle.sessionFlow,members,
    agenda:ballotPlan(d,candidates,(type,title)=>repExecutiveVoteAllowed_(type,title,a.settings)),approvedCandidates:candidates.map(c=>({id:c.id,name:c.name,candidateGroup:c.candidateGroup}))});
}
// One bounded round-trip: temporary node and separate Drive folder, always cleanup in finally.
function repDemoRoundTrip_(p,g) {
  const bytes=repBytes_(p);
  if(!repIdOk_(p.runId)||!p.runId.startsWith("TEST-")||typeof p.report!=="object"||JSON.stringify(p.report).length>24000)repFail_("REP_TEST_INVALID");
  const id=g.sessionId+"-"+p.runId;if(!repIdOk_(id))repFail_("REP_TEST_INVALID");
  const path="associatech_dz/rep_test_runs/"+id;
  const record={reportJson:JSON.stringify(p.report),expiresAt:Date.now()+3600000};
  const props=PropertiesService.getScriptProperties();
  // Require owner-installed cleanup to cover interruption between create and finally.
  if(props.getProperty("REP_TEST_CLEANUP_ENABLED")!=="1")repFail_("REP_TEST_CLEANUP_REQUIRED");
  if(!repCreate_(path,record))repFail_("REP_TEST_CONFLICT");
  let f;
  try{
    const folders=DriveApp.getFoldersByName("AssociaTech-DZ-Rep-Tests");
    const folder=folders.hasNext()?folders.next():DriveApp.createFolder("AssociaTech-DZ-Rep-Tests");
    f=folder.createFile(Utilities.newBlob(bytes,p.mimeType,"ATDZ-TEST-"+id+"-"+p.fileName));
    f.setDescription(JSON.stringify({repTest:true,expiresAt:record.expiresAt}));
    const read=firebaseMailRecord_(path);
    const same=Utilities.base64Encode(f.getBlob().getBytes())===p.dataBase64 && read?.reportJson===record.reportJson;
    if(!same)repFail_("REP_TEST_MISMATCH");
    return {ok:true,runId:p.runId,reportReceived:true,fileVerified:true,temporary:true};
  }finally{
    try{if(f)f.setTrashed(true);}finally{repFetch_(path,{method:"delete"});}
  }
}
// Owner runs once in Apps Script editor, never exposed through doPost.
function installRepTestCleanup() {
  if(!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()==="cleanupRepTests")) ScriptApp.newTrigger("cleanupRepTests").timeBased().everyHours(1).create();
  PropertiesService.getScriptProperties().setProperty("REP_TEST_CLEANUP_ENABLED","1");
}
function cleanupRepTests(){
  const now=Date.now(), runs=firebaseMailRecord_("associatech_dz/rep_test_runs")||{};
  Object.keys(runs).forEach(k=>{if(repIdOk_(k)&&Number(runs[k]?.expiresAt)<now)repFetch_("associatech_dz/rep_test_runs/"+k,{method:"delete"});});
  const folders=DriveApp.getFoldersByName("AssociaTech-DZ-Rep-Tests");
  while(folders.hasNext()){const fs=folders.next().getFiles();while(fs.hasNext()){const f=fs.next();try{const d=JSON.parse(f.getDescription()||"{}");if(f.getName().startsWith("ATDZ-TEST-")&&(d.repTest&&d.expiresAt<now||f.getDateCreated().getTime()<now-7200000))f.setTrashed(true);}catch(e){}}}
  const props=PropertiesService.getScriptProperties(), all=props.getProperties();
  Object.keys(all).filter(k=>k.startsWith("REP_RECEIPT_")&&Date.parse(all[k])<=now).forEach(k=>props.deleteProperty(k));
  Object.keys(all).filter(k=>k.startsWith("REP_GRANT_")||k.startsWith("REP_DEVICE_")).forEach(k=>{try{if(Date.parse(JSON.parse(all[k]).expiresAt)<=now)props.deleteProperty(k);}catch(e){}});
}
function consumeRepBudget_(action) {
  const lock=LockService.getScriptLock();if(!lock.tryLock(5000))return false;
  try{
    const props=PropertiesService.getScriptProperties(), key="REP_MOBILE_BUDGET";
    const day=new Date().toISOString().slice(0,10), limits={upload:20,file:60,other:100,receipt:300};
    let counters=JSON.parse(props.getProperty(key)||"{}");
    if(counters.day!==day)counters={day};
    const kind=action==="sendVoteReceipt"?"receipt":action==="uploadRepAttachment"||action==="validateDemoDelivery"?"upload":action==="retrieveRepAttachment"?"file":"other";
    if(Number(counters[kind]||0)>=limits[kind])return false;
    counters[kind]=Number(counters[kind]||0)+1;props.setProperty(key,JSON.stringify(counters));return true;
  }finally{lock.releaseLock();}
}
function repCodeAccount_(p) {
  const code=typeof p.repCode==="string"?p.repCode.trim():"";
  const match=/^REP-(\d{2})-/i.exec(code);
  const wilaya=match?match[1]:p.wilaya;
  if(!code || !/^\d{2}$/.test(wilaya) || (p.wilaya && p.wilaya!==wilaya))repFail_("REP_ACCOUNT_INVALID");
  p=Object.assign({},p,{wilaya});
  const local = firebaseMailRecord_("associatech_dz_governance/wilaya_" + p.wilaya);
  const national = firebaseMailRecord_("associatech_dz_governance/national_summary");
  const accounts = new Map();
  for (const r of repList_(local?.representatives).concat(repList_(national?.representatives))) {
    if (r.wilaya === p.wilaya && !accounts.has(r.id)) accounts.set(r.id,r);
  }
  const matches = Array.from(accounts.values()).filter(r =>
    r.status === "APPROVED" && !r.deleted && r.active!==false && r.accessCode === code);
  if (matches.length !== 1) repFail_("REP_ACCOUNT_INVALID");
  return matches[0];
}

function repAccountForAssignments_(p) {
  const r=repCodeAccount_(p), nin=idNin_(p.nin);
  if(!nin || nin!==idNin_(r.nin))repFail_("REP_ACCOUNT_INVALID");
  return r;
}

function repMyAssignments_(p, rep) {
  const archive=Object.values(firebaseMailRecord_("associatech_dz_field_reports")||{}).filter(r=>
    r.repId===rep.id && r.wilaya===rep.wilaya && !r.deleted && !r.adminOperator);
  const assignments = [];
  for (const [assocId,doc] of Object.entries(firebaseMailRecord_("associatech_dz_clubs") || {})) {
    if (!doc || doc.deleted || doc.wilaya !== rep.wilaya) continue;
    for (const d of repList_(doc.dossiers)) {
      const session = d.repSession;
      if (d.deleted || d.status !== "APPROVED" || d.assocId !== assocId || d.wilaya !== rep.wilaya ||
          d.repId !== rep.id || session?.repId !== rep.id ||
          Number(session.round) !== Number(d.convocationRound || 1) || !(Date.parse(session.expiresAt) > Date.now())) continue;
      if(archive.some(r=>r.sessionId==="RS-"+String(session.codeHash).slice(0,32)))continue;
      assignments.push({assocId,dossierId:d.id,assocName:d.assocName,type:d.type,date:d.submittedAt,time:d.time,
        issuedAt:session.issuedAt || "",round:session.round});
    }
  }
  return jsonOut_({ok:true,assignments,archive:archive.map(r=>({assocName:r.assocName,type:r.type,date:r.heldAt,kind:r.documentKind}))});
}

function repControlKey_(r) {
  return "REP_SESSION_CONTROL_"+bridgeDigest_(JSON.stringify([r.assocId,r.dossierId,Number(r.round)]));
}
function repControl_(r) {
  return JSON.parse(PropertiesService.getScriptProperties().getProperty(repControlKey_(r)) || "{}");
}
// Called inside the script lock for starts, management changes and grant checks.
function repClaimDevice_(g,round) {
  const ref={assocId:g.assocId,dossierId:g.dossierId,round};
  const state=repControl_(ref), props=PropertiesService.getScriptProperties();
  if(state.closedSession===g.sessionId)repFail_("REP_SESSION_CLOSED");
  if(state.paused)repFail_("REP_SESSION_PAUSED");
  if(!state.deviceId){
    const prior=props.getProperty("REP_DEVICE_"+g.sessionId);
    if(prior)state.deviceId=JSON.parse(prior).deviceId;
    else {
      // Earlier releases could issue multiple grants. Keep the first recorded owner
      // when unambiguous, and stop instead of choosing between conflicting drafts.
      const owners=new Set();
      for(const [k,v] of Object.entries(props.getProperties())){
        if(!k.startsWith("REP_GRANT_"))continue;
        const x=JSON.parse(v);
        if(x.sessionId===g.sessionId && x.assocId===g.assocId && x.dossierId===g.dossierId && Date.parse(x.expiresAt)>Date.now())owners.add(x.deviceId);
      }
      if(owners.size>1)repFail_("REP_DEVICE_CONFLICT");
      state.deviceId=Array.from(owners)[0] || g.deviceId;
    }
    props.setProperty(repControlKey_(ref),JSON.stringify(state));
  }
  if(state.deviceId!==g.deviceId)repFail_("REP_DEVICE_BOUND");
}
function requireSessionAdmin_(p) {
  const auth=p.portalAuth;
  if(auth?.role!=="ADMIN-ALL" || staticBridgeRequest_({action:"authorize",portalAuth:auth}).action!=="authorize")repFail_("REP_ADMIN_REQUIRED");
  return auth.username;
}
function repAdminSessions_(p) {
  requireSessionAdmin_(p);
  const rows=[];
  for(const [assocId,doc] of Object.entries(firebaseMailRecord_("associatech_dz_clubs") || {})){
    if(!doc || doc.deleted)continue;
    for(const d of repList_(doc.dossiers)){
      if(d.deleted || !d.repSession || d.status!=="APPROVED")continue;
      const row={assocId,dossierId:d.id,wilaya:d.wilaya,repId:d.repId,issuedAt:d.repSession.issuedAt||"",round:Number(d.convocationRound||1),name:d.assocName,date:d.submittedAt,time:d.time,place:d.place,rep:d.repName};
      const state=repControl_(row);
      if(p.operation==="setSessionPaused" && assocId===p.assocId && d.id===p.dossierId && row.round===p.round){
        if(typeof p.paused!=="boolean")repFail_("REP_PAYLOAD_REJECTED");
        state.paused=p.paused;
        PropertiesService.getScriptProperties().setProperty(repControlKey_(row),JSON.stringify(state));
        return jsonOut_({ok:true});
      }
      rows.push(Object.assign(row,{paused:!!state.paused,started:!!state.deviceId}));
    }
  }
  if(p.operation==="setSessionPaused")repFail_("REP_ASSIGNMENT_UNAVAILABLE");
  return jsonOut_({ok:true,sessions:rows});
}
function repMobile_(p) {
  try{
    const routing=noticeRouting_(), action=p.operation;
    if(!["reportNotHeld","confirmSessionEnd","openAdminSession","adminSessions","setSessionPaused","checkRepCode","listMyAssignments","startMyAssignment","sendVoteReceipt","uploadRepAttachment","retrieveRepAttachment","submitFieldReport"].includes(action))repFail_("REP_OPERATION_FORBIDDEN");
    if(!consumeRepBudget_(action))repFail_("DEMO_DAILY_LIMIT");
    return withScriptLock_(function(){
      try{
        if(routing.mode!==noticeRouting_().mode)repFail_("REP_RECEIPT_SCOPE");
        if(["adminSessions","setSessionPaused"].includes(action))return repAdminSessions_(p);
        if(action==="reportNotHeld"){
          const rep=repAccountForAssignments_(p);
          const a=repAssignment_(Object.assign({},p,{repId:rep.id}),false);
          const when=Date.parse(a.bundle.heldAt+"T"+a.bundle.time.slice(0,5)+":00+01:00");
          if(!Number.isFinite(when)||Date.now()<when+7200000||!p.reason?.trim())repFail_("REP_NOT_HELD_INVALID");
          const state=repControl_({assocId:p.assocId,dossierId:p.dossierId,round:a.bundle.convocationRound});
          if(state.deviceId)repFail_("REP_SESSION_ALREADY_STARTED");
          const id="NH-"+a.bundle.sessionId;
          const path="associatech_dz_field_reports/"+id;
          if(!firebaseMailRecord_(path))repCreate_(path,{id,sessionId:a.bundle.sessionId,repId:rep.id,repName:a.bundle.repName,
            assocId:p.assocId,dossierId:p.dossierId,wilaya:rep.wilaya,assocName:a.bundle.assocName,type:a.bundle.type,
            heldAt:a.bundle.heldAt,reason:p.reason.trim().slice(0,2000),documentKind:"NOT_HELD",approvalStatus:"PENDING",source:"APP",updatedAt:new Date().toISOString()});
          return jsonOut_({ok:true});
        }
        if(action==="checkRepCode"){
          const r=repCodeAccount_(p);
          return jsonOut_({ok:true,wilaya:r.wilaya,id:r.id});
        }
        const accountStart = action === "startMyAssignment";
        if (action === "listMyAssignments" || accountStart) {
          const account = repAccountForAssignments_(p);
          if (!accountStart) return repMyAssignments_(p,account);
          if(!repIdOk_(p.deviceId))repFail_("REP_BAD_SCOPE");
          p = Object.assign({},p,{repId:account.id,wilaya:account.wilaya,repCode:account.accessCode});
        }
        const adminStart = action === "openAdminSession";
        let adminUser;
        if(adminStart){
          adminUser=requireSessionAdmin_(p);
          if(!repIdOk_(p.deviceId))repFail_("REP_BAD_SCOPE");
        }
        if(accountStart || adminStart){
          const a=repAssignment_(p,false);
          if(a.d.deleted || (a.d.repSession.issuedAt || "")!==p.issuedAt || (adminStart ? a.bundle.convocationRound!==p.round : a.rep.accessCode!==p.repCode))repFail_("REP_SESSION_CHANGED");
          const props=PropertiesService.getScriptProperties();
          const key=(adminStart ? "REP_DEVICE_ADMIN_"+adminUser+"_" : "REP_DEVICE_ACCOUNT_")+bridgeDigest_(JSON.stringify([p.deviceId,p.assocId,p.dossierId,a.bundle.sessionId,p.repId]));
          if(firebaseMailRecord_("associatech_dz_field_reports/NH-"+a.bundle.sessionId) || firebaseMailRecord_("associatech_dz_field_reports/PV-"+a.bundle.sessionId))repFail_("REP_SESSION_CLOSED");
          const previous=JSON.parse(props.getProperty(key)||"null");
          const scheduled=Date.parse(a.bundle.heldAt+"T"+a.bundle.time.slice(0,5)+":00+01:00");
          if(!previous && (!Number.isFinite(scheduled)||Date.now()<scheduled-3600000))repFail_("REP_SESSION_TOO_EARLY");
          const token=previous?.token || bridgeDigest_(Utilities.getUuid()+Utilities.getUuid());
          const g={mode:routing.mode,receiptRoute:repRouteDigest_(routing,a),assocId:p.assocId,dossierId:p.dossierId,repId:p.repId,wilaya:p.wilaya,deviceId:p.deviceId,sessionId:a.bundle.sessionId,fingerprint:a.fingerprint,expiresAt:a.bundle.expiresAt};
          if(adminStart){
            g.adminUser=adminUser;
            a.bundle.adminOperator=adminUser;
          }
          repClaimDevice_(g,a.bundle.convocationRound);
          props.setProperty(key,JSON.stringify({token,expiresAt:g.expiresAt}));
          const rows=repIdentityRows_(repList_(a.d.members));
          g.identitySnapshot=repIdentitySnapshot_(a.d);
          a.bundle.identityMatchVersion=2;
          a.bundle.members.forEach((m,i)=>{ m.identityMatch=repIdentityRef_(rows[i],g.sessionId,token); });
          props.setProperty("REP_GRANT_"+bridgeDigest_(token),JSON.stringify(g));
          return jsonOut_({ok:true,grant:token,expiresAt:g.expiresAt,bundle:a.bundle,receiptMode:routing.mode,receiptVersion:1});
        }
        const {g,a}=repGrant_(p,["submitFieldReport","retrieveRepAttachment","sendVoteReceipt"].includes(action));
        if((g.mode||"demo")!==routing.mode)repFail_("REP_RECEIPT_SCOPE");
        const control={assocId:g.assocId,dossierId:g.dossierId,round:a.bundle.convocationRound};
        if(repControl_(control).closedSession===g.sessionId){
          if(action==="uploadRepAttachment")repFail_("REP_SESSION_CLOSED");
        }else repClaimDevice_(g,a.bundle.convocationRound);
        if(action==="confirmSessionEnd"){
          if(g.adminUser || !p.repCode || p.repCode!==a.rep.accessCode)repFail_("REP_ACCOUNT_INVALID");
          if(a.rep.deleted || a.rep.active===false)repFail_('REP_ACCOUNT_INVALID');
          g.closureConfirmed=true;
          PropertiesService.getScriptProperties().setProperty("REP_GRANT_"+bridgeDigest_(p.grant),JSON.stringify(g));
          return jsonOut_({ok:true});
        }
        if(action==="sendVoteReceipt")return jsonOut_(repReceipt_(p,g,a,routing));
        if(action==="uploadRepAttachment")return jsonOut_(repUpload_(p,g,a));
        if(action==="submitFieldReport"){
          if(g.closureConfirmed!==true)repFail_('REP_CLOSURE_REQUIRED');
          const result=repDeliveryAck_(repReport_(p,g,a),g,a,p);
          if(result.ok){
            const state=repControl_(control);
            if(!state.deviceId || state.deviceId===g.deviceId){
              delete state.deviceId;
              state.closedSession=g.sessionId;
              PropertiesService.getScriptProperties().setProperty(repControlKey_(control),JSON.stringify(state));
            }
          }
          return jsonOut_(result);
        }
        if(action==="retrieveRepAttachment"){
          if(!repIdOk_(p.fileId)||!p.fileId.startsWith(g.sessionId+"-"))repFail_("REP_FILE_FORBIDDEN");
          const rec=firebaseMailRecord_("associatech_dz_files/"+p.fileId);
          if(!rec||rec.deleted||rec.file?.sessionId!==g.sessionId)repFail_("REP_FILE_FORBIDDEN");
          return handleRead_({action:"file",id:rec.file.driveId,scope:{wilaya:g.wilaya,assocId:g.assocId},publicDemo:false});
        }
        repFail_("REP_OPERATION_FORBIDDEN");
      }catch(e){return jsonOut_({ok:false,error:/^REP_[A-Z0-9_]+$/.test(e.message)?e.message:"REP_OPERATION_FAILED"});}
    });
  }catch(e){return jsonOut_({ok:false,error:/^(REP_[A-Z0-9_]+|INVALID_DEMO_KEY|DEMO_DAILY_LIMIT)$/.test(e.message)?e.message:"REP_OPERATION_FAILED"});}
}
