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
  return jsonOut_({ ok: false, error: "USE_GATEWAY" });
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

function staticBridgeRequest_(request) {
  const auth = request.portalAuth;
  if (!auth || typeof auth.credential !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(auth.credential)) {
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

  const digest = bridgeDigest_(auth.credential);
  const grant = grants.find(function(entry) {
    return entry && entry.tokenHash === digest && entry.username === auth.username && entry.role === auth.role &&
      (!entry.expiresAt || Date.parse(entry.expiresAt) > Date.now());
  });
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
  if (action === "authorize") return { action: action, driveOnly: driveOnly };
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
  if (!raw) return { mode: "demo", addresses: DEMO_NOTICE_ROUTES };
  const saved = JSON.parse(raw);
  if (!saved || ["demo", "registered"].indexOf(saved.mode) < 0 || !saved.addresses) throw new Error("Invalid notice settings");
  const addresses = Object.assign({}, DEMO_NOTICE_ROUTES);
  Object.keys(addresses).forEach(function(kind) {
    if (Object.prototype.hasOwnProperty.call(saved.addresses, kind)) {
      const address = normalizedBridgeAddresses_([saved.addresses[kind]])[0];
      if (!address) throw new Error("Invalid notice address");
      addresses[kind] = address;
    }
  });
  return { mode: saved.mode, addresses: addresses };
}

function updateNoticeRouting_(data) {
  if (!data.settings) return jsonOut_({ ok: true, routing: noticeRouting_() });
  const settings = data.settings;
  if (["demo", "registered"].indexOf(settings.mode) < 0 || !settings.addresses) {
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

function sendNoticeMessage_(data, recipient, attachment) {
  if (!recipient || typeof data.noticeId !== "string" || !/^MAIL-NOTICE-[A-Z0-9-]{1,80}$/i.test(data.noticeId) ||
      typeof data.subject !== "string" || !data.subject.startsWith("[AssociaTech-DZ] ") || data.subject.length > 350 ||
      /[\r\n]/.test(data.subject) || typeof data.body !== "string" || !data.body.trim() || data.body.length > 24000) {
    return jsonOut_({ ok: false, error: "BRIDGE_PAYLOAD_REJECTED" });
  }
  return withScriptLock_(function() {
    const cache = CacheService.getScriptCache();
    const key = "test-notice:" + data.noticeId;
    if (cache.get(key)) return jsonOut_({ ok: true, mailSent: true });
    try {
      if (attachment) MailApp.sendEmail(recipient, data.subject, data.body, { attachments: [attachment] });
      else MailApp.sendEmail(recipient, data.subject, data.body);
    } catch (error) {
      console.error("Demo notice failed", error);
      return jsonOut_({ ok: false, error: "BRIDGE_MAIL_SEND_FAILED" });
    }
    cache.put(key, "1", 21600);
    return jsonOut_({ ok: true, mailSent: true });
  });
}

function pdfEscape_(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, function(c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

function reportPdfHtml_(report, club) {
  const e = pdfEscape_;
  const text = function(value, fallback) { return e(value == null || value === "" ? (fallback || "—") : value); };
  const rows = function(values) { return Object.values(values || {}); };
  const year = report.fiscalYear || String(report.heldAt || report.accreditedAt || "").slice(0, 4);
  const kind = report.type === "AGE" ? "الانتخابية" : report.type === "AGEx" ? "الاستثنائية" : "العادية";
  const noQuorum = report.documentKind === "NO_QUORUM";
  const title = noQuorum ? "محضر إثبات عدم اكتمال النصاب" : "محضر الجمعية العامة " + kind;
  const issuer = report.issuerRole || ("المفتشية الولائية — الولاية " + report.wilaya);
  const opening = report.openingNote || ("افتتحت الجلسة من طرف رئيس النادي " + (report.presidentName || "") + " مرحباً بالحضور ومذكراً بجدول الأعمال المتمثل في:");
  const present = Number(report.presentCount || 0);
  const total = Number(report.totalVotingCount || present);
  const exec = Number(report.execPresentCount || 0);
  const general = Number(report.generalPresentCount == null ? Math.max(0, present - exec) : report.generalPresentCount);
  const qr = typeof report.qrImage === "string" && report.qrImage.length <= 100000 &&
    /^data:image\/(gif|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(report.qrImage) ?
      '<img width="100" height="100" alt="QR" src="' + report.qrImage + '">' : "";
  const agenda = rows(report.agenda).map(function(item) { return "<li>" + e(item) + "</li>"; }).join("");
  const votes = rows(report.voteItems).map(function(v) {
    const y = Number(v.yes || 0), n = Number(v.no || 0), a = Number(v.abstain || 0);
    const outcome = y > n ? "تمت المصادقة عليه بالأغلبية" : n > y ? "رُفض بأغلبية أصوات لا وتترتب عليه الإجراءات المسجلة في الخلاصة" : "لم تتحقق أغلبية تتجاوز 50٪ ولم تتم المصادقة";
    return "<p>تم عرض ومناقشة <b>" + e(v.title) + "</b> على الحضور، " + outcome +
      " (" + y + " نعم، " + n + " لا" + (a ? " و" + a + " ممتنع" : "") + "). " + e(v.excludeExecNote || "") + "</p>";
  }).join("");
  const meta = [
    ["تأشيرة المفتشية", report.inspectionVisa],
    ["تاريخ التأشير والاعتماد", report.visaDate || report.accreditedAt],
    ["الاشتراك السنوي المحدد", report.subscriptionFee ? report.subscriptionFee + " دج" : "—"],
    ["رئيس النادي", report.presidentName],
    ["ملاحظات المفتشية", report.inspectionNote]
  ].filter(function(item) { return item[1] != null && item[1] !== ""; })
    .map(function(item) { return "<tr><th>" + e(item[0]) + "</th><td>" + e(item[1]) + "</td></tr>"; }).join("");
  const paragraphs = noQuorum ?
    "<p>اجتمعت الجمعية العامة " + kind + " بتاريخ <b>" + text(report.heldAt) + "</b> في <b>" + text(report.place, "مقر النادي") +
    "</b>. حضر " + present + " من المصوتين المسددين، والنصاب المطلوب " + Number(report.quorumRequired || 0) + ". غير المسددين يسمح لهم بالحضور دون احتسابهم أو منحهم حق التصويت.</p>" :
    "<p>انعقدت الجمعية العامة " + kind + " للنادي المذكور أعلاه يوم: <b>" + text(report.heldAt) + "</b> على الساعة: <b>" + text(report.startTime, "16:00") +
    "</b> بـ: <b>" + text(report.place, "مقر النادي") + "</b> بحضور ممثل الشباب والرياضة السيد: <b>" + text(report.repName, "ممثل مديرية الشباب والرياضة") + "</b>.</p>" +
    "<p>وبعد اكتمال النصاب القانوني بحضور <b>" + present + "</b> عضو من أصل <b>" + total + "</b> من الجمعية العامة (" +
    exec + " أعضاء مكتب و" + general + " أعضاء من الجمعية العامة). " + e(opening) + "</p>" +
    (agenda ? "<ul>" + agenda + "</ul>" : "") + votes +
    "<p>وقد تمت العملية الانتخابية / التصويتية عن طريق <b>" + text(report.votingMethod) + "</b>.</p><p style='text-align:left'>رفعت الجلسة في تمام الساعة <b>" + text(report.endTime, "19:00") + "</b>.</p>";
  return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>' +
    '@page{size:A4;margin:18mm} body{direction:rtl;font-family:Arial,Tahoma,sans-serif;font-size:15px;line-height:1.9;color:#111}' +
    'h1{font-size:20px;margin:2px 0} p{text-align:justify;margin:10px 0} table{width:100%;border-collapse:collapse} th,td{padding:5px 8px;text-align:right;vertical-align:top} .meta{border-top:1px dashed #777;margin-top:14px} .meta tr{border-bottom:1px solid #ddd} .header{border-bottom:2px solid #777;margin-bottom:15px} .issuer{font-weight:bold;font-size:12px} li{margin:4px 0}</style></head><body>' +
    '<table class="header"><tr><td><div>الولاية ' + e(report.wilaya) + ' • اعتماد رقم: ' + text(report.accreditation || (club && club.accreditation)) +
    '</div><h1>' + title + ' لسنة ' + e(year) + '</h1><b>' + text(report.assocName) + '</b><div class="issuer">الجهة المصدرة: ' + e(issuer) +
    '</div></td><td style="width:118px;text-align:center">' + qr + '<div style="direction:ltr">' + text(report.inspectionVisa) + '</div></td></tr></table>' +
    paragraphs + (report.summary ? "<p><b>الخلاصة:</b> " + e(report.summary) + "</p>" : "") +
    '<table class="meta">' + meta + '</table></body></html>';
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
      if (!/^[A-Za-z0-9_-]{1,180}$/.test(data.reportId) || ref.kind !== "association") {
        return jsonOut_({ ok: false, error: "BRIDGE_PAYLOAD_REJECTED" });
      }
      const report = firebaseMailRecord_("associatech_dz_archive/" + data.reportId);
      if (!report || report.assocId !== ref.id || report.wilaya !== ref.wilaya) {
        return jsonOut_({ ok: false, error: "MAIL_REPORT_NOT_FOUND" });
      }
      if (!report.inspectionVisa || !report.accreditedAt) return jsonOut_({ ok: false, error: "MAIL_REPORT_NOT_ACCREDITED" });
      attachment = reportPdf_(report, registeredTarget, data.reportId);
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
          request.recipient.kind !== "association" || !id.test(request.reportId) ||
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
  const driveOnly = role === "ADMIN-ALL";
  return { action: "upload", type: "FILE", subject: request.subject, body: request.body,
    scope: { wilaya: meta.wilaya, assocId: meta.assocId || "" }, uploadId: meta.id,
    publicDemo: true, fileName: request.fileName, mimeType: String(request.mimeType || "application/octet-stream").slice(0, 120),
    dataBase64: rawBytes, to: driveOnly || !address ? [] : [address],
    routingError: !driveOnly && !address ? "MAIL_RECIPIENT_NOT_FOUND" : "" };
}

function doPost(e) {
  let data;
  try {
    data = JSON.parse((e && e.postData && e.postData.contents) || "{}");
  } catch (error) {
    return jsonOut_({ ok: false, error: "INVALID_BODY" });
  }
  if (!data || typeof data !== "object") return jsonOut_({ ok: false, error: "INVALID_BODY" });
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
    if (data.action === "authorize") return jsonOut_({ ok: true, driveOnly: data.driveOnly });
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
