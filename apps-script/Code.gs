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

function storeScope_(file, scope) {
  file.setDescription(JSON.stringify({
    associatechScope: true,
    wilaya: scope.wilaya === "*" ? "00" : scope.wilaya,
    assocId: scope.assocId || ""
  }));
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
  const to = driveOnly ? [] : Array.isArray(request.to) ? request.to : request.to ? [request.to] : [];
  const allowed = normalizedBridgeAddresses_(grant.recipients);
  if (to.length > 50 || !to.every(function(value) {
    return typeof value === "string" && allowed.indexOf(value.toLowerCase()) >= 0;
  })) return { error: "BRIDGE_RECIPIENT_FORBIDDEN" };

  if (typeof request.subject !== "string" || request.subject.length > 350 ||
      typeof request.body !== "string" || request.body.length > 24000) return { error: "BRIDGE_PAYLOAD_REJECTED" };
  const payload = { action: action, to: to, testRouting: false, subject: request.subject, body: request.body };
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
    dataBase64: request.dataBase64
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

  if (ref.kind === "members" || ref.kind === "association") {
    const assocId = ref.kind === "association" ? ref.id : ref.assocId;
    if (!id.test(assocId || "") || (grant.assocId && assocId !== grant.assocId)) return null;
    const doc = firebaseMailRecord_("associatech_dz_clubs/" + assocId);
    if (!doc || doc.deleted || doc.wilaya !== ref.wilaya || !doc.club) return null;
    if (ref.kind === "association") return doc.club;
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

function sendRoutedNotice_(data, grant) {
  try {
    const routing = noticeRouting_();
    const mode = data.mode || "demo";
    if (routing.mode !== mode) return jsonOut_({ ok: false, error: "MAIL_MODE_CHANGED" });
    const ref = data.recipient;
    const kind = ref ? ref.kind : data.routeKind;
    const key = kind === "bureau" ? "directorate" : kind;
    if (mode === "demo" && !Object.prototype.hasOwnProperty.call(routing.addresses, key)) {
      return jsonOut_({ ok: false, error: "BRIDGE_PAYLOAD_REJECTED" });
    }
    let recipient = routing.addresses[key];
    if (mode === "registered" || data.reportId) {
      if (!grant) return jsonOut_({ ok: false, error: "BRIDGE_CREDENTIAL_REJECTED" });
      const target = registeredNoticeTarget_(ref, grant);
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
      const text = [
        "محضر الجمعية العامة", report.assocName, report.heldAt, report.place,
        "تأشيرة المفتشية: " + (report.inspectionVisa || ""),
        "عدد الحاضرين المسجلين: " + (report.presentCount || 0),
        "النصاب: " + (report.quorumRequired || 0),
        "جدول الأعمال:", Object.values(report.agenda || {}).join("\n"),
        "نتائج التصويت:", Object.values(report.voteItems || {}).map(function(item) {
          return [item.title, "نعم " + (item.yes || 0), "لا " + (item.no || 0), "امتناع " + (item.abstain || 0)].join(" | ");
        }).join("\n"),
        "الخلاصة:", report.summary
      ].join("\n");
      attachment = Utilities.newBlob(text, "text/plain; charset=UTF-8", "PV-" + data.reportId + ".txt");
    }
    return sendNoticeMessage_(data, recipient, attachment);
  } catch (error) {
    console.error("Notice routing failed", error);
    return jsonOut_({ ok: false, error: "BRIDGE_NOTICE_ROUTING_FAILED" });
  }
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
    return sendRoutedNotice_(data);
  }
  if (data.portalAuth) {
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
        const file = getOrCreateFolder_().createFile(blob);
        storeScope_(file, data.scope);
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

      if (recipients) {
        MailApp.sendEmail(
          recipients,
          String(data.subject || "[AssociaTech-DZ]"),
          finalBody,
          options
        );
      }

      return jsonOut_({
        ok: true,
        id: driveId,
        url: driveUrl,
        attachedViaDriveLink: attachedViaDriveLink,
        mailSent: Boolean(recipients),
        sentAt: new Date().toISOString()
      });
    } catch (err) {
      return jsonOut_({ ok: false, error: String(err) });
    }
  });
}
