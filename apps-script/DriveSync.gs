const FOLDER_NAME = "AssociaTech_DZ_Sync";
const STATE_FILE_NAME = "associatech_state.json";
const AUDIT_FILE_NAME = "associatech_audit.json";
const OWNER_EMAIL = "djaghalifateh@gmail.com";
const MAX_AUDIT_LOGS = 500;

function jsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function requireOwner_() {
  const activeEmail = Session.getActiveUser().getEmail().trim().toLowerCase();
  if (activeEmail !== OWNER_EMAIL.toLowerCase()) {
    throw new Error("OWNER_ACCESS_REQUIRED");
  }
}

function getOrCreateFolder() {
  const folders = DriveApp.getFoldersByName(FOLDER_NAME);
  return folders.hasNext() ? folders.next() : DriveApp.createFolder(FOLDER_NAME);
}

function normalizeAuditData(rawObj) {
  if (Array.isArray(rawObj)) return { logs: rawObj };
  if (rawObj && Array.isArray(rawObj.logs)) return { logs: rawObj.logs };
  return { logs: [] };
}

function getOrCreateJsonFile(folder, fileName, defaultContent) {
  const files = folder.getFilesByName(fileName);
  if (files.hasNext()) {
    const file = files.next();
    try {
      const parsed = JSON.parse(file.getBlob().getDataAsString("utf-8") || "");
      if (fileName === AUDIT_FILE_NAME) {
        return { file: file, data: normalizeAuditData(parsed) };
      }
      return {
        file: file,
        data: parsed && typeof parsed === "object" ? parsed : defaultContent
      };
    } catch (err) {
      return { file: file, data: defaultContent };
    }
  }

  const created = folder.createFile(
    fileName,
    JSON.stringify(defaultContent, null, 2),
    MimeType.PLAIN_TEXT
  );
  return { file: created, data: defaultContent };
}

function saveJsonFile(file, data) {
  file.setContent(JSON.stringify(data, null, 2));
}

function getDriveState_() {
  const folder = getOrCreateFolder();
  const stateObj = getOrCreateJsonFile(folder, STATE_FILE_NAME, {
    updatedAt: null,
    updatedBy: null,
    rev: 0,
    payload: {}
  });
  const auditObj = getOrCreateJsonFile(folder, AUDIT_FILE_NAME, { logs: [] });
  const auditData = normalizeAuditData(auditObj.data);
  const rev = Number(stateObj.data.rev || 0);

  return {
    ok: true,
    owner: OWNER_EMAIL,
    rev: rev,
    updatedAt: stateObj.data.updatedAt || null,
    updatedBy: stateObj.data.updatedBy || null,
    state: stateObj.data.payload || {},
    auditCount: auditData.logs.length
  };
}

function doGet(e) {
  try {
    requireOwner_();
    return jsonResponse(getDriveState_());
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    requireOwner_();
    lock.waitLock(10000);

    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (body.action !== "push" || !body.payload || typeof body.payload !== "object" || Array.isArray(body.payload)) {
      return jsonResponse({ ok: false, error: "INVALID_BACKUP_PAYLOAD" });
    }

    const folder = getOrCreateFolder();
    const stateObj = getOrCreateJsonFile(folder, STATE_FILE_NAME, {
      updatedAt: null,
      updatedBy: null,
      rev: 0,
      payload: {}
    });
    const auditObj = getOrCreateJsonFile(folder, AUDIT_FILE_NAME, { logs: [] });
    const nextRev = Number(stateObj.data.rev || 0) + 1;
    const nowIso = new Date().toISOString();
    const opId = String(body.opId || Date.now());
    const actorEmail = String(body.actorEmail || OWNER_EMAIL);
    const role = String(body.role || "ADMIN-ALL");
    const updatedState = {
      updatedAt: nowIso,
      updatedBy: actorEmail,
      role: role,
      rev: nextRev,
      lastOpId: opId,
      payload: Object.assign({}, stateObj.data.payload || {}, body.payload)
    };

    const auditData = normalizeAuditData(auditObj.data);
    auditData.logs.push({
      id: opId,
      action: "DRIVE_BACKUP",
      actorEmail: actorEmail,
      role: role,
      rev: nextRev,
      at: nowIso
    });
    if (auditData.logs.length > MAX_AUDIT_LOGS) {
      auditData.logs = auditData.logs.slice(-MAX_AUDIT_LOGS);
    }

    saveJsonFile(stateObj.file, updatedState);
    saveJsonFile(auditObj.file, auditData);
    return jsonResponse({
      ok: true,
      owner: OWNER_EMAIL,
      rev: nextRev,
      updatedAt: nowIso,
      opId: opId,
      auditCount: auditData.logs.length
    });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  } finally {
    try {
      lock.releaseLock();
    } catch (releaseErr) {
      // القفل غير محجوز عند فشل التحقق من الحساب.
    }
  }
}
