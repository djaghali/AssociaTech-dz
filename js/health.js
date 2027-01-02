window.AT_HEALTH=(()=>{
  const allowed=()=>window.currentUser?.role==="ADMIN-ALL" && window.AT_PERMS.hasPerm("settings.manage");
  const cache=new WeakMap();
  const actions={healthRead:"فحص الخدمات",healthData:"اختبار قراءة المزامنة",healthPush:"اختبار FCM دون تسليم",healthDrive:"اختبار رفع واسترجاع ملف"};
  const labels={AUTHORIZED:"مفوّض",REQUIRED:"يلزم التفويض",UNKNOWN:"غير محسوم",OK:"نجحت القراءة",EMPTY:"استجاب دون نموذج",
    VERIFIED:"نجح رفع الملف واسترجاعه ونقله للمهملات",NO_TOKENS:"لا توجد تسجيلات",VALIDATED:"قُبل اختبار FCM دون تسليم",
    UNREGISTERED:"رفض تسجيل العينة",DRIVE_CLEANUP_FAILED:"تعذر نقل ملف الاختبار للمهملات",BRIDGE_SESSION_REQUIRED:"يلزم ربط Google",
    BRIDGE_CREDENTIAL_REJECTED:"رفض الجسر الاعتماد",BRIDGE_NETWORK_ERROR:"تعذر الاتصال بالجسر",BRIDGE_OPERATION_FORBIDDEN:"العملية غير متاحة لهذا الربط",
    INCOMPATIBLE:"نسخة الجسر لا تدعم التشخيص",TIMEOUT:"انتهت مهلة الانتظار"};
  function render(){
    if(!allowed())return "";
    const esc=x=>window.AT_UTILS.esc(String(x??"—"));
    const queue=window.AT_STATE.getSyncQueue(),files=queue.filter(q=>["FILE_UPLOAD","FILE_MAIL"].includes(q.kind)).length;
    const mail=queue.filter(q=>q.kind==="EMAIL_NOTICE").length;
    const c=cache.get(window.currentUser)||{}, h=c.healthRead||{}, devices=(c.healthPush||h).devices;
    const time=x=>x?new Date(x).toLocaleString("ar-DZ"):"لم يُفحص";
    const fmt=x=>!x?"لم يُفحص":labels[x]?labels[x]+" ("+x+")":x;
    const row=(key,value)=>'<tr><th scope="row">'+esc(key)+'</th><td dir="auto">'+esc(value)+'</td></tr>';
    const table=body=>'<div class="table-wrap"><table><tbody>'+body+'</tbody></table></div>';
    const db=c.healthData||h;
    const expectedBuild=window.AT_CONFIG?.expectedBridgeBuild||"";
    const actualBuild=h.build||c[c.done]?.build||"";
    const buildMismatch=Boolean(expectedBuild&&actualBuild&&actualBuild!==expectedBuild);
    const storage=window.AT_STATE?.getStorageStatus?.()||{idbFallback:false,idbSupported:false};
    const errors=window.AT_UTILS?.getErrors?.()||[];
    const storageLabel=storage.status==="failed"?"تعذر الحفظ على الجهاز":storage.status==="pending"?"بانتظار تأكيد الحفظ":
      storage.idbFallback?"وضع احتياطي (IndexedDB)":storage.status==="localStorage"?
      (storage.mirrorOK?"localStorage + مرآة IndexedDB":"localStorage"):"لم يتم تأكيد الحفظ بعد";
    const counters=window.AT_UTILS?.diagnostics?.()||[];
    const uploads=queue.filter(q=>q.kind==="FILE_UPLOAD").length;
    const mailFiles=queue.filter(q=>q.kind==="FILE_MAIL").length;
    const stored=(window.state?.files||[]).filter(f=>f.driveId&&!f.deleted).length;
    const service=scope=>({state:"الحفظ المحلي",mail:"الملفات والبريد",sync:"Firebase",chat:"المحادثة",delivery:"التسليم",app:"الواجهة"})[scope.split(".")[0]]||"الواجهة";
    return `<div id="healthBox" class="panel">
      <h3>تشخيص الخدمات والربط</h3><p class="muted">تُقرأ الطوابير محليًا. الفحوص عند الطلب ولا تعيد إرسال العمليات المعلّقة.</p>
      ${buildMismatch?`<div class="alert alert-warn" role="alert"><b>تنبيه توافق الإصدار:</b> إصدار كود الجسر المنشور (<span dir="ltr">${esc(actualBuild)}</span>) لا يطابق الإصدار المتوقع من الواجهة (<span dir="ltr">${esc(expectedBuild)}</span>). يُرجى مراجعة نشر Apps Script.</div>`:""}
      ${storage.status==="failed"?`<div class="alert alert-warn" role="alert">تعذر الحفظ المحلي والاحتياطي. الاعتمادات الحساسة متوقفة مؤقتًا. يمكنك متابعة التصفح.</div>`:""}
      ${storage.idbFallback?`<div class="alert alert-warn" role="alert"><b>تنبيه التخزين المحلي:</b> آخر نسخة محلية مؤكدة في IndexedDB.</div>`:""}
      <div class="toolbar">${Object.entries(actions).map(([key,label])=>`<button type="button" class="btn btn-blue" ${c.busy?"disabled":""} onclick="AT_HEALTH.run('${key}')">${label}</button>`).join("")}
      <button type="button" class="btn" disabled title="حساب الأدمن مخصص للتخزين">إرسال بريد اختباري غير مخوّل</button></div>
      <p role="status" aria-live="polite">${esc(c.busy?"جارٍ الفحص…":c.error?fmt(c.error):c.done?actions[c.done]+" · "+time(c[c.done]?.checkedAt):"لم يُجر فحص في هذه الجلسة")}</p>
      <div class="grid2"><section><h4>حالة الحساب والطوابير</h4>${table(
        row("الربط الإداري",window.AT_MAIL.bridgeConnected()?"نشط":"غير نشط")+
        row("المزامنة",window.AT_SYNC.isCloudLoading()?"قيد التحميل":"آخر تحديث · "+(window.AT_SYNC.getLastSyncTime()||"غير متوفر"))+
        row("التخزين المحلي",storageLabel)+
        row("Firebase · عمليات بيانات معلّقة",queue.length-files-mail)+
        row("Drive · ملفات عامة لها معرّف تخزين",stored)+row("Drive · رفع معلّق",uploads)+
        row("البريد · إشعارات معلّقة",mail)+row("البريد · ملفات معلّقة",mailFiles)+
        row("تغييرات محلية",window.state.sessionDirty?.count||0)
      )}</section><section><h4>آخر فحص للخدمات · ${esc(time(h.checkedAt))}</h4>${table(
        row("إصدار كود الجسر",actualBuild?(expectedBuild?actualBuild+(buildMismatch?" (غير مطابق — المتوقع "+expectedBuild+")":" (مطابق)"):actualBuild):"غير متوفر")+
        row("RTDB عبر الجسر",fmt(db.db)+(db.ms!=null?" · "+db.ms+" ms":""))+
        row("Google Drive",fmt(h.drive))+row("اختبار الملف",fmt(c.healthDrive?.drive))+
        row("Gmail API v1",h.gmail?"آخر قبول مسجل · "+time(h.gmail):"لا يوجد تأكيد حديث")+
        ["gmail.send","drive","firebase.messaging"].map((s,i)=>row(s,fmt(h.scopes?.[i]))).join("")
      )}</section></div>
      <h4>إشعارات الأجهزة</h4>${table(row("نتيجة اختبار عينة",fmt(c.healthPush?.fcm||h.fcm))+
        row("تسجيلات الأجهزة",devices?.total)+row("الجمعيات / الممثلون",devices?devices.club+" / "+devices.rep:"—")+
        row("حديثة / أقدم من 30 يومًا / مجهولة التاريخ",devices?[devices.recent,devices.old,devices.unknown].join(" / "):"—"))}
      <h4>ملخّص الأعطال على هذا الجهاز</h4>
      <p class="small muted">تُحفظ العدادات محليًا عند توفر مساحة. التعافي يعني نجاح محاولة لاحقة للخدمة، ولا يثبت تسليم ملف بعينه.</p>
      ${counters.length?`<div class="toolbar"><button class="btn btn-sm" type="button" onclick="AT_HEALTH.exportDiagnostics()">تنزيل تقرير منقّح</button><button type="button" class="btn btn-sm" onclick="AT_HEALTH.clearErrors()">مسح التشخيص المحلي</button></div>`+table(counters.map(e=>row(service(e.scope)+" · "+e.page+" · "+e.scope,time(e.at)+" · عدد مرات الخطأ "+e.count+" · "+(e.resolved?"نجحت محاولة لاحقة":"التعافي غير مؤكد"))).join("")):""}
      <h4>سجل الأخطاء المحلية لهذه الجلسة (${errors.length}/50)</h4>
      ${errors.length?`<div class="toolbar"><button type="button" class="btn btn-sm" onclick="AT_HEALTH.clearErrors()">مسح السجل المحلي</button></div>${table(errors.slice(0,15).map(e=>`<tr><th scope="row">${esc(e.scope)}</th><td dir="auto">${esc(e.code?e.code+" · ":"")}${esc(e.message)} · ${esc(time(e.at))}</td></tr>`).join(""))}`:`<p class="small muted">لا توجد أخطاء محلية مسجّلة في هذه الجلسة.</p>`}
      <p class="small muted">قِدم التسجيل لا يثبت انتهاءه. لا يحتفظ الجسر بتاريخ التسجيلات المحذوفة. يُعرض آخر قبول للبريد عند توفره في الذاكرة المؤقتة حتى ست ساعات. معرّف الكود يخص النسخة التي أجابت عن الفحص، ولا يمثل رقم النشر في Google.</p>
    </div>`;
  }
  function clearErrors(){
    if(!allowed())return;
    window.AT_UTILS?.clearErrors?.();
    const node=document.getElementById("healthBox");if(node)node.outerHTML=render();
  }
  async function run(action){
    if(!allowed()||!Object.hasOwn(actions,action))return;
    const owner=window.currentUser,c=cache.get(owner)||{};
    if(c.busy)return;
    if(action==="healthDrive"){
      const msg="سيُنشأ ملف نصي مؤقت في Drive ويُنقل للمهملات بعد التحقق. هل تتابع؟";
      const ok=window.UI?.confirmModal
        ? await window.UI.confirmModal({title:"اختبار رفع واسترجاع ملف",message:msg,ok:"متابعة الاختبار",cancel:"إلغاء"})
        : window.confirm(msg);
      if(!ok||window.currentUser!==owner)return;
    }
    const refresh=()=>{if(window.currentUser===owner&&allowed()){
      const node=document.getElementById("healthBox");if(node)node.outerHTML=render();
    }};
    cache.set(owner,c);c.busy=true;c.error="";refresh();
    let timer;
    try{
      const res=await Promise.race([window.AT_MAIL.checkHealth(action),new Promise(resolve=>{
        timer=setTimeout(()=>resolve({error:"TIMEOUT"}),30000);
      })]);
      if(!res.ok||!res.build||!res.checkedAt){delete c[action];c.error=res.error||"INCOMPATIBLE";return;}
      if(action==="healthRead"){delete c.healthData;delete c.healthPush;}
      c[action]=res;c.done=action;
    }catch(_){delete c[action];c.error="BRIDGE_NETWORK_ERROR";}
    finally{clearTimeout(timer);c.busy=false;refresh();}
  }
  function exportDiagnostics(){
    if(!allowed())return;
    const a=document.createElement("a");
    const rows=window.AT_UTILS.diagnostics();
    const url=URL.createObjectURL(new Blob([JSON.stringify(rows,null,2)],{type:"application/json"}));
    a.download="AssociaTech-diagnostics.json";a.href=url;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return {allowed,render,run,clearErrors,exportDiagnostics};
})();
