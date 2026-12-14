/* ===================== نسخ احتياطي يدوي إلى Google Drive ===================== */
window.AT_DRIVE_SYNC = (() => {
  function settings() {
    return window.AT_PERMS.getSettings();
  }

  function endpoint() {
    const url = String(settings().driveSyncUrl || "").trim();
    if (!url) throw new Error("DRIVE_SYNC_URL_MISSING");
    return url;
  }

  async function parseResponse(response) {
    if (!response.ok) throw new Error(`HTTP_${response.status}`);
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("DRIVE_SYNC_AUTH_REQUIRED");
    }
    if (!result?.ok) throw new Error(result?.error || "DRIVE_SYNC_FAILED");
    return result;
  }

  async function getState() {
    const url = new URL(endpoint());
    url.searchParams.set("action", "state");
    const result = await parseResponse(await fetch(url, { credentials: "include" }));
    return result;
  }

  async function pushBackup() {
    if (!window.AT_PERMS.hasPerm("settings.manage")) {
      return window.UI.toast("غير مخوّل لإنشاء نسخة احتياطية.", "err");
    }

    try {
      const stateSnapshot = JSON.parse(JSON.stringify(window.state));
      const response = await fetch(endpoint(), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "push",
          payload: stateSnapshot,
          actorEmail: window.currentUser?.email || window.currentUser?.username || window.currentUser?.name || "unknown",
          role: window.App.role(),
          opId: `${Date.now()}-${window.AT_UTILS.getDeviceId()}`
        })
      });
      const result = await parseResponse(response);
      window.UI.toast(`اكتمل النسخ الاحتياطي إلى Drive — الإصدار ${result.rev}.`, "ok");
    } catch (err) {
      window.UI.toast(`تعذّر النسخ إلى Drive (${err?.message || "خطأ غير معروف"}).`, "err");
    }
  }

  async function downloadBackup() {
    if (!window.AT_PERMS.hasPerm("settings.manage")) {
      return window.UI.toast("غير مخوّل لتنزيل النسخة الاحتياطية.", "err");
    }
    if (!confirm("ستُنزّل نسخة احتياطية قد تحتوي بيانات شخصية. هل تريد المتابعة؟")) return;

    try {
      const result = await getState();
      if (!result.rev) {
        return window.UI.toast("لا توجد نسخة احتياطية محفوظة في Drive بعد.", "err");
      }
      const blob = new Blob([JSON.stringify(result.state, null, 2)], { type: "application/json" });
      const link = document.createElement("a");
      const objectUrl = URL.createObjectURL(blob);
      link.href = objectUrl;
      link.download = `associatech-drive-backup-r${result.rev}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      window.UI.toast(`تم تنزيل نسخة Drive رقم ${result.rev}.`, "ok");
    } catch (err) {
      window.UI.toast(`تعذّر تنزيل نسخة Drive (${err?.message || "خطأ غير معروف"}).`, "err");
    }
  }

  return { getState, pushBackup, downloadBackup };
})();
