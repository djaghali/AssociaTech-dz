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

function backupConsole_() {
  return HtmlService.createHtmlOutput(`<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{font-family:system-ui,sans-serif;margin:3rem auto;padding:0 1.2rem;max-width:42rem;color:#153329;line-height:1.7}
section{border:1px solid #d9e8df;padding:1rem 1.4rem;border-radius:.75rem;margin:1rem 0}
button{padding:.55rem 1.1rem;margin:.5rem 0;border-radius:.4rem;border:1px solid #146445;color:#fff;background:#146445;cursor:pointer}
button:disabled{opacity:.55;cursor:wait} input{display:block;margin:.7rem 0} #status{min-height:2rem}
</style></head>
<body>
<h1>النسخ الاحتياطي لـ AssociaTech-DZ</h1>
<section>
<h2>تنزيل نسخة Drive</h2>
<button id="download" type="button">تنزيل آخر نسخة</button>
<a id="downloadLink" hidden>حفظ ملف النسخة الاحتياطية</a>
</section>
<section>
<h2>حفظ بيانات المنصة في Drive</h2>
<p>اختر ملف JSON الذي نزّلته من المنصة. سيُحفظ إصدار جديد في Drive.</p>
<label for="source">ملف بيانات المنصة</label><input type="file" id="source" accept=".json,application/json">
<button id="save" type="button">حفظ نسخة</button>
</section>
<p id="status" role="status"></p>
<script>
const status = document.getElementById('status');
const download = document.getElementById('download');
const downloadLink = document.getElementById('downloadLink');
const save = document.getElementById('save');
const source = document.getElementById('source');
function busy(value, message) {
  download.disabled = value;
  save.disabled = value;
  if (message) status.textContent = message;
}
function failure(error) {
  busy(false, 'تعذرت العملية. ' + (error && error.message ? error.message : ''));
}
download.addEventListener('click', function() {
  busy(true, 'جارٍ تحميل النسخة…');
  google.script.run.withFailureHandler(failure).withSuccessHandler(function(result) {
    if (!result.ok || !result.rev) return busy(false, 'لا توجد نسخة محفوظة بعد.');
    if (downloadLink.href) URL.revokeObjectURL(downloadLink.href);
    downloadLink.href = URL.createObjectURL(new Blob([JSON.stringify(result.state, null, 2)], {type:'application/json'}));
    downloadLink.download = 'associatech-drive-backup-r' + result.rev + '.json';
    downloadLink.hidden = false;
    busy(false, 'النسخة رقم ' + result.rev + ' جاهزة. اضغط رابط الحفظ لتنزيلها.');
  }).ownerBackupRead();
});
save.addEventListener('click', async function() {
  const file = source.files[0];
  if (!file) return busy(false, 'اختر ملف JSON أولاً.');
  busy(true, 'جارٍ حفظ النسخة…');
  try {
    const value = JSON.parse(await file.text());
    if (!value || typeof value !== 'object' || !Array.isArray(value.associations) || !value.settings) {
      return busy(false, 'صيغة الملف لا تطابق نسخة المنصة.');
    }
    google.script.run.withFailureHandler(failure).withSuccessHandler(function(result) {
      if (!result.ok) return failure({message:result.error});
      source.value = '';
      busy(false, 'حُفظت النسخة رقم ' + result.rev + ' في Drive.');
    }).ownerBackupWrite(value);
  } catch (error) {
    failure(error);
  }
});
</script>
</body>
</html>`).setTitle("النسخ الاحتياطي AssociaTech-DZ");
}

function ownerBackupRead() {
  requireOwner_();
  return getDriveState_();
}

function ownerBackupWrite(snapshot) {
  requireOwner_();
  if (!snapshot || !Array.isArray(snapshot.associations) || !snapshot.settings) {
    return { ok: false, error: "INVALID_BACKUP_PAYLOAD" };
  }
  delete snapshot.settings.bridgeKey;
  delete snapshot.settings.bridgeUrl;
  const result = doPost({ postData: { contents: JSON.stringify({
    action: "push",
    payload: snapshot,
    opId: Utilities.getUuid()
  }) } });
  return JSON.parse(result.getContent());
}

function doGet(e) {
  try {
    requireOwner_();
    if (e && e.parameter && e.parameter.action === "manage") return backupConsole_();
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
