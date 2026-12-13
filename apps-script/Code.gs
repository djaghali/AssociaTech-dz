/**
 * AssociaTech-DZ — جسر البريد الإلكتروني و Google Drive ثنائي الاتجاه (Google Apps Script)
 * 1) Outbound: إرسال الإشعارات، بيانات الدخول، الاستدعاءات، وحفظ المرفقات في Drive.
 * 2) Inbound: قراءة الرسائل غير الموسومة بـ ATDZ_PROCESSED مع استخراج [CAND:...] / [APPEAL:...] و NIN وحالة التحقق.
 */

const BRIDGE_KEY = "ATDZ-2026-SECRET";
const BRIDGE_DEPLOYMENT_ID = "AKfycbyMnFR1g_TSOXB1C759yKZNjnfK11pOAlbzcGZhHyx8jjtw_8bVl9riTd9Tg9JmJ9gK";
const DRIVE_FOLDER_NAME = "AssociaTech-DZ-Files";
const SYNC_FOLDER_NAME = "AssociaTech_DZ_Sync";
const STATE_FILE_NAME = "associatech_state.json";
const AUDIT_FILE_NAME = "associatech_audit.json";
const PROCESSED_LABEL = "ATDZ_PROCESSED";
const PROCESSED_PROP_KEY = "ATDZ_PROCESSED_MSG_IDS";
const MAX_INBOX_THREADS = 50;

function getOrCreateFolderByName_(name) {
  const it = DriveApp.getFoldersByName(name);
  return it.hasNext() ? it.next() : DriveApp.createFolder(name);
}

function getOrCreateFolder_() {
  return getOrCreateFolderByName_(DRIVE_FOLDER_NAME);
}

function getSyncFile_(folder, name) {
  const files = folder.getFilesByName(name);
  return files.hasNext() ? files.next() : null;
}

function saveSyncJsonFile_(folder, name, value) {
  const content = JSON.stringify(value);
  const file = getSyncFile_(folder, name);
  if (file) {
    file.setContent(content);
    return file;
  }
  return folder.createFile(name, content, MimeType.PLAIN_TEXT);
}

function getSavedStateRev_(folder) {
  const file = getSyncFile_(folder, STATE_FILE_NAME);
  if (!file) return 0;
  const saved = JSON.parse(file.getBlob().getDataAsString("UTF-8"));
  const rev = Number(saved && saved.meta && saved.meta.rev);
  if (!Number.isSafeInteger(rev) || rev < 0) {
    throw new Error("INVALID_SAVED_STATE_REV");
  }
  return rev;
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
    const trimmed = ids.slice(-500);
    PropertiesService.getScriptProperties().setProperty(PROCESSED_PROP_KEY, JSON.stringify(trimmed));
  } catch (e) {
    // تجاهل خطأ تجاوز سعة الخصائص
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
    verificationStatus: reasons.length === 0 ? "verified" : "needs_review",
    verificationReasons: reasons
  };
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  const p = e.parameter || {};
  if (p.key !== BRIDGE_KEY) return jsonOut_({ ok: false, error: "INVALID_KEY" });

  const action = p.action || "ping";
  if (action === "ping") {
    return jsonOut_({
      ok: true,
      central: Session.getActiveUser().getEmail() || "configured",
      deploymentId: BRIDGE_DEPLOYMENT_ID,
      processedLabel: PROCESSED_LABEL,
      time: new Date().toISOString()
    });
  }

  if (action === "file" && p.id) {
    try {
      const f = DriveApp.getFileById(p.id);
      const b64 = Utilities.base64Encode(f.getBlob().getBytes());
      return jsonOut_({ ok: true, name: f.getName(), mime: f.getMimeType(), data: b64, url: f.getUrl() });
    } catch (err) {
      return jsonOut_({ ok: false, error: String(err) });
    }
  }

  if (action === "inbox") {
    const query = 'in:inbox -label:' + PROCESSED_LABEL + ' (subject:"[CAND:" OR subject:"[APPEAL:" OR has:attachment)';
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
        const parsed = extractInboundMeta_(subj, body, from);

        const atts = m.getAttachments().map(function(att) {
          const saved = folder.createFile(att.copyBlob());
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
          body: body.slice(0, 1500),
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

      if (threadProcessedAny) {
        t.addLabel(label);
      }
    });

    saveProcessedMsgIds_(processedList);
    return jsonOut_({ ok: true, items: items, count: items.length, processedLabel: PROCESSED_LABEL });
  }

  return jsonOut_({ ok: false, error: "UNKNOWN_ACTION" });
}

function doPost(e) {
  try {
    const data = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (data.key !== BRIDGE_KEY) return jsonOut_({ ok: false, error: "INVALID_KEY" });

    if (data.type === "STATE_SYNC") {
      const rev = Number(data.rev);
      if (!Number.isSafeInteger(rev) || rev < 0 || !data.state || typeof data.state !== "object" || Array.isArray(data.state)) {
        return jsonOut_({ ok: false, error: "INVALID_STATE_SYNC" });
      }
      if (!data.driveSync || data.driveSync.folderName !== SYNC_FOLDER_NAME
        || data.driveSync.stateFileName !== STATE_FILE_NAME || data.driveSync.auditFileName !== AUDIT_FILE_NAME) {
        return jsonOut_({ ok: false, error: "DRIVE_SYNC_CONFIG_MISMATCH" });
      }
      if (Number(data.state.meta && data.state.meta.rev) !== rev || !Array.isArray(data.audit)) {
        return jsonOut_({ ok: false, error: "STATE_REV_MISMATCH" });
      }

      const folder = getOrCreateFolderByName_(SYNC_FOLDER_NAME);
      const savedRev = getSavedStateRev_(folder);
      if (savedRev > rev) return jsonOut_({ ok: false, error: "STALE_REVISION", rev: savedRev });

      const stateFile = saveSyncJsonFile_(folder, STATE_FILE_NAME, data.state);
      const auditFile = saveSyncJsonFile_(folder, AUDIT_FILE_NAME, {
        rev: rev,
        updatedAt: new Date().toISOString(),
        logs: data.audit
      });
      return jsonOut_({
        ok: true,
        rev: rev,
        folder: SYNC_FOLDER_NAME,
        stateFileId: stateFile.getId(),
        auditFileId: auditFile.getId()
      });
    }

    let driveId = "";
    let driveUrl = "";
    const options = {};

    if (data.type === "FILE" && data.dataBase64 && data.fileName) {
      const bytes = Utilities.base64Decode(data.dataBase64);
      const blob = Utilities.newBlob(bytes, data.mimeType || "application/octet-stream", data.fileName);
      const file = getOrCreateFolder_().createFile(blob);
      driveId = file.getId();
      driveUrl = file.getUrl();
      options.attachments = [blob];
    }

    if (data.to) {
      MailApp.sendEmail(data.to, data.subject || "[AssociaTech-DZ]", data.body || "", options);
    }

    return jsonOut_({
      ok: true,
      id: driveId,
      url: driveUrl,
      sentAt: new Date().toISOString()
    });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}
