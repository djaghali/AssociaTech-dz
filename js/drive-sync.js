/* ===================== نسخ احتياطي يدوي إلى Google Drive ===================== */
window.AT_DRIVE_SYNC = (() => {
  function openOwnerConsole() {
    if (!window.AT_PERMS.hasPerm("settings.manage")) {
      window.UI.toast("غير مخوّل للوصول إلى النسخ الاحتياطية.", "err");
      return false;
    }

    try {
      const url = new URL(window.AT_PERMS.getSettings().driveSyncUrl);
      if (url.origin !== "https://script.google.com" || !/^\/macros\/s\/[\w-]+\/exec$/.test(url.pathname)) {
        throw new Error("عنوان النسخ الاحتياطي غير صالح.");
      }
      url.search = "";
      url.searchParams.set("action", "manage");
      window.open(url.href, "_blank", "noopener,noreferrer");
      return true;
    } catch {
      window.UI.toast("اضبط رابط Apps Script الخاص بالنسخ الاحتياطي.", "err");
      return false;
    }
  }

  function pushBackup() {
    if (!openOwnerConsole()) return;
    const settings = window.AT_PERMS.withoutBridgeSecrets(window.state.settings);
    const snapshot = { ...window.state, settings };
    const blob = new Blob([JSON.stringify(snapshot, function(k,v){return k==="name"&&this.labelBox?"عضو":v;}, 2)], { type: "application/json" });
    const link = document.createElement("a");
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    link.download = `associatech-snapshot-${window.AT_UTILS.today()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    window.UI.toast("اختر الملف الذي نُزّل للتو في نافذة النسخ الاحتياطي، ثم اضغط حفظ.", "info");
  }

  return { pushBackup, downloadBackup: openOwnerConsole };
})();
