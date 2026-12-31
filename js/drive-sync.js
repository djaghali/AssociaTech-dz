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

  let saving=false;
  async function saveAdminCopy(){
    const actor=window.currentUser, state=window.state, cfg=window.AT_CONFIG;
    if(saving || !window.AT_DEMO.allowed())return;
    saving=true;
    try{
      if(window.AT_SYNC.isCloudLoading() || state.sessionDirty?.count || window.AT_SYNC.getDataSyncQueue().length)
        throw Error("SYNC");
      const cloud=await window.AT_DEMO.read();
      window.AT_DEMO.check(cloud,state);
      const settings=window.AT_PERMS.getSettings(state.settings);
      const connection={staticBridgeUrl:cfg.staticBridgeUrl,centralEmail:cfg.centralEmail,
        driveSyncUrl:settings.driveSyncUrl,syncMode:settings.syncMode,projectId:cfg.firebase.projectId,
        authDomain:cfg.firebase.authDomain,databaseURL:cfg.firebase.databaseURL,
        collections:cfg.collections,statePath:cfg.statePath};
      const snapshot=JSON.parse(JSON.stringify({...state,settings,connection,cloud},function(k,v){
        if(/^(code|accessCode|password|credential|token|idToken|accountCode|apiKey|bridgeKey|key|secret|sessionToken|refreshToken|accessToken|codeHash|pin)$/i.test(k))return undefined;
        return k==="name"&&this.labelBox?"عضو":v;
      }));
      if(actor!==window.currentUser || state!==window.state)return;
      const result=await window.AT_MAIL.backupOffice(snapshot);
      if(actor!==window.currentUser)return;
      if(!result.ok || !/^[a-zA-Z0-9_-]+$/.test(result.id) || result.count!==snapshot.associations.length)
        throw Error("VERIFY");
      window.UI.openModal("تم التحقق من النسخة الاحتياطية",'<p>'+window.AT_UTILS.esc(result.name)+
        ' · الجمعيات '+result.count+' · '+result.bytes+' بايت</p><p>نسخة خاصة في Drive تشمل إعدادات الربط والمزامنة والصلاحيات دون أسرار الدخول.</p>'+
        '<a class="btn btn-primary" target="_blank" rel="noopener" href="https://drive.google.com/file/d/'+result.id+'/view">تحميل النسخة الاحتياطية</a>');
    }catch(_){window.UI.toast("تعذّر التحقق من نسخة Drive. راجع الربط المركزي والمزامنة قبل التصفير.","err");}
    finally{saving=false}
  }

  function pushBackup() {
    if(window.currentUser?.role==="ADMIN-ALL" && window.AT_DEMO?.idOf(window.state))return saveAdminCopy();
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
