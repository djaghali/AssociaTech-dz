/* ===================== صفحات الإدارة المركزية والوزير والإعدادات القابلة للتعديل ===================== */
window.AT_ADMIN_PAGES = (() => {
  const U = window.AT_UTILS;
  const P = window.AT_PERMS;
  const S = window.AT_STATE;
  const M = window.AT_MAIL;

  const DEFAULT_FB_PROJECT_ID = window.AT_CONFIG?.firebase?.projectId || "";
  const DEFAULT_FB_AUTH_DOMAIN = window.AT_CONFIG?.firebase?.authDomain || "";
  const DEFAULT_FB_DB_URL = window.AT_CONFIG?.firebase?.databaseURL || "";
  const DEFAULT_CENTRAL_EMAIL = window.AT_CONFIG?.centralEmail || "";

  let settingsTab = "general"; // general | permissions | bridge
  let logsSensitiveOnly = false;
  function changesFor(log){
    if(!P.hasPerm("logs.view")||!P.hasPerm("logs.sensitive"))return [];
    return Object.values(log.changes||{}).filter(x=>x?.field);
  }
  function comparison(log){
    const rows=changesFor(log);
    if(!rows.length)return "";
    const cell=x=>U.esc(U.maskSensitiveText(String(x??"")));
    return `<details class="audit-diff"><summary>عرض التغييرات (${rows.length})</summary>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;white-space:pre-wrap;overflow-wrap:anywhere">
      <b>الحقل</b><b>قبل</b><b>بعد</b>${rows.map(x=>`<b>${cell(x.field)}</b><span>${cell(x.before)}</span><span>${cell(x.after)}</span>`).join("")}</div></details>`;
  }
  function watch(){
    if(window.currentUser?.role!=="ADMIN-ALL")return "";
    return '<div id="auditWatch">'+S.activeAlerts().map(x=>`<div class="alert alert-danger">تكرار عمليات حساسة · ${U.esc(x.role)} · ${U.esc(U.wName(x.wilaya))} · ${Number(x.count)} خلال عشر دقائق · ${U.esc(new Date(x.at).toLocaleString("ar-DZ"))}
      <button type="button" class="btn btn-sm" data-alert="${U.esc(x.id)}" onclick="AT_ADMIN_PAGES.inspectAlert(this.dataset.alert)">مراجعة العمليات</button></div>`).join("")+'</div>';
  }

  async function inspectAlert(id){
    const actor=window.currentUser;
    const alert=S.activeAlerts().find(x=>x.id===id);
    const allowed=()=>actor===window.currentUser&&actor?.role==="ADMIN-ALL"&&P.hasPerm("logs.view")&&P.hasPerm("logs.sensitive");
    if(!alert||!allowed())return;
    let logs=window.state.auditLogs;
    if(!logs.some(l=>l.id===id)&&/^logs_\d{2}_\d{6}$/.test(alert.document)){
      try{
        const fb=window.FB;
        const snap=await fb.get(fb.ref(fb.db,window.AT_CONFIG.collections.audit+"/"+alert.document));
        logs=Object.values(snap.val()?.logs||{});
      }catch{return window.UI.toast("تعذّرت قراءة سجل العمليات.","warn")}
    }
    if(!allowed())return;
    const event=logs.find(l=>l?.id===id);
    if(!event)return window.UI.toast("العملية غير متاحة في آخر دفعة من السجل.","warn");
    const items=logs.slice(logs.indexOf(event)).filter(l=>l?.sensitive&&l.account===event.account&&l.actorRole===event.actorRole&&
      l.office===event.office&&l.at<=event.at&&event.at-l.at<600000);
    window.UI.openModal("مراجعة العمليات الحساسة",items.map(l=>`<section class="panel"><b>${U.esc(l.action)}</b>
      · ${U.esc(l.actor)} · ${U.esc(l.timestamp)}<p>${U.esc(U.maskSensitiveText(l.details))}</p>${comparison(l)}</section>`).join(""));
  }

  function renderExecutiveVotePolicy(s) {
    const labels = { AGO: "الجمعية العامة العادية (AGO)", AGEx: "الجمعية العامة الاستثنائية (AGEx)" };
    return `<div class="panel" style="margin:16px 0">
      <h3>تصويت أعضاء المكتب التنفيذي</h3>
      <p class="small muted">هذه القاعدة تخص التصويت على البنود، ولا تغيّر احتساب النصاب. الاستثناء هو الافتراضي في النوعين؛ الجمعية الانتخابية لا تتأثر بهذا الإعداد.</p>
      <div class="grid2">${Object.keys(labels).map(type => {
        const entry = s.executiveVotePolicy?.[type] || {};
        const lines = key => U.esc(Object.values(entry[key] || {}).join("\n"));
        return `<div class="form-group">
          <h4>${labels[type]}</h4>
          <label class="form-label" for="exec_default_${type}">القاعدة الافتراضية</label>
          <select class="form-input" id="exec_default_${type}">
            <option value="exclude" ${entry.defaultAllowed !== true ? "selected" : ""}>استثناء أعضاء المكتب التنفيذي</option>
            <option value="allow" ${entry.defaultAllowed === true ? "selected" : ""}>السماح بمشاركة أعضاء المكتب التنفيذي</option>
          </select>
          <label class="form-label" for="exec_allow_${type}">بنود يُسمح لهم بالتصويت عليها استثناءً</label>
          <textarea class="form-input" dir="rtl" id="exec_allow_${type}" rows="3" placeholder="اسم البند كما يرد في جدول الأعمال، كل بند في سطر">${lines("allowTitles")}</textarea>
          <label class="form-label" for="exec_deny_${type}">بنود يُمنعون من التصويت عليها استثناءً</label>
          <textarea class="form-input" dir="rtl" id="exec_deny_${type}" rows="3" placeholder="اسم البند كما يرد في جدول الأعمال، كل بند في سطر">${lines("denyTitles")}</textarea>
        </div>`;
      }).join("")}</div>
      <p class="small muted">تطابق الاستثناءات عنوان البند في النوع المحدد، حتى عند إضافة وسم إلزامي من مكتب المديرية. لا يجوز إدراج العنوان نفسه في قائمتي السماح والمنع.</p>
    </div>`;
  }

  function renderProxyPolicySettings(s) {
    const voteTypes = Array.isArray(s.proxyVoteTypes) ? s.proxyVoteTypes : Object.values(s.proxyVoteTypes || {});
    const typeLabels = [
      ["AGO", "الجمعية العامة العادية (AGO)"],
      ["AGEx", "الجمعية العامة الاستثنائية (AGEx)"],
      ["AGE", "الجمعية العامة الانتخابية (AGE)"]
    ];
    return `<div class="panel" style="margin:16px 0">
      <h3>إعدادات وضوابط الوكالات (Proxy Policy)</h3>
      <p class="small muted">تُرسل هذه الضوابط ضمن حزمة الجلسة (<span class="ltr">proxyPolicy</span>) لتطبيق الممثل الميداني وتُعتمد في حسابات المحضر.</p>
      <div class="grid2">
        <label class="doc-check-item"><input type="checkbox" id="set_allowProxies" ${s.allowProxies === true ? "checked" : ""}><span>1. السماح باحتساب الوكالات في الحضور والنصاب</span></label>
        <div class="form-group">
          <label class="form-label" for="set_proxyLimit">الحد الأقصى للوكالات لكل عضو (الافتراضي: 1)</label>
          <input class="form-input" type="number" min="1" max="10" id="set_proxyLimit" value="${U.esc(Math.max(1, Number(s.proxyLimit) || 1))}">
        </div>
      </div>
      <div class="form-group" style="margin-top:8px">
        <label class="form-label">2. السماح لحاملي الوكالات بالتصويت حسب نوع الجمعية</label>
        <div class="doc-check-list">
          ${typeLabels.map(([code, label]) => `<label class="doc-check-item"><input type="checkbox" class="set-proxy-vote-type" value="${code}" ${voteTypes.includes(code) ? "checked" : ""}><span>${label}</span></label>`).join("")}
        </div>
      </div>
      <div class="doc-check-list" style="margin-top:8px">
        <label class="doc-check-item"><input type="checkbox" id="set_allowExecProxyVote" ${s.allowExecutiveProxyVote === true ? "checked" : ""}><span>3. السماح لعضو المكتب بالتصويت بصفته وكيلاً في الحالات التي يُستثنى فيها من التصويت</span></label>
      </div>
    </div>`;
  }

  function readExecutiveVotePolicy() {
    const policy = {};
    for (const type of ["AGO", "AGEx"]) {
      const read = key => [...new Set(U.$(`exec_${key}_${type}`).value.split(/\r?\n/).map(S.agendaPolicyKey).filter(Boolean))];
      const allowTitles = read("allow"), denyTitles = read("deny");
      if (allowTitles.some(title => denyTitles.includes(title))) throw new Error("لا يجوز السماح والمنع للبند نفسه في النوع نفسه.");
      if (allowTitles.length > 100 || denyTitles.length > 100 || [...allowTitles,...denyTitles].some(title => title.length > 250)) throw new Error("الحد الأقصى 100 بند لكل قائمة و250 حرفًا لعنوان البند.");
      policy[type] = {defaultAllowed: U.$(`exec_default_${type}`).value === "allow", allowTitles, denyTitles};
    }
    return policy;
  }

  function renderGeneralSettingsTab(s) {
    return `
      <div class="panel">
        <h3>نماذج التجربة</h3>
        <div class="alert alert-info">${window.state.meta.demoEmpty?"لا يوجد نموذج نشط":U.esc(window.state.meta.demoModelLabel||"نموذج نشط")} · عند التبديل تُحفظ حالة النموذج السابق في هذا المتصفح. تصفير النموذج المختار لا يصفّر بقية النماذج المحفوظة.</div>
        <div class="toolbar">
          <button type="button" class="btn" onclick="AT_ADMIN_PAGES.openTestReport()">سجل نتائج التجربة</button>
          ${window.AT_DEMO.allowed()?`<button type="button" class="btn btn-primary" onclick="AT_FLOWS.installDemoModel()">اختيار نموذج أو تصفيره</button>
          ${window.state.meta.previousModel ? `<button type="button" class="btn" onclick="AT_FLOWS.restorePreviousModel()">استعادة النسخة السابقة</button>` : ""}
          <button type="button" class="btn btn-danger" onclick="AT_FLOWS.installDemoModel(true)" ${window.state.meta.demoEmpty?"disabled":""}>تصفير البيئة وتركها فارغة</button>`:""}
        </div>
        <details style="margin-top:12px">
          <summary>دليل الحالات والنطاق الجغرافي</summary>
          <div class="table-wrap"><table><thead><tr><th>النموذج</th><th>الولايات</th><th>الجمعيات</th><th>الحالات في أم البواقي</th></tr></thead><tbody>
          ${Object.values(window.AT_SEED.DEMO_MODELS).map(m=>`<tr><td><b>${U.esc(m.label)}</b><div class="small muted">${U.esc(m.description)}</div></td><td>${m.wilayaLimit}</td><td>${m.clubCount}</td><td>${m.cases.map(k=>U.esc(window.AT_SEED.CASES[k].title)).join(" • ")}</td></tr>`).join("")}
          </tbody></table></div>
        </details>
      </div>
      <div class="panel">
        ${window.currentUser?.role==="ADMIN-ALL"?`<h3>المحادثات الإدارية</h3>
        <label class="doc-check-item"><input type="checkbox" id="set_officeDiagnostics" ${s.officeChatDiagnostics===true?"checked":""}
          onchange="AT_ADMIN_PAGES.setOfficeDiagnostics(this)">إظهار زر تشخيص الاتصال للمكاتب الإدارية في جميع الولايات</label>
        <p class="small muted">يُحفظ هذا الخيار مباشرة. لا تُحفظ تفاصيل الاتصال في السجل الرقمي.</p><br>`:""}
        <h3>الإعدادات العامة والقيود القانونية القابلة للتعديل</h3>
        <form onsubmit="AT_ADMIN_PAGES.saveGeneralSettings(event)">
          <div class="grid2">
            <div class="form-group">
              <label class="form-label" for="set_qNum">بسط النصاب القانوني</label>
              <input class="form-input" type="number" min="1" id="set_qNum" value="${U.esc(s.quorumNumerator)}">
            </div>
            <div class="form-group">
              <label class="form-label" for="set_qDen">مقام النصاب القانوني (الافتراضي 2/3)</label>
              <input class="form-input" type="number" min="1" id="set_qDen" value="${U.esc(s.quorumDenominator)}">
            </div>
            <label class="doc-check-item"><input id="set_unpaidAttendance" type="checkbox" ${s.allowUnpaidAttendance !== false ? "checked" : ""}>السماح للأعضاء غير المسددين بحضور أشغال الجمعية العامة</label>
            <div class="form-group">
              <label class="form-label" for="set_minVisa">الحد الأدنى لطول مرجع تأشيرة المفتشية</label>
              <input class="form-input" type="number" min="1" max="20" id="set_minVisa" value="${U.esc(s.minVisaLength)}">
            </div>
            <div class="form-group">
              <label class="form-label" for="set_maxKB">الحد الأقصى لحجم المرفق في Drive (كيلوبايت)</label>
              <input class="form-input" type="number" min="50" max="5120" id="set_maxKB" value="${U.esc(s.maxFileKB)}">
            </div>
            <div class="form-group">
              <label class="form-label" for="set_syncMode">نمط المزامنة مع Firebase Realtime DB</label>
              <select class="form-input" id="set_syncMode">
                <option value="realtime" ${s.syncMode === "realtime" ? "selected" : ""}>مزامنة لحظية فورية (onValue)</option>
                <option value="session" ${s.syncMode === "session" ? "selected" : ""}>تجميع الجلسة ومزامنة عند الطلب/الخروج</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="set_extW">تغطية الولايات</label>
              <select class="form-input" id="set_extW">
                <option value="true" ${s.enableExtendedWilayas ? "selected" : ""}>كل الولايات المعتمدة + المستحدثة (69)</option>
                <option value="false" ${!s.enableExtendedWilayas ? "selected" : ""}>الولايات الـ 58 فقط</option>
              </select>
            </div>
          </div>
          <div class="doc-check-list">
            <label class="doc-check-item"><input type="checkbox" id="set_reason" ${s.enforceReasonRequired ? "checked" : ""}><span>إلزامية التعليل الكتابي (إضافة/شطب عضو، رفض، حذف)</span></label>
            <label class="doc-check-item"><input type="checkbox" id="set_ageLock" ${s.enforceAgeAppealLock ? "checked" : ""}><span>القفل التلقائي للانتخابية (AGE) عند وجود طعن معلق</span></label>
          </div>
          ${renderExecutiveVotePolicy(s)}
          ${renderProxyPolicySettings(s)}
          <div class="modal-actions">
            <button class="btn btn-primary" type="submit"><i class="fas fa-save"></i> حفظ الإعدادات وتطبيقها</button>
          </div>
        </form>
      </div>
    `;
  }

  async function openTestReport(){
    if(!P.hasPerm("settings.manage"))return window.UI.toast("غير مخوّل.", "err");
    if(window.state.meta.demoEmpty)return window.UI.toast("لا يوجد نموذج نشط.","warn");
    const models=window.AT_SEED.DEMO_MODELS, id=window.state.meta?.demoModelId||window.state.meta?.demoModel||"MODEL_13";
    const model=models[id]||models.MODEL_13;
    const key="ATDZ_Q3_TEST_REPORT_"+(models[id]?id:"MODEL_13");
    let old={};try{old=JSON.parse(localStorage.getItem(key)||"{}")||{};}catch{}
    const options=[["PENDING","لم يُختبر"],["PASS","نجح — تحقق يدوي"],["FAIL","تعثر — تحقق يدوي"],["RETEST","يحتاج إعادة الاختبار"],["NA","غير منطبق"]];
    const queue=window.AT_SYNC?.getDataSyncQueue?.()||[], notices=window.AT_SYNC?.getNoticeQueue?.()||[];
    const rows=window.state.associations.filter(a=>a.wilaya==="04" && a.modelCase);
    const cases=model.cases.filter(c=>!rows.length || rows.some(a=>a.modelCase===c));
    const caseLabel=c=>{
      const club=rows.find(a=>a.modelCase===c);
      const d=club && window.state.dossiers.find(d=>d.assocId===club.id && (d.repId || d.practiceMemberId));
      return [club?.name||"غير منشأة في هذه النسخة",window.AT_SEED.CASES[c].title,window.AT_SEED.expected[c],d?.repSession?"تكليف مهيأ • "+d.repName:d?.repId&&!d.submittedAt?"في انتظار تحديد الموعد • "+d.repName:"",d?.practiceMemberId?d.members.find(m=>m.mailId===d.practiceMemberId)?.name:""].filter(Boolean).join(" • ");
    };
    const v=await window.UI.formModal({title:"سجل نتائج التجربة — "+model.label,wide:true,ok:"حفظ التقرير محليًا",desc:"لا يتم إعلان النجاح تلقائيًا. سجّل النتيجة بعد تنفيذ الحالة والتحقق منها فعليًا. لا يُرفع هذا التقرير إلى Firebase.",
      alertHtml:`<div class="alert alert-info">لقطة حية لطابور العمليات: ${queue.length} عملية بيانات/ملف، ${notices.length} إشعار بريد غير مرسل. حالة الاتصال: ${U.esc(U.$("cloudStatus")?.textContent||"غير معروفة")}</div>`,
      fields:[...cases.map(c=>({id:c,label:caseLabel(c),type:"select",options,value:old.results?.[c]||"PENDING"})),{id:"notes",label:"ملاحظات وأسباب الأخطاء (دون بيانات شخصية)",type:"textarea",value:old.notes||""}]});
    if(!v)return;
    const results=Object.fromEntries(cases.map(c=>[c,v[c]||"PENDING"]));
    try{localStorage.setItem(key,JSON.stringify({results,notes:v.notes,updatedAt:new Date().toISOString(),queueCount:queue.length,noticeCount:notices.length}));}catch{return window.UI.toast("تعذر حفظ سجل الاختبار.", "err");}
    window.UI.toast("تم حفظ سجل الاختبار: "+Object.values(results).filter(x=>x==="PASS").length+" ناجح، "+Object.values(results).filter(x=>x==="FAIL").length+" متعثر، "+Object.values(results).filter(x=>x==="RETEST").length+" لإعادة الاختبار، "+Object.values(results).filter(x=>x==="PENDING").length+" لم يُختبر.", "ok");
  }

  function renderPermissionsTab() {
    const matrix = P.getPermissionsMatrix();
    const editableRoles = ["MJS-MINISTER", "MJS-ADMIN", "DJS-DIRECTOR", "DJS-BUREAU", "INSPECTION"];
    const rows = P.PERMISSION_CATALOG.map(p => {
      const allowed = matrix[p.key] || [];
      const cells = editableRoles.map(r => {
        const isRoBlocked = window.AT_CONST.ROLES[r]?.readOnly && !p.key.endsWith(".view") && p.key !== "logs.sensitive";
        const checked = allowed.includes(r);
        return `<td>
          <input type="checkbox" class="perm-chk" aria-label="${U.esc(p.label)} — ${U.esc(r)}" data-perm="${U.esc(p.key)}" data-role="${U.esc(r)}" ${checked ? "checked" : ""} ${isRoBlocked ? "disabled title='دور الوزير للقراءة والرقابة فقط'" : ""}>
        </td>`;
      }).join("");
      return `<tr><td><b>${U.esc(p.label)}</b><div class="small muted">${U.esc(p.group)} • <code>${U.esc(p.key)}</code></div></td>${cells}</tr>`;
    });

    return `
      <div class="panel">
        <h3>صلاحيات الأدوار</h3>
        <div class="toolbar">
          <button type="button" class="btn btn-primary" onclick="AT_ADMIN_PAGES.savePermissionsMatrix()"><i class="fas fa-save"></i> حفظ الصلاحيات</button>
          <button type="button" class="btn btn-warn" onclick="AT_ADMIN_PAGES.resetPermissionsMatrix()"><i class="fas fa-rotate-left"></i> استعادة الصلاحيات الافتراضية</button>
        </div>
        <div class="table-wrap">
          <table class="perm-matrix">
            <thead>
              <tr>
                <th>الصلاحية / العملية</th>
                ${editableRoles.map(r => `<th>${U.esc(window.AT_CONST.ROLES[r].label.split("(")[0].trim())}<div class="small muted ltr">${U.esc(r)}</div></th>`).join("")}
              </tr>
            </thead>
            <tbody>${rows.join("")}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderBridgeTab(s) {
    const gh = /github\.io$/.test(location.hostname);
    const d = window.state.sessionDirty || S.emptyDirty();
    const qCount = Number(d.count || 0) + window.AT_SYNC.getDataSyncQueue().length;
    const projectId = s.firebaseProjectId || window.AT_CONFIG?.firebase?.projectId || DEFAULT_FB_PROJECT_ID;
    const authDomain = s.firebaseAuthDomain || window.AT_CONFIG?.firebase?.authDomain || DEFAULT_FB_AUTH_DOMAIN;
    const dbUrl = s.firebaseDatabaseURL || window.AT_CONFIG?.firebase?.databaseURL || DEFAULT_FB_DB_URL;
    const centralEmail = s.centralEmail || window.AT_CONFIG?.centralEmail || DEFAULT_CENTRAL_EMAIL;
    const driveSyncUrl = s.driveSyncUrl || window.AT_CONFIG?.driveSyncUrl || "";

    return `
      <div class="cards">
        <div class="stat"><b>${window.FB ? "متصل" : "محلي"}</b><span>Realtime Database (${U.esc(projectId)})</span></div>
        <div class="stat blue"><b>${gh ? "منشور" : "محلي"}</b><span>GitHub Pages (${U.esc(location.hostname || "localhost")})</span></div>
        <div class="stat warn"><b style="font-size:15px" class="ltr">${U.esc(centralEmail)}</b><span>البريد المركزي</span></div>
        <button type="button" class="stat clickable ${qCount ? "warn" : ""}" onclick="AT_SYNC.openSyncQueueModal()"><b>${qCount}</b><span>في الطابور • آخر مزامنة: ${U.esc(window.AT_SYNC.getLastSyncTime() || "عند الفتح")}</span></button>
      </div>
      <div class="panel">
        <h3>إعدادات جسر البريد (Google Apps Script) وFirebase Realtime DB</h3>
        <form onsubmit="AT_ADMIN_PAGES.saveBridgeSettings(event)">
          <div class="grid2">
            <p class="small muted grid-span-2">سجّل الدخول بحساب Google المصرّح له على هذا الموقع. يستعيد الجسر الجلسة تلقائيًا عند تبديل النماذج وفق صلاحيات الحساب.</p>
            <div class="form-group grid-span-2">
              <label class="form-label" for="set_driveSyncUrl">رابط النسخ الاحتياطي المقيّد بحساب المالك (Apps Script)</label>
              <input class="form-input ltr" id="set_driveSyncUrl" type="url" value="${U.esc(driveSyncUrl)}" placeholder="https://script.google.com/macros/s/.../exec">
              <div class="small muted">يُضبط بعد نشر مشروع DriveSync منفصلاً مع السماح لحساب المالك فقط.</div>
            </div>
            <div class="form-group">
              <label class="form-label" for="set_centralEmail">البريد الإلكتروني المركزي</label>
              <input class="form-input ltr" type="email" readonly id="set_centralEmail" value="${U.esc(centralEmail)}">
            </div>
            <div class="form-group">
              <label class="form-label" for="set_mailMode">وجهة بريد الملفات</label>
              <select class="form-input" id="set_mailMode" disabled><option value="central">مركزي للمصالح • مسجّل للجمعيات والأعضاء والممثلين</option></select>
            </div>
            <div class="form-group">
              <label class="form-label" for="set_fbProject">معرّف مشروع Firebase (Project ID)</label>
              <input class="form-input ltr" id="set_fbProject" readonly value="${U.esc(projectId)}">
            </div>
            <div class="form-group">
              <label class="form-label" for="set_fbDomain">نطاق المصادقة (Auth Domain)</label>
              <input class="form-input ltr" id="set_fbDomain" readonly value="${U.esc(authDomain)}">
            </div>
            <div class="form-group grid-span-2">
              <label class="form-label" for="set_fbDbUrl">عنوان قاعدة البيانات اللحظية (Database URL)</label>
              <input class="form-input ltr" id="set_fbDbUrl" readonly value="${U.esc(dbUrl)}">
            </div>
          </div>
          <div class="toolbar">
            <button class="btn btn-primary" type="submit"><i class="fas fa-save"></i> حفظ إعدادات الربط</button>
            <button class="btn" type="button" onclick="AT_ADMIN_PAGES.configureNoticeRouting()">إدارة بريد إشعارات المصالح</button>
            <button class="btn btn-blue" type="button" onclick="AT_ADMIN_PAGES.pingBridge()"><i class="fas fa-plug"></i> اختبار الجسر (Ping)</button>
            <button class="btn btn-blue" type="button" onclick="AT_DRIVE_SYNC.pushBackup()" ${driveSyncUrl ? "" : "disabled"}><i class="fas fa-cloud-arrow-up"></i> نسخ احتياطي إلى Drive</button>
            <button class="btn" type="button" onclick="AT_DRIVE_SYNC.downloadBackup()" ${driveSyncUrl ? "" : "disabled"}><i class="fas fa-download"></i> تنزيل نسخة Drive</button>
            <button class="btn btn-blue" type="button" onclick="AT_SYNC.pullFromCloudOnStartup()"><i class="fas fa-cloud-arrow-down"></i> سحب من السحابة</button>
            <button class="btn" type="button" onclick="AT_SYNC.flushSessionChanges(true)"><i class="fas fa-cloud-arrow-up"></i> مزامنة شاملة</button>
            <button class="btn btn-warn" type="button" onclick="AT_SYNC.openSyncQueueModal()"><i class="fas fa-list-check"></i> طابور المزامنة</button>
          </div>
        </form>
      </div>
    `;
  }

  const PAGES = {
    entities() {
      const canManage = P.hasPerm("entities.manage");
      const hideCodes = true;
      const rows = window.App.vis(window.state.entities).map(e => `<tr>
        <td><b>${U.esc(U.entityLabel(e.type, e.wilaya))}</b></td>
        <td class="ltr small">${U.esc(e.notificationEmail || DEFAULT_CENTRAL_EMAIL)}<div dir="rtl">${e.notificationEmail?"مخصّص":"مركزي"}</div></td>
        ${hideCodes ? `<td>${U.badge("مخفي", "gray")}</td>` : `<td class="ltr"><code>${U.esc(e.code)}</code></td>`}
        <td>${U.badge(e.active === false ? "موقوف" : "نشط", e.active === false ? "danger" : "ok")}</td>
        <td>${canManage ? `<div class="row-actions">
          <button type="button" class="btn btn-sm" onclick="AT_FLOWS.toggleEntity('${U.esc(e.id)}')">${e.active === false ? "تفعيل" : "إيقاف"}</button>
          <button type="button" class="btn btn-sm btn-blue" onclick="AT_FLOWS.regenEntity('${U.esc(e.id)}')">رمز جديد</button>
          <button type="button" class="btn btn-sm" onclick="AT_FLOWS.editRegisteredEmail('entity','${U.esc(e.id)}')">بريد الإشعارات</button>
        </div>` : ""}</td>
      </tr>`);

      const dirRows = window.App.vis(window.state.directorates).map(d => {
        const a = window.state.associations.filter(x => x.wilaya === d.wilaya).length;
        const h = window.state.archive.filter(x => x.wilaya === d.wilaya).length;
        return `<tr><td>${U.esc(U.wName(d.wilaya))}</td><td>${a}</td><td>${h}</td><td>${a ? Math.round((h / a) * 100) : 0}%</td></tr>`;
      });

      return window.UI.head(
        "المديريات والجهات المسجّلة",
        "",
        canManage ? `<button type="button" class="btn btn-primary" onclick="AT_FLOWS.registerEntity()"><i class="fas fa-plus"></i> إنشاء جهة وحساب</button>` : ""
      )
      + `<div class="alert alert-info">البريد المعتمد للإرسال: <b class="ltr">${U.esc(M.effectiveMail({ email: "" }))}</b> (${P.getSettings().mailMode === "central" ? "بريد مركزي" : "بريد لكل جهة"})</div>`
      + `<div class="panel">${window.UI.table(["الجهة", "بريد الإشعارات", "رمز الدخول", "الحالة", "إجراءات"], rows)}</div>`
      + `<div class="panel"><h3>التغطية الوطنية للمديريات</h3>${window.UI.table(["الولاية", "الجمعيات", "محاضر مؤرشفة", "نسبة الإنجاز"], dirRows)}</div>`;
    },

    conflicts() {
      const conflicts = S.detectNinConflicts();
      return window.UI.head(
        "تعدد العهدات",
        "",
        `<button type="button" class="btn" onclick="window.print()"><i class="fas fa-print"></i> طباعة التقرير</button>`
      )
      + (conflicts.length
        ? conflicts.map(c => `
          <div class="conflict-card">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
              <span><i class="fas fa-triangle-exclamation" style="color:var(--danger)"></i> <b>${U.esc(c.personName)}</b> — رقم التعريف الوطني: <code class="ltr">${U.esc(U.maskNin(c.nin))}</code></span>
              ${U.badge(`تعدد عهدات (${c.count} جمعيات)`, "danger")}
            </div>
            ${window.UI.table(["الجمعية", "الولاية", "مصدر الرصد"], c.entries.map(e => `<tr><td><b>${U.esc(e.assocName)}</b></td><td>${U.esc(U.wName(e.wilaya))}</td><td>${U.esc(e.source)}</td></tr>`))}
          </div>
        `).join("")
        : `<div class="panel"><div class="alert alert-ok"><i class="fas fa-circle-check"></i> لم يتم رصد أي حالة تعدد عهدات حالياً عبر الوطن.</div></div>`);
    },

    reports() {
      const ds = window.App.vis(window.state.directorates);
      const rows = ds.map(d => {
        const assocs = window.state.associations.filter(x => x.wilaya === d.wilaya);
        const dossiers = window.state.dossiers.filter(x => x.wilaya === d.wilaya);
        const quorumOk = dossiers.filter(x => {
          const q = S.calculateQuorum(x);
          return q.paidVotingCount >= q.quorumRequired && q.quorumRequired > 0;
        }).length;
        const arc = window.state.archive.filter(x => x.wilaya === d.wilaya).length;
        const pendingApp = window.state.appeals.filter(x => x.wilaya === d.wilaya && x.status === "PENDING").length;
        const files = window.state.files.filter(x => x.wilaya === d.wilaya).length;
        const qPct = dossiers.length ? Math.round((quorumOk / dossiers.length) * 100) : 0;
        const aPct = assocs.length ? Math.round((arc / assocs.length) * 100) : 0;
        return `<tr>
          <td><b>${U.esc(U.wName(d.wilaya))}</b></td>
          <td>${assocs.length}</td>
          <td>${quorumOk}/${dossiers.length} (${qPct}%)</td>
          <td>${arc} (${aPct}%)</td>
          <td>${pendingApp}</td>
          <td>${files}</td>
        </tr>`;
      });

      return window.UI.head(
        "التقارير والمؤشرات",
        "",
        `<button type="button" class="btn" onclick="window.print()"><i class="fas fa-print"></i> طباعة التقرير</button>`
      )
      + `<div class="panel"><h3>نسبة المحاضر المعتمدة حسب الولاية</h3><div class="chart-box"><canvas id="c3"></canvas></div></div>
         <div class="panel">${window.UI.table(["الولاية", "الجمعيات", "اكتمال النصاب", "المحاضر المعتمدة", "طعون عالقة", "الملفات"], rows)}</div>`;
    },

    logs() {
      const canFilterSensitive = P.hasPerm("logs.sensitive");
      let list = window.state.auditLogs.filter(l => window.App.isNat() || l.wilaya === window.currentUser.wilaya);
      if (logsSensitiveOnly) list = list.filter(l => l.sensitive || window.AT_CONST.SENSITIVE_ACTIONS.includes(l.action));

      const drawLog = l => {
        const isSens = l.sensitive || window.AT_CONST.SENSITIVE_ACTIONS.includes(l.action);
        return `<tr class="${isSens ? "row-sensitive" : ""}">
          <td class="small">${U.esc(l.timestamp)}</td>
          <td>${U.esc(U.wName(l.wilaya))}</td>
          <td>${U.esc(l.actor)}</td>
          <td><b>${U.esc(l.action)}</b> ${isSens ? U.badge("عملية حساسة", "danger") : ""}</td>
          <td>${U.esc(U.maskSensitiveText(l.details))}${comparison(l)}</td>
        </tr>`;
      };
      const rows=window.AT_GRID?window.AT_GRID.rows("logs",list,drawLog,{size:50}):list.map(drawLog);

      return window.UI.head(
        "سجل العمليات",
        "",
        `${canFilterSensitive ? `<button type="button" class="btn ${logsSensitiveOnly ? "btn-danger" : ""}" aria-pressed="${logsSensitiveOnly}" onclick="AT_ADMIN_PAGES.toggleSensitiveLogs()"><i class="fas fa-shield-halved"></i> ${logsSensitiveOnly ? "عرض كل السجلات" : "العمليات الحساسة فقط"}</button>` : ""}
         <button type="button" class="btn" onclick="AT_ADMIN_PAGES.exportLogs()"><i class="fas fa-download"></i> تصدير CSV</button>
         <button type="button" class="btn" onclick="window.print()"><i class="fas fa-print"></i> طباعة</button>`
      ) + watch() + `<div class="panel">${window.UI.table(["الوقت", "الولاية", "المنفّذ", "الإجراء", "التفاصيل والتعليل"], rows, "لا توجد سجلات مطابقة.")}</div>`;
    },

    settings() {
      if (!P.hasPerm("settings.manage")) {
        return window.UI.head("الإعدادات") + `<div class="alert alert-danger">هذه الصفحة مخصصة للإدارة المركزية فقط.</div>`;
      }
      const s = P.getSettings();
      const canCheck = window.AT_HEALTH?.allowed();
      if(settingsTab==="health"&&!canCheck)settingsTab="general";
      const tabsHtml = `
        <div class="tabs" role="tablist" aria-label="تبويبات الإعدادات">
          <button type="button" role="tab" aria-selected="${settingsTab === "general"}" class="tab-btn ${settingsTab === "general" ? "active" : ""}" onclick="AT_ADMIN_PAGES.setSettingsTab('general')"><i class="fas fa-sliders"></i> الإعدادات والضوابط القانونية</button>
          <button type="button" role="tab" aria-selected="${settingsTab === "permissions"}" class="tab-btn ${settingsTab === "permissions" ? "active" : ""}" onclick="AT_ADMIN_PAGES.setSettingsTab('permissions')"><i class="fas fa-user-shield"></i> مصفوفة الصلاحيات</button>
          <button type="button" role="tab" aria-selected="${settingsTab === "bridge"}" class="tab-btn ${settingsTab === "bridge" ? "active" : ""}" onclick="AT_ADMIN_PAGES.setSettingsTab('bridge')"><i class="fas fa-plug"></i> الربط (Firebase / البريد / GitHub)</button>
          ${canCheck?`<button type="button" role="tab" aria-selected="${settingsTab==="health"}" class="tab-btn ${settingsTab==="health"?"active":""}" onclick="AT_ADMIN_PAGES.setSettingsTab('health')">تشخيص الخدمات والربط</button>`:""}
        </div>
      `;

      const contentHtml = settingsTab === "general"
        ? renderGeneralSettingsTab(s)
        : settingsTab === "permissions"
          ? renderPermissionsTab()
          : settingsTab==="health" && canCheck ? window.AT_HEALTH.render() : renderBridgeTab(s);

      return window.UI.head("الإعدادات والصلاحيات والربط", "") + tabsHtml + contentHtml;
    }
  };

  async function applySettings(commit,permissionsChanged){
    try{
      await commit({wilaya:"00",governance:true,audit:true,permissionsChanged});
      return true;
    }catch(err){
      if(!["LOCAL_SAVE_FAILED","SESSION_CHANGED","SESSION_SAVED","DECISION_BUSY"].includes(err.message))throw err;
      window.UI.toast("تعذر تأكيد حفظ الإعدادات. راجع التخزين والجلسة.","warn");
      return false;
    }
  }

  async function setOfficeDiagnostics(input){
    if(window.currentUser?.role!=="ADMIN-ALL"||!P.hasPerm("settings.manage"))return;
    const settings=window.state.settings,enabled=input.checked===true;
    if((settings.officeChatDiagnostics===true)===enabled)return;

    const before={...settings};
    if(S.savingDecision?.())return window.UI.toast("انتظر تأكيد حفظ القرار الجاري.","warn");
    const commitSettings=S.decision?.(window.state.settings) || S.saveState;
    input.disabled=true;
    settings.officeChatDiagnostics=enabled;
    try{
      S.logAudit("تعديل الإعدادات",(enabled?"إظهار":"حجب")+" زر تشخيص المحادثات",null,null,S.diff(before,settings));
      if(!await applySettings(commitSettings,false)){input.checked=before.officeChatDiagnostics===true;return;}
    }catch{
      window.UI.toast("تعذّر تأكيد حفظ إعداد تشخيص المحادثات. راجع المزامنة.","err");
    }finally{input.disabled=false}
  }

  async function saveGeneralSettings(e) {
    e.preventDefault();
    if (!P.hasPerm("settings.manage")) return window.UI.toast("غير مخوّل لتعديل الإعدادات.", "err");
    let executiveVotePolicy;
    try { executiveVotePolicy = readExecutiveVotePolicy(); }
    catch (error) { return window.UI.toast(error.message, "err"); }
    const s = window.state.settings;
    if(S.savingDecision?.())return window.UI.toast("انتظر تأكيد حفظ القرار الجاري.","warn");
    const commitSettings=S.decision?.(window.state.settings) || S.saveState;
    const priorSettings={...s};
    s.allowUnpaidAttendance = U.$("set_unpaidAttendance").checked;
    s.executiveVotePolicy = executiveVotePolicy;
    s.quorumNumerator = Math.max(1, Number(U.$("set_qNum").value || 2));
    s.quorumDenominator = Math.max(1, Number(U.$("set_qDen").value || 3));
    s.minVisaLength = Math.max(1, Number(U.$("set_minVisa").value || 3));
    s.maxFileKB = Math.max(50, Number(U.$("set_maxKB").value || 700));
    s.syncMode = U.$("set_syncMode").value;
    s.enableExtendedWilayas = U.$("set_extW").value === "true";
    s.enforceReasonRequired = Boolean(U.$("set_reason").checked);
    s.enforceAgeAppealLock = Boolean(U.$("set_ageLock").checked);
    s.allowProxies = Boolean(U.$("set_allowProxies")?.checked);
    s.proxyLimit = Math.max(1, Math.floor(Number(U.$("set_proxyLimit")?.value || 1)));
    s.proxyVoteTypes = Array.from(document.querySelectorAll(".set-proxy-vote-type:checked")).map(el => el.value);
    s.allowExecutiveProxyVote = Boolean(U.$("set_allowExecProxyVote")?.checked);





    S.logAudit("تعديل الإعدادات", `النصاب: ${s.quorumNumerator}/${s.quorumDenominator} | المزامنة: ${s.syncMode} | الحد: ${s.maxFileKB}KB | الوكالات: ${s.allowProxies ? `مسموحة (حد ${s.proxyLimit}، تصويت: ${s.proxyVoteTypes.join(",") || "لا"}، وكيل مكتب: ${s.allowExecutiveProxyVote ? "نعم" : "لا"})` : "ممنوعة"} | قاعدة تصويت المكتب: AGO=${s.executiveVotePolicy.AGO.defaultAllowed ? "سماح" : "استثناء"}؛ AGEx=${s.executiveVotePolicy.AGEx.defaultAllowed ? "سماح" : "استثناء"}`,null,null,S.diff(priorSettings,s));
    if(!await applySettings(commitSettings,false))return;
    window.App.populateWilayasDatalist();
    if (s.syncMode === "realtime") window.AT_SYNC.attachRealtimeListeners();
    else window.AT_SYNC.stopListeners();
    window.App.render();
    window.UI.toast("تم حفظ الإعدادات وتطبيقها فوراً.", "ok");
  }

  async function savePermissionsMatrix() {
    const next = {};
    P.PERMISSION_CATALOG.forEach(p => { next[p.key] = ["ADMIN-ALL"]; });
    document.querySelectorAll(".perm-chk:checked").forEach(el => {
      const perm = el.dataset.perm;
      const role = el.dataset.role;
      if (next[perm] && !next[perm].includes(role)) next[perm].push(role);
    });
    const priorMatrix=P.getPermissionsMatrix();
    if(S.savingDecision?.())return window.UI.toast("انتظر تأكيد حفظ القرار الجاري.","warn");
    const commitSettings=S.decision?.(window.state.settings) || S.saveState;
    window.state.permissions = next;
    S.logAudit("تعديل الصلاحيات", "تحديث مصفوفة الصلاحيات الديناميكية من لوحة الإدارة المركزية",null,null,S.diff(priorMatrix,P.getPermissionsMatrix(),true));
    if(!await applySettings(commitSettings,true))return;
    window.App.render();
    window.UI.toast("تم حفظ الصلاحيات ومزامنتها.", "ok");
  }

  async function resetPermissionsMatrix() {
    if (!confirm("استعادة مصفوفة الصلاحيات القانونية الافتراضية؟")) return;
    const priorMatrix=P.getPermissionsMatrix();
    if(S.savingDecision?.())return window.UI.toast("انتظر تأكيد حفظ القرار الجاري.","warn");
    const commitSettings=S.decision?.(window.state.settings) || S.saveState;
    window.state.permissions = P.cloneDefaults();
    S.logAudit("تعديل الصلاحيات", "استعادة مصفوفة الصلاحيات الافتراضية",null,null,S.diff(priorMatrix,P.getPermissionsMatrix(),true));
    if(!await applySettings(commitSettings,true))return;
    window.App.render();
    window.UI.toast("تمت استعادة الصلاحيات الافتراضية.", "ok");
  }

  async function saveBridgeSettings(e) {
    e.preventDefault();
    const s = window.state.settings;
    const priorSettings={...s};
    if(!P.hasPerm("settings.manage"))return;
    if(S.savingDecision?.())return window.UI.toast("انتظر تأكيد حفظ القرار الجاري.","warn");
    const commitSettings=S.decision?.(window.state.settings) || S.saveState;
    s.driveSyncUrl = U.$("set_driveSyncUrl").value.trim();
    s.centralEmail = U.$("set_centralEmail").value.trim() || DEFAULT_CENTRAL_EMAIL;
    s.mailMode = U.$("set_mailMode").value;
    Object.assign(s, P.getSettings(s));

    S.logAudit("تعديل الإعدادات", `تحديث إعدادات الربط (${s.mailMode} — ${s.firebaseDatabaseURL})`,null,null,S.diff(priorSettings,s));
    if(!await applySettings(commitSettings,false))return;
    window.AT_CONFIG.centralEmail = s.centralEmail;
    window.App.render();
    window.UI.toast("تم حفظ إعدادات الربط.", "ok");
  }

  async function pingBridge() {
    try {
      const j = await M.bridgeGet({ action: "ping" });
      window.UI.toast(j.ok ? `الجسر يعمل بنجاح — الوسم: ${j.processedLabel || "ATDZ_PROCESSED"} | البريد: ${j.central || "؟"}` : "الجسر رفض الطلب (تحقق من المفتاح).", j.ok ? "ok" : "err");
    } catch {
      window.UI.toast("تعذّر الوصول إلى الجسر. تحقق من رابط النشر في Apps Script.", "err");
    }
  }

  function configureNoticeRouting() {
    if (P.hasPerm("settings.manage")) window.App.go("entities");
  }

  async function testMail() {
    const routing = await M.getNoticeRouting();
    if (!routing.ok || routing.mode !== "demo") return window.UI.toast("اختبار التوجيه متاح في وضع التجريب.", "warn");
    const values = await window.UI.formModal({
      title: "إرسال رسالة اختبار",
      fields: [{ id: "kind", label: "بريد الفئة التجريبي", type: "select", options: [["members", "الأعضاء"], ["association", "الجمعيات"], ["inspection", "المفتشية"], ["representative", "الممثلون"], ["directorate", "المديريات"], ["central", "الإدارة المركزية"]] }]
    });
    if (!values) return;
    const result = await M.sendMail("اختبار توجيه البريد", "رسالة آلية لاختبار الإرسال من AssociaTech-DZ.", { routeKind: values.kind }, "NOTICE", { mode: "demo" });
    window.UI.toast(result.ok ? "أكّد الجسر إرسال رسالة الاختبار." : `تعذّر إرسال رسالة الاختبار (${result.error}).`, result.ok ? "ok" : "err");
  }

  function exportLogs() {
    if(!P.hasPerm("logs.view"))return;
    let scoped=window.state.auditLogs.filter(l=>window.App.isNat()||l.wilaya===window.currentUser.wilaya);
    if(logsSensitiveOnly)scoped=scoped.filter(l=>l.sensitive||window.AT_CONST.SENSITIVE_ACTIONS.includes(l.action));
    const rows=window.AT_GRID?.filtered("logs",scoped)||scoped;
    const csv = "\ufeff" + [
      "الوقت,الولاية,المنفذ,الإجراء,حساس,التفاصيل,الحقول,قبل,بعد",
      ...rows.map(l => [l.timestamp, l.wilaya, l.actor, l.action, l.sensitive ? "نعم" : "لا", U.maskSensitiveText(l.details),...["field","before","after"].map(k=>changesFor(l).map(x=>U.maskSensitiveText(x[k])).join(" | "))].map(x => `"${String(x || "").replace(/^([=+@-])/, "'$1").replace(/"/g, '""')}"`).join(","))
    ].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `associatech-audit-${U.today()}.csv`;
    a.click();
  }

  return {
    PAGES,
    setSettingsTab: t => { settingsTab = t; window.App.render(); },
    inspectAlert,
    toggleSensitiveLogs: () => { logsSensitiveOnly = !logsSensitiveOnly; window.App.render(); },
    openTestReport,
    setOfficeDiagnostics,
    saveGeneralSettings,
    savePermissionsMatrix,
    resetPermissionsMatrix,
    saveBridgeSettings,
    pingBridge,
    testMail,
    configureNoticeRouting,
    exportLogs
  };
})();
