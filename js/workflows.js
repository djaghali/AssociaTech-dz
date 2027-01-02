/* ===================== مسارات العمل والعمليات الإدارية والرقابية ===================== */
window.AT_FLOWS = (() => {
  const U = window.AT_UTILS;
  const P = window.AT_PERMS;
  const S = window.AT_STATE;
  const M = window.AT_MAIL;
  const DEFAULT_LOCAL_KEY = "ATDZ_STATE_RTDB_V2";
  const DEFAULT_MAX_FILE_KB = 700;
  const DEFAULT_MIN_VISA_LEN = 3;
  let noticeSelection = new Set();
  let noticeSelectionAssociation = "";
  let noticeAssociationSelection = new Set();
  const busyActions = new Set();

  const findA = id => window.state?.associations?.find(a => a.id === id);
  const noticeTarget = (kind, record, extra = {}) => ({
    email: record?.email,
    routeKind: kind,
    recipient: { kind, id: record?.id, wilaya: record?.wilaya, ...extra }
  });
  const entityNoticeKind = { INSPECTION: "inspection", DIRECTORATE: "directorate", BUREAU: "bureau" };

  async function editOfficeMail(id) {
    const user=window.currentUser, office=window.state.entities.find(e=>e.id===id);
    if(!user || !office || !entityNoticeKind[office.type])return;
    const own=user.entityId===id && user.wilaya===office.wilaya &&
      user.role===({BUREAU:"DJS-BUREAU",DIRECTORATE:"DJS-DIRECTOR",INSPECTION:"INSPECTION"})[office.type];
    if(!own && !(user.role==="MJS-ADMIN" && P.hasPerm("entities.manage")))return;
    const input=await window.UI.formModal({title:"بريد إشعارات "+office.name,
      desc:"يخص الإشعارات فقط. اترك الحقل فارغًا لاستعادة البريد المركزي "+window.AT_CONFIG.centralEmail,
      fields:[{type:"email",id:"email",label:"عنوان الاستقبال",value:office.notificationEmail||""},
        {type:"checkbox",id:"reset",label:"استعادة البريد المركزي"}]});
    if(!input || user!==window.currentUser || !window.state.entities.includes(office))return;
    const email=input.reset?"":input.email.trim().toLowerCase();
    if(email && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email))return window.UI.toast("العنوان غير صالح","err");
    const auditBefore={notificationEmail:office.notificationEmail};
    office.notificationEmail=email===window.AT_CONFIG.centralEmail?"":email;
    office.notificationUpdatedAt=office.updatedAt=new Date().toISOString();
    S.logAudit("تعديل بريد إشعارات المصلحة",office.name,office.wilaya,office.notificationEmail?"عنوان مخصص":"البريد المركزي",S.diff(auditBefore,{notificationEmail:office.notificationEmail}));
    await S.saveState({wilaya:own?office.wilaya:"00",governance:true,audit:true});
    window.App.render();
    window.UI.toast("حُفظ اختيار بريد الإشعارات.","ok");
  }

  async function editRegisteredEmail(kind, id) {
    if(kind==="entity")return editOfficeMail(id);
    if(!["association","representative"].includes(kind))return;
    const list = kind === "association" ? window.state.associations
      : kind === "representative" ? window.state.representatives : window.state.entities;
    const allowed = kind === "association" ? P.hasPerm("assoc.create")
      : kind === "representative" ? (P.hasPerm("rep.register") || P.hasPerm("entities.manage"))
      : P.hasPerm("entities.manage");
    if (!allowed) return;
    const record = window.App.vis(list).find(item => item.id === id);
    if (!record) return;
    if(kind==="association" && window.AT_BOARD?.active(record) && !window.AT_BOARD.office(record,"assoc.create"))return;
    const values = await window.UI.formModal({
      title: `تعديل البريد — ${record.name || record.fullName}`,
      fields: [{ id: "email", label: "البريد الإلكتروني", type: "email", required: true, value: record.email || "" },
        ...(kind==="representative"?[{id:"phone",label:"رقم الهاتف للتواصل عند الحاجة",value:record.phone||record.mobile||""}]:[])]
    });
    if(kind==="association" && window.AT_BOARD?.active(record) && !window.AT_BOARD.office(record,"assoc.create"))return;
    if (!values || !list.includes(record) || (kind==="association" && blocked(id))) return;
    const auditBefore={email:record.email,phone:record.phone};
    if(kind==="representative"&&typeof values.phone==="string")record.phone=values.phone.trim();
    record.email = values.email.trim();
    record.mailUpdatedAt = new Date().toISOString();
    S.logAudit("تعديل بريد جهة", record.name || record.fullName, record.wilaya,null,S.diff(auditBefore,{email:record.email,phone:record.phone}));
    await S.saveState(kind === "association"
      ? { clubId: record.id, audit: true }
      : { wilaya: "00", governance: true, audit: true });
    window.App.render();
    window.UI.toast("حُفظ البريد المسجّل.", "ok");
  }

  function getSettingsSafe() {
    return P?.getSettings ? P.getSettings() : {};
  }

  const sensitiveActions=new Set(["setAssocStatus","removeMember","board","deleteAssoc","sendRepSession","approveGA","rescheduleGA",
    "postponeGA","cancelGA","sendInvites","completeSession","confirmGAAppointment","decideCand","decideAppeal",
    "confirmAccreditation","correct","approveRepresentativeRequest","rejectRepresentativeRequest","manageRepresentative"]);
  const beginDecision=(...rows)=>S.decision ? S.decision(...rows) : S.saveState;
  async function runGuarded(actionKey, fn) {
    if(S.clubRestricted())return window.UI.toast("تغيّر رمز الدخول. أعد تسجيل الدخول بالرمز الحالي.","warn");
    if (busyActions.has(actionKey)) {
      window.UI?.toast?.("العملية قيد التنفيذ والمزامنة بالفعل، يرجى الانتظار…", "warn");
      return;
    }
    busyActions.add(actionKey);
    try {
      if(sensitiveActions.has(actionKey.split(":")[0]) && S.decision){
        const actor=window.currentUser,state=window.state;
        if(S.savingDecision())throw Error("DECISION_BUSY");
        if(!await S.persistLocal())throw Error("LOCAL_SAVE_FAILED");
        if(actor!==window.currentUser || state!==window.state || S.clubRestricted())return;
      }
      return await fn();
    } catch(err){
      if(err.message==="DECISION_BUSY")return window.UI.toast("يرجى انتظار تأكيد حفظ القرار الجاري.","warn");
      if(err.message==="LOCAL_SAVE_FAILED"){
        window.UI.toast("توقفت العملية. تعذّر الحفظ على الجهاز. حرّر مساحة ثم أعد المحاولة.","err");
        return false;
      }
      if(["SESSION_CHANGED","SESSION_SAVED"].includes(err.message))return false;
      throw err;
    } finally {
      busyActions.delete(actionKey);
    }
  }

  /* ------------ 1. إدارة الجمعيات ------------ */
  async function createAssoc() {
    return runGuarded("createAssoc", async () => {
      if (!P.hasPerm("assoc.create")) return window.UI.toast("غير مخوّل لإنشاء جمعية.", "err");
      const isNat = window.App.isNat();
      const v = await window.UI.formModal({
        title: "تسجيل جمعية رياضية جديدة",
        ok: "تسجيل وتوليد الرمز",
        fields: [
          { id: "name", label: "اسم الجمعية", required: true },
          { id: "w", label: "الولاية", type: "select", options: U.getWilayasList().map(w => [w.slice(0, 2), w]), required: true, value: isNat ? "" : U.wCode(window.currentUser.wilaya) },
          { id: "level", label: "الصفة / المستوى", type: "select", options: [["بلدية", "بلدية"], ["ولائية", "ولائية"], ["رابطة", "رابطة"]] },
          { id: "acc", label: "رقم الاعتماد", required: true },
          { id: "email", label: "البريد الإلكتروني للجمعية", type: "email", required: true }
        ]
      });
      if (!v) return;

      const w = isNat ? U.wCode(v.w) : window.currentUser.wilaya;
      const n = window.state.associations.filter(a => a.wilaya === w).length + 1;
      const id = `club-${w}-${String(n).padStart(2, "0")}-${Math.random().toString(36).slice(2, 4)}`;
      const code = U.genCode(`CLB${w}`);

      const association = {
        id, wilaya: w, name: v.name, level: v.level, accreditation: v.acc,
        accessCode: code, email: v.email, status: "نشطة", members: [], registerEstablished: true, driveAttachments: []
      };
      window.state.associations.push(association);
      window.state.accounts.push({
        username: id, code, role: "CLUB", wilaya: w, name: `جمعية ${v.name}`, assocId: id
      });

      S.logAudit("تسجيل جمعية", `${v.name} (${U.wName(w)})`, w);
      await S.saveState({ clubId: id, wilaya: w, governance: true, audit: true });
      const delivery = await M.sendMail("تسجيل جمعيتكم في AssociaTech-DZ", `الجمعية: ${v.name}\nرمز الدخول السري: ${code}`, noticeTarget("association", association), "ENTITY_REGISTERED");
      window.App.render();
      window.UI.openModal(
        "تم تسجيل الجمعية بنجاح",
        `<div class="alert ${delivery.ok ? "alert-ok" : "alert-warn"}">المعرّف: <b class="ltr">${U.esc(id)}</b><br>${delivery.ok ? "أكّد الجسر إرسال رمز الدخول." : "حُفظ الحساب وتعذّر تأكيد إرسال رمز الدخول."}</div>`
      );
    });
  }

  async function setAssocStatus(id) {
    return runGuarded(`setAssocStatus:${id}`, async () => {
      if (!P.hasPerm("assoc.status")) return window.UI.toast("غير مخوّل لتعديل حالة الجمعية.", "err");
      const a = findA(id);
      if(blocked(a?.id))return;
      if (!a) return;
      const enforce = getSettingsSafe().enforceReasonRequired !== false;
      const v = await window.UI.formModal({
        title: `تغيير الحالة الإدارية — ${a.name}`,
        ok: "تطبيق",
        fields: [
          { id: "s", label: "الحالة الجديدة", type: "select", options: [["نشطة", "نشطة"], ["متوقفة", "متوقفة"], ["معاقبة", "معاقبة"]], value: a.status },
          { id: "r", label: "التعليل الكتابي (إجباري)", type: "textarea", required: enforce }
        ]
      });
      if (!v) return;
      if(blocked(id))return;
      const auditBefore={status:a.status};
      const commitDecision=beginDecision(a);
      a.status = v.s;
      S.logAudit("تغيير حالة جمعية", `${a.name} ← ${v.s}`, a.wilaya, v.r,S.diff(auditBefore,{status:a.status}));
      S.notify("تغيير حالة الجمعية", `${a.name}: ${v.s} — ${v.r}`, a.id);
      await commitDecision({ clubId: id, audit: true });
      window.App.render();
      window.UI.toast("تم تحديث الحالة الإدارية وحفظ التعليل.", "ok");
    });
  }

  async function boardAction(id,op){
    return runGuarded("board:"+id,async()=>{
      const B=window.AT_BOARD, a=findA(id), b=a?.boardTransition, actor=window.currentUser;
      const issue=op==="issue";
      if(!b || (!issue && op!=="record"))return;
      const version=JSON.stringify([b,a.accessCode,a.email,a.members]);
      const valid=()=>actor===window.currentUser && a===findA(id) && a.boardTransition===b &&
        JSON.stringify([b,a.accessCode,a.email,a.members])===version &&
        !Object.values(a.boardConflicts||{}).length && !S.hasPendingAgeAppeal(id,b.dossierId) &&
        B.office(a,issue?"assoc.regen":"assoc.create") &&
        (issue?["ELECTED","INSTALLATION","DOCUMENTS"].includes(b.stage):
          P.hasPerm("files.upload") && !!B.project(a));
      const denied=()=>window.UI.toast("تغيّر الملف أو تعذّر تنفيذ الإجراء ضمن صلاحياتك. راجع بيانات المكتب.","warn");
      if(!valid())return denied();
      if(!window.FB || !window.AT_SYNC || window.state.sessionDirty?.count)
        return window.UI.toast("تحتاج هذه العملية إلى اتصال بالمنصة. أكمل مزامنة التغييرات أولًا.","warn");
      if(issue){
        const pres=Object.values(b.winners||{})[0];
        if(!pres || pres.position!=="رئيس الجمعية")return denied();
        const v=await window.UI.formModal({title:"رمز الرئيس المنتخب",ok:"استبدال الرمز",
          desc:"بعد تواصل الرئيس المنتخب "+pres.name+" والتحقق من هويته. يبطل الرمز السابق عند الاستبدال. يمنح الرمز الجديد كامل صلاحيات الجمعية الحالية.",
          fields:[{id:"email",type:"email",label:"بريد الجمعية (غيّره فقط بطلب الرئيس)",value:a.email||"",required:true},
            {id:"reason",label:"مرجع الطلب والتعليل",required:true,type:"textarea"},
            {id:"verified",type:"checkbox",label:"تحققت من هوية الرئيس ومن وجهة تسليم الرمز"}]});
        if(!v)return;
        if(!valid() || !v.verified || !v.reason?.trim() || !/^\S+@\S+\.\S+$/.test(v.email) ||
          (v.email!==a.email && !P.hasPerm("assoc.create")))return denied();
        const code="CLB"+a.wilaya+"-"+Array.from(window.crypto.getRandomValues(new Uint8Array(8)),n=>n.toString(16).padStart(2,"0")).join("").toUpperCase();
        const auditBefore={email:a.email,stage:b.stage,credentialState:"الرمز السابق"};
        const commitDecision=beginDecision(a,...window.state.accounts.filter(x=>x.assocId===id));
        if(v.email!==a.email){a.email=v.email;a.mailUpdatedAt=new Date().toISOString();}
        B.advance(a);
        a.accessCode=code;
        for(const acc of window.state.accounts.filter(x=>x.role==="CLUB" && x.assocId===id))acc.code=code;
        if(b.stage==="ELECTED"){b.stage="INSTALLATION";b.mandateId=U.uid("MANDATE");}
        b.issuedAt=new Date().toISOString();
        S.logAudit("استبدال رمز الرئيس المنتخب",a.name,a.wilaya,v.reason.trim(),S.diff(auditBefore,{email:a.email,stage:b.stage,credentialState:"رمز جديد وإبطال السابق"}));
        await commitDecision({clubId:id,wilaya:a.wilaya,governance:true,audit:true});
        window.App.render();
        if(window.state.sessionDirty?.count && P.getSettings().syncMode==="session")await window.AT_SYNC.flushSessionChanges(false);
        if(window.state.sessionDirty?.count || findA(id)?.accessCode!==code || actor!==window.currentUser ||
           !B.office(findA(id),"assoc.regen"))return window.UI.toast("لم تتأكد المزامنة. لم يُرسل الرمز.","warn");
        const delivery=await M.sendMail("رمز الرئيس المنتخب — "+a.name,"رمز الدخول الجديد إلى تطبيق الجمعية: "+code,noticeTarget("association",a),"CODE_REGEN");
        window.UI.toast(delivery?.ok?"أُرسل رمز الرئيس المنتخب.":"حُفظ التغيير ولم يتأكد تسليم الرمز. راجع سجل الإرسال.",delivery?.ok?"ok":"warn");
        return;
      }
      const v=await window.UI.formModal({title:"تسجيل وثيقة الاعتماد الخارجي",ok:"تسجيل الوثيقة وتحديث المكتب",
        desc:"يُسجَّل الاعتماد بعد صدوره من الجهة المختصة. تُحفظ تشكيلة المكتب السابق وتبقى محاضر الاجتماعات دون تغيير.",
        fields:[{id:"issuer",label:"الجهة المصدرة",required:true},{id:"reference",label:"رقم الوثيقة",required:true},
          {id:"date",type:"date",label:"تاريخ الإصدار",required:true},
          {id:"file",type:"file",label:"وثيقة الاعتماد",required:true,accept:".pdf,.jpg,.jpeg,.png"},
          {id:"verified",type:"checkbox",label:"طابقت وثيقة الاعتماد ومحضر التنصيب مع قائمة المنتخبين"}]});
      if(!v)return;
      if(!valid() || !v.verified || !v.issuer?.trim() || !v.reference?.trim() || !v.file ||
         !/^\d{4}-\d\d-\d\d$/.test(v.date) || v.date>U.algeriaDate() || v.date<String(b.date).slice(0,10))return denied();
      const f=await M.uploadCore(v.file,{subject:"وثيقة اعتماد المكتب — "+a.name,category:"اعتماد المكتب التنفيذي",storageOnly:true,toKey:"central",assocId:id});
      if(!f?.driveId)return window.UI.toast("لم يتأكد رفع الوثيقة. بقي المكتب السابق ساريًا.","warn");
      if(!valid())return denied();
      const projected=B.project(a);
      const commitDecision=beginDecision(a,...window.state.dossiers.filter(x=>x.assocId===id));
      if(!a.currentBoardReportId){
        const previous=S.registeredMembers(a).filter(m=>m.category==="EXECUTIVE").map(m=>({
          name:m.labelBox?"عضو":m.name,position:m.position,memberKey:m.mailId||m.ninTag||""}));
        if(previous.length)a.boardHistory=[...Object.values(a.boardHistory||{}),{winners:previous,until:v.date}];
      }
      B.advance(a);
      a.members=projected.members;
      a.registerEstablished=true;
      for(const d of window.state.dossiers.filter(x=>x.assocId===id && S.draftRoster(x))){
        d.members=Object.values(d.members||{}).map(projected.update);
      }
      b.external={issuer:v.issuer,reference:v.reference,date:v.date,fileId:f.id,recordedAt:new Date().toISOString()};
      b.winners=projected.list;
      const auditBefore={stage:b.stage};
      b.stage="RECORDED";
      a.currentBoardReportId=b.reportId;
      a.presidentName=b.winners[0].name;
      a.executiveBoardStatus="RENEWED";
      a.electionRequired=false;
      S.logAudit("تسجيل اعتماد خارجي للمكتب",a.name,a.wilaya,v.reference,S.diff(auditBefore,{stage:b.stage}));
      await commitDecision({clubId:id,files:true,audit:true});
      window.App.render();
      viewAssoc(id);
      if(window.state.sessionDirty?.count)window.UI.toast("التسجيل محفوظ محليًا بانتظار المزامنة.","warn");
    });
  }

  async function regenCode(id) {
    return runGuarded(`regenCode:${id}`, async () => {
      if (!P.hasPerm("assoc.regen")) return window.UI.toast("غير مخوّل لتجديد الرمز.", "err");
      const a = findA(id);
      if(blocked(a?.id))return;
      if (!a) return;
      if(window.AT_BOARD?.active(a))return window.UI.toast("راجع قسم المكتب التنفيذي في ملف الجمعية.","warn");
      const code = U.genCode(`CLB${a.wilaya}`);
      a.accessCode = code;
      const acc = window.state.accounts.find(x => x.assocId === id);
      if (acc) acc.code = code;
      S.logAudit("تجديد رمز جمعية", a.name, a.wilaya,null,S.diff({credentialState:"الرمز السابق"},{credentialState:"رمز جديد وإبطال السابق"}));
      await S.saveState({ clubId: id, wilaya: a.wilaya, governance: true, audit: true });
      const delivery = await M.sendMail(`تجديد رمز الدخول — ${a.name}`, `رمز الدخول الجديد: ${code}`, noticeTarget("association", a), "CODE_REGEN");
      window.App.render();
      window.UI.toast(delivery.ok ? "تم تجديد رمز الدخول وإرساله." : "تم تجديد الرمز وتعذّر تأكيد إرساله.", delivery.ok ? "ok" : "warn");
    });
  }

  async function deleteAssoc(id) {
    return runGuarded(`deleteAssoc:${id}`, async () => {
      if (!P.hasPerm("assoc.delete")) return window.UI.toast("غير مخوّل لحذف جمعية.", "err");
      const a = findA(id);
      if(blocked(a?.id))return;
      if (!a) return;
      const actor=window.currentUser;
      if(!window.App.vis([a]).length)return;
      const r = await window.UI.askReason(`حذف الجمعية نهائياً: ${a.name}`, "يمنع حذف جمعية دون تعليل كتابي يُحفظ في السجل الرقمي.");
      if(!r?.trim()||actor!==window.currentUser||blocked(id)||findA(id)!==a||!P.hasPerm("assoc.delete")||!window.App.vis([a]).length)return;
      const linked=window.state.dossiers.filter(x=>x.assocId===id).length;
      if(!S.review("حذف جمعية · "+a.name,"سيُحذف الحساب وملفات الاجتماعات ("+linked+") والترشحات والطعون والنتائج المرتبطة. يبقى الأرشيف الدائم."))return;
      const commitDecision=beginDecision();
      ["associations", "dossiers", "candidates", "appeals", "results"].forEach(k => {
        window.state[k] = window.state[k].filter(x => (x.assocId || x.id) !== id);
      });
      window.state.accounts = window.state.accounts.filter(x => x.assocId !== id);
      S.logAudit("حذف جمعية", a.name, a.wilaya, r,S.diff({status:a.status,count:linked},{status:"محذوفة",count:0}));
      await commitDecision({ deletedClubId: id, wilaya: a.wilaya, governance: true, audit: true });
      window.App.render();
      window.UI.toast("تم حذف الجمعية وتسجيل التعليل في سجل التدقيق.", "ok");
    });
  }

  function approvedApplicantsPanelHtml(assoc) {
    const apps = Object.values(assoc?.membershipApplications || {}).filter(Boolean);
    const legacy = Object.values(assoc?.approvedApplicants || {}).filter(Boolean);
    if (!apps.length && !legacy.length) return "";
    const canAdd = P.hasPerm("members.add");
    const appRows = apps.map(app => {
      const statusBadge = app.status === "REGISTERED"
        ? U.badge(`مقبول ومسجّل تلقائياً${app.registeredAt ? ` (${app.registeredAt})` : ""}`, "ok")
        : app.status === "REJECTED"
          ? U.badge(`مرفوض في الجمعية العامة${app.decidedAt ? ` (${app.decidedAt})` : ""}`, "danger")
          : U.badge("احتياطي — بانتظار اعتماد الجمعية العامة", "warn");
      return `<tr>
        <td><b>${U.esc(app.name)}</b><div class="small muted ltr">${U.esc(maskMemberNin(app.nin))}</div></td>
        <td>${U.badge("بيانات بيومترية موثّقة", "info")}${app.requestFileId ? ` <button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(app.requestFileId)}')">الطلب الخطي</button>` : ""}</td>
        <td class="ltr">${U.esc(app.visa || app.pvId || "—")}</td>
        <td>${U.esc(app.submittedAt || "—")}</td>
        <td>${statusBadge}</td>
        <td>—</td>
      </tr>`;
    });
    const legacyRows = legacy.map(app => {
      const registered = app.status === "REGISTERED";
      return `<tr>
        <td><b>${U.esc(app.name)}</b>${app.ninTag ? `<div class="small muted">مربوط برقم التعريف الوطني</div>` : ""}</td>
        <td>${U.badge("مرجع اسم/تعريف", "gray")}</td>
        <td class="ltr">${U.esc(app.visa || app.pvId || "—")}</td>
        <td>${U.esc(app.approvedAt || "—")}</td>
        <td>${registered ? U.badge(`تم التسجيل${app.registeredAt ? ` (${app.registeredAt})` : ""}`, "ok") : U.badge("احتياطي — بانتظار التسجيل", "warn")}</td>
        <td>${!registered && canAdd ? `<button type="button" class="btn btn-sm btn-primary" onclick="AT_FLOWS.addMember('${U.esc(assoc.id)}','','${U.esc(app.name)}')">تسجيل العضو</button>` : "—"}</td>
      </tr>`;
    });
    const allRows = [...appRows, ...legacyRows];
    return `<div class="panel" style="margin-top:12px">
      <h3>طلبات الانخراط الاحتياطية والمقبولة (${allRows.length})</h3>
      ${window.UI.table(["الاسم / NIN", "الوثائق البيومترية والطلب", "تأشيرة المحضر", "التاريخ", "الحالة", "إجراء"], allRows)}
    </div>`;
  }

  function viewAssoc(id) {
    const a = window.App.vis(window.state.associations).find(x=>x.id===id);
    if (!a) return;
    const ds = window.App.vis(window.state.dossiers).filter(x => x.assocId === id);
    const fs = M.visibleFiles().filter(f => f.assocId === id);
    const [sl, sc] = U.assocStatus(a.status);
    const members = S.registeredMembers(a);
    const q = S.calculateQuorum(members);
    const drawMember = (m, index) => {
      const category = window.AT_CONST.MEMBER_CATEGORIES[m.category] || window.AT_CONST.MEMBER_CATEGORIES.GENERAL;
      const paid = m.category === "NON_VOTING"
        ? U.badge("مستثنى من التصويت", "gray")
        : P.hasPerm("members.paid") && canEditPayment(a)
          ? `<button type="button" class="paid-toggle-btn ${m.paid ? "is-paid" : "is-unpaid"}" onclick="AT_FLOWS.togglePaid('${U.esc(a.id)}',${index})">${m.paid ? "مسدد" : "غير مسدد"}</button>`
          : U.badge(m.paid ? "مسدد" : "غير مسدد", m.paid ? "ok" : "danger");
      return `<tr>
        <td>${S.canStrike(a) ? `<button type="button" class="btn btn-sm btn-danger" onclick="AT_FLOWS.removeMember('${U.esc(a.id)}',${index})">شطب مسبب</button>` : "—"}</td>
        <td><b>${U.esc(m.name)}</b>${m.email ? `<div class="small ltr">${U.esc(m.email)}</div>` : ""}
          ${P.hasPerm("members.add") ? `<button type="button" class="btn btn-sm" onclick="AT_FLOWS.editMemberEmail('${U.esc(a.id)}',${index})">تعديل بيانات العضو</button>` : ""}</td>
        <td class="ltr">${U.esc(maskMemberNin(m.nin))}</td>
        <td>${U.esc(m.position)} ${U.badge(category.label.split("(")[0].trim(), category.badgeClass)}</td>
        <td>${paid}${!m.paid && /^CLF-[A-Za-z0-9_-]{8,96}$/.test(m.pendingPayment?.id||"") ? `<div class="small">وصل بانتظار الاعتماد ${P.hasPerm("members.paid")?`<button class="btn btn-sm" type="button" onclick="AT_MAIL.openFile('${m.pendingPayment.id}')">عرض الوصل</button>`:""}</div>`:""}${m.paymentReceipt?.id ? `<div class="small" style="margin-top:4px"><button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(m.paymentReceipt.id)}')">عرض وصل التسديد</button></div>` : ""}</td>
      </tr>`;
    };
    const memberRows=window.AT_GRID?window.AT_GRID.rows("modal-members",members,drawMember,
      {scope:a.id,fields:m=>window.AT_GRID.fields(m)+" "+(m.email||"")+" "+maskMemberNin(m.nin)}):members.map(drawMember);
    const canApplyMembership = !S.clubRestricted() && (P.hasPerm("members.add") || P.hasPerm("ga.request") || window.App.role() === "CLUB");
    const memberActions = S.fieldLock(a.id)?U.badge("السجل مجمّد أثناء المهمة","warn"):`${canApplyMembership ? `<button type="button" class="btn btn-blue" onclick="AT_FLOWS.submitMembershipApplication('${U.esc(id)}')"><i class="fas fa-id-card"></i> تقديم طلب انخراط</button>` : ""}
      ${P.hasPerm("members.import") ? `<button type="button" class="btn btn-blue" onclick="AT_FLOWS.importMembers('${U.esc(id)}')"><i class="fas fa-file-import"></i> استيراد قائمة</button>` : ""}
      ${P.hasPerm("members.add") ? `<button type="button" class="btn btn-primary" onclick="AT_FLOWS.addMember('${U.esc(id)}')"><i class="fas fa-user-plus"></i> إضافة عضو</button>` : ""}`;
    const paidPct = q.votingCount ? Math.round((q.paidVotingCount / q.votingCount) * 100) : 0;
    window.UI.openModal(
      a.name,
      `<dl class="kv">
        <dt>الولاية</dt><dd>${U.esc(U.wName(a.wilaya))}</dd>
        <dt>الصفة</dt><dd>${U.esc(a.level)}</dd>
        <dt>الاعتماد</dt><dd class="ltr">${U.esc(a.accreditation)}</dd>
        <dt>الحالة</dt><dd>${U.badge(sl, sc)}</dd>
        <dt>التسجيل الأولي</dt><dd>${S.registrationClosed(a)?"مغلق · الشطب المسبّب من مكتب الجمعيات فقط":"في انتظار تأكيد التسجيل من تطبيق الجمعية"}</dd>
        ${a.electionRequired && !window.AT_BOARD?.active(a) ? `<dt>وضع المكتب المسير</dt><dd>${U.badge("استقالة واجبة — جمعية انتخابية مطلوبة", "danger")}</dd>` : a.executiveBoardStatus === "RENEWED" ? `<dt>وضع المكتب المسير</dt><dd>${U.badge("مكتب جديد معتمد", "ok")}</dd>` : ""}
        <dt>البريد</dt><dd><span class="ltr">${U.esc(a.email)}</span>
          ${P.hasPerm("assoc.create") ? `<button type="button" class="btn btn-sm" onclick="AT_FLOWS.editRegisteredEmail('association','${U.esc(a.id)}')">تعديل البريد</button>` : ""}</dd>
      </dl>
      <div class="quorum-box" style="margin-top:12px">
        <b>ملخص النصاب (${q.ratioLabel}):</b> الأعضاء المسددون: <b>${q.paidVotingCount}</b> / ${q.votingCount} — النصاب المطلوب: <b>${q.quorumRequired}</b>
        <div class="quorum-bar"><div class="quorum-fill" style="width:${paidPct}%"></div></div>
      </div>
      <div class="panel" style="margin-top:12px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap"><h3>سجل المنخرطين (${members.length})</h3><div class="toolbar no-print">${memberActions}</div></div>
        ${window.UI.table(["العمليات", "العضو", "رقم التعريف الوطني", "الصفة والفئة", "الاشتراك والتصويت"], memberRows, "لا توجد قائمة أعضاء مرتبطة بهذه الجمعية بعد.")}
      </div>
      ${window.AT_BOARD?.panel(a)||""}
      ${approvedApplicantsPanelHtml(a)}
      ${Object.values(a.resignationRequests||{}).length?'<section class="panel"><h3>طلبات الاستقالة</h3>'+window.UI.table(["العضو","القرار","تأشيرة المحضر"],Object.values(a.resignationRequests).map(x=>{
        const m=members.find(row=>sameMember(row,x));
        return '<tr><td>'+U.esc(m?.name||x.name||"عضو سابق")+'</td><td>'+U.esc(({APPROVED:"مقبولة",REJECTED:"مرفوضة",PENDING_GA:"بانتظار قرار الجمعية العامة"})[x.status]||"للمراجعة")+'</td><td>'+U.esc(x.visa||"—")+'</td></tr>';
      }))+'</section>':""}
      ${Object.values(a.membershipHistory||{}).length && S.canStrike(a)?'<details><summary>سجل انتهاء العضوية</summary>'+window.UI.table(["التاريخ","الصفة السابقة","السبب"],Object.values(a.membershipHistory).map(x=>'<tr><td>'+U.esc(String(x.date).slice(0,10))+'</td><td>'+U.esc(x.position)+'</td><td>'+U.esc(x.source==="GA"?"استقالة بموجب المحضر "+x.reason:x.reason)+'</td></tr>'))+'</details>':""}
      <h3 style="margin:14px 0 6px">الجمعيات العامة</h3>
      ${window.UI.table(["النوع", "الحالة", "الموعد", "القوائم"], ds.map(x => { const [l, c] = U.gaStatus(x.status); return `<tr><td>${U.gaType(x.type)}</td><td>${U.badge(l, c)}</td><td>${U.esc(x.submittedAt)}</td><td><button class="btn btn-sm" data-id="${U.esc(x.id)}" onclick="AT_FLOWS.viewDossier(this.dataset.id)">المشاركون والحضور</button></td></tr>`; }), "لا توجد جمعيات عامة.")}
      <h3 style="margin:14px 0 6px">الملفات المرتبطة</h3>
      ${window.UI.table(["الملف", "التصنيف", ""], fs.map(f => `<tr><td>${U.esc(f.name)}</td><td>${U.esc(f.category)}</td><td><button class="btn btn-sm" onclick="AT_MAIL.openFile('${f.id}')">معاينة</button></td></tr>`), "لا توجد ملفات.")}`,
      true
    );
  }

  /* ------------ 2. الأعضاء واستيراد القوائم والنصاب ------------ */
  // Register edits never create placeholder meetings or rewrite issued rosters.
  function sameMember(a,b) {
    return !!((a.mailId && a.mailId===b.mailId) || (a.ninTag && a.ninTag===b.ninTag) ||
      (idNin_(a.nin) && idNin_(a.nin)===idNin_(b.nin)));
  }
  function canEditPayment(a){
    return !S.fieldLock(a.id) && !window.state.dossiers.some(d=>d.assocId===a.id &&
      (["APPROVED","PENDING"].includes(d.status) && (d.appointmentConfirmed || !S.canAmendMeeting(d)) ||
       d.status==="POSTPONED" && d.outcome==="NO_QUORUM" ||
       Number(d.convocationRound||1)>1 && ["PENDING","APPROVED"].includes(d.status)));
  }
  function registerDraft(aid) {
    if(blocked(aid))return null;
    const a=window.App.vis(window.state.associations).find(x=>x.id===aid);
    if(!a)return null;
    const rows=S.registeredMembers(a);
    const drafts=window.state.dossiers.filter(x=>x.assocId===aid && S.draftRoster(x));
    return {id:drafts.at(-1)?.id,assocId:aid,assocName:a.name,wilaya:a.wilaya,
      members:rows.map(m=>({...m})),rows,club:a,user:window.currentUser};
  }
  function draftCurrent(d){
    if(!d || S.fieldLock(d.assocId) || window.currentUser!==d.user || !window.App.vis(window.state.associations).includes(d.club))return false;
    const now=S.registeredMembers(d.club);
    return now.length===d.rows.length && now.every((m,i)=>m===d.rows[i]);
  }
  function commitRegister(d,replace=false){
    if(!draftCurrent(d)){
      window.UI.toast("تغيّر سجل الجمعية. أعد فتحه قبل الحفظ.","warn");return false;
    }
    if(window.App.role()==="CLUB")return false;
    const rows=d.members.filter(m=>!S.isGuest(m));
    const additions=rows.filter(m=>(m.mailId || m.ninTag || idNin_(m.nin)) && !d.rows.some(x=>sameMember(m,x)));
    for(const meeting of window.state.dossiers.filter(x=>x.assocId===d.assocId && S.draftRoster(x))){
      const {guests,members}=S.splitRoster(meeting);
      const next=replace?rows:members.flatMap(m=>{
        const row=rows.find(x=>sameMember(m,x));
        return row?[row]:d.rows.some(x=>sameMember(m,x))?[]:[m];
      }).concat(additions.filter(m=>!members.some(x=>sameMember(x,m))));
      meeting.members=[...next.map(m=>({...m})),...guests.filter(m=>!next.some(x=>sameMember(x,m)))];
    }
    d.club.members=rows;
    d.club.registerEstablished=true;
    return true;
  }

  // Identity v2. Preserve leading zeroes. Never infer a numeric ID or a century.
  function idText_(value) {
    return typeof value==="string" ? value.trim().replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15)) : "";
  }
  function idNin_(value) {
    const n=idText_(value).replace(/[\s-]/g,"");
    return /^\d{15,18}$/.test(n) ? n : "";
  }
  const identityUtf=s=>new TextEncoder().encode(s);
  const b64=a=>btoa(String.fromCharCode(...new Uint8Array(a)));
  const from64=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
  const viewKeys=new WeakMap();
  async function labelKey_(d){
    const user=window.currentUser;
    if(!user || !user.code || !d.assocId || !d.wilaya)throw Error("MEMBER_SCOPE_DENIED");
    if(!viewKeys.has(user))viewKeys.set(user,new Map());
    const scope=d.wilaya+"|"+d.assocId, keys=viewKeys.get(user);
    if(!keys.has(scope))keys.set(scope,(async()=>{
      const result=await fetch(window.AT_CONFIG.staticBridgeUrl,{method:"POST",credentials:"omit",
        headers:{"Content-Type":"text/plain;charset=utf-8"},body:JSON.stringify({action:"memberLabelKey",
          role:user.role,username:user.username,code:user.code,assocId:d.assocId,wilaya:d.wilaya})});
      const r=await result.json();
      if(!r.ok||!r.key||window.currentUser!==user)throw Error("MEMBER_SCOPE_DENIED");
      return crypto.subtle.importKey("raw",from64(r.key),"AES-GCM",false,["encrypt","decrypt"]);
    })());
    try{return await keys.get(scope);}catch(e){keys.delete(scope);throw e;}
  }
  async function seal_(key,plain,aad){
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const data=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:identityUtf(aad),tagLength:128},
      key,identityUtf(plain));
    return {iv:b64(iv),data:b64(data)};
  }
  function dateField_(value){
    const s=idText_(value).replace(/^(\d\d)[/. -](\d\d)[/. -](\d{4})$/,"$3-$2-$1");
    const t=Date.parse(s+"T00:00:00Z");
    return /^(19|20)\d\d-\d\d-\d\d$/.test(s)&&Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s?s:"";
  }
  async function tag_(n){
    if(!n)return "";
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",identityUtf("ATDZ-NIN2|"+n))),
      x=>x.toString(16).padStart(2,"0")).join("");
  }
  async function previousMember_(rows,value){
    const n=idNin_(value), k=await tag_(n);
    return rows.find(m=>k?m.ninTag===k||idNin_(m.nin)===n:!!value&&value!=="—"&&value===m.nin);
  }
  const memberIdentityFields=[
    {id:"cardNumber",privateInput:true,label:"رقم بطاقة التعريف"},
    {id:"birthDate",privateInput:true,label:"تاريخ الميلاد",type:"date"},
    {id:"expiryDate",privateInput:true,label:"انتهاء صلاحية البطاقة (اختياري)",type:"date"}
  ];
  // Protect the entire identity. The separate name key cannot open the card.
  async function makeIdentityProof_(nin,name,values){
    const n=idNin_(nin), c=idText_(values.cardNumber).replace(/[\s-]/g,"").toUpperCase();
    const b=dateField_(values.birthDate),e=dateField_(values.expiryDate);
    const full=[values.cardNumber,values.birthDate,values.expiryDate].some(x=>x!=null && x!=="");
    if(!n || !name || name.length>200 || !window.crypto?.subtle ||
      (full&&(!/^[A-Z0-9]{4,32}$/.test(c)||!b||Date.parse(b)>Date.now()||(values.expiryDate&&(!e||e<=b)))))return null;
    const ninTag=await tag_(n);
    const mode=full?"FULL":"NIN";
    const salt=crypto.getRandomValues(new Uint8Array(16));
    const password=identityUtf("ATDZ-ID2|"+n+"|"+c+"|"+b);
    const source=await crypto.subtle.importKey("raw",password,"PBKDF2",false,["deriveKey"]);
    password.fill(0);
    const key=await crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations:210000},
      source,{name:"AES-GCM",length:256},false,["encrypt"]);
    const box=await seal_(key,JSON.stringify([n,c,b,e,name]),"ATDZ-BOX2|"+mode+"|"+ninTag);
    return {nin:maskMemberNin(n),ninTag,identityBox:{v:2,mode,salt:b64(salt),...box}};
  }
  async function memberIdentity_(d,nin,name,values){
    const proof=await makeIdentityProof_(nin,name,values);
    if(!proof)return null;
    const {ninTag}=proof;
    let labelBox;
    try{labelBox=await seal_(await labelKey_(d),name,"ATDZ-NAME2|"+d.assocId+"|"+ninTag);}
    catch{return {error:"LABEL_KEY"};}
    return {...proof,labelBox};
  }
  function maskMemberNin(value){
    const n=idNin_(value);
    return n?n.slice(0,3)+"xxxxxxxx"+n.slice(-3):/^\d{3}x{8}\d{3}$/.test(value)?value:"—";
  }
  async function restoreMemberNames(clear=false){
    const user=window.currentUser, state=window.state;
    if(!state || (!user&&!clear))return;
    if(clear&&user)viewKeys.delete(user);
    const work=[];
    for(const d of [...(state.dossiers||[]),...(state.associations||[]),...(state.results||[]),...(state.archive||[]),...(state.fieldReports||[])]){
      const scope={assocId:d.assocId||d.id,wilaya:d.wilaya};
      for(const m of [...Object.values(d.members||{}),...Object.values(d.attendanceSheet||{}),...Object.values(d.membershipApplications||{})]){
        if(!m?.labelBox)continue;
        if(clear){m.name="عضو";continue;}
        if(m.name&&m.name!=="عضو")continue;
        if(user.role==="CLUB"?user.assocId!==scope.assocId:!window.AT_CONST.NATIONAL_ROLES.includes(user.role)&&user.wilaya!==scope.wilaya)continue;
        work.push(async()=>{
          try{
            const key=await labelKey_(scope);
            const bytes=await crypto.subtle.decrypt({name:"AES-GCM",iv:from64(m.labelBox.iv),
                additionalData:identityUtf("ATDZ-NAME2|"+scope.assocId+"|"+m.ninTag)},key,from64(m.labelBox.data));
            if(window.currentUser===user && state===window.state){m.name=new TextDecoder().decode(bytes);return true;}
          }catch{/* Keep the encrypted entry, never replace it on a failed read. */}
        });
      }
    }
    if(!clear && P.hasPerm("conflicts.view"))await S.prepareLegacyTags?.();
    if(!work.length)return;
    let changed=false;
    const consume=async()=>{while(work.length)if(await work.shift()())changed=true;};
    await Promise.all(Array.from({length:4},consume));
    if(changed&&window.currentUser===user)S.emit("state:changed",{source:"remote"});
  }
  function identityWarning_(proof){
    return window.UI.toast(proof?.error?"تعذّر تأمين بيانات العضو. تحقّق من الاتصال.":"تحقّق من رقم التعريف وبيانات البطاقة.","warn");
  }

  async function submitMembershipApplication(aid) {
    return runGuarded(`submitMembershipApplication:${aid}`, async () => {
      if (!(P.hasPerm("members.add") || P.hasPerm("ga.request") || window.App.role() === "CLUB")) {
        return window.UI.toast("غير مخوّل لتقديم طلب انخراط.", "err");
      }
      const assoc = findA(aid);
      if(blocked(assoc?.id))return;
      if (!assoc) return;
      const lastD = window.state.dossiers.filter(x => x.assocId === aid).slice(-1)[0];
      const v = await window.UI.formModal({
        title: `تقديم طلب انخراط احتياطي — ${assoc.name}`,
        desc: "يُشترط إدخال البيانات البيومترية للبطاقة وإرفاق صورة الطلب الخطي عبر الكاميرا. يبقى الطالب مسجلاً احتياطياً إلى غاية اعتماد محضر الجمعية العامة.",
        ok: "تسجيل الطلب احتياطياً",
        fields: [
          { id: "n", label: "الاسم الكامل", required: true },
          { id: "nin", privateInput: true, label: "رقم التعريف الوطني (NIN)", required: true },
          { id: "cardNumber", privateInput: true, label: "رقم بطاقة التعريف البيومترية", required: true },
          { id: "birthDate", privateInput: true, label: "تاريخ الميلاد", type: "date", required: true },
          { id: "expiryDate", privateInput: true, label: "انتهاء صلاحية البطاقة (اختياري)", type: "date" },
          { id: "email", label: "البريد الإلكتروني (اختياري)", type: "email" },
          { id: "requestDoc", label: "الطلب الخطي (صورة عبر كاميرا التطبيق أو ملف)", type: "file", accept: "image/*,.pdf", capture: "environment", required: true }
        ]
      });
      if (!v) return;
      const cleanNin = idNin_(v.nin);
      if (!cleanNin) return window.UI.toast("رقم التعريف الوطني غير صالح (15 إلى 18 رقماً).", "warn");
      const currentMembers = S.registeredMembers(assoc);
      if (await previousMember_(currentMembers, cleanNin)) {
        return window.UI.toast("الشخص مسجل مسبقاً في قائمة أعضاء هذه الجمعية.", "warn");
      }
      const scope = { assocId: assoc.id, wilaya: assoc.wilaya };
      const proof = await memberIdentity_(scope, cleanNin, v.n, v);
      if (!proof || proof.error || proof.identityBox?.mode !== "FULL") {
        return identityWarning_(proof);
      }
      if (!Array.isArray(assoc.membershipApplications)) {
        assoc.membershipApplications = Object.values(assoc.membershipApplications || {});
      }
      if (assoc.membershipApplications.some(a => a && a.status === "PENDING_GA" && a.ninTag === proof.ninTag)) {
        return window.UI.toast("يوجد طلب انخراط احتياطي قيد الانتظار لهذا الرقم الوطني.", "warn");
      }
      if (!v.requestDoc?.size) {
        return window.UI.toast("يجب إرفاق صورة الطلب الخطي.", "warn");
      }
      const up = await M.uploadCore(v.requestDoc, {
        subject: `طلب انخراط خطي — ${v.n} — ${assoc.name}`,
        category: "طلب انخراط خطي",
        storageOnly: true,
        toKey: "central",
        assocId: assoc.id,
        dossierId: lastD?.id || ""
      });
      if (!up) return;
      const application = {
        id: U.uid("APP"),
        name: v.n,
        nin: proof.nin,
        ninTag: proof.ninTag,
        identityBox: proof.identityBox,
        labelBox: proof.labelBox,
        email: (v.email || "").trim(),
        requestFileId: up.id,
        requestFileName: up.name,
        submittedAt: U.today(),
        status: "PENDING_GA"
      };
      if(blocked(aid))return;
      assoc.membershipApplications.push(application);
      S.logAudit("تقديم طلب انخراط احتياطي", `${proof.nin} — ${assoc.name}`, assoc.wilaya);
      await S.saveState({ clubId: assoc.id, files: true, audit: true });
      window.App.render();
      if (window.UI?.closeModal && !document.querySelector("#modalBody .table-wrap")) {
        // Keep current page updated
      }
      window.UI.toast("تم تسجيل طلب الانخراط احتياطياً بانتظار قرار الجمعية العامة واعتماد المفتشية.", "ok");
    });
  }

  async function addMember(aid, dossierId="", prefillName="") {
    return runGuarded(`addMember:${aid}`, async () => {
      if (!P.hasPerm("members.add")) return window.UI.toast("غير مخوّل لإضافة الأعضاء.", "err");
      if(dossierId)return addGuest(dossierId);
      const d=registerDraft(aid);
      if(!d)return;
      const assoc=d.club;
      if(!S.canManageRegister(assoc))return;
      const offices=[...new Set([...window.AT_CONST.EXEC_TITLES,"نائب الرئيس الأول","نائب الرئيس الثاني","نائب الرئيس الثالث","نائب أمين المال","عضو المكتب التنفيذي"])];
      const v=await window.UI.formModal({
        title:"إضافة منخرط إلى سجل الجمعية",
        desc:"تُضاف الدعوات الخاصة باجتماع واحد من تفاصيل الجمعية العامة.",
        fields:[
          {id:"n",label:"الاسم الكامل",value:prefillName,required:true},
          {id:"nin",privateInput:true,label:"رقم التعريف الوطني (NIN)",required:true},
          ...memberIdentityFields,
          {id:"email",type:"email",label:"البريد الإلكتروني للعضو"},
          {id:"cat",label:"الفئة",type:"select",options:[["GENERAL","عضو جمعية عامة"],["EXECUTIVE","مكتب تنفيذي"]]},
          {id:"p",label:"المنصب",type:"select",options:offices.map(x=>[x,x])},
          {id:"paid",type:"checkbox",checkLabel:"مسدد للاشتراك السنوي"},
          {id:"r",type:"textarea",label:"التعليل الكتابي للإضافة",required:true}
        ],
        onOpen:form=>{
          const cat=form.querySelector("#f_cat"),position=form.querySelector("#f_p");
          cat.onchange=()=>{position.closest(".form-group").hidden=cat.value!=="EXECUTIVE";};
          cat.onchange();
        }
      });
      if(!v || !draftCurrent(d) || !v.r?.trim() || !S.canManageRegister(assoc))return;
      if(v.cat==="GENERAL")v.p="عضو جمعية عامة";
      else if(v.cat!=="EXECUTIVE" || !offices.includes(v.p))return;
      if(v.cat==="EXECUTIVE" && (window.AT_BOARD?.active(assoc)||assoc.currentBoardReportId))
        return window.UI.toast("تحدد المناصب من محضر التنصيب.","warn");
      if(await previousMember_(d.members,v.nin))return window.UI.toast("الشخص مسجل في هذه الجمعية.","warn");
      const ninTagForMatch = await tag_(idNin_(v.nin));
      const approvedMatch = S.matchApprovedApplicant(assoc, v.n, ninTagForMatch);
      if (!approvedMatch) {
        const proceed = await window.UI.formModal({
          title: "تنبيه مطابقة طلب الانخراط",
          desc: `رقم التعريف الوطني (${maskMemberNin(v.nin)}) / الاسم «${v.n}» غير مدرج في القائمة الاحتياطية لطلبات الانخراط المقبولة من الجمعية العامة لهذه الجمعية. هل تريد متابعة التسجيل مع توثيق عدم المطابقة في سجل التدقيق؟`,
          ok: "متابعة التسجيل رغم عدم المطابقة",
          fields: []
        });
        if (!proceed) return;
      }
      const proof=await memberIdentity_(d,v.nin,v.n,v);
      if(!proof||proof.error)return identityWarning_(proof);
      if(!draftCurrent(d)||!P.hasPerm("members.add"))return;
      const member={...proof,mailId:U.uid("MEM"),name:v.n,email:v.email,category:v.cat,position:v.p,paid:!!v.paid};
      if (approvedMatch) {
        approvedMatch.status = "REGISTERED";
        approvedMatch.registeredAt = U.today();
        approvedMatch.registeredMemberMailId = member.mailId;
        member.approvedApplicantId = approvedMatch.id;
        member.membershipApprovedByGA = true;
      }
      d.members.push(member);
      if(!commitRegister(d))return;
      const matchNote = approvedMatch
        ? ` | مطابق لطلب انخراط مقبول (${approvedMatch.visa || approvedMatch.pvId})`
        : " | تنبيه: غير مدرج في القائمة الاحتياطية لطلبات الانخراط المقبولة";
      S.logAudit("إضافة عضو", `${proof.nin} (${v.cat}) — ${d.assocName}${matchNote}`, d.wilaya, v.r);
      await S.saveState({ clubId: aid, dossierId: d.id, audit: true });
      window.App.render();
      viewAssoc(aid);
      window.UI.toast(
        approvedMatch
          ? "تمت إضافة العضو ومطابقة رقمه الوطني مع القائمة الاحتياطية المقبولة في الجمعية العامة."
          : "تمت إضافة العضو مع تسجيل تنبيه عدم المطابقة في سجل التدقيق.",
        approvedMatch ? "ok" : "warn"
      );
    });
  }

  async function editMemberEmail(did, index) {
    if (!P.hasPerm("members.add")) return;
    const dossier = registerDraft(did);
    const member = dossier?.members?.[index];
    if (!member) return;
    const values = await window.UI.formModal({
      title: `بيانات العضو — ${member.name}`,
      fields: [{ id: "email", label: "البريد الإلكتروني", type: "email", value: member.email || "" }, ...(member.ninTag?[{id:"verifyNin",privateInput:true,type:"password",label:"رقم التعريف عند تجديد البطاقة"}]:[]), ...memberIdentityFields]
    });
    if (!values || dossier.members[index] !== member) return;
    const changed=values.cardNumber||values.birthDate||values.expiryDate;
    const proof=changed ? await memberIdentity_(dossier,values.verifyNin||member.nin,member.name,values) : {};
    if(changed&&member.ninTag&&proof?.ninTag!==member.ninTag)return identityWarning_();
    if(!proof||proof.error)return identityWarning_(proof);
    if(dossier.members[index]!==member || !P.hasPerm("members.add") || !draftCurrent(dossier))return;
    if(proof.identityBox){
      delete member.cardNumber;delete member.documentNumber;delete member.birthDate;delete member.dateOfBirth;
      delete member.identityDigest;
      delete member.expiryDate;Object.assign(member,proof);
      S.logAudit("تحديث مرجع مطابقة العضو",dossier.assocName,dossier.wilaya);
    }
    member.mailId ||= U.uid("MEM");
    member.email = (values.email || "").trim();
    if(!commitRegister(dossier))return;
    await S.saveState({ clubId: dossier.assocId, dossierId: dossier.id, audit:!!proof.identityBox });
    viewAssoc(dossier.assocId);
  }

  async function removeMember(did, idx) {
    return runGuarded(`removeMember:${did}:${idx}`, async () => {
      if (!S.canStrike(findA(did))) return window.UI.toast("غير مخوّل لشطب الأعضاء.", "err");
      const d = registerDraft(did);
      if (!d || !d.members[idx]) return;
      const m = d.members[idx];
      const reason = await window.UI.askReason(`شطب العضو: ${m.name}`, "يمنع شطب أي عضو دون تعليل كتابي يُسجل في سجل العمليات الحساسة.");
      if (!reason?.trim() || !S.canStrike(d.club)||!draftCurrent(d)) return;
      if(!S.review("شطب عضو · "+d.assocName,"سيُشطب "+(m.labelBox?"العضو المحدد":m.name)+" من سجل المنخرطين."))return;
      const commitDecision=beginDecision(d.club,...window.state.dossiers.filter(x=>x.assocId===d.assocId));
      d.members.splice(idx, 1);
      if(!P.hasPerm("members.remove") || !commitRegister(d))return;
      S.memberExit(d.club,m,"BUREAU",reason.trim());
      S.logAudit("شطب عضو", `${m.labelBox?"عضو":m.name} (${U.maskNin(m.nin)}) — ${d.assocName}`, d.wilaya, reason,S.diff({status:"منخرط",count:d.rows.length},{status:"مشطوب",count:d.members.length}));
      await commitDecision({ clubId: d.assocId, dossierId: d.id, audit: true });
      window.App.render();
      viewAssoc(d.assocId);
      window.UI.toast("تم شطب العضو وتسجيل التعليل.", "ok");
    });
  }

  async function togglePaid(did, i) {
    return runGuarded(`togglePaid:${did}:${i}`, async () => {
      if (window.App.role() !== "DJS-BUREAU" || !P.hasPerm("members.paid")) return window.UI.toast("تعديل حالة التسديد من اختصاص مكتب الجمعيات فقط.", "err");
      const d = registerDraft(did);
      if (!d || !d.members[i]) return;
      const m = d.members[i];
      if(!canEditPayment(d.club))return window.UI.toast("حالة الاشتراك مثبتة للاجتماع.","warn");
      const assigned=()=>window.state.dossiers.some(x=>x.assocId===did && S.canAmendMeeting(x) && !S.draftRoster(x));
      const nextPaid = !m.paid;
      const fields = [{ id: "reason", label: `تعليل تغيير حالة التسديد إلى «${nextPaid ? "مسدد" : "غير مسدد"}»`, type: "textarea", required: true }];
      if(assigned())fields.push({id:"beforeStart",type:"checkbox",checkLabel:"تأكدت من الممثل أن الجلسة لم تبدأ بعد"});
      const submitted=nextPaid && window.state.files.find(f=>f.id===m.pendingPayment?.id && f.assocId===did && f.wilaya===d.wilaya && f.driveId && !f.deleted && f.source==="CLUB_APP" && f.fromRole==="CLUB");
      if(submitted)fields.push({id:"acceptReceipt",type:"checkbox",checkLabel:"راجعت وصل الجمعية وأعتمد تسديد الاشتراك"});
      if (nextPaid && !submitted) fields.push({ id: "receipt", label: "وصل التسديد (إجباري عند اعتماد التسديد)", type: "file", accept: ".pdf,.png,.jpg,.jpeg", required: true });
      const v = await window.UI.formModal({ title: `تحديث تسديد العضو — ${m.name}`, desc: submitted ? "راجع الوصل المرسل من الجمعية قبل الاعتماد." : nextPaid ? "أرفق وصل التسديد حتى تُعتمد الحالة كمسدد." : "سيُحفظ التعليل في سجل التدقيق.", ok: "حفظ الحالة", fields });
      if (!v || !v.reason?.trim()) return;
      if(assigned() && !v.beforeStart)return window.UI.toast("تحقق من الممثل قبل تعديل التسديد.","warn");
      let receipt = m.paymentReceipt || null;
      if(submitted){
        if(!v.acceptReceipt)return window.UI.toast("راجع الوصل قبل الاعتماد.","warn");
        receipt={id:submitted.id,name:submitted.name,driveId:submitted.driveId};
      }else if (nextPaid) {
        const up = await M.uploadCore(v.receipt, {
          subject: `وصل تسديد اشتراك — ${m.name} — ${d.assocName}`,
          category: "وصل تسديد اشتراك",
          toKey: "central",
          assocId: d.assocId,
          dossierId: d.id
        });
        if (up === false) return;
        receipt = up ? { id: up.id, name: up.name, driveId: up.driveId || "" } : null;
        if (!receipt) return window.UI.toast("تعذر إرفاق وصل التسديد، لم تتغير الحالة.", "err");
      }
      const auditBefore={paid:m.paid};
      m.paid = nextPaid;
      m.paymentReceipt = nextPaid ? receipt : null;
      delete m.pendingPayment;
      if(!P.hasPerm("members.paid") || !canEditPayment(d.club) || (assigned() && !v.beforeStart) || !commitRegister(d))return;
      // Approval can precede final confirmation. Only mirror the payment,
      // never rebuild an assigned list or copy new registrants into it.
      for(const meeting of window.state.dossiers){
        if(meeting.assocId!==did || S.draftRoster(meeting) || !S.canAmendMeeting(meeting) || meeting.appointmentConfirmed)continue;
        meeting.members=Object.values(meeting.members||{}).map(row=>!S.isGuest(row) && sameMember(row,m)
          ? {...row,paid:m.paid,paymentReceipt:m.paymentReceipt} : row);
      }
      S.logAudit("تحديث حالة تسديد عضو", `${m.name}: ${m.paid ? "مسدد" : "غير مسدد"} — ${d.assocName}`, d.wilaya, v.reason,S.diff(auditBefore,{paid:m.paid}));
      await S.saveState({ clubId: d.assocId, dossierId: d.id, audit: true });
      window.App.render();
      viewAssoc(d.assocId);
    });
  }

  async function importMembers(aid) {
    return runGuarded(`importMembers:${aid}`, async () => {
      if (!S.canManageRegister(findA(aid)) || !P.hasPerm("members.import")) return window.UI.toast("غير مخوّل لاستيراد القوائم.", "err");
      const d = registerDraft(aid);
      if (!d) return;
      const v = await window.UI.formModal({
        title: `استيراد قائمة أعضاء — ${d.assocName}`,
        desc: "الحقول بالترتيب: الاسم، NIN، الفئة، الصفة، حالة التسديد، البريد الإلكتروني، رقم البطاقة وتاريخ الميلاد معًا، ثم انتهاء الصلاحية اختياريًا.",
        ok: "استيراد وتحديث النصاب",
        fields: [
          { id: "file", privateInput:true, label: "ملف CSV أو JSON (اختياري)", type: "file", accept: ".csv,.txt,.json" },
          { id: "text", privateInput:true, label: "أو لصق القائمة مباشرة", type: "textarea", placeholder: "أحمد بن صالح,19850401000123456,EXECUTIVE,رئيس الجمعية,1\nكريم,19800401000555555,GENERAL,عضو جمعية عامة,1" },
          { id: "replace", label: "وضع الاستيراد", type: "checkbox", checkLabel: "استبدال القائمة الحالية بدلاً من الإضافة عليها", value: false },
          { id: "r", label: "التعليل / مرجع الإيداع (إجباري)", type: "textarea", required: getSettingsSafe().enforceReasonRequired !== false }
        ]
      });
      if (!v) return;

      let rawText = v.text || "";
      if (v.file) {
        rawText = await v.file.text();
      }
      if (!rawText.trim()) return window.UI.toast("يرجى إرفاق ملف أو إدخال بيانات الأعضاء.", "err");

      let parsed = [];
      try {
        if (rawText.trim().startsWith("[")) {
          const arr = JSON.parse(rawText);
          if(arr.some(x=>typeof x.nin==="number" && !Number.isSafeInteger(x.nin)))return identityWarning_();
          parsed = arr.map(x => ({
            name: String(x.name || "").trim(),
            nin: String(x.nin || "").trim(),
            cardNumber:x.cardNumber??x.documentNumber,birthDate:x.birthDate??x.dateOfBirth,expiryDate:x.expiryDate,
            category: ["EXECUTIVE", "GENERAL", "NON_VOTING"].includes(x.category) ? x.category : "GENERAL",
            position: String(x.position || "عضو جمعية عامة").trim(),
            paid: Boolean(x.paid),
            email: String(x.email || "").trim()
          }));
        } else {
          rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach((line, idx) => {
            if (idx === 0 && /nin|الاسم|name/i.test(line)) return;
            const cols = line.split(/[;,|\t]/).map(c => c.trim());
            if (!cols[0]) return;
            const catRaw = (cols[2] || "GENERAL").toUpperCase();
            const category = ["EXECUTIVE", "GENERAL", "NON_VOTING"].includes(catRaw) ? catRaw : "GENERAL";
            const paidRaw = String(cols[4] || "").toLowerCase();
            parsed.push({
              name: cols[0],
              nin: cols[1] || "—",
              category,
              position: cols[3] || (category === "NON_VOTING" ? "حاضر دون تصويت" : "عضو جمعية عامة"),
              paid: ["1", "true", "yes", "نعم", "مسدد"].includes(paidRaw),
              email: cols[5] || "",cardNumber:cols[6],birthDate:cols[7],expiryDate:cols[8]
            });
          });
        }
      } catch {
        return window.UI.toast("تعذر قراءة تنسيق الملف. تأكد من سلامة CSV أو JSON.", "err");
      }

      parsed = parsed.filter(m => m.name);
      if(parsed.some(S.isGuest)) return window.UI.toast("أضف المدعوين من تفاصيل الجمعية العامة مع إثبات الصفة.","warn");
      if (!parsed.length) return window.UI.toast("لم يتم العثور على أي عضو صالح للاستيراد.", "err");

      const assoc = findA(aid);
      const found=new Set();
      const matchedImports = [];
      const unmatchedNewNames = [];
      for(const member of parsed){
        const previous=await previousMember_(d.members,member.nin);
        const n=idNin_(member.nin);
        if(!n||found.has(n)|| (previous&&(!v.replace||previous.category==="NON_VOTING")))return identityWarning_();
        found.add(n);
        const preserve=previous?.identityBox && !member.cardNumber&&!member.birthDate&&!member.expiryDate;
        const proof=preserve?{nin:previous.nin,ninTag:previous.ninTag,identityBox:previous.identityBox,labelBox:previous.labelBox}:
          await memberIdentity_(d,member.nin,member.name,member);
        if(!proof||proof.error)return identityWarning_(proof);
        if(preserve)member.name=previous.name;
        delete member.cardNumber;delete member.birthDate;delete member.expiryDate;
        Object.assign(member,proof);
        member.mailId = previous?.mailId || U.uid("MEM");
        member.email ||= previous?.email || "";
        if(!previous && member.category==="EXECUTIVE" && (window.AT_BOARD?.active(assoc)||assoc.currentBoardReportId))
          return window.UI.toast("لا يمكن تغيير المكتب المنتخب بالاستيراد.","warn");
        if(previous && (!canEditPayment(assoc) || !P.hasPerm("members.paid")))member.paid=previous.paid;
        if(previous && (window.AT_BOARD?.active(assoc)||assoc.currentBoardReportId)){
          member.category=previous.category;
          member.position=previous.position;
        }
        if (!previous && member.category !== "NON_VOTING") {
          const match = S.matchApprovedApplicant(assoc, member.name, proof.ninTag);
          if (match) {
            matchedImports.push({ member, match });
          } else {
            unmatchedNewNames.push(member.name);
          }
        }
      }
      if (unmatchedNewNames.length) {
        const preview = unmatchedNewNames.slice(0, 5).join("، ") + (unmatchedNewNames.length > 5 ? ` (+${unmatchedNewNames.length - 5})` : "");
        const proceed = await window.UI.formModal({
          title: "تنبيه مطابقة طلبات الانخراط عند الاستيراد",
          desc: `يوجد ${unmatchedNewNames.length} عضو جديد غير مدرج في القائمة الاحتياطية لطلبات الانخراط المقبولة (${preview}). هل تريد متابعة الاستيراد؟`,
          ok: "متابعة الاستيراد",
          fields: []
        });
        if (!proceed) return;
      }
      if(!draftCurrent(d)||!P.hasPerm("members.import")||!v.r?.trim()||!S.canManageRegister(d.club))return;
      if(v.replace && d.rows.some(m=>!parsed.some(x=>!S.isGuest(x)&&sameMember(m,x))))
        return window.UI.toast("لا يمكن شطب الأعضاء بالاستيراد. استعمل الشطب المسبّب من مكتب الجمعيات.","warn");
      matchedImports.forEach(({ member, match }) => {
        match.status = "REGISTERED";
        match.registeredAt = U.today();
        match.registeredMemberMailId = member.mailId;
        member.approvedApplicantId = match.id;
        member.membershipApprovedByGA = true;
      });
      if (v.replace) d.members = parsed;
      else d.members.push(...parsed);

      if(!commitRegister(d,!!v.replace))return;
      const matchSummary = (matchedImports.length || unmatchedNewNames.length)
        ? ` | مطابق احتياطياً: ${matchedImports.length}، غير مدرج احتياطياً: ${unmatchedNewNames.length}`
        : "";
      S.logAudit("استيراد قائمة أعضاء", `${d.assocName}: ${parsed.length} عضو${matchSummary}`, d.wilaya, v.r,S.diff({count:d.rows.length},{count:d.members.length}));
      await S.saveState({ clubId: aid, dossierId: d.id, audit: true });
      window.App.render();
      viewAssoc(aid);
      window.UI.toast(`تم استيراد ${parsed.length} عضو بنجاح${matchedImports.length ? ` (طوبق ${matchedImports.length} من القائمة الاحتياطية)` : ""}.`, unmatchedNewNames.length ? "warn" : "ok");
    });
  }

  /* ------------ 3. بوابة الجمعيات العامة والتقويم ------------ */
  function renderDossierAttachmentsHtml(assocId, dossier) {
    const dAtts = Array.isArray(dossier?.attachments) ? dossier.attachments : [];
    const portalFiles = (window.state.files || []).filter(f =>
      f.assocId === assocId && (!dossier?.id || f.dossierId === dossier.id)
    );
    if (!dAtts.length && !portalFiles.length) {
      return `<div class="small muted">لا توجد وثائق مرفقة بعد.</div>`;
    }
    const items = [
      ...dAtts.filter(att=>!portalFiles.some(f=>f.id===(att.id||att.fileId))).map(att => `<li><b>${U.esc(U.maskSensitiveText(att.name))}</b> <span class="badge b-info">${U.esc(att.category || "مرفق التطبيق")}</span> <span class="small muted">(${U.fmtSize(att.size || 0)})</span></li>`),
      ...portalFiles.map(f => `<li><b>${U.esc(U.maskSensitiveText(f.name))}</b> <span class="badge b-ok">${U.esc(f.category)}</span> <button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${f.id}')">معاينة</button></li>`)
    ];
    return `<ul style="padding-right:18px;margin:6px 0">${items.join("")}</ul>`;
  }

  async function addDossierFiles(id) {
    return runGuarded(`addDossierFiles:${id}`, async () => {
      if (!P.hasPerm("ga.request")) return window.UI.toast("غير مخوّل لإضافة ملفات إلى الطلب.", "err");
      const d = window.state.dossiers.find(x => x.id === id);
      if(d && (!window.App.vis([d]).length || blocked(d.assocId)))return;
      if (!d) return;
      const v = await window.UI.formModal({ title: `إضافة ملف — ${d.assocName}`, ok: "رفع الملف", fields: [{ id: "file", label: "اختر ملفاً", type: "file", required: true }] });
      if (!v?.file) return;
      const up = await M.uploadCore(v.file, { subject: `مرفق طلب جمعية عامة — ${d.assocName}`, category: "وثيقة إدارية", toKey: "central", assocId: d.assocId, dossierId: d.id });
      if (up === false) return;
      if(blocked(d.assocId))return;
      if (up) {
        d.attachments ||= [];
        d.attachments.push({ id: up.id, name: up.name, source: "PORTAL", category: "وثيقة إدارية", size: up.size, date: U.today() });
      }
      await S.saveState({ clubId: d.assocId, dossierId: d.id, files: true });
      window.App.render();
      viewDossier(id);
    });
  }

  async function ensureAssemblyNumber(d) {
    if (d.assemblyNumber) return true;
    try {
      d.assemblyNumber = await U.reserveNumber("ag",d,findA(d.assocId));
      return true;
    } catch {
      window.UI.toast("تعذر حجز رقم الجمعية العامة. أعد المحاولة عند الاتصال.","err");
      return false;
    }
  }

  const periodChoices = [["YEAR","السنة كاملة"],["H1","السداسي الأول"],["H2","السداسي الثاني"]];
  const periodFields = (d={}) => {
    const currentYear = Number((U.today() || "").slice(0, 4)) || new Date().getFullYear();
    const yearOptions = Array.from({ length: 11 }, (_, i) => {
      const y = String(currentYear - i);
      return [y, y];
    });
    const initialYear = String(d.fiscalYear || d.submittedAt?.slice(0, 4) || currentYear);
    if (!yearOptions.some(([y]) => y === initialYear)) yearOptions.push([initialYear, initialYear]);
    return [
      {id:"year", label:"السنة", type:"select", required:true, options:yearOptions, value:initialYear},
      {id:"period", label:"الفترة",type:"select",options:periodChoices,value:d.fiscalPeriod || "YEAR"}
    ];
  };
  let lastAgendaPickerMeta = null;
  function agendaPicker(form) {
    lastAgendaPickerMeta = null;
    const assocSelect = form.querySelector("#f_a");
    const type=form.querySelector("#f_t"), target=form.querySelector("#f_ag");
    const seatsInput = form.querySelector("#f_seats");
    const seatsGroup = seatsInput?.closest(".form-group");
    if (seatsInput) { seatsInput.min = "1"; seatsInput.max = "100"; }
    const box=document.createElement("fieldset");
    box.className="agenda-options";
    const resignationBox = document.createElement("fieldset");
    resignationBox.className = "agenda-options";
    const applicantBox = document.createElement("fieldset");
    applicantBox.className = "agenda-options";
    target.parentNode.before(box, resignationBox, applicantBox);

    let currentMembers = [];
    let currentPendingApps = [];
    let pendingResignations=[];
    const requestFor=m=>pendingResignations.find(x=>sameMember(m,x));
    function renderResignations() {
      const aid = assocSelect?.value;
      const assoc = aid ? findA(aid) : null;
      currentMembers = S.registeredMembers(assoc);
      pendingResignations=Object.values(assoc?.resignationRequests||{}).filter(x=>x?.status==="PENDING_GA");
      resignationBox.innerHTML = "<legend>الاستقالات (مربوطة بقائمة الأعضاء)</legend>" + (
        currentMembers.length
          ? currentMembers.map((m, idx) =>
              `<label class="doc-check-item"><input type="checkbox" name="resignationMember" value="${idx}"><span>${requestFor(m)?"طلب معلّق · ":""}${U.esc(m.name)}${m.position ? ` <span class="small muted">(${U.esc(m.position)})</span>` : ""}</span></label>`
            ).join("")
          : `<div class="small muted">لا توجد قائمة أعضاء مصوتين مسجلة لهذه الجمعية حالياً.</div>`
      );
      currentPendingApps = Object.values(assoc?.membershipApplications || {}).filter(a => a && a.status === "PENDING_GA");
      applicantBox.innerHTML = `<legend>طلبات انخراط أعضاء جدد (الاحتياطيون وبالاسم)</legend>` +
        (currentPendingApps.length
          ? currentPendingApps.map((app, idx) =>
              `<label class="doc-check-item"><input type="checkbox" name="pendingApplicant" value="${idx}" checked><span>${U.esc(app.name)} <span class="small muted ltr">(${U.esc(maskMemberNin(app.nin))})</span></span></label>`
            ).join("")
          : `<div class="small muted" style="grid-column:1/-1">لا توجد طلبات انخراط احتياطية بانتظار الجمعية العامة حالياً.</div>`) +
        `<div style="grid-column:1/-1"><textarea id="f_new_applicants" class="form-input" rows="2" placeholder="أسماء إضافية (اختياري، كل اسم في سطر — يُدرج كبند «قبول انخراط [الاسم]»)"></textarea></div>`;
    }

    function render() {
      const isAGE = type.value === "AGE";
      if (seatsGroup) seatsGroup.style.display = isAGE ? "" : "none";
      if (seatsInput) {
        seatsInput.required = isAGE;
        if (!isAGE) seatsInput.value = "";
      }
      const defaults=window.AT_CONST.MANDATORY_AGENDA_DEFAULTS[type.value] || [];
      const other=["سحب الثقة من الرئيس","تعديل القانون الأساسي",
        "تعديل النظام الداخلي","استحداث فرع رياضي","حذف فرع رياضي","انتخاب محافظ الحسابات","تحديد مبلغ الاشتراك السنوي"];
      const selected=type.value==="AGEx" ? [] : defaults;
      box.innerHTML="<legend>جدول الأعمال</legend>"+[...new Set([...selected,...other])].map(t=>
        `<label class="doc-check-item"><input type="checkbox" name="agenda" value="${U.esc(t)}" ${selected.includes(t)?"checked":""}>${U.esc(t)}</label>`).join("");
    }
    type.addEventListener("change",render);
    assocSelect?.addEventListener("change", renderResignations);
    render();
    renderResignations();
    form.addEventListener("submit",e=>{
      const list=[...box.querySelectorAll(":checked")].map(el=>el.value);
      const selectedResignations = [...resignationBox.querySelectorAll("input[name='resignationMember']:checked")]
        .map(el => currentMembers[Number(el.value)])
        .filter(Boolean);
      const resignationTitles = selectedResignations.map(m => `قبول استقالة ${m.name}`);
      const selectedPendingApps = [...applicantBox.querySelectorAll("input[name='pendingApplicant']:checked")]
        .map(el => currentPendingApps[Number(el.value)])
        .filter(Boolean);
      const rawApplicants = (applicantBox.querySelector("#f_new_applicants")?.value || "").split(/\r?\n/).map(x => x.trim()).filter(Boolean);
      const applicantEntries = selectedPendingApps.map(app => ({
        applicationId: app.id,
        ninTag: app.ninTag || "",
        name: app.name,
        normalizedName: S.normalizeMemberName(app.name)
      }));
      const seenApplicants = new Set(applicantEntries.map(x => x.ninTag || x.normalizedName));
      rawApplicants.forEach(line => {
        const clean = line.replace(/^قبول انخراط\s*[:：\-]?\s*/u, "").trim();
        const norm = S.normalizeMemberName(clean);
        if (clean && !seenApplicants.has(norm)) {
          seenApplicants.add(norm);
          applicantEntries.push({ name: clean, normalizedName: norm });
        }
      });
      const applicantTitles = applicantEntries.map(x => `قبول انخراط ${x.name}`);
      if(!list.length && !resignationTitles.length && !applicantTitles.length && !target.value.trim() && type.value!=="AGE" && !U.$("f_auditors").value.trim()){
        e.preventDefault();e.stopImmediatePropagation();window.UI.toast("اختر بندًا أو أدخل جدول الأعمال.","warn");return;
      }
      lastAgendaPickerMeta = {
        resignationRequests: selectedResignations.map(m => ({
          requestId:requestFor(m)?.id||"",
          mailId: m.mailId || "",
          ninTag: m.ninTag || "",
          name: m.name,
          position: m.position || ""
        })),
        membershipApplicants: applicantEntries
      };
      target.value=[...list, ...resignationTitles, ...applicantTitles, target.value].filter(Boolean).join("\n");
    },true);
  }

  async function requestGA() {
    return runGuarded("requestGA", async () => {
      if (!P.hasPerm("ga.request")) return window.UI.toast("غير مخوّل لإيداع طلب جمعية عامة.", "err");
      const opts = window.App.assocOptions();
      if (!opts.length) return window.UI.toast("لا توجد جمعيات متاحة في نطاقك.", "err");
      const maxFileKB = getSettingsSafe().maxFileKB || DEFAULT_MAX_FILE_KB;
      const v = await window.UI.formModal({
        title: "إيداع طلب عقد جمعية عامة",
        ok: "إيداع الطلب", onOpen:agendaPicker,
        fields: [
          { id: "a", label: "الجمعية", type: "select", options: opts, required: true },
          { id: "t", label: "النوع", type: "select", options: [["AGO", "عادية (AGO)"], ["AGEx", "استثنائية (AGEx)"], ["AGE", "انتخابية (AGE)"]] },
          ...periodFields(),
          { id: "d", label: "التاريخ المقترح", type: "date", value: "", required: true },
          { id: "tm", label: "الساعة", type: "time", value: "", required: true },
          { id: "p", label: "المكان", required: true },
          { id: "f", label: `وثيقة الطلب والملف المرفق (إجباري، <= ${maxFileKB} KB)`, type: "file", required: true },
          { id: "ag", label: "جدول الأعمال الإضافي (كل بند في سطر)", type: "textarea" },
          { id: "seats", label: "عدد مقاعد أعضاء المكتب التنفيذي", type: "number", placeholder:"عدد المقاعد الذي حددته الجمعية" },
          { id: "auditors", label: "المترشحون لمحافظ الحسابات (عند إدراج الانتخاب، ثلاثة أسماء مختلفة على الأقل؛ كل اسم في سطر)", type: "textarea" }
        ]
      });
      const pickerMeta = lastAgendaPickerMeta;
      lastAgendaPickerMeta = null;
      if (!v) return;
      const a = findA(v.a);
      if(blocked(a?.id))return;
      const id = `DOS-${a.id}-${U.uid("GA")}`;
      const agenda = [...new Set(v.ag.split("\n").map(x=>x.trim()).filter(Boolean))];
      const baseMembers = S.registeredMembers(a).map(m=>({...m}));
      const resignationRequests = [...(pickerMeta?.resignationRequests || [])];
      const membershipApplicants = [...(pickerMeta?.membershipApplicants || [])];
      agenda.forEach(item => {
        const resName = S.parseResignationTitle(item);
        if (resName) {
          const norm = S.normalizeMemberName(resName);
          if (!resignationRequests.some(r => S.normalizeMemberName(r.name) === norm)) {
            const foundMember = baseMembers.find(m => S.normalizeMemberName(m.name) === norm);
            resignationRequests.push({
              mailId: foundMember?.mailId || "",
              ninTag: foundMember?.ninTag || "",
              name: foundMember?.name || resName,
              position: foundMember?.position || ""
            });
          }
        }
        const appName = S.parseMembershipRequestTitle(item);
        if (appName) {
          const norm = S.normalizeMemberName(appName);
          if (!membershipApplicants.some(x => x.normalizedName === norm)) {
            membershipApplicants.push({ name: appName, normalizedName: norm });
          }
        }
      });
      const executiveSeats=Number(v.seats);
      const auditorCandidates=S.auditorNames(v.auditors);
      if(v.t==="AGE"&&(!Number.isInteger(executiveSeats)||executiveSeats<1||executiveSeats>100))return window.UI.toast("حدد عدد مقاعد المكتب التنفيذي الذي قررته الجمعية.", "err");
      if((auditorCandidates.length||agenda.some(x=>/(?:انتخاب|اختيار|تعيين|اقتراح).*(?:محافظ|محافظي|محافظو) الحسابات/u.test(x)))&&(auditorCandidates.length<3||auditorCandidates.length>100||auditorCandidates.some(n=>n.length>180)))return window.UI.toast("يلزم إدراج ثلاثة أسماء مختلفة على الأقل لانتخاب محافظ الحسابات.", "err");
      if(auditorCandidates.length&&!agenda.some(x=>/(?:انتخاب|اختيار|تعيين|اقتراح).*(?:محافظ|محافظي|محافظو) الحسابات/u.test(x)))agenda.push("انتخاب محافظ الحسابات");


      const request = {id,wilaya:a.wilaya,assocId:a.id};
      if (!await ensureAssemblyNumber(request)) return;
      const up = await M.uploadCore(v.f, {
        subject: `طلب جمعية عامة (${U.gaType(v.t)}) — ${a.name}`,
        category: "طلب جمعية عامة",
        toKey: "central",
        assocId: a.id,
        dossierId: id
      });
      if (up === false) return;

      const attachments = up ? [{ id: up.id, name: up.name, source: "PORTAL", category: up.category, size: up.size, date: U.today() }] : [];

      Object.assign(request,{
        assocName:a.name,
        type: v.t, status: "PENDING", initialInviteSent: false,
        submittedAt: v.d, time: v.tm, place: v.p, agenda,
        ...(resignationRequests.length ? { resignationRequests } : {}),
        ...(membershipApplicants.length ? { membershipApplicants } : {}),
        ...(v.t==="AGE"?{executiveSeats}:{}), auditorCandidates,
        attachments, source: "PORTAL", fiscalYear:v.year, fiscalPeriod:v.period, guestProofRequired:true,
        members: baseMembers
      });
      if(blocked(a.id))return;
      window.state.dossiers.push(request);

      const q = S.calculateQuorum(request);
      S.notify("طلب جمعية عامة جديد", `${a.name} — ${U.gaType(v.t)} بتاريخ ${v.d} (النصاب المطلوب: ${q.quorumRequired})`, a.wilaya);
      S.logAudit("طلب جمعية عامة", `${a.name}: ${U.gaType(v.t)}`, a.wilaya);
      M.sendMail(`طلب جمعية عامة — ${a.name}`, `النوع: ${U.gaType(v.t)}\nالتاريخ: ${v.d} ${v.tm}\nالمكان: ${v.p}\nالنصاب المطلوب: ${q.quorumRequired}`, noticeTarget("association", a), "GA_REQUEST");
      await S.saveState({ clubId: a.id, dossierId: id, files: Boolean(up), audit: true });
      window.App.render();
      window.UI.toast("تم إيداع طلب الجمعية العامة مع الوثائق المرفقة.", "ok");
    });
  }

  // Codes are independent of account codes and stored only as SHA-256 digests.
  async function prepareRepSession(d) {
    if (!d.repId || d.status !== "APPROVED") {
      delete d.repSession;
      return "";
    }
    if(d.repSession?.repId===d.repId && d.repSession.round===Number(d.convocationRound||1) && Date.parse(d.repSession.expiresAt)>Date.now())return;
    const digest = crypto.getRandomValues(new Uint8Array(32));
    const expiresAt = new Date(Math.max(Date.now() + 86400000, Date.parse(d.submittedAt + "T23:59:59+01:00") + 2 * 86400000)).toISOString();
    d.repSession = { codeHash: Array.from(digest, b => b.toString(16).padStart(2, "0")).join(""),
      round: Number(d.convocationRound || 1), repId: d.repId, expiresAt, issuedAt: new Date().toISOString() };
  }

  async function reviewMinutesMail(id){
    return runGuarded("minutes-mail:"+id, async()=>{
      const user=window.currentUser, arc=window.state.archive.find(a=>a.id===id);
      if(user?.role!=="INSPECTION" || !P.hasPerm("pv.accredit") || !arc?.accreditedAt || arc.wilaya!==user.wilaya)return;
      const refs=[{kind:"association",id:arc.assocId,wilaya:arc.wilaya}];
      if(arc.repId && arc.documentKind!=="NO_QUORUM")refs.push({kind:"representative",id:arc.repId,assocId:arc.assocId,wilaya:arc.wilaya});
      const status=await Promise.all(refs.map(r=>M.previewMinutes(id,r)));
      if(user!==window.currentUser)return;
      const valid=(s)=>s.ok && s.preview && s.visa===arc.inspectionVisa;
      const lines=status.map((s,i)=>(i?"الممثل":"الجمعية")+" — "+(valid(s)?s.recipient+(s.sent?" (مؤكد)":" (غير مؤكد)"):(s.error||"تعذر التحقق")));
      const pending=status.map((s,i)=>valid(s)&&!s.sent?refs[i]:null).filter(Boolean);
      const input=await window.UI.formModal({title:"إرسال المحضر "+arc.inspectionVisa,
        desc:lines.join(" • "),fields:[],ok:pending.length?"إرسال النسخ غير المؤكدة فقط":"إغلاق"});
      if(!input || !pending.length || user!==window.currentUser)return;
      const results=await Promise.all(pending.map(async ref=>{
        const previous=S.getSyncQueue().find(o=>o.kind==="EMAIL_NOTICE" && o.payload?.reportId===id && !o.payload.correctionId &&
          o.payload.recipient?.kind===ref.kind && o.payload.recipient.id===ref.id && (!o.payload.owner || o.payload.owner===user.username));
        if(previous) {
          const r=await M.postNotice(previous.payload,previous.id);
          if(r.ok && r.confirmed) S.dequeueSyncOp(previous.id);
          else S.enqueueSyncOp({...previous,lastError:r.error||"MAIL_UNCONFIRMED"});
          return r;
        }
        return M.sendMail("اعتماد رسمي لمحضر الجمعية العامة — "+arc.assocName+" ("+arc.inspectionVisa+")",
          "رقم المحضر: "+arc.inspectionVisa,{recipient:ref,routeKind:ref.kind},"PV_ACCREDITED",{reportId:id,owner:user.username});
      }));
      window.UI.toast(results.map((r,i)=>(pending[i].kind==="association"?"الجمعية":"الممثل")+" — "+(r.ok&&r.confirmed?"تأكد الإرسال":r.error||"غير مؤكد")).join("، "),results.every(r=>r.ok)?"ok":"warn");
    });
  }

  async function deliverMinutes(arc,subject,body,correctionId) {
    const options={reportId:arc.id,correctionId,owner:window.currentUser?.username};
    const targets=[noticeTarget("association",findA(arc.assocId))];
    if(arc.repId && arc.documentKind!=="NO_QUORUM"){
      const rep=window.state.representatives.find(r=>r.id===arc.repId&&r.wilaya===arc.wilaya);
      targets.push(noticeTarget("representative",{id:arc.repId,wilaya:arc.wilaya,email:rep?.email},{assocId:arc.assocId}));
    }
    const outcomes=await Promise.allSettled(targets.map(t=>M.sendMail(subject,body,t,"PV_ACCREDITED",options)));
    const results=outcomes.map((o,i)=>({label:i?"الممثل":"الجمعية",sent:o.status==="fulfilled" && o.value?.ok===true && o.value?.confirmed===true}));
    return {ok:results.every(x=>x.sent),both:targets.length===2,summary:results.map(x=>x.label+" "+(x.sent?"تم الإرسال":"لم يتأكد الإرسال")).join("، ")};
  }

  function scheduled(d){
    return !!d && /^\d{4}-\d{2}-\d{2}$/.test(d.submittedAt) && /^([01]\d|2[0-3]):[0-5]\d$/.test(d.time) &&
      Number.isFinite(Date.parse(d.submittedAt+"T"+d.time+":00+01:00"));
  }
  async function sendRepSession(id) {
    return runGuarded(`sendRepSession:${id}`, async () => {
      if (!P.hasPerm("ga.approve") && !P.hasPerm("ga.reschedule")) return window.UI.toast("غير مخوّل.", "err");
      const d = window.state.dossiers.find(x => x.id === id);
      if(d && (!window.App.vis([d]).length || blocked(d.assocId)))return;
      if (!d || d.status !== "APPROVED" || (!window.App.isNat() && d.wilaya !== window.currentUser.wilaya)) return;
      if(!scheduled(d)||!d.appointmentConfirmed||S.hasPendingAgeAppeal(d.assocId,id))return;
      const rep = window.state.representatives.find(r => r.id === d.repId && r.status === "APPROVED" && r.wilaya === d.wilaya);
      if (!rep) return window.UI.toast("عيّن ممثلاً معتمداً أولاً.", "warn");
      try { S.ballotPlan(d, window.state.candidates, S.executiveVoteAllowed); } catch(e) { return window.UI.toast("استكمل بيانات الاقتراع قبل إشعار الممثل: "+e.message, "warn"); }
      if (!await ensureAssemblyNumber(d)) return;
      if(blocked(d.assocId))return;
      const commitDecision=beginDecision(d);
      await prepareRepSession(d);
      await commitDecision({ clubId: d.assocId, dossierId: d.id, audit: true });
      const synced = await window.AT_SYNC?.flushSessionChanges(false);
      if (!synced) return window.UI.toast("تعذّر تأكيد مزامنة التكليف؛ أعد المحاولة عند الاتصال.", "warn");
      const delivery = await M.sendMail(`تكليف بحضور جمعية عامة — ${d.assocName}`,
        `مرجع الملف: ${d.id}\nمعرف الجمعية: ${d.assocId}\nالولاية: ${d.wilaya}\nالدورة: ${d.convocationRound || 1}\nالموعد: ${d.submittedAt} ${d.time}\nالمكان: ${d.place}\nافتح «تكليفاتي» في تطبيق الممثل لبدء الجلسة.`, noticeTarget("representative", rep), "REP_ASSIGN",{meetingId:id,stage:"final",schedule:d.submittedAt+" "+d.time});
      return {activated:true,mail:!!delivery.ok};
    });
  }

  async function approveGA(id) {
    return runGuarded(`approveGA:${id}`, async () => {
      if (!P.hasPerm("ga.approve")) return window.UI.toast("غير مخوّل لقبول طلبات الجمعيات العامة.", "err");
      const d = window.state.dossiers.find(x => x.id === id);
      if(d && (!window.App.vis([d]).length || blocked(d.assocId)))return;
      if (!d) return;
      if (S.hasPendingAgeAppeal(d.assocId, d.id)) {
        return window.UI.toast(`الجمعية الانتخابية (AGE) مقفلة تقنياً لوجود طعن قيد الانتظار لدى ${U.roleLabel("DJS-DIRECTOR", d.wilaya)}.`, "err");
      }
      if(d.type==="AGE"&&(!Number.isInteger(Number(d.executiveSeats))||Number(d.executiveSeats)<1||Number(d.executiveSeats)>100))return window.UI.toast("أعد الطلب للجمعية لتحديد عدد مقاعد المكتب التنفيذي قبل الاعتماد.", "warn");
      if((d.auditorCandidates?.length||Object.values(d.agenda||{}).some(x=>/(?:انتخاب|اختيار|تعيين|اقتراح).*(?:محافظ|محافظي|محافظو) الحسابات/u.test(String(x))))&&S.auditorNames(d.auditorCandidates).length<3)return window.UI.toast("يلزم استكمال أسماء محافظي الحسابات من الجمعية قبل الاعتماد.", "warn");
      const reps = window.state.representatives.filter(r => r.status === "APPROVED" && (window.App.isNat() || r.wilaya === d.wilaya));
      const effectiveYear = d.fiscalYear || String(d.submittedAt || "").slice(0, 4) || String(new Date().getFullYear());
      const effectivePeriod = d.fiscalPeriod || "YEAR";
      const periodLabel = U.periodText({ ...d, fiscalYear: effectiveYear, fiscalPeriod: effectivePeriod });
      const dateLabel = d.type === "AGE" ? "تاريخ الجمعية الانتخابية" : "تاريخ الانعقاد";
      const attsBox = `<div class="alert alert-info">
        <b>السنة والفترة المعنية:</b> ${U.esc(periodLabel)}<br>
        <b>${dateLabel}:</b> ${U.esc(d.submittedAt || "")} • <b>الساعة:</b> <span class="ltr">${U.esc(d.time || "")}</span><br>
        <b>المكان:</b> ${U.esc(d.place || "—")}<br>
        <b>الوثائق المرفقة مع الطلب (${d.source === "APP" ? "واردة من تطبيق الجمعية" : "مرفوعة عبر البوابة"}):</b>${renderDossierAttachmentsHtml(d.assocId, d)}
      </div>`;
      const v = await window.UI.formModal({
        title: `اعتماد وقبول طلب الجمعية العامة — ${d.assocName}`,
        alertHtml: attsBox,
        ok: "اعتماد وتعيين الممثل",
        fields: [
          {id:"allowUnpaid",label:"حضور غير المسددين",type:"checkbox",
            checkLabel:"السماح للأعضاء غير المسددين بحضور أشغال الجمعية العامة",
            disabled:getSettingsSafe().allowUnpaidAttendance===false,
            value:getSettingsSafe().allowUnpaidAttendance!==false && d.allowUnpaidAttendance!==false},
          ...Object.values(d.attachments||{}).map((f,i)=>({id:"review_"+i,type:"checkbox",label:"تم الاطلاع على " + (f.name||f.category||"الوثيقة")})),
          { id: "rep", label: "ممثل المديرية المعتمد", type: "select", options: [["", "— اختيار لاحقاً —"], ...reps.map(r => [r.id, `${r.fullName} (${r.grade || ""})`])] },
          { id: "mandAg", label: "نقطة إلزامية إضافية في جدول الأعمال", placeholder: "مثال: تسوية الوضعية المالية العالقة" }
        ]
      });
      if (!v) return;
      const rep = reps.find(r => r.id === v.rep);
      if (v.mandAg && /(?:انتخاب|اختيار|تعيين|اقتراح).*(?:محافظ|محافظي|محافظو) الحسابات/u.test(v.mandAg) && S.auditorNames(d.auditorCandidates).length<3) return window.UI.toast("أكمل أسماء محافظي الحسابات من طلب الجمعية أولاً.", "warn");
      if (!await ensureAssemblyNumber(d)) return;
      if(blocked(d.assocId))return;
      const commitDecision=beginDecision(d);
      if (!d.fiscalYear) Object.assign(d,{fiscalYear:effectiveYear,fiscalPeriod:effectivePeriod});
      const priorApproval={status:d.status,repId:d.repId,allowUnpaidAttendance:d.allowUnpaidAttendance};
      d.allowUnpaidAttendance=getSettingsSafe().allowUnpaidAttendance!==false && v.allowUnpaid;
      d.bureauReviewedDocs=Object.values(d.attachments||{}).filter((f,i)=>v["review_"+i]).map(f=>f.id||f.fileId||f.name);
      d.bureauReviewDate=U.algeriaDate();
      if (v.mandAg && !d.agenda.includes(v.mandAg)) d.agenda.push(`[إلزامي] ${v.mandAg}`);
      Object.assign(d, { status: "APPROVED", time: d.time || "", repId: rep?.id || "", repName: rep?.fullName || "" });

      S.notify("قبول طلب عقد الجمعية العامة", d.assocName+" · "+(scheduled(d)?d.submittedAt+" "+d.time:"في انتظار تحديد الموعد"),d.assocId);
      delete d.repSession;
      S.logAudit("قبول جمعية عامة", `${d.assocName} (${d.submittedAt})`, d.wilaya,null,S.diff(priorApproval,{status:d.status,repId:d.repId,allowUnpaidAttendance:d.allowUnpaidAttendance}));
      await commitDecision({ clubId: d.assocId, dossierId: d.id, audit: true });
      window.App.render();
      window.UI.toast("قُبل الطلب. حدّد الموعد ثم أرسل الاستدعاءات الأولية.","ok");
      viewDossier(id);
    });
  }

  async function rescheduleGA(id) {
    return runGuarded(`rescheduleGA:${id}`, async () => {
      if (!P.hasPerm("ga.reschedule")) return window.UI.toast("غير مخوّل لتعديل الموعد.", "err");
      const d = window.state.dossiers.find(x => x.id === id);
      if(d && (!window.App.vis([d]).length || blocked(d.assocId,d.id)))return;
      if (!d) return;
      const v = await window.UI.formModal({
        title: `تعديل موعد الجمعية العامة — ${d.assocName}`,
        ok: "حفظ الموعد الجديد",
        fields: [
          ...(d.repId?[]:[{id:"rep",label:"ممثل المديرية المعتمد",type:"select",required:true,options:window.state.representatives.filter(r=>r.wilaya===d.wilaya&&r.status==="APPROVED"&&!r.deleted).map(r=>[r.id,r.fullName])}]),
          { id: "d", label: "التاريخ الجديد", type: "date", value: d.secondConvocationDate || d.submittedAt || "", required: true },
          { id: "tm", label: "الساعة", type: "time", value: d.time || "", required: true },
          { id: "p", label: "المكان", value: d.place, required: true },
          ...(d.submittedAt?[{ id:"r",label:"تعليل تعديل الموعد",type:"textarea",required:getSettingsSafe().enforceReasonRequired!==false }]:[])
        ]
      });
      if (!v) return;
      if(blocked(d.assocId,d.id) || !window.state.dossiers.includes(d))return;
      const auditBefore={repId:d.repId,status:d.status,submittedAt:d.submittedAt,time:d.time,place:d.place,appointmentConfirmed:d.appointmentConfirmed};
      const incident=S.fieldRecord(d);
      if(incident?.review && (!v.r?.trim() || Date.parse(v.d+"T"+v.tm+":00+01:00")<=Date.now()))
        return window.UI.toast("حدّد موعدًا مستقبليًا وأدخل تعليل المعالجة.","warn");
      const commitDecision=beginDecision(d);
      if(incident?.review){
        d.fieldHistory=[...Object.values(d.fieldHistory||{}),{sessionId:incident.sessionId,phase:incident.phase,at:incident.updatedAt,decision:"RESCHEDULE"}];
        d.initialInviteSent=false;
      }
      if(!d.repId){
        const rep=window.state.representatives.find(r=>r.id===v.rep && r.wilaya===d.wilaya && r.status==="APPROVED"&&!r.deleted);
        if(!rep)return window.UI.toast("عيّن ممثلاً معتمدًا.","warn");
        Object.assign(d,{repId:rep.id,repName:rep.fullName});
      }
      const oldDate = d.submittedAt;
      if (d.status === "POSTPONED" && d.outcome === "NO_QUORUM" && Number(d.convocationRound || 1) === 1) {
        const [year, month, day] = String(oldDate).split("-").map(Number);
        const expected = new Date(year, month - 1, day + 8);
        const expectedDate = `${expected.getFullYear()}-${String(expected.getMonth() + 1).padStart(2, "0")}-${String(expected.getDate()).padStart(2, "0")}`;
        if (v.d !== expectedDate) return window.UI.toast(`يجب برمجة الجلسة الثانية بعد ثمانية أيام، بتاريخ ${expectedDate}.`, "err");
      }
      delete d.repSession;
      delete d.appointmentConfirmedAt;
      delete d.initialInviteIssued;
      delete d.finalInviteSent;
      d.initialInviteSent=false;d.appointmentConfirmed=false;
      delete d.date;
      Object.assign(d, { submittedAt: v.d, time: v.tm, place: v.p });
      if (d.status === "POSTPONED" && d.outcome === "NO_QUORUM" && Number(d.convocationRound || 1) === 1) {
        d.convocationRound = 2;
        d.secondConvocationPreparedAt = U.today();
        d.status = "APPROVED";
      } else if (d.status === "POSTPONED") {
        d.status = "APPROVED";
      }
      S.logAudit("تعديل موعد جمعية عامة", `${d.assocName}: ${oldDate} ← ${v.d}`, d.wilaya, v.r,S.diff(auditBefore,{repId:d.repId,status:d.status,submittedAt:d.submittedAt,time:d.time,place:d.place,appointmentConfirmed:d.appointmentConfirmed}));
      S.notify("تعديل موعد جمعية عامة", `${d.assocName}: الموعد الجديد ${v.d} ${v.tm}`, d.assocId);
      await commitDecision({ clubId: d.assocId, dossierId: d.id, audit: true });
      window.App.render();
      window.UI.toast("حُفظ الموعد. يمكنك الآن إرسال الاستدعاءات الأولية.","ok");
      viewDossier(id);
    });
  }

  async function postponeGA(id) {
    return runGuarded(`postponeGA:${id}`, async () => {
      if (!P.hasPerm("ga.reject")) return window.UI.toast("غير مخوّل لتأجيل جمعية عامة.", "err");
      const d = window.state.dossiers.find(x => x.id === id);
      if(d && (!window.App.vis([d]).length || blocked(d.assocId)))return;
      if (!d) return;
      const r = await window.UI.askReason(`تأجيل الجمعية العامة: ${d.assocName}`, "تُضبط حالة الطلب على «مؤجلة» مع تعليل مكتوب إلزامي.");
      if (r === null) return;
      if(blocked(d.assocId))return;
      const auditBefore={status:d.status};
      const commitDecision=beginDecision(d);
      d.status = "POSTPONED";
      d.decisionNote = r;
      S.notify("تأجيل الجمعية العامة", `${d.assocName}: ${r}`, d.assocId);
      S.logAudit("تأجيل جمعية عامة", d.assocName, d.wilaya, r,S.diff(auditBefore,{status:d.status}));
      await commitDecision({ clubId: d.assocId, dossierId: d.id, audit: true });
      window.App.render();
      window.UI.toast("تم تسجيل حالة الجمعية العامة كـ «مؤجلة» مع التعليل.", "ok");
    });
  }

  async function cancelGA(id) {
    return runGuarded(`cancelGA:${id}`, async () => {
      if (!P.hasPerm("ga.cancel")) return window.UI.toast("غير مخوّل لإلغاء طلب جمعية عامة.", "err");
      const d = window.state.dossiers.find(x => x.id === id);
      if(d && (!window.App.vis([d]).length || blocked(d.assocId,d.id)))return;
      if (!d || ["HELD", "ARCHIVED", "ACCREDITED"].includes(d.status)) return;
      const reason = await window.UI.askReason(`إلغاء طلب الجمعية العامة: ${d.assocName}`, "سيبقى الطلب محفوظاً في السجل الرقمي بحالة ملغاة لتعليل الإجراء.");
      if (reason === null) return;
      if(blocked(d.assocId,d.id) || !window.state.dossiers.includes(d) || (S.fieldRecord(d)?.review && !reason?.trim()))return;
      const auditBefore={status:d.status};
      const commitDecision=beginDecision(d);
      d.status = "CANCELED";
      d.cancelReason = reason;
      d.canceledAt = U.today();
      S.logAudit("إلغاء طلب جمعية عامة", d.assocName, d.wilaya, reason,S.diff(auditBefore,{status:d.status}));
      S.notify("إلغاء طلب جمعية عامة", `${d.assocName}: ${reason}`, d.assocId);
      await commitDecision({ clubId: d.assocId, dossierId: d.id, audit: true });
      window.App.render();
      window.UI.toast("أُلغي الطلب مع الاحتفاظ بتعليله في سجل التدقيق.", "ok");
    });
  }

  async function addAgenda(id) {
    return runGuarded(`addAgenda:${id}`, async () => {
      if (!P.hasPerm("ga.agenda")) return window.UI.toast("غير مخوّل لإضافة نقاط جدول الأعمال.", "err");
      const d = window.state.dossiers.find(x => x.id === id);
      if(d && (!window.App.vis([d]).length || blocked(d.assocId)))return;
      if (!d) return;
      const v = await window.UI.formModal({
        title: `إضافة نقطة إلزامية لجدول أعمال ${d.assocName}`,
        fields: [
          { id: "p", label: "النقطة الإلزامية", required: true },
          { id: "mand", label: "تصنيف", type: "checkbox", checkLabel: "وسمها كنقطة إلزامية من طرف مكتب الجمعيات", value: true },
          { id: "auditors", label: "الأسماء المقترحة بمحضر طلب الجمعية (لبند انتخاب محافظ الحسابات فقط)", type:"textarea", value:S.auditorNames(d.auditorCandidates).join("\n") }
        ]
      });
      if (!v || blocked(d.assocId)) return;
      if(/(?:انتخاب|اختيار|تعيين|اقتراح).*(?:محافظ|محافظي|محافظو) الحسابات/u.test(v.p)){
        const names=S.auditorNames(v.auditors);
        if(names.length<3||names.length>100||names.some(n=>n.length>180))return window.UI.toast("يلزم ثلاثة أسماء مختلفة على الأقل.", "err");
        d.auditorCandidates=names;
      }
      d.agenda.push(v.mand ? `[إلزامي] ${v.p}` : v.p);
      const resName = S.parseResignationTitle(v.p);
      if (resName) {
        d.resignationRequests = Array.isArray(d.resignationRequests) ? d.resignationRequests : Object.values(d.resignationRequests || {});
        const norm = S.normalizeMemberName(resName);
        if (!d.resignationRequests.some(r => S.normalizeMemberName(r.name) === norm)) {
          const foundMember = S.splitRoster(d).members.find(m => m && S.normalizeMemberName(m.name) === norm);
          d.resignationRequests.push({
            mailId: foundMember?.mailId || "",
            ninTag: foundMember?.ninTag || "",
            name: foundMember?.name || resName,
            position: foundMember?.position || ""
          });
        }
      }
      const appName = S.parseMembershipRequestTitle(v.p);
      if (appName) {
        d.membershipApplicants = Array.isArray(d.membershipApplicants) ? d.membershipApplicants : Object.values(d.membershipApplicants || {});
        const norm = S.normalizeMemberName(appName);
        if (!d.membershipApplicants.some(x => x.normalizedName === norm)) {
          d.membershipApplicants.push({ name: appName, normalizedName: norm });
        }
      }
      delete d.repSession; // assignment must be renewed when the ballot plan changes

      S.logAudit("إضافة نقطة جدول أعمال", `${d.assocName}: ${v.p}`, d.wilaya);
      await S.saveState({ clubId: d.assocId, dossierId: d.id, audit: true });
      window.App.render();
    });
  }

  async function sendInvites(id) {
    return runGuarded(`sendInvites:${id}`, async () => {
      if (!P.hasPerm("ga.invites")) return window.UI.toast("غير مخوّل لإرسال الاستدعاءات.", "err");
      const d = window.state.dossiers.find(x => x.id === id);
      if(d && (!window.App.vis([d]).length || blocked(d.assocId)))return;
      if (!d) return;
      if (S.hasPendingAgeAppeal(d.assocId, d.id)) {
        return window.UI.toast("قفل الجمعية الانتخابية (AGE): لا يمكن إرسال الاستدعاءات أو حزمة الممثل ما دام هناك طعن قيد الانتظار.", "err");
      }
      if(!scheduled(d)||d.status!=="APPROVED")return window.UI.toast("حدّد تاريخ الاجتماع وساعته بعد قبول الطلب.","warn");
      const final=!!d.appointmentConfirmed, stage=final?"final":"initial", schedule=d.submittedAt+" "+d.time;
      if(final&&!d.repSession)return;
      const label=final?"استدعاء نهائي":"استدعاء أولي";
      const current=()=>window.state.dossiers.includes(d)&&!S.fieldLock(d.assocId)&&d.status==="APPROVED"&&
        final===!!d.appointmentConfirmed&&schedule===d.submittedAt+" "+d.time;
      const q = S.calculateQuorum(d);
      const members = d.members || [];
      if (!members.length) return window.UI.toast("لا توجد استدعاءات أو تذكيرات لإرسالها في قائمة هذا الملف.", "info");
      members.forEach(member => { member.mailId ||= U.uid("MEM"); });
      const routing = await M.getNoticeRouting();
      if (!routing.ok) return window.UI.toast(`تعذّر تحديد وضع إرسال الاستدعاءات (${routing.error}).`, "err");
      const invitedCount = q.paidVotingCount + q.nonVotingCount;
      S.notify(label+" لحضور الجمعية العامة", d.assocName+" · "+schedule+" · "+d.place, d.assocId);
      S.logAudit("إرسال الاستدعاءات والتذكيرات", `${d.assocName} (استدعاء للأعضاء والحضور المدعوين: ${invitedCount}، تذكير مالي: ${q.unpaidVotingCount})`, d.wilaya);
      await S.saveState({ clubId: d.assocId, dossierId: d.id, audit: true });
      if(!current())return;
      let confirmed=0,attempts=0;
      const opts={mode:routing.mode,meetingId:id,stage,schedule};
      const rep=window.state.representatives.find(x=>x.id===d.repId&&x.wilaya===d.wilaya&&x.status==="APPROVED");
      if(!final && rep){
        const result=await M.sendMail("إشعار أولي بمهمة تمثيل المديرية — "+d.assocName,
          "نحيطكم علمًا ببرمجة الجمعية العامة بتاريخ "+d.submittedAt+" على الساعة "+d.time+" في "+d.place+"، وسيصلكم التكليف النهائي بعد تأكيد الموعد.",
          noticeTarget("representative",rep),"REP_ASSIGN",opts);
        attempts++;if(result.ok)confirmed++;
      }
      for(const member of members){
        if(!current())return;
        const unpaid=!S.isGuest(member)&&!member.paid;
        const reminder=!unpaid?"":final?"\nحالة الاشتراك عند التأكيد غير مسدّد. لا يُحتسب الحضور في النصاب ولا يحقّ التصويت.":"\nيرجى تسوية الاشتراك قبل تأكيد الموعد.";
        const attendance=unpaid&&d.allowUnpaidAttendance===false?"إشعار بموعد الجمعية العامة":label+" لحضور الجمعية العامة";
        const body=(attendance.startsWith("إشعار")?"نُعلمكم بانعقاد":"يسرّنا دعوتكم لحضور")+" الجمعية العامة يوم "+d.submittedAt+" على الساعة "+d.time+" في "+d.place+"."
          +reminder+"\nجدول الأعمال\n"+Object.values(d.agenda||{}).map((x,i)=>(i+1)+". "+x).join("\n");
        const target=noticeTarget("members",member,{id:member.mailId,assocId:d.assocId,dossierId:id,wilaya:d.wilaya});
        const result=await M.sendMail(attendance+" — "+d.assocName,body,target,"INVITES",opts);
        attempts++;if(result.ok)confirmed++;
      }
      if(!current())return;
      if(final)d.finalInviteSent=confirmed===attempts;
      else{d.initialInviteIssued=true;d.initialInviteSent=confirmed===attempts;}
      if(Number(d.convocationRound||1)>=2&&confirmed===attempts)d.secondConvocationSentAt=U.today();
      await S.saveState({clubId:d.assocId,dossierId:id});
      window.App.render();
      viewDossier(id);
      window.UI.toast(label+" · تأكد إرسال "+confirmed+" من "+attempts+" رسالة."+(confirmed===attempts?"":" راجع طابور الإرسال."),confirmed===attempts?"ok":"warn");
      return {attempts,confirmed};
    });
  }

  function voteResultsHtml(items,r){
    const rows=Object.values(items||{});
    if(!rows.length)return "";
    return `<table dir="rtl" style="width:100%;border-collapse:collapse" border="1" cellpadding="6">
      <thead style="color:white;background:#075e43"><tr><th>المداولة ونتيجتها</th><th>نعم</th><th>لا</th><th>امتناع</th></tr></thead>
      <tbody>${rows.map(v=>`<tr style="break-inside:avoid"><td>${U.esc(U.voteSentence(v,r))}</td>${[v.yes,v.no,v.abstain].map(n=>`<td style="text-align:center">${U.esc(n||0)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  }
  function electionResultsHtml(r) {
    return Object.values(r.electionResults||{}).map(item=>`<section class="pv-doc-para"><h4>${U.esc(item.title)}</h4>
      <p>المقاعد: ${U.esc(item.seats)} — المؤهلون: ${U.esc(item.eligibleVoterCount)}</p>
      ${Object.values(item.rounds||{}).map(round=>`<p>الاقتراع ${U.esc(round.round)}: ${U.esc(round.ballotsCast)} أوراق، منها ${U.esc(round.blank)} بيضاء / ملغاة</p><table dir="rtl" style="width:100%;border-collapse:collapse" border="1" cellpadding="6"><thead style="color:white;background:#075e43"><tr><th>المترشح</th><th>الأصوات</th></tr></thead><tbody>${Object.values(round.candidateVotes||{}).map(c=>`<tr><td>${U.esc(c.name)}</td><td>${U.esc(c.votes)}</td></tr>`).join("")}</tbody></table>`).join("")}
      <b>المنتخبون: ${Object.values(item.elected||{}).map(c=>U.esc(c.name)).join(" • ")}</b></section>`).join("");
  }
  function ballotError(e) {
    return ({REP_EXECUTIVE_SEATS_REQUIRED:"عدد مقاعد المكتب التنفيذي غير محدد في طلب الجمعية.",REP_AUDITOR_CANDIDATES_REQUIRED:"أدرج ثلاثة أسماء مختلفة على الأقل لانتخاب محافظ الحسابات.",REP_ELECTION_CANDIDATES_REQUIRED:"قوائم المترشحين المقبولين لا تكفي للمقاعد المطلوبة.",REP_BALLOT_INVALID:"أعداد الاقتراع غير متوافقة مع عدد الناخبين والمقاعد.",REP_BALLOT_RUNOFF_REQUIRED:"النتيجة غير محسومة؛ يلزم اقتراع إضافي."})[e?.message]||"تعذر التحقق من الاقتراع.";
  }
  async function collectBallot(item,cap) {
    if(cap<1){window.UI.toast("لا يوجد مؤهلون للاقتراع على هذا البند.", "err");return null;}
    let rounds=[], pool=item.candidates, seats=item.seats;
    for(let i=0;i<20;i++){
      const v=await window.UI.formModal({title:item.title+" — "+(i?"اقتراع إضافي":"الاقتراع الأول"),desc:`عدد المؤهلين: ${cap} | المقاعد المتبقية: ${seats}. سجّل نتائج الاقتراع المجمعة؛ التأكيد لا ينتخب شخصًا آليًا عند التعادل.`,
        ok:"احتساب النتيجة",fields:[{id:"cast",label:"عدد الأوراق المستلمة",type:"number",required:true},{id:"blank",label:"أوراق بيضاء / ملغاة",type:"number",value:"0",required:true},...pool.map((c,k)=>({id:"c"+k,label:c.name+" — عدد الأصوات",type:"number",value:"0",required:true}))]});
      if(!v)return null;
      const next={ballotsCast:Number(v.cast),blank:Number(v.blank),candidateVotes:pool.map((c,k)=>({candidateId:c.id,votes:Number(v["c"+k])}))};
      if(next.ballotsCast!==cap){window.UI.toast("يجب تسجيل ورقة لكل حاضر مخوّل بالتصويت.","warn");continue;}
      let evaluated;
      try{evaluated=S.evaluateBallot(item,[...rounds,next],cap);}catch(e){window.UI.toast(ballotError(e),"err");continue;}
      rounds.push(next);
      if(evaluated.resolved)return evaluated;
      pool=evaluated.nextCandidates;seats=evaluated.remainingSeats;
      window.UI.toast("لم تحسم المقاعد المتبقية؛ يقتصر الاقتراع الإضافي على القائمة المعنية.","warn");
    }
    window.UI.toast("تعذر حسم الاقتراع؛ لا تحفظ نتيجة نهائية غير محسومة.","warn");return null;
  }
  async function completeSession(id) {
    return runGuarded(`completeSession:${id}`, async () => {
      if (!P.hasPerm("ga.complete")) return window.UI.toast("غير مخوّل لإكمال الجلسة وتجهيز المحضر.", "err");
      const d = window.state.dossiers.find(x => x.id === id);
      if(d && (!window.App.vis([d]).length || blocked(d.assocId)))return;
      if (!d) return;
      if (S.hasPendingAgeAppeal(d.assocId, d.id)) {
        return window.UI.toast("قفل الجمعية الانتخابية (AGE): يوجد طعن قيد الانتظار لم يُبت فيه من طرف المدير.", "err");
      }
      const q = S.calculateQuorum(d);
      if (q.paidVotingCount < 1) return window.UI.toast("لا يمكن إعداد محضر قبل ربط قائمة أعضاء قانونيين مصوتين بالجمعية.", "err");
      const pres = d.members.find(m => m.position === "رئيس الجمعية");
      const policySettings=getSettingsSafe();
      let plan;
      try{plan=S.ballotPlan(d,window.state.candidates,(type,title)=>S.executiveVoteAllowed(type,title,policySettings));}
      catch(e){return window.UI.toast(ballotError(e),"err");}
      const normalPlan=plan.filter(x=>x.kind==="YES_NO_ABSTAIN");
      const agendaList=normalPlan.map(x=>x.title);
      const existingVotes = Array.isArray(d.voteItems) ? d.voteItems : [];
      const agendaAllowsExecutive=normalPlan.map(x=>x.executiveAllowed);
      const voteFields = agendaList.flatMap((title, index) => {
        const old = existingVotes[index] || {};
        const policyNote = agendaAllowsExecutive[index] ? "" : " (دون المكتب التنفيذي)";
        return [
          ...(U.feeItem(title)?[{id:"fee_"+index,label:title+" — المبلغ المقترح بالدينار",type:"number", value:old.proposedFee||""}]:[]),
          { id: `vote_yes_${index}`, label: `${index + 1}. ${title}${policyNote} — نعم`, type: "number", value: String(old.yes ?? 0) },
          { id: `vote_no_${index}`, label: `${index + 1}. ${title}${policyNote} — لا`, type: "number", value: String(old.no ?? 0) },
          { id: `vote_abstain_${index}`, label: `${index + 1}. ${title}${policyNote} — ممتنعون`, type: "number", value: String(old.abstain ?? 0) }
        ];
      });
      const priorAttendance = Array.isArray(d.attendanceSheet) ? d.attendanceSheet : [];
      const attendanceFields = d.members.map((member, index) => {
        const category = window.AT_CONST.MEMBER_CATEGORIES[member.category] || window.AT_CONST.MEMBER_CATEGORIES.GENERAL;
        const status = S.isGuest(member) ? "حاضر دون تصويت" : member.paid ? (member.category === "EXECUTIVE" && ["AGO","AGEx"].includes(d.type) ? "مسدد؛ أهلية التصويت حسب البند" : "مسدد وله حق التصويت") : "غير مسدد؛ حضور فقط";
        return {
          disabled: !U.canAttend(member,d,policySettings),
          id: `attendee_${index}`,
          label: `حضور: ${member.name}`,
          type: "checkbox",
          checkLabel: U.canAttend(member,d,policySettings) ? `${member.name} — ${member.position || category.label} (${status})` : member.name+" — غير مخوّل للحضور",
          value: U.canAttend(member,d,policySettings) && Boolean(priorAttendance[index]?.signed)
        };
      });
      const v = await window.UI.formModal({
        title: `تجهيز المحضر وإكمال الجلسة — ${d.assocName}`,
        desc: `النصاب المطلوب ${q.quorumRequired} من أصل ${q.paidVotingCount} أعضاء مسددين.`,
        onOpen:form=>form.querySelectorAll('[id^="f_fee_"]').forEach(el=>{el.min="0";el.step="0.01";}),
        ok: "إكمال وإرسال للمفتشية",
        fields: [
          ...attendanceFields,
          { id: "openedBy", label: "اسم وصفة من افتتح الجلسة", value:d.openedBy||"", placeholder:"الاسم والصفة كما سجلهما الممثل" },
          { id: "startTime", label: "ساعة افتتاح الجلسة (من تطبيق الممثل)", type: "time", value: d.time || "16:00", required: true },
          { id: "endTime", label: "ساعة رفع الجلسة", type: "time", value: "19:00", required: true },
          { id: "votingMethod", label: "طريقة التصويت / الاقتراع", value: d.type === "AGE" ? "الاقتراع السري" : "التصويت بالرمز الإلكتروني" },
          { id: "presName", label: "الرئيس المنتخب / الممارس", value: pres?.name || "", required: true },
          { id: "presNin", label: "رقم التعريف الوطني للرئيس (NIN)", value: pres?.nin || "", required: true },
          ...window.AT_CONST.INSPECTION_ATTACHMENTS.map((label,i)=>({id:"carried_"+i,label:"استلم الممثل — "+label,type:"checkbox"})),
          {id:"carriedOther",label:"وثائق أخرى استلمها الممثل",type:"textarea"},
          ...voteFields,
          { id: "summary", label: "ملاحظات الممثل (اختيارية)", type: "textarea" }
        ]
      });
      if (!v) return;
      if (agendaList.some((title,index) => S.executiveVoteAllowed(d.type,title,getSettingsSafe()) !== agendaAllowsExecutive[index])) {
        return window.UI.toast("تغيرت أهلية تصويت أعضاء المكتب أثناء تجهيز المحضر. أعد فتح النموذج لتطبيق الإعدادات الحالية.", "warn");
      }
      if(blocked(d.assocId))return;
      const attendees = d.members.map((member, index) => ({ ...member, signed: Boolean(v[`attendee_${index}`]) }));
      if (attendees.some(m=>m.signed&&!U.canAttend(m,d,getSettingsSafe()))) return window.UI.toast("راجع صلاحية الحضور وإثبات الصفة.","err");
      if (!await ensureAssemblyNumber(d)) return;
      const carriedDocs=window.AT_CONST.INSPECTION_ATTACHMENTS.filter((_,i)=>v["carried_"+i])
        .concat((v.carriedOther||"").split("\n").map(x=>x.trim()).filter(Boolean));
      const reportMeta={totalMemberCount:q.votingCount,assemblyNumber:d.assemblyNumber,reportCode:U.uid("REP"),carriedDocs,
        fiscalYear:d.fiscalYear||String(d.submittedAt).slice(0,4),fiscalPeriod:d.fiscalPeriod||"YEAR"};
      const presentNum = attendees.filter(m => m.signed && !S.isGuest(m) && m.paid).length;
      const presentUnpaid = attendees.filter(m => m.signed && !S.isGuest(m) && !m.paid).length;
      const presentNonVoting = attendees.filter(m => m.signed && S.isGuest(m)).length;
      if (presentNum < q.quorumRequired) {
        const reason = await window.UI.askReason(`تعذر انعقاد ${d.assocName} لعدم اكتمال النصاب`, "سيُحرر محضر يثبت عدم اكتمال النصاب. في الدعوة الأولى يحدد النظام موعد الدعوة الثانية بعد ثمانية أيام.");
        if (reason === null) return;
        const [year, month, day] = String(d.submittedAt).split("-").map(Number);
        const secondDate = new Date(year, month - 1, day + 8);
        const secondDateText = Number(d.convocationRound || 1) === 1 ? `${secondDate.getFullYear()}-${String(secondDate.getMonth() + 1).padStart(2, "0")}-${String(secondDate.getDate()).padStart(2, "0")}` : "";
        if(blocked(d.assocId))return;
        const commitDecision=beginDecision(d);
      d.status = "POSTPONED";
        d.postponedReason = reason;
        d.postponedAt = U.today();
        d.secondConvocationDate = secondDateText;
        d.convocationRound = Number(d.convocationRound || 1);
        d.outcome = "NO_QUORUM";
        d.decisionNote = `عدم اكتمال النصاب (${presentNum}/${q.quorumRequired}). ${reason}`;
        const report = {
          id: `PV-NQ-${d.assocId}-${Date.now().toString(36)}`, dossierId: d.id, convocationRound: Number(d.convocationRound || 1), documentKind: "NO_QUORUM",
          source: d.source || "", wilaya: d.wilaya, repId: d.repId || "", assocId: d.assocId, assocName: d.assocName,
          type: d.type, ...reportMeta, accredited: false, heldAt: d.submittedAt,
          startTime: v.startTime || d.time || "", endTime: v.endTime || "", repName: d.repName || "",
          place: d.place, presentCount: presentNum, presentUnpaidCount: presentUnpaid, presentNonVotingCount: presentNonVoting,
          totalVotingCount: q.paidVotingCount, quorumRequired: q.quorumRequired, quorumMet: false,
          attendanceSheet: attendees.map((m, idx) => ({ num: String(idx + 1).padStart(2, "0"), name: m.name,...(m.labelBox?{labelBox:m.labelBox,ninTag:m.ninTag}:{}), position: m.position, idNumber: m.nin, category: m.category, paid: Boolean(m.paid), signed: Boolean(m.signed) })),
          agenda: [], voteItems: [], checkedDocs: [], outcome: "NO_QUORUM",
          summary: `محضر إثبات عدم اكتمال النصاب: حضر ${presentNum} من الأعضاء المسددين، بينما النصاب المطلوب ${q.quorumRequired}. غير المسددين لا يُحتسبون في النصاب ولا يصوتون. سبب التعذر: ${reason}. ${secondDateText ? `حُددت الجلسة الثانية بتاريخ ${secondDateText}، وتتطلب حضور مصوّت مسدّد واحد على الأقل.` : "تُراجع الحالة لدى الجهة المخولة."}`
        };
        d.noQuorumReportId = report.id;
        window.state.results.push(report);
        S.logAudit("تأجيل جمعية عامة لعدم اكتمال النصاب", d.assocName, d.wilaya, d.decisionNote);
        S.logAudit("تحرير محضر عدم اكتمال النصاب", `${d.assocName}: الجلسة الثانية ${secondDateText}`, d.wilaya);
        S.notify("تأجيل جمعية عامة لعدم اكتمال النصاب", `${d.assocName}: ${d.decisionNote}`, d.assocId);
        await commitDecision({ clubId: d.assocId, dossierId: d.id, governance: true, audit: true });
        window.App.render();
        return window.UI.toast(secondDateText ? `حُرر محضر عدم اكتمال النصاب وحدد موعد الجلسة الثانية في ${secondDateText}.` : "حُرر محضر عدم اكتمال النصاب للدعوة الثانية.", "warn");
      }


      const voteItems = agendaList.map((title, index) => {
        const yes = Number(v[`vote_yes_${index}`] || 0);
        const no = Number(v[`vote_no_${index}`] || 0);
        const abstain = Number(v[`vote_abstain_${index}`] || 0);
        const executiveAllowed = agendaAllowsExecutive[index];
        const eligibleVoterCount = S.eligibleAgendaVoters(attendees, d.type, title, policySettings);
        return { title, yes, no, abstain, ...(U.feeItem(title)?{proposedFee:U.feeValue(v["fee_"+index])}:{}), unanimous: yes > 0 && no === 0 && abstain === 0,
          executiveAllowed, eligibleVoterCount, excludeExecNote: executiveAllowed ? "" : "أعضاء المكتب التنفيذي مستثنون من التصويت وفق القاعدة المعتمدة لهذا البند." };
      });
      if(voteItems.some(x=>U.feeItem(x.title)&&!x.proposedFee)) return window.UI.toast("أدخل المبلغ المقترح لبند الاشتراك.","warn");
      const electionResults=[];
      for(const item of plan.filter(x=>x.kind!=="YES_NO_ABSTAIN")){
        const result=await collectBallot(item,S.eligibleAgendaVoters(attendees,d.type,item.title,policySettings));
        if(!result)return;
        electionResults.push(result);
      }
      let currentPlan;
      try{currentPlan=S.ballotPlan(d,window.state.candidates,(type,title)=>S.executiveVoteAllowed(type,title,getSettingsSafe()));}catch(e){return window.UI.toast(ballotError(e),"err");}
      if(JSON.stringify(currentPlan)!==JSON.stringify(plan))return window.UI.toast("تغيرت قواعد الاقتراع أثناء الجلسة؛ أعد المراجعة قبل حفظ المحضر.","warn");
      let voteDefect = "";
      const rejectedItems = [];
      for (const vote of voteItems) {
        if (![vote.yes, vote.no, vote.abstain].every(Number.isInteger) || [vote.yes, vote.no, vote.abstain].some(n => n < 0)) {
          return window.UI.toast(`عدد الأصوات غير صالح للبند: ${vote.title}.`, "err");
        }
        const cast = vote.yes + vote.no;
        if (vote.eligibleVoterCount < 1 || cast + vote.abstain !== vote.eligibleVoterCount) {
          return window.UI.toast(`أدخل نتائج صحيحة لبند «${vote.title}»: يجب أن يساوي مجموع الأصوات بما فيها الامتناع عدد المؤهلين لهذا البند (${vote.eligibleVoterCount}). إذا لم يوجد مؤهلون، يحال البند إلى الجهة المختصة دون نتيجة مصطنعة.`, "err");
        }
        if (vote.yes * 2 <= cast) rejectedItems.push(vote);
        if (vote.no > vote.yes) voteDefect = voteDefect || vote.title;
      }
      const forcedElection = d.type !== "AGE" && Boolean(voteDefect);
      const newElectionDossier = forcedElection ? {
        id: U.uid(`DOS-AGE-${d.assocId}`), wilaya: d.wilaya, assocId: d.assocId, assocName: d.assocName,
        type: "AGE", status: "PENDING", initialInviteSent: false, submittedAt: "", time: "", place: d.place,
        agenda: [...(window.AT_CONST.MANDATORY_AGENDA_DEFAULTS.AGE || [])],
        members: S.splitRoster(d).members.map(m => ({ ...m })), source: "SYSTEM",
        triggeredByDossierId: d.id, decisionNote: `أُنشئت بعد رفض التصويت في «${voteDefect}» بالأغلبية.`
      } : null;
      const commitDecision=beginDecision(d,findA(d.assocId));
      if (forcedElection) {
        const assoc = findA(d.assocId);
        if (assoc) {
          assoc.executiveBoardStatus = "RESIGNATION_REQUIRED";
          assoc.electionRequired = true;
        }
        window.state.dossiers.push(newElectionDossier);
        d.outcome = "NO_CONFIDENCE";
        d.boardResignationRequired = true;
        d.newElectionDossierId = newElectionDossier.id;
      } else if (rejectedItems.length) {
        d.outcome = "NO_MAJORITY";
      } else {
        d.outcome = "APPROVED_BY_MAJORITY";
      }
      d.status = "HELD";
      const attendanceSheet = attendees.map((m, idx) => ({
        num: String(idx + 1).padStart(2, "0"),
        name: m.name,...(m.labelBox?{labelBox:m.labelBox,ninTag:m.ninTag}:{}),
        position: m.position,
        idNumber: m.nin,
        category: m.category,
        paid: Boolean(m.paid),
        signed: Boolean(m.signed)
      }));

      window.state.results.push({
        id: `PV-${d.assocId}-${Date.now().toString(36)}`,
        dossierId: d.id, convocationRound: Number(d.convocationRound || 1),
        source: d.source || "",
        wilaya: d.wilaya,
        repId: d.repId || "",
        assocId: d.assocId,
        assocName: d.assocName,
        type: d.type,
        ...reportMeta,
        accredited: false,
        heldAt: d.submittedAt,
        startTime: v.startTime || d.time || "16:00",
        endTime: v.endTime || "19:00",
        repName: d.repName || "ممثل مديرية الشباب والرياضة",
        openedBy:v.openedBy||"", openingNote:d.openingNote||"",
        place: d.place,
        subscriptionFee: voteItems.find(x=>x.proposedFee && x.yes>x.no)?.proposedFee || "",
        presidentName: electionResults.find(x=>x.kind==="PRESIDENT")?.elected[0]?.name||v.presName,
        presidentTag:pres?.nin===v.presNin?pres?.ninTag||"":"",
        presidentNin: electionResults.some(x=>x.kind==="PRESIDENT")?(window.state.candidates.find(c=>c.id===electionResults.find(x=>x.kind==="PRESIDENT").elected[0]?.id)?.nin||""):v.presNin,
        presentCount: presentNum,
        presentUnpaidCount: presentUnpaid,
        presentNonVotingCount: presentNonVoting,
        totalVotingCount: q.paidVotingCount,
        execPresentCount: attendees.filter(m => m.signed && m.paid && m.category === "EXECUTIVE").length,
        generalPresentCount: attendees.filter(m => m.signed && m.paid && m.category === "GENERAL").length,
        quorumRequired: q.quorumRequired,
        quorumMet: presentNum >= q.quorumRequired,
        votingMethod: v.votingMethod || "الاقتراع السري",
        agenda: plan.map(x=>x.title),
        voteItems, electionResults,
        outcome: d.outcome,
        boardResignationRequired: Boolean(d.boardResignationRequired),
        newElectionDossierId: d.newElectionDossierId || "",
        attendanceSheet,
        voteCodesSheet: Array.isArray(d.voteCodesSheet) ? d.voteCodesSheet : [],
        checkedDocs: [],
        summary: `${v.summary}${forcedElection ? `\n\nنتيجة التصويت: رُفض بند «${voteDefect}» بأصوات «لا» أكثر من «نعم». يسجل المحضر وجوب استقالة المكتب المسير، وقد فُتح طلب جمعية انتخابية جديدة برقم ${newElectionDossier.id}. الإجراءات القانونية خارج المنصة.` : rejectedItems.length ? `\n\nنتيجة التصويت: لم تحصل البنود التالية على أغلبية تتجاوز 50٪: ${rejectedItems.map(x => x.title).join("، ")}.` : ""}`
      });

      if (forcedElection) {
        S.notify("رفض تصويت وفتح جمعية انتخابية", `${d.assocName}: أصوات «لا» أكثر من «نعم» في «${voteDefect}». يسجل المحضر استقالة المكتب المسير المطلوبة، ويفتح ملف جمعية انتخابية جديدة.`, d.assocId);
        S.logAudit("فتح جمعية انتخابية بعد رفض التصويت", `${d.assocName}: ${newElectionDossier.id}`, d.wilaya, `البند: ${voteDefect}`);
      }
      S.notify("محضر جاهز للتدقيق الرقابي", `أُحيل محضر ${d.assocName} إلى ${U.roleLabel("INSPECTION", d.wilaya)} للاعتماد.`, d.wilaya);
      S.logAudit("تجهيز المحضر وإكمال الجلسة", `${d.assocName} (الحضور: ${presentNum}/${q.quorumRequired})`, d.wilaya);
      await commitDecision({ clubId: d.assocId, dossierId: d.id, governance: true, audit: true });
      window.App.render();
      window.UI.toast("تم إكمال الجلسة، تنظيف الترشيحات المؤقتة، وإحالة المحضر للمفتشية.", "ok");
    });
  }

  // Keep the wire format used by both clients. Only this meeting receives
  // the additional row. Neither an invitation nor a signature creates membership.
  function bureauScope(d) {
    const user=window.currentUser, club=findA(d?.assocId);
    if(!d || !club || !user || !P.hasPerm("members.add") || !S.canAmendMeeting(d))return null;
    if(user.role!=="ADMIN-ALL" && (user.role!=="DJS-BUREAU" || user.wilaya!==d.wilaya))return null;
    if(club.wilaya!==d.wilaya || !window.App.vis(window.state.dossiers).includes(d) ||
       !window.App.vis(window.state.associations).includes(club))return null;
    return club;
  }

  function missingMembers(d,club) {
    const rows=Object.values(d.members||{});
    return S.registeredMembers(club).filter(m=>(m.mailId || m.ninTag || idNin_(m.nin)) &&
      !rows.some(row=>sameMember(m,row)));
  }

  async function includesIdentity(rows,member) {
    if(rows.some(row=>sameMember(row,member)))return true;
    // Older lists may contain a plain ID and the newer register only a tag.
    if(idNin_(member.nin) && await previousMember_(rows,member.nin))return true;
    if(member.ninTag)for(const row of rows){
      const n=idNin_(row.nin);
      if(n && await tag_(n)===member.ninTag)return true;
    }
    return false;
  }

  const addGuest = id => amendRoster(id,false);
  const restoreRegistrant = id => amendRoster(id,true);
  function amendRoster(id,restore) {
    return runGuarded("roster:"+id,async()=>{
      const d=window.App.vis(window.state.dossiers).find(x=>x.id===id);
      const club=bureauScope(d);
      const warn=msg=>window.UI.toast(msg,"warn");
      if(!club)return warn("لا يمكن تعديل قائمة هذا الاجتماع.");
      const user=window.currentUser, session=d.repSession, status=d.status;
      const confirmed=!!d.appointmentConfirmed, assigned=!!session || confirmed || status==="APPROVED";
      const list=d.members, initial=Object.values(list||{}), registered=S.registeredMembers(club);
      const unchanged=(rows,before)=>rows.length===before.length && rows.every((row,i)=>row===before[i]);
      const current=()=>user===window.currentUser && bureauScope(d)===club &&
        status===d.status && session===d.repSession && confirmed===!!d.appointmentConfirmed &&
        list===d.members && unchanged(Object.values(d.members||{}),initial) &&
        unchanged(S.registeredMembers(club),registered);
      const stale=()=>warn("تغيرت بيانات الاجتماع أو الصلاحية. أعد فتح الملف.");
      const missing=missingMembers(d,club);
      if(restore && !missing.length)return warn("كل المنخرطين مدرجون في القائمة.");
      const applications=Object.values(club.membershipApplications||{}).filter(a=>
        a.status==="PENDING_GA" && a.id && a.ninTag && a.identityBox && a.labelBox);
      const positions=["ممثل الأنصار","مدرب","طبيب","مدير فني","ممثل الرياضيين","مدعو"];
      const title=restore?"استدراك منخرط":"إضافة مدعو";
      const v=await window.UI.formModal({
        title:title+" — "+d.assocName,
        desc:restore?"يُنسخ المنخرط من سجل الجمعية بصفته وحالة تسديده الحاليتين.":"الدعوة لهذا الاجتماع فقط. لا تمنح عضوية أو حق التصويت ولا تُحتسب في النصاب.",
        fields:[
          ...(restore?[
            {id:"member",label:"المنخرط غير المدرج",type:"select",required:true,options:missing.map((m,i)=>
              [String(i),m.name+" — "+m.position+" · "+(m.paid?"مسدد":"غير مسدد")])}
          ]:[
            ...(applications.length?[{id:"application",type:"select",label:"مصدر البيانات",
              options:[["","مدعو جديد"],...applications.map(a=>[a.id,"طالب انخراط — "+a.name])]}]:[]),
            {id:"n",label:"الاسم الكامل",required:true},
            {id:"nin",label:"رقم التعريف الوطني",privateInput:true,required:true},
            ...memberIdentityFields,
            {id:"email",type:"email",label:"البريد الإلكتروني"},
            {id:"position",label:"صفة المدعو",type:"select",options:positions.map(x=>[x,x])},
            {id:"proof",label:"وثيقة إثبات الصفة",type:"file",accept:"image/*,.pdf",required:true}
          ]),
          {id:"reason",label:"التعليل الكتابي",type:"textarea",required:true},
          ...(assigned?[{id:"beforeStart",type:"checkbox",checkLabel:"تأكدت من الممثل أن الجلسة لم تبدأ بعد"}]:[])
        ],
        onOpen:form=>{
          const select=form.querySelector("#f_application");
          if(!select)return;
          select.onchange=()=>{
            for(const key of ["n","nin","email","position",...memberIdentityFields.map(f=>f.id)]){
              const el=form.querySelector("#f_"+key);
              el.disabled=el.closest(".form-group").hidden=!!select.value;
            }
          };
        }
      });
      if(!v)return;
      if(!current())return stale();
      const reason=String(v.reason||"").trim();
      if(!reason)return warn("التعليل الكتابي إلزامي.");
      if(assigned && v.beforeStart!==true)return warn("تحقق من الممثل قبل تعديل القائمة.");
      let member, file, application;
      if(restore){
        const source=missing.find((m,i)=>String(i)===v.member);
        if(!source || !missingMembers(d,club).includes(source))return stale();
        if(await includesIdentity(initial,source))return warn("المنخرط مدرج بالفعل.");
        member={...source};
      }else{
        if(!v.proof?.size)return warn("أرفق وثيقة إثبات الصفة.");
        if(v.application){
          application=applications.find(a=>a.id===v.application);
          if(!application)return stale();
          const {name,nin,ninTag,identityBox,labelBox,email}=application;
          member={name,nin,ninTag,identityBox,labelBox,email:email||"",position:"طالب انخراط",applicationId:application.id};
        }else{
          if(!positions.includes(v.position) || !v.n?.trim() || idNin_(v.nin).length!==18)
            return warn("تحقق من الاسم والصفة ورقم التعريف الوطني المكون من 18 رقمًا.");
          const proof=await memberIdentity_(d,v.nin,v.n,v);
          if(!proof || proof.error)return identityWarning_(proof);
          member={...proof,name:v.n,email:v.email||"",position:v.position};
        }
        if(await includesIdentity([...registered,...initial],member))return warn("الشخص موجود في السجل أو في قائمة الاجتماع.");
        if(!current())return stale();
        file=await M.uploadCore(v.proof,{subject:"إثبات صفة الحضور",category:"إثبات الصفة",
          storageOnly:true,toKey:"central",assocId:club.id,dossierId:d.id});
        if(!file?.id)return;
        Object.assign(member,{mailId:U.uid("MEM"),category:"NON_VOTING",guestOnly:true,paid:false,proofFileId:file.id});
      }
      if(!current() || (application && (application.status!=="PENDING_GA" ||
        !Object.values(club.membershipApplications||{}).includes(application))))return stale();
      if(file)d.attachments=[...Object.values(d.attachments||{}),
        {id:file.id,name:file.name,size:file.size,category:"إثبات الصفة"}];
      d.members=[...initial,member];
      S.logAudit(title,[club.name,d.assemblyNumber||d.id,member.mailId,assigned?"تأكيد عدم بدء الجلسة":""].filter(Boolean).join(" · "),d.wilaya,reason,S.diff({count:initial.length},{count:d.members.length}));
      await S.saveState({clubId:club.id,dossierId:d.id,audit:true});
      window.App.render();
      viewDossier(d.id);
    });
  }

  function meetingRosterHtml(d) {
    const {members,guests}=S.splitRoster(d);
    const club=bureauScope(d), missing=club?missingMembers(d,club):[];
    const report=S.meetingReport(d) || (Number(d.convocationRound||1)===1 && Object.values(d.attendanceSheet||{}).length ? d : null);
    const principals=new Set(Object.values(report?.proxies||{}).filter(p=>p.status==="ACTIVE" && p.principalId).map(p=>p.principalId));
    const signed=Object.values(report?.attendanceSheet||{}).filter(m=>m.signed===true);
    const represented=m=>m.byProxy===true || principals.has(m.memberId);
    const inPerson=signed.filter(m=>!represented(m)), byProxy=signed.filter(represented);
    const officials=Object.values(report?.officialAttendees||{});
    const row=(m,info)=>`<tr><td><bdi>${U.esc(m.name||"—")}</bdi></td><td>${U.esc(m.position||m.role||"—")}</td><td>${info}</td></tr>`;
    const group=(title,rows,label)=>`<details style="margin:10px 0"><summary style="cursor:pointer"><b>${title} (${rows.length})</b></summary>
      ${window.UI.table(["الاسم","الصفة",label],rows,"لا توجد أسماء في هذه القائمة.")}</details>`;
    return `<section class="panel" style="margin-top:14px">
      <h3>المشاركون والحضور · الدعوة ${Number(d.convocationRound||1)}</h3>
      <p class="small muted">تخص هذه القائمة الاجتماع الحالي. المدعوون والحضور الرسمي خارج النصاب والتصويت.</p>
      ${group("المنخرطون في قائمة الاجتماع",members.map(m=>row(m,U.badge(m.paid?"مسدد":"غير مسدد",m.paid?"ok":"warn"))),"الاشتراك")}
      ${group("المدعوون",guests.map(m=>row(m,U.canAttend(m,d,getSettingsSafe())?"مستوفى":"ينقص إثبات الصفة")),"إثبات الصفة")}
      ${club?`<div class="row-actions"><button type="button" class="btn btn-sm" data-id="${U.esc(d.id)}" onclick="AT_FLOWS.addGuest(this.dataset.id)">إضافة مدعو</button>
        ${missing.length?`<button type="button" class="btn btn-sm" data-id="${U.esc(d.id)}" onclick="AT_FLOWS.restoreRegistrant(this.dataset.id)">استدراك منخرط (${missing.length})</button>`:""}</div>`:""}
      <h4>الحضور الفعلي</h4>
      ${report?.attendanceSheet?
        group("الحضور الشخصي",inPerson.map(m=>row(m,S.isGuest(m)?"مدعو":"منخرط")),"الفئة")+
        group("الممثَّلون بوكالة",byProxy.map(m=>row(m,"بالوكالة")),"نوع الحضور")
        :'<p class="small muted">لم يصل كشف الحضور لهذه الدعوة بعد.</p>'}
      ${report?group("الحضور الرسمي",officials.map(m=>row(m,"رسمي")),"الفئة"):""}
    </section>`;
  }

  function blocked(aid,reviewId){
    const r=S.fieldLock(aid);
    if(!r || (r.review && reviewId===r.dossierId))return false;
    window.UI.toast(r.label+" · التعديلات مجمّدة لهذه الجمعية.","warn");
    return true;
  }
  function fieldPanel(d){
    const r=S.fieldRecord(d);
    if(!r)return d.status==="APPROVED" && d.repSession?.codeHash ?
      `<div data-field-session="RS-${U.esc(d.repSession.codeHash.slice(0,32))}" class="small muted">بانتظار استلام التكليف</div>`:"";
    const stamp=v=>Number.isFinite(Date.parse(v))?new Date(v).toLocaleString("ar-DZ",{timeZone:"Africa/Algiers"}):"—";
    const counts=r.summaryCounts||{}, num=k=>Math.max(0,Number(counts[k])||0);
    const canRead=["DJS-BUREAU","DJS-DIRECTOR","ADMIN-ALL","INSPECTION"].includes(window.App.role());
    return `<section class="panel" data-field-session="${U.esc(r.sessionId)}">
      <h3>متابعة سير الجلسة</h3>
      <p>${U.badge(r.label,r.review?"danger":"info")} · ${r.review?"تُعالج الحالة بإجراء إداري معلّل. لم يُنشأ محضر عدم نصاب.":"التعديلات الإدارية مجمّدة"}</p>
      <p>استلام التكليف ${stamp(r.receivedAt)} · آخر تحديث ${stamp(r.updatedAt)} · آخر مزامنة للبيانات ${stamp(r.lastSyncAt)}</p>
      ${r.lastSyncAt?`<p>المنخرطون الحاضرون شخصيًا ${num("personal")} · بالوكالة ${num("represented")} · المدعوون الحاضرون ${num("guests")} · الرسميون ${num("officials")}</p>
      <p>المسددون المحتسبون ${num("paid")} · البنود المكتملة ${num("items")}</p>`:""}
      ${r.phase==="NOT_HELD" && r.event==="DEADLINE"?"<p>انقضت ساعتان على الموعد دون تأكيد فتح التكليف.</p>":""}
      ${Number(r.transfers)>0?`<p>مرات نقل الجلسة إلى جهاز بديل ${Number(r.transfers)}</p>`:""}
      ${canRead && (r.lastSyncAt || r.emergencyType)?`<button class="btn btn-sm" data-id="${U.esc(d.id)}" onclick="AT_FLOWS.fieldReason(this)">${r.emergencyType?"عرض التعليل وكشف الحضور":"عرض آخر كشف حضور متزامن"}</button>`:""}
    </section>`;
  }
  async function fieldReason(button){
    const u=window.currentUser,d=window.App.vis(window.state.dossiers).find(x=>x.id===button.dataset.id);
    const r=S.fieldRecord(d);
    if(!r || !["DJS-BUREAU","DJS-DIRECTOR","ADMIN-ALL","INSPECTION"].includes(u?.role))return;
    try{
      const response=await fetch(window.AT_CONFIG.staticBridgeUrl,{method:"POST",credentials:"omit",
        headers:{"Content-Type":"text/plain;charset=utf-8"},body:JSON.stringify({action:"fieldReason",
          role:u.role,username:u.username,code:u.code,assocId:d.assocId,wilaya:d.wilaya,dossierId:d.id,sessionId:r.sessionId})});
      const data=await response.json();
      if(!data.ok || u!==window.currentUser || !button.isConnected)throw Error();
      const el=document.createElement("p");
      el.style.whiteSpace="pre-line";
      const rows=data.attendance, people=Object.values(d.members||{});
      const list=(rows?.signed||[]).map(id=>{
        const m=people[Number(id.slice(2))-1];
        return [m?.name||"—",m?.position||"",rows.represented.includes(id)?"بالوكالة":"شخصيًا"].join(" · ");
      });
      for(const x of rows?.officials||[])list.push(x.name+" · "+x.role+" · رسمي");
      el.textContent=[data.reason,...list].filter(Boolean).join("\n")||"لا يوجد حضور مسجّل بعد.";
      button.replaceWith(el);
    }catch{window.UI.toast("تعذّر عرض التعليل. تحقق من الاتصال والصلاحية.","warn");}
  }

  S.subscribe("state:changed", evt => {
    if (!window.currentUser || evt?.source !== "remote" || !window.App?.vis) return;
    if (["INPUT","TEXTAREA","SELECT"].includes(document.activeElement?.tagName)) return;
    const session=document.querySelector?.("#modal.open [data-field-session]");
    if (!session) return;
    const dossier=window.App.vis(window.state.dossiers).find(d=>d.repSession?.codeHash &&
      "RS-"+d.repSession.codeHash.slice(0,32)===session.dataset.fieldSession);
    if (dossier) viewDossier(dossier.id);
  });

  function viewDossier(id) {
    const d = window.App.vis(window.state.dossiers).find(x => x.id === id);
    if (!d) return;
    const [l, c] = S.fieldRecord(d)?.review?[S.fieldRecord(d).label,"danger"]:U.gaStatus(d.status);
    const q = S.calculateQuorum(d);
    const ageLocked = S.hasPendingAgeAppeal(d.assocId, d.id);
    const field=S.fieldRecord(d), locked=S.fieldLock(d.assocId);
    const editable = !locked && !["HELD", "ARCHIVED", "ACCREDITED", "CANCELED"].includes(d.status);
    const review=field?.review && locked?.sessionId===field.sessionId;
    const isBureau = window.App.role() === "DJS-BUREAU";
    const canRequest = P.hasPerm("ga.request") || isBureau;
    const canAgenda = P.hasPerm("ga.agenda") || isBureau;
    const canReject = P.hasPerm("ga.reject") || isBureau;
    const canReschedule = P.hasPerm("ga.reschedule") || isBureau;
    const canApprove = P.hasPerm("ga.approve") || isBureau;
    const canCancel = P.hasPerm("ga.cancel") || isBureau;
    const dropdownActions = [
      canRequest && editable
        ? `<button type="button" class="btn btn-sm" onclick="AT_FLOWS.addDossierFiles('${U.esc(d.id)}')">إضافة ملفات</button>`
        : "",
      canAgenda && editable
        ? `<button type="button" class="btn btn-sm" onclick="AT_FLOWS.addAgenda('${U.esc(d.id)}')">إضافة نقطة لجدول الأعمال</button>`
        : "",
      canReject && editable && ["PENDING", "APPROVED"].includes(d.status)
        ? `<button type="button" class="btn btn-sm btn-warn" onclick="AT_FLOWS.postponeGA('${U.esc(d.id)}')">تأجيل بتعليل</button>`
        : "",
      canReschedule && (editable || review)
        ? `<button type="button" class="btn btn-sm" onclick="AT_FLOWS.rescheduleGA('${U.esc(d.id)}')">تعديل الموعد</button>`
        : ""
    ].join("");
    const primaryAction = locked ? "" : d.status === "PENDING" && canApprove
      ? `<button type="button" class="btn btn-sm btn-primary" ${ageLocked ? "disabled" : ""} onclick="AT_FLOWS.approveGA('${U.esc(d.id)}')">اعتماد الطلب وتعيين الممثل</button>`
      : d.status==="APPROVED" && canApprove
        ? !scheduled(d)||!d.repId ? '<button class="btn btn-primary" onclick="AT_FLOWS.rescheduleGA(this.dataset.id)" data-id="'+U.esc(d.id)+'">تحديد الموعد</button>'
          : !d.initialInviteIssued&&!d.initialInviteSent ? `<button class="btn btn-primary" ${ageLocked?"disabled":""} data-id="${U.esc(d.id)}" onclick="AT_FLOWS.sendInvites(this.dataset.id)">إرسال الاستدعاءات الأولية</button>`
          : !d.appointmentConfirmed||!d.repSession ? `<button class="btn btn-primary" ${ageLocked?"disabled":""} data-id="${U.esc(d.id)}" onclick="AT_FLOWS.confirmGAAppointment(this.dataset.id)">تأكيد الموعد وإرسال الاستدعاءات النهائية</button>`
          : U.badge("تم تأكيد الموعد","ok")
        : "";
    const actions = locked && !review ? "" : `<section class="panel" style="margin-top:14px"><h3>إجراءات الطلب</h3>
      <div class="row-actions">
        ${canCancel && (editable || review) ? `<button type="button" class="btn btn-sm btn-danger" onclick="AT_FLOWS.cancelGA('${U.esc(d.id)}')">إلغاء الطلب بتعليل</button>` : ""}
        ${primaryAction}
        ${dropdownActions ? `<details style="margin-inline-start:auto;min-width:180px">
          <summary class="btn btn-sm" style="list-style:none;cursor:pointer">المزيد من الإجراءات</summary>
          <div class="row-actions" style="margin-top:8px;padding:8px;border:1px solid var(--border);border-radius:8px">${dropdownActions}</div>
        </details>` : ""}
      </div>
    </section>`;
    window.UI.openModal(
      `${d.assocName} — ${U.gaType(d.type)}`,
      `<p>${U.badge(l, c)} ${ageLocked ? U.badge("مقفلة بسبب طعن معلق", "danger") : ""} &nbsp; ${U.esc(d.submittedAt)} ${U.esc(d.time || "")} — ${U.esc(d.place || "")}</p>
       <p>رقم الجمعية العامة <bdi>${U.esc(d.assemblyNumber||"—")}</bdi> · ${U.esc(U.periodText(d))}</p>
       ${d.repName ? `<p class="small muted" style="margin-top:4px">ممثل المديرية المكلّف: <b>${U.esc(d.repName)}</b></p>` : ""}
       ${d.decisionNote ? `<div class="alert alert-warn" style="margin-top:8px">${U.esc(U.maskSensitiveText(d.decisionNote))}</div>` : ""}
       <div class="quorum-box" style="margin-top:10px">
         <b>النصاب القانوني (${q.ratioLabel}):</b> الأعضاء المسددون: <b>${q.paidVotingCount}</b> / ${q.votingCount} — النصاب: <b>${q.quorumRequired}</b> — مستثنون دون تصويت: ${q.nonVotingCount}
       </div>
       ${fieldPanel(d)}
       ${meetingRosterHtml(d)}
       <h3 style="margin:10px 0 4px">الوثائق المرفقة بالطلب (${d.source === "APP" ? "من تطبيق الجمعية" : "من البوابة"})</h3>
       ${renderDossierAttachmentsHtml(d.assocId, d)}
       ${d.type==="AGE"?`<div class="alert alert-info">مقاعد المكتب التنفيذي المطلوبة من الجمعية: <b>${U.esc(d.executiveSeats||"غير محدد")}</b></div>`:""}
       ${S.auditorNames(d.auditorCandidates).length?`<div class="alert alert-info"><b>المترشحون لمحافظ الحسابات:</b> ${S.auditorNames(d.auditorCandidates).map(U.esc).join(" • ")}</div>`:""}
       <h3 style="margin:10px 0 4px">جدول الأعمال</h3>
       <ol style="padding-right:20px">${(d.agenda || []).map(a => `<li>${U.esc(U.maskSensitiveText(a))}</li>`).join("") || "<li>—</li>"}</ol>${actions}`
      , true
    );
  }

  /* ------------ 4. الترشحات والطعون ------------ */
  async function addCand() {
    return runGuarded("addCand", async () => {
      if (!P.hasPerm("cand.submit")) return window.UI.toast("غير مخوّل لتقديم أو تسجيل ترشح.", "err");
      const maxFileKB = getSettingsSafe().maxFileKB || DEFAULT_MAX_FILE_KB;
      const v = await window.UI.formModal({
        title: "تسجيل ملف ترشح",
        desc: `إرفاق ملف الوثائق إجباري (بحد أقصى ${maxFileKB} كيلوبايت للملف).`,
        ok: "حفظ الترشح",
        fields: [
          { id: "a", label: "الجمعية", type: "select", options: window.App.assocOptions(), required: true },
          { id: "n", label: "اسم المترشح", required: true },
          { id: "nin", label: "رقم التعريف الوطني (NIN)", required: true },
          { id: "p", label: "فئة الترشح", type: "select", options: [["PRESIDENT","رئاسة الجمعية"],["EXECUTIVE","عضوية المكتب التنفيذي"]] },
          { id: "f", label: "ملف الوثائق (إجباري)", type: "file", required: true }
        ]
      });
      if (!v) return;
      const a = findA(v.a);
      if(blocked(a?.id))return;
      const d = window.state.dossiers.filter(x => x.assocId === a.id).slice(-1)[0];
      const f = await M.uploadCore(v.f, { subject: `ملف ترشح — ${v.n}`, category: "ملف ترشح", toKey: "central", assocId: a.id, dossierId: d?.id || "" });
      if (f === false) return;

      if(blocked(a.id))return;
      const candidateTag=await tag_(idNin_(v.nin));
      if(blocked(a.id))return;
      window.state.candidates.push({
        ninTag:candidateTag,id: U.uid("CND"), wilaya: a.wilaya, dossierId: d?.id || "", assocId: a.id,
        assocName: a.name, name: v.n, nin: v.nin, candidateGroup:v.p, position:v.p==="PRESIDENT"?"رئيس الجمعية":"عضو المكتب التنفيذي", status: "PENDING",
        decisionNote: "", fileId: f?.id || "", driveUrl: ""
      });
      S.notify("ترشح جديد", `${v.n} (${v.p==="PRESIDENT"?"رئاسة الجمعية":"عضوية المكتب التنفيذي"}) — ${a.name}`, a.wilaya);
      S.logAudit("تقديم ترشح", `${v.n} — ${a.name}`, a.wilaya);
      await S.saveState({ clubId: a.id, dossierId: d?.id || "", files: true, audit: true });
      window.App.render();
    });
  }

  async function confirmGAAppointment(id) {
    return runGuarded(`confirmGAAppointment:${id}`, async () => {
      if (!P.hasPerm("ga.approve")) return window.UI.toast("غير مخوّل لتأكيد موعد الجمعية العامة.", "err");
      const d = window.state.dossiers.find(x => x.id === id);
      if(d && (!window.App.vis([d]).length || blocked(d.assocId)))return;
      if (!d || d.status !== "APPROVED") return window.UI.toast("لا يمكن تأكيد الموعد إلا لجمعية عامة مقبولة ومبرمجة.", "warn");
      if (S.hasPendingAgeAppeal(d.assocId, d.id)) return window.UI.toast("لا يمكن تأكيد موعد الجمعية الانتخابية مع وجود طعن معلّق.", "err");
      if (!d.repId) return window.UI.toast("عيّن ممثلاً معتمداً للمديرية قبل تأكيد الموعد.", "warn");

      if(blocked(d.assocId))return;
      if(!scheduled(d)||!(d.initialInviteIssued||d.initialInviteSent))return window.UI.toast("حدّد الموعد وأرسل الاستدعاءات الأولية أولًا.","warn");
      if(!P.hasPerm("ga.invites") || !window.state.representatives.some(r=>r.id===d.repId&&r.wilaya===d.wilaya&&r.status==="APPROVED"))return window.UI.toast("تحقق من صلاحية الإرسال ومن اعتماد الممثل.","warn");
      if(d.appointmentConfirmed && d.repSession)return;
      try{S.ballotPlan(d,window.state.candidates,S.executiveVoteAllowed);}catch(e){return window.UI.toast("استكمل بيانات الاقتراع قبل تأكيد الموعد.","warn");}
      if(!await ensureAssemblyNumber(d) || blocked(d.assocId) || !window.state.dossiers.includes(d))return;
      const commitDecision=beginDecision(d);
      const confirmedBefore=!!d.appointmentConfirmed;
      d.appointmentConfirmed = true;
      d.appointmentConfirmedAt = U.today();
      S.logAudit("تأكيد موعد جمعية عامة", `${d.assocName}: ${d.submittedAt} ${d.time} — ${d.place}`, d.wilaya,null,S.diff({appointmentConfirmed:confirmedBefore},{appointmentConfirmed:true}));
      await commitDecision({ clubId: d.assocId, dossierId: d.id, audit: true });
      const grant=await sendRepSession(id);
      if(!grant?.activated)return window.UI.toast("لم تتأكد مزامنة التكليف. راجع الاتصال قبل إعادة الإرسال.","warn");
      await sendInvites(id);
      if(!grant.mail)window.UI.toast("فُعّل التكليف ولم يتأكد وصول إشعار الممثل.","warn");
      window.App.render();
    });
  }

  async function decideCand(id, ok) {
    return runGuarded(`decideCand:${id}:${ok}`, async () => {
      if (!P.hasPerm("cand.decide")) return window.UI.toast("غير مخوّل للتأشير على الترشحات.", "err");
      const c = window.state.candidates.find(x => x.id === id);
      if(blocked(c?.assocId))return;
      if (!c) return;
      let note = "";
      if (!ok) {
        note = await window.UI.askReason(`رفض ترشح: ${c.name}`, "الرفض يتطلب تعليلاً كتابياً إلزامياً.");
        if (note === null) return;
      } else {
        note = "ملف مستوفٍ للشروط القانونية";
      }
      if(blocked(c.assocId))return;
      const auditBefore={status:c.status};
      const commitDecision=beginDecision(c);
      c.status = ok ? "APPROVED" : "REJECTED";
      c.decisionNote = note;
      S.notify(ok ? "قبول ترشح" : "رفض ترشح", `${c.name}: ${ok ? "مقبول" : "مرفوض — " + note}`, c.assocId);
      S.logAudit(ok ? "قبول ترشح" : "رفض ترشح", `${c.name} (${c.assocName})`, c.wilaya, ok ? "" : note,S.diff(auditBefore,{status:c.status}));
      await commitDecision({ clubId: c.assocId, audit: true });
      window.App.render();
    });
  }

  function rejectedElection(c){
    if(!c||c.status!=="REJECTED"||S.fieldLock(c.assocId)||!window.App.vis([c]).length)return false;
    const d=window.state.dossiers.find(d=>d.id===c.dossierId && d.assocId===c.assocId && d.wilaya===c.wilaya);
    return !!d && d.type==="AGE" && !d.deleted && ["APPROVED","PENDING","POSTPONED"].includes(d.status);
  }
  function canAppeal(c){
    return rejectedElection(c)&&!window.state.appeals.some(p=>p.dossierId===c.dossierId&&p.candidateId===c.id);
  }

  async function referCandAsAppeal(id) {
    return runGuarded(`referCandAsAppeal:${id}`, async () => {
      if (!P.hasPerm("appeal.register") && !P.hasPerm("cand.refer_appeal")) {
        return window.UI.toast("غير مخوّل بتقديم طعن في الترشح.", "err");
      }
      const c = window.state.candidates.find(x => x.id === id);
      if(blocked(c?.assocId))return;
      if(!canAppeal(c))return window.UI.toast("الطعن متاح لملف ترشح انتخابي مرفوض فقط.","warn");
      const v = await window.UI.formModal({
        title: `تقديم طعن في رفض الترشح — ${c.name}`,
        ok: "تقديم الطعن وإحالته للمدير",
        fields: [
          { id: "email", label: "البريد الإلكتروني للمعني", type: "email", value: c.email||"", required: true },
          { id: "subj", label: "مبررات الطعن", type: "textarea", value: `طعن في رفض الترشح لمنصب ${c.position}. سبب الرفض السابق: ${c.decisionNote}`, required: true },
          { id: "f", label: "مرفق اختياري", type: "file" }
        ]
      });
      if (!v) return;
      let fileId = "";
      if (v.f) {
        const up = await M.uploadCore(v.f, { subject: `طعن ترشح — ${c.name}`, category: "طعن", toKey: "central", assocId: c.assocId, dossierId: c.dossierId });
        if (up === false) return;
        fileId = up?.id || "";
      }
      if(blocked(c.assocId))return;
      if(!canAppeal(c)||!window.state.candidates.includes(c))return;
      window.state.appeals.push({
        candidateId:c.id, candidateGroup:S.candidateGroup(c),ninTag:c.ninTag||"",mailId:c.mailId||"",
        id: U.uid("APP"), wilaya: c.wilaya, dossierId: c.dossierId, assocId: c.assocId, assocName: c.assocName,
        appellant: c.name, nin: c.nin, email: v.email, appealType: "CANDIDACY", position: c.position,
        subject: v.subj, status: "PENDING", decisionNote: "", fileId, source: "CANDIDACY_APPEAL", createdAt: U.today()
      });

      S.notify("إحالة طعن جديد للمدير", `طعن ${c.name} (${c.assocName}) قيد الانتظار`, c.wilaya);
      S.logAudit("طعن في رفض ترشح", `${c.name} — ${c.assocName}`, c.wilaya);
      await S.saveState({ clubId: c.assocId, dossierId: c.dossierId, files: Boolean(fileId), audit: true });
      window.App.render();
      window.UI.toast("أُحيل الطعن في رفض الترشح إلى المدير.", "ok");
    });
  }

  async function addAppeal(){
    if(!P.hasPerm("appeal.register"))return;
    const list=window.state.candidates.filter(canAppeal);
    if(!list.length)return window.UI.toast("لا توجد ترشحات انتخابية مرفوضة متاحة للطعن.","info");
    const v=await window.UI.formModal({title:"طعن في رفض الترشح",ok:"متابعة",fields:[
      {id:"candidate",type:"select",label:"ملف الترشح المرفوض",required:true,
        options:list.map(c=>[c.id,[c.assocName,c.name,c.position].join(" · ")])}]});
    if(v&&list.some(c=>c.id===v.candidate))return referCandAsAppeal(v.candidate);
  }

  async function decideAppeal(id, ok) {
    return runGuarded(`decideAppeal:${id}:${ok}`, async () => {
      if (!P.hasPerm("appeal.decide")) return window.UI.toast("البت في الطعون صلاحية حصرية لمدير الشباب والرياضة لولاية المعني.", "err");
      const p = window.App.vis(window.state.appeals).find(x => x.id === id);
      if(blocked(p?.assocId))return;
      if (!p) return;
      const original=window.state.candidates.find(c=>c.id===p.candidateId && c.dossierId===p.dossierId && c.assocId===p.assocId);
      const current=()=>p.status==="PENDING"&&p.appealType==="CANDIDACY"&&rejectedElection(original)&&
        window.state.candidates.includes(original)&&window.state.appeals.includes(p)&&P.hasPerm("appeal.decide");
      if(!current())return window.UI.toast("لا يوجد ترشح انتخابي مرفوض مطابق لهذا الطعن.","warn");
      const note = await window.UI.askReason(
        `${ok ? "قبول" : "رفض"} طعن: ${p.appellant}`,
        ok
          ? "قبول الطعن يُدرج المعني آلياً في القائمة ويرفع القفل عن الانتخابية. التعليل الرسمي إجباري."
          : "رفض الطعن يتطلب تعليلاً مكتوباً يُبلّغ لصاحب الطعن عبر البريد والإشعارات."
      );
      if (note === null) return;

      if(blocked(p.assocId))return;
      if(!current())return;
      const appealAssoc = findA(p.assocId);
      const commitDecision=beginDecision(p,original,appealAssoc);
      if (appealAssoc) {
        // Active accepted appeals are removed; keep only the address needed for delivery retries.
        appealAssoc.appealMailRecipients = {
          ...(appealAssoc.appealMailRecipients || {}),
          [p.id]: { id: p.id, email: p.email || "" }
        };
      }
      const appealBefore=p.status;
      p.status = ok ? "ACCEPTED" : "REJECTED";
      p.decisionNote = note;
      p.decidedBy = U.roleLabel("DJS-DIRECTOR", p.wilaya);
      p.decidedAt = U.today();

      if (ok) {
        original.status="APPROVED";
        original.decisionNote="قُبل الترشح بعد البت في الطعن. "+note;
        window.state.appeals = window.state.appeals.filter(appeal => appeal.id !== p.id);
      }

      const stillLocked = S.hasPendingAgeAppeal(p.assocId, p.dossierId);
      const lockMsg = stillLocked ? "توجد طعون أخرى قيد الانتظار." : "تم رفع القفل التلقائي عن الجمعية الانتخابية.";
      S.notify(`قرار تحكيمي في طعن (${ok ? "مقبول" : "مرفوض"})`, `${p.appellant} — ${p.assocName}: ${note}. ${lockMsg}`, p.assocId);
      S.logAudit(`بت المدير في طعن (${ok ? "قبول" : "رفض"})`, `${p.appellant} — ${p.assocName}`, p.wilaya, note,S.diff({status:appealBefore},{status:p.status}));
      await commitDecision({ clubId: p.assocId, dossierId: p.dossierId, audit: true });
      const delivery = await M.sendMail(
        `قرار ${U.roleLabel("DJS-DIRECTOR", p.wilaya)} في الطعن — ${p.appellant}`,
        `القرار: ${ok ? "مقبول (تم الإدراج الآلي)" : "مرفوض"}\nالتعليل الرسمي: ${note}\n${lockMsg}`,
        noticeTarget("appeal", p, { assocId: p.assocId }),
        "APPEAL_DECISION"
      );
      window.App.render();
      window.UI.toast(delivery?.ok ? `تم البت في الطعن وإرسال التبليغ. ${lockMsg}` : `تم البت في الطعن؛ التبليغ في طابور إعادة المحاولة. ${lockMsg}`, delivery?.ok ? "ok" : "warn");
    });
  }

  /* ------------ 5. المفتشية: التدقيق والاعتماد والأرشفة والتنظيف ------------ */
  function attachmentPicker(label, attrs) {
    return `<label class="attachment-picker">
      <span>${U.esc(label)}</span><b>إرفاق</b>
      <input type="file" aria-label="${U.esc(label)}" ${attrs} multiple onchange="AT_FLOWS.showAttachmentNames(this)">
      <small aria-live="polite"></small>
    </label>`;
  }

  function showAttachmentNames(input) {
    const label = input.closest(".attachment-picker");
    label.querySelector("small").textContent = Array.from(input.files, f => f.name).join("، ");
    label.querySelector("b").textContent = input.files.length ? "تغيير" : "إرفاق";
  }

  function documentList(label, items) {
    const list=Object.values(items||{}).filter(Boolean);
    return list.length ? `<h4>${U.esc(label)}</h4><ul>${list.map(x=>`<li>${U.esc(x)}</li>`).join("")}</ul>` : "";
  }

  function viewAssocAdminFile(assocId, archiveId) {
    if (!P.hasPerm("archive.admin_file.view")) {
      return window.UI.toast("غير مخوّل للاطلاع على الملف الإداري للجمعيات.", "err");
    }
    const a = window.App.vis(window.state.associations).find(row=>row.id===assocId);
    const arc = window.App.vis(window.state.archive || []).find(x=>x.id===archiveId && x.assocId===assocId);
    if(!arc)return;
    const assocName = a?.name || arc?.assocName || "جمعية رياضية";
    const wilaya = a?.wilaya || arc?.wilaya || "00";
    const [sl, sc] = U.assocStatus(a?.status || "نشطة");
    const assocArchives = window.App.vis(window.state.archive || []).filter(x => x.assocId === assocId);
    const assocDossiers = window.App.vis(window.state.dossiers).filter(x => x.assocId === assocId);
    const portalFiles = M.visibleFiles().filter(f => f.assocId === assocId);
    const dossierAtts = assocDossiers.flatMap(d => (d.attachments || []).map(att => ({ ...att, dossierDate: d.submittedAt, dossierType: d.type })));
    const extraFiles = assocArchives.flatMap(x => x.extraFiles || []);

    const portalRows = portalFiles.map(f => `<tr>
      <td><b>${U.esc(f.name)}</b><div class="small muted">${U.esc(f.subject || "")}</div></td>
      <td>${U.esc(f.category || "—")}</td>
      <td class="small">${U.esc(f.createdAt || "—")} (${U.fmtSize(f.size || 0)})</td>
      <td><div class="row-actions">
        <button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(f.id)}')">معاينة</button>
        <button type="button" class="btn btn-sm btn-blue" onclick="AT_MAIL.downloadFile('${U.esc(f.id)}')">تحميل</button>
      </div></td>
    </tr>`);

    const attRows = [
      ...dossierAtts.map(att => `<tr>
        <td><b>${U.esc(att.name)}</b></td>
        <td>${U.esc(att.category || "وثيقة إدارية")}</td>
        <td class="small">${U.esc(att.date || att.dossierDate || "—")} (${U.fmtSize(att.size || 0)})</td>
        <td>${att.id && window.state.files.some(f => f.id === att.id) ? `<button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(att.id)}')">معاينة</button>` : U.badge("مرفق ملف", "info")}</td>
      </tr>`),
      ...extraFiles.map(ef => `<tr>
        <td><b>${U.esc(ef.name)}</b></td>
        <td>مرفق تدقيق المفتشية</td>
        <td class="small">${U.fmtSize(ef.size || 0)}</td>
        <td>${ef.id ? `<button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(ef.id)}')">معاينة</button>` : "—"}</td>
      </tr>`)
    ];

    const arcRows = assocArchives.map(x => `<tr>
      <td>${x.documentKind === "NO_QUORUM" ? "محضر عدم اكتمال النصاب" : U.esc(U.gaType(x.type))}</td>
      <td class="ltr"><b>${U.esc(x.inspectionVisa || "—")}</b></td>
      <td>${U.esc(x.heldAt || "—")}</td>
      <td>${U.esc(x.accreditedAt || "—")}</td>
      <td><button type="button" class="btn btn-sm" onclick="AT_FLOWS.viewPV('${U.esc(x.id)}')">عرض المحضر</button></td>
    </tr>`);

    window.UI.openModal(
      `الملف الإداري للجمعية — ${assocName}`,
      `<dl class="kv">
        <dt>الجمعية</dt><dd><b>${U.esc(assocName)}</b></dd>
        <dt>الولاية</dt><dd>${U.esc(U.wName(wilaya))}</dd>
        <dt>الصفة / المستوى</dt><dd>${U.esc(a?.level || "—")}</dd>
        <dt>رقم الاعتماد</dt><dd class="ltr">${U.esc(a?.accreditation || "—")}</dd>
        <dt>الحالة الإدارية</dt><dd>${U.badge(sl, sc)}</dd>
        <dt>البريد الإلكتروني</dt><dd class="ltr">${U.esc(a?.email || "—")}</dd>
        ${arc?.presidentName ? `<dt>الرئيس المسجّل</dt><dd>${U.esc(arc.presidentName)} (<span class="ltr">${U.esc(U.maskNin(arc.presidentNin))}</span>)</dd>` : ""}
      </dl>
      <div class="panel" style="margin-top:12px">
        <h3><i class="fas fa-folder-open"></i> الوثائق والملفات الإدارية (${portalRows.length})</h3>
        ${window.UI.table(["الملف", "التصنيف", "التاريخ والحجم", "إجراء"], portalRows, "لا توجد ملفات مرفوعة في البوابة لهذه الجمعية.")}
      </div>
      <div class="panel">
        <h3><i class="fas fa-paperclip"></i> مرفقات الملفات والتدقيق (${attRows.length})</h3>
        ${window.UI.table(["الوثيقة", "التصنيف", "التاريخ والحجم", "معاينة"], attRows, "لا توجد مرفقات إضافية.")}
      </div>
      <div class="panel">
        <h3><i class="fas fa-box-archive"></i> سجل الأرشيف والتأشيرات (${arcRows.length})</h3>
        ${window.UI.table(["النوع", "تأشيرة المفتشية", "تاريخ الانعقاد", "تاريخ الاعتماد", "المحضر"], arcRows, "لا توجد سجلات مؤرشفة.")}
      </div>`,
      true
    );
  }

  function viewArchiveFiles(id) {
    if(!P.hasPerm("archive.view"))return;
    const a=window.App.vis(window.state.archive||[]).find(x=>x.id===id);
    if(!a)return;
    const names=new Map();
    for(const ref of [...Object.values(a.requestAttachments||{}),...Object.values(a.attachmentRefs||{}),...Object.values(a.extraFiles||{})]){
      names.set(ref.fileId||ref.id||ref.name,ref.name||ref.fileName||ref.category||ref.fileId);
    }
    const files=M.visibleFiles().filter(f=>f.assocId===a.assocId && f.wilaya===a.wilaya &&
      (names.has(f.id) || (a.dossierId && f.dossierId===a.dossierId)));
    for(const f of files)names.set(f.id,f.name);
    const docs=[...names].map(([id,name])=>`<li>${U.esc(name)} ${files.some(f=>f.id===id) && /^[A-Za-z0-9_-]+$/.test(id) ?
      `<button class="btn btn-sm" onclick="AT_MAIL.openFile('${id}')">معاينة</button>` : ""}</li>`).join("");
    window.UI.openModal("ملف الجمعية العامة — "+a.assocName,`
      <p>رقم الجمعية العامة <bdi>${U.esc(a.assemblyNumber||"—")}</bdi></p>
      <p>مرجع تقرير الممثل <bdi>${U.esc(a.reportCode||a.pvId)}</bdi></p>
      <p>${U.esc(a.reportSummary||a.summary||"")}</p>
      ${documentList("وثائق استلمها الممثل",a.carriedDocs)}
      ${documentList("اطّلع عليها مكتب الجمعيات",Object.values(a.bureauReviewedDocs||{}).map(id=>names.get(id)||id))}
      ${documentList("الوثائق الورقية المستلمة للتحقيق",a.checkedDocs)}
      `);
  }

  function proxyFileLinksHtml(r, fileId) {
    if (!fileId) return `<span class="small muted">بدون مرفق</span>`;
    const localFile = (window.state.files || []).find(f => f.id === fileId);
    const ref = Object.values(r.attachmentRefs || {}).find(x => x && x.fileId === fileId);
    const driveId = localFile?.driveId || ref?.driveId || "";
    const driveUrl = localFile?.driveUrl || ref?.driveUrl || (driveId ? `https://drive.google.com/file/d/${encodeURIComponent(driveId)}/view` : "");
    const parts = [];
    if (localFile) parts.push(`<button type="button" class="btn btn-sm" onclick="AT_MAIL.openFile('${U.esc(fileId)}')"><i class="fas fa-eye"></i> معاينة</button>`);
    if (driveUrl) parts.push(`<a class="btn btn-sm btn-blue" href="${U.esc(driveUrl)}" target="_blank" rel="noopener"><i class="fas fa-arrow-up-right-from-square"></i> Drive</a>`);
    return parts.length ? parts.join(" ") : `<code class="ltr small">${U.esc(fileId)}</code>`;
  }

  function proxyInspectionHtml(r) {
    const { proxies, personal, represented, cancelled } = U.proxyBreakdown(r);
    if (!proxies.length && !represented && !cancelled) return "";
    const rows = proxies.map(p => {
      const isCancelled = p.status === "CANCELLED_PERSONAL";
      const badge = isCancelled ? U.badge("ملغاة لحضور الموكِّل شخصياً", "warn") : U.badge("سارية (بالوكالة)", "ok");
      return `<tr>
        <td>${U.esc(p.principalName || p.principalId || "—")}</td>
        <td>${U.esc(p.agentName || p.agentId || "—")}</td>
        <td>${badge}</td>
        <td>${proxyFileLinksHtml(r, p.fileId)}</td>
      </tr>`;
    }).join("");
    return `<div class="panel" style="margin-bottom:12px;padding:12px">
      <h3 style="margin-bottom:6px"><i class="fas fa-file-signature"></i> وثائق الوكالات المرفقة (${proxies.length})</h3>
      <div class="small muted" style="margin-bottom:8px">
        الحضور الشخصي (مسددون): <b>${personal}</b> • الممثَّلون بالوكالة: <b>${represented}</b> • الوكالات الملغاة لحضور الموكِّل شخصياً: <b>${cancelled}</b>
      </div>
      ${proxies.length ? window.UI.table(["الموكِّل", "الوكيل", "الحالة", "وثيقة الوكالة"], rows) : `<div class="small muted">لا توجد تفاصيل وكالات مسجلة.</div>`}
    </div>`;
  }

  function openInspectionWorkbench(pvId) {
    if (!P.hasPerm("pv.accredit")) return window.UI.toast(`الاعتماد النهائي للمحضر من صلاحية ${U.roleLabel("INSPECTION", window.currentUser?.wilaya)}.`, "err");
    const r = window.state.results.find(x => x.id === pvId);
    if (!r) return;
    if (!window.App.isNat() && r.wilaya !== window.currentUser.wilaya) {
      return window.UI.toast("هذا الملف خارج النطاق الولائي للمفتشية.", "err");
    }

    const assoc = findA(r.assocId);
    const dossier = window.state.dossiers.find(d => d.id === r.dossierId && d.assocId === r.assocId && d.wilaya === r.wilaya);
    const ageLocked = r.documentKind !== "NO_QUORUM" && S.hasPendingAgeAppeal(r.assocId, r.dossierId);
    const settings = getSettingsSafe();
    const minLen = Number(settings.minVisaLength || DEFAULT_MIN_VISA_LEN);
    const defaultDate = U.algeriaDate();
    const autoVisa = U.generateAutoVisa(r.wilaya, assoc?.accreditation, defaultDate);

    const docsHtml = window.AT_CONST.INSPECTION_ATTACHMENTS.map(label =>
      `<label class="doc-check-item"><input type="checkbox" class="insp-reviewed" value="${U.esc(label)}">${U.esc(label)}</label>`).join("");
    window.UI.openModal(
      `تدقيق واعتماد محضر — ${r.assocName}`,
      `
      ${ageLocked ? `<div class="alert alert-danger">يتعذر الاعتماد لوجود طعن معلّق.</div>` : ""}
      <div class="pv-header-grid">
        <div class="alert alert-info" style="flex:1;margin:0">
          <b>الجمعية:</b> ${U.esc(r.assocName)} (${U.esc(U.wName(r.wilaya))}) — ${U.gaType(r.type)}<br>
          <b>رقم الاعتماد:</b> <span class="ltr">${U.esc(r.accreditation || assoc?.accreditation || "—")}</span> • <b>تاريخ ومكان الانعقاد:</b> ${U.esc(r.heldAt || dossier?.submittedAt || "—")} — ${U.esc(r.place || "—")}<br>
          <b>${U.esc(U.periodText(r.fiscalYear?r:dossier||r))}</b> · <bdi>${U.esc(r.assemblyNumber||dossier?.assemblyNumber||"—")}</bdi><br>
          ${U.esc(U.memberAttendance(r))} ${U.esc(U.quorumSentence(r))}<br>
          <b>تقرير الممثل</b> <bdi>${U.esc(r.reportCode||r.id)}</bdi><br>${U.esc(r.appReport || r.summary)}
          ${U.esc(U.sharedExclusion(r))}
          ${voteResultsHtml(r.voteItems,r)}
          ${documentList("استلمها الممثل",r.carriedDocs)}
          ${documentList("اطّلع عليها مكتب الجمعيات",Object.values(dossier?.bureauReviewedDocs||{}))}
        </div>
        ${electionResultsHtml(r)}
        <div id="inspQrPreview">${U.renderQrHtml({ ...r, inspectionVisa: autoVisa, visaDate: defaultDate, heldAt: r.heldAt || dossier?.submittedAt })}</div>
      </div>

      ${proxyInspectionHtml(r)}

      <div class="panel" style="margin-bottom:12px;padding:12px">
        <h3 style="margin-bottom:4px"><i class="fas fa-paperclip"></i> المرفقات</h3>
        <h4>الوثائق الورقية المستلمة للتحقيق</h4>
        <div class="grid2 inspection-files">${docsHtml}
          <label class="form-label">وثائق ورقية أخرى تم التحقق منها<textarea class="form-input" id="inspOtherDocs" placeholder="وثيقة في كل سطر"></textarea></label>
        </div>
        <label class="doc-check-item" style="margin-top:12px">
          <input type="checkbox" id="inspArchiveConfirmed" class="insp-archive-confirmed" onchange="AT_FLOWS.toggleInspectionArchiveConfirmation('${U.esc(r.id)}')">
          تأكيد معاينة وثائق الأوراق المستلمة وإتمام أرشفتها
        </label>
      </div>

      <div class="grid2" style="margin-top:10px">
        <div class="form-group">
          <label class="form-label" for="inspVisa">التأشيرة الأوتوماتيكية للمفتشية</label>
          <input class="form-input ltr" id="inspVisa" value="${U.esc(autoVisa)}" readonly style="background:#f4fbf7;font-weight:800;color:var(--primary)">
        </div>
        <div class="form-group">
          <label class="form-label" for="inspDate">تاريخ التأشير</label>
          <input class="form-input" type="date" id="inspDate" value="${U.esc(defaultDate)}" readonly>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label" for="inspNote">ملاحظات</label>
        <textarea class="form-input" id="inspNote">${U.esc(r.inspectionNote || "")}</textarea>
      </div>
      ${autoVisa.length < minLen ? '<div class="alert alert-warn">تعذّر توليد التأشيرة.</div>' : ""}
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" id="inspSubmitBtn" disabled onclick="AT_FLOWS.confirmAccreditation('${U.esc(r.id)}')">
          <i class="fas fa-stamp"></i> الاعتماد النهائي
        </button>
        <button class="btn" type="button" onclick="UI.closeModal()">إلغاء</button>
      </div>
      `,
      true
    );

  }

  async function inspectionFiles(report, subject, inputs) {
    const selected = Array.from(inputs).flatMap(input => Array.from(input.files || [], file => ({
      file, category: window.AT_CONST.INSPECTION_ATTACHMENTS[input.dataset.slot] || input.dataset.category || "أخرى"
    })));
    const limit = Number(getSettingsSafe().maxFileKB || DEFAULT_MAX_FILE_KB);
    if (selected.some(({ file }) => file.size > limit * 1024 || !file.size)) {
      window.UI.toast(`اختر ملفات غير فارغة بحد أقصى ${limit} كيلوبايت للملف.`, "err");
      return null;
    }
    const files = [];
    for (const {file, category} of selected) {
      const up = await M.uploadCore(file, { subject, category, storageOnly: true, toKey: "central",
        assocId: report.assocId, dossierId: report.dossierId || "" });
      if (!up) return null;
      files.push({id: up.id, name: up.name, size: up.size, category});
    }
    return files;
  }

  function toggleInspectionArchiveConfirmation(pvId) {
    const r = window.state.results.find(x => x.id === pvId);
    const checked = Boolean(U.$("inspArchiveConfirmed")?.checked);
    const ageLocked = r && r.documentKind !== "NO_QUORUM" && S.hasPendingAgeAppeal(r.assocId, r.dossierId);
    const settings = getSettingsSafe();
    const minLen = Number(settings.minVisaLength || DEFAULT_MIN_VISA_LEN);
    const visa = U.$("inspVisa")?.value || "";
    const button = U.$("inspSubmitBtn");
    if (button) button.disabled = !checked || Boolean(ageLocked) || visa.length < minLen;
  }

  async function confirmAccreditation(pvId) {
    return runGuarded(`confirmAccreditation:${pvId}`, async () => {
      if (!P.hasPerm("pv.accredit")) return;
      const r = window.state.results.find(x => x.id === pvId);
      if (!r || r.accredited || window.state.archive.some(a => a.pvId === pvId) ||
          (!window.App.isNat() && r.wilaya !== window.currentUser.wilaya)) return;
      const activeDossier = window.state.dossiers.find(x => x.id === r.dossierId);
      if (r.source === "APP" && r.documentKind !== "NO_QUORUM" &&
          (!activeDossier || activeDossier.status !== "HELD" ||
           Number(activeDossier.convocationRound || 1) !== Number(r.convocationRound || 1))) {
        return window.UI.toast("المحضر لا يطابق الدورة النشطة؛ يحتاج مراجعة.", "err");
      }
      const assoc = findA(r.assocId);
      if (!U.$("inspArchiveConfirmed")?.checked) {
        return window.UI.toast("أكد معاينة الوثائق الورقية وإتمام أرشفتها قبل الاعتماد.", "err");
      }
      const checkedDocs=[...new Set([...Array.from(document.querySelectorAll(".insp-reviewed:checked"),x=>x.value),
        ...(U.$("inspOtherDocs")?.value||"").split("\n").map(x=>x.trim()).filter(Boolean)])];
      const note = (U.$("inspNote")?.value || "").trim();
      const settings = getSettingsSafe();
      const minLen = Number(settings.minVisaLength || DEFAULT_MIN_VISA_LEN);

      if (r.documentKind !== "NO_QUORUM" && S.hasPendingAgeAppeal(r.assocId, r.dossierId)) {
        return window.UI.toast("لا يمكن الاعتماد لوجود طعن معلق في الجمعية الانتخابية.", "err");
      }

      if(activeDossier && !await ensureAssemblyNumber(activeDossier))return;
      if (!P.hasPerm("pv.accredit") || r.accredited || (!window.App.isNat() && r.wilaya !== window.currentUser?.wilaya)) return;
      if (r.documentKind !== "NO_QUORUM" && S.hasPendingAgeAppeal(r.assocId, r.dossierId)) return window.UI.toast("يوجد طعن معلّق.", "err");
      const visaDate=U.algeriaDate();
      let visa;
      try { visa=await U.reserveNumber("pv",r,assoc,visaDate); }
      catch { return window.UI.toast("تعذر حجز رقم المحضر. أعد المحاولة عند الاتصال.","err"); }
      if (visa.length < minLen || window.state.results.find(x=>x.id===pvId)!==r || r.accredited ||
        window.state.archive.some(x=>x.pvId===r.id||x.inspectionVisa===visa) || !P.hasPerm("pv.accredit") ||
        (!window.App.isNat() && r.wilaya!==window.currentUser?.wilaya) ||
        (r.documentKind!=="NO_QUORUM" && S.hasPendingAgeAppeal(r.assocId,r.dossierId)))
        return window.UI.toast("تغيّر الملف، أعد فتح المحضر.","warn");
      const extraFiles = [];
      const dossier = activeDossier;
      const heldAt = r.heldAt || dossier?.submittedAt || U.today();
      const qrPayload = U.buildPvQrText({
        ...r,
        heldAt,
        inspectionVisa: visa,
        visaDate,
        inspectedBy: window.currentUser?.name || U.roleLabel("INSPECTION", r.wilaya),
        issuerRole: U.roleLabel("INSPECTION", r.wilaya),
        repId: dossier?.repId || r.repId || ""
      });

      const archiveVotes=Object.values(r.voteItems||dossier?.voteItems||{}).map(v=>U.feeItem(v.title)?
        {...v,proposedFee:v.proposedFee||U.feeValue(r.subscriptionFee)}:v);
      const previousVisa=r.inspectionVisa;
      const commitDecision=beginDecision(r,dossier,assoc,...window.state.dossiers.filter(x=>x.assocId===r.assocId && S.draftRoster(x)));
      Object.assign(r, {
        accredited: true,
        accreditedAt: visaDate,
        assemblyNumber: dossier?.assemblyNumber || r.assemblyNumber || "",
        fiscalPeriod:r.fiscalPeriod || dossier?.fiscalPeriod || "YEAR",
        reportCode:r.reportCode || r.id, checkedDocs,
        paperDocumentsConfirmed: true,
        paperDocumentsConfirmedAt: visaDate,
        inspectedBy: window.currentUser?.name || U.roleLabel("INSPECTION", r.wilaya),
        heldAt,
        inspectionVisa: visa,
        visaDate,
        inspectionNote: note,
        extraFiles,
        qrPayload,
        issuerRole: U.roleLabel("INSPECTION", r.wilaya)
      });

      if (dossier && r.documentKind !== "NO_QUORUM") {
        dossier.status = "ARCHIVED";
        dossier.inspectionAccreditedAt = visaDate;
        dossier.approvedReportId = r.id;
        dossier.inspectionVisa = visa;
        if (dossier.type === "AGE" && assoc) {
          window.AT_BOARD.elected(assoc,dossier,r,visa,visaDate,window.state.candidates);
        }
      }

      if (!window.state.archive.some(arc => arc.pvId === r.id)) {
        window.state.archive.unshift({
          id: U.uid("ARC"),
          pvId: r.id,
          dossierId: dossier?.id || r.dossierId || "",
          source: r.source || dossier?.source || "",
          wilaya: r.wilaya,
          repId: dossier?.repId || r.repId || "",
          assocId: r.assocId,
          assocName: r.assocName,
          documentKind: r.documentKind || "PV",
          outcome: r.outcome || "",
          boardResignationRequired: Boolean(r.boardResignationRequired),
          type: r.type,
          fiscalYear: dossier?.fiscalYear || r.fiscalYear || String(heldAt || U.today()).slice(0, 4),
          heldAt,
          startTime: r.startTime || dossier?.time || "16:00",
          endTime: r.endTime || "19:00",
          ...(r.attendanceMode==="ADMIN_MANUAL" ? {attendanceMode:r.attendanceMode,adminOperator:r.adminOperator} : {}),
          repName: r.repName || dossier?.repName || "ممثل مديرية الشباب والرياضة",
          openedBy:r.openedBy || dossier?.openedBy || "",
          totalMemberCount:r.totalMemberCount ?? (Object.values(r.attendanceSheet||{}).filter(m=>m.category && m.category!=="NON_VOTING").length || null),
          openingNote: r.openingNote || dossier?.openingNote || "",
          accreditedAt: visaDate,
          minutesVersion:2, assemblyNumber:r.assemblyNumber, reportCode:r.reportCode,
          fiscalPeriod:r.fiscalPeriod, wilayaName:U.wName(r.wilaya).replace(/^\d+\s*/,""),
          convocationRound:r.convocationRound||1,openingPresentCount:r.openingPresentCount??r.presentCount??0,
          carriedDocs:Object.values(r.carriedDocs||{}),checkedDocs,
          requestAttachments:Object.values(dossier?.attachments||{}).map(f=>({id:f.id||f.fileId||"",name:f.name||"",category:f.category||""})),
          bureauReviewedDocs:Object.values(dossier?.bureauReviewedDocs||{}),
          inspectionVisa: visa,
          visaDate,
          inspectionNote: note,
          inspectedBy: r.inspectedBy,
          issuerRole: r.issuerRole,
          paperDocumentsConfirmed: true,
          paperDocumentsConfirmedAt: visaDate,
          accreditation: assoc?.accreditation || "",
          qrImage: U.pvQrDataUrl(r),
          presidentName: r.presidentName || "",
          presidentNin: r.presidentNin || "", presidentTag:r.presidentTag||"",
          subscriptionFee: archiveVotes.find(v=>v.proposedFee && Number(v.yes)>Number(v.no))?.proposedFee || "",
          place: r.place || "",
          presentCount: r.presentCount || 0,
          presentUnpaidCount: r.presentUnpaidCount || 0,
          presentNonVotingCount: r.presentNonVotingCount || 0,
          totalVotingCount: r.totalVotingCount || 0,
          execPresentCount: r.execPresentCount || 0,
          generalPresentCount: r.generalPresentCount || 0,
          quorumRequired: r.quorumRequired || 0,
          votingMethod: r.votingMethod || "الاقتراع السري",
          agenda: r.agenda || dossier?.agenda || [],
          voteItems: archiveVotes,
          electionResults: r.electionResults || [],
          attendanceSheet: r.attendanceSheet || dossier?.attendanceSheet || [],
          voteCodesSheet: codeSheet(r,dossier),
          summary: r.summary,
          extraFiles,
          attachmentRefs: Object.values(r.attachmentRefs || {}),
          qrPayload,
          cleanedAt: U.nowStr()
        });
      }

      if (r.documentKind !== "NO_QUORUM" && dossier?.id) {
        const belongs = item => item.assocId === r.assocId && item.dossierId === dossier.id;
        const removedCandidates = window.state.candidates.filter(belongs);
        const removedAppeals = window.state.appeals.filter(belongs);
        window.state.candidates = window.state.candidates.filter(c => !belongs(c));
        window.state.appeals = window.state.appeals.filter(a => !belongs(a));
        const removedFileIds = new Set([...removedCandidates, ...removedAppeals].map(x => x.fileId).filter(Boolean));
        window.state.files = window.state.files.filter(f => f.assocId !== r.assocId || !removedFileIds.has(f.id));
        dossier.attachments = Object.values(dossier.attachments || {}).filter(att => !removedFileIds.has(att.id));
        if (removedAppeals.length) S.logAudit("إغلاق طعون الجمعية", r.assocName, r.wilaya, `${removedAppeals.length} طعون`);
      }

      if (r.documentKind !== "NO_QUORUM") {
        const memberDecisions = S.applyAccreditedMemberDecisions(assoc, dossier, r, visaDate, visa);
        memberDecisions.resigned.forEach(item => {
          S.logAudit("شطب عضو باستقالة معتمدة", `${item.name} — ${r.assocName}`, r.wilaya, `بموجب محضر الجمعية العامة (${visa})`);
        });
        memberDecisions.autoRegistered.forEach(item => {
          S.logAudit("تسجيل عضو تلقائياً بعد قبول انخراطه", `${item.nin || item.name} — ${r.assocName}`, r.wilaya, `بموجب محضر الجمعية العامة (${visa})`);
        });
        memberDecisions.approvedApplicants.forEach(item => {
          S.logAudit("إدراج طلب انخراط مقبول احتياطياً", `${item.name} — ${r.assocName}`, r.wilaya, `بموجب محضر الجمعية العامة (${visa})`);
        });
        memberDecisions.rejectedApplicants.forEach(item => {
          S.logAudit("رفض طلب انخراط في الجمعية العامة", `${item.nin || item.name} — ${r.assocName}`, r.wilaya, `بموجب محضر الجمعية العامة (${visa})`);
        });
      }

      S.notify("اعتماد وأرشفة محضر رسمي", `${r.assocName} — تأشيرة ${visa}.`, r.assocId);
      S.logAudit("اعتماد المفتشية وأرشفة المحضر", `${r.assocName} — تأشيرة ${visa}`, r.wilaya,null,S.diff({inspectionVisa:previousVisa},{inspectionVisa:visa}));
      const archivedReport = window.state.archive.find(item => item.pvId === r.id);
      if(dossier && r.documentKind!=="NO_QUORUM") dossier.approvedArchiveId=archivedReport.id;
      await commitDecision({ clubId: r.assocId, dossierId: dossier?.id || "", governance: true, archiveId: archivedReport.id, files: true, audit: true });
      const delivery = archivedReport && await deliverMinutes(archivedReport,
        `اعتماد رسمي لمحضر الجمعية العامة — ${r.assocName} (${visa})`,
        `رقم المحضر: ${visa}\nتاريخ الاعتماد: ${visaDate}`,
      );

      window.UI.closeModal();
      window.App.render();
      window.UI.toast(`أُرشف المحضر بالتأشيرة ${visa}. ${delivery?.summary || "لم يتأكد الإرسال"}`, delivery?.ok ? "ok" : "warn");
    });
  }

  function switchPvSection(mode) {
    document.querySelectorAll(".pv-tab-btn").forEach(btn => {
      const active = btn.dataset.pvTab === mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".pv-section").forEach(sec => {
      const show = mode === "all" || sec.dataset.pvSec === mode;
      sec.classList.toggle("hidden", !show);
    });
  }

  function printPV(mode) {
    const clearPrintMode = () => document.body.classList.remove("pv-print-doc", "pv-print-codes", "pv-print-all");
    clearPrintMode();
    document.body.classList.add(mode === "all" ? "pv-print-all" : mode === "codes" ? "pv-print-codes" : "pv-print-doc");
    window.addEventListener("afterprint", clearPrintMode, { once: true });
    window.print();
  }

  function codeSheet(r,d){
    if (!r || !window.App.vis([r]).length) return [];
    const linked=d && d.id===r.dossierId && d.assocId===r.assocId && d.wilaya===r.wilaya &&
      Number(d.convocationRound||1)===Number(r.convocationRound||1);
    const sheet=r.voteCodesSheet ?? (linked && r.source!=="APP" ? d.voteCodesSheet : []);
    return Object.values(sheet||{}).filter(x=>typeof x?.voteCode==="string").sort((a,b)=>a.voteCode.localeCompare(b.voteCode));
  }

  function choicePrefix(key) {
    return /^A-\d+(-R\d+)?$/.test(key) ? "" : U.esc(key) + " — ";
  }

  function verifyVoteCode(pvId, codeInput) {
    const out = U.$("pvVoteVerifyResult");
    if (!out) return;
    const q = String(codeInput || "").trim().toUpperCase();
    if (!q) {
      out.innerHTML = "";
      return;
    }
    const r = window.state.results.find(x => x.id === pvId) || window.state.archive.find(x => x.id === pvId);
    const d = r && window.state.dossiers.find(x => x.id === r.dossierId);
    const list = codeSheet(r,d);
    const match = list.find(v => String(v.voteCode || "").toUpperCase() === q);
    if (!match) {
      out.innerHTML = `<div class="alert alert-danger" style="margin-top:8px"><i class="fas fa-circle-xmark"></i> كود التصويت <code class="ltr">${U.esc(q)}</code> غير موجود في سجل هذا المحضر.</div>`;
      return;
    }
    const choicesHtml = Object.entries(match.choices || {})
      .map(([k, val]) => `<li>${choicePrefix(k)}${U.badge(val, val === "نعم" ? "ok" : val === "لا" ? "danger" : "info")}</li>`)
      .join("");
    out.innerHTML = `<div class="alert alert-ok" style="margin-top:8px">
      <i class="fas fa-circle-check"></i> <b>تم التحقق من الكود <code class="ltr">${U.esc(match.voteCode)}</code></b> (${U.esc(match.method || "تصويت إلكتروني")}):
      <ul style="padding-right:18px;margin-top:6px">${choicesHtml}</ul>
    </div>`;
  }

  function canCorrect(arc) {
    return !!(arc?.accreditedAt && arc.inspectionVisa && window.currentUser?.role === "INSPECTION" &&
      arc.wilaya === window.currentUser.wilaya && P.hasPerm("pv.accredit") && P.hasPerm("archive.view"));
  }

  function versions(arc) {
    return Object.values(arc.corrections || {}).filter(c => c?.originalArchiveId === arc.id && c.id &&
      c.assocId === arc.assocId && c.wilaya === arc.wilaya && arc.corrections[c.id] === c)
      .sort((a,b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id));
  }

  // Never merge arbitrary fields from a correction into the certified report.
  function correctedView(arc, c) {
    return { ...arc, place: c.place, inspectionNote: c.inspectionNote || "",
      originalVisa: arc.inspectionVisa, correctionReason: c.reason || "", issuerRole: c.issuerRole,
      inspectionVisa: c.inspectionVisa, visaDate: c.visaDate, qrImage: c.qrImage || "", qrPayload: c.qrPayload || "",
      extraFiles: [...Object.values(arc.extraFiles || {}), ...Object.values(c.evidence || {})] };
  }

  function openCorrection(id) {
    const arc = window.state.archive.find(a => a.id === id);
    if (!canCorrect(arc)) return;
    const current = versions(arc).at(-1) || arc;
    window.UI.openModal("محضر تصحيحي — " + arc.assocName, `
      <form id="pvCorrection">
        <p>المحضر الأصلي <b dir="ltr">${U.esc(arc.inspectionVisa)}</b></p>
        <label class="form-group">مكان الانعقاد<input class="form-input" name="place" maxlength="240" value="${U.esc(current.place || "")}"></label>
        <label class="form-group">ملاحظات<textarea class="form-input" name="note" maxlength="2000">${U.esc(current.inspectionNote || "")}</textarea></label>
        <label class="form-group">تعليل التصحيح أو إرفاق مستند<textarea class="form-input" name="reason" maxlength="2000"></textarea></label>
        ${attachmentPicker("المستندات المؤيدة", 'name="evidence" data-category="مستند تصحيحي"')}
        <div class="modal-actions">
          <button type="submit" class="btn btn-primary">اعتماد المحضر التصحيحي</button>
          <button type="button" class="btn" onclick="UI.closeModal()">إلغاء</button>
        </div>
      </form>`);
    const form = U.$("pvCorrection");
    form.onsubmit = event => {
      event.preventDefault();
      return runGuarded("correct:" + id, async () => {
        const latest = () => window.state.archive.find(a => a.id === id);
        const unchanged = () => canCorrect(latest()) && (versions(latest()).at(-1) || latest()).id === current.id;
        if (!unchanged()) return window.UI.toast("أعد فتح آخر نسخة من المحضر.", "warn");
        const fields = form.elements;
        const place = fields.place.value.trim(), note = fields.note.value.trim(), reason = fields.reason.value.trim();
        if (!place && current.place) return window.UI.toast("أدخل مكان الانعقاد.", "warn");
        if (place === (current.place || "").trim() && note === (current.inspectionNote || "").trim())
          return window.UI.toast("لم يتغيّر المكان أو الملاحظات.", "warn");
        if (!reason && !fields.evidence.files.length) return window.UI.toast("أدخل تعليلًا أو أرفق مستندًا.", "warn");
        const preview=S.diff({place:current.place,inspectionNote:current.inspectionNote},{place,inspectionNote:note});
        if(!S.review("مراجعة التصحيح · "+current.inspectionVisa,preview.map(x=>x.field+" · "+x.before+" ← "+x.after).join("\n")+"\nسيُحفظ إصدار جديد مع إبقاء الأصل."))return;
        const correctionId = U.uid("COR");
        const visa = arc.inspectionVisa + "-C" + String(versions(arc).length + 1).padStart(2, "0") + "-" + correctionId.slice(-4);
        const evidence = await inspectionFiles(arc, `محضر تصحيحي — ${visa}`, [fields.evidence]);
        if (!evidence) return;
        if (!reason && !evidence.some(ref => window.state.files.some(f => f.id === ref.id && f.driveId))) {
          return window.UI.toast("تعذّر رفع المستند. أعد المحاولة أو اكتب التعليل.", "warn");
        }
        if (!unchanged()) return window.UI.toast("أعد فتح آخر نسخة من المحضر.", "warn");
        const c = { id: correctionId, originalArchiveId: id, previousId: current.id,
          assocId: arc.assocId, wilaya: arc.wilaya, inspectionVisa: visa, visaDate: U.algeriaDate(),
          issuerRole: U.roleLabel("INSPECTION", arc.wilaya), createdAt: new Date().toISOString(),
          place, inspectionNote: note, reason, evidence };
        const revised = correctedView(arc, c);
        c.qrPayload = U.buildPvQrText(revised);
        c.qrImage = U.pvQrDataUrl(revised);
        const original = latest();
        const commitDecision=beginDecision(original);
        original.corrections = { ...original.corrections, [correctionId]: c };
        S.logAudit("اعتماد محضر تصحيحي", `${arc.assocName} — ${arc.inspectionVisa} ← ${visa}`, arc.wilaya,
          reason || evidence.map(f => f.name).join("، "),[...preview,...S.diff({inspectionVisa:current.inspectionVisa},{inspectionVisa:visa})]);
        await commitDecision({ correctionId, files: !!evidence.length, audit: true });
        const delivery = await deliverMinutes(arc,`محضر تصحيحي — ${arc.assocName} (${visa})`,
          `المحضر الأصلي ${arc.inspectionVisa} — التأشيرة التصحيحية ${visa}`, correctionId);
        window.UI.closeModal();
        window.App.render();
        window.UI.toast(delivery?.ok ? "اعتُمد المحضر التصحيحي وأُرسل." : "حُفظ التصحيح وتعذّر تأكيد الإرسال.", delivery?.ok ? "ok" : "warn");
      });
    };
  }

  function viewPV(id, correctionId) {
    const base = window.state.results.find(x => x.id === id) || window.state.archive.find(x => x.id === id);
    if (!base || !window.App.vis([base]).length) return;
    const version = correctionId && versions(base).find(c => c.id === correctionId);
    if (correctionId && !version) return;
    const r = version ? correctedView(base, version) : base;
    const dossier = window.state.dossiers.find(d => d.id === r.dossierId && d.assocId === r.assocId && d.wilaya === r.wilaya);
    const assoc = findA(r.assocId);
    const noQuorumReport = r.documentKind === "NO_QUORUM";
    const qrHtml = U.renderQrHtml(r);
    const gaTitleWord = r.type === "AGE" ? "الانتخابية" : r.type === "AGEx" ? "الاستثنائية" : "العادية";
    const heldAt = r.heldAt || dossier?.submittedAt || "—";
    const startTime = r.startTime || dossier?.time || "16:00";
    const endTime = r.endTime || "19:00";
    const repName = r.repName || dossier?.repName || "ممثل مديرية الشباب والرياضة";
    const membersList = dossier?.members || [];
    const exclusion=U.sharedExclusion(r);
    const repLabel=/^ممثل (مديرية )?الشباب والرياضة$/.test(repName) ? "" : "، السيد "+repName;
    const agendaList = (r.agenda && r.agenda.length) ? r.agenda : (dossier?.agenda || []);
    const voteItems = (r.voteItems && r.voteItems.length) ? r.voteItems : (dossier?.voteItems || []);
    const votingMethod = r.votingMethod || (r.type === "AGE" ? "الاقتراع السري" : "التصويت بالرمز الإلكتروني");

    const attendanceSource = (r.attendanceSheet && r.attendanceSheet.length)
      ? r.attendanceSheet
      : (dossier?.attendanceSheet && dossier.attendanceSheet.length)
        ? dossier.attendanceSheet
        : membersList.map((m, idx) => ({
            num: String(idx + 1).padStart(2, "0"),
            name: m.name,...(m.labelBox?{labelBox:m.labelBox,ninTag:m.ninTag}:{}),
            position: m.position,
            idNumber: m.nin,
            signed: true
          }));
    const attendanceRows = attendanceSource.map((row, index) => ({ ...row, paid: row.paid ?? membersList[index]?.paid }));

    const voteCodes = codeSheet(r,dossier);

    const agendaHtml = noQuorumReport ? "" : agendaList.length
      ? `<ul class="pv-doc-list">${agendaList.map(item => `<li>- ${U.esc(U.maskSensitiveText(item))}.</li>`).join("")}</ul>`
      : `<p class="small muted">لم تُدرج نقاط جدول أعمال.</p>`;

    const votesTextHtml = noQuorumReport ? "" : voteResultsHtml(voteItems,r);

    const proxySummary = U.proxyBreakdown(r);
    const activeProxyByPrincipal = new Map(proxySummary.activeProxies.map(p => [p.principalId, p]));
    const cancelledProxyPrincipals = new Set(proxySummary.cancelledProxies.map(p => p.principalId));

    const attTableRows = attendanceRows.map(row => {
      const activeProxy = row.byProxy ? { agentName: row.proxyAgentName || activeProxyByPrincipal.get(row.memberId)?.agentName } : activeProxyByPrincipal.get(row.memberId);
      const isCancelledPersonal = row.proxyCancelledPersonal || cancelledProxyPrincipals.has(row.memberId);
      const statusText = row.category === "NON_VOTING"
        ? "حضور دون تصويت"
        : !row.paid
          ? "غير مسدد"
          : activeProxy
            ? "مسدد — ممثَّل بالوكالة"
            : isCancelledPersonal
              ? "مسدد — حضر شخصيًا (أُلغيت الوكالة)"
              : row.category === "EXECUTIVE"
                ? "مسدد — حسب البند"
                : "مسدد";
      const signText = !row.signed
        ? ""
        : activeProxy
          ? `<span class="small muted">بالوكالة${activeProxy.agentName ? `: ${U.esc(activeProxy.agentName)}` : ""}</span>`
          : isCancelledPersonal
            ? `<span class="small muted">حاضر شخصيًا (أُلغيت الوكالة)</span>`
            : `<span class="small muted">حاضر / موقّع</span>`;
      return `
      <tr>
        <td class="pv-att-num">${U.esc(row.num || "")}</td>
        <td>${U.esc(row.name || "")}</td>
        <td>${U.esc(row.position || "")}</td>
        <td>${statusText}</td>
        <td class="ltr">${U.esc(U.maskNin(row.idNumber))}</td>
        <td class="pv-att-sign">${signText}</td>
      </tr>
    `;
    }).join("");

    const voteCodesRows = voteCodes.map(vc => {
      const summaryChoices = Object.entries(vc.choices || {})
        .map(([k, val]) => `<span class="pv-choice-chip">${choicePrefix(k)}<b>${U.esc(val)}</b></span>`)
        .join(" ");
      return `<tr>
        <td><code class="vote-code-pill ltr">${U.esc(vc.voteCode)}</code></td>
        <td>${U.esc(vc.method || "تصويت إلكتروني")}</td>
        <td><div class="pv-choices-wrap">${summaryChoices || "—"}</div></td>
      </tr>`;
    }).join("");

    window.UI.openModal(
      `${noQuorumReport ? "محضر إثبات عدم اكتمال النصاب" : "محضر الجمعية العامة الرسمي"} — ${r.assocName}`,
      `<div class="tabs no-print" role="tablist" aria-label="أقسام المحضر الرسمي">
        <button type="button" role="tab" aria-selected="true" class="tab-btn pv-tab-btn active" data-pv-tab="doc" onclick="AT_FLOWS.switchPvSection('doc')"><i class="fas fa-file-contract"></i> المحضر</button>
        <button type="button" role="tab" aria-selected="false" class="tab-btn pv-tab-btn" data-pv-tab="attendance" onclick="AT_FLOWS.switchPvSection('attendance')"><i class="fas fa-table"></i> بطاقة إمضاء الحضور (${attendanceRows.length})</button>
        <button type="button" role="tab" aria-selected="false" class="tab-btn pv-tab-btn" data-pv-tab="votecodes" onclick="AT_FLOWS.switchPvSection('votecodes')"><i class="fas fa-shield-check"></i> ملحق التصويت (${voteCodes.length})</button>
        <button type="button" role="tab" aria-selected="false" class="tab-btn pv-tab-btn" data-pv-tab="all" onclick="AT_FLOWS.switchPvSection('all')"><i class="fas fa-layer-group"></i> عرض الكل</button>
      </div>

      <div id="pv">
        <section class="pv-section pv-doc-paper" data-pv-sec="doc">
          <div class="pv-national">الجمهورية الجزائرية الديمقراطية الشعبية<br>وزارة الشباب والرياضة<br>ولاية ${U.esc(r.wilayaName || U.wName(r.wilaya).replace(/^\d+\s*/,""))}<br>مديرية الشباب والرياضة</div>
          <div class="pv-header-grid">
            <div style="flex:1;text-align:center;align-self:center">
              <h2 class="pv-doc-title">${version ? "محضر تصحيحي — " : ""}${noQuorumReport ? "محضر إثبات عدم اكتمال النصاب" : `محضر الجمعية العامة ${gaTitleWord}`} ${U.esc(U.periodText(r))}</h2>
              <div class="pv-doc-club">${U.esc(r.assocName)}</div>
              <div>رقم الاعتماد: <bdi>${U.esc(r.accreditation||assoc?.accreditation||"—")}</bdi></div>
            </div>
            <div class="pv-qr-stack">${qrHtml}</div>
          </div>
          <p class="pv-doc-para">${noQuorumReport?"اجتمعت":"انعقدت"} الجمعية العامة ${gaTitleWord} يوم ${U.esc(U.meetingDay(heldAt))} على الساعة <bdi>${U.esc(startTime)}</bdi>
            في ${U.esc(r.place||"مقر النادي")} ${r.attendanceMode==="ADMIN_MANUAL" ? "، وسجّل المدير الحضور يدويًا ("+U.esc(r.adminOperator)+")" : "بحضور ممثل مديرية الشباب والرياضة"+U.esc(repLabel)}، ${U.esc(U.memberAttendance(r))}</p>
          <p class="pv-doc-para">${U.esc(U.maskSensitiveText(U.quorumSentence(r)))}</p>
          ${noQuorumReport?`<p>${U.esc(U.maskSensitiveText(r.summary||r.reason||""))}</p>`:""}
          ${agendaHtml}

          <div class="pv-doc-votes-block">
            ${votesTextHtml}
          ${noQuorumReport?"":electionResultsHtml(r)}
          </div>

          ${noQuorumReport ? "" : `<p class="pv-doc-para">جرى التصويت عن طريق <b>${U.esc(votingMethod)}</b>.</p><p class="pv-doc-close">رفعت الجلسة في تمام الساعة <b class="ltr">${U.esc(endTime)}</b>.</p>`}

          <div class="pv-doc-meta-box">
            <dl class="kv">
              ${version ? `<dt>تأشيرة المحضر الأصلي</dt><dd dir="ltr">${U.esc(base.inspectionVisa)}</dd>
                <dt>تعليل التصحيح</dt><dd>${U.esc(version.reason || "مستند مؤيد محفوظ لدى المفتشية")}</dd>` : ""}
              ${r.assemblyNumber ? `<dt>رقم الجمعية العامة</dt><dd dir="ltr">${U.esc(r.assemblyNumber)}</dd>`:""}
              ${r.inspectionVisa ? `<dt>رقم التأشيرة</dt><dd dir="ltr">${U.esc(r.inspectionVisa)}</dd>`:""}
              <dt>تاريخ الاعتماد</dt><dd>${U.esc(r.visaDate || r.accreditedAt || "—")}</dd>
              ${(proxySummary.represented > 0 || proxySummary.cancelled > 0) ? `
                <dt>الحضور الشخصي (مسددون)</dt><dd>${proxySummary.personal}</dd>
                <dt>الممثَّلون بالوكالة</dt><dd>${proxySummary.represented}</dd>
                ${proxySummary.cancelled > 0 ? `<dt>وكالات ملغاة (حضور شخصي)</dt><dd>${proxySummary.cancelled}</dd>` : ""}` : ""}
              ${r.presidentName ? `<dt>رئيس النادي</dt><dd>${U.esc(r.presidentName)}</dd>` : ""}
              ${r.inspectionNote ? `<dt>ملاحظات المفتشية</dt><dd>${U.esc(U.maskSensitiveText(r.inspectionNote))}</dd>` : ""}
            </dl>
            ${exclusion?`<p class="pv-exclusion-note">ملاحظة: ${U.esc(exclusion)}</p>`:""}
          </div>
        </section>

        <section class="pv-section pv-doc-paper pv-page-break hidden" data-pv-sec="attendance">
          <div class="pv-att-header">
            <span class="pv-att-badge">بطاقة إمضاء الحضور</span>
            <div class="small muted" style="margin-top:6px">${U.esc(r.assocName)} — ${U.esc(heldAt)}</div>
          </div>
          <div class="table-wrap">
            <table class="pv-att-table">
              <thead>
                <tr>
                  <th style="width:60px">الرقم</th>
                  <th>الاسم و اللقب</th>
                  <th>الصفة في النادي</th>
                  <th>حالة الاشتراك والتصويت</th>
                  <th>رقم بطاقة الهوية</th>
                  <th style="width:140px">الإمضاء</th>
                </tr>
              </thead>
              <tbody>
                ${attTableRows || `<tr><td colspan="6" class="empty">لا توجد قائمة حضور مسجلة.</td></tr>`}
              </tbody>
            </table>
          </div>
          <div class="pv-att-footer">يتبع ⇦</div>
        </section>

        <section class="pv-section pv-doc-paper pv-page-break hidden" data-pv-sec="votecodes">
          <h3 style="margin-bottom:6px"><i class="fas fa-shield-check"></i> أكواد التصويت والنتائج</h3>
          <p>${U.esc(r.assocName)} — ${U.esc(r.inspectionVisa || heldAt)}</p>
          <div class="toolbar no-print">
            <input class="form-input ltr" id="pvVoteCodeInput" aria-label="أدخل كود التصويت للتحقق" placeholder="كود التصويت" oninput="AT_FLOWS.verifyVoteCode('${U.esc(r.id)}', this.value)">
          </div>
          <div id="pvVoteVerifyResult" class="no-print"></div>
          ${voteCodes.length
            ? `<div class="table-wrap" style="margin-top:8px">
                <table class="pv-att-table">
                  <thead>
                    <tr>
                      <th>كود التصويت</th>
                      <th>طريقة التصويت</th>
                      <th>الاختيارات المسجلة</th>
                    </tr>
                  </thead>
                  <tbody>${voteCodesRows}</tbody>
                </table>
              </div>`
            : `<div class="empty">لا تتوفر رموز تصويت مرفقة بهذا المحضر.</div>`}
        </section>
      </div>

      <div class="modal-actions no-print">
        <button type="button" class="btn btn-primary" onclick="AT_FLOWS.printPV('doc')"><i class="fas fa-print"></i> طباعة المحضر فقط</button>
        ${voteCodes.length ? `<button type="button" class="btn" onclick="AT_FLOWS.printPV('codes')">طباعة ملحق التصويت</button>` : ""}
        <button type="button" class="btn" onclick="AT_FLOWS.printPV('all')"><i class="fas fa-paperclip"></i> طباعة المحضر والمرفقات</button>
        <button type="button" class="btn" onclick="UI.closeModal()">إغلاق</button>
      </div>`,
      true
    );
  }

  /* ------------ 6. الجهات والممثلون والإشعارات ------------ */
  function newRepCode(wilaya) {
    let code;
    do {
      const bytes=crypto.getRandomValues(new Uint8Array(3));
      code="REP-"+wilaya+"-"+Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("").toUpperCase();
    } while(window.state.representatives.some(r=>r.accessCode===code));
    return code;
  }

  async function registerRepresentative() {
    return runGuarded("registerRepresentative", async () => {
      if (!P.hasPerm("rep.register")) return window.UI.toast("غير مخوّل لتسجيل ممثل.", "err");
      const isNat = window.App.isNat();
      const v = await window.UI.formModal({
        title: "تسجيل ممثل مديرية جديد",
        desc: "يُعتمد الممثل ويُولّد له رمز الدخول الخاص بتطبيق الممثلين المرافق، مع إرساله إلى بريده الإلكتروني.",
        ok: "تسجيل وتوليد الرمز",
        fields: [
          { id: "w", label: "الولاية", type: "select", options: U.getWilayasList().map(w => [w.slice(0, 2), w]), required: true, value: isNat ? "" : U.wCode(window.currentUser.wilaya) },
          { id: "name", label: "الاسم واللقب", required: true },
          { id: "nin", label: "رقم التعريف الوطني (NIN)", required: true },
          { id: "grade", label: "الرتبة / الصفة", value: "مفتش شباب ورياضة", required: true },
          { id: "email", label: "البريد الإلكتروني", type: "email", required: true },
          { id: "phone", label: "رقم الهاتف للتواصل عند الحاجة" },
          { id: "address", label: "العنوان الكامل للممثل", required: true }
        ]
      });
      if (!v) return;
      const w = isNat ? U.wCode(v.w) : window.currentUser.wilaya;
      const id = U.uid("REP");
      const accessCode = newRepCode(w);
      const rep = {
        id, wilaya: w, fullName: v.name, nin: v.nin, grade: v.grade, address: v.address, phone:v.phone||"",
        email: v.email, status: "APPROVED", approvedAt: U.today(),
        approvedBy: window.currentUser.name, accessCode, mailUpdatedAt: new Date().toISOString()
      };
      window.state.representatives.unshift(rep);
      window.state.accounts.push({
        username: `REP-${w}-${id}`, code: accessCode, role: "REP", wilaya: w, name: v.name, entityId: id
      });
      S.logAudit("تسجيل ممثل مديرية", `${v.name} — ${U.wName(w)}`, w);
      await S.saveState({ wilaya: w, governance: true, audit: true });
      const delivery = await M.sendMail("تسجيلكم كممثل لمديرية الشباب والرياضة", `تم تسجيلكم كممثل معتمد للجمعيات العامة.\nرمز التطبيق المرافق: ${accessCode}`, noticeTarget("representative", rep), "REP_APPROVED");
      window.App.render();
      window.UI.toast(delivery.ok ? "تم تسجيل الممثل وإرسال رمز التطبيق." : "تم تسجيل الممثل وتعذّر تأكيد إرسال رمز التطبيق.", delivery.ok ? "ok" : "warn");
    });
  }

  async function approveRepresentativeRequest(id) {
    return runGuarded(`approveRepresentativeRequest:${id}`, async () => {
      if (!P.hasPerm("rep.register")) return window.UI.toast("غير مخوّل لاعتماد طلبات الممثلين.", "err");
      const actor=window.currentUser;
      const rep = window.App.vis(window.state.representatives).find(x => x.id === id && x.status === "PENDING");
      if (!rep) return;
      const v = await window.UI.formModal({
        title: `اعتماد ممثل المديرية — ${rep.fullName}`,
        desc: `سيُفعّل حساب الممثل ويُرسل رمز التطبيق إلى ${rep.email || "البريد المسجل"}.`,
        ok: "اعتماد وإرسال الرمز",
        fields: [{ id: "confirm", label: "التأكيد", type: "checkbox", checkLabel: "أوافق على اعتماد هذا الممثل", value: false }]
      });
      if (!v?.confirm || actor!==window.currentUser || !P.hasPerm("rep.register") || !window.state.representatives.includes(rep) || rep.status!=="PENDING") return;
      const commitDecision=beginDecision(rep,window.state.accounts.find(a=>a.role==="REP"&&a.entityId===rep.id&&a.wilaya===rep.wilaya));
      rep.status = "APPROVED";
      rep.approvedAt = U.today();
      rep.approvedBy = window.currentUser.name;
      rep.accessCode = newRepCode(rep.wilaya);
      rep.mailUpdatedAt = new Date().toISOString();
      const existingAccount = window.state.accounts.find(a => a.role === "REP" && a.entityId === rep.id && a.wilaya === rep.wilaya);
      if (existingAccount) {
        existingAccount.code = rep.accessCode;
        existingAccount.name = rep.fullName;
        existingAccount.entityId = rep.id;
      } else {
        window.state.accounts.push({ username: `REP-${rep.wilaya}-${rep.id}`, code: rep.accessCode, role: "REP", wilaya: rep.wilaya, name: rep.fullName, entityId: rep.id });
      }
      S.logAudit("اعتماد ممثل مديرية", `${rep.fullName} — ${U.wName(rep.wilaya)}`, rep.wilaya,null,S.diff({status:"PENDING"},{status:rep.status}));
      await commitDecision({ wilaya: rep.wilaya, governance: true, audit: true });
      const mailResult = await M.sendMail("اعتمادكم كممثل لمديرية الشباب والرياضة", `تم اعتماد طلب تسجيلكم كممثل للمديرية.\nرمز الدخول للتطبيق: ${rep.accessCode}`, noticeTarget("representative", rep), "REP_APPROVED");
      window.App.render();
      window.UI.toast(mailResult?.ok ? "تم اعتماد الممثل وإرسال رمز الدخول." : "تم اعتماد الممثل، لكن تعذر تأكيد إرسال البريد الإلكتروني.", mailResult?.ok ? "ok" : "warn");
    });
  }

  async function rejectRepresentativeRequest(id) {
    return runGuarded(`rejectRepresentativeRequest:${id}`, async () => {
      if (!P.hasPerm("rep.register")) return window.UI.toast("غير مخوّل للبت في طلبات الممثلين.", "err");
      const actor=window.currentUser;
      const rep = window.App.vis(window.state.representatives).find(x => x.id === id && x.status === "PENDING");
      if (!rep) return;
      const v = await window.UI.formModal({
        title: `رفض طلب ممثل — ${rep.fullName}`,
        desc: "يُحفظ التعليل في سجل الطلب ويُرسل إلى مقدم الطلب.",
        ok: "رفض الطلب",
        fields: [{ id: "reason", label: "تعليل الرفض", type: "textarea", required: true }]
      });
      const reason = String(v?.reason || "").trim();
      if (!reason || actor!==window.currentUser || !P.hasPerm("rep.register") || !window.state.representatives.includes(rep) || rep.status!=="PENDING") return;
      const commitDecision=beginDecision(rep);
      rep.status = "REJECTED";
      rep.decisionNote = reason;
      rep.rejectedAt = U.today();
      rep.rejectedBy = window.currentUser.name;
      rep.mailUpdatedAt = new Date().toISOString();
      window.state.accounts = window.state.accounts.filter(a => !(a.role==="REP" && a.wilaya===rep.wilaya && a.entityId===rep.id));
      S.logAudit("رفض طلب ممثل مديرية", `${rep.fullName}: ${reason}`, rep.wilaya,null,S.diff({status:"PENDING"},{status:rep.status}));
      await commitDecision({ wilaya: rep.wilaya, governance: true, audit: true });
      const mailResult = await M.sendMail("نتيجة طلب تسجيل ممثل المديرية", `تم رفض طلب تسجيلكم.\nالتعليل: ${reason}`, noticeTarget("representative", rep), "REP_REJECTED");
      window.App.render();
      window.UI.toast(mailResult?.ok ? "تم حفظ قرار الرفض وإبلاغ مقدم الطلب." : "تم حفظ قرار الرفض، لكن تعذر تأكيد إرسال البريد الإلكتروني.", mailResult?.ok ? "ok" : "warn");
    });
  }

  async function registerEntity() {
    return runGuarded("registerEntity", async () => {
      if (!P.hasPerm("entities.manage")) return window.UI.toast("إنشاء المديريات والحسابات صلاحية الإدارة المركزية.", "err");
      const v = await window.UI.formModal({
        title: "إنشاء وتوليد حساب جهة إدارية أو رقابية",
        desc: "يُنشأ الحساب ويُرسل رمز الدخول السري إلى البريد الإلكتروني المعتمد.",
        ok: "إنشاء وإرسال البيانات",
        fields: [
          { id: "t", label: "نوع الجهة", type: "select", options: Object.entries(window.AT_CONST.ENTITY_TYPES).map(([k, x]) => [k, x.label]) },
          { id: "w", label: "الولاية", type: "select", options: U.getWilayasList().map(w => [w.slice(0, 2), w]), required: true },
          { id: "n", label: "اسم الجهة / المسؤول", required: true },
          { id: "e", label: "البريد الإلكتروني للجهة", type: "email", required: true }
        ]
      });
      if (!v) return;
      const T = window.AT_CONST.ENTITY_TYPES[v.t];
      const w = U.wCode(v.w);
      if (!window.state.directorates.some(d => d.wilaya === w)) {
        window.state.directorates.push({ id: `DIR-${w}`, wilaya: w, name: U.wName(w).slice(3) || w, email: v.e });
      }
      let username = `${T.prefix}-${w}${v.t === "BUREAU" ? "-BUREAU" : v.t === "DIRECTORATE" ? "-DIRECTOR" : ""}`;
      let k = 2;
      const base = username;
      while (window.state.accounts.some(a => a.username === username)) username = `${base}-${k++}`;
      const code = U.genCode(`${T.prefix}-${w}`);
      const id = U.uid("ENT");

      const entity = { id, type: v.t, wilaya: w, name: v.n, email: v.e, username, code, active: true, createdAt: U.today() };
      window.state.entities.push(entity);
      window.state.accounts.push({ username, code, role: T.role, wilaya: w, name: v.n, entityId: id });
      S.logAudit("تسجيل جهة ولائية", `${T.label}: ${v.n} (${U.wName(w)})`, w);
      await S.saveState({ wilaya: "00", governance: true, audit: true });
      const delivery = await M.sendMail(`حساب ${T.label} في AssociaTech-DZ`, `الجهة: ${v.n}\nالولاية: ${U.wName(w)}\nرمز الدخول السري: ${code}`, noticeTarget(entityNoticeKind[entity.type], entity), "ENTITY_REGISTERED");
      window.App.render();
      window.UI.toast(delivery.ok ? "تم إنشاء الحساب وإرسال بيانات الدخول." : "تم إنشاء الحساب وتعذّر تأكيد إرسال بيانات الدخول.", delivery.ok ? "ok" : "warn");
    });
  }

  async function toggleEntity(id) {
    return runGuarded(`toggleEntity:${id}`, async () => {
      if (!P.hasPerm("entities.manage")) return;
      const e = window.state.entities.find(x => x.id === id);
      if (!e) return;
      const auditBefore={active:e.active!==false};
      e.active = e.active === false;
      S.logAudit("تغيير حالة جهة", `${e.name}: ${e.active ? "تفعيل" : "إيقاف"}`, e.wilaya,null,S.diff(auditBefore,{active:e.active}));
      await S.saveState({ wilaya: "00", governance: true, audit: true });
      window.App.render();
    });
  }

  async function regenEntity(id) {
    return runGuarded(`regenEntity:${id}`, async () => {
      if (!P.hasPerm("entities.manage")) return;
      const e = window.state.entities.find(x => x.id === id);
      if (!e) return;
      e.code = U.genCode(`${window.AT_CONST.ENTITY_TYPES[e.type].prefix}-${e.wilaya}`);
      window.state.accounts.filter(a => a.entityId === id).forEach(a => { a.code = e.code; });
      S.logAudit("تجديد رمز جهة", e.name, e.wilaya,null,S.diff({credentialState:"الرمز السابق"},{credentialState:"رمز جديد وإبطال السابق"}));
      await S.saveState({ wilaya: "00", governance: true, audit: true });
      const delivery = await M.sendMail(`تجديد رمز الدخول — ${e.name}`, `رمز الدخول الجديد: ${e.code}`, noticeTarget(entityNoticeKind[e.type], e), "ENTITY_CODE_REGEN");
      window.App.render();
      window.UI.toast(delivery.ok ? "تم تجديد رمز الجهة وإرساله." : "تم تجديد الرمز وتعذّر تأكيد الإرسال.", delivery.ok ? "ok" : "warn");
    });
  }

  async function regenRepresentative(id) {
    return runGuarded(`manageRepresentative:${id}`, async () => {
      if (!P.hasPerm("rep.register") && !P.hasPerm("entities.manage")) return window.UI.toast("غير مخوّل لتوليد رموز الممثلين.", "err");
      const rep = window.App.vis(window.state.representatives).find(x => x.id === id && x.status === "APPROVED");
      if (!rep || !rep.email) return window.UI.toast("تحقّق من البريد المسجّل للممثل.", "warn");
      const inUse=()=>window.state.dossiers.some(d=>d.repId===id && S.fieldRecord(d));
      if(inUse())return window.UI.toast("لا يمكن تغيير رمز الممثل أثناء مهمة ميدانية.","warn");
      const actor=window.currentUser, before=rep.accessCode, email=rep.email;
      const accepted=await window.UI.formModal({
        title:"إعادة توليد كود الممثل",
        desc:"سيُلغى الرمز السابق ويُرسل الرمز الجديد إلى "+U.esc(email)+" بعد تأكيد المزامنة.",
        fields:[{id:"confirm",type:"checkbox",checkLabel:"أؤكد إعادة توليد الكود",value:false}],ok:"توليد وإرسال"
      });
      if(!accepted?.confirm || inUse() || actor!==window.currentUser || !window.state.representatives.includes(rep) ||
         rep.accessCode!==before || rep.email!==email || rep.status!=="APPROVED" ||
         !(P.hasPerm("rep.register")||P.hasPerm("entities.manage")))return;
      const commitDecision=beginDecision(rep,...window.state.accounts.filter(x=>x.entityId===id));
      rep.accessCode = newRepCode(rep.wilaya);

      rep.mailUpdatedAt = new Date().toISOString();
      const repAccounts = window.state.accounts.filter(a => a.role === "REP" && a.entityId === rep.id && a.wilaya === rep.wilaya);
      if (repAccounts.length) repAccounts.forEach(a => { a.code = rep.accessCode; a.updatedAt=rep.mailUpdatedAt; });
      else window.state.accounts.push({ username: `REP-${rep.wilaya}-${rep.id}`, code: rep.accessCode, role: "REP", wilaya: rep.wilaya, name: rep.fullName, entityId: rep.id });
      S.logAudit("تجديد رمز ممثل", `${rep.fullName} — ${U.wName(rep.wilaya)}`, rep.wilaya,null,S.diff({credentialState:"الرمز السابق"},{credentialState:"رمز جديد وإبطال السابق"}));
      await commitDecision({ wilaya: rep.wilaya, governance: true, audit: true });
      M.discardOldCodes(rep);
      const delivery = await M.sendMail("تجديد رمز تطبيق الممثل", `تم تجديد رمز الدخول الخاص بكم للتطبيق المرافق.\nرمز الدخول الجديد: ${rep.accessCode}`, noticeTarget("representative", rep), "REP_CODE_REGEN");
      window.App.render();
      window.UI.toast(delivery.ok ? "تم تجديد رمز الممثل وإرساله إلى بريده." : "تم تجديد الرمز وتعذّر تأكيد إرساله بالبريد.", delivery.ok ? "ok" : "warn");
    });
  }

  async function deleteRepresentative(id) {
    return runGuarded(`manageRepresentative:${id}`, async () => {
      if (!P.hasPerm("rep.register") && !P.hasPerm("entities.manage")) return window.UI.toast("غير مخوّل لحذف ممثل.", "err");
      const rep = window.App.vis(window.state.representatives).find(x => x.id === id && x.status==="APPROVED");
      if (!rep) return;
      const actor=window.currentUser;
      const assigned=()=>window.state.dossiers.some(d=>d.repId===id && !d.deleted && d.status==="APPROVED");
      if(assigned())return window.UI.toast("غيّر تكليف الممثل في الجلسات المعتمدة قبل الحذف.", "warn");
      const reason = await window.UI.askReason("حذف الممثل — "+U.esc(rep.fullName), "سيُلغى حساب الممثل ورمزه مع إبقاء المحاضر المؤرشفة. أدخل سبب الحذف للتأكيد.");
      if (!reason?.trim() || actor!==window.currentUser || assigned() || rep.status!=="APPROVED" ||
          !window.state.representatives.includes(rep) || !(P.hasPerm("rep.register")||P.hasPerm("entities.manage"))) return;
      if(!S.review("حذف ممثل · "+rep.fullName,"سيُلغى الحساب والرمز مع بقاء المحاضر المؤرشفة."))return;
      // Leave only a dated marker so older national snapshots cannot restore this account.
      const stamp=new Date().toISOString();
      const marker={id,wilaya:rep.wilaya,status:"DELETED",active:false,deleted:true,updatedAt:stamp,mailUpdatedAt:stamp};
      const commitDecision=beginDecision();
      window.state.representatives = window.state.representatives.map(x => x===rep ? marker : x);
      window.state.accounts = window.state.accounts.filter(a => !(a.role==="REP" && a.entityId===id && a.wilaya===rep.wilaya));

      S.logAudit("حذف ممثل مديرية", `${rep.fullName} — ${U.wName(rep.wilaya)}`, rep.wilaya, reason,S.diff({status:rep.status},{status:marker.status}));
      await commitDecision({ wilaya: rep.wilaya, governance: true, audit: true });
      M.discardOldCodes(marker);
      window.App.render();
      const pending=window.state.sessionDirty?.count>0;
      window.UI.toast(pending?"تم حذف الممثل محليًا وينتظر المزامنة.":"تم حذف الممثل وحفظ التعليل.",pending?"warn":"ok");
    });
  }

  function noticeTargets(category, associationIds) {
    if (category === "MEMBERS") {
      const latest = new Map(window.App.vis(window.state.dossiers).map(dossier => [dossier.assocId, dossier]));
      const hasAssociationFilter = Array.isArray(associationIds);
      const selectedAssociationIds = hasAssociationFilter ? associationIds : (noticeAssociationSelection.size
        ? [...noticeAssociationSelection] : [U.$("noticeAssociation")?.value].filter(Boolean));
      return [...latest.values()].filter(dossier => hasAssociationFilter
        ? selectedAssociationIds.includes(dossier.assocId)
        : !selectedAssociationIds.length || selectedAssociationIds.includes(dossier.assocId))
        .flatMap(dossier => {
          const register=S.registeredMembers(findA(dossier.assocId));
          return S.splitRoster(dossier).members.filter(m=>register.some(x=>sameMember(x,m) && x.email===m.email)).map((member, index) => ({
            id: `${dossier.id}:${member.mailId || index}`, name: `${member.name} — ${dossier.assocName}`, wilaya: dossier.wilaya,
            email: member.email, member, dossier
          }));
        });
    }
    if (category === "ASSOCIATIONS") {
      return window.App.vis(window.state.associations)
        .filter(assoc => window.App.isNat() || assoc.wilaya === window.currentUser.wilaya);
    }
    if (!window.App.isNat()) return [];
    if (category === "REP") return window.state.representatives.filter(row => row.status === "APPROVED");
    const typeByRole = { "DJS-DIRECTOR": "DIRECTORATE", INSPECTION: "INSPECTION", "DJS-BUREAU": "BUREAU" };
    return window.state.entities.filter(e => e.type === typeByRole[category] && e.active !== false)
      .sort((a, b) => Number(a.wilaya) - Number(b.wilaya));
  }

  function refreshNoticeRecipients() {
    const category = U.$("noticeCategory")?.value;
    const targetBox = U.$("noticeRecipients");
    if (!targetBox) return;
    const associationOnly = ["INSPECTION", "DJS-BUREAU"].includes(window.currentUser?.role);
    const associationMode = category === "ASSOCIATIONS";
    if (associationOnly) {
      const associations = noticeTargets("ASSOCIATIONS");
      const query = (U.$("noticeSearch")?.value || "").trim().toLowerCase();
      const filteredAssociations = associations.filter(assoc => !query || `${assoc.name} ${U.wName(assoc.wilaya)}`.toLowerCase().includes(query));
      if (U.$("noticeCategoryGroup")) U.$("noticeCategoryGroup").style.display = "none";
      U.$("noticeAssociationGroup").style.display = "none";
      U.$("noticeDeliveryGroup").style.display = "";
      U.$("noticeSearchGroup").style.display = "";
      U.$("noticeSearchLabel").textContent = U.$("noticeAssociationDelivery").value === "MEMBERS" ? "بحث بالجمعية أو العضو" : "بحث باسم الجمعية أو الولاية";
      U.$("noticeSearch").placeholder = U.$("noticeAssociationDelivery").value === "MEMBERS" ? "ابحث عن جمعية أو عضو" : "ابحث عن جمعية أو ولاية";
      U.$("noticeAssociationPickerGroup").style.display = "";
      U.$("noticeEntityPickerGroup").style.display = U.$("noticeAssociationDelivery").value === "MEMBERS" ? "" : "none";
      const eligibleAssociations = filteredAssociations.filter(assoc => U.$("noticeAssociationDelivery").value === "MEMBERS" || assoc.email);
      const allAssociationsChecked = eligibleAssociations.length > 0 && eligibleAssociations.every(assoc => noticeAssociationSelection.has(assoc.id));
      U.$("noticeAssociationPicker").innerHTML =
        `<label class="doc-check-item"><input type="checkbox" ${allAssociationsChecked ? "checked" : ""} onchange="AT_FLOWS.selectAllNoticeAssociations(this.checked)"><span>تحديد كل الجمعيات (${eligibleAssociations.length})</span></label>`
        + (filteredAssociations.length ? filteredAssociations.map(assoc => `<label class="doc-check-item"><input type="checkbox" value="${U.esc(assoc.id)}" ${noticeAssociationSelection.has(assoc.id) ? "checked" : ""} ${U.$("noticeAssociationDelivery").value === "ASSOCIATION" && !assoc.email ? "disabled" : ""} onchange="AT_FLOWS.toggleNoticeAssociation(this.value,this.checked)"><span><b>${U.esc(assoc.name)}</b> — ${U.esc(U.wName(assoc.wilaya))}${assoc.email ? "" : " — لا يوجد بريد مسجل"}</span></label>`).join("") : `<div class="small muted">لا توجد جمعيات مطابقة للبحث.</div>`);

      const selectedAssociations = associations.filter(assoc => noticeAssociationSelection.has(assoc.id));
      if (U.$("noticeAssociationDelivery").value !== "MEMBERS") {
        targetBox.innerHTML = "";
        U.$("noticeEmails").value = selectedAssociations.map(assoc => assoc.email).filter(Boolean).join("; ");
        U.$("noticeSelectionCount").textContent = `${selectedAssociations.length} جمعية محددة`;
        U.$("noticeAssociationSelectionCount").textContent = `${selectedAssociations.length} جمعية محددة`;
        return;
      }

      const members = noticeTargets("MEMBERS", selectedAssociations.map(assoc => assoc.id));
      const filteredMembers = members.filter(row => !query || `${row.name} ${row.email || ""} ${U.wName(row.wilaya)}`.toLowerCase().includes(query));
      const eligibleMembers = filteredMembers.filter(row => row.email);
      const allMembersChecked = eligibleMembers.length > 0 && eligibleMembers.every(row => noticeSelection.has(row.id));
      targetBox.innerHTML = `<label class="doc-check-item"><input type="checkbox" ${allMembersChecked ? "checked" : ""} onchange="AT_FLOWS.selectAllNoticeRecipients(this.checked)"><span>تحديد كل الأعضاء ذوي البريد (${eligibleMembers.length})</span></label>`
        + (filteredMembers.length ? filteredMembers.map(row => `<label class="doc-check-item"><input type="checkbox" value="${U.esc(row.id)}" ${noticeSelection.has(row.id) ? "checked" : ""} ${row.email ? "" : "disabled"} onchange="AT_FLOWS.toggleNoticeRecipient(this.value,this.checked)"><span><b>${U.esc(row.name)}</b> — ${U.esc(row.email || "لا يوجد بريد مسجل")}</span></label>`).join("") : `<div class="small muted">لا يوجد أعضاء مطابقون للبحث.</div>`);
      const selectedMembers = members.filter(row => noticeSelection.has(row.id) && row.email);
      U.$("noticeEmails").value = selectedMembers.map(row => row.email).join("; ");
      U.$("noticeSelectionCount").textContent = `${selectedMembers.length} عضو محدد`;
      U.$("noticeAssociationSelectionCount").textContent = `${selectedAssociations.length} جمعية محددة`;
      return;
    }

    U.$("noticeSearchGroup").style.display = associationMode && U.$("noticeAssociationDelivery").value !== "MEMBERS" ? "none" : "";
    U.$("noticeEntityPickerGroup").style.display = associationMode && U.$("noticeAssociationDelivery").value !== "MEMBERS" ? "none" : "";
    U.$("noticeAssociationGroup").style.display = associationMode ? "" : "none";
    U.$("noticeDeliveryGroup").style.display = associationMode ? "" : "none";
    if (U.$("noticeSearchLabel")) U.$("noticeSearchLabel").textContent = associationMode ? "بحث باسم العضو" : "بحث بالاسم أو الولاية";
    if (U.$("noticeEntityPickerLabel")) U.$("noticeEntityPickerLabel").textContent = associationMode ? "اختيار كل الأعضاء أو أعضاء محددين" : "اختيار جهة واحدة أو أكثر أو الكل";
    if (U.$("noticeSearch")) U.$("noticeSearch").placeholder = associationMode ? "بحث باسم العضو" : "اكتب للبحث";

    if (associationMode) {
      const associations = noticeTargets("ASSOCIATIONS");
      const associationSelect = U.$("noticeAssociation");
      const search = (U.$("noticeAssociationSearch").value || "").trim().toLowerCase();
      const filteredAssociations = associations.filter(assoc => !search || `${assoc.name} ${U.wName(assoc.wilaya)}`.toLowerCase().includes(search));
      const previousId = noticeSelectionAssociation || associationSelect.value;
      const selectedAssociation = associations.find(assoc => assoc.id === previousId);
      const options = filteredAssociations.slice();
      if (selectedAssociation && !options.some(assoc => assoc.id === selectedAssociation.id)) options.unshift(selectedAssociation);
      if (!options.length && selectedAssociation) options.push(selectedAssociation);
      associationSelect.innerHTML = options.map(assoc => `<option value="${U.esc(assoc.id)}">${U.esc(assoc.name)} — ${U.esc(U.wName(assoc.wilaya))}</option>`).join("");
      if (options.some(assoc => assoc.id === previousId)) associationSelect.value = previousId;
      else associationSelect.value = options[0]?.id || "";
      if (associationSelect.value !== previousId) noticeSelection = new Set();
      noticeSelectionAssociation = associationSelect.value;
      const association = associations.find(assoc => assoc.id === associationSelect.value);
      if (U.$("noticeAssociationEmail")) U.$("noticeAssociationEmail").value = association?.email || "";

      const delivery = U.$("noticeAssociationDelivery").value;
      if (delivery !== "MEMBERS") {
        targetBox.innerHTML = "";
        if (U.$("noticeEmails")) U.$("noticeEmails").value = association?.email || "";
        if (U.$("noticeSelectionCount")) U.$("noticeSelectionCount").textContent = association ? "بريد الجمعية المحددة" : "اختر جمعية";
        return;
      }

      const members = noticeTargets("MEMBERS", association?.id);
      const query = (U.$("noticeSearch")?.value || "").trim().toLowerCase();
      const filtered = members.filter(row => !query || `${row.name} ${U.wName(row.wilaya)}`.toLowerCase().includes(query));
      const eligible = filtered.filter(row => row.email);
      const allChecked = eligible.length > 0 && eligible.every(row => noticeSelection.has(row.id));
      targetBox.innerHTML = `<label class="doc-check-item"><input type="checkbox" ${allChecked ? "checked" : ""} onchange="AT_FLOWS.selectAllNoticeRecipients(this.checked)"><span>تحديد كل الأعضاء ذوي البريد (${eligible.length})</span></label>`
        + (filtered.length ? filtered.map(row => `<label class="doc-check-item"><input type="checkbox" value="${U.esc(row.id)}" ${noticeSelection.has(row.id) ? "checked" : ""} ${row.email ? "" : "disabled"} onchange="AT_FLOWS.toggleNoticeRecipient(this.value,this.checked)"><span><b>${U.esc(row.name)}</b> — ${U.esc(row.email || "لا يوجد بريد مسجل")}</span></label>`).join("") : `<div class="small muted">لا يوجد أعضاء مطابقون للبحث.</div>`);
      const selected = members.filter(row => noticeSelection.has(row.id));
      if (U.$("noticeEmails")) U.$("noticeEmails").value = selected.map(row => row.email).filter(Boolean).join("; ");
      if (U.$("noticeSelectionCount")) U.$("noticeSelectionCount").textContent = `${selected.length} عضو محدد`;
      return;
    }

    const list = noticeTargets(category);
    const query = (U.$("noticeSearch")?.value || "").trim().toLowerCase();
    const filtered = list.filter(x => !query || `${x.name || x.fullName} ${U.wName(x.wilaya)}`.toLowerCase().includes(query));
    const allChecked = filtered.length > 0 && filtered.every(x => noticeSelection.has(x.id));
    targetBox.innerHTML = `<label class="doc-check-item"><input type="checkbox" ${allChecked ? "checked" : ""} onchange="AT_FLOWS.selectAllNoticeRecipients(this.checked)"><span>تحديد كل النتائج (${filtered.length})</span></label>`
      + (filtered.length ? filtered.map(x => `<label class="doc-check-item"><input type="checkbox" value="${U.esc(x.id)}" ${noticeSelection.has(x.id) ? "checked" : ""} onchange="AT_FLOWS.toggleNoticeRecipient(this.value,this.checked)"><span><b>${U.esc(x.name || x.fullName)}</b> — ${U.esc(U.wName(x.wilaya))}</span></label>`).join("") : `<div class="small muted">لا توجد جهات مطابقة للبحث.</div>`);
    const selected = list.filter(x => noticeSelection.has(x.id));
    const emails = selected.map(x => entityNoticeKind[x.type] ? x.notificationEmail || window.AT_CONFIG.centralEmail : x.email).filter(Boolean);
    if (U.$("noticeEmails")) U.$("noticeEmails").value = emails.join("; ");
    if (U.$("noticeSelectionCount")) U.$("noticeSelectionCount").textContent = `${selected.length} جهة محددة`;
  }

  function toggleNoticeRecipient(id, checked) {
    if (checked) noticeSelection.add(id); else noticeSelection.delete(id);
    refreshNoticeRecipients();
  }

  function selectAllNoticeRecipients(checked) {
    const category = U.$("noticeCategory")?.value;
    const associationOnly = ["INSPECTION", "DJS-BUREAU"].includes(window.currentUser?.role);
    const list = associationOnly
      ? noticeTargets("MEMBERS", [...noticeAssociationSelection])
      : category === "ASSOCIATIONS" ? noticeTargets("MEMBERS") : noticeTargets(category);
    const query = (U.$("noticeSearch")?.value || "").trim().toLowerCase();
    list.filter(x => !query || `${x.name || x.fullName} ${U.wName(x.wilaya)}`.toLowerCase().includes(query)).forEach(x => {
      if ((category === "ASSOCIATIONS" || associationOnly) && !x.email) return;
      if (checked) noticeSelection.add(x.id); else noticeSelection.delete(x.id);
    });
    refreshNoticeRecipients();
  }

  function toggleNoticeAssociation(id, checked) {
    if (checked) noticeAssociationSelection.add(id);
    else {
      noticeAssociationSelection.delete(id);
      const memberIds = new Set(noticeTargets("MEMBERS", [id]).map(row => row.id));
      memberIds.forEach(memberId => noticeSelection.delete(memberId));
    }
    refreshNoticeRecipients();
  }

  function selectAllNoticeAssociations(checked) {
    const query = (U.$("noticeSearch")?.value || "").trim().toLowerCase();
    const matching = noticeTargets("ASSOCIATIONS")
      .filter(assoc => (!query || `${assoc.name} ${U.wName(assoc.wilaya)}`.toLowerCase().includes(query)) &&
        (U.$("noticeAssociationDelivery").value === "MEMBERS" || assoc.email));
    matching.forEach(assoc => {
      if (checked) noticeAssociationSelection.add(assoc.id);
      else {
        noticeAssociationSelection.delete(assoc.id);
        new Set(noticeTargets("MEMBERS", [assoc.id]).map(row => row.id))
          .forEach(memberId => noticeSelection.delete(memberId));
      }
    });
    refreshNoticeRecipients();
  }

  async function sendNotice() {
    if (!P.hasPerm("notices.send")) return window.UI.toast("غير مخوّل لإرسال إشعارات.", "err");
    noticeSelection = new Set();
    noticeSelectionAssociation = "";
    noticeAssociationSelection = new Set();
    const national = window.App.isNat();
    const associationOnly = ["INSPECTION", "DJS-BUREAU"].includes(window.currentUser?.role);
    const categories = national
      ? [["DJS-DIRECTOR", "المديريات الولائية"], ["INSPECTION", "المفتشيات"], ["DJS-BUREAU", "مكاتب الجمعيات"], ["REP", "الممثلون المعتمدون"], ["ASSOCIATIONS", "جمعية محددة"]]
      : [["ASSOCIATIONS", "جمعية محددة"]];
    window.UI.openModal("إرسال إشعار", `<form onsubmit="AT_FLOWS.submitNotice(event)">
      ${associationOnly ? `<input type="hidden" id="noticeCategory" value="ASSOCIATIONS">` : `<div class="form-group" id="noticeCategoryGroup"><label class="form-label" for="noticeCategory">الفئة المستقبلة</label><select id="noticeCategory" class="form-input" onchange="AT_FLOWS.changeNoticeCategory()">${categories.map(([v,l]) => `<option value="${U.esc(v)}">${U.esc(l)}</option>`).join("")}</select></div>`}
      <div class="form-group" id="noticeAssociationGroup" style="display:none"><label class="form-label" for="noticeAssociationSearch">البحث عن جمعية</label><input id="noticeAssociationSearch" class="form-input" oninput="AT_FLOWS.refreshNoticeRecipients()" placeholder="اكتب اسم الجمعية أو الولاية"><label class="form-label" for="noticeAssociation" style="margin-top:8px">الجمعية</label><select id="noticeAssociation" class="form-input" onchange="AT_FLOWS.changeNoticeAssociation()"></select></div>
      <div class="form-group" id="noticeSearchGroup"><label class="form-label" id="noticeSearchLabel" for="noticeSearch">بحث بالاسم أو الولاية</label><input id="noticeSearch" class="form-input" oninput="AT_FLOWS.refreshNoticeRecipients()" placeholder="اكتب للبحث"></div>
      <div class="form-group" id="noticeDeliveryGroup" style="${associationOnly ? "" : "display:none"}"><label class="form-label" for="noticeAssociationDelivery">الإرسال إلى</label><select id="noticeAssociationDelivery" class="form-input" onchange="AT_FLOWS.changeNoticeDelivery()"><option value="ASSOCIATION">بريد الجمعية</option><option value="MEMBERS">أعضاء الجمعيات</option></select></div>
      <div class="form-group" id="noticeAssociationPickerGroup" style="${associationOnly ? "" : "display:none"}"><label class="form-label" for="noticeAssociationPicker">الجمعيات</label><div id="noticeAssociationPicker" class="notice-recipient-list"></div><div id="noticeAssociationSelectionCount" class="small muted" style="margin-top:5px">0 جمعية محددة</div></div>
      <div class="form-group" id="noticeEntityPickerGroup"><label class="form-label" id="noticeEntityPickerLabel">اختيار جهة واحدة أو أكثر أو الكل</label><div id="noticeRecipients" class="notice-recipient-list"></div><div id="noticeSelectionCount" class="small muted" style="margin-top:5px">0 جهة محددة</div></div>
      <div class="form-group"><label class="form-label" for="noticeEmails">البريد المستهدف</label><textarea id="noticeEmails" class="form-input" rows="3" readonly></textarea></div>
      <div class="form-group"><label class="form-label" for="noticeTitle">عنوان الإشعار</label><input id="noticeTitle" class="form-input" required></div>
      <div class="form-group"><label class="form-label" for="noticeBody">نص الإشعار</label><textarea id="noticeBody" class="form-input" required></textarea></div>
      <div class="modal-actions"><button class="btn btn-primary" type="submit">إرسال</button><button class="btn" type="button" onclick="UI.closeModal()">إلغاء</button></div>
    </form>`, true);
    refreshNoticeRecipients();
  }

  // The recovery copy is never selected as the next demo.
  function modelSnapshot(key, data) {
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open("associatech-dz-djf-models",1);
      req.onupgradeneeded=()=>req.result.createObjectStore("models");
      req.onerror=req.onblocked=()=>reject(Error("MODEL_STORAGE"));
      req.onsuccess=()=>{
        const db=req.result;
        const tx=db.transaction("models",data===undefined?"readonly":"readwrite");
        const store=tx.objectStore("models");
        const op=data===undefined?store.get(key):data===null?store.delete(key):store.put(data,key);
        tx.oncomplete=()=>{db.close();resolve(op.result)};
        tx.onabort=()=>{db.close();reject(Error("MODEL_STORAGE"))};
      };
    });
  }

  async function bindPracticeMember(next,rep) {
    const roles={PRESIDENT_CHECK:0,MULTI:0,ELIGIBLE:1,BIO_RESIGN:1,UNPAID:4};
    for(const d of next.dossiers){
      if(d.wilaya!=="04" || d.source!=="MODEL" || d.repSession ||
        ["ABSENT","AUTO","APPEAL","CONFLICT"].includes(d.modelCase) ||
        !(d.status==="APPROVED" || d.modelCase?.startsWith("BIO_")))continue;
      const member=d.members[roles[d.modelCase]??3];
      const proof=await makeIdentityProof_(rep.nin,rep.fullName,{});
      if(!proof || !member)throw Error("REP_CONFLICT");
      Object.assign(member,proof,{name:rep.fullName});
      member.email=window.AT_SEED.practiceEmail(member,rep,next.meta.demoModelId||next.meta.demoModel,
        d.wilaya,d.assocId.slice(-2)+"-"+member.mailId.split("-").pop());
      d.practiceMemberId=member.mailId;
      const club=next.associations.find(x=>x.id===d.assocId);
      Object.assign(club.members.find(m=>m.mailId===member.mailId),member);
      if(member.position==="رئيس الجمعية")club.presidentName=member.name;
      if(["AGE","BIO_APPEAL"].includes(d.modelCase)){
        const candidate=next.candidates.find(c=>c.dossierId===d.id && c.candidateGroup==="PRESIDENT");
        Object.assign(candidate,{name:member.name,nin:proof.nin,ninTag:proof.ninTag,mailId:member.mailId,email:member.email});
      }
    }
  }

  async function prepareModelAccounts(prev,next,fresh,memberId,mail){
    const fb=window.FB;
    const snap=await fb.get(fb.ref(fb.db,window.AT_CONFIG.collections.governance));
    if(!snap.exists())throw Error("MODEL_CHANGED");
    const cloud=snap.val();
    const remote=cloud.national_summary?.demoModelId;
    if(remote && remote!==(prev.meta.demoModelId||prev.meta.demoModel))throw Error("MODEL_CHANGED");
    const rep=window.AT_SEED.carryDemoAccounts(prev,next,cloud,mail);
    if(fresh)for(const d of next.dossiers){
      if(d.source!=="MODEL" || !["APPROVED","PENDING"].includes(d.status) || next.results.some(r=>r.dossierId===d.id))continue;
      d.submittedAt="";d.time="";delete d.date;delete d.secondConvocationDate;delete d.appointmentConfirmedAt;delete d.repSession;
      d.appointmentConfirmed=false;d.initialInviteSent=false;
    }
    if(!fresh)return false;
    if(memberId){
      if(!rep || memberId!==rep.id)throw Error("REP_CONFLICT");
      await bindPracticeMember(next,rep);
    }
    window.AT_DEMO?.prepare(next);
    if(!rep)return false;
    const options=next.dossiers.filter(d=>d.wilaya===rep.wilaya && d.status==="APPROVED" && d.source==="MODEL" && !d.modelCase?.startsWith("BIO_") &&
      !d.repSession && !next.appeals.some(a=>a.dossierId===d.id && a.status==="PENDING"));
    for(const d of options){
      // A fresh dossier ID keeps controls and device locks of older runs out of this session.
      const old=d.id;
      d.id=old+"-"+U.uid("RUN");
      for(const row of [...next.candidates,...next.appeals])if(row.dossierId===old)row.dossierId=d.id;
      d.repId=rep.id;
      d.repName=rep.fullName;
      // No grant until the bureau confirms the date and time.
    }
    return options.length>0;
  }

  async function installDemoModel(empty=false,restore=false) {
    return runGuarded("installDemoModel", async () => {
      const actor=window.currentUser,prev=window.state,models=window.AT_SEED.DEMO_MODELS,D=window.AT_DEMO;
      const active=D.idOf(prev);
      const allowed=()=>actor===window.currentUser && prev===window.state && D.allowed();
      if(!allowed() || (!models[active] && !prev.meta.demoEmpty) || (empty && prev.meta.demoEmpty))return;
      const previous=restore && prev.meta.previousModel;
      if(restore && (!previous || !Object.hasOwn(models,previous)))return;
      const practice=window.AT_SEED.practiceReps(prev);
      const participant=practice.length===1 ? practice[0] : null;
      const mailKey="ATDZ_DEMO_MAIL_"+actor.username;
      const mailFields={association:"الجمعيات",rep:"الممثلين الافتراضيين",member:"الأعضاء والمترشحين والطعون (يدعم +)"};
      let savedMail={};
      const showMail=!empty && !previous;
      if(!empty)try{savedMail=JSON.parse(localStorage.getItem(mailKey)||"{}")||{};}catch{}
      const v=await window.UI.formModal({
        title:empty?"تصفير البيئة وتركها فارغة":previous?"استعادة النموذج السابق":"اختيار نموذج التجربة",
        desc:empty?"تُحذف بيانات التجربة النشطة ونسختها المحفوظة في هذا المتصفح فقط. تبقى نسخة استرجاع واحدة والحسابات والإعدادات والصلاحيات.":"يستبدل هذا الإجراء البيانات النشطة في Firebase للتطبيقين. تُحفظ نسخة النموذج الحالي في هذا المتصفح مع إبقاء الإعدادات والصلاحيات.",
        ok:empty?"نسخ احتياطي وتصفير":previous?"استعادة":"تطبيق الاختيار",
        fields:[
          ...(showMail?[
            {id:"model",label:"النموذج",type:"select",required:true,value:active||"MODEL_1",options:Object.entries(models).map(([id,m])=>[id,m.option])},
            {id:"reset",type:"checkbox",checkLabel:"تصفير النموذج المختار فقط والبدء ببياناته الأولية",value:false},
            ...Object.entries(mailFields).map(([key,label])=>({id:"demo_"+key,type:"email",label:"بريد تجربة "+label+" — عند تركه فارغًا يُستخدم البريد الافتراضي",value:window.AT_SEED.demoMailbox(key,savedMail)})),
            ...(participant?[{id:"practice",type:"checkbox",checkLabel:"إدراج "+participant.fullName+" كعضو في حالات الاختبار داخل الجلسات التي يديرها وفي إجراءات الجمعية عند الإنشاء أو التصفير",value:true}]:[])
          ]:[]),
          {id:"confirm",type:"checkbox",checkLabel:"أوافق على استبدال النموذج النشط في Firebase",value:false}
        ]
      });
      if(!v?.confirm || !allowed())return;
      const id=empty?"":previous||v.model;
      if(!empty && !Object.hasOwn(models,id))return;
      if(!empty && !previous && id===active && !v.reset)return window.UI.toast("النموذج نشط بالفعل.","warn");
      const mail=empty?null:Object.fromEntries(Object.keys(mailFields).map(k=>[
        k,window.AT_SEED.demoMailbox(k,showMail?{[k]:v["demo_"+k]}:savedMail)
      ]));
      if(mail && Object.values(mail).some(x=>x && !/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(x)))return window.UI.toast("تحقّق من عناوين التجربة.","err");
      if(!window.FB || window.AT_SYNC.isCloudLoading() || prev.sessionDirty?.count || (!empty && window.AT_SYNC.getDataSyncQueue().length))
        return window.UI.toast("أكمل مزامنة البيانات والملفات قبل تبديل النموذج.","warn");
      let committed=false;
      try{
        const local=S.serializeStateForLocal(prev);
        const data=await D.read();
        D.check(data,prev);
        const raw=empty?null:previous?await modelSnapshot("previous"):v.reset?null:await modelSnapshot(id);
        if(previous && !raw)throw Error("MODEL_STORAGE");
        const snapshot=raw?JSON.parse(raw):null;
        if(raw && (!snapshot?.meta || D.idOf(snapshot)!==id || snapshot.meta.projectId!==window.AT_CONFIG.firebase.projectId ||
          !Array.isArray(snapshot.associations) || !snapshot.associations.length ||
          snapshot.associations.some(a=>!a.id?.startsWith("ASS-"+id+"-"))))throw Error("MODEL_STORAGE");
        const next=empty?D.blank(prev):S.normalize(snapshot||window.AT_SEED.build(id,mail));
        if(!empty)next.meta.previousModel=active||"";
        next.settings=structuredClone(prev.settings);
        next.permissions=structuredClone(prev.permissions);
        next.meta={...next.meta,demoModel:id,demoModelId:id,demoEmpty:empty,
          demoModelLabel:empty?"لا يوجد نموذج نشط":models[id].label,fallbackSeed:false};
        if(next.meta.projectId!==window.AT_CONFIG.firebase.projectId)throw Error("MODEL_CHANGED");
        await prepareModelAccounts(prev,next,!empty && !snapshot,v.practice?participant?.id:null,mail);
        D.preserve(prev,next,data.governance);
        // Unassigned files may be needed for verified identities or office administration.
        const retained=Object.values(data.files||{}).filter(x=>!x.deleted && !x.assocId && x.file && !x.file.assocId).map(x=>x.file);
        next.files=[...retained,...next.files.filter(f=>f.assocId && !retained.some(r=>r.id===f.id))];
        let cleanup;
        // Switching keeps the outgoing model available. Only a full wipe retires bridge resources.
        if(active && !empty){
          await modelSnapshot(active,local);
          if(await modelSnapshot(active)!==local)throw Error("MODEL_STORAGE");
        }
        if(active && empty){
          await D.saveBackup(data,local,modelSnapshot);
          if(M?.cleanupDemo){
            const rows=x=>Object.values(x||{}).filter(Boolean);
            const associations=rows(data.clubs).map(c=>c.club?.id).filter(Boolean);
            if(associations.length){
              const retired=rows(data.clubs).flatMap(c=>rows(c.dossiers)).flatMap(d=>[
                ...rows(d.fieldHistory),{sessionId:d.repSession?.codeHash?"RS-"+d.repSession.codeHash.slice(0,32):null}
              ].filter(h=>h.sessionId).map(h=>({id:d.id,assocId:d.assocId,convocationRound:d.convocationRound||1,sid:h.sessionId})));
              const permit=await M.cleanupDemo({associations,preflight:true});
              if(!permit.ok||!permit.before)throw Error("CLEANUP");
              cleanup={associations,retired,before:permit.before,
                files:rows(data.files).map(f=>f.file?.driveId).filter(Boolean),
                uploads:prev.archive.flatMap(x=>[x.id,x.reportId,x.correctionId].filter(Boolean).map(id=>"PV-"+id))};
            }
          }
        }
        if(!allowed() || JSON.stringify(data)!==JSON.stringify(await D.read()) || !allowed() ||
          local!==S.serializeStateForLocal(prev))throw Error("MODEL_CHANGED");
        if(!await window.AT_SYNC.replaceDemoModel(next))throw Error("WRITE");
        committed=true;
        D.verify(await D.read(),next);
        if(cleanup && !(await M.cleanupDemo(cleanup)).ok)throw Error("CLEANUP");
        if(!empty){
          if(active)await modelSnapshot("previous",local);
          if(showMail)try{localStorage.setItem(mailKey,JSON.stringify(mail));}catch{}
          window.UI.toast("تم تفعيل "+models[id].label+". اختر حسابك للدخول.","ok");
          await window.App.logout();
          return;
        }
        await D.clearHistory(modelSnapshot,active);
        window.App.render();
        window.UI.openModal("اكتملت المزامنة",(active?'<p>تأكد حفظ نسخة الاسترجاع المحلية قبل استبدال النموذج النشط.</p>':"")+'<p>'+
          U.esc(next.meta.demoModelLabel)+' · الولايات '+new Set(next.associations.map(a=>a.wilaya)).size+' · الجمعيات '+next.associations.length+' · التكليفات النشطة '+next.dossiers.filter(d=>d.repSession).length+
          ' · المحاضر '+next.results.length+' · الأرشيف '+next.archive.length+' · الإشعارات '+next.notifications.length+
          ' · الممثلون '+next.representatives.length+'</p><p>تم التحقق من بقاء حسابات الممثلين وصلاحيات المنصة.</p>');
      }catch(e){
        const msg={CLEANUP:"تعذّر تأكيد صلاحية تنظيف بيانات التجربة في الجسر. لم يبدأ الاستبدال.",REP_CONFLICT:"تعارض في بيانات الممثل المعتمد.",NON_DEMO:"توجد سجلات لم يتأكد ارتباطها بنموذج تجريبي.",GOVERNANCE:"تعذّر التحقق من الحسابات والإعدادات.",
          MODEL_CHANGED:"تغيّرت بيانات المنصة. أعد المزامنة.",WRITE:"لم يتأكد تحديث Firebase.",CANDIDATES:"تعذّرت مطابقة المترشحين.",MODEL_STORAGE:"تعذّر حفظ نسخة الاسترجاع في المتصفح."};
        window.UI.openModal("مراجعة العملية",committed&&e.message==="CLEANUP"?"تم الاستبدال، ولم يكتمل تنظيف بيانات الجسر أو الملفات. احتفظ بنسخة الاسترجاع.":committed?"تم الاستبدال، وتعذّر إتمام التحقق اللاحق. احتفظ بنسخة الاسترجاع.":msg[e.message]||"تعذّر التحقق من بيانات المنصة والنسخة الاحتياطية. توقفت العملية.");
      }finally{if(committed && actor===window.currentUser)window.AT_SYNC.attachRealtimeListeners?.();}
    });
  }

  function changeNoticeCategory() {
    noticeSelection = new Set();
    noticeAssociationSelection = new Set();
    if (U.$("noticeSearch")) U.$("noticeSearch").value = "";
    refreshNoticeRecipients();
  }

  function changeNoticeAssociation() {
    noticeSelection = new Set();
    noticeSelectionAssociation = U.$("noticeAssociation")?.value || "";
    if (U.$("noticeSearch")) U.$("noticeSearch").value = "";
    refreshNoticeRecipients();
  }

  function changeNoticeDelivery() {
    noticeSelection = new Set();
    if (U.$("noticeSearch")) U.$("noticeSearch").value = "";
    refreshNoticeRecipients();
  }

  async function submitNotice(event) {
    event.preventDefault();
    return runGuarded("submitNotice", async () => {
      if (!P.hasPerm("notices.send")) return;
      const category = U.$("noticeCategory")?.value;
      const associationOnly = ["INSPECTION", "DJS-BUREAU"].includes(window.currentUser?.role);
      const associationMode = category === "ASSOCIATIONS";
      const isMember = (associationMode || associationOnly) && U.$("noticeAssociationDelivery")?.value === "MEMBERS";
      const selectedAssociations = associationOnly
        ? noticeTargets("ASSOCIATIONS").filter(row => noticeAssociationSelection.has(row.id))
        : associationMode
          ? noticeTargets("ASSOCIATIONS").filter(row => row.id === U.$("noticeAssociation")?.value)
          : [];
      const association = selectedAssociations[0] || null;
      const selected = (associationMode || associationOnly)
        ? isMember
          ? noticeTargets("MEMBERS", selectedAssociations.map(row => row.id)).filter(row => noticeSelection.has(row.id) && row.email)
          : selectedAssociations.filter(row => row.email)
        : noticeTargets(category).filter(row => noticeSelection.has(row.id));
      const title = (U.$("noticeTitle")?.value || "").trim();
      const body = (U.$("noticeBody")?.value || "").trim();
      if (!selected.length || !title || !body) return window.UI.toast("حدد جمعية أو مستلماً واحداً على الأقل وأدخل العنوان والنص.", "err");
      const routing = await M.getNoticeRouting();
      if (!routing.ok) return window.UI.toast(`تعذّر تحديد وضع البريد (${routing.error}).`, "err");
      const clubs = isMember ? selectedAssociations.map(row => row.id) : [];
      if (isMember) selected.forEach(row => { row.member.mailId ||= U.uid("MEM"); });
      const targets = associationMode || associationOnly ? selectedAssociations.map(row => `ASSOC:${row.id}`)
        : selected.map(recipient => `ENTITY:${recipient.id}`);
      for (const target of targets) {
        S.notify(title, body, target);
      }
      S.logAudit("إرسال إشعارات مستهدفة", `${title} — عدد الجهات: ${selected.length}`, window.currentUser.wilaya);
      await S.saveState({ clubs, governance: true, audit: true });
      let failures = 0;
      for (const recipient of selected) {
        const kind = associationMode || associationOnly ? (isMember ? "members" : "association")
          : category === "REP" ? "representative" : entityNoticeKind[recipient.type];
        const target = isMember ? noticeTarget("members", recipient.member, {
          id: recipient.member.mailId, assocId: recipient.dossier.assocId, dossierId: recipient.dossier.id, wilaya: recipient.wilaya
        }) : noticeTarget(kind, recipient);
        const result = await M.sendMail(title, body, target, "NOTICE", { mode: routing.mode });
        if (!result.ok) failures++;
      }
      window.UI.closeModal();
      window.App.render();
      window.UI.toast(failures ? `حُفظ الإشعار وأُرسل إلى ${selected.length - failures} من ${selected.length} جهة؛ تعذر تأكيد ${failures} رسالة بسبب غياب البريد أو تعذر الإرسال.` : `أُرسل الإشعار إلى ${selected.length} جهة مستهدفة.`, failures ? "warn" : "ok");
    });
  }

  return {
    createAssoc, boardAction, setAssocStatus, regenCode, deleteAssoc, viewAssoc, approvedApplicantsPanelHtml,
    editRegisteredEmail, reviewMinutesMail,
    fieldReason, canEditPayment, addGuest, restoreRegistrant, maskMemberNin, restoreMemberNames, submitMembershipApplication, addMember, editMemberEmail, removeMember, togglePaid, importMembers,
    viewArchiveFiles, requestGA, approveGA, confirmGAAppointment, sendRepSession, rescheduleGA, postponeGA, cancelGA, addAgenda, addDossierFiles, sendInvites, completeSession, viewDossier,
    addCand, decideCand, referCandAsAppeal, addAppeal, decideAppeal,
    showAttachmentNames, openInspectionWorkbench, toggleInspectionArchiveConfirmation, confirmAccreditation, canCorrect, versions, openCorrection, viewPV, switchPvSection, printPV, verifyVoteCode,
    registerRepresentative, approveRepresentativeRequest, rejectRepresentativeRequest,
    viewAssocAdminFile, registerEntity, toggleEntity, regenEntity, regenRepresentative, deleteRepresentative,
    sendNotice, refreshNoticeRecipients, toggleNoticeRecipient, selectAllNoticeRecipients, toggleNoticeAssociation, selectAllNoticeAssociations, changeNoticeCategory, changeNoticeAssociation, changeNoticeDelivery, submitNotice,
    installDemoModel, restorePreviousModel:()=>installDemoModel(false,true)
  };
})();
