/* ===================== جسر البريد الإلكتروني والملفات (ثنائي الاتجاه) ===================== */
window.AT_MAIL = (() => {
  const U = window.AT_UTILS;

  const DEFAULT_CENTRAL_EMAIL = window.AT_CONFIG?.centralEmail || "";
  const DEFAULT_TEST_ROUTING = {enabled:false};

  function settings() {
    return window.AT_PERMS?.getSettings?.() || {};
  }

  function routeKindFor(target) {
    return target?.routeKind || (target?.grade || target?.fullName ? "representative" : target?.accessCode?.startsWith("CLB") || String(target?.id || "").startsWith("club-") ? "association" : "");
  }

  function effectiveMail(target) {
    const kind=target?.recipient?.kind || routeKindFor(target);
    if(["inspection","bureau","directorate"].includes(kind))return target.notificationEmail || DEFAULT_CENTRAL_EMAIL;
    return kind && kind!=="central" ? target?.email || "" : DEFAULT_CENTRAL_EMAIL;
  }

  let bridgeCredential = "";
  let bridgeDriveOnly = false;
  let bridgeCanMail = null;
  let bridgeIdentity = null;
  let noticeMode = "registered";

  const linkedRole=u=>["MJS-MINISTER","MJS-ADMIN","ADMIN-ALL","DJS-DIRECTOR","DJS-BUREAU","INSPECTION"].includes(u?.role);
  const roleKey=u=>"office-"+JSON.stringify([u.role,u.wilaya,u.username]);
  const preference=u=>"AT_GOOGLE_"+roleKey(u);
  function usePersonal(u){
    try{return linkedRole(u)&&localStorage.getItem(preference(u))==="personal"}catch{return false}
  }
  let activeSlot="";
  async function chooseBridge(){
    const user=window.currentUser;
    if(!linkedRole(user))return connectBridge(true);
    const choice=await window.UI.formModal({title:"الربط بحساب Google",
      desc:"تبقى المراسلات الرسمية والملفات في الحساب المركزي. الحساب الشخصي للدخول واستقبال الإشعارات فقط.",
      ok:"متابعة",fields:[{id:"mode",type:"select",label:"حساب الربط",
        options:[["central","استخدام البريد المركزي "+DEFAULT_CENTRAL_EMAIL],["personal","الربط بحساب Google آخر"],["reset","العودة إلى البريد المركزي"]],
        value:usePersonal(user)?"personal":"central"}]});
    if(!choice || window.currentUser!==user)return;
    const personal=choice.mode==="personal", slot=personal?roleKey(user):"";
    const fail=()=>window.UI.toast("لم يتم تأكيد الحساب. تحقّق من بريد Google وتفويض هذا الدور.","err");
    try{
      const selected=await window.getPortalBridgeToken(true,slot,true);
      if(!selected || user!==window.currentUser)return;
      let result=await callStaticBridge({action:"authorize"},user,selected);
      if(user!==window.currentUser)return;
      if(personal || choice.mode==="reset"){
        const proof=result.ok?selected:bridgeConnected()&&useGoogleIdentity?bridgeCredential:await window.getPortalBridgeToken(false);
        if(!proof||user!==window.currentUser)return fail();
        const changed=await callStaticBridge({action:"linkOfficeGoogle",selectedToken:selected,central:!personal},user,proof);
        if(!changed.ok||user!==window.currentUser)return fail();
        if(user.entityId){
          const office=window.state.entities.find(e=>e.id===user.entityId && e.wilaya===user.wilaya);
          if(office){
            office.notificationEmail=personal?changed.email:"";
            office.notificationUpdatedAt=office.updatedAt=new Date().toISOString();
            await window.AT_STATE.saveState({wilaya:user.wilaya,governance:true});
          }
        }
      }else if(!result.ok || result.personal)return fail();
      if(user!==window.currentUser)return;
      localStorage.setItem(preference(user),personal?"personal":"central");
      disconnectBridge();
      if(!await ensureBridge())return fail();
      window.App.render();
      window.UI.toast("تم تفعيل الربط.","ok");
    }catch{fail()}
  }

  async function callStaticBridge(payload, user, credential) {
    const url = window.AT_CONFIG?.staticBridgeUrl;
    if (!url) return { ok: false, error: "BRIDGE_URL_MISSING" };
    try {
      const office={};
      if(linkedRole(user) && credential?.includes(".") && user.code && window.crypto?.subtle){
        const utf8=new TextEncoder();
        const key=await window.crypto.subtle.importKey("raw",utf8.encode(user.code),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
        const input=JSON.stringify([credential,user.role,user.username,user.wilaya,payload.action==="cleanupDemo"?"authorize":payload.action,payload.action==="officeSignal"?payload.signal:payload.selectedToken||""]);
        const tag=await window.crypto.subtle.sign("HMAC",key,utf8.encode(input));
        office.accountProof=Array.from(new Uint8Array(tag),n=>n.toString(16).padStart(2,"0")).join("");
        office.entityId=user.entityId;
        if(user!==window.currentUser)return {ok:false,error:"SESSION_CHANGED"};
      }
      const response = await fetch(url, {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          ...payload,
          ...(user ? { portalAuth: { ...(credential.includes(".") ? {idToken:credential} : {credential}), role: user.role, username: user.username, wilaya:user.wilaya, assocId:user.assocId,
            ...office } } : {})
        })
      });
      if (!response.ok) return { ok: false, error: `HTTP_${response.status}` };
      const result = await response.json();
      return { ...result, confirmed: result?.ok === true };
    } catch {
      return { ok: false, confirmed: false, error: "BRIDGE_NETWORK_ERROR" };
    }
  }

  let bridgeConnecting = null;
  let authError="", authUser=null;
  let useGoogleIdentity = false;
  function bridgeConnected() {
    return Boolean(bridgeCredential && bridgeIdentity === window.currentUser);
  }

  function renderBridgeState() {
    const label=window.document?.getElementById("bridgeLink");
    if(label)label.textContent=bridgeConnected()?"الربط نشط":"تسجيل الدخول بحساب Google";
  }

  async function authorizeBridge(user,interactive) {
    if(!user)return false;
    authUser=user;
    authError="";
    // Keep previously granted device credentials scoped to their owner. Never ask for a shared key.
    const storageKey="associatech_bridge_cred_v2:"+JSON.stringify([
      window.AT_CONFIG.staticBridgeUrl,user.role,user.username,user.wilaya,user.assocId
    ]);
    const slot=usePersonal(user)?roleKey(user):"";
    let saved="";
    if(!slot && user.role!=="DJS-BUREAU"){
      try {saved=localStorage.getItem(storageKey)||""}catch{}
    }
    let result, credential=saved;
    if(saved) {
      result=await callStaticBridge({action:"authorize"},user,saved);
      if(user!==window.currentUser)return false;
      if(result.error==="BRIDGE_CREDENTIAL_REJECTED") {
        try{localStorage.removeItem(storageKey)}catch{}
        saved="";
      }
    }
    if(!saved) {
      if(!window.getPortalBridgeToken||!window.AT_CONFIG.firebase?.apiKey)return false;
      try { credential=await window.getPortalBridgeToken(interactive,slot); }
      catch { if(interactive)window.UI.toast("تعذر تسجيل الدخول بحساب Google.","err");return false; }
      if(!credential||user!==window.currentUser)return false;
      result=await callStaticBridge({action:"authorize"},user,credential);
    }
    if(user!==window.currentUser)return false;
    if(!result?.ok) {
      authError=result?.error || "BRIDGE_SESSION_REQUIRED";
      if(interactive)window.UI.toast("تعذّر تفعيل خدمات هذا الحساب. "+(result?.error||""),"err");
      return false;
    }
    activeSlot=slot;
    useGoogleIdentity=!saved;
    bridgeCredential=credential;
    bridgeIdentity=user;
    bridgeDriveOnly=result.driveOnly===true;
    bridgeCanMail=result.canMail??null;
    if(user.role==="INSPECTION" && bridgeCanMail) window.AT_SYNC?.resumeMinutes?.();
    renderBridgeState();
    return true;
  }

  function connectBridge(interactive=true) {
    const user=window.currentUser;
    if(!user)return Promise.resolve(false);
    if(bridgeConnected())return Promise.resolve(true);
    const current=bridgeConnecting;
    if(current?.user===user) {
      if(interactive&&!current.interactive)return current.promise.then(ok=>
        ok || (user===window.currentUser && connectBridge(true)));
      return current.promise;
    }
    const req={user,interactive};
    bridgeConnecting=req;
    req.promise=authorizeBridge(user,interactive).finally(()=>{
      if(bridgeConnecting===req)bridgeConnecting=null;
      renderBridgeState();
    });
    return req.promise;
  }

  const ensureBridge=()=>connectBridge(false);

  function isDriveOnly() {
    const user = window.currentUser;
    return (user?.role === "ADMIN-ALL" && user.username === "admin") ||
      Boolean(bridgeCredential && bridgeIdentity === user && bridgeDriveOnly);
  }

  function canRetryNotices() {
    return Boolean(window.currentUser && !isDriveOnly() && !(bridgeConnected() && bridgeCanMail === false));
  }

  function usesDemoNoticeRouting() {
    return noticeMode === "demo";
  }

  function disconnectBridge() {
    bridgeCredential = "";
    bridgeDriveOnly = false;
    bridgeCanMail = null;
    activeSlot="";
    useGoogleIdentity = false;
    bridgeIdentity = null;
    renderBridgeState();
  }

  function demoRequest(payload) {
    const user = window.currentUser;
    if (!user) return Promise.resolve({ ok: false, error: "BRIDGE_SESSION_REQUIRED" });
    return callStaticBridge({ ...payload, action: "demoBridge", operation: payload.action,
      demoKey: window.AT_CONFIG.demoBridgeKey,
      demoRole: user.role, demoWilaya: user.wilaya, demoAssocId: user.assocId || "" });
  }

  async function bridgeRequest(payload) {
    const caller=window.currentUser;
    if(!bridgeConnected()&&noticeMode!=="demo")await ensureBridge();
    if(caller!==window.currentUser)return {ok:false,error:"SESSION_CHANGED"};
    if (!bridgeConnected()) {
      if (["upload", "file"].includes(payload.action) && noticeMode === "demo") return demoRequest(payload);
      return { ok: false, error: "BRIDGE_SESSION_REQUIRED" };
    }
    const identity = bridgeIdentity;
    let credential = bridgeCredential;
    if (useGoogleIdentity) {
      try { credential = await window.getPortalBridgeToken(false,activeSlot); }
      catch { credential = null; }
    }
    if(!credential&&identity===bridgeIdentity)disconnectBridge();
    if (!credential || identity !== window.currentUser) return {ok:false,error:"BRIDGE_SESSION_REQUIRED"};
    const result = await callStaticBridge(payload, identity, credential);
    if (identity === bridgeIdentity && result.error === "BRIDGE_CREDENTIAL_REJECTED") {
      disconnectBridge();
    }
    return result;
  }

  async function bridgePost(payload) {
    const test = window.AT_CONFIG?.testMailRouting || DEFAULT_TEST_ROUTING;
    const testRecipient = payload.testRouting && Object.hasOwn(test, payload.routeKind) && typeof test[payload.routeKind] === "string"
      ? test[payload.routeKind] : null;
    return bridgeRequest({ ...payload, to: testRecipient ?? payload.to, action: payload.type === "FILE" ? "upload" : "mail" });
  }

  function bridgeGet(params) {
    return bridgeRequest(params);
  }

  async function getNoticeRouting() {
    const result = await callStaticBridge({ action: "noticeRouting" });
    if (result.ok && ["demo", "registered"].includes(result.mode)) noticeMode = result.mode;
    return result;
  }

  async function noticeSettings(settings) {
    const result = await bridgeRequest({ action: "noticeSettings", settings });
    if (result.ok) noticeMode = result.routing.mode;
    return result;
  }

  const codeNotice=p=>["REP_APPROVED","REP_CODE_REGEN"].includes(p?.type);
  function discardOldCodes(rep,delivered=false) {
    for(const op of window.AT_STATE.getSyncQueue?.()||[]) {
      const p=op.payload;
      if(codeNotice(p) && p.recipient?.id===rep.id && p.recipient.wilaya===rep.wilaya &&
        (delivered || rep.status==="DELETED" || (rep.status==="APPROVED" && rep.accessCode &&
          !String(p.body).trimEnd().endsWith(": "+rep.accessCode))))window.AT_STATE.dequeueSyncOp(op.id);
    }
  }

  async function postNotice(payload, noticeId, interactive = false) {
    const record=window.AT_DELIVERY?.start(payload,noticeId,"mail");
    try {
      const result=await dispatchNotice(payload,noticeId,interactive);
      record?.(result);
      return result;
    } catch(error) {
      record?.({error:"UNCONFIRMED"});
      throw error;
    }
  }

  async function dispatchNotice(payload,noticeId,interactive){
    if(payload.meetingId){
      const d=window.state.dossiers.find(x=>x.id===payload.meetingId);
      if(!d || !window.AT_STATE.activeAppointment(d) || window.AT_STATE.fieldLock(d.assocId) ||
        payload.schedule!==d.submittedAt+" "+d.time || (payload.stage==="initial"&&d.appointmentConfirmed))
        return {ok:false,error:"MEETING_EXPIRED"};
    }
    if (!window.currentUser || isDriveOnly()) return Promise.resolve({ ok: false, error: "MAIL_DISABLED" });
    const sender=window.currentUser;
    if(bridgeConnected() && bridgeCanMail===false)return {ok:false,error:"mail: هذه الجلسة للملفات فقط"};
    if(codeNotice(payload)){
      const ref=payload.recipient;
      const r=window.state.representatives.find(x=>x.id===ref?.id && x.wilaya===ref?.wilaya);
      if(!r||(!window.AT_PERMS.hasPerm("rep.register")&&!window.AT_PERMS.hasPerm("entities.manage"))||
        (sender.wilaya!=="00"&&sender.wilaya!==r.wilaya))return {ok:false,error:"REP_NOT_AUTHORIZED"};
      discardOldCodes(r);
      if(r.status!=="APPROVED"||!r.accessCode||!String(payload.body).trimEnd().endsWith(": "+r.accessCode))
        return {ok:false,error:"CODE_SUPERSEDED"};
      try{
        const path=window.AT_CONFIG.collections.governance+"/wilaya_"+r.wilaya+"/representatives.json";
        const read=await fetch(window.AT_CONFIG.firebase.databaseURL+path,{cache:"no-store",signal:AbortSignal.timeout(12000)});
        if(!read.ok)throw Error();
        const current=Object.values(await read.json()||{}).find(x=>x?.id===r.id&&x.wilaya===r.wilaya);
        if(!current?.email||current.email!==r.email||current.status!=="APPROVED"||
          current.accessCode!==r.accessCode||current.active===false)return {ok:false,error:"REP_SYNC_REQUIRED"};
      }catch{return {ok:false,error:"REP_SYNC_REQUIRED"}}
    }
    const routeByType = { APPEAL_DECISION: "members", INVITES: "members", REP_ASSIGN: "representative", GA_REQUEST: "association", PV_ACCREDITED: "association" };
    const routeKind = payload.recipient?.kind || routeByType[payload.type] || payload.routeKind;
    if (!routeKind) return { ok: false, error: "MAIL_RECIPIENT_NOT_FOUND" };
    const routing = payload.mode ? { ok: true, mode: payload.mode } : await getNoticeRouting();
    if(sender!==window.currentUser)return {ok:false,error:"SESSION_CHANGED"};
    if (!routing.ok) return routing;
    if(codeNotice(payload)&&routing.mode!=="registered")return {ok:false,error:"REGISTERED_MAIL_REQUIRED"};
    const request = {
      mode: routing.mode, noticeId, routeKind: routeKind === "appeal" ? "members" : routeKind, subject: payload.subject, body: payload.body
    };
    if (routing.mode === "demo") {
      return demoRequest({ action: "notice", ...request, recipient: payload.recipient,
        noticeType: payload.type, reportId: payload.reportId, correctionId: payload.correctionId });
    }
    if (!await ensureBridge()) return {ok:false,error:(authUser===sender && authError) || "BRIDGE_SESSION_REQUIRED"};
    if(sender!==window.currentUser)return {ok:false,error:"SESSION_CHANGED"};
    if (isDriveOnly()) return { ok: false, error: "MAIL_DISABLED" };
    if (bridgeConnected() && bridgeCanMail === false) return {ok:false,error:"اعتماد هذا الحساب لا يتضمن صلاحية إرسال البريد (mail)"};
    // An appeal may have been removed from the active list after the decision.
    // The old queues did not store its actual address; never fall back to central mail.
    if (payload.type === "APPEAL_DECISION" && routing.mode === "registered" && !payload.recipient) {
      if (!payload.registeredEmail) return { ok: false, error: "MAIL_ADDRESS_MISSING_OR_INVALID" };
      return bridgeRequest({ action: "mail", to: payload.registeredEmail, subject: payload.subject, body: payload.body });
    }
    if (!payload.recipient) return { ok: false, error: "MAIL_RECIPIENT_NOT_FOUND" };
    const result=await bridgeRequest({ action: "registeredNotice", noticeType:payload.type, ...request, recipient: payload.recipient, reportId: payload.reportId, correctionId: payload.correctionId });
    if(payload.reportId && result.ok && result.mailSent!==true) return {ok:false,error:"MAIL_UNCONFIRMED"};
    return result;
  }

  async function clearDeliveredRecipient(payload) {
    const ref = payload?.recipient;
    if (ref?.kind !== "appeal") return;
    const club = window.state?.associations?.find(a => a.id === ref.assocId);
    if (club?.appealMailRecipients?.[ref.id]) {
      delete club.appealMailRecipients[ref.id];
      await window.AT_STATE.saveState({ clubId: club.id });
    }
  }

  function sendPush(target, title, body, data = {}) {
    const url = window.AT_CONFIG?.staticBridgeUrl;
    if (!url || !target) return Promise.resolve({ ok: false, skipped: true });
    const filter = {};
    if (target.assocId || String(target.id || "").startsWith("club-")) filter.assocId = target.assocId || target.id;
    if (target.repId || (routeKindFor(target) === "representative" && target.id)) filter.repId = target.repId || target.id;
    if (target.wilaya && target.wilaya !== "00") filter.wilaya = target.wilaya;
    if (!filter.assocId && !filter.repId && !filter.wilaya) return Promise.resolve({ ok: false, skipped: true });
    const record=window.AT_DELIVERY?.start({recipient:filter,subject:title,type:data?.noticeType},null,"push");
    return fetch(url, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "sendPush",
        demoKey: window.AT_CONFIG?.demoBridgeKey || "",
        filter,
        title: String(title || "AssociaTech-DZ").slice(0, 140),
        body: String(body || "").slice(0, 240),
        data
      })
    }).then(r => r.json()).catch(() => ({ ok: false, skipped: true })).then(result=>{record?.(result);return result;});
  }

  function sendMail(subject, body, target, type = "NOTICE", options = {}) {
    if (["REP_ASSIGN", "GA_REQUEST", "INVITES", "APPEAL_DECISION", "PV_ACCREDITED", "REP_APPROVED", "REP_REJECTED", "NOTICE"].includes(type)) {
      void sendPush(target, subject, body, { noticeType: type });
    }
    if (isDriveOnly()) return Promise.resolve({ ok: false, error: "MAIL_DISABLED" });
    const to = effectiveMail(target);
    const test = window.AT_CONFIG?.testMailRouting || DEFAULT_TEST_ROUTING;
    const payload = {
      type,
      to,
      routeKind: target?.routeKind || (target?.forceEmail ? "" : routeKindFor(target)),
      testRouting: test.enabled === true && !target?.forceEmail,
      subject: `[AssociaTech-DZ] ${subject}`,
      body,
      recipient: target?.recipient,
      registeredEmail: type === "APPEAL_DECISION" ? target?.email : undefined,
      mode: options.mode,
      reportId: options.reportId, correctionId: options.correctionId, owner: options.owner
    };
    if(options.meetingId)Object.assign(payload,{meetingId:options.meetingId,stage:options.stage,schedule:options.schedule});
    const noticeId = U.uid("MAIL-NOTICE");
    return postNotice(payload, noticeId, true).then(async res => {
      if (!res.ok && !["CODE_SUPERSEDED","SESSION_CHANGED","MEETING_EXPIRED"].includes(res.error)) {
        window.AT_STATE?.enqueueSyncOp?.({
          id: noticeId,
          kind: "EMAIL_NOTICE",
          label: subject,
          lastError: res.error || "تعذّر إرسال البريد",
          payload
        });
      } else if (res.confirmed) await clearDeliveredRecipient(payload);
      return res;
    });
  }

  /* IndexedDB للتخزين المحلي السريع للملفات الثنائية دون إثقال السحابة */
  const idb = () => new Promise((res, rej) => {
    const r = indexedDB.open("atdz_files", 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains("f")) r.result.createObjectStore("f");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });

  async function idbPut(k, v) {
    try {
      const db = await idb();
      return await new Promise((res, rej) => {
        const tx = db.transaction("f", "readwrite");
        tx.objectStore("f").put(v, k);
        tx.oncomplete = () => res(true);
        tx.onabort = tx.onerror = () => rej(tx.error);
      });
    } catch (err) { U?.recordError?.("mail.idbPut", err); }
  }

  async function idbGet(k) {
    try {
      const d = await idb();
      return await new Promise(res => {
        const q = d.transaction("f").objectStore("f").get(k);
        q.onsuccess = () => res(q.result);
        q.onerror = () => res(null);
      });
    } catch (err) { U?.recordError?.("mail.idbGet", err); return null; }
  }

  async function idbDelete(k) {
    try {
      const d = await idb();
      await new Promise((res, rej) => {
        const tx = d.transaction("f", "readwrite");
        tx.objectStore("f").delete(k);
        tx.oncomplete = () => res(true);
        tx.onabort = tx.onerror = () => rej(tx.error);
      });
    } catch (err) { U?.recordError?.("mail.idbDelete", err); }
  }

  const toB64 = blob => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1]);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });

  const b64ToBlob = (b64, mime) => {
    const bin = atob(b64);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new Blob([u], { type: mime || "application/octet-stream" });
  };

  function recipients() {
    const u = window.currentUser;
    const w = u.wilaya;
    const isNat = window.App.isNat();
    const o = [["central", "الإدارة المركزية لوزارة الرياضة"]];
    window.state.entities.filter(e => isNat || e.wilaya === w).forEach(e => {
      o.push(["ent:" + e.id, window.AT_UTILS.entityLabel(e.type, e.wilaya)]);
    });
    window.App.vis(window.state.associations).forEach(a => {
      o.push(["assoc:" + a.id, `جمعية — ${a.name}`]);
    });
    window.state.representatives.filter(r => r.status === "APPROVED" && (isNat || r.wilaya === w)).forEach(r => {
      o.push(["rep:" + r.id, `ممثل — ${r.fullName}`]);
    });
    return o;
  }

  function resolveRecipient(key) {
    const fallbackEmail = DEFAULT_CENTRAL_EMAIL;
    const [k, id] = String(key || "").split(":");
    if (k === "ent") {
      const e = window.state.entities.find(x => x.id === id);
      return e && { label: window.AT_UTILS.entityLabel(e.type, e.wilaya), email: DEFAULT_CENTRAL_EMAIL, wilaya: e.wilaya, assocId: "", routeKind: ({ INSPECTION: "inspection", DIRECTORATE: "directorate", BUREAU: "bureau" })[e.type], recipient: { kind: ({ INSPECTION: "inspection", DIRECTORATE: "directorate", BUREAU: "bureau" })[e.type], id: e.id, wilaya: e.wilaya } };
    }
    if (k === "assoc") {
      const a = window.state.associations.find(x => x.id === id);
      return a && { label: a.name, email: a.email || "", wilaya: a.wilaya, assocId: a.id, routeKind: "association", recipient: { kind: "association", id: a.id, wilaya: a.wilaya } };
    }
    if (k === "rep") {
      const r = window.state.representatives.find(x => x.id === id);
      return r && { label: r.fullName, email: r.email || "", wilaya: r.wilaya, assocId: "", routeKind: "representative", recipient: { kind: "representative", id: r.id, wilaya: r.wilaya } };
    }
    return { label: "الإدارة المركزية لوزارة الرياضة", email: fallbackEmail, wilaya: "00", assocId: "", routeKind: "central" };
  }

  function isFileSentByCurrentUser(file) {
    const user = window.currentUser;
    return Boolean(user && (
      file.fromUser === user.username ||
      (user.entityId && file.fromEntityId === user.entityId) ||
      (window.AT_CONST.NATIONAL_ROLES.includes(user.role) &&
        window.AT_CONST.NATIONAL_ROLES.includes(file.fromRole))
    ));
  }

  function fileRecipientMatchesUser(key, user = window.currentUser) {
    if (!key || !user) return false;
    if (key === "central") return window.AT_CONST.NATIONAL_ROLES.includes(user.role);
    const [kind, id] = String(key).split(":");
    if (kind === "ent" || kind === "rep") return Boolean(user.entityId && user.entityId === id);
    if (kind === "assoc") return Boolean(user.assocId && user.assocId === id);
    return false;
  }

  function isFileReceivedByCurrentUser(file) {
    return [file.toKey, ...(Array.isArray(file.sharedWith) ? file.sharedWith : [])]
      .some(key => fileRecipientMatchesUser(key));
  }

  function visibleFiles() {
    const user = window.currentUser;
    if (!user) return [];
    if (user.role === "ADMIN-ALL") return window.state.files;
    return window.state.files.filter(file =>
      isFileSentByCurrentUser(file) || isFileReceivedByCurrentUser(file)
    );
  }

  function currentInboxTarget() {
    const user = window.currentUser;
    if (user?.role === "CLUB" && user.assocId) return `assoc:${user.assocId}`;
    if (user?.role === "REP" && user.entityId) return `rep:${user.entityId}`;
    if (user?.entityId) return `ent:${user.entityId}`;
    return "central";
  }

  async function deliver(meta, blob, interactive = false) {
    const owner = window.currentUser, state = window.state;
    const rec = resolveRecipient(meta.toKey);
    const b64 = await toB64(blob);
    const routing = bridgeConnected() ? { ok: true, mode: "registered" } : await getNoticeRouting();
    const connected = bridgeConnected() || (routing.ok && routing.mode === "demo") || await ensureBridge();
    if (owner !== window.currentUser || state !== window.state) throw Error("SESSION_CHANGED");
    const mailTo = isDriveOnly() || meta.storageOnly ? "" : rec?.email || "";
    const res = connected ? await bridgePost({
      type: "FILE",
      to: mailTo,
      storageOnly: !!meta.storageOnly,
      routeKind: meta.storageOnly ? undefined : rec?.routeKind,
      recipient: meta.storageOnly ? undefined : rec?.recipient,
      subject: `[AssociaTech-DZ] ${meta.subject}`,
      body: `من: ${window.AT_UTILS.roleLabel(meta.fromRole, meta.wilaya)}\nإلى: ${meta.toLabel}\nالتصنيف: ${meta.category}\n${meta.note || ""}`,
      fileName: meta.name,
      mimeType: meta.mime,
      dataBase64: b64,
      meta: { id: meta.id, wilaya: meta.wilaya, assocId: meta.assocId, from: meta.fromUser, category: meta.category }
    }) : { ok: false, error: routing.error || "BRIDGE_SESSION_REQUIRED" };

    if (owner !== window.currentUser || state !== window.state) throw Error("SESSION_CHANGED");
    // Preserve the metadata obligation before removing the upload from the retry queue.
    if (state.files.includes(meta)) window.AT_STATE.markSessionDirty({files:true, fileIds:[meta.id]});
    meta.mailTo = res.mailSent === true ? (res.mailTo || mailTo) : "";
    meta.updatedAt = new Date().toISOString();
    if (res.ok && res.confirmed && res.id) {
      if(meta.driveId && meta.driveId!==res.id){
        U.recordError?.("mail.driveMismatch","DRIVE_ID_MISMATCH");
        meta.status="PENDING_RETRY";meta.lastError="DRIVE_ID_MISMATCH";
        window.AT_STATE?.enqueueSyncOp?.({id:"FILE:"+meta.id,kind:"FILE_MAIL",targetId:meta.id,label:meta.name,lastError:meta.lastError});
        return meta;
      }
      U.resolved?.("mail.upload");
      if(res.mailError)U.recordError?.("mail.delivery",res.mailError);
      else if(res.mailSent)U.resolved?.("mail.delivery");
      meta.driveId = res.id;
      if (res.url) meta.driveUrl = res.url;
      meta.status = res.mailError ? "PENDING_RETRY" : "STORED";
      meta.lastError = res.mailError || "";
      if (res.mailError) {
        meta.retryCount = Number(meta.retryCount || 0) + 1;
        window.AT_STATE?.enqueueSyncOp?.({ id: `FILE:${meta.id}`, kind: "FILE_MAIL", targetId: meta.id, label: meta.name, lastError: res.mailError });
      } else window.AT_STATE?.dequeueSyncOp?.(`FILE:${meta.id}`);
    } else {
      meta.status = "PENDING_RETRY";
      meta.retryCount = Number(meta.retryCount || 0) + 1;
      meta.lastError = res.error || "DRIVE_STORAGE_NOT_CONFIRMED";
      U.recordError?.(meta.driveId?"mail.delivery":"mail.upload",meta.lastError);
      window.AT_STATE?.enqueueSyncOp?.({
        id: `FILE:${meta.id}`,
        kind: meta.driveId ? "FILE_MAIL" : "FILE_UPLOAD",
        targetId: meta.id,
        label: meta.name,
        lastError: meta.lastError
      });
    }
    return meta;
  }

  async function uploadCore(file, o) {
    if (!file) return null;
    const maxKB = Number(settings().maxFileKB || 700);
    if (file.size > maxKB * 1024) {
      window.UI.toast(`الحد الأقصى للملف هو ${maxKB} كيلوبايت. حجم الملف الحالي: ${U.fmtSize(file.size)}.`, "err");
      return false;
    }

    const rec = resolveRecipient(o.toKey) || resolveRecipient("central");
    const u = window.currentUser;
    const assoc = (rec.assocId || o.assocId) ? window.state.associations.find(x => x.id === (rec.assocId || o.assocId)) : null;

    const meta = {
      id: U.uid("F"),
      name: file.name,
      mime: file.type || "application/octet-stream",
      size: file.size,
      subject: o.subject,
      category: o.category,
      storageOnly: o.storageOnly === true,
      note: o.note || "",
      fromUser: u.username,
      fromName: u.name,
      fromRole: u.role,
      fromEntityId: u.entityId || "",
      toKey: o.toKey || "central",
      toLabel: rec.label,
      assocId: o.assocId || rec.assocId || "",
      dossierId: o.dossierId || "",
      wilaya: assoc?.wilaya || (window.App.isNat() ? rec.wilaya : u.wilaya),
      createdAt: U.nowStr(),
      updatedAt: new Date().toISOString(),
      status: "SENDING",
      driveId: "",
      driveUrl: "",
      source: "PLATFORM",
      verificationStatus: "verified",
      verificationNote: "",
      retryCount: 0,
      lastError: ""
    };

    const uploadState = window.state;
    const binarySaved=await idbPut(meta.id, file);
    if (window.currentUser !== u || uploadState !== window.state) return false;
    window.UI.toast("جارٍ رفع الملف إلى Google Drive…");
    await deliver(meta, file, true);
    window.state.files.unshift(meta);
    window.AT_STATE.markSessionDirty({files:true, fileIds:[meta.id]});
    const metadataSaved=await window.AT_STATE.persistLocal();
    if (window.currentUser !== u || uploadState !== window.state) return false;
    window.AT_STATE.logAudit("رفع ملف", `${meta.name} ← ${meta.toLabel} (${meta.status})`, meta.wilaya);
    window.UI.toast(
      meta.status === "PENDING_RETRY"
        ? meta.driveId ? "حُفظ الملف في Drive؛ تعذّر إرسال البريد، وبقي للإعادة." : !binarySaved || !metadataSaved ? "لم يتأكد حفظ الملف. احتفظ بالأصل وأعد المحاولة." : `حُفظ الملف محلياً بانتظار إعادة الإرسال (${meta.lastError}).`
        : meta.mailTo ? "تم حفظ الملف في Google Drive وإرساله بنجاح." : "تم حفظ الملف في Google Drive بنجاح.",
      meta.status === "PENDING_RETRY" ? "warn" : "ok"
    );
    return meta;
  }

  async function uploadFile() {
    if (!window.AT_PERMS.hasPerm("files.upload")) {
      return window.UI.toast("لا تملك صلاحية رفع وإرسال الملفات.", "err");
    }
    const maxKB = Number(settings().maxFileKB || 700);
    const v = await window.UI.formModal({
      title: isDriveOnly() ? "رفع ملف إلى Drive" : "رفع وإرسال ملف",
      ok: isDriveOnly() ? "رفع" : "إرسال",
      desc: `يُرفع الملف إلى Google Drive مع حفظ بياناته الوصفية فقط في السحابة. الحد الأقصى: ${maxKB} كيلوبايت.`,
      fields: [
        { id: "f", label: "الملف (PDF أو صورة أو وثيقة)", type: "file", required: true },
        { id: "s", label: "الموضوع", required: true },
        { id: "c", label: "التصنيف", type: "select", options: window.AT_CONST.FILE_CATS.map(c => [c, c]) },
        { id: "to", label: "الجهة المستقبِلة", type: "select", options: recipients() },
        { id: "a", label: "الجمعية المعنية (اختياري)", type: "select", options: [["", "— غير محدد —"], ...window.App.assocOptions()] },
        { id: "n", label: "ملاحظة (اختياري)", type: "textarea" }
      ]
    });
    if (!v) return;
    const upMeta = await uploadCore(v.f, { subject: v.s, category: v.c, toKey: v.to, assocId: v.a || "", note: v.n });
    if (upMeta === false) return;
    await window.AT_STATE.saveState({ files: true, clubId: upMeta?.assocId || "", audit: true });
    window.App.render();
  }

  async function getBlob(f, interactive = false) {
    const c = await idbGet(f.id);
    if (c) return c;
    if (f.driveId) {
      try {
        if (interactive && !bridgeConnected()) {
          const routing = await getNoticeRouting();
          if (routing.ok && routing.mode !== "demo") await ensureBridge();
        }
        const j = await bridgeGet({ action: "file", id: f.driveId });
        if (j.ok && j.data) {
          const b = b64ToBlob(j.data, j.mime || f.mime);
          await idbPut(f.id, b);
          return b;
        }
      } catch {}
    }
    if (f.dataBase64) {
      const b = b64ToBlob(f.dataBase64, f.mime);
      await idbPut(f.id, b);
      return b;
    }
    return null;
  }

  let activePreviewUrl = "";
  function revokePreviewUrl() {
    if (!activePreviewUrl) return;
    try { URL.revokeObjectURL(activePreviewUrl); } catch {}
    activePreviewUrl = "";
  }

  async function openFile(id) {
    const f = window.state.files.find(x => x.id === id);
    if (!f || !visibleFiles().includes(f)) return;
    revokePreviewUrl();
    window.UI.openModal(f.name, `<div class="preview"><div class="empty">جارٍ التحميل…</div></div>`, true);
    const b = await getBlob(f, true);
    const box = document.querySelector("#modalBody .preview");
    if (!box) return;
    if (!b) {
      box.innerHTML = `<div class="empty">تعذّر جلب محتوى الملف. ${f.driveUrl ? `<a href="${U.esc(f.driveUrl)}" target="_blank" rel="noopener">فتح في Google Drive</a>` : "تحقق من الجسر أو أعد الإرسال."}</div>`;
      return;
    }
    const url = URL.createObjectURL(b);
    activePreviewUrl = url;
    const m = f.mime || b.type;
    box.innerHTML = m.startsWith("image/")
      ? `<img src="${url}" alt="${U.esc(f.name)}">`
      : m === "application/pdf"
        ? `<iframe src="${url}" title="${U.esc(f.name)}"></iframe>`
        : `<div class="empty">لا تتوفر معاينة مباشرة لهذا النوع. يمكنك تحميل الملف.</div>`;
    U.$("modalBody").insertAdjacentHTML("beforeend", `
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" onclick="AT_MAIL.downloadFile('${U.esc(f.id)}')"><i class="fas fa-download"></i> تحميل</button>
        ${f.driveUrl ? `<a class="btn btn-blue" href="${U.esc(f.driveUrl)}" target="_blank" rel="noopener"><i class="fas fa-arrow-up-right-from-square"></i> فتح في Drive</a>` : ""}
      </div>
    `);
  }

  async function downloadFile(id) {
    const f = window.state.files.find(x => x.id === id);
    if (!f || !visibleFiles().includes(f)) return;
    const b = await getBlob(f, true);
    if (!b) return window.UI.toast("تعذّر جلب الملف.", "err");
    const a = document.createElement("a");
    const objectUrl = URL.createObjectURL(b);
    a.href = objectUrl;
    a.download = f.name;
    a.click();
    setTimeout(() => { try { URL.revokeObjectURL(objectUrl); } catch {} }, 1000);
    window.AT_STATE.logAudit("تحميل ملف", f.name);
  }

  // The bridge reuses uploadId + name + scope under its lock. Join retries before reading the blob.
  const transfers=new WeakMap();
  function retryOne(f,interactive){
    if(transfers.has(f))return transfers.get(f);
    const actor=window.currentUser,state=window.state;
    const job=(async()=>{
      const b=await getBlob(f,interactive);
      if(!b || state!==window.state || actor!==window.currentUser ||
          !state.files.includes(f) || f.fromUser!==actor?.username)return false;
      await deliver(f,b,interactive);
      return true;
    })().finally(()=>transfers.delete(f));
    transfers.set(f,job);
    return job;
  }

  async function resendFile(id) {
    const f = window.state.files.find(x => x.id === id);
    if (!f || f.fromUser !== window.currentUser?.username || !visibleFiles().includes(f) || !window.AT_PERMS.hasPerm("files.upload")) return false;
    if(!await retryOne(f,true)){
      window.UI.toast("تعذّر الوصول إلى الملف في الجلسة الحالية.","err");
      return false;
    }
    await window.AT_STATE.saveState({ files: true, audit: true });
    window.App.render();
    window.UI.toast(
      f.status === "PENDING_RETRY" ? `تعذّر الإرسال (${f.lastError || "خطأ شبكة"})` : "تم إرسال الملف وحفظه بنجاح",
      f.status === "PENDING_RETRY" ? "err" : "ok"
    );
    return f.status !== "PENDING_RETRY";
  }

  let retryJob;
  function retryPendingFiles(interactive = false) {
    if (retryJob) return retryJob;
    retryJob = runPendingFiles(interactive).finally(() => { retryJob = null; });
    return retryJob;
  }

  async function runPendingFiles(interactive) {
    const state = window.state;
    const user = window.currentUser;
    const pending = visibleFiles().filter(f => f.fromUser === user?.username && (f.status === "PENDING_RETRY" || f.status === "FAILED"));
    if (!pending.length) return { total: 0, succeeded: 0 };
    let succeeded = 0;
    for (const f of pending) {
      if (user !== window.currentUser || state !== window.state) break;
      if (f.lastError==="DRIVE_ID_MISMATCH")continue;
      if (!state.files.includes(f) || !["PENDING_RETRY","FAILED"].includes(f.status)) continue;
      if(!await retryOne(f,interactive))continue;
      if (f.status !== "PENDING_RETRY") succeeded++;
    }
    if (pending.length && state === window.state && user === window.currentUser) {
      await window.AT_STATE.saveState({ files: true, audit: true });
    }
    return { total: pending.length, succeeded };
  }

  async function deleteFile(id) {
    if (!window.AT_PERMS.hasPerm("files.manage")) return window.UI.toast("غير مخوّل لحذف الملفات.", "err");
    const actor=window.currentUser,file=visibleFiles().find(x=>x.id===id);
    if(!file)return;
    const reason=await window.UI.askReason("حذف ملف","أدخل سبب حذف الملف من سجل المنصة.");
    if(!reason?.trim()||actor!==window.currentUser||!visibleFiles().includes(file)||!window.AT_PERMS.hasPerm("files.manage"))return;
    if(!window.AT_STATE.review("حذف ملف · "+file.name,"سيُحذف من سجل المنصة والتخزين المحلي دون حذف نسخة Drive."))return;
    window.state.files = window.state.files.filter(f => f.id !== id);
    await idbDelete(id);
    window.AT_STATE?.dequeueSyncOp?.(`FILE:${id}`);
    window.AT_STATE.logAudit("حذف ملف من المنصة",id,file.wilaya,reason,window.AT_STATE.diff({status:"مسجّل"},{status:"محذوف"}));
    await window.AT_STATE.saveState({ files: true, deletedFileId: id, audit: true });
    window.App.render();
  }

  async function assignFile(id) {
    if (!window.AT_PERMS.hasPerm("files.manage")) return;
    const f = window.state.files.find(x => x.id === id);
    if (!f) return;
    const v = await window.UI.formModal({
      title: "إسناد الملف إلى جهة",
      fields: [{ id: "to", label: "الجهة المستلمة", type: "select", options: recipients() }]
    });
    if (!v) return;
    const r = resolveRecipient(v.to);
    if (!r) return window.UI.toast("تعذّر تحديد الجهة المستلمة.", "err");
    const sharedWith = new Set([...(Array.isArray(f.sharedWith) ? f.sharedWith : []), f.toKey].filter(Boolean));
    Object.assign(f, { toKey: v.to, sharedWith: [...sharedWith], toLabel: r.label, wilaya: r.wilaya, assocId: r.assocId || f.assocId, updatedAt: new Date().toISOString() });
    window.AT_STATE.logAudit("إسناد ملف", `${f.name} → ${r.label}`, r.wilaya);
    await window.AT_STATE.saveState({ files: true, fileIds:[id], audit: true });
    window.App.render();
  }

  /* استخراج معزز لوسوم [CAND:رقم_الملف] / [APPEAL:رقم_الملف] و NIN وحالة التحقق */
  function parseInboundItem(item) {
    const subj = String(item.subject || "");
    const body = String(item.body || "");
    const candMatch = subj.match(/\[CAND:([^\]]+)\]/i) || body.match(/\[CAND:([^\]]+)\]/i);
    const appealMatch = subj.match(/\[APPEAL:([^\]]+)\]/i) || body.match(/\[APPEAL:([^\]]+)\]/i);
    const tagType = item.tagType || (candMatch ? "CAND" : appealMatch ? "APPEAL" : "GENERAL");
    const dossierRef = String(item.dossierRef || candMatch?.[1] || appealMatch?.[1] || "").trim();

    const ninMatch = (item.nin && String(item.nin))
      || body.match(/(?:NIN|رقم\s*التعريف(?:\s*الوطني)?)\s*[:\-]\s*(\d{8,20})/i)?.[1]
      || body.match(/\b(\d{15,18})\b/)?.[1]
      || "";
    const nin = ninMatch.trim();

    const nameMatch = (item.senderName && String(item.senderName))
      || body.match(/(?:الاسم\s*واللقب|الاسم|المترشح|الطاعن|Name)\s*[:\-]\s*([^\r\n]+)/i)?.[1]?.trim()
      || "";
    const posMatch = (item.position && String(item.position))
      || body.match(/(?:المنصب|الصفة|Position)\s*[:\-]\s*([^\r\n]+)/i)?.[1]?.trim()
      || "رئيس الجمعية";

    const reasons = Array.isArray(item.verificationReasons) ? [...item.verificationReasons] : [];
    if (tagType !== "GENERAL" && !dossierRef && !reasons.includes("مرجع الملف مفقود داخل الوسم")) {
      reasons.push("مرجع الملف مفقود داخل الوسم");
    }
    if (!nin) {
      if (!reasons.some(r => r.includes("NIN"))) reasons.push("رقم التعريف الوطني (NIN) مفقود");
    } else if (nin.length < 15 || nin.length > 18) {
      if (!reasons.some(r => r.includes("طول"))) reasons.push(`طول NIN غير قياسي (${nin.length})`);
    }
    if (tagType !== "GENERAL" && !nameMatch) {
      if (!reasons.some(r => r.includes("الاسم"))) reasons.push("الاسم غير محدد بوضوح في الرسالة");
    }

    return {
      tagType,
      dossierRef,
      nin,
      personName: nameMatch,
      position: posMatch,
      verificationStatus: reasons.length === 0 ? "verified" : "needs_review",
      verificationNote: reasons.join(" • ")
    };
  }

  async function verifyInboundEntry(kind, id) {
    const list = kind === "CAND" ? window.state.candidates : window.state.appeals;
    const item = list.find(x => x.id === id);
    if (!item) return;
    const nameKey = kind === "CAND" ? "name" : "appellant";
    const v = await window.UI.formModal({
      title: `مراجعة وتأكيد بيانات واردة (${kind === "CAND" ? "ترشح" : "طعن"})`,
      desc: item.verificationNote ? `ملاحظات الرصد الآلي: ${window.AT_UTILS.maskSensitiveText(item.verificationNote)}` : "تأكد من مطابقة الاسم ورقم التعريف الوطني (NIN).",
      ok: "تأكيد واعتماد البيانات",
      fields: [
        { id: "name", label: "الاسم الكامل", value: item[nameKey] || "", required: true },
        { id: "nin", label: "رقم التعريف الوطني (NIN)", value: item.nin === "غير مرفق" ? "" : (item.nin || ""), required: true },
        { id: "pos", label: "المنصب / الصفة", value: item.position || "رئيس الجمعية", required: true }
      ]
    });
    if (!v) return;
    item[nameKey] = v.name;
    item.nin = v.nin;
    item.position = v.pos;
    item.verificationStatus = "verified";
    item.verificationNote = `تمت المراجعة والتأكيد بواسطة ${window.currentUser?.name || "المستخدم"}`;
    window.AT_STATE.logAudit("تأكيد بيانات واردة بالبريد", `${v.name} (NIN: ${window.AT_UTILS.maskNin(v.nin)})`, item.wilaya);
    await window.AT_STATE.saveState({ clubId: item.assocId, audit: true });
    window.App.render();
    window.UI.toast("تم تأكيد البيانات وتحديث حالة التحقق.", "ok");
  }

  async function syncInbox() {
    if (!window.AT_PERMS.hasPerm("files.sync_inbox")) {
      return window.UI.toast("لا تملك صلاحية مزامنة البريد الوارد.", "err");
    }
    window.UI.toast("جارٍ قراءة البريد الوارد غير المعالج ومعالجة الوسوم ([CAND] / [APPEAL])…");
    try {
      const j = await bridgeGet({ action: "inbox" });
      if (!j.ok) {
        return window.UI.toast(`رفض الجسر الطلب: ${j.error || "خطأ غير معروف"}`, "err");
      }
      let addedFiles = 0;
      let addedCands = 0;
      let addedAppeals = 0;
      let needsReviewCount = 0;
      const dirtyClubs = new Set(), importedIds = [];

      (j.items || []).forEach(it => {
        const email = (String(it.from || "").match(/[\w.+-]+@[\w.-]+/) || [""])[0].toLowerCase();
        const parsed = parseInboundItem(it);
        const targetDossier = parsed.dossierRef
          ? window.state.dossiers.find(d => d.id.toUpperCase() === parsed.dossierRef.toUpperCase() || d.assocId.toUpperCase() === parsed.dossierRef.toUpperCase())
          : null;
        const ent = window.state.entities.find(e => (e.email || "").toLowerCase() === email);
        const as = (targetDossier && window.state.associations.find(a => a.id === targetDossier.assocId))
          || window.state.associations.find(a => (a.email || "").toLowerCase() === email);
        const rep = window.state.representatives.find(r => (r.email || "").toLowerCase() === email);
        const w = targetDossier?.wilaya || as?.wilaya || ent?.wilaya || rep?.wilaya || window.currentUser?.wilaya || "00";
        const senderDisplay = parsed.personName || ent?.name || as?.name || rep?.fullName || email || "مرسل خارجي";

        const reviewReasons = parsed.verificationNote ? [parsed.verificationNote] : [];
        if (parsed.tagType !== "GENERAL" && !as) {
          reviewReasons.push("تعذّر ربط الرسالة بجمعية محددة");
        }
        const vStatus = reviewReasons.length === 0 ? "verified" : "needs_review";
        const vNote = reviewReasons.join(" • ");
        if (vStatus === "needs_review") needsReviewCount++;

        let firstFileId = "";
        (it.attachments || []).forEach(att => {
          const aid = att.id || att.url || `${it.messageId || it.subject}-${att.name}`;
          if (!aid || window.state.files.some(f => f.driveId === aid)) return;
          const fId = U.uid("F");
          if (!firstFileId) firstFileId = fId;
          window.state.files.unshift({
            id: fId,
            name: att.name,
            mime: att.mime || "application/octet-stream",
            size: att.size || 0,
            subject: it.subject || "(بدون موضوع)",
            category: parsed.tagType === "CAND" ? "ملف ترشح" : parsed.tagType === "APPEAL" ? "طعن" : "أخرى",
            note: parsed.nin ? `NIN: ${window.AT_UTILS.maskNin(parsed.nin)}` : "",
            fromUser: "",
            fromName: senderDisplay,
            fromRole: ent ? window.AT_CONST.ENTITY_TYPES[ent.type].role : as ? "CLUB" : rep ? "REP" : "",
            fromEntityId: ent?.id || "",
            toKey: currentInboxTarget(),
            toLabel: window.currentUser?.name || "البريد الوارد",
            assocId: as?.id || "",
            dossierId: targetDossier?.id || "",
            wilaya: w,
            createdAt: it.receivedAt || U.nowStr(),
            updatedAt: new Date().toISOString(),
            status: "STORED",
            driveId: att.id || aid,
            driveUrl: att.url || "",
            source: "EMAIL",
            verificationStatus: vStatus,
            verificationNote: vNote
          });
          importedIds.push(fId);
          addedFiles++;
        });

        const msgKey = it.messageId || `${it.subject}-${email}-${it.receivedAt || ""}`;
        if (parsed.tagType === "CAND" && as && !window.state.candidates.some(c => c.emailMsgKey === msgKey)) {
          window.state.candidates.push({
            id: U.uid("CND"),
            wilaya: w,
            dossierId: targetDossier?.id || "",
            assocId: as.id,
            assocName: as.name,
            name: senderDisplay,
            nin: parsed.nin || "غير مرفق",
            position: parsed.position,
            status: "PENDING",
            decisionNote: "",
            fileId: firstFileId,
            source: "EMAIL",
            emailMsgKey: msgKey,
            verificationStatus: vStatus,
            verificationNote: vNote
          });
          dirtyClubs.add(as.id);
          addedCands++;
        } else if (parsed.tagType === "APPEAL" && as && !window.state.appeals.some(ap => ap.emailMsgKey === msgKey)) {
          const matched=window.state.candidates.filter(x=>x.assocId===as.id && x.dossierId===targetDossier?.id &&
            x.status==="REJECTED" && parsed.nin && x.nin===parsed.nin);
          if(targetDossier?.type!=="AGE" || matched.length!==1 || window.state.appeals.some(x=>x.candidateId===matched[0].id))return;
          window.state.appeals.push({
            candidateId:matched[0].id,
            id: U.uid("APP"),
            wilaya: w,
            dossierId: targetDossier?.id || "",
            assocId: as.id,
            assocName: as.name,
            appellant: senderDisplay,
            nin: parsed.nin || "غير مرفق",
            email,
            appealType: "CANDIDACY",
            position: parsed.position,
            subject: `${it.subject} — ${String(it.body || "").slice(0, 180)}`,
            status: "PENDING",
            decisionNote: "",
            fileId: firstFileId,
            source: "EMAIL",
            emailMsgKey: msgKey,
            verificationStatus: vStatus,
            verificationNote: vNote,
            createdAt: U.today()
          });
          dirtyClubs.add(as.id);
          addedAppeals++;
        }
      });

      if (addedFiles || addedCands || addedAppeals) {
        window.AT_STATE.logAudit(
          "مزامنة البريد",
          `ملفات: ${addedFiles} | ترشحات: ${addedCands} | طعون: ${addedAppeals} | بحاجة لمراجعة: ${needsReviewCount}`
        );
        await window.AT_STATE.saveState({
          files: true, fileIds: importedIds,
          clubs: Array.from(dirtyClubs),
          clubId: Array.from(dirtyClubs)[0] || "",
          audit: true
        });
      }
      window.App.render();
      const total = addedFiles + addedCands + addedAppeals;
      window.UI.toast(
        total
          ? `تمت المزامنة: ${addedFiles} ملف، ${addedCands} ترشح، ${addedAppeals} طعن.${needsReviewCount ? ` (${needsReviewCount} بحاجة لمراجعة)` : ""}`
          : "لا توجد رسائل جديدة غير موسومة بـ ATDZ_PROCESSED.",
        total ? (needsReviewCount ? "warn" : "ok") : "info"
      );
    } catch {
      window.UI.toast("تعذّر الاتصال بجسر البريد. تحقق من رابط Apps Script.", "err");
    }
  }

  return {
    cleanupDemo:async scope=>{
      const actor=window.currentUser;
      if(actor?.role!=="ADMIN-ALL"||!await ensureBridge()||actor!==window.currentUser)return {ok:false};
      return bridgeRequest({...scope,action:"cleanupDemo",code:actor.code});
    },
    effectiveMail,
    chooseBridge, connectBridge,
    async officeSignal(signal){
      const actor=window.currentUser;
      if(!["DJS-DIRECTOR","DJS-BUREAU","INSPECTION"].includes(actor?.role))return {ok:false};
      const token=await window.getPortalBridgeToken(false);
      if(!token||actor!==window.currentUser)return {ok:false};
      return callStaticBridge({action:"officeSignal",signal:JSON.stringify(signal)},actor,token);
    },
    async checkHealth(action){
      const user=window.currentUser;
      if(user?.role!=="ADMIN-ALL" || !window.AT_PERMS.hasPerm("settings.manage") ||
        !["healthRead","healthDrive","healthData","healthPush"].includes(action))return {ok:false,error:"FORBIDDEN"};
      const token=await window.getPortalBridgeToken(false);
      if(!token || user!==window.currentUser)return {ok:false,error:"BRIDGE_SESSION_REQUIRED"};
      return callStaticBridge({action},user,token);
    },
    async backupOffice(snapshot){
      const u=window.currentUser;
      if(u?.role!=="ADMIN-ALL")return {ok:false};
      const token=await window.getPortalBridgeToken(false);
      if(!token || u!==window.currentUser)return {ok:false};
      return callStaticBridge({action:"officeBackup",snapshot},u,token);
    },
    restoreBridge: ensureBridge, discardOldCodes,
    ensureBridge,
    bridgeConnected,
    isDriveOnly,
    canRetryNotices,
    usesDemoNoticeRouting,
    getNoticeRouting,
    overviewTotals: () => callStaticBridge({ action: "overviewTotals" }),
    noticeSettings,
    disconnectBridge,
    bridgePost,
    previewMinutes: (reportId,recipient)=>bridgeRequest({action:"previewMinutes",mode:"registered",previewOnly:true,reportId,recipient}),
    postNotice,
    clearDeliveredRecipient,
    bridgeGet,
    sendMail,
    sendPush,
    recipients,
    resolveRecipient,
    visibleFiles,
    isFileSentByCurrentUser,
    isFileReceivedByCurrentUser,
    uploadCore,
    uploadFile,
    openFile,
    revokePreviewUrl,
    downloadFile,
    resendFile,
    retryPendingFiles,
    deleteFile,
    assignFile,
    parseInboundItem,
    verifyInboundEntry,
    syncInbox
  };
})();
