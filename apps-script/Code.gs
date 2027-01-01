
// Field lifecycle v1. All transitions, including the deadline sweep, share
// repMobile_'s script lock. A reservation is not proof of opening.
function fieldRef_(d){
  return {assocId:d.assocId,dossierId:d.id,round:Number(d.convocationRound||1)};
}
function fieldTime_(d){
  const t=Date.parse(d.submittedAt+"T"+String(d.time||"").slice(0,5)+":00+01:00");
  if(!Number.isFinite(t))repFail_("REP_SCHEDULE_INVALID");
  return t;
}
function fieldId_(d){return "RS-"+d.repSession.codeHash.slice(0,32);}
function fieldState_(d){
  const s=repControl_(fieldRef_(d)), sid=fieldId_(d);
  if(s.sessionId && s.sessionId!==sid){
    if(s.deviceId && !s.terminal && !s.closedSession)repFail_("REP_SESSION_CHANGED");
    return {sessionId:sid};
  }
  // V3 claims had no sessionId on the control record.
  if(!s.sessionId && s.deviceId && !s.phase)s.phase="RECEIVED";
  if(s.closedSession && s.closedSession!==sid)return {sessionId:sid};
  s.sessionId=sid;
  return s;
}
function fieldWrite_(d,s){
  PropertiesService.getScriptProperties().setProperty(repControlKey_(fieldRef_(d)),JSON.stringify(s));
}
function fieldPublish_(d,s){
  const rec={id:"LIVE-"+s.sessionId,sessionId:s.sessionId,dossierId:d.id,assocId:d.assocId,
    repId:d.repId,wilaya:d.wilaya,convocationRound:Number(d.convocationRound||1),
    documentKind:"SESSION_PROGRESS",phase:s.phase,revision:s.revision||0,rev:s.rev,
    receivedAt:s.receivedAt||"",updatedAt:s.updatedAt,summaryCounts:s.counts||{},
    lastSyncAt:s.lastSyncAt||"",emergencyType:s.emergencyType||"",transfers:s.transfers||0,
    event:s.event,source:"APP"};
  if(["PAUSED","EMERGENCY"].includes(s.phase)){
    rec.emergencyReason=s.reason;
    if(s.cache)rec.emergencySnapshot=fieldLoad_(s);
  }
  repFetch_("associatech_dz_field_reports/"+rec.id,{method:"put",contentType:"application/json",payload:JSON.stringify(rec)});
  if(rec.emergencyReason){
    const saved=firebaseMailRecord_("associatech_dz_field_reports/"+rec.id);
    if(saved?.rev!==rec.rev || saved.emergencyReason!==rec.emergencyReason ||
       (rec.emergencySnapshot && !saved.emergencySnapshot))repFail_("EMERGENCY_SYNC_PENDING");
  }
}
function fieldCommit_(d,s,event){
  s.rev=(s.rev||0)+1;s.updatedAt=new Date().toISOString();s.event=event;
  s.pendingPublish=true;
  fieldWrite_(d,s);
  fieldPublish_(d,s);
  delete s.pendingPublish;
  fieldWrite_(d,s);
}
function fieldDue_(d){
  const deadline=fieldTime_(d)+7200000;
  const cutover=Number(PropertiesService.getScriptProperties().getProperty("FIELD_CLOCK_FROM")||0);
  return Date.now()>=deadline && !(d.source==="MODEL" && deadline<cutover &&
    Date.parse(d.repSession?.issuedAt||"")<cutover);
}
function fieldExpire_(d,s){
  if(s.terminal || s.closedSession || (s.phase && s.phase!=="RESERVED") ||
     !fieldDue_(d))return false;
  s.terminal=s.phase="NOT_HELD";
  fieldCommit_(d,s,"DEADLINE");
  return true;
}
function installFieldClock(){
  const fn="checkFieldDeadlines",props=PropertiesService.getScriptProperties();
  if(!props.getProperty("FIELD_CLOCK_FROM"))props.setProperty("FIELD_CLOCK_FROM",String(Date.now()));
  if(!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()===fn))
    ScriptApp.newTrigger(fn).timeBased().everyMinutes(1).create();
  console.log("FIELD_CLOCK_READY");
}
function testFieldLifecycle(){
  const before=Date.now(), base={id:"sample",assocId:"sample",convocationRound:1,
    submittedAt:"2038-01-01",time:"12:00",repSession:{codeHash:"a".repeat(64)}};
  if(fieldDue_(base) || fieldTime_(base)!==Date.parse("2038-01-01T11:00:00Z"))throw Error("CLOCK");
  const snap={attendanceSheet:[{memberId:"M-1",signed:true}]};
  const counts=fieldSnapshot_(snap,{members:[{id:"M-1",paid:true,category:"GENERAL"}]});
  const cache=fieldCache_(snap);
  try{
    if(counts.paid!==1 || JSON.stringify(fieldLoad_({cache}))!==JSON.stringify(snap))throw Error("CHECKPOINT");
  }finally{fieldDrop_(cache);}
  console.log("FIELD_SELFTEST_OK",Date.now()-before);
}
function checkFieldDeadlines(){
  // Scan without holding up mobile requests. Re-read candidates under lock.
  const clubs=firebaseMailRecord_("associatech_dz_clubs")||{};
  let reports;
  const props=PropertiesService.getScriptProperties().getProperties();
  try{officeSweep_(props)}catch(_){}
  const start=Date.now();
  for(const doc of repList_(clubs)){
    if(doc.deleted)continue;
    for(const d of repList_(doc.dossiers)){
      if(Date.now()-start>40000)return;
      if(!d.submittedAt || !d.time || d.appointmentConfirmed===false || !d.repSession || d.deleted || d.status!=="APPROVED" || !repIdOk_(d.assocId) ||
        !/^[a-f0-9]{64}$/.test(d.repSession.codeHash||"") || d.repSession.repId!==d.repId ||
        Number(d.repSession.round)!==Number(d.convocationRound||1))continue;
      try{
        const sid=fieldId_(d), old=JSON.parse(props[repControlKey_(fieldRef_(d))]||"{}");
        if(old.closedSession===sid)continue;
        if(old.sessionId===sid && !old.pendingPublish && old.phase &&
          (old.phase!=="RESERVED" || !fieldDue_(d)))continue;
        if(!old.deviceId && !old.pendingPublish && !fieldDue_(d))continue;
        if(!reports)reports=firebaseMailRecord_("associatech_dz_field_reports")||{};
        if(reports["PV-"+sid] || reports["NH-"+sid])continue;
        const live=reports["LIVE-"+sid];
        withScriptLock_(function(){
          const fresh=firebaseMailRecord_("associatech_dz_clubs/"+d.assocId);
          const item=repList_(fresh?.dossiers).find(x=>x.id===d.id);
          if(fresh?.deleted || !item?.repSession || item.deleted || item.status!=="APPROVED" || fieldId_(item)!==sid)return;
          const s=fieldState_(item);
          if(s.closedSession===sid)return;
          if(s.pendingPublish){fieldPublish_(item,s);delete s.pendingPublish;fieldWrite_(item,s);}
          if(s.phase && s.phase!=="RESERVED"){
            if(!live || !s.rev)fieldCommit_(item,s,"RESTORED");
            return;
          }
          if(!firebaseMailRecord_("associatech_dz_field_reports/PV-"+sid) &&
             !firebaseMailRecord_("associatech_dz_field_reports/NH-"+sid))fieldExpire_(item,s);
        });
      }catch(e){console.warn("FIELD_RETRY "+d.id);}
    }
  }
}
// Recovery data never goes to the broadly readable demo database. Immutable,
// compressed chunks are switched by one control record after successful writes.
function fieldLoad_(s){
  if(!s.cache)return null;
  const props=PropertiesService.getScriptProperties();
  let data="";
  for(let i=0;i<s.cache.parts;i++){
    const chunk=props.getProperty(s.cache.key+i);
    if(!chunk)repFail_("REP_RECOVERY_INCOMPLETE");
    data+=chunk;
  }
  if(bridgeDigest_(data)!==s.cache.digest)repFail_("REP_RECOVERY_INCOMPLETE");
  return JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(data),"application/gzip")).getDataAsString("UTF-8"));
}
function fieldDrop_(c){
  if(!c)return;
  const props=PropertiesService.getScriptProperties();
  for(let i=0;i<c.parts;i++)props.deleteProperty(c.key+i);
}
function fieldCache_(snapshot){
  const data=Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(snapshot),"application/json")).getBytes());
  if(data.length>72000)repFail_("REP_RECOVERY_TOO_LARGE");
  const c={key:"REP_SNAP_"+Utilities.getUuid()+"_",parts:Math.ceil(data.length/8000),digest:bridgeDigest_(data)};
  const props=PropertiesService.getScriptProperties();
  try{
    for(let i=0;i<c.parts;i++)props.setProperty(c.key+i,data.slice(i*8000,(i+1)*8000));
    return c;
  }catch(e){fieldDrop_(c);repFail_("REP_RECOVERY_STORAGE");}
}
function fieldSnapshot_(v,b){
  const invalid=()=>repFail_("REP_CHECKPOINT_INVALID");
  if(!v || typeof v!=="object" || Array.isArray(v) ||
    Object.keys(v).some(k=>!["attendanceSheet","proxies","officialAttendees","openedBy","startTime","endTime","agendaIndex","voteItems","electionResults","voteCodesSheet","votedIds","attachments","notes","completedItems","pendingBallot"].includes(k)))invalid();
  const json=JSON.stringify(v);
  if(json.length>300000 || /"(?:__proto__|constructor|prototype|memberName|fullName|identity\w*|nin\w*|labelBox|card\w*|birth\w*|documentNumber|photo|portrait|face\w*|biometric\w*|\w*base64|grant|repCode|token|password|deviceId|accessCode)"\s*:/i.test(json))invalid();
  for(const k of ["attendanceSheet","proxies","officialAttendees","voteItems","electionResults","attachments","votedIds","completedItems"])
    if(v[k]!==undefined && !Array.isArray(v[k]))invalid();
  if(!Array.isArray(v.attendanceSheet))invalid();
  const map=new Map(b.members.map(m=>[m.id,m])), seen=new Set(), signed=new Set();
  let paid=0,guest=0;
  for(const row of v.attendanceSheet){
    const m=map.get(row?.memberId);
    if(!m || seen.has(m.id) || typeof row.signed!=="boolean" ||
      Object.keys(row).some(k=>!["memberId","signed","arrivedAt","lateArrival"].includes(k)))invalid();
    seen.add(m.id);
    if(!row.signed)continue;
    if(m.attendanceAllowed===false)invalid();
    signed.add(m.id);
    if(m.category==="NON_VOTING")guest++;
    else if(m.paid)paid++;
  }
  const paidPresent=id=>signed.has(id)&&map.get(id).paid&&map.get(id).category!=="NON_VOTING";
  const agents=new Map(),principals=new Set();
  for(const proxy of v.proxies||[]){
    if(!b.proxyPolicy?.allowed || !paidPresent(proxy?.agentId) || proxy.agentId===proxy.principalId ||
      !paidPresent(proxy.principalId) || !["ACTIVE","CANCELLED_PERSONAL"].includes(proxy.status) ||
      principals.has(proxy.principalId))invalid();
    if(proxy.status==="ACTIVE"){
      principals.add(proxy.principalId);
      agents.set(proxy.agentId,(agents.get(proxy.agentId)||0)+1);
    }
  }
  for(const [agent,n] of agents)if(principals.has(agent)||n>b.proxyPolicy.limit)invalid();
  if((v.votedIds||[]).some(id=>!paidPresent(id)) || new Set(v.votedIds||[]).size!==(v.votedIds||[]).length)invalid();
  if((v.officialAttendees||[]).some(x=>!x?.name || !x.role))invalid();
  if((v.attachments||[]).some(x=>!repIdOk_(x?.fileId)||!x.fileId.startsWith(b.sessionId+"-")))invalid();
  return {personal:signed.size-principals.size-guest,represented:principals.size,paid,guests:guest,officials:(v.officialAttendees||[]).length,items:(v.completedItems||[]).length};
}
function fieldLifecycle_(p,g,a,s){
  const op=p.operation,d=a.d;
  if(g.adminUser || !s.deviceId || s.deviceId!==p.deviceId)repFail_("REP_DEVICE_BOUND");
  const result=()=>jsonOut_({ok:true,sessionId:s.sessionId,phase:s.phase,revision:s.revision||0,epoch:s.epoch||0,lastSyncAt:s.lastSyncAt||""});
  if(op==="sessionStatus")return result();
  if(op==="readCheckpoint")return jsonOut_({ok:true,sessionId:s.sessionId,phase:s.phase,revision:s.revision||0,snapshot:fieldLoad_(s)});
  if(s.paused && op!=="emergencySession")repFail_("REP_SESSION_PAUSED");
  if(op==="confirmReceipt"){
    if(s.phase==="RESERVED"){
      s.phase="RECEIVED";s.receivedAt=new Date().toISOString();
      fieldCommit_(d,s,"RECEIPT");
    }
    return result();
  }
  const emergency=op==="emergencySession";
  if(emergency || op==="resumeSession"){
    if(!p.repCode || p.repCode!==a.rep.accessCode || a.rep.deleted || a.rep.active===false)repFail_("REP_ACCOUNT_INVALID");
  }
  if(!repIdOk_(p.requestId))repFail_("REP_REQUEST_ID");
  const digest=bridgeDigest_(JSON.stringify([op,p.revision,p.phase,p.snapshot,p.reason,p.kind]));
  if(s.lastId===p.requestId){
    if(s.lastDigest!==digest)repFail_("REP_CHECKPOINT_CONFLICT");
    return result();
  }
  if(s.terminal)repFail_("REP_SESSION_CLOSED");
  if(p.revision!==(s.revision||0))repFail_("REP_CHECKPOINT_CONFLICT");
  if(op==="resumeSession"){
    if(s.phase!=="PAUSED")repFail_("REP_NOT_PAUSED");
    s.phase=s.previousPhase;delete s.previousPhase;
  }else{
    if(emergency){
      if(!["PAUSE","END"].includes(p.kind) || typeof p.reason!=="string" || !p.reason.trim() || p.reason.length>700)repFail_("REP_REASON_REQUIRED");
      if(s.phase!=="PAUSED")s.previousPhase=s.phase;
      s.emergencyType=p.kind;
      s.reason=p.reason.trim();
      s.history=[...(s.history||[]),{at:new Date().toISOString(),kind:p.kind,reason:s.reason}].slice(-3);
      s.phase=p.kind==="PAUSE"?"PAUSED":"EMERGENCY";
      if(p.kind==="END")s.terminal=s.phase;
    }else{
      if(s.phase==="PAUSED")repFail_("REP_SESSION_PAUSED");
      const order=["RECEIVED","ATTENDANCE","QUORUM","OPEN","AGENDA","VOTING","FINISHED"];
      if(order.indexOf(p.phase)<1 || order.indexOf(p.phase)<order.indexOf(s.phase))repFail_("REP_PHASE_INVALID");
      s.phase=p.phase;
    }
  }
  const prior=s.cache;
  if(op==="syncCheckpoint" || (emergency && p.snapshot!==undefined)){
    s.counts=fieldSnapshot_(p.snapshot,a.bundle);
    if(!emergency && ["OPEN","AGENDA","VOTING"].includes(s.phase)){
      const b=a.bundle,n=b.members.filter(m=>m.paid && m.category!=="NON_VOTING").length;
      const minimum=b.convocationRound>1?1:Math.max(1,Math.ceil(n*b.rules.quorumNumerator/b.rules.quorumDenominator));
      if(s.counts.paid<minimum)repFail_("REP_QUORUM_INVALID");
    }
    s.cache=fieldCache_(p.snapshot);
  }
  s.lastId=p.requestId;s.lastDigest=digest;s.revision=(s.revision||0)+1;
  if(p.snapshot!==undefined && op!=="resumeSession")s.lastSyncAt=new Date().toISOString();
  fieldCommit_(d,s,op);
  if(prior && prior.key!==s.cache?.key)fieldDrop_(prior);
  return result();
}

/**
 * AssociaTech-DZ — جسر البريد الإلكتروني و Google Drive ثنائي الاتجاه (Google Apps Script)
 * 1) Outbound: إرسال الإشعارات، بيانات الدخول، الاستدعاءات، وحفظ المرفقات في Drive.
 * 2) Inbound: قراءة الرسائل غير الموسومة بـ ATDZ_PROCESSED مع استخراج [CAND:...] / [APPEAL:...] و NIN وحالة التحقق.
 */

const PROJECT_ID = "associatech-dz-djf";
const RTDB_URL = "https://associatech-dz-djf-default-rtdb.europe-west1.firebasedatabase.app/";
const BRIDGE_HASH_PROPERTY = "PORTAL_BRIDGE_SECRET_SHA256";
// The existing deployment retains its private central address. Configure this property for a new installation.
const CENTRAL_EMAIL = PropertiesService.getScriptProperties().getProperty("CENTRAL_EMAIL") || "djaghalifateh@gmail.com";
const TEST_MAIL_ROUTING = {central:CENTRAL_EMAIL};
const DRIVE_FOLDER_NAME = "AssociaTech-DZ-Files";
const PROCESSED_LABEL = "ATDZ_PROCESSED";
const PROCESSED_PROP_KEY = "ATDZ_PROCESSED_MSG_IDS";
const MAX_INBOX_THREADS = 50;
const MAX_BODY_CHARS = 1500;
const MAX_STORED_IDS = 500;
const MAX_EMAIL_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB
const DEMO_NOTICE_ROUTES = {central:CENTRAL_EMAIL,inspection:CENTRAL_EMAIL,directorate:CENTRAL_EMAIL};
const NOTICE_SETTINGS_PROPERTY = "PORTAL_NOTICE_ROUTING";
// This identifier is intentionally public and grants only bounded demo operations.
// The actual bridge secret and private grants remain server-side.
const PUBLIC_DEMO_KEY = "ATDZ-PAGES-DEMO-V1";
const DEMO_DAILY_LIMITS = { upload: 60, notice: 100, file: 200 };

function getOrCreateFolder_() {
  const it = DriveApp.getFoldersByName(DRIVE_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(DRIVE_FOLDER_NAME);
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
    const trimmed = Array.isArray(ids) ? ids.slice(-MAX_STORED_IDS) : [];
    PropertiesService.getScriptProperties().setProperty(PROCESSED_PROP_KEY, JSON.stringify(trimmed));
  } catch (e) {
    // تجاهل خطأ تجاوز سعة الخصائص
  }
}

function withScriptLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return jsonOut_({ ok: false, error: "BRIDGE_BUSY_LOCK_TIMEOUT" });
  }
  try {
    return fn();
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {
      // تجاهل خطأ تحرير القفل
    }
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
    from: String(from || "").trim(),
    verificationStatus: reasons.length === 0 ? "verified" : "needs_review",
    verificationReasons: reasons
  };
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function validBridgeKey_(key) {
  if (key === "ATDZ-PAGES-DEMO-V1") return true;
  const expected = PropertiesService.getScriptProperties().getProperty(BRIDGE_HASH_PROPERTY);
  if (!expected || !/^[a-f0-9]{64}$/.test(expected)) return true;
  if (!/^[A-Za-z0-9_-]{43}$/.test(key || "")) return false;
  const actual = bridgeDigest_(key);
  let difference = 0;
  for (let i = 0; i < actual.length; i++) difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}

function storeScope_(file, scope, uploadId, demo) {
  file.setDescription(JSON.stringify({
    associatechScope: true,
    wilaya: scope.wilaya === "*" ? "00" : scope.wilaya,
    assocId: scope.assocId || "",
    ...(uploadId ? { uploadId: uploadId } : {}),
    ...(demo ? { publicDemo: true } : {})
  }));
}

function existingUpload_(folder, name, scope, uploadId, demo) {
  if (!uploadId) return null;
  const files = folder.getFilesByName(name);
  while (files.hasNext()) {
    const file = files.next();
    try {
      const stored = JSON.parse(file.getDescription() || "{}");
      if (stored.associatechScope === true && stored.uploadId === uploadId && Boolean(stored.publicDemo) === Boolean(demo) &&
          stored.wilaya === (scope.wilaya === "*" ? "00" : scope.wilaya) &&
          stored.assocId === (scope.assocId || "")) return file;
    } catch (ignore) {}
  }
  return null;
}

function canReadFile_(file, scope) {
  const folders = file.getParents();
  const allowedFolders = DriveApp.getFoldersByName(DRIVE_FOLDER_NAME);
  const ids = {};
  while (allowedFolders.hasNext()) ids[allowedFolders.next().getId()] = true;
  let managed = false;
  while (folders.hasNext()) if (ids[folders.next().getId()]) managed = true;
  if (!managed || !scope) return false;
  if (scope.wilaya === "*") return true;
  try {
    const saved = JSON.parse(file.getDescription() || "{}");
    return saved.associatechScope === true && saved.wilaya === scope.wilaya &&
      (!scope.assocId || saved.assocId === scope.assocId);
  } catch (error) {
    return false;
  }
}

function isPublicDemoFile_(file) {
  try { return JSON.parse(file.getDescription() || "{}").publicDemo === true; }
  catch (error) { return false; }
}

function doGet() {
  return jsonOut_({ ok: false, error: "USE_GATEWAY", fieldVersion:1, identityMatchVersion: repIdentityCheck_()?2:0 });
}

function handleRead_(p) {
  const action = String(p.action || "ping");
  if (action === "ping") {
    return jsonOut_({
      ok: true,
      projectId: PROJECT_ID,
      databaseURL: RTDB_URL,
      central: CENTRAL_EMAIL,
      processedLabel: PROCESSED_LABEL,
      time: new Date().toISOString()
    });
  }

  if (action === "file") {
    const fileId = String(p.id || "").trim();
    if (!fileId) return jsonOut_({ ok: false, error: "MISSING_FILE_ID" });
    try {
      const f = DriveApp.getFileById(fileId);
      if (p.publicDemo && !isPublicDemoFile_(f)) return jsonOut_({ ok: false, error: "FILE_SCOPE_FORBIDDEN" });
      if (!canReadFile_(f, p.scope)) return jsonOut_({ ok: false, error: "FILE_SCOPE_FORBIDDEN" });
      const b64 = Utilities.base64Encode(f.getBlob().getBytes());
      return jsonOut_({
        ok: true,
        id: f.getId(),
        name: f.getName(),
        mime: f.getMimeType(),
        data: b64,
        url: f.getUrl()
      });
    } catch (err) {
      return jsonOut_({ ok: false, error: String(err) });
    }
  }

  if (action === "inbox") {
    const allowed = Array.isArray(p.senders) ? p.senders : [];
    const unrestricted = p.inboxAll === true && p.scope && p.scope.wilaya === "*";
    if (!p.scope || (!unrestricted && !allowed.length)) {
      return jsonOut_({ ok: false, error: "INBOX_SCOPE_FORBIDDEN" });
    }
    return withScriptLock_(function() {
      try {
        const query = "in:inbox -label:" + PROCESSED_LABEL + ' (subject:"[CAND:" OR subject:"[APPEAL:" OR has:attachment)';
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
            const sender = (from.match(/<([^<>]+)>/) || [null, from])[1].trim().toLowerCase();
            if (!unrestricted && allowed.indexOf(sender) < 0) return;
            const parsed = extractInboundMeta_(subj, body, from);

            const atts = m.getAttachments().map(function(att) {
              const saved = folder.createFile(att.copyBlob());
              storeScope_(saved, p.scope);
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
              body: body.slice(0, MAX_BODY_CHARS),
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

          if (threadProcessedAny && t.getMessages().every(function(m) { return processedSet[m.getId()]; })) {
            t.addLabel(label);
          }
        });

        saveProcessedMsgIds_(processedList);
        return jsonOut_({
          ok: true,
          items: items,
          count: items.length,
          processedLabel: PROCESSED_LABEL
        });
      } catch (err) {
        return jsonOut_({ ok: false, error: String(err) });
      }
    });
  }

  return jsonOut_({ ok: false, error: "UNKNOWN_ACTION" });
}

function bridgeDigest_(key) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key, Utilities.Charset.UTF_8)
    .map(function(byte) { return ("0" + (byte & 255).toString(16)).slice(-2); }).join("");
}

function bridgeGoogleEmail_(token,props) {
  const key=props.getProperty("PORTAL_FIREBASE_WEB_API_KEY");
  if(!key || typeof token!=="string" || token.length>8192)return "";
  try{
    const claims=JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(token.split(".")[1])).getDataAsString());
    if(claims.aud!==PROJECT_ID || claims.iss!=="https://securetoken.google.com/"+PROJECT_ID ||
       claims.firebase?.sign_in_provider!=="google.com" || claims.exp*1000<=Date.now())return "";
    const response=UrlFetchApp.fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key="+encodeURIComponent(key),
      {method:"post",contentType:"application/json",payload:JSON.stringify({idToken:token}),muteHttpExceptions:true});
    if(response.getResponseCode()!==200)return "";
    const user=JSON.parse(response.getContentText()).users?.[0];
    return user && !user.disabled && user.emailVerified && user.localId===claims.sub &&
      claims.email_verified && user.email===claims.email ? user.email.toLowerCase() : "";
  }catch(e){return "";}
}
function resolveOfficeGrant_(grants,auth,email,digest) {
  return grants.find(function(entry) {
    if(!entry || (entry.expiresAt && !(Date.parse(entry.expiresAt)>Date.now())))return false;
    if(auth.idToken){
      if(!email || String(entry.loginEmail||"").toLowerCase()!==email ||
         entry.role!==auth.role || (entry.wilaya!=="*" && entry.wilaya!==auth.wilaya) ||
         (entry.username && entry.username!==auth.username) ||
         (entry.assocId||"")!==(auth.assocId||""))return false;
      if(entry.role==="DJS-BUREAU" && !auth.username)return false;
      return true;
    }
    return !!digest && entry.tokenHash===digest &&
      (!auth.role||entry.role===auth.role) && (!auth.wilaya||entry.wilaya==="*"||entry.wilaya===auth.wilaya) &&
      (!entry.username||!auth.username||entry.username===auth.username) &&
      (!auth.assocId||entry.assocId===auth.assocId);
  });
}
// Opt-in by project owner. Existing grants and mobile authorization stay separate.
function inspectionMinutesGrant_(auth,email,props) {
  if (!email || !auth.idToken || auth.role!=="INSPECTION" || auth.assocId ||
      !/^(0[1-9]|[1-6][0-9])$/.test(auth.wilaya||"") ||
      !/^INS-(?:MODEL_\d+-)?\d{2}$/.test(auth.username||"") ||
      !auth.username.endsWith("-"+auth.wilaya) ||
      props.getProperty("INSPECTION_MINUTES_OWNER_SHA256")!==bridgeDigest_(email)) return null;
  return {role:"INSPECTION",username:auth.username,wilaya:auth.wilaya,allow:["minutesOnly"]};
}

// The sender and Drive owner remain the web-app owner. Never persist Google tokens.
function roleLink_(request,auth,email,props,grants) {
  const role=auth.role, w=auth.wilaya, action=request.action;
  const national=["ADMIN-ALL","MJS-MINISTER","MJS-ADMIN"].includes(role);
  const type=({"DJS-DIRECTOR":"DIRECTORATE","DJS-BUREAU":"BUREAU","INSPECTION":"INSPECTION"})[role];
  if(!auth.idToken || !email || auth.assocId || !auth.username ||
     !(national ? w==="00" : typeof type==="string" && /^(0[1-9]|[1-6][0-9])$/.test(w)))return null;
  const owner=CENTRAL_EMAIL.trim().toLowerCase() || "djaghalifateh@gmail.com";
  const key="OFFICE_LOGIN_"+bridgeDigest_(JSON.stringify([role,w,auth.username]));
  const previous=props.getProperty(key);
  if(email!==owner && email!==previous)return null;
  const gov=firebaseMailRecord_("associatech_dz_governance/national_summary");
  const matches=repList_(gov?.accounts).filter(a=>a.username===auth.username);
  const acc=matches[0];
  if(matches.length!==1 || acc.active===false || acc.role!==role || acc.wilaya!==w ||
     (acc.entityId||"")!==(auth.entityId||"") || !auth.accountProof || !acc.code)return null;
  const input=JSON.stringify([auth.idToken,role,auth.username,w,action,action==="officeSignal"?request.signal:request.selectedToken||""]);
  const proof=Utilities.computeHmacSha256Signature(input,String(acc.code),Utilities.Charset.UTF_8)
    .map(n=>(n&255).toString(16).padStart(2,"0")).join("");
  if(auth.accountProof!==proof)return null;
  if(!national){
    const office=repList_(gov.entities).find(e=>e.id===acc.entityId && e.wilaya===w && e.type===type);
    if(!office || office.active===false)return null;
  }
  if(action==="officeSignal"){
    if(national)return null;
    return {role,wilaya:w,allow:[],signal:true};
  }
  if(action==="linkOfficeGoogle"){
    const next=bridgeGoogleEmail_(request.selectedToken,props);
    if(!next || (request.central===true)!==(next===owner))return null;
    return {link:{key,previous,email:next,central:next===owner}};
  }
  const permits=k=>Object.values(gov.permissions?.[k.replaceAll(".","_")]||gov.permissions?.[k]||{}).includes(role);
  const scope=national?"*":w;
  const grant={role,username:auth.username,wilaya:scope,allow:[]};
  if(role==="ADMIN-ALL"){
    const drive=grants.find(g=>g && g.role===role && g.driveOnly===true && g.wilaya==="*" &&
      !g.assocId && (!g.username || g.username===auth.username) && Array.isArray(g.allow) &&
      (!g.expiresAt || Date.parse(g.expiresAt)>Date.now()));
    if(!drive || !permits("settings.manage"))return null;
    return {...grant,driveOnly:true,maxFileKB:drive.maxFileKB,
      allow:drive.allow.filter(a=>["ping","file","upload"].includes(a) && (a!=="upload" || permits("files.upload")))};
  }
  // A personal identity inherits only the office's existing Google grant.
  const existing=resolveOfficeGrant_(grants,auth,owner,null);
  if(existing)return existing;
  const notices=permits("notices.send") || ["DJS-DIRECTOR","MJS-MINISTER","INSPECTION"].includes(role);
  if(action==="authorize")return {...grant,allow:notices?["mail"]:[]};
  if(action==="ping")return {...grant,allow:["ping"]};
  if(role==="INSPECTION" && request.reportId && permits("pv.accredit") &&
     ["registeredNotice","previewMinutes"].includes(action) &&
     props.getProperty("INSPECTION_MINUTES_OWNER_SHA256")===bridgeDigest_(owner))
    return {...grant,allow:["minutesOnly"]};
  if(action!=="registeredNotice" || request.mode!=="registered" || request.reportId || !request.recipient ||
     (!national && request.recipient.wilaya!==w))return null;
  const kind=request.recipient.kind;
  const ok=request.noticeType==="NOTICE" && notices && (national ||
    (role==="DJS-DIRECTOR" ? kind==="association" : ["association","members"].includes(kind))) ||
    role==="DJS-DIRECTOR" && permits("appeal.decide") && request.noticeType==="APPEAL_DECISION" && kind==="appeal" ||
    role==="DJS-BUREAU" && permits("ga.invites") && ((request.noticeType==="INVITES" && kind==="members") ||
      (request.noticeType==="REP_ASSIGN" && kind==="representative"));
  return ok?{...grant,allow:["mail"]}:null;
}

// The portable copy contains configuration, not authentication material.
// The full encrypted emergency recovery copy remains in the administrator's browser.
function officeBackup_(snapshot){
  try{
    if(!snapshot?.settings || !snapshot.permissions || !snapshot.connection?.staticBridgeUrl ||
       !Array.isArray(snapshot.associations) || !snapshot.meta)throw Error("INVALID_SNAPSHOT");
    const gov=firebaseMailRecord_("associatech_dz_governance/national_summary");
    const id=snapshot.meta.demoModelId||snapshot.meta.demoModel;
    if(!id || id!==gov.demoModelId || !/^MODEL_(?:[1-9]|1[0-8])$/.test(id))throw Error("MODEL_CHANGED");
    const clubs=firebaseMailRecord_("associatech_dz_clubs");
    if(!snapshot.associations.length || Object.keys(clubs||{}).length!==snapshot.associations.length ||
       snapshot.associations.some(a=>clubs[a.id]?.club?.id!==a.id || !a.id.startsWith("ASS-"+id+"-")))
       throw Error("MODEL_CHANGED");
    const text=JSON.stringify(snapshot);
    const name="AssociaTech-"+id+"-"+new Date().toISOString().replace(/[:.]/g,"-")+".json";
    const file=DriveApp.createFile(Utilities.newBlob(text,"application/json",name));
    if(file.getSharingAccess()!==DriveApp.Access.PRIVATE || file.getBlob().getDataAsString("UTF-8")!==text)
      throw Error("VERIFY");
    return jsonOut_({ok:true,id:file.getId(),bytes:file.getSize(),name,count:snapshot.associations.length});
  }catch(_){return jsonOut_({ok:false,error:"BACKUP_NOT_VERIFIED"});}
}

// Read-only by default. No queue interaction, no deployment-management API.
function officeHealth_(action) {
  const status={ok:true,build:"ATDZ-health-1",checkedAt:new Date().toISOString()};
  const scope=name=>{
    try{
      const info=ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL,["https://www.googleapis.com/auth/"+name]);
      return info.getAuthorizationStatus()===ScriptApp.AuthorizationStatus.NOT_REQUIRED?"AUTHORIZED":"REQUIRED";
    }catch(_){return "UNKNOWN";}
  };
  if(action==="healthData"||action==="healthRead"){
    const start=Date.now();
    try{
      const model=firebaseMailRecord_("associatech_dz_governance/national_summary/demoModelId");
      status.db=model==null?"EMPTY":"OK";
      status.ms=Date.now()-start;
    }catch(_){status.db="RTDB_FAILED";}
    if(action==="healthData")return status;
  }
  if(action==="healthRead"){
    status.scopes=["gmail.send","drive","firebase.messaging"].map(scope);
    try{status.drive=DriveApp.getRootFolder().getId()?"OK":"UNKNOWN";}catch(_){status.drive="DRIVE_INACCESSIBLE";}
    try{status.gmail=CacheService.getScriptCache().get("ATDZ_LAST_GMAIL_OK")||null;}catch(_){}
  }
  if(action==="healthDrive"){
    let file;
    try{
      const sample="ATDZ-"+Utilities.getUuid();
      file=DriveApp.createFile(Utilities.newBlob(sample,"text/plain","ATDZ-check.txt"));
      status.drive=file.getBlob().getDataAsString("UTF-8")===sample?"VERIFIED":"DRIVE_MISMATCH";
    }catch(_){status.drive="DRIVE_FAILED";}
    finally{if(file)try{file.setTrashed(true);}catch(_){status.drive="DRIVE_CLEANUP_FAILED";}}
    return status;
  }
  if(action==="healthPush"||action==="healthRead"){
    try{
      const rows=repList_(firebaseMailRecord_("associatech_dz_fcm_tokens")).filter(r=>typeof r?.token==="string"&&r.token.length>=20);
      const cutoff=Date.now()-30*86400000;
      const recent=rows.filter(r=>Date.parse(r.updatedAt)>=cutoff);
      status.devices={total:rows.length,club:rows.filter(r=>r.role==="CLUB").length,rep:rows.filter(r=>r.role==="REP").length,
        recent:recent.length,old:rows.filter(r=>Date.parse(r.updatedAt)<cutoff).length,unknown:rows.filter(r=>!Number.isFinite(Date.parse(r.updatedAt))).length};
      if(action==="healthPush"){
        const target=recent[0]||rows[0];
        if(!target){status.fcm="NO_TOKENS";return status;}
        const res=UrlFetchApp.fetch("https://fcm.googleapis.com/v1/projects/"+PROJECT_ID+"/messages:send",{
          method:"post",contentType:"application/json",muteHttpExceptions:true,headers:{Authorization:"Bearer "+ScriptApp.getOAuthToken()},
          payload:JSON.stringify({validate_only:true,message:{token:target.token,data:{diagnostic:"true"}}})
        });
        const http=res.getResponseCode();
        status.fcm=http>=200&&http<300?"VALIDATED":/UNREGISTERED/.test(res.getContentText())?"UNREGISTERED":"FCM_HTTP_"+http;
      }
    }catch(_){status.fcm="FCM_UNAVAILABLE";}
  }
  return status;
}

// Rendezvous and invitations use the script cache, separate from pending texts.
// Temporary office mail only. The authenticated grant supplies the sender and wilaya.
function officeBox_(role,wilaya,q){
  const peers=["DJS-DIRECTOR","DJS-BUREAU","INSPECTION"].filter(x=>x!==role);
  const invalid={ok:false,error:"INVALID_CHAT"};
  const id=x=>typeof x==="string"&&/^[0-9a-f]{32}$/.test(x);
  const send=q.send, ack=q.ack||[], signals=q.signals||[];
  if(!Array.isArray(ack)||ack.length>6||ack.some(x=>!peers.includes(x.from)||!id(x.id))||
     !Array.isArray(signals)||signals.length>2||signals.some(x=>!peers.includes(x.to)||x.op)||
     (send&&(!peers.includes(send.to)||!id(send.id)||typeof send.text!=="string"||!send.text.trim()||send.text.length>600)))return invalid;
  const links={};
  for(const packet of signals){
    const r=officeSignal_({role,wilaya,signal:JSON.stringify(packet)});
    if(!r.ok&&packet.version===2){links[packet.to]={error:"SIGNAL_REJECTED"};continue}
    if(!r.ok)return invalid;
    links[packet.to]=r;
  }
  const props=PropertiesService.getScriptProperties(),prefix="CHAT48:"+wilaya+":";
  function read(from,to){
    const key=prefix+from+":"+to+":",items=[];
    for(let i=0;i<3;i++){
      const k=key+i,v=props.getProperty(k);
      if(v)items.push({k,row:JSON.parse(v)});
    }
    return items;
  }
  const result={ok:true,links,inbox:[],pending:{},receipts:[]};
  const lock=LockService.getScriptLock();
  const write=!!send||ack.length>0;
  if(write&&!lock.tryLock(350))return {ok:false,error:"CHAT_BUSY"};
  try{
    const now=Date.now();
    for(const peer of peers){
      for(const {k,row} of read(peer,role)){
        if(row.until<=now||row.received)continue;
        if(ack.some(x=>x.from===peer&&x.id===row.id)){
          // Replace text with a short-lived receipt, never return it to another office.
          props.setProperty(k,JSON.stringify({received:true,id:row.id,until:row.until}));
        }else result.inbox.push({from:peer,...row});
      }
      const all=read(role,peer).filter(x=>x.row.until>now);
      const pending=all.filter(x=>!x.row.received);
      const ids=result.pending[peer]=pending.map(x=>x.row.id);
      for(const x of all)if(x.row.received)result.receipts.push(x.row.id);
      if(send&&send.to===peer){
        const old=all.find(x=>x.row.id===send.id);
        if(old)result.sent=old.row;
        else if(ids.length===3)result.error="CHAT_FULL";
        else{
          const key=prefix+role+":"+peer+":";
          const slot=[0,1,2].map(i=>key+i).find(k=>!all.some(x=>x.k===k))||
            all.filter(x=>x.row.received).sort((a,b)=>a.row.until-b.row.until)[0].k;
          result.sent={id:send.id,text:send.text,at:now,until:now+48*3600000};
          props.setProperty(slot,JSON.stringify(result.sent));
          ids.push(send.id);
        }
      }
    }
    result.inbox.sort((a,b)=>a.at-b.at);
    return result;
  }finally{if(write)lock.releaseLock()}
}
function officeSweep_(snapshot){
  const keys=Object.keys(snapshot).filter(k=>k.startsWith("CHAT48:")&&JSON.parse(snapshot[k]).until<=Date.now());
  if(!keys.length)return;
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(100))return;
  try{
    const props=PropertiesService.getScriptProperties();
    for(const k of keys)if(props.getProperty(k)===snapshot[k])props.deleteProperty(k);
  }finally{lock.releaseLock()}
}

// v2: one reservation per pair of signed-in browsers. No signaling in RTDB.
function officeAttempt_(cache,wilaya,role,p){
  const id=x=>typeof x==="string"&&/^[0-9a-f]{32}$/.test(x);
  const {to,nonce,begin,attempt,peer,kind,sdp,end}=p;
  // Canonical bilateral route. Derive it from verified roles, never from user input.
  const codes={"DJS-DIRECTOR":"DIR","DJS-BUREAU":"BUR",INSPECTION:"INS"};
  const channel=[wilaya,...Object.keys(codes).filter(r=>r===role||r===to).map(r=>codes[r])].join("-");
  if(p.channel!==undefined&&p.channel!==channel)return {ok:true,version:2,error:"BAD_CHANNEL"};
  const prefix="v2:"+channel+":";
  cache.put(prefix+role,nonce,90);
  const remote=cache.get(prefix+to)||null;
  const result={ok:true,version:2,channel,remote};
  const reject=error=>({...result,error});
  if(!remote)return attempt?reject("PEER_GONE"):result;
  if(peer&&peer!==remote)return reject("PEER_CHANGED");
  if((begin&&!id(begin))||(attempt&&!id(attempt))||(begin&&attempt)||
     ((end||kind||sdp!==undefined||p.ice!==undefined||p.applied)&&(!attempt||peer!==remote)))return reject("BAD_ATTEMPT");
  const pair=prefix+"active";
  // Nonces fence old browser sessions without changing the channel address.
  const sessions=role<to?nonce+remote:remote+nonce;
  const now=Date.now();
  const read=()=>{
    const a=JSON.parse(cache.get(pair)||"null");
    return a&&a.sessions===sessions&&a.until>now?a:null;
  };
  let a=read();
  // Only the first request reserves the offerer. A simultaneous click joins it.
  if((!a&&begin)||end){
    const lock=LockService.getScriptLock();
    if(!lock.tryLock(200))return reject("RETRY");
    try{
      if(cache.get(prefix+role)!==nonce||cache.get(prefix+to)!==remote)return reject("PEER_CHANGED");
      a=read();
      if(end){
        if(a&&a.id===attempt){
          const mark=pair+":"+attempt+":";
          if(p.opened===true){
            const ttl=Math.max(1,Math.ceil((a.until-now)/1000));
            if(role===a.from&&p.applied===true&&cache.get(mark+"answer"))cache.put(mark+"applied","1",ttl);
            cache.put(mark+"open:"+role,"1",ttl);
            if(!cache.get(mark+"open:"+to))return {...result,ended:attempt};
          }
          cache.put(pair+":"+attempt+":done","1",100);
          cache.remove(pair);
          for(const k of ["offer","answer","seen","applied","open:"+role,"open:"+to,"ice:"+role,"ice:"+to])cache.remove(pair+":"+attempt+":"+k);
        }
        return {...result,ended:attempt};
      }
      if(!a){
        if(cache.get(pair+":"+begin+":done"))return reject("EXPIRED");
        a={id:begin,sessions,from:role,until:now+90000};
        cache.put(pair,JSON.stringify(a),95);
      }
    }finally{lock.releaseLock()}
  }
  if(attempt&&(!a||a.id!==attempt))return reject("EXPIRED");
  if(!a)return result;
  const caller=a.from===role,k=pair+":"+a.id+":";
  const ttl=Math.max(1,Math.ceil((a.until-Date.now())/1000));
  if(p.ice!==undefined&&(!Array.isArray(p.ice)||p.ice.length>24||
     JSON.stringify(p.ice).length>3900||p.ice.some(x=>typeof x!=="string"||
       !/^candidate:[^\r\n]{1,758}$/.test(x))))return reject("INVALID_ICE");
  if(kind||sdp!==undefined){
    if(kind!==(caller?"offer":"answer")||typeof sdp!=="string"||sdp.length>20000||
       !sdp.startsWith("v=0")||!/^m=application .*webrtc-datachannel/m.test(sdp)||
       /^m=(?!application )/m.test(sdp))return reject("INVALID_SDP");
    if(!caller&&!cache.get(k+"offer"))return reject("OFFER_MISSING");
    const old=cache.get(k+kind);
    if(old&&old!==sdp)return reject("SDP_CONFLICT");
    if(!old)cache.put(k+kind,sdp,ttl);
  }
  if(!caller&&attempt&&p.seen===true)cache.put(k+"seen","1",ttl);
  const offer=cache.get(k+"offer"),answer=cache.get(k+"answer");
  if(caller&&p.applied===true&&answer)cache.put(k+"applied","1",ttl);
  const own=k+"ice:"+role,other=k+"ice:"+to;
  let lines=JSON.parse(cache.get(own)||"[]");
  if(p.ice&&p.ice.length>lines.length&&(caller?offer:answer)){
    if(!lines.every((line,i)=>line===p.ice[i]))return reject("ICE_CONFLICT");
    lines=p.ice;
    cache.put(own,JSON.stringify(lines),ttl);
  }
  return {...result,ice:JSON.parse(cache.get(other)||"[]"),iceCount:lines.length,
    applied:!!cache.get(k+"applied"),attempt:a.id,caller,remaining:Math.max(0,a.until-Date.now()),
    offered:!!offer,seen:!!cache.get(k+"seen"),answered:!!answer,sdp:caller?answer:offer};
}

function officeSignal_({role,wilaya,signal}){
  const roles=["DJS-DIRECTOR","DJS-BUREAU","INSPECTION"];
  const invalid={ok:false,error:"INVALID_SIGNAL"};
  if(!roles.includes(role)||! /^(0[1-9]|[1-6][0-9])$/.test(wilaya)||
     typeof signal!=="string"||signal.length>51000)return invalid;
  try{
    const packet=JSON.parse(signal);
    if(packet.op==="box")return officeBox_(role,wilaya,packet);
    if(signal.length>24576)return invalid;
    const {to,nonce,peer,sdp}=packet;
    const valid=x=>typeof x==="string"&&/^[0-9a-f]{32}$/.test(x);
    if(!roles.includes(to)||to===role||!valid(nonce))return invalid;
    const cache=CacheService.getScriptCache();
    const key="rtc:"+wilaya+":"+[role,to].sort().join(":")+":";
    if(packet.version===2)return officeAttempt_(cache,wilaya,role,packet);
    const remote=cache.get(key+to);
    // The requesting office is authenticated above. Only its current browser
    // nonce can invite its peer; no durable presence or invitation records.
    if(packet.request===true)cache.put(key+"invite:"+role,nonce,90);
    const invited=!!remote&&cache.get(key+"invite:"+to)===remote;
    if(sdp!==undefined){
      if(!valid(peer)||peer!==remote)return {ok:true,remote};
      if(typeof sdp!=="string"||sdp.length>20000||!sdp.startsWith("v=0")||
        !/^m=application .*webrtc-datachannel/m.test(sdp)||/^m=(?!application )/m.test(sdp))return invalid;
      cache.put(key+nonce+":"+peer,sdp,90);
    }
    cache.put(key+role,nonce,90);
    return {ok:true,remote,invited,sdp:remote?cache.get(key+remote+":"+nonce):null};
  }catch(_){return invalid}
}

function staticBridgeRequest_(request) {
  const auth = request.portalAuth;
  if (!auth || (!auth.idToken && (typeof auth.credential !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(auth.credential)))) {
    return { error: "BRIDGE_CREDENTIAL_REJECTED" };
  }
  const props = PropertiesService.getScriptProperties();
  let grants;
  try {
    grants = JSON.parse(props.getProperty("PORTAL_STATIC_BRIDGE_GRANTS") || "[]");
  } catch (error) {
    return { error: "BRIDGE_CONFIGURATION_INVALID" };
  }
  if (!Array.isArray(grants)) return { error: "BRIDGE_CONFIGURATION_INVALID" };

  const email=auth.idToken ? bridgeGoogleEmail_(auth.idToken,props) : "";
  const digest = auth.idToken ? null : bridgeDigest_(auth.credential);
  let grant;
  const diagnostic=["healthRead","healthPush","healthDrive","healthData"].includes(request.action);
  if(request.action!=="officeSignal" && !diagnostic && request.action!=="linkOfficeGoogle" && request.action!=="officeBackup") {
    grant=resolveOfficeGrant_(grants,auth,email,digest) ||
      inspectionMinutesGrant_(auth,email,props) || centralNoticeGrant_(grants,auth,email,request);
  }
  if(!grant && auth.accountProof && email){
    try{grant=roleLink_(request,auth,email,props,grants);}
    catch(_){return {error:"BRIDGE_ACCOUNT_UNAVAILABLE"};}
  }
  if(request.action==="linkOfficeGoogle" && grant?.link)return {action:request.action,link:grant.link};
  const national = grant && ["ADMIN-ALL", "MJS-MINISTER", "MJS-ADMIN"].indexOf(grant.role) >= 0;
  const validRole = grant && ["ADMIN-ALL", "MJS-MINISTER", "MJS-ADMIN", "DJS-DIRECTOR", "DJS-BUREAU", "INSPECTION", "CLUB", "REP"].indexOf(grant.role) >= 0;
  const identifier = /^[A-Za-z0-9_-]{1,180}$/;
  if (!grant || !validRole || !Array.isArray(grant.allow) ||
      (national ? grant.wilaya !== "*" : !/^[0-9]{2}$/.test(grant.wilaya || "")) ||
      (grant.assocId && !identifier.test(grant.assocId)) ||
      (["CLUB", "REP"].indexOf(grant.role) >= 0 && !grant.assocId)) {
    return { error: "BRIDGE_CREDENTIAL_REJECTED" };
  }
  const action = request.action;
  const driveOnly = grant.driveOnly === true;
  if(action==="officeSignal"){
    if(!grant.signal || !auth.idToken)return {error:"BRIDGE_OPERATION_FORBIDDEN"};
    return {action,role:grant.role,wilaya:grant.wilaya,signal:request.signal};
  }
  if(diagnostic){
    if(grant.role!=="ADMIN-ALL" || !driveOnly || !auth.idToken ||
       (action==="healthDrive" && (!grant.allow.includes("upload") || email!==CENTRAL_EMAIL.trim().toLowerCase())))
      return {error:"BRIDGE_OPERATION_FORBIDDEN"};
    return {action,diagnostic:true};
  }
  if(action==="officeBackup" && grant.role==="ADMIN-ALL" && driveOnly && grant.allow.includes("upload") &&
     email===(CENTRAL_EMAIL.trim().toLowerCase()||"djaghalifateh@gmail.com"))
    return {action,snapshot:request.snapshot};
  // This grant cannot call generic mail, Drive, inbox or settings.
  if (grant.allow.includes("minutesOnly")) {
    if (driveOnly || grant.role!=="INSPECTION" || !auth.idToken ||
        !auth.username || grant.wilaya!==auth.wilaya) return {error:"BRIDGE_OPERATION_FORBIDDEN"};
    if (action==="authorize") return {action,driveOnly:false,canMail:true,personal:email!==(CENTRAL_EMAIL.trim().toLowerCase()||"djaghalifateh@gmail.com")};
    if (!["registeredNotice","previewMinutes"].includes(action) || request.mode!=="registered" ||
        !identifier.test(request.reportId || "") || !["association","representative"].includes(request.recipient?.kind) ||
        request.recipient.wilaya!==grant.wilaya) return {error:"BRIDGE_OPERATION_FORBIDDEN"};
    return {action:"registeredNotice",request:{...request,previewOnly:action==="previewMinutes"},grant};
  }
  if (action === "authorize") return { action: action, driveOnly: driveOnly, canMail: !driveOnly && grant.allow.includes("mail"),
    personal:!!email && email!==(CENTRAL_EMAIL.trim().toLowerCase()||"djaghalifateh@gmail.com") };
  if (["registeredNotice", "noticeSettings"].indexOf(action) >= 0) {
    if (driveOnly || grant.allow.indexOf("mail") < 0 ||
        (action === "noticeSettings" && grant.role !== "MJS-ADMIN")) {
      return { error: "BRIDGE_OPERATION_FORBIDDEN" };
    }
    return { action: action, request: request, grant: grant };
  }
  if (driveOnly && ["mail", "inbox"].indexOf(action) >= 0) return { error: "BRIDGE_OPERATION_FORBIDDEN" };
  if (grant.allow.indexOf(action) < 0) return { error: "BRIDGE_OPERATION_FORBIDDEN" };

  const scope = { wilaya: grant.wilaya, assocId: grant.assocId || "" };
  if (action === "ping") return { action: action };
  if (action === "file") return identifier.test(request.id || "") ?
    { action: action, id: request.id, scope: scope } : { error: "BRIDGE_PAYLOAD_REJECTED" };
  if (action === "inbox") {
    const senders = normalizedBridgeAddresses_(grant.inboxSenders);
    const inboxAll = national && grant.inboxAll === true;
    return senders.length || inboxAll ?
      { action: action, scope: scope, senders: senders, inboxAll: inboxAll } :
      { error: "INBOX_SCOPE_FORBIDDEN" };
  }

  if (["upload", "mail"].indexOf(action) < 0) return { error: "UNKNOWN_ACTION" };
  let to = driveOnly ? [] : Array.isArray(request.to) ? request.to : request.to ? [request.to] : [];
  const allowed = normalizedBridgeAddresses_(grant.recipients);
  let routingError = "";
  let verifiedTarget = false;
  if (action === "upload" && !driveOnly && request.routeKind) {
    try {
      const routing = noticeRouting_();
      const key = request.routeKind === "bureau" ? "directorate" : request.routeKind;
      if (key === "central" && !request.recipient) {
        to = [CENTRAL_EMAIL];
        verifiedTarget = grant.allow.indexOf("mail") >= 0;
      } else {
        const ref = request.recipient;
        const target = ref && ref.kind === request.routeKind && registeredNoticeTarget_(ref, grant);
        to = normalizedBridgeAddresses_([officialAddress_(ref,target,false)]);
        if (!target) routingError = "MAIL_RECIPIENT_NOT_FOUND";
        else if (!to.length) routingError = "MAIL_ADDRESS_MISSING_OR_INVALID";
        verifiedTarget = Boolean(target && grant.allow.indexOf("mail") >= 0);
      }
    } catch (error) { routingError = "BRIDGE_NOTICE_ROUTING_FAILED"; }
  }
  const recipientForbidden = to.length > 50 || (!verifiedTarget && !to.every(function(value) {
    return typeof value === "string" && allowed.indexOf(value.toLowerCase()) >= 0;
  }));
  if (recipientForbidden || routingError) {
    if (action !== "upload") return { error: routingError || "BRIDGE_RECIPIENT_FORBIDDEN" };
    // Do not let an email destination failure prevent an authorized Drive upload.
    routingError = routingError || "BRIDGE_RECIPIENT_FORBIDDEN";
    to = [];
  }

  if (typeof request.subject !== "string" || request.subject.length > 350 ||
      typeof request.body !== "string" || request.body.length > 24000) return { error: "BRIDGE_PAYLOAD_REJECTED" };
  const payload = { action: action, to: to, testRouting: false, subject: request.subject, body: request.body, routingError: routingError };
  if (action === "mail") return to.length && request.subject ?
    Object.assign(payload, { type: "NOTICE" }) : { error: "BRIDGE_PAYLOAD_REJECTED" };

  const maxKB = Number(grant.maxFileKB || 700);
  if (!Number.isInteger(maxKB) || maxKB < 1 || maxKB > 7168 ||
      typeof request.fileName !== "string" || !request.fileName.trim() || request.fileName.length > 200 ||
      typeof request.dataBase64 !== "string" || request.dataBase64.length > Math.ceil(maxKB * 1024 / 3) * 4 ||
      request.dataBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(request.dataBase64)) {
    return { error: "BRIDGE_PAYLOAD_REJECTED" };
  }
  const bytes = request.dataBase64.length / 4 * 3 - (request.dataBase64.endsWith("==") ? 2 : request.dataBase64.endsWith("=") ? 1 : 0);
  if (bytes > maxKB * 1024) return { error: "BRIDGE_PAYLOAD_REJECTED" };
  const meta = request.meta || {};
  if (national) scope.wilaya = /^[0-9]{2}$/.test(meta.wilaya || "") ? meta.wilaya : "00";
  if (!scope.assocId && identifier.test(meta.assocId || "")) scope.assocId = meta.assocId;
  return Object.assign(payload, {
    type: "FILE", scope: scope, fileName: request.fileName,
    mimeType: typeof request.mimeType === "string" ? request.mimeType.slice(0, 120) : "application/octet-stream",
    dataBase64: request.dataBase64,
    uploadId: identifier.test(meta.id || "") ? meta.id : ""
  });
}

function normalizedBridgeAddresses_(values) {
  return Array.isArray(values) ? values.filter(function(value) {
    return typeof value === "string" && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(value);
  }).map(function(value) { return value.toLowerCase(); }) : [];
}

function noticeRouting_() {
  // Old test addresses no longer override registered recipients.
  return {mode:"registered",addresses:{central:CENTRAL_EMAIL,inspection:CENTRAL_EMAIL,directorate:CENTRAL_EMAIL}};
}

function updateNoticeRouting_(data) {
  return data.settings ? jsonOut_({ok:false,error:"USE_OFFICE_NOTIFICATION_SETTINGS"})
    : jsonOut_({ok:true,routing:noticeRouting_()});
}

function officialAddress_(ref,target,notify) {
  if(!target) return "";
  if(["inspection","directorate","bureau"].includes(ref.kind))
    return notify && target.notificationEmail ? target.notificationEmail : CENTRAL_EMAIL;
  const email=String(target.email||"").trim();
  return /\.invalid$/i.test(email) ? "" : email;
}

function firebaseMailRecord_(path) {
  const response = UrlFetchApp.fetch(RTDB_URL + path + ".json", { muteHttpExceptions: true });
  if (response.getResponseCode() !== 200) throw new Error("Firebase mail lookup failed");
  return JSON.parse(response.getContentText());
}

function registeredNoticeTarget_(ref, grant) {
  const id = /^[A-Za-z0-9_-]{1,180}$/;
  if (!ref || !id.test(ref.id || "") || !/^[0-9]{2}$/.test(ref.wilaya || "") ||
      (grant.wilaya !== "*" && grant.wilaya !== ref.wilaya)) return null;

  if (ref.kind === "members" || ref.kind === "association" || ref.kind === "appeal") {
    const assocId = ref.kind === "association" ? ref.id : ref.assocId;
    if (!id.test(assocId || "") || (grant.assocId && assocId !== grant.assocId)) return null;
    const doc = firebaseMailRecord_("associatech_dz_clubs/" + assocId);
    if (!doc || doc.deleted || doc.wilaya !== ref.wilaya || !doc.club) return null;
    if (ref.kind === "association") return doc.club;
    if (ref.kind === "appeal") {
      if (grant.role !== "DJS-DIRECTOR") return null;
      const target = (doc.club.appealMailRecipients || {})[ref.id];
      return target && target.id === ref.id ? target : null;
    }
    const dossier = Object.values(doc.dossiers || {}).find(function(row) { return row && row.id === ref.dossierId; });
    return dossier && Object.values(dossier.members || {}).find(function(row) { return row && row.mailId === ref.id; });
  }

  const typeByRoute = { inspection: "INSPECTION", directorate: "DIRECTORATE", bureau: "BUREAU" };
  const type = typeByRoute[ref.kind];
  if (ref.kind !== "representative" && !type) return null;
  if (grant.assocId && ref.kind === "representative" && ref.id !== grant.entityId) return null;
  const collection = ref.kind === "representative" ? "representatives" : "entities";
  const matches = [];
  for (const scope of ["national_summary", "wilaya_" + ref.wilaya]) {
    const records = firebaseMailRecord_("associatech_dz_governance/" + scope + "/" + collection);
    const target = Object.values(records || {}).find(function(row) {
      return row && row.id === ref.id && row.wilaya === ref.wilaya &&
        (ref.kind === "representative" || row.type === type);
    });
    if (target) matches.push(target);
  }
  matches.sort(function(a,b) {
    const stamp=x=>ref.kind==="representative" ? x.mailUpdatedAt : x.notificationUpdatedAt;
    return (stamp(b)||"").localeCompare(stamp(a)||"");
  });
  return matches[0] && matches[0].active !== false ? matches[0] : null;
}

function repNoticeGuard_(data,recipient) {
  const ref=data.recipient;
  if(ref?.kind!=="representative" || data.reportId ||
    !(/\bREP-\d{2}-[a-z0-9]+/i.test(data.body) ||
      /رمز تطبيق الممثل|اعتمادكم كممثل|تسجيلكم كممثل/.test(data.subject)))return null;
  const records=firebaseMailRecord_("associatech_dz_governance/wilaya_"+ref.wilaya+"/representatives");
  const found=Object.values(records||{}).filter(r=>r&&r.id===ref.id&&r.wilaya===ref.wilaya);
  const rep=found.length===1?found[0]:null;
  if(!rep || rep.status!=="APPROVED" || rep.active===false || rep.deleted || !rep.accessCode ||
     normalizedBridgeAddresses_([rep.email])[0]!==recipient ||
     !data.body.trimEnd().endsWith(": "+rep.accessCode))return {error:"CODE_SUPERSEDED"};
  const codes=data.body.match(/\bREP-\d{2}-[a-z0-9]+/gi)||[];
  if(codes.some(code=>code!==rep.accessCode))return {error:"CODE_SUPERSEDED"};
  return {key:"REP_MAIL_LAST_"+bridgeDigest_(ref.wilaya+"|"+ref.id),
          value:bridgeDigest_(recipient+"|"+rep.id+"|"+rep.accessCode)};
}
function minutesReceiptKey_(data) {
  return "PV_SENT_"+bridgeDigest_(JSON.stringify([data.reportId,data.correctionId||"",data.recipient.kind,data.recipient.id]));
}

function sendNoticeMessage_(data, recipient, attachment) {
  if (!recipient || typeof data.noticeId !== "string" || !/^MAIL-NOTICE-[A-Z0-9-]{1,80}$/i.test(data.noticeId) ||
      typeof data.subject !== "string" || !data.subject.startsWith("[AssociaTech-DZ] ") || data.subject.length > 350 ||
      /[\r\n]/.test(data.subject) || typeof data.body !== "string" || !data.body.trim() || data.body.length > 24000) {
    return jsonOut_({ ok: false, error: "BRIDGE_PAYLOAD_REJECTED" });
  }
  return withScriptLock_(function() {
    const cache = CacheService.getScriptCache();
    const key = "test-notice:" + data.noticeId + (data.reportId&&data.recipient?.kind==="representative"?":rep":"");
    const guard=data.reportId && attachment ? {
      key:minutesReceiptKey_(data),
      value:bridgeDigest_(recipient)
    } : repNoticeGuard_(data,recipient);
    if(guard?.error)return jsonOut_({ok:false,error:guard.error});
    const props=guard?PropertiesService.getScriptProperties():null;
    if(guard && props.getProperty(guard.key)===guard.value)
      return jsonOut_({ok:true,mailSent:true,duplicate:true});
    if (!data.reportId && cache.get(key)) return jsonOut_({ ok: true, mailSent: true });
    try {
      if (attachment) {
        if(data.reportId && data.archiveScope) {
          const folder=getOrCreateFolder_(), id="PV-"+(data.correctionId||data.reportId);
          if(!existingUpload_(folder,attachment.getName(),data.archiveScope,id,false)) {
            storeScope_(folder.createFile(attachment),data.archiveScope,id,false);
          }
        }
        officialSend_(recipient,data.subject,data.body,{attachments:[attachment]},data.recipient?.wilaya);
      }
      else officialSend_(recipient,data.subject,data.body,{},data.recipient?.wilaya);
    } catch (error) {
      const reason = /^GMAIL_(API_DISABLED|SCOPE|QUOTA|REJECTED|UNCONFIRMED)$/.test(error.message) ? error.message : "BRIDGE_MAIL_SEND_FAILED";
      console.error("Notice failed", reason);
      return jsonOut_({ ok: false, error: reason });
    }
    if(guard)props.setProperty(guard.key,guard.value);
    cache.put(key, "1", 21600);
    let pushResult;
    try {
      const rec = data.recipient || {};
      const pushFilter = {};
      if (rec.assocId) pushFilter.assocId = String(rec.assocId);
      if (rec.repId || (rec.kind === "representative" && rec.id)) pushFilter.repId = String(rec.repId || rec.id);
      if (rec.wilaya) pushFilter.wilaya = String(rec.wilaya);
      if (pushFilter.assocId || pushFilter.repId || pushFilter.wilaya) {
        pushResult=sendFcmPush_(pushFilter, String(data.subject || "[AssociaTech-DZ]").replace("[AssociaTech-DZ] ", ""), String(data.body || "").slice(0, 180), {
          noticeType: String(data.noticeType || "NOTICE"),
          assocId: pushFilter.assocId || "",
          wilaya: pushFilter.wilaya || ""
        });
      }
    } catch (pushErr) {}
    const result={ok:true,mailSent:true};
    if(pushResult && pushResult.ok)result.push=pushResult;
    else if(pushResult)result.push={ok:false,skipped:true};
    return jsonOut_(result);
  });
}

/* ===================== إشعارات الهاتف المجانية (FCM HTTP v1) ===================== */
function fcmRegisterToken_(info) {
  const token = String(info?.token || "").trim();
  if (token.length < 20 || token.length > 4096) return { ok: false, error: "FCM_TOKEN_INVALID" };
  const tokenKey = bridgeDigest_(token).slice(0, 48);
  const record = {
    token: token,
    role: String(info?.role || "CLUB").slice(0, 32),
    wilaya: /^\d{2}$/.test(String(info?.wilaya || "")) ? String(info.wilaya) : "00",
    assocId: String(info?.assocId || "").slice(0, 120),
    repId: String(info?.repId || "").slice(0, 120),
    deviceId: String(info?.deviceId || "").slice(0, 80),
    updatedAt: new Date().toISOString()
  };
  repPut_("associatech_dz_fcm_tokens/" + tokenKey, record);
  return { ok: true, tokenKey: tokenKey };
}

function sendFcmPush_(filter, title, body, extraData) {
  try {
    const allTokens = firebaseMailRecord_("associatech_dz_fcm_tokens");
    if (!allTokens || typeof allTokens !== "object") return { ok: false, skipped: true, reason: "NO_TOKENS" };
    const f = filter || {};
    const targets = Object.entries(allTokens).filter(([, row]) => {
      if (!row || typeof row.token !== "string" || row.token.length < 20) return false;
      if (f.repId && row.repId !== f.repId) return false;
      if (f.assocId && row.assocId !== f.assocId) return false;
      if (f.wilaya && f.wilaya !== "00" && row.wilaya !== f.wilaya) return false;
      if (f.role && row.role !== f.role) return false;
      return true;
    });
    if (!targets.length) return { ok: true, sent: 0, matched: 0 };

    const oauthToken = ScriptApp.getOAuthToken();
    const endpoint = "https://fcm.googleapis.com/v1/projects/" + PROJECT_ID + "/messages:send";
    let sent = 0;
    // Public response: ordinal groups within this result only. No device or account identifiers.
    const groups=new Map(), outcomes=[];
    targets.slice(0, 40).forEach(([key, row]) => {
      const group=JSON.stringify([row.role,row.assocId,row.repId,row.assocId||row.repId?"":key]);
      if(!groups.has(group))groups.set(group,groups.size+1);
      const entry={recipient:groups.get(group),status:"unknown"};
      outcomes.push(entry);
      try {
        const res = UrlFetchApp.fetch(endpoint, {
          method: "post",
          contentType: "application/json",
          headers: { Authorization: "Bearer " + oauthToken },
          muteHttpExceptions: true,
          payload: JSON.stringify({
            message: {
              token: row.token,
              notification: {
                title: String(title || "AssociaTech-DZ").slice(0, 140),
                body: String(body || "").slice(0, 240)
              },
              data: Object.assign({ source: "AssociaTech-DZ" }, extraData || {}),
              android: { priority: "high" }
            }
          })
        });
        const code = res.getResponseCode();
        entry.status=code>=200 && code<300?"accepted":"failed";
        if (code >= 200 && code < 300) {
          sent++;
        } else if (code === 404 || String(res.getContentText() || "").indexOf("UNREGISTERED") >= 0) {
          repPut_("associatech_dz_fcm_tokens/" + key, null);
        }
      } catch (e) {}
    });
    return { ok: true, sent: sent, matched: targets.length, outcomes };
  } catch (err) {
    return { ok: false, skipped: true, reason: String(err) };
  }
}

function pdfEscape_(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, function(c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

// Minutes formatting shared with the PDF renderer. Only the public report fields are used.
function periodText(r) {
  const year = String(r.fiscalYear || String(r.heldAt || r.submittedAt || "").slice(0,4));
  const label = r.fiscalPeriod==="H1" ? "للسداسي الأول" : r.fiscalPeriod==="H2" ? "للسداسي الثاني" : "";
  return (label ? label + " " : "") + "لسنة " + year;
}
function feeItem(title) {
  return /(?:مبلغ|قيمة|تحديد|تعديل|تثبيت|رفع|تخفيض|تسعيرة).{0,25}الاشتراك|^الاشتراك السنوي/u.test(String(title||""));
}
function feeValue(value) {
  const amount = String(value ?? "").trim().replace(",",".");
  return /^\d{1,9}(?:\.\d{1,2})?$/.test(amount) ? amount : "";
}
function sharedExclusion(r) {
  const votes=Object.values(r.voteItems||{}).concat(Object.values(r.electionResults||{}));
  const excluded=votes.filter(v=>v.executiveAllowed===false);
  if(r.documentKind==="NO_QUORUM" || !Number(r.execPresentCount) || !excluded.length)return "";
  const scope=excluded.length===votes.length ? "جميع البنود" : excluded.map(v=>"«"+v.title+"»").join("، ");
  const cap=excluded[0].eligibleVoterCount;
  return "استُثني " + r.execPresentCount + " من أعضاء المكتب التنفيذي الحاضرين المسددين من التصويت على " + scope +
    (Number.isInteger(cap)&&excluded.every(v=>v.eligibleVoterCount===cap) ? "، وبلغ عدد المخوّلين بالتصويت " + cap : "") + ".";
}
function voteSentence(v,r) {
  const y=Number(v.yes||0), n=Number(v.no||0), a=Number(v.abstain||0);
  const cap=Number(v.eligibleVoterCount ?? y+n+a);
  const unanimous=y>0 && n===0 && !a && y===cap;
  const outcome=unanimous ? "تمت المصادقة بالإجماع" : y>n ? "تمت المصادقة بالأغلبية"
    : n>y ? "رُفض المقترح بالأغلبية" : "لم تتحقق الأغلبية المطلوبة";
  const amount=feeItem(v.title) && feeValue(v.proposedFee || r.subscriptionFee);
  const subject = "«" + String(v.title||"").replace(/^المصادقة على\s+/u,"") + "»" + (amount ? " بمبلغ مقترح قدره " + amount + " دج" : "");
  if (unanimous) return "تمت المصادقة بالإجماع على " + subject + " (موافقون " + y + ").";
  return "بعد مناقشة " + subject + "، " + outcome + " (" + y + " نعم، " + n + " لا، " + a + " امتناع).";
}
function meetingDay(date) {
  const value=String(date||"").slice(0,10);
  const day=new Date(value+"T00:00:00Z");
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0,10)!==value) return String(date||"—");
  const weekday=["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"][day.getUTCDay()];
  return weekday+" الموافق "+value.split("-").reverse().join("/");
}
function proxyBreakdown(r = {}) {
  const proxies = Array.isArray(r.proxies) ? r.proxies : Object.values(r.proxies || {});
  const activeProxies = proxies.filter(p => p && p.status === "ACTIVE");
  const cancelledProxies = proxies.filter(p => p && p.status === "CANCELLED_PERSONAL");
  const presentPaid = Number(r.presentCount ?? r.openingPresentCount) || 0;
  const represented = r.representedCount != null ? Number(r.representedCount) || 0 : activeProxies.length;
  const personal = Math.max(0, presentPaid - represented);
  const cancelled = r.cancelledProxyCount != null ? Number(r.cancelledProxyCount) || 0 : cancelledProxies.length;
  return { proxies, activeProxies, cancelledProxies, presentPaid, personal, represented, cancelled };
}
function memberAttendance(r) {
  const members=Object.values(r.attendanceSheet||{}).filter(m=>m.category && m.category!=="NON_VOTING");
  const paid=Number(r.totalVotingCount ?? members.filter(m=>m.paid===true).length);
  const unpaid=members.filter(m=>m.paid===false).length;
  const total=Number(r.totalMemberCount ?? (members.length && members.length===paid+unpaid ? members.length : 0));
  const { presentPaid, personal, represented, cancelled } = proxyBreakdown(r);
  const proxyDetail = (represented > 0 || cancelled > 0)
    ? ` (منهم ${personal} حضورًا شخصيًا و${represented} بالوكالة${cancelled > 0 ? `، كما أُلغيت ${cancelled} وكالة لحضور الموكِّل شخصيًا` : ""})`
    : "";
  if (!total || total<paid || presentPaid>total) return `وذلك بحضور ${presentPaid} عضوًا مسددًا${proxyDetail}.`;
  return `وذلك بحضور ${presentPaid} عضوًا مسددًا${proxyDetail} من أصل ${paid} مسددًا (${total} إجمالًا في الجمعية العامة` +
    (total>paid ? `، منهم ${total-paid} غير مسددين لا يُحتسبون في النصاب).` : "، جميعهم مسددون للاشتراك السنوي).");
}
function quorumSentence(r) {
  const present=Number(r.presentCount ?? r.openingPresentCount) || 0;
  const paid=Number(r.totalVotingCount ?? Object.values(r.attendanceSheet||{}).filter(m=>m.paid && m.category!=="NON_VOTING").length);
  const ratio=paid || r.totalVotingCount===0 ? " ("+present+" من أصل "+paid+" عضوًا مسددًا)" : "";
  if(r.documentKind==="NO_QUORUM" || r.quorumMet===false)
    return "لم يكتمل النصاب"+ratio+(r.quorumRequired ? "، إذ يتطلب انعقاد الجلسة حضور "+r.quorumRequired+" أعضاء على الأقل." : ".");
  const by=String(r.openedBy||"").trim();
  const legacy=String(r.openingNote||"").trim();
  const phrase=by ? "افتُتحت الجلسة من طرف "+by+"." : (/^افت[ُ]?تحت/.test(legacy)?legacy:"افتُتحت الجلسة.");
  return "وعند اكتمال النصاب"+ratio+"، "+phrase;
}
function eligibleGuest(m,d) {
  if (m.category!=="NON_VOTING") return true;
  if (d.source==="MODEL" && d.modelCase && !d.guestProofRequired && /^(عضو|ممثل الأنصار)\//.test(m.name)) return true;
  if(m.guestOnly && m.identityBox && m.labelBox && m.ninTag && !d.guestProofRequired)return true;
  return !!(m.name && ((m.nin && m.nin!=="—") || (m.identityBox && m.labelBox && m.ninTag)) && m.position && m.position!=="عضو جمعية عامة" &&
    m.position!=="حاضر دون تصويت" && m.proofFileId &&
    Object.values(d.attachments||{}).some(f=>(f.id||f.fileId)===m.proofFileId && f.category==="إثبات الصفة"));
}
function isRosterGuest(m) {
  return m.category==="NON_VOTING" || m.guestOnly===true ||
    /^(مدرب|طبيب|ممثل الأنصار|مدير فني|حاضر دون تصويت|ممثل الرياضيين|طالب انخراط|طالب الانخراط|مدعو|ضيف|محضر قضائي|المحضر القضائي|مسؤول الأمن)$/.test(String(m.position||"").trim());
}
function canAttend(m,d,settings) {
  if (isRosterGuest(m)) return eligibleGuest({...m,category:"NON_VOTING"},d);
  return m.paid===true || (settings.allowUnpaidAttendance!==false && d.allowUnpaidAttendance!==false);
}
// End shared minutes formatting.

function reportPdfHtml_(report, club) {
  const e = pdfEscape_;
  const text = function(value, fallback) { return e(value == null || value === "" ? (fallback || "—") : value); };
  const rows = function(values) { return Object.values(values || {}); };
  const kind = report.type === "AGE" ? "الانتخابية" : report.type === "AGEx" ? "الاستثنائية" : "العادية";
  const noQuorum = report.documentKind === "NO_QUORUM";
  const title = (report.originalVisa ? "محضر تصحيحي — " : "") +
    (noQuorum ? "محضر إثبات عدم اكتمال النصاب" : "محضر الجمعية العامة " + kind);
  const exclusion=sharedExclusion(report);
  const qr = typeof report.qrImage === "string" && report.qrImage.length <= 100000 &&
    /^data:image\/(gif|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(report.qrImage) ?
      '<img width="128" height="128" alt="QR" src="' + report.qrImage + '">' : "";
  const agenda = rows(report.agenda).map(function(item) { return "<li>" + e(item) + "</li>"; }).join("");
  const votes=rows(report.voteItems).length ? '<table class="counts"><thead><tr><th>المداولة ونتيجتها</th><th>نعم</th><th>لا</th><th>امتناع</th></tr></thead><tbody>'+
    rows(report.voteItems).map(v=>"<tr><td>"+e(voteSentence(v,report))+"</td><td>"+e(v.yes||0)+"</td><td>"+e(v.no||0)+"</td><td>"+e(v.abstain||0)+"</td></tr>").join("")+"</tbody></table>" : "";
  const elections=rows(report.electionResults).map(item=>"<h3>"+e(item.title)+"</h3><p>عدد المقاعد: "+e(item.seats)+" — المؤهلون: "+e(item.eligibleVoterCount)+"</p>"+rows(item.rounds).map(r=>"<p>الاقتراع "+e(r.round)+": "+e(r.ballotsCast)+" أوراق، منها "+e(r.blank)+" بيضاء / ملغاة</p><table class=counts><thead><tr><th>المترشح</th><th>الأصوات</th></tr></thead><tbody>"+rows(r.candidateVotes).map(c=>"<tr><td>"+e(c.name)+"</td><td>"+e(c.votes)+"</td></tr>").join("")+"</tbody></table>").join("")+"<p><b>المنتخبون: "+rows(item.elected).map(c=>e(c.name)).join(" • ")+"</b></p>").join("");
  const pb = proxyBreakdown(report);
  const meta = [
    ["المحضر الأصلي", report.originalVisa],
    ["تعليل التصحيح", report.correctionReason],
    ["رقم الجمعية العامة", report.assemblyNumber],
    ["رقم التأشيرة", report.inspectionVisa, "ltr"],
    ["تاريخ الاعتماد", report.visaDate || report.accreditedAt],
    pb.represented > 0 || pb.cancelled > 0 ? ["الحضور الشخصي (مسددون)", String(pb.personal)] : null,
    pb.represented > 0 || pb.cancelled > 0 ? ["الممثَّلون بالوكالة", String(pb.represented)] : null,
    pb.cancelled > 0 ? ["وكالات ملغاة (حضور شخصي)", String(pb.cancelled)] : null,
    ["رئيس النادي", report.presidentName],
    ["ملاحظات المفتشية", report.inspectionNote]
  ].filter(function(item) { return item && item[1] != null && item[1] !== ""; })
    .map(function(item) { return "<tr><th>" + e(item[0]) + (item[2] === "ltr" ? '</th><td dir="ltr">' : "</th><td>") + e(item[1]) + "</td></tr>"; }).join("");
  const repName=String(report.repName||"").trim();
  const rep=repName && !/^ممثل (مديرية )?الشباب والرياضة$/.test(repName) ? "، السيد "+repName : "";
  const intro="<p>"+(noQuorum?"اجتمعت":"انعقدت")+" الجمعية العامة "+kind+" يوم <b>"+e(meetingDay(report.heldAt))+"</b>"+
    (report.startTime ? " على الساعة <b>"+e(report.startTime)+"</b>" : "") +
    " في " + text(report.place,"مقر النادي") + (report.attendanceMode==="ADMIN_MANUAL" ? "، محضر تجريبي — سجّل المدير الحضور يدويًا ("+e(report.adminOperator)+")" : " بحضور ممثل مديرية الشباب والرياضة" + e(rep)) +
    "، "+e(memberAttendance(report))+"</p><p>"+e(quorumSentence(report))+"</p>";
  const paragraphs = noQuorum ? intro : intro +
    (agenda ? "<ul>" + agenda + "</ul>" : "") + votes + elections +
    "<p>جرى التصويت عن طريق <b>" + text(report.votingMethod, report.type==="AGE" ? "الاقتراع السري" : "التصويت بالرمز الإلكتروني") + "</b>.</p><p style='text-align:left'>رفعت الجلسة في تمام الساعة <b>" + text(report.endTime, "19:00") + "</b>.</p>";
  return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>' +
    '@page{size:A4;margin:18mm}.counts th{background:#075e43;color:white}.counts td,.counts th{border:1px solid #86aa9a;padding:5px;text-align:center}.counts td:first-child{text-align:right}.counts tr{page-break-inside:avoid}.counts tr:nth-child(even){background:#eff7f3} body{direction:rtl;font-family:Arial,Tahoma,sans-serif;font-size:15px;line-height:1.6;color:#111}' +
    'h1{font-size:20px;margin:2px 0} p{text-align:justify;margin:7px 0;page-break-inside:avoid} table{width:100%;border-collapse:collapse} th,td{padding:5px 8px;text-align:right;vertical-align:top} .meta{border-top:1px dashed #777;margin-top:14px} .meta tr{border-bottom:1px solid #ddd} .header{border-bottom:2px solid #777;margin-bottom:15px} li{margin:4px 0}</style></head><body>' +
    '<div style="text-align:center;font-weight:bold;line-height:1.5">الجمهورية الجزائرية الديمقراطية الشعبية<br>وزارة الشباب والرياضة<br>ولاية ' +
    text(report.wilayaName || report.wilaya) + '<br>مديرية الشباب والرياضة</div>' +
    '<table class="header"><tr><td style="text-align:center;vertical-align:middle"><h1>' + title + ' ' + e(periodText(report)) +
    '</h1><b>' + text(report.assocName) + '</b><div>رقم الاعتماد: ' + text(report.accreditation || (club && club.accreditation)) +
    '</div></td><td style="width:138px;text-align:center">' + qr + '<div dir="ltr" style="direction:ltr;font-size:12px">' + text(report.inspectionVisa) + '</div></td></tr></table>' +
    paragraphs + (report.summary && (noQuorum || !report.minutesVersion) ? "<p><b>الخلاصة:</b> " + e(report.summary) + "</p>" : "") +
    '<table class="meta">' + meta + '</table>' +
    (exclusion ? '<p style="font-size:12px;line-height:1.5;color:#444">ملاحظة: '+e(exclusion)+'</p>' : '') + '</body></html>';
}

function reportPdf_(report, club, reportId) {
  const html = reportPdfHtml_(report, club);
  const pdf = Utilities.newBlob(html, "text/html", "PV-" + reportId + ".html").getAs("application/pdf");
  return pdf.setName("PV-" + reportId + ".pdf");
}

function sendRoutedNotice_(data, grant, publicDemo) {
  try {
    const routing = noticeRouting_();
    const mode = data.mode || "demo";
    if ((publicDemo && routing.mode !== "demo") || routing.mode !== mode) return jsonOut_({ ok: false, error: "MAIL_MODE_CHANGED" });
    const ref = data.recipient;
    const kind = ref ? ref.kind : data.routeKind;
    const key = kind === "bureau" ? "directorate" : kind === "appeal" ? "members" : kind;
    if (mode === "demo" && !Object.prototype.hasOwnProperty.call(routing.addresses, key)) {
      return jsonOut_({ ok: false, error: "BRIDGE_PAYLOAD_REJECTED" });
    }
    let recipient = routing.addresses[key];
    let registeredTarget;
    if (mode === "registered" || data.reportId) {
      if (!grant) return jsonOut_({ ok: false, error: "BRIDGE_CREDENTIAL_REJECTED" });
      const target = registeredNoticeTarget_(ref, grant);
      registeredTarget = target;
      if (!target) return jsonOut_({ ok: false, error: "MAIL_RECIPIENT_NOT_FOUND" });
      if (mode === "registered") {
        recipient = normalizedBridgeAddresses_([officialAddress_(ref,target,data.noticeType==="NOTICE" || data.noticeType==="GA_REQUEST")])[0];
        if (!recipient) return jsonOut_({ ok: false, error: "MAIL_ADDRESS_MISSING_OR_INVALID" });
      }
    }
    let attachment;
    if (data.reportId) {
      if (!/^[A-Za-z0-9_-]{1,180}$/.test(data.reportId) || !["association","representative"].includes(ref.kind)) {
        return jsonOut_({ ok: false, error: "BRIDGE_PAYLOAD_REJECTED" });
      }
      const report = firebaseMailRecord_("associatech_dz_archive/" + data.reportId);
      if (!report || report.assocId !== (ref.kind==="association"?ref.id:ref.assocId) || report.wilaya !== ref.wilaya) {
        return jsonOut_({ ok: false, error: "MAIL_REPORT_NOT_FOUND" });
      }
      if (!report.inspectionVisa || !report.accreditedAt) return jsonOut_({ ok: false, error: "MAIL_REPORT_NOT_ACCREDITED" });
      if(ref.kind==="representative"){
        if(grant.role!=="INSPECTION" || !report.repId || ref.id!==report.repId || report.documentKind==="NO_QUORUM" ||
            registeredTarget.deleted || registeredTarget.status!=="APPROVED" || !repIdOk_(report.dossierId))return jsonOut_({ok:false,error:"BRIDGE_OPERATION_FORBIDDEN"});
        const doc=firebaseMailRecord_("associatech_dz_clubs/"+report.assocId);
        const d=repList_(doc?.dossiers).find(x=>x.id===report.dossierId);
        if(!doc?.club||doc.deleted||doc.wilaya!==report.wilaya||!d||d.repId!==ref.id||d.assocId!==report.assocId||
           d.wilaya!==report.wilaya||(d.approvedArchiveId&&d.approvedArchiveId!==data.reportId))
          return jsonOut_({ok:false,error:"MAIL_REPORT_NOT_FOUND"});
        registeredTarget=doc.club;
      }
      let printable = report;
      if (data.correctionId) {
        const cid = data.correctionId;
        if (grant.role !== "INSPECTION" || !/^COR-[A-Z0-9_-]{1,100}$/.test(cid)) return jsonOut_({ok:false,error:"BRIDGE_OPERATION_FORBIDDEN"});
        const c = (report.corrections || {})[cid];
        if (!c || c.id !== cid || c.originalArchiveId !== data.reportId || c.wilaya !== report.wilaya ||
            c.assocId !== report.assocId || !c.visaDate || !c.inspectionVisa || (!c.reason && !Object.keys(c.evidence || {}).length)) {
          return jsonOut_({ok:false,error:"MAIL_REPORT_NOT_FOUND"});
        }
        printable = Object.assign({}, report, {
          originalVisa: report.inspectionVisa, correctionReason: c.reason || "مستند مؤيد محفوظ لدى المفتشية",
          place: c.place, inspectionNote: c.inspectionNote || "", issuerRole: c.issuerRole,
          inspectionVisa: c.inspectionVisa, visaDate: c.visaDate, qrImage: c.qrImage
        });
      }
      if (grant.allow?.includes("minutesOnly")) {
        if(report.id!==data.reportId || !report.paperDocumentsConfirmed || report.deleted) return jsonOut_({ok:false,error:"MAIL_REPORT_NOT_ACCREDITED"});
        const title=data.correctionId?"محضر تصحيحي":"اعتماد رسمي لمحضر الجمعية العامة";
        data.subject="[AssociaTech-DZ] "+title+" — "+report.assocName+" ("+printable.inspectionVisa+")";
        data.body="تحية طيبة وبعد،\nيسرّنا موافاتكم، رفقة هذه الرسالة، بنسخة من محضر الجمعية العامة لجمعية "+report.assocName+" المعتمد من المفتشية.\nرقم المحضر: "+printable.inspectionVisa+"\nتاريخ الاعتماد: "+printable.visaDate+"\nتفضلوا بقبول فائق الاحترام والتقدير.";
      }
      if (data.previewOnly===true && grant.role==="INSPECTION") {
        const key=minutesReceiptKey_(data);
        return jsonOut_({ok:true,preview:true,visa:printable.inspectionVisa,recipient:recipient,
          sent:PropertiesService.getScriptProperties().getProperty(key)===bridgeDigest_(recipient)});
      }
      attachment = reportPdf_(printable, registeredTarget, data.correctionId || data.reportId);
      if (!attachment) return jsonOut_({ok:false,error:"MAIL_REPORT_PDF_FAILED"});
      data.archiveScope={wilaya:report.wilaya,assocId:report.assocId};
    }
    return sendNoticeMessage_(data, recipient, attachment);
  } catch (error) {
    console.error("Notice routing failed", error);
    return jsonOut_({ ok: false, error: "BRIDGE_NOTICE_ROUTING_FAILED" });
  }
}

function consumeDemoBudget_(operation) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return false;
  try {
    const props = PropertiesService.getScriptProperties();
    const key = "PORTAL_DEMO_BUDGET";
    const day = new Date().toISOString().slice(0, 10);
    let count;
    try { count = JSON.parse(props.getProperty(key) || "{}"); } catch (error) { count = {}; }
    if (count.day !== day) count = { day: day };
    if (Number(count[operation] || 0) >= DEMO_DAILY_LIMITS[operation]) return false;
    count[operation] = Number(count[operation] || 0) + 1;
    props.setProperty(key, JSON.stringify(count));
    return true;
  } finally { lock.releaseLock(); }
}

function publicDemoRequest_(request) {
  if (request.demoKey !== PUBLIC_DEMO_KEY) return { error: "INVALID_DEMO_KEY" };
  const routing = noticeRouting_();
  if (routing.mode !== "demo") return { error: "MAIL_MODE_CHANGED" };
  const role = request.demoRole;
  const national = ["ADMIN-ALL", "MJS-MINISTER", "MJS-ADMIN"].indexOf(role) >= 0;
  const roleOk = national || ["DJS-DIRECTOR", "DJS-BUREAU", "INSPECTION", "CLUB", "REP"].indexOf(role) >= 0;
  const id = /^[A-Za-z0-9_-]{1,180}$/;
  if (!roleOk || (!national && !/^[0-9]{2}$/.test(request.demoWilaya || ""))) return { error: "BRIDGE_PAYLOAD_REJECTED" };
  const w = national ? "*" : request.demoWilaya;
  const operation = request.operation;
  if (!Object.prototype.hasOwnProperty.call(DEMO_DAILY_LIMITS, operation)) return { error: "BRIDGE_OPERATION_FORBIDDEN" };
  const scope = { wilaya: w, assocId: role === "CLUB" ? request.demoAssocId : "" };
  if (role === "CLUB" && !id.test(scope.assocId || "")) return { error: "BRIDGE_PAYLOAD_REJECTED" };

  if (operation === "file") {
    if (!id.test(request.id || "")) return { error: "BRIDGE_PAYLOAD_REJECTED" };
    if (!consumeDemoBudget_(operation)) return { error: "DEMO_DAILY_LIMIT" };
    return { action: "file", id: request.id, scope: scope, publicDemo: true };
  }

  if (operation === "notice") {
    if (role === "ADMIN-ALL") return { error: "MAIL_DISABLED" };
    const types = ["NOTICE", "INVITES", "REP_ASSIGN", "GA_REQUEST", "PV_ACCREDITED", "APPEAL_DECISION", "ENTITY_REGISTERED", "CODE_REGEN", "REP_APPROVED", "REP_REJECTED", "ENTITY_CODE_REGEN", "REP_CODE_REGEN"];
    const kind = request.recipient ? request.recipient.kind : request.routeKind;
    const key = kind === "bureau" ? "directorate" : kind === "appeal" ? "members" : kind;
    if (types.indexOf(request.noticeType) < 0 || !Object.prototype.hasOwnProperty.call(routing.addresses, key)) return { error: "BRIDGE_PAYLOAD_REJECTED" };
    if (request.reportId) {
      if (role !== "INSPECTION" || request.noticeType !== "PV_ACCREDITED" || !request.recipient ||
          !["association","representative"].includes(request.recipient.kind) || !id.test(request.reportId) ||
          !id.test(request.recipient.id || "") || request.recipient.wilaya !== w) return { error: "BRIDGE_OPERATION_FORBIDDEN" };
    } else if (request.noticeType === "PV_ACCREDITED") return { error: "MAIL_REPORT_NOT_FOUND" };
    if (!consumeDemoBudget_(operation)) return { error: "DEMO_DAILY_LIMIT" };
    return { action: "demoRoutedNotice", request: request, grant: { wilaya: w, role: role, assocId: scope.assocId }, publicDemo: true };
  }

  if (["ADMIN-ALL", "MJS-ADMIN", "DJS-BUREAU", "INSPECTION", "CLUB"].indexOf(role) < 0) return { error: "BRIDGE_OPERATION_FORBIDDEN" };
  const meta = request.meta || {};
  const rawBytes = request.dataBase64;
  if (!id.test(meta.id || "") || !/^[0-9]{2}$/.test(meta.wilaya || "") ||
      (w !== "*" && meta.wilaya !== w) || (scope.assocId && meta.assocId !== scope.assocId) ||
      (meta.assocId && !id.test(meta.assocId)) || typeof request.fileName !== "string" || !request.fileName.trim() ||
      request.fileName.length > 200 || typeof rawBytes !== "string" || rawBytes.length > Math.ceil(700 * 1024 / 3) * 4 ||
      rawBytes.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(rawBytes) ||
      rawBytes.length / 4 * 3 - (rawBytes.endsWith("==") ? 2 : rawBytes.endsWith("=") ? 1 : 0) > 700 * 1024 ||
      typeof request.subject !== "string" || !request.subject.startsWith("[AssociaTech-DZ] ") || request.subject.length > 350 ||
      typeof request.body !== "string" || request.body.length > 24000) return { error: "BRIDGE_PAYLOAD_REJECTED" };
  if (!consumeDemoBudget_(operation)) return { error: "DEMO_DAILY_LIMIT" };
  const key = request.routeKind === "bureau" ? "directorate" : request.routeKind;
  const address = routing.addresses[key];
  const driveOnly = role === "ADMIN-ALL" || request.storageOnly === true;
  return { action: "upload", type: "FILE", subject: request.subject, body: request.body,
    scope: { wilaya: meta.wilaya, assocId: meta.assocId || "" }, uploadId: meta.id,
    publicDemo: true, fileName: request.fileName, mimeType: String(request.mimeType || "application/octet-stream").slice(0, 120),
    dataBase64: rawBytes, to: driveOnly || !address ? [] : [address],
    routingError: !driveOnly && !address ? "MAIL_RECIPIENT_NOT_FOUND" : "" };
}

function overviewTotals_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get("overview-totals-v1");
  if (cached) return JSON.parse(cached);
  const clubs = new Set(), assemblies = new Set();
  const documents = firebaseMailRecord_("associatech_dz_clubs");
  for (const doc of Object.values(documents || {})) {
    if (!doc || doc.deleted || !doc.club || !doc.club.id) continue;
    clubs.add(doc.club.id);
    for (const d of Object.values(doc.dossiers || {})) {
      if (d && d.id && !d.deleted && (!d.assocId || d.assocId === doc.club.id)) assemblies.add(d.id);
    }
  }
  const totals = {ok:true, associations:clubs.size, assemblies:assemblies.size};
  cache.put("overview-totals-v1", JSON.stringify(totals), 20);
  return totals;
}

// Separate display-name key for one association. Never unlocks identityBox.
// Keep the demo credentials and database rules separate from the private root.
function memberLabelKey_(p){
  const fail={ok:false,error:"MEMBER_SCOPE_DENIED"};
  try{
    if(!repIdOk_(p.assocId)||!/^\d{2}$/.test(p.wilaya||"")||typeof p.code!=="string"||!p.code||p.code.length>200)return fail;
    const club=firebaseMailRecord_("associatech_dz_clubs/"+p.assocId);
    if(!club||club.deleted||club.wilaya!==p.wilaya||club.club?.id!==p.assocId)return fail;
    if(p.role==="CLUB"){
      if(club.club.accessCode!==p.code)return fail;
    }else{
      const nat=["ADMIN-ALL","MJS-ADMIN","MJS-MINISTER"].includes(p.role);
      if(!nat&&!["DJS-DIRECTOR","DJS-BUREAU","INSPECTION"].includes(p.role))return fail;
      const gov=firebaseMailRecord_("associatech_dz_governance/national_summary");
      const allowed=a=>a.username===p.username && a.role===p.role && a.code===p.code && (nat||a.wilaya===p.wilaya)&&a.active!==false;
      const local=!nat&&firebaseMailRecord_("associatech_dz_governance/wilaya_"+p.wilaya);
      const users=repList_(local?.accounts).filter(a=>a.username===p.username);
      if(!(users.length?users:repList_(gov?.accounts)).some(allowed))return fail;
    }
    const prop=PropertiesService.getScriptProperties(),id="MEMBER_LABEL_ROOT_V2";
    let root=prop.getProperty(id);
    if(!root)root=withScriptLock_(function(){
      const current=prop.getProperty(id);
      if(current)return current;
      const value=Utilities.getUuid()+Utilities.getUuid();
      prop.setProperty(id,value);return value;
    });
    if(typeof root!=="string"||!root)return fail;
    const key=Utilities.computeHmacSha256Signature("ATDZ-LABEL2|"+p.wilaya+"|"+p.assocId,root,Utilities.Charset.UTF_8);
    return {ok:true,key:Utilities.base64Encode(key)};
  }catch(e){return fail;}
}

function doPost(e) {
  let data;
  try {
    data = JSON.parse((e && e.postData && e.postData.contents) || "{}");
  } catch (error) {
    return jsonOut_({ ok: false, error: "INVALID_BODY" });
  }
  if (!data || typeof data !== "object") return jsonOut_({ ok: false, error: "INVALID_BODY" });
  if(["clubMobile","cleanupDemo"].includes(data.action))return withScriptLock_(()=>{
    try{return jsonOut_(data.action==="clubMobile"?clubMobile_(data):cleanupDemo_(data));}
    catch(e){return jsonOut_({ok:false,error:/^[A-Z_0-9]+$/.test(e.message)?e.message:"REQUEST_FAILED"});}
  });
  if(data.action==="fieldReason"){
    if(!["ADMIN-ALL","DJS-DIRECTOR","DJS-BUREAU","INSPECTION"].includes(data.role) ||
       !memberLabelKey_(data).ok)return jsonOut_({ok:false,error:"REP_BAD_SCOPE"});
    const doc=firebaseMailRecord_("associatech_dz_clubs/"+data.assocId);
    const d=repList_(doc?.dossiers).find(x=>x.id===data.dossierId && x.assocId===data.assocId && x.wilaya===data.wilaya);
    if(!d?.repSession || fieldId_(d)!==data.sessionId)return jsonOut_({ok:false,error:"REP_SESSION_CHANGED"});
    const state=fieldState_(d);
    const snap=state.cache?fieldLoad_(state):null;
    return jsonOut_({ok:true,reason:state.reason||"",history:state.history||[],
      phase:state.phase,revision:state.revision||0,attendance:snap?{
        signed:snap.attendanceSheet.filter(x=>x.signed).map(x=>x.memberId),
        represented:(snap.proxies||[]).filter(x=>x.status==="ACTIVE").map(x=>x.principalId),
        officials:(snap.officialAttendees||[]).map(x=>({name:String(x.name).slice(0,180),role:String(x.role).slice(0,180)}))
      }:null});
  }
  if(data.action==="memberLabelKey")return jsonOut_(memberLabelKey_(data));
  if (data.action === "overviewTotals") {
    try { return jsonOut_(overviewTotals_()); }
    catch (error) { return jsonOut_({ok:false,error:"OVERVIEW_UNAVAILABLE"}); }
  }
  if (data.action === "fcmRegister") {
    return jsonOut_(fcmRegisterToken_(data));
  }
  if (data.action === "sendPush") {
    const allowedDemo = data.demoKey === "ATDZ-PAGES-DEMO-V1" || validBridgeKey_(data.key) || Boolean(data.portalAuth);
    if (!allowedDemo) return jsonOut_({ ok: false, error: "BRIDGE_CREDENTIAL_REJECTED" });
    return jsonOut_(sendFcmPush_(data.filter || {}, data.title || "AssociaTech-DZ", data.body || "", data.data || {}));
  }
  if (data.action === "repMobile") return repMobile_(data);
  if (data.action === "noticeRouting") {
    try {
      return jsonOut_({ ok: true, mode: noticeRouting_().mode });
    } catch (error) {
      return jsonOut_({ ok: false, error: "BRIDGE_CONFIGURATION_INVALID" });
    }
  }
  if (data.action === "demoNotice") {
    if (data.reportId || (data.mode && data.mode !== "demo")) return jsonOut_({ ok: false, error: "BRIDGE_PAYLOAD_REJECTED" });
    if (!consumeDemoBudget_("notice")) return jsonOut_({ ok: false, error: "DEMO_DAILY_LIMIT" });
    return sendRoutedNotice_(data);
  }
  if (data.action === "demoBridge") {
    try { data = publicDemoRequest_(data); }
    catch (error) { return jsonOut_({ ok: false, error: "BRIDGE_NOTICE_ROUTING_FAILED" }); }
    if (data.error) return jsonOut_({ ok: false, error: data.error });
    if (data.action === "demoRoutedNotice") return sendRoutedNotice_(data.request, data.grant, true);
  } else if (data.portalAuth) {
    data = staticBridgeRequest_(data);
    if (data.error) return jsonOut_({ ok: false, error: data.error });
    if(data.action==="linkOfficeGoogle")return withScriptLock_(()=>{
      const p=PropertiesService.getScriptProperties(), link=data.link;
      if(p.getProperty(link.key)!==link.previous)return jsonOut_({ok:false,error:"SESSION_CHANGED"});
      if(link.central)p.deleteProperty(link.key);
      else p.setProperty(link.key,link.email);
      return jsonOut_({ok:true,email:link.email});
    });
    if(data.action==="officeSignal")return jsonOut_(officeSignal_(data));
    if(data.diagnostic===true)return jsonOut_(officeHealth_(data.action));
    if(data.action==="officeBackup")return officeBackup_(data.snapshot);
    if (data.action === "authorize") return jsonOut_({ ok: true, driveOnly: data.driveOnly, canMail:data.canMail,
      personal:data.personal===true });
    if (data.action === "registeredNotice") return sendRoutedNotice_(data.request, data.grant);
    if (data.action === "noticeSettings") {
      try { return updateNoticeRouting_(data.request); }
      catch (error) { return jsonOut_({ ok: false, error: "BRIDGE_CONFIGURATION_INVALID" }); }
    }
  } else if (!validBridgeKey_(data.key)) {
    return jsonOut_({ ok: false, error: "INVALID_KEY" });
  }
  if (["ping", "file", "inbox"].indexOf(data.action) >= 0) return handleRead_(data);
  if (["upload", "mail"].indexOf(data.action) < 0) return jsonOut_({ ok: false, error: "UNKNOWN_ACTION" });
  return withScriptLock_(function() {
    try {
      let driveId = "";
      let driveUrl = "";
      let attachedViaDriveLink = false;
      const options = {};

      if (data.type === "FILE") {
        if (!data.dataBase64 || !data.fileName || !data.scope) {
          return jsonOut_({ ok: false, error: "MISSING_FILE_PAYLOAD" });
        }
        const bytes = Utilities.base64Decode(data.dataBase64);
        const blob = Utilities.newBlob(bytes, data.mimeType || "application/octet-stream", String(data.fileName));
        const folder = getOrCreateFolder_();
        const file = existingUpload_(folder, String(data.fileName), data.scope, data.uploadId, data.publicDemo) || folder.createFile(blob);
        storeScope_(file, data.scope, data.uploadId, data.publicDemo);
        driveId = file.getId();
        driveUrl = file.getUrl();
        if (bytes.length <= MAX_EMAIL_ATTACHMENT_BYTES) {
          options.attachments = [blob];
        } else {
          attachedViaDriveLink = true;
        }
      }

      const routedRecipient = data.to || (data.routeKind==="central" ? CENTRAL_EMAIL : "");
      const recipients = Array.isArray(routedRecipient)
        ? routedRecipient.map(function(x) { return String(x || "").trim(); }).filter(Boolean).join(",")
        : String(routedRecipient || "").trim();

      let finalBody = String(data.body || "");
      if (attachedViaDriveLink && driveUrl) {
        finalBody += (finalBody ? "\n\n" : "") + "رابط الملف المرفق على Google Drive: " + driveUrl;
      }

      let mailError = data.routingError || "";
      let mailSent = false;
      if (recipients) {
        try {
          const cache = CacheService.getScriptCache();
          const sentKey = driveId && data.uploadId ? "upload-mail:" + bridgeDigest_(driveId + "|" + recipients) : "";
          if (!sentKey || !cache.get(sentKey)) {
            officialSend_(recipients,String(data.subject || "[AssociaTech-DZ]"),finalBody,options,data.scope?.wilaya);
            if (sentKey) cache.put(sentKey, "1", 21600);
          }
          mailSent = true;
        } catch (error) {
          if (!driveId) return jsonOut_({ ok: false, error: "BRIDGE_MAIL_SEND_FAILED" });
          // Keep the successful Drive result even when mail fails.
          mailError = "BRIDGE_MAIL_SEND_FAILED";
        }
      }

      return jsonOut_({
        ok: true,
        id: driveId,
        url: driveUrl,
        attachedViaDriveLink: attachedViaDriveLink,
        mailError: mailError,
        mailSent: mailSent,
        mailTo: mailSent ? recipients : "",
        sentAt: new Date().toISOString()
      });
    } catch (err) {
      return jsonOut_({ ok: false, error: String(err) });
    }
  });
}

// Directorate mobile integration v1. Demo environment only: the existing RTDB
// is publicly readable/writable. These grants isolate bridge operations, not Firebase.
// Draft Q3: deploy only together with the updated platform and Android contract.
const REP_RULES_VERSION = "ATDZ-2026-12-16-Q3";
function repList_(value) { return Object.values(value || {}).filter(x => x && typeof x === "object"); }
function repIdOk_(x) { return typeof x === "string" && /^[A-Za-z0-9_-]{1,180}$/.test(x); }
function repFail_(code) { throw new Error(code); }
function repSessionTypeCode_(type) {
  return type === "AGO" ? "AGO" : type === "AGEx" ? "AGX" : type === "AGE" ? "AGE" : "";
}
function repActivationParamsValid_(p) {
  const allowed = ["action","operation","demoKey","portalAuth","wilaya","assocId","dossierId","repId","repCode","sessionCode","deviceId"];
  return Object.keys(p || {}).every(key => allowed.includes(key));
}
function repFetch_(path, options) {
  const res = UrlFetchApp.fetch(RTDB_URL + path + ".json", Object.assign({muteHttpExceptions:true},options || {}));
  if (res.getResponseCode() < 200 || res.getResponseCode() >= 300) repFail_("REP_FIREBASE_" + res.getResponseCode());
  return res;
}
function repCreate_(path, data) {
  const r = repFetch_(path,{headers:{"X-Firebase-ETag":"true"}});
  if (JSON.parse(r.getContentText()) !== null) return false;
  const h = r.getAllHeaders();
  const etag = h.ETag || h.Etag || h.etag;
  if (!etag) repFail_("REP_ETAG_REQUIRED");
  repFetch_(path,{method:"put",contentType:"application/json",headers:{"if-match":etag},payload:JSON.stringify(data)});
  return true;
}
// Mirror AT_STATE.agendaPolicyKey/executiveVoteAllowed; keep parity tests.
function repAgendaPolicyKey_(value) {
  return String(value == null ? "" : value).normalize("NFKC").trim().replace(/^\[إلزامي\]\s*/u, "").replace(/\s+/gu, " ").trim();
}
function repExecutiveVoteAllowed_(type,title,settings) {
  if (!["AGO","AGEx"].includes(type)) return true;
  const entry = settings && settings.executiveVotePolicy && settings.executiveVotePolicy[type] || {};
  const key = repAgendaPolicyKey_(title);
  const keys = values => Object.values(values || {}).map(repAgendaPolicyKey_).filter(Boolean);
  if (key && keys(entry.denyTitles).includes(key)) return false;
  if (key && keys(entry.allowTitles).includes(key)) return true;
  return entry.defaultAllowed === true;
}
function repAgendaEligible_(attendance, item) {
  return attendance.filter(m=>m.signed===true&&m.paid===true&&m.category!=="NON_VOTING"&&
    (!m.byProxy||(m.proxyVoteAllowed&&(item.executiveAllowed===true||m.proxyAgentCategory!=="EXECUTIVE"||m.proxyExecAllowed===true))) &&
    (item.executiveAllowed===true||m.category!=="EXECUTIVE")).length;
}
  // Shared ballot rules (mirrored verbatim in the Apps Script bridge).
  function candidateGroup(c) {
    if (["PRESIDENT","EXECUTIVE"].includes(c.candidateGroup)) return c.candidateGroup;
    const p = String(c.position || "").trim();
    if (["رئيس الجمعية","رئيس","رئاسة الجمعية"].includes(p)) return "PRESIDENT";
    if (["عضو المكتب التنفيذي","المكتب التنفيذي","عضو تنفيذي","نائب الرئيس","الأمين العام","أمين المال","نائب الأمين العام"].includes(p)) return "EXECUTIVE";
    return "";
  }
  function auditorNames(value) {
    const input = typeof value === "string" ? value.split(/\r?\n/) : Object.values(value || {});
    return [...new Set(input.map(x => String(x || "").normalize("NFKC").trim().replace(/\s+/gu," ")).filter(Boolean))];
  }
  function ballotPlan(d, candidates, allowExecutive) {
    const agenda = Object.values(d.agenda || {}).map(String);
    const auditorTitle = "انتخاب محافظ الحسابات";
    const isAuditor = x => /(?:انتخاب|اختيار|تعيين|اقتراح).*(?:محافظ|محافظي|محافظو) الحسابات/u.test(x);
    const isElection = x => /انتخاب.*(?:رئيس|رئاسة|المكتب التنفيذي)/u.test(x);
    const names = auditorNames(d.auditorCandidates);
    const items = [];
    const add = (title,kind,options=[],seats=1) => items.push({id:"A-"+(items.length+1),title,kind,executiveAllowed:allowExecutive(d.type,title),candidates:options,seats});
    let auditorAdded=false;
    for (const title of agenda) {
      if (d.type==="AGE" && isElection(title)) continue;
      if (isAuditor(title)) {
        if (!auditorAdded) {
          if(names.length<3||names.length>100||names.some(n=>n.length>180))throw Error("REP_AUDITOR_CANDIDATES_REQUIRED");
          add(title,"AUDITOR",names.map((name,i)=>({id:"AUD-"+(i+1),name})));auditorAdded=true;
        }
      } else add(title,"YES_NO_ABSTAIN");
    }
    if(names.length && !auditorAdded) {
      if(names.length<3||names.length>100||names.some(n=>n.length>180))throw Error("REP_AUDITOR_CANDIDATES_REQUIRED");
      add(auditorTitle,"AUDITOR",names.map((name,i)=>({id:"AUD-"+(i+1),name})));
    }
    if(d.type==="AGE"){
      const seats=Number(d.executiveSeats);
      if(!Number.isInteger(seats)||seats<1||seats>100)throw Error("REP_EXECUTIVE_SEATS_REQUIRED");
      const approved=Object.values(candidates||{}).filter(c=>c&&c.status==="APPROVED"&&c.dossierId===d.id);
      const options=group=>approved.filter(c=>candidateGroup(c)===group).map(c=>({id:String(c.id),name:String(c.name||"")}));
      const presidents=options("PRESIDENT"), executives=options("EXECUTIVE");
      if(!presidents.length||executives.length<seats||
          [...presidents,...executives].some(c=>!/^[A-Za-z0-9_-]{1,180}$/.test(c.id)||!c.name)||
          new Set([...presidents,...executives].map(c=>c.id)).size!==presidents.length+executives.length)throw Error("REP_ELECTION_CANDIDATES_REQUIRED");
      add("انتخاب رئيس الجمعية","PRESIDENT",presidents);
      add("انتخاب أعضاء المكتب التنفيذي","EXECUTIVE",executives,seats);
    }
    return items;
  }
  // Each runoff is limited to the tied/remaining candidates and remaining seats.
  function evaluateBallot(item, rounds, cap) {
    let pool=item.candidates.slice(), remaining=item.seats, elected=[], history=[];
    const validInt=x=>Number.isInteger(x)&&x>=0;
    if (!Array.isArray(rounds)||rounds.length<1||rounds.length>20) throw Error("REP_BALLOT_INVALID");
    for(const [index,r] of rounds.entries()){
      if(!remaining||!pool.length||!r||!validInt(r.ballotsCast)||!validInt(r.blank)||r.ballotsCast>cap||r.blank>r.ballotsCast)throw Error("REP_BALLOT_INVALID");
      const expressed=r.ballotsCast-r.blank, votes=Array.isArray(r.candidateVotes)?r.candidateVotes:[];
      if(votes.length!==pool.length||new Set(votes.map(v=>v.candidateId)).size!==pool.length||
        votes.some(v=>!pool.some(c=>c.id===v.candidateId)||!validInt(v.votes)||v.votes>expressed))throw Error("REP_BALLOT_INVALID");
      const sum=votes.reduce((n,v)=>n+v.votes,0);
      if(sum<expressed||sum>expressed*remaining)throw Error("REP_BALLOT_INVALID");
      const ranked=pool.map(c=>({...c,votes:votes.find(v=>v.candidateId===c.id).votes})).sort((a,b)=>b.votes-a.votes);
      const positive=ranked.filter(c=>c.votes>0);
      const cutoff=positive.length>=remaining?positive[remaining-1].votes:0;
      const secure=positive.filter(c=>c.votes>cutoff);
      const tied=ranked.filter(c=>c.votes===cutoff);
      const slots=remaining-secure.length;
      const winners=tied.length<=slots&&cutoff>0?[...secure,...tied]:secure;
      elected.push(...winners.map(({id,name})=>({id,name})));
      remaining-=winners.length;
      pool=remaining?(cutoff>0?tied.filter(c=>!winners.some(w=>w.id===c.id)):ranked.filter(c=>!winners.some(w=>w.id===c.id))):[];
      history.push({round:index+1,ballotsCast:r.ballotsCast,blank:r.blank,candidateVotes:ranked.map(c=>({candidateId:c.id,name:c.name,votes:c.votes})),elected:winners.map(c=>c.id),remainingSeats:remaining});
    }
    return {ballotId:item.id,title:item.title,kind:item.kind,seats:item.seats,executiveAllowed:item.executiveAllowed,eligibleVoterCount:cap,rounds:history,elected,remainingSeats:remaining,nextCandidates:pool.map(({id,name})=>({id,name})),resolved:remaining===0};
  }

// Identity v1. Preserve leading zeroes. Never infer a numeric ID or a century.
function idText_(value) {
  return typeof value==="string" ? value.trim().replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15)) : "";
}
function idNin_(value) {
  const n=idText_(value).replace(/[\s-]/g,"");
  return /^\d{15,18}$/.test(n) ? n : "";
}
// Only forward canonical encrypted fields. No decryption or image transfer on the bridge.
function repBox_(box){
  if(!box||box.v!==2||!["FULL","NIN"].includes(box.mode)||typeof box.salt!=="string"||typeof box.iv!=="string"||typeof box.data!=="string"||
    !/^[a-zA-Z0-9+/]{22}==$/.test(box.salt)||!/^[a-zA-Z0-9+/]{16}$/.test(box.iv)||
    !/^[a-zA-Z0-9+/]{44,2048}={0,2}$/.test(box.data)||box.data.length%4!==0)return null;
  return {v:2,mode:box.mode,salt:box.salt,iv:box.iv,data:box.data};
}
function repIdentityRows_(source) {
  const counts=new Map();
  const keys=source.map(m=>{
    const n=idNin_(m.nin);
    const tag=n?bridgeDigest_("ATDZ-NIN2|"+n):m.ninTag;
    if(typeof tag!=="string"||!/^[0-9a-f]{64}$/.test(tag))return "";
    counts.set(tag,(counts.get(tag)||0)+1);
    return tag;
  });
  return source.map((m,i)=>{
    const tag=keys[i];
    if(!tag||counts.get(tag)!==1||[m.cardNumber,m.documentNumber,m.birthDate,m.dateOfBirth,m.expiryDate,m.identityDigest].some(x=>x!=null&&x!==""))return null;
    if(m.identityBox==null)return idNin_(m.nin)&&!m.ninTag?{mode:"NIN",tag}:null;
    const box=repBox_(m.identityBox);
    return box&&tag===m.ninTag?{mode:box.mode,tag,box}:null;
  });
}
function repIdentityRef_(row,sessionId,token) {
  if(!row)return {mode:"UNAVAILABLE"};
  const msg="ATDZ-MATCH2|"+sessionId+"|"+row.mode+"|"+row.tag;
  const ref=Utilities.computeHmacSha256Signature(msg,token,Utilities.Charset.UTF_8)
    .map(x=>("0"+(x&255).toString(16)).slice(-2)).join("");
  return row.box?{mode:row.mode,ref,box:row.box}:{mode:row.mode,ref};
}
function repIdentityCheck_(){
  const identityBox={"v": 2, "mode": "FULL", "salt": "AQEBAQEBAQEBAQEBAQEBAQ==", "iv": "AgICAgICAgICAgIC", "data": "c6gXCQ2NtutvlENEr6sAEzmiCiXHajmkr8na+njqyQjB+wGTNNGcHeDgsInGOJ9Uz0GFL5M7NKFn5qDzaRocx6kcWOaXPXyZxxM0SWELSRGrkcTm7oP/dcVU/ovX/DPPrg=="};
  const row=repIdentityRows_([{ninTag:bridgeDigest_("ATDZ-NIN2|000000000000000001"),identityBox}])[0];
  const m=repIdentityRef_(row,"RS-TEST","a".repeat(64));
  return m.ref==="88b7493c6bf934fd3955d07698e8224eccc43e24dbb855dd8ef5b8350a168004"&&m.box.data===identityBox.data;
}
function repIdentitySnapshot_(d){
  return bridgeDigest_(JSON.stringify(repList_(d.members).map(m=>[m.nin,m.ninTag,m.identityBox?.v,m.identityBox?.mode,m.identityBox?.salt,m.identityBox?.iv,m.identityBox?.data,m.identityBox!=null,m.identityDigest,m.cardNumber,m.documentNumber,m.birthDate,m.dateOfBirth,m.expiryDate])));
}
function repAssignment_(ref, allowClosed) {
  if (!repIdOk_(ref.assocId) || !repIdOk_(ref.dossierId) || !repIdOk_(ref.repId) || !/^[0-9]{2}$/.test(ref.wilaya || "")) repFail_("REP_BAD_SCOPE");
  const doc = firebaseMailRecord_("associatech_dz_clubs/" + ref.assocId);
  const d = doc && repList_(doc.dossiers).find(x => x.id === ref.dossierId);
  if (!d || !d.time || d.appointmentConfirmed===false || !["AGO","AGEx","AGE"].includes(d.type) || !/^\d{4}-\d{2}-\d{2}$/.test(d.submittedAt||"") || doc.deleted || doc.wilaya !== ref.wilaya || d.wilaya !== ref.wilaya || d.assocId !== ref.assocId ||
      d.repId !== ref.repId || !d.repSession || d.repSession.repId !== ref.repId ||
      Number(d.repSession.round) !== Number(d.convocationRound || 1) ||
      !/^[a-f0-9]{64}$/.test(d.repSession.codeHash || "") || !(Date.parse(d.repSession.expiresAt) > Date.now()) ||
      !(allowClosed ? ["APPROVED","HELD","POSTPONED"].includes(d.status) : d.status === "APPROVED")) repFail_("REP_ASSIGNMENT_UNAVAILABLE");
  const gov = firebaseMailRecord_("associatech_dz_governance/wilaya_" + ref.wilaya);
  const nat = firebaseMailRecord_("associatech_dz_governance/national_summary");
  const rep = repList_(gov && gov.representatives).concat(repList_(nat && nat.representatives)).find(x => x.id === ref.repId && x.wilaya === ref.wilaya);
  if (!rep || rep.status !== "APPROVED") repFail_("REP_NOT_APPROVED");
  const settings = (nat && nat.settings) || {};
  const locked = d.type === "AGE" && settings.enforceAgeAppealLock !== false && repList_(doc.appeals).some(x => x.status === "PENDING" && x.appealType==="CANDIDACY" && x.assocId===d.assocId && x.dossierId===d.id && repList_(doc.candidates).some(c=>c.id===x.candidateId && c.dossierId===d.id && c.status==="REJECTED"));
  if (locked && !allowClosed) repFail_("REP_APPEAL_LOCKED");
  const members = repList_(d.members).map((m,i) => ({id:"M-"+(i+1),name:m.identityBox?"عضو":String(m.name||""),position:String(m.position||""),category:isRosterGuest(m)?"NON_VOTING":m.category||"GENERAL",paid:m.paid===true}));
  const attendanceFlags=repList_(d.members).map(m=>canAttend(m,d,settings));
  const numerator = Math.max(1,Number(settings.quorumNumerator)||2), denominator = Math.max(1,Number(settings.quorumDenominator)||3);
  const round = Number(d.convocationRound || 1);
  const bundle = {contractVersion:2,rulesVersion:REP_RULES_VERSION,sessionId:"RS-"+d.repSession.codeHash.slice(0,32),dossierId:d.id,assocId:d.assocId,wilaya:d.wilaya,
    assocName:d.assocName,repId:d.repId,repName:d.repName||rep.fullName||"",type:d.type,convocationRound:round,heldAt:d.submittedAt,time:d.time,place:d.place,
    status:d.status,members,agenda:ballotPlan(d,doc.candidates,(type,title)=>repExecutiveVoteAllowed_(type,title,settings)),
    approvedCandidates:repList_(doc.candidates).filter(x=>x.status==="APPROVED"&&x.dossierId===d.id).map(x=>({id:x.id,name:x.name,candidateGroup:candidateGroup(x)})),
    ageAppealLocked:locked,rules:{quorumNumerator:numerator,quorumDenominator:denominator,secondRoundMinPaidPresent:1,zeroEligibleFirstRound:"BLOCK",majority:"STRICT_HALF_EXPRESSED",allowLateAttendance:true,executiveVotePolicy:"PER_AGENDA_ITEM"},
    expiresAt:d.repSession.expiresAt,isDemo:false};
  bundle.proxyPolicy={allowed:settings.allowProxies===true,limit:Math.max(1,Math.floor(Number(settings.proxyLimit)||1)),canVote:settings.allowProxies===true&&(settings.proxyVoteTypes||[]).includes(d.type),allowExecutiveAgentVote:settings.allowProxies===true&&settings.allowExecutiveProxyVote===true};
  bundle.fiscalYear=String(d.fiscalYear||d.submittedAt.slice(0,4));
  bundle.fiscalPeriod=d.fiscalPeriod||"YEAR";
  bundle.assemblyNumber=d.assemblyNumber||"";
  bundle.reportCode="REP-"+bundle.sessionId.slice(3).toUpperCase();
  bundle.allowUnpaidAttendance=settings.allowUnpaidAttendance!==false && d.allowUnpaidAttendance!==false;
  bundle.members.forEach((m,i)=>{ if(!attendanceFlags[i]) m.attendanceAllowed=false; });
  const fingerprint = bridgeDigest_(JSON.stringify({members:bundle.members,agenda:bundle.agenda,candidates:bundle.approvedCandidates,rules:bundle.rules,fiscalYear:d.fiscalYear,fiscalPeriod:d.fiscalPeriod,heldAt:bundle.heldAt,time:bundle.time,place:bundle.place}));
  // Additive contract metadata, outside the assignment fingerprint for existing grants.
  bundle.sessionFlow={quorum:"FINAL_PAID_PRESENT",closeVoting:"LAST_ELIGIBLE_BALLOT",confirmEnd:"REPRESENTATIVE",notesRequired:false};
  return {d,rep,bundle,fingerprint,settings};
}
function repGrant_(p, allowClosed) {
  if (!/^[a-f0-9]{64}$/.test(p.grant || "") || !repIdOk_(p.deviceId)) repFail_("REP_GRANT_REQUIRED");
  const key = "REP_GRANT_" + bridgeDigest_(p.grant);
  const raw = PropertiesService.getScriptProperties().getProperty(key);
  if (!raw) repFail_("REP_GRANT_REQUIRED");
  const g = JSON.parse(raw);
  if (g.deviceId !== p.deviceId || !(Date.parse(g.expiresAt) > Date.now())) repFail_("REP_GRANT_EXPIRED");
  const a = repAssignment_(g,allowClosed);
  const owner=fieldState_(a.d);
  if((g.epoch||0)!==(owner.epoch||0) || (owner.deviceId && owner.deviceId!==g.deviceId))repFail_("REP_DEVICE_REVOKED");
  if (a.bundle.sessionId !== g.sessionId || a.fingerprint !== g.fingerprint || (g.identitySnapshot && g.identitySnapshot!==repIdentitySnapshot_(a.d)) || a.bundle.ageAppealLocked) repFail_("REP_SESSION_CHANGED");
  return {g,a};
}
function repBytes_(p) {
  if (!repIdOk_(p.fileId) || typeof p.fileName !== "string" || !p.fileName.trim() || p.fileName.length>180 ||
      !["application/pdf","image/jpeg","image/png","text/plain"].includes(p.mimeType) ||
      typeof p.dataBase64!=="string" || p.dataBase64.length>Math.ceil(700*1024/3)*4 ||
      p.dataBase64.length%4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(p.dataBase64)) repFail_("REP_FILE_INVALID");
  const bytes=Utilities.base64Decode(p.dataBase64);
  if (!bytes.length || bytes.length>700*1024) repFail_("REP_FILE_INVALID");
  return bytes;
}
function repUpload_(p,g,a) {
  const bytes=repBytes_(p);
  const scope={wilaya:g.wilaya,assocId:g.assocId};
  const fileId=g.sessionId+"-"+p.fileId;
  if(!repIdOk_(fileId))repFail_("REP_FILE_INVALID");
  const path="associatech_dz_files/"+fileId;
  const old=firebaseMailRecord_(path);
  const b64=Utilities.base64Encode(bytes), hash=bridgeDigest_(b64);
  if(old) {
    if(old.file?.contentDigest!==hash || old.file?.dossierId!==g.dossierId || old.file?.name!==p.fileName) repFail_("REP_FILE_CONFLICT");
    return {ok:true,fileId,driveId:old.file.driveId,url:old.file.driveUrl,mailSent:false,duplicate:true};
  }
  const folder=getOrCreateFolder_();
  let f=existingUpload_(folder,p.fileName,scope,fileId,false);
  if(f && Utilities.base64Encode(f.getBlob().getBytes())!==b64) repFail_("REP_FILE_CONFLICT");
  if(!f) {f=folder.createFile(Utilities.newBlob(bytes,p.mimeType,p.fileName));storeScope_(f,scope,fileId,false);}
  const now=new Date().toISOString();
  const meta={id:fileId,name:p.fileName,mime:p.mimeType,size:bytes.length,subject:"محضر أو مرفق ميداني",category:"محضر",fromUser:g.repId,fromRole:"REP",fromName:a.bundle.repName,
    dossierId:g.dossierId,sessionId:g.sessionId,assocId:g.assocId,wilaya:g.wilaya,toLabel:"المفتشية",source:"APP",status:"STORED",driveId:f.getId(),driveUrl:f.getUrl(),updatedAt:now,createdAt:now,contentDigest:hash};
  if(!repCreate_(path,{fileId,wilaya:g.wilaya,assocId:g.assocId,deleted:false,file:meta,updatedAt:now,rev:1,originDevice:g.deviceId,opId:fileId})) repFail_("REP_FILE_CONFLICT");
  return {ok:true,fileId,driveId:f.getId(),url:f.getUrl(),mailSent:false};
}
function repRouteDigest_(routing,a) {
  const route=routing.mode==="demo" ? routing.addresses.members : repList_(a.d.members).map(m=>String(m.email||"").trim().toLowerCase());
  return bridgeDigest_(JSON.stringify(route));
}
// One ticket for a whole ballot. This operation never receives individual choices.
function repCodeValid_(code,type) {
  if(typeof code!=="string")return false;
  if(/^VT-(?:[A-F0-9]{4}-){3}[A-F0-9]{4}$/.test(code))return true;
  const match=/^(AGO|AGX|AGE)-([A-Z0-9]{3})$/.exec(code);
  return !!match && match[1]===repSessionTypeCode_(type) && /[A-Z]/.test(match[2]) && /[0-9]/.test(match[2]);
}
function repReceipt_(p,g,a,routing) {
  if (p.mode !== routing.mode || p.sessionId !== g.sessionId || (g.receiptRoute && g.receiptRoute!==repRouteDigest_(routing,a))) repFail_("REP_RECEIPT_SCOPE");
  const allowed = ["action","operation","demoKey","portalAuth","grant","deviceId","mode","sessionId","memberId","voteCode"];
  if (Object.keys(p).some(k=>!allowed.includes(k)) || !repCodeValid_(p.voteCode,a.bundle.type)) repFail_("REP_RECEIPT_INVALID");
  const b=a.bundle, i=b.members.findIndex(m=>m.id===p.memberId), m=b.members[i];
  if (!m || !m.paid || m.category==="NON_VOTING" ||
      !b.agenda.some(x=>x.executiveAllowed || m.category!=="EXECUTIVE")) repFail_("REP_RECEIPT_INELIGIBLE");
  const source=repList_(a.d.members)[i];
  const target=routing.mode==="demo" ? routing.addresses.members : source.email;
  const email=normalizedBridgeAddresses_([String(target||"").trim()])[0];
  if (!email) repFail_("REP_RECEIPT_ADDRESS");
  if(routing.mode==="registered" && repList_(a.d.members).filter(row=>String(row.email||"").trim().toLowerCase()===email).length!==1)
    repFail_("REP_RECEIPT_SHARED_ADDRESS");
  const props=PropertiesService.getScriptProperties();
  const prefix="REP_RECEIPT_"+bridgeDigest_(g.sessionId).slice(0,24)+"_";
  // Separate opaque markers. No member -> vote code table, no mail body in storage.
  const codeKey=prefix+"C"+bridgeDigest_(p.voteCode), memberKey=prefix+"M"+bridgeDigest_(m.id);
  const sentCode=props.getProperty(codeKey), sentMember=props.getProperty(memberKey);
  if (sentCode && sentMember) return {ok:true,mailSent:true,duplicate:true};
  if (sentCode || sentMember) repFail_("REP_RECEIPT_CONFLICT");
  const report=firebaseMailRecord_("associatech_dz_field_reports/PV-"+g.sessionId);
  if (report && (report.documentKind!=="PV" || !repList_(report.attendanceSheet).some(x=>x.memberId===m.id&&x.signed) ||
      !repList_(report.voteCodesSheet).some(x=>x.voteCode===p.voteCode))) repFail_("REP_RECEIPT_SCOPE");
  const subject="[AssociaTech-DZ] إيصال التصويت الإلكتروني";
  const body=["إيصال التصويت الإلكتروني",String(b.assocName||"").replace(/[\r\n]/g," ").slice(0,160),
    "تاريخ الجمعية العامة "+b.heldAt, "رمز ورقة التصويت", p.voteCode,
    "احتفظ بهذا الرمز للتحقق من جميع اختياراتك في ملحق المحضر بعد اعتماده.",
    "لا تشارك الرمز مع أي شخص."].join("\n");
  let mailSent = false;
  try {
    officialSend_(email,subject,body,{},g.wilaya);
    mailSent = true;
  } catch (err) {
    console.warn("MailApp sendEmail failed: " + err.message);
    mailSent = false;
  }
  try { props.setProperties({[codeKey]:g.expiresAt,[memberKey]:g.expiresAt}); }
  catch (_) { return {ok:true,mailSent:mailSent,warning:"REP_RECEIPT_MARKER_FAILED"}; }
  return {ok:true,mailSent:mailSent};
}

// Only planned agenda values can enter the public, code-only minutes annex.
function repVoteSheet_(r,b,attendance,votes,elections) {
  if (r.voteCodesSheet===undefined) return undefined; // legacy client
  const sheet=r.voteCodesSheet, invalid=()=>repFail_("REP_VOTE_SHEET_INVALID");
  const eligible=attendance.filter(x=>x.signed&&x.paid&&x.category!=="NON_VOTING"&&(!x.byProxy||(x.proxyVoteAllowed&&b.agenda.some(i=>i.executiveAllowed||(x.category!=="EXECUTIVE"&&(x.proxyAgentCategory!=="EXECUTIVE"||x.proxyExecAllowed===true)))))&&b.agenda.some(i=>i.executiveAllowed||x.category!=="EXECUTIVE"));
  if (!Array.isArray(sheet) || sheet.length!==eligible.length || r.documentKind!=="PV") invalid();
  const codeSet=new Set(), plan=[], labels={yes:"نعم",no:"لا",abstain:"امتناع"};
  let n=0;
  for(const item of b.agenda){
    if(item.kind==="YES_NO_ABSTAIN"){
      const v=votes[n++];
      plan.push({key:item.id,title:item.title,left:{yes:v.yes,no:v.no,abstain:v.abstain}});
    } else {
      const election=elections.find(x=>x.ballotId===item.id);
      let seats=item.seats;
      for(const round of election.rounds){
        plan.push({key:item.id+"-R"+round.round,title:item.title+" (الدور "+round.round+")",seats,
          cast:round.ballotsCast,blank:round.blank,pool:new Map(round.candidateVotes.map(c=>[c.candidateId,{name:c.name,left:c.votes}]))});
        seats=round.remainingSeats;
      }
    }
  }
  const result=sheet.map(row=>{
    if(!row || !repCodeValid_(row.voteCode,b.type) || codeSet.has(row.voteCode) ||
       Object.keys(row).some(k=>!["voteCode","choices"].includes(k)) ||
       !row.choices || typeof row.choices!=="object" || Array.isArray(row.choices)) invalid();
    codeSet.add(row.voteCode);
    const choices={};
    let count=0;
    for(const x of plan){
      if(!Object.prototype.hasOwnProperty.call(row.choices,x.key)) continue;
      const value=row.choices[x.key];
      let label;
      if(x.left){
        if(typeof value!=="string"||!Object.prototype.hasOwnProperty.call(labels,value)||--x.left[value]<0)invalid();
        label=labels[value];
      }else{
        if(!Array.isArray(value)||value.length>x.seats||new Set(value).size!==value.length||--x.cast<0)invalid();
        if(!value.length&&--x.blank<0)invalid();
        label=value.map(id=>{
          const c=x.pool.get(id);
          if(!c||--c.left<0)invalid();
          return c.name;
        }).join("، ")||"بيضاء / ملغاة";
      }
      // Stable keys, even for repeated titles or forbidden Firebase key characters.
      choices[x.key]=x.title+" — "+label;
      count++;
    }
    if(!count||count!==Object.keys(row.choices).length)invalid();
    return {voteCode:row.voteCode,choices};
  });
  for(const x of plan){
    if(x.left ? Object.values(x.left).some(v=>v!==0) : x.cast||x.blank||Array.from(x.pool.values()).some(c=>c.left))invalid();
  }
  return result.sort((x,y)=>x.voteCode.localeCompare(y.voteCode));
}

function repDeliveryAck_(result,g,a,p){
  const id='PV-'+g.sessionId;
  const stored=firebaseMailRecord_('associatech_dz_field_reports/'+id);
  const expected=p.report.documentKind==='NO_QUORUM'?'POSTPONED':'HELD';
  if(!result.ok||result.reportId!==id||result.reportStatus!=='RECEIVED'||!stored||stored.deleted||stored.id!==id||
     stored.sessionId!==g.sessionId||stored.wilaya!==g.wilaya||stored.assocId!==g.assocId||stored.dossierId!==g.dossierId||
     stored.repId!==g.repId||stored.source!=='APP'||stored.documentKind!==p.report.documentKind||stored.dossierStatus!==expected||
     Number(stored.convocationRound)!==Number(a.bundle.convocationRound)||stored.contentDigest!==bridgeDigest_(JSON.stringify(p.report))||
     !['APPROVED',expected].includes(a.d.status))repFail_('REP_DELIVERY_PENDING');
  result.inspectionReceived=true;
  result.sessionId=g.sessionId;
  return result;
}
function repProxies_(report, bundle, attendance, refs) {
  const proxies=report.proxies || [];
  if(!Array.isArray(proxies))repFail_("REP_PROXY_INVALID");
  const principals=new Set(), counts=new Map(), images=new Set();
  const personal=new Set(attendance.filter(row=>row.signed).map(row=>row.memberId));
  const records=proxies.map(entry=>{
    const principal=attendance.find(row=>row.memberId===entry.principalId);
    const agent=attendance.find(row=>row.memberId===entry.agentId);
    if(!bundle.proxyPolicy.allowed || !principal || !agent || principal===agent ||
        !principal.paid || !agent.paid || principal.category==="NON_VOTING" || agent.category==="NON_VOTING" ||
        !principal.signed || !agent.signed || principals.has(principal.memberId) ||
        !["ACTIVE","CANCELLED_PERSONAL"].includes(entry.status) ||
        !refs.some(ref=>ref.fileId===entry.fileId) || images.has(entry.fileId))repFail_("REP_PROXY_INVALID");
    principals.add(principal.memberId);
    images.add(entry.fileId);
    if(entry.status==="ACTIVE"){
      personal.delete(principal.memberId);
      const count=(counts.get(agent.memberId)||0)+1;
      if(count>bundle.proxyPolicy.limit)repFail_("REP_PROXY_LIMIT");
      counts.set(agent.memberId,count);
    }
    return {principalId:principal.memberId,principalName:principal.name,agentId:agent.memberId,agentName:agent.name,status:entry.status,fileId:entry.fileId};
  });
  if(records.some(record=>!personal.has(record.agentId)))repFail_("REP_PROXY_INVALID");
  return records;
}
function repReport_(p,g,a) {
  const b=a.bundle,r=p.report||{}, reportId="PV-"+g.sessionId;
  if(r.rulesVersion!==REP_RULES_VERSION || r.sessionId!==g.sessionId || Number(r.convocationRound)!==b.convocationRound ||
      !["PV","NO_QUORUM"].includes(r.documentKind) || typeof (r.summary??"")!=="string" || (r.summary||"").length>12000) repFail_("REP_REPORT_INVALID");
  // Never store a biometric payload or an arbitrary attendance attachment in the report.
  if(/"(?:identityMatch|identityBox|identityDigest|expiryDate|ninTag|labelBox|nin|cardNumber|birthDate|dateOfBirth|documentNumber|photo|portrait|cardImage|faceImage|facePhoto|faceTemplate|faceEmbedding|biometrics?|dataBase64|imageBase64)"\s*:/i.test(JSON.stringify(r)))repFail_("REP_REPORT_INVALID");
  const submitted=repList_(r.attendanceSheet), wanted=new Set(submitted.filter(x=>x.signed===true).map(x=>x.memberId));
  if(submitted.some(x=>!b.members.some(m=>m.id===x.memberId)) || new Set(submitted.map(x=>x.memberId)).size!==submitted.length) repFail_("REP_ATTENDANCE_INVALID");
  const memberSources=repList_(a.d.members);
  const attendance=b.members.map((m,i)=>{
    const row=submitted.find(x=>x.memberId===m.id)||{};
    const source=memberSources[i];
    const label=source?.labelBox;
    const protectedName=label&&typeof label.iv==="string"&&typeof label.data==="string"&&label.data.length<=2048&&/^[a-f0-9]{64}$/.test(source.ninTag||"")?
      {labelBox:{iv:label.iv,data:label.data},ninTag:source.ninTag}:{};
    return {num:String(i+1),memberId:m.id,name:m.name,...protectedName,position:m.position,category:m.category,paid:m.paid,signed:wanted.has(m.id),
      arrivedAt:row.signed===true&&Number.isFinite(Date.parse(row.arrivedAt))?new Date(row.arrivedAt).toISOString():"",lateArrival:row.signed===true&&row.lateArrival===true};
  });
  if (attendance.some((row,i)=>row.signed && b.members[i].attendanceAllowed===false)) repFail_("REP_ATTENDANCE_FORBIDDEN");
  if (r.reportCode && r.reportCode!==b.reportCode)repFail_("REP_REPORT_INVALID");
  const present=attendance.filter(m=>m.signed&&m.paid&&m.category!=="NON_VOTING").length;
  const eligible=b.members.filter(m=>m.paid&&m.category!=="NON_VOTING").length;
  const q=b.convocationRound>=2?1:Math.max(1,Math.ceil(eligible*b.rules.quorumNumerator/b.rules.quorumDenominator));
  const openingPresent=attendance.filter(m=>m.signed&&m.paid&&m.category!=="NON_VOTING"&&!m.lateArrival).length;
  const met=present>=q;
  if((r.documentKind==="PV")!==met || (!met && !String(r.reason||"").trim())) repFail_("REP_QUORUM_INVALID");
  // submitFieldReport is the final confirmation, never a live progress update.
  if (r.sessionConfirmed===false || (met && r.votingClosed===false)) repFail_("REP_REPORT_NOT_FINAL");
  if (r.votingClosedAt!=null && (!met || typeof r.votingClosedAt!=="string" || !Number.isFinite(Date.parse(r.votingClosedAt)) ||
      attendance.some(m=>m.signed && m.arrivedAt && Date.parse(m.arrivedAt)>Date.parse(r.votingClosedAt)))) repFail_("REP_ATTENDANCE_INVALID");
  const refs=Object.values(r.attachmentRefs||{});
  if(refs.length>12 || refs.some(x=>!repIdOk_(x.fileId)||!x.fileId.startsWith(g.sessionId+"-"))) repFail_("REP_ATTACHMENT_INVALID");
  for(const x of refs){const f=firebaseMailRecord_("associatech_dz_files/"+x.fileId);if(!f||f.deleted||f.file?.sessionId!==g.sessionId||f.file?.driveId!==x.driveId)repFail_("REP_ATTACHMENT_INVALID");}
  const proxies=repProxies_(r,b,attendance,refs);
  const representedCount=proxies.filter(x=>x.status==="ACTIVE").length;
  for(const proxy of proxies){
    const row=attendance.find(x=>x.memberId===proxy.principalId);
    const agent=attendance.find(x=>x.memberId===proxy.agentId);
    if(proxy.status==="ACTIVE"){
      row.byProxy=true;
      row.proxyAgentId=agent.memberId;
      row.proxyAgentName=agent.name;
      row.proxyVoteAllowed=b.proxyPolicy.canVote;
      row.proxyAgentCategory=agent.category;
      row.proxyExecAllowed=b.proxyPolicy.allowExecutiveAgentVote===true;
    }else if(proxy.status==="CANCELLED_PERSONAL"){
      row.proxyCancelledPersonal=true;
    }
  }
  const normal=b.agenda.filter(x=>x.kind==="YES_NO_ABSTAIN");
  const ballots=b.agenda.filter(x=>x.kind!=="YES_NO_ABSTAIN");
  const votes=repList_(r.voteItems), elections=repList_(r.electionResults);
  if((!met&&(votes.length||elections.length)) || (met&&(votes.length!==normal.length||elections.length!==ballots.length)) ||
      votes.some((v,i)=>![v.yes,v.no,v.abstain].every(x=>Number.isInteger(x)&&x>=0)||v.yes+v.no+v.abstain<1||v.yes+v.no+v.abstain!==repAgendaEligible_(attendance,normal[i]))) repFail_("REP_VOTES_INVALID");
  const fees=votes.map((v,i)=>feeItem(normal[i].title)?feeValue(v.proposedFee ?? r.subscriptionFee):"");
  if (votes.some((v,i)=>feeItem(normal[i].title) && !fees[i] && (v.proposedFee!=null || r.reportCode))) repFail_("REP_FEE_INVALID");
  const electionResults=met?ballots.map(item=>{
    const matching=elections.filter(x=>x.ballotId===item.id);
    if(matching.length!==1)repFail_("REP_BALLOT_INVALID");
    const cap=repAgendaEligible_(attendance,item);
    const result=evaluateBallot(item,matching[0].rounds,cap);
    if(!cap || result.rounds.some(round=>round.ballotsCast!==cap))repFail_("REP_BALLOT_INVALID");
    if(!result.resolved)repFail_("REP_BALLOT_RUNOFF_REQUIRED");
    return result;
  }):[];
  const outcome=!met?"NO_QUORUM":votes.some(v=>v.no>v.yes)?"NO_CONFIDENCE":votes.some(v=>v.yes<=v.no)?"NO_MAJORITY":"APPROVED_BY_MAJORITY";
  const voteCodesSheet=repVoteSheet_(r,b,attendance,votes,electionResults);
  if(met){
    const prefix="REP_RECEIPT_"+bridgeDigest_(g.sessionId).slice(0,24)+"_C";
    const sent=Object.keys(PropertiesService.getScriptProperties().getProperties()).filter(k=>k.startsWith(prefix));
    const included=new Set((voteCodesSheet||[]).map(row=>prefix+bridgeDigest_(row.voteCode)));
    if(sent.some(k=>!included.has(k)))repFail_("REP_VOTE_SHEET_REQUIRED");
  }
  const digest=bridgeDigest_(JSON.stringify(r)), path="associatech_dz_field_reports/"+reportId;
  const old=firebaseMailRecord_(path);
  if(old){if(old.contentDigest!==digest)repFail_("REP_REPORT_CONFLICT");return {ok:true,reportId,reportCode:old.reportCode||reportId,reportStatus:"RECEIVED",duplicate:true};}
  if(a.d.status!=="APPROVED")repFail_("REP_SESSION_CLOSED");
  const now=new Date().toISOString();
  const secondDate=new Date(b.heldAt+"T12:00:00Z");secondDate.setUTCDate(secondDate.getUTCDate()+8);
  const report={id:reportId,sessionId:g.sessionId,dossierId:g.dossierId,assocId:g.assocId,wilaya:g.wilaya,assocName:b.assocName,repId:g.repId,repName:b.repName,type:b.type,
    ...(g.adminUser?{attendanceMode:"ADMIN_MANUAL",adminOperator:g.adminUser}:{}),
    ...(r.assistedEntry===true?{attendanceMode:'ASSISTED',confirmedByRep:true}:{}),
    documentKind:r.documentKind,convocationRound:b.convocationRound,rulesVersion:REP_RULES_VERSION,source:"APP",accredited:false,approvalStatus:"PENDING",dossierStatus:met?"HELD":"POSTPONED",
    heldAt:b.heldAt,place:b.place,startTime:String(r.startTime||b.time||"").slice(0,5),endTime:String(r.endTime||"").slice(0,5),fiscalYear:b.fiscalYear,
    fiscalPeriod:b.fiscalPeriod,assemblyNumber:b.assemblyNumber,reportCode:b.reportCode,
    carriedDocs:Object.values(r.carriedDocs||{}).filter(x=>typeof x==="string").map(x=>x.trim().slice(0,200)).filter(Boolean).slice(0,100),
    proxies,representedCount,personalPresentCount:Math.max(0,present-representedCount),cancelledProxyCount:proxies.filter(x=>x.status==="CANCELLED_PERSONAL").length,
    presentCount:present,openingPresentCount:openingPresent,totalVotingCount:eligible,quorumRequired:q,quorumMet:met,presentUnpaidCount:attendance.filter(m=>m.signed&&!m.paid&&m.category!=="NON_VOTING").length,
    presentNonVotingCount:attendance.filter(m=>m.signed&&m.category==="NON_VOTING").length,attendanceSheet:attendance,agenda:met?b.agenda.map(x=>x.title):[],voteItems:votes.map((v,i)=>({title:normal[i].title,yes:v.yes,no:v.no,abstain:v.abstain,
      ...(fees[i]?{proposedFee:fees[i]}:{}),
      executiveAllowed:normal[i].executiveAllowed,eligibleVoterCount:repAgendaEligible_(attendance,normal[i]),
      excludeExecNote:normal[i].executiveAllowed?"":"أعضاء المكتب التنفيذي مستثنون من التصويت وفق القاعدة المعتمدة لهذا البند."})),
    electionResults,
    execPresentCount:attendance.filter(m=>m.signed&&m.paid&&m.category==="EXECUTIVE").length,
    generalPresentCount:attendance.filter(m=>m.signed&&m.paid&&m.category==="GENERAL").length,
    totalMemberCount:b.members.filter(m=>m.category!=="NON_VOTING").length,
    openedBy:met?String(r.openedBy||"").trim().slice(0,180):"",
    discussedItems:repList_(r.discussedItems).filter(id=>b.agenda.some(item=>item.id===id)),auditorMode:["اختيار","تجديد الثقة"].includes(r.auditorMode)?r.auditorMode:"",auditorName:String(r.auditorName||"").slice(0,180),
    officialAttendees:repList_(r.officialAttendees).slice(0,100).map(x=>({name:String(x.name||"").slice(0,180),role:String(x.role||"").slice(0,180)})),directorRemarks:String(r.directorRemarks||"").slice(0,2000),
    outcome,summary:(r.summary||"").trim(),openingNote:String(r.openingNote||"").slice(0,2000),votingMethod:String(r.votingMethod||"").slice(0,100),subscriptionFee:fees.find((amount,i)=>amount&&votes[i].yes>votes[i].no)||"",presidentName:electionResults.find(x=>x.kind==="PRESIDENT")?.elected[0]?.name||String(r.presidentName||"").slice(0,200),reason:String(r.reason||"").slice(0,2000),attachmentRefs:refs,checkedDocs:[],updatedAt:now,submittedAt:now,rev:1,originDevice:g.deviceId,opId:reportId,contentDigest:digest};
  report.sessionConfirmed=true;
  if(met)report.votingClosed=true;
  if(r.votingClosedAt)report.votingClosedAt=new Date(r.votingClosedAt).toISOString();
  if(voteCodesSheet!==undefined)report.voteCodesSheet=voteCodesSheet;
  if(!met&&b.convocationRound===1) report.secondConvocationDate=secondDate.toISOString().slice(0,10);
  if(!repCreate_(path,report))repFail_("REP_REPORT_CONFLICT");
  return {ok:true,reportId,reportCode:report.reportCode,reportStatus:"RECEIVED",mailSent:false};
}
// Keep DEMO-1..6 identifiers stable for earlier Android builds. The selection is
// read-only and does not persist votes or bypass the assigned device or wilaya.
function repScenarios_() {
  const list=[
    ["AGO",1,false,"عادية","AGO","صوّت على التقريرين والاشتراكات والانخراطات"],
    ["AGEx",1,false,"استثنائية","AGEX","صوّت على الاستقالة وسحب الثقة"],
    ["AGE",1,false,"انتخابية","AGE","انتخب الرئيس والمكتب بشكل مستقل"],
    ["AGO",2,false,"الدعوة الثانية","SECOND","سجّل المصوت المسدد الوحيد"],
    ["AGE",1,true,"انتخابية مع طعن","APPEAL","يجب منع التصويت طالما الطعن معلق"],
    ["AGO",1,false,"نصاب غير مكتمل","NO_QUORUM","سجّل مصوتاً واحداً ثم أصدر محضر نقص النصاب"],
    ["AGE",1,false,"تعادل على الرئاسة","PRESIDENT_TIE","صوّت بالتساوي ثم أعد الاقتراع بين المتعادلين"],
    ["AGE",1,false,"تعادل عند آخر مقعد","EXECUTIVE_TIE","ثبّت الفائزين ثم أعد اقتراع المقاعد المتبقية"],
    ["AGO",1,false,"انتخاب محافظ الحسابات","AUDITOR","اختر واحداً من أربعة أسماء واختبر التعادل"],
    ["AGO",1,false,"انعدام الأعضاء المسددين","ZERO","يُمنع افتتاح التصويت"],
    ["AGO",1,false,"استثناء أعضاء المكتب","ELIGIBLE","تحقق من الأهلية حسب البند دون تغيير النصاب"],
    ["AGEx",1,false,"حضور متأخر أثناء التصويت","LATE","سجّل المتأخر قبل آخر صوت، ثم تحقق من الإغلاق التلقائي ومنع التصويت بعده"],
    ["AGO",1,false,"محضر ميداني وتمرير للمفتشية","REVIEW","راجع المحضر والمرفق؛ اختبار دائم منفصل"],
    ["AGO",1,false,"انقطاع الشبكة وإعادة المحاولة","OFFLINE","افصل الشبكة ثم اختبر الطابور والاسترجاع"],
    ["AGE",1,false,"تقييد الجهاز والهوية","DEVICE","تحقق فعلياً من البطاقة والوجه ورفض جهاز آخر"],
    ["AGEx",2,false,"الدورة الكاملة","LIFECYCLE","حضور وتصويت وإغلاق صريح وملف مؤقت"],
    ["AGO",1,false,"الدعوة الأولى: النصاب المكتمل","FIRST","سجّل حضوراً كافياً وقارن النصاب المحسوب"],
    ["AGEx",1,false,"أعضاء دون حق التصويت","NON_VOTING","اسمح بالحضور ولا تحسب غير المؤهلين في الاقتراع"]
  ];
  return list.map((x,i)=>({scenarioId:"DEMO-"+(i+1),type:x[0],convocationRound:x[1],ageAppealLocked:x[2],title:x[3],testCase:x[4],testInstruction:x[5]}));
}
function repDemoBundle_(p,g,a) {
  const sc=repScenarios_().find(x=>x.scenarioId===p.scenarioId);if(!sc)repFail_("REP_SCENARIO_UNKNOWN");
  const caseId=sc.testCase,seats=caseId==="EXECUTIVE_TIE"?2:3;
  const candidates=sc.type==="AGE"?[{id:"C-P1",name:"مترشح افتراضي 1",candidateGroup:"PRESIDENT"},{id:"C-P2",name:"مترشح افتراضي 2",candidateGroup:"PRESIDENT"},...Array.from({length:seats+2},(_,i)=>({id:"C-E"+i,name:"عضو مترشح "+(i+1),candidateGroup:"EXECUTIVE"}))].map(c=>({...c,status:"APPROVED",dossierId:"TEST-"+sc.scenarioId})):[];
  const agenda=sc.type==="AGE"?["انتخاب رئيس الجمعية","انتخاب أعضاء المكتب التنفيذي"]:sc.type==="AGEx"?["استقالة أعضاء المكتب التنفيذي","سحب الثقة من الرئيس"]:["التقرير الأدبي","التقرير المالي","مبلغ الاشتراك السنوي","قبول الانخراطات","قبول الاستقالات"];
  const d={id:"TEST-"+sc.scenarioId,type:sc.type,agenda,executiveSeats:seats,auditorCandidates:["AGO","AUDITOR"].includes(caseId)?Array.from({length:4},(_,i)=>"محافظ افتراضي "+(i+1)):[]};
  const members=Array.from({length:10},(_,i)=>({id:"M-"+(i+1),name:"عضو افتراضي "+(i+1),category:i===9?"NON_VOTING":i<2?"EXECUTIVE":"GENERAL",paid:caseId==="ZERO"?false:caseId==="SECOND"?i===2:i<8}));
  return Object.assign({},sc,{contractVersion:2,rulesVersion:REP_RULES_VERSION,sessionId:"TEST-"+g.sessionId+"-"+sc.scenarioId,assocId:"TEST-ASSOC",dossierId:d.id,wilaya:g.wilaya,repId:g.repId,
    assocName:"جمعية اصطناعية",heldAt:a.bundle.heldAt,place:"قاعة اختبار",status:"APPROVED",isDemo:true,rules:a.bundle.rules,sessionFlow:a.bundle.sessionFlow,members,
    agenda:ballotPlan(d,candidates,(type,title)=>repExecutiveVoteAllowed_(type,title,a.settings)),approvedCandidates:candidates.map(c=>({id:c.id,name:c.name,candidateGroup:c.candidateGroup}))});
}
// One bounded round-trip: temporary node and separate Drive folder, always cleanup in finally.
function repDemoRoundTrip_(p,g) {
  const bytes=repBytes_(p);
  if(!repIdOk_(p.runId)||!p.runId.startsWith("TEST-")||typeof p.report!=="object"||JSON.stringify(p.report).length>24000)repFail_("REP_TEST_INVALID");
  const id=g.sessionId+"-"+p.runId;if(!repIdOk_(id))repFail_("REP_TEST_INVALID");
  const path="associatech_dz/rep_test_runs/"+id;
  const record={reportJson:JSON.stringify(p.report),expiresAt:Date.now()+3600000};
  const props=PropertiesService.getScriptProperties();
  // Require owner-installed cleanup to cover interruption between create and finally.
  if(props.getProperty("REP_TEST_CLEANUP_ENABLED")!=="1")repFail_("REP_TEST_CLEANUP_REQUIRED");
  if(!repCreate_(path,record))repFail_("REP_TEST_CONFLICT");
  let f;
  try{
    const folders=DriveApp.getFoldersByName("AssociaTech-DZ-Rep-Tests");
    const folder=folders.hasNext()?folders.next():DriveApp.createFolder("AssociaTech-DZ-Rep-Tests");
    f=folder.createFile(Utilities.newBlob(bytes,p.mimeType,"ATDZ-TEST-"+id+"-"+p.fileName));
    f.setDescription(JSON.stringify({repTest:true,expiresAt:record.expiresAt}));
    const read=firebaseMailRecord_(path);
    const same=Utilities.base64Encode(f.getBlob().getBytes())===p.dataBase64 && read?.reportJson===record.reportJson;
    if(!same)repFail_("REP_TEST_MISMATCH");
    return {ok:true,runId:p.runId,reportReceived:true,fileVerified:true,temporary:true};
  }finally{
    try{if(f)f.setTrashed(true);}finally{repFetch_(path,{method:"delete"});}
  }
}
// Owner runs once in Apps Script editor, never exposed through doPost.
function installRepTestCleanup() {
  if(!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()==="cleanupRepTests")) ScriptApp.newTrigger("cleanupRepTests").timeBased().everyHours(1).create();
  PropertiesService.getScriptProperties().setProperty("REP_TEST_CLEANUP_ENABLED","1");
}
function cleanupRepTests(){
  const now=Date.now(), runs=firebaseMailRecord_("associatech_dz/rep_test_runs")||{};
  Object.keys(runs).forEach(k=>{if(repIdOk_(k)&&Number(runs[k]?.expiresAt)<now)repFetch_("associatech_dz/rep_test_runs/"+k,{method:"delete"});});
  const folders=DriveApp.getFoldersByName("AssociaTech-DZ-Rep-Tests");
  while(folders.hasNext()){const fs=folders.next().getFiles();while(fs.hasNext()){const f=fs.next();try{const d=JSON.parse(f.getDescription()||"{}");if(f.getName().startsWith("ATDZ-TEST-")&&(d.repTest&&d.expiresAt<now||f.getDateCreated().getTime()<now-7200000))f.setTrashed(true);}catch(e){}}}
  const props=PropertiesService.getScriptProperties(), all=props.getProperties();
  Object.keys(all).filter(k=>k.startsWith("REP_RECEIPT_")&&Date.parse(all[k])<=now).forEach(k=>props.deleteProperty(k));
  Object.keys(all).filter(k=>k.startsWith("REP_GRANT_")||k.startsWith("REP_DEVICE_")).forEach(k=>{try{if(Date.parse(JSON.parse(all[k]).expiresAt)<=now)props.deleteProperty(k);}catch(e){}});
}
function consumeRepBudget_(action) {
  const lock=LockService.getScriptLock();if(!lock.tryLock(5000))return false;
  try{
    const props=PropertiesService.getScriptProperties(), key="REP_MOBILE_BUDGET";
    const day=new Date().toISOString().slice(0,10), limits={upload:20,file:60,other:100,receipt:300,checkpoint:3000};
    let counters=JSON.parse(props.getProperty(key)||"{}");
    if(counters.day!==day)counters={day};
    const kind=["confirmReceipt","sessionStatus","syncCheckpoint","readCheckpoint","emergencySession","resumeSession"].includes(action)?"checkpoint":action==="sendVoteReceipt"?"receipt":action==="uploadRepAttachment"||action==="validateDemoDelivery"?"upload":action==="retrieveRepAttachment"?"file":"other";
    if(Number(counters[kind]||0)>=limits[kind])return false;
    counters[kind]=Number(counters[kind]||0)+1;props.setProperty(key,JSON.stringify(counters));return true;
  }finally{lock.releaseLock();}
}
function repCodeAccount_(p) {
  const code=typeof p.repCode==='string'?p.repCode.trim():'';
  const match=/^REP-(\d{2})-/i.exec(code);
  const w=match?match[1]:p.wilaya;
  if(!code || !/^\d{2}$/.test(w) || (p.wilaya && p.wilaya!==w))repFail_('REP_ACCOUNT_INVALID');
  const local=firebaseMailRecord_('associatech_dz_governance/wilaya_'+w);
  const national=firebaseMailRecord_('associatech_dz_governance/national_summary');
  const accounts=new Map();
  for(const r of repList_(local?.representatives).concat(repList_(national?.representatives))){
    if(r.wilaya===w && r.id && !accounts.has(r.id))accounts.set(r.id,r);
  }
  const rows=Array.from(accounts.values()).filter(r=>r.status==='APPROVED' && !r.deleted && r.active!==false && r.accessCode===code);
  if(rows.length!==1)repFail_('REP_ACCOUNT_INVALID');
  return rows[0];
}
function repAccountForAssignments_(p) {
  const r=repCodeAccount_(p), nin=idNin_(p.nin);
  if(!nin || nin!==idNin_(r.nin))repFail_('REP_ACCOUNT_INVALID');
  return r;
}

function repMyAssignments_(p, rep) {
  const archive=Object.values(firebaseMailRecord_("associatech_dz_field_reports")||{}).filter(r=>
    r.repId===rep.id && r.wilaya===rep.wilaya && !r.deleted && !r.adminOperator && r.documentKind!=="SESSION_PROGRESS");
  const assignments = [];
  for (const [assocId,doc] of Object.entries(firebaseMailRecord_("associatech_dz_clubs") || {})) {
    if (!doc || doc.deleted || doc.wilaya !== rep.wilaya) continue;
    for (const d of repList_(doc.dossiers)) {
      const session = d.repSession;
      if (!d.submittedAt || !d.time || d.appointmentConfirmed===false || d.deleted || d.status !== "APPROVED" || d.assocId !== assocId || d.wilaya !== rep.wilaya ||
          d.repId !== rep.id || session?.repId !== rep.id ||
          Number(session.round) !== Number(d.convocationRound || 1) || !(Date.parse(session.expiresAt) > Date.now())) continue;
      if(archive.some(r=>r.sessionId==="RS-"+String(session.codeHash).slice(0,32)))continue;
      const s=fieldState_(d);
      if(s.terminal || s.closedSession===s.sessionId || ((!s.phase || s.phase==="RESERVED") && fieldDue_(d)))continue;
      assignments.push({phase:s.phase||"READY",revision:s.revision||0,epoch:s.epoch||0,lastSyncAt:s.lastSyncAt||"",
        transferRequired:!!s.deviceId && s.deviceId!==p.deviceId,canTransfer:!!s.deviceId && (!!s.cache || !!s.modern) && !s.paused && !s.adminOwner,
        assocId,dossierId:d.id,assocName:d.assocName,type:d.type,date:d.submittedAt,time:d.time,
        issuedAt:session.issuedAt || "",round:session.round});
    }
  }
  return jsonOut_({ok:true,assignments,archive:archive.map(r=>({assocName:r.assocName,type:r.type,date:r.heldAt,kind:r.documentKind}))});
}

function repControlKey_(r) {
  return "REP_SESSION_CONTROL_"+bridgeDigest_(JSON.stringify([r.assocId,r.dossierId,Number(r.round)]));
}
function repControl_(r) {
  return JSON.parse(PropertiesService.getScriptProperties().getProperty(repControlKey_(r)) || "{}");
}
// Called inside the script lock for starts, management changes and grant checks.
function repClaimDevice_(g,round) {
  const ref={assocId:g.assocId,dossierId:g.dossierId,round};
  const state=repControl_(ref), props=PropertiesService.getScriptProperties();
  if(state.closedSession===g.sessionId)repFail_('REP_SESSION_CLOSED');
  if(state.paused)repFail_("REP_SESSION_PAUSED");
  if(!state.deviceId){
    const prior=props.getProperty("REP_DEVICE_"+g.sessionId);
    if(prior)state.deviceId=JSON.parse(prior).deviceId;
    else {
      // Earlier releases could issue multiple grants. Keep the first recorded owner
      // when unambiguous, and stop instead of choosing between conflicting drafts.
      const owners=new Set();
      for(const [k,v] of Object.entries(props.getProperties())){
        if(!k.startsWith("REP_GRANT_"))continue;
        const x=JSON.parse(v);
        if(x.sessionId===g.sessionId && x.assocId===g.assocId && x.dossierId===g.dossierId && Date.parse(x.expiresAt)>Date.now())owners.add(x.deviceId);
      }
      if(owners.size>1)repFail_("REP_DEVICE_CONFLICT");
      state.deviceId=Array.from(owners)[0] || g.deviceId;
    }
    props.setProperty(repControlKey_(ref),JSON.stringify(state));
  }
  if(state.deviceId!==g.deviceId)repFail_("REP_DEVICE_BOUND");
}
function repAdminSessions_(p) {
  const auth=p.portalAuth;
  if(auth?.role!=="ADMIN-ALL" || staticBridgeRequest_({action:"authorize",portalAuth:auth}).action!=="authorize")repFail_("REP_ADMIN_REQUIRED");
  const rows=[];
  for(const [assocId,doc] of Object.entries(firebaseMailRecord_("associatech_dz_clubs") || {})){
    if(!doc || doc.deleted)continue;
    for(const d of repList_(doc.dossiers)){
      if(d.deleted || !d.repSession || d.status!=="APPROVED")continue;
      const row={assocId,dossierId:d.id,round:Number(d.convocationRound||1),name:d.assocName,date:d.submittedAt,time:d.time,place:d.place,rep:d.repName};
      const state=repControl_(row);
      if(p.operation==="setSessionPaused" && assocId===p.assocId && d.id===p.dossierId && row.round===p.round){
        if(typeof p.paused!=="boolean")repFail_("REP_PAYLOAD_REJECTED");
        state.paused=p.paused;
        PropertiesService.getScriptProperties().setProperty(repControlKey_(row),JSON.stringify(state));
        return jsonOut_({ok:true});
      }
      rows.push(Object.assign(row,{paused:!!state.paused,started:!!state.deviceId}));
    }
  }
  if(p.operation==="setSessionPaused")repFail_("REP_ASSIGNMENT_UNAVAILABLE");
  return jsonOut_({ok:true,sessions:rows});
}
function repMobile_(p) {
  try{
    const routing=noticeRouting_(), action=p.operation;
    if(!["confirmReceipt","syncCheckpoint","readCheckpoint","sessionStatus","resumeSession","emergencySession","transferSession","reportNotHeld","confirmSessionEnd","adminSessions","setSessionPaused","checkRepCode","listMyAssignments","startMyAssignment","sendVoteReceipt","uploadRepAttachment","retrieveRepAttachment","submitFieldReport","registerFcmToken"].includes(action))repFail_("REP_OPERATION_FORBIDDEN");
    if(!consumeRepBudget_(action))repFail_("DEMO_DAILY_LIMIT");
    return withScriptLock_(function(){
      try{
        if(routing.mode!==noticeRouting_().mode)repFail_("REP_RECEIPT_SCOPE");
        if(action==="registerFcmToken"){
          const rep=repAccountForAssignments_(p);
          return jsonOut_(fcmRegisterToken_({token:p.token,role:"REP",wilaya:rep.wilaya,repId:rep.id,deviceId:p.deviceId||""}));
        }
        if(["adminSessions","setSessionPaused"].includes(action))return repAdminSessions_(p);
        if(action==="reportNotHeld"){
          const rep=repAccountForAssignments_(p);
          const a=repAssignment_(Object.assign({},p,{repId:rep.id,wilaya:rep.wilaya}),false);
          const s=fieldState_(a.d);
          if(s.deviceId && s.phase!=="RESERVED")repFail_("REP_SESSION_ALREADY_STARTED");
          if(!s.terminal)fieldExpire_(a.d,s);
          if(s.phase!=="NOT_HELD")repFail_("REP_NOT_HELD_INVALID");
          return jsonOut_({ok:true,phase:s.phase});
        }
        if(action==="checkRepCode"){
          const r=repCodeAccount_(p);
          return jsonOut_({ok:true,wilaya:r.wilaya,id:r.id});
        }
        const transfer=action==="transferSession";
        const accountStart = action === "startMyAssignment" || transfer;
        if (action === "listMyAssignments" || accountStart) {
          const account = repAccountForAssignments_(p);
          if (!accountStart) return repMyAssignments_(p,account);
          if(!repIdOk_(p.deviceId))repFail_("REP_BAD_SCOPE");
          p = Object.assign({},p,{repId:account.id,wilaya:account.wilaya,repCode:account.accessCode});
        }
        const adminStart = false;
        if(accountStart){
          const a=repAssignment_(p,false);
          if(a.d.deleted || (a.d.repSession.issuedAt || "")!==p.issuedAt || (adminStart ? a.bundle.convocationRound!==p.round : a.rep.accessCode!==p.repCode))repFail_("REP_SESSION_CHANGED");
          const props=PropertiesService.getScriptProperties();
          const key="REP_DEVICE_ACCOUNT_"+bridgeDigest_(JSON.stringify([p.deviceId,p.assocId,p.dossierId,a.bundle.sessionId,p.repId]));
          if(firebaseMailRecord_("associatech_dz_field_reports/NH-"+a.bundle.sessionId) || firebaseMailRecord_("associatech_dz_field_reports/PV-"+a.bundle.sessionId))repFail_("REP_SESSION_CLOSED");
          const s=fieldState_(a.d);
          if(s.pendingPublish){fieldPublish_(a.d,s);delete s.pendingPublish;fieldWrite_(a.d,s);}
          if(s.paused)repFail_("REP_SESSION_PAUSED");
          if(s.terminal || s.closedSession===s.sessionId || fieldExpire_(a.d,s))repFail_("REP_SESSION_CLOSED");
          if(!s.deviceId && Date.now()<fieldTime_(a.d)-3600000)repFail_("REP_SESSION_TOO_EARLY");
          const retry=transfer && s.deviceId===p.deviceId && s.transferId===p.requestId && !!s.transferId;
          if(transfer && !retry){
            if(!s.deviceId || s.deviceId===p.deviceId || s.adminOwner || !repIdOk_(p.requestId) ||
              p.epoch!==(s.epoch||0) || p.revision!==(s.revision||0) || p.confirmTransfer!==true)
              repFail_("REP_CHECKPOINT_CONFLICT");
            if(!s.cache && !s.modern)repFail_("REP_NO_CHECKPOINT");
            if(s.fingerprint!==a.fingerprint || s.identity!==repIdentitySnapshot_(a.d))repFail_("REP_SESSION_CHANGED");
            fieldLoad_(s);
            s.epoch=(s.epoch||0)+1;s.transfers=(s.transfers||0)+1;
            s.transferId=p.requestId;s.deviceId=p.deviceId;
          }else if(s.deviceId && s.deviceId!==p.deviceId)repFail_("REP_DEVICE_BOUND");
          if(s.modern && p.fieldVersion!==1)repFail_("REP_UPDATE_REQUIRED");
          if(s.deviceId && s.adminOwner!==undefined && !!s.adminOwner!==adminStart)repFail_("REP_DEVICE_BOUND");
          if(s.fingerprint && (s.fingerprint!==a.fingerprint || s.identity!==repIdentitySnapshot_(a.d)))repFail_("REP_SESSION_CHANGED");
          const previous=JSON.parse(props.getProperty(key)||"null");
          const token=(previous && (previous.epoch||0)===(s.epoch||0) ? previous.token : null) || bridgeDigest_(Utilities.getUuid()+Utilities.getUuid());
          const g={mode:routing.mode,receiptRoute:repRouteDigest_(routing,a),assocId:p.assocId,dossierId:p.dossierId,repId:p.repId,wilaya:p.wilaya,deviceId:p.deviceId,sessionId:a.bundle.sessionId,fingerprint:a.fingerprint,expiresAt:a.bundle.expiresAt};
          const roster=adminStart ? null : repOutboundRoster_(a,token);
          g.epoch=s.epoch||0;
          g.identitySnapshot=repIdentitySnapshot_(a.d);
          if(!s.deviceId){
            if(repControl_(fieldRef_(a.d)).sessionId!==s.sessionId && repControl_(fieldRef_(a.d)).sessionId)fieldWrite_(a.d,s);
            // Respect older device claims when upgrading an existing V3 session.
            repClaimDevice_(g,a.bundle.convocationRound);
            s.deviceId=g.deviceId;
          }
          s.fingerprint=g.fingerprint;s.identity=g.identitySnapshot;s.adminOwner=adminStart;
          if(p.fieldVersion===1 && !adminStart)s.modern=true;
          if(!s.phase){
            s.modern=p.fieldVersion===1 && !adminStart;
            s.phase=s.modern?"RESERVED":"RECEIVED";
            if(s.phase==="RECEIVED")s.receivedAt=new Date().toISOString();
          }
          const recovery=adminStart?null:fieldLoad_(s);
          if(!s.rev || transfer && !retry)fieldCommit_(a.d,s,transfer?"TRANSFER":"CLAIM");
          else fieldWrite_(a.d,s);
          props.setProperty(key,JSON.stringify({token,expiresAt:g.expiresAt,epoch:g.epoch}));
          a.bundle.identityMatchVersion=2;
          a.bundle.members=roster;
          a.bundle.field={version:1,phase:s.phase,revision:s.revision||0,epoch:g.epoch,lastSyncAt:s.lastSyncAt||"",snapshot:recovery};
          const grantKey="REP_GRANT_"+bridgeDigest_(token);
          const oldGrant=JSON.parse(props.getProperty(grantKey)||"null");
          if(oldGrant?.closureConfirmed && oldGrant.sessionId===g.sessionId)g.closureConfirmed=true;
          props.setProperty(grantKey,JSON.stringify(g));
          return jsonOut_({ok:true,grant:token,expiresAt:g.expiresAt,bundle:a.bundle,receiptMode:routing.mode,receiptVersion:1});
        }
        const {g,a}=repGrant_(p,["submitFieldReport","retrieveRepAttachment","sendVoteReceipt"].includes(action));
        if((g.mode||"demo")!==routing.mode)repFail_("REP_RECEIPT_SCOPE");
        const control=fieldRef_(a.d), s=fieldState_(a.d);
        if(s.pendingPublish){fieldPublish_(a.d,s);delete s.pendingPublish;fieldWrite_(a.d,s);}
        if(s.closedSession===g.sessionId){
          if(!["submitFieldReport","retrieveRepAttachment","sendVoteReceipt"].includes(action))repFail_("REP_SESSION_CLOSED");
        }else{
          if(s.phase==="RESERVED" && fieldExpire_(a.d,s))repFail_("REP_SESSION_CLOSED");
          if(s.terminal && !(action==="emergencySession" && s.lastId===p.requestId))repFail_("REP_SESSION_CLOSED");
          if(s.phase==="RESERVED" && !["confirmReceipt","sessionStatus","emergencySession"].includes(action))repFail_("REP_RECEIPT_REQUIRED");
          if(["confirmReceipt","syncCheckpoint","readCheckpoint","sessionStatus","resumeSession","emergencySession"].includes(action))
            return fieldLifecycle_(p,g,a,s);
          if(s.phase==="PAUSED")repFail_("REP_SESSION_PAUSED");
          repClaimDevice_(g,a.bundle.convocationRound);
        }
        if(action==="confirmSessionEnd"){
          if(g.adminUser || !p.repCode || p.repCode!==a.rep.accessCode)repFail_("REP_ACCOUNT_INVALID");
          if(a.rep.deleted || a.rep.active===false)repFail_('REP_ACCOUNT_INVALID');
          g.closureConfirmed=true;
          PropertiesService.getScriptProperties().setProperty("REP_GRANT_"+bridgeDigest_(p.grant),JSON.stringify(g));
          return jsonOut_({ok:true});
        }
        if(action==="sendVoteReceipt")return jsonOut_(repReceipt_(p,g,a,routing));
        if(action==="uploadRepAttachment")return jsonOut_(repUpload_(p,g,a));
        if(action==="submitFieldReport"){
          if(g.closureConfirmed!==true)repFail_('REP_CLOSURE_REQUIRED');
          const result=repDeliveryAck_(repReport_(p,g,a),g,a,p);
          if(result.ok){
            const state=repControl_(control);
            if(!state.deviceId || state.deviceId===g.deviceId){
              delete state.deviceId;
              state.closedSession=g.sessionId;
              state.phase="SUBMITTED";
              const cache=state.cache;delete state.cache;
              fieldWrite_(a.d,state);
              try{fieldDrop_(cache);}catch(_){/* Finalized sessions remain closed. */}
            }
          }
          return jsonOut_(result);
        }
        if(action==="retrieveRepAttachment"){
          if(!repIdOk_(p.fileId)||!p.fileId.startsWith(g.sessionId+"-"))repFail_("REP_FILE_FORBIDDEN");
          const rec=firebaseMailRecord_("associatech_dz_files/"+p.fileId);
          if(!rec||rec.deleted||rec.file?.sessionId!==g.sessionId)repFail_("REP_FILE_FORBIDDEN");
          return handleRead_({action:"file",id:rec.file.driveId,scope:{wilaya:g.wilaya,assocId:g.assocId},publicDemo:false});
        }
        repFail_("REP_OPERATION_FORBIDDEN");
      }catch(e){return jsonOut_({ok:false,error:/^REP_[A-Z0-9_]+$/.test(e.message)?e.message:"REP_OPERATION_FAILED"});}
    });
  }catch(e){return jsonOut_({ok:false,error:/^(REP_[A-Z0-9_]+|INVALID_DEMO_KEY|DEMO_DAILY_LIMIT)$/.test(e.message)?e.message:"REP_OPERATION_FAILED"});}
}

// Roster labels are released only to an assigned representative, never in a
// dashboard, a stored grant, a report, or the legacy assignment fingerprint.
function repLabelReader_(d) {
  const root=PropertiesService.getScriptProperties().getProperty("MEMBER_LABEL_ROOT_V2");
  if(!root)repFail_("REP_ROSTER_LABEL_UNAVAILABLE");
  const key=Utilities.computeHmacSha256Signature("ATDZ-LABEL2|"+d.wilaya+"|"+d.assocId,root,Utilities.Charset.UTF_8);
  const sj=repDisplayCodec_();
  const bits=bytes=>sj.codec.bytes.toBits(Array.from(bytes,b=>b&255));
  const aes=new sj.cipher.aes(bits(key));
  return function(box,tag){
    try{
      if(!box||typeof box.iv!=="string"||!/^[A-Za-z0-9+/]{16}$/.test(box.iv)||
         typeof box.data!=="string"||box.data.length>2048||box.data.length%4||
         !/^[A-Za-z0-9+/]+={0,2}$/.test(box.data))throw Error();
      const data=Utilities.base64Decode(box.data);
      if(data.length<=16)throw Error();
      const aad=Utilities.newBlob("ATDZ-NAME2|"+d.assocId+"|"+tag).getBytes();
      const plain=sj.mode.gcm.decrypt(aes,bits(data),bits(Utilities.base64Decode(box.iv)),bits(aad),128);
      const bytes=sj.codec.bytes.fromBits(plain).map(b=>b>127?b-256:b);
      return Utilities.newBlob(bytes).getDataAsString("UTF-8");
    }catch(e){repFail_("REP_ROSTER_LABEL_INVALID");}
  };
}

function repOutboundRoster_(a,token) {
  const d=a.d, b=a.bundle;
  const source=repList_(d.members), rows=repIdentityRows_(source);
  if(!source.length || source.length!==b.members.length || source.length!==Object.keys(d.members).length ||
     b.assocId!==d.assocId || b.wilaya!==d.wilaya || b.repId!==a.rep.id ||
     !token || !b.sessionId)repFail_("REP_ROSTER_INVALID");
  let readLabel;
  const ids=new Set();
  return b.members.map((target,i)=>{
    const m=source[i], row=rows[i];
    if(target.id!=="M-"+(i+1) || typeof m.paid!=="boolean" || m.paid!==target.paid ||
       target.category!==(isRosterGuest(m)?"NON_VOTING":m.category||"GENERAL") || (m.mailId && ids.has(m.mailId)))
      repFail_("REP_ROSTER_INVALID");
    if(m.mailId)ids.add(m.mailId);
    if(!row)repFail_("REP_ROSTER_IDENTITY_INVALID");
    let name=m.name;
    if(m.labelBox!=null){
      if(!m.identityBox || !m.ninTag)repFail_("REP_ROSTER_LABEL_INVALID");
      if(!readLabel)readLabel=repLabelReader_(d);
      name=readLabel(m.labelBox,row.tag);
    }
    if(typeof name!=="string" || !name.trim() || name.trim()==="عضو" ||
       name.length>200 || /[\u0000-\u001f\u007f\ufffd]/.test(name))repFail_("REP_ROSTER_LABEL_INVALID");
    const identityMatch=repIdentityRef_(row,b.sessionId,token);
    if(identityMatch.mode!==row.mode||!/^[0-9a-f]{64}$/.test(identityMatch.ref))repFail_("REP_ROSTER_IDENTITY_INVALID");
    return Object.assign({},target,{name:name.trim(),identityMatch});
  });
}

// SJCL 1.0.8, https://github.com/bitwiseshiftleft/sjcl/tree/1.0.8/core
// BSD-2-Clause. Vendored locally for the Apps Script V8 runtime (no external services).
/*
SJCL is open. You can use, modify and redistribute it under a BSD
license or under the GNU GPL, version 2.0.

---------------------------------------------------------------------

http://opensource.org/licenses/BSD-2-Clause

Copyright (c) 2009-2015, Emily Stark, Mike Hamburg and Dan Boneh at
Stanford University. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

1. Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright
notice, this list of conditions and the following disclaimer in the
documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS
IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED
TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A
PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED
TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
*/
function repDisplayCodec_(){
  const sjcl={cipher:{},mode:{},codec:{},exception:{invalid:Error,corrupt:Error}};
// core/bitArray.js
/** @fileOverview Arrays of bits, encoded as arrays of Numbers.
 *
 * @author Emily Stark
 * @author Mike Hamburg
 * @author Dan Boneh
 */

/**
 * Arrays of bits, encoded as arrays of Numbers.
 * @namespace
 * @description
 * <p>
 * These objects are the currency accepted by SJCL's crypto functions.
 * </p>
 *
 * <p>
 * Most of our crypto primitives operate on arrays of 4-byte words internally,
 * but many of them can take arguments that are not a multiple of 4 bytes.
 * This library encodes arrays of bits (whose size need not be a multiple of 8
 * bits) as arrays of 32-bit words.  The bits are packed, big-endian, into an
 * array of words, 32 bits at a time.  Since the words are double-precision
 * floating point numbers, they fit some extra data.  We use this (in a private,
 * possibly-changing manner) to encode the number of bits actually  present
 * in the last word of the array.
 * </p>
 *
 * <p>
 * Because bitwise ops clear this out-of-band data, these arrays can be passed
 * to ciphers like AES which want arrays of words.
 * </p>
 */
sjcl.bitArray = {
  /**
   * Array slices in units of bits.
   * @param {bitArray} a The array to slice.
   * @param {Number} bstart The offset to the start of the slice, in bits.
   * @param {Number} bend The offset to the end of the slice, in bits.  If this is undefined,
   * slice until the end of the array.
   * @return {bitArray} The requested slice.
   */
  bitSlice: function (a, bstart, bend) {
    a = sjcl.bitArray._shiftRight(a.slice(bstart/32), 32 - (bstart & 31)).slice(1);
    return (bend === undefined) ? a : sjcl.bitArray.clamp(a, bend-bstart);
  },

  /**
   * Extract a number packed into a bit array.
   * @param {bitArray} a The array to slice.
   * @param {Number} bstart The offset to the start of the slice, in bits.
   * @param {Number} blength The length of the number to extract.
   * @return {Number} The requested slice.
   */
  extract: function(a, bstart, blength) {
    // FIXME: this Math.floor is not necessary at all, but for some reason
    // seems to suppress a bug in the Chromium JIT.
    var x, sh = Math.floor((-bstart-blength) & 31);
    if ((bstart + blength - 1 ^ bstart) & -32) {
      // it crosses a boundary
      x = (a[bstart/32|0] << (32 - sh)) ^ (a[bstart/32+1|0] >>> sh);
    } else {
      // within a single word
      x = a[bstart/32|0] >>> sh;
    }
    return x & ((1<<blength) - 1);
  },

  /**
   * Concatenate two bit arrays.
   * @param {bitArray} a1 The first array.
   * @param {bitArray} a2 The second array.
   * @return {bitArray} The concatenation of a1 and a2.
   */
  concat: function (a1, a2) {
    if (a1.length === 0 || a2.length === 0) {
      return a1.concat(a2);
    }
    
    var last = a1[a1.length-1], shift = sjcl.bitArray.getPartial(last);
    if (shift === 32) {
      return a1.concat(a2);
    } else {
      return sjcl.bitArray._shiftRight(a2, shift, last|0, a1.slice(0,a1.length-1));
    }
  },

  /**
   * Find the length of an array of bits.
   * @param {bitArray} a The array.
   * @return {Number} The length of a, in bits.
   */
  bitLength: function (a) {
    var l = a.length, x;
    if (l === 0) { return 0; }
    x = a[l - 1];
    return (l-1) * 32 + sjcl.bitArray.getPartial(x);
  },

  /**
   * Truncate an array.
   * @param {bitArray} a The array.
   * @param {Number} len The length to truncate to, in bits.
   * @return {bitArray} A new array, truncated to len bits.
   */
  clamp: function (a, len) {
    if (a.length * 32 < len) { return a; }
    a = a.slice(0, Math.ceil(len / 32));
    var l = a.length;
    len = len & 31;
    if (l > 0 && len) {
      a[l-1] = sjcl.bitArray.partial(len, a[l-1] & 0x80000000 >> (len-1), 1);
    }
    return a;
  },

  /**
   * Make a partial word for a bit array.
   * @param {Number} len The number of bits in the word.
   * @param {Number} x The bits.
   * @param {Number} [_end=0] Pass 1 if x has already been shifted to the high side.
   * @return {Number} The partial word.
   */
  partial: function (len, x, _end) {
    if (len === 32) { return x; }
    return (_end ? x|0 : x << (32-len)) + len * 0x10000000000;
  },

  /**
   * Get the number of bits used by a partial word.
   * @param {Number} x The partial word.
   * @return {Number} The number of bits used by the partial word.
   */
  getPartial: function (x) {
    return Math.round(x/0x10000000000) || 32;
  },

  /**
   * Compare two arrays for equality in a predictable amount of time.
   * @param {bitArray} a The first array.
   * @param {bitArray} b The second array.
   * @return {boolean} true if a == b; false otherwise.
   */
  equal: function (a, b) {
    if (sjcl.bitArray.bitLength(a) !== sjcl.bitArray.bitLength(b)) {
      return false;
    }
    var x = 0, i;
    for (i=0; i<a.length; i++) {
      x |= a[i]^b[i];
    }
    return (x === 0);
  },

  /** Shift an array right.
   * @param {bitArray} a The array to shift.
   * @param {Number} shift The number of bits to shift.
   * @param {Number} [carry=0] A byte to carry in
   * @param {bitArray} [out=[]] An array to prepend to the output.
   * @private
   */
  _shiftRight: function (a, shift, carry, out) {
    var i, last2=0, shift2;
    if (out === undefined) { out = []; }
    
    for (; shift >= 32; shift -= 32) {
      out.push(carry);
      carry = 0;
    }
    if (shift === 0) {
      return out.concat(a);
    }
    
    for (i=0; i<a.length; i++) {
      out.push(carry | a[i]>>>shift);
      carry = a[i] << (32-shift);
    }
    last2 = a.length ? a[a.length-1] : 0;
    shift2 = sjcl.bitArray.getPartial(last2);
    out.push(sjcl.bitArray.partial(shift+shift2 & 31, (shift + shift2 > 32) ? carry : out.pop(),1));
    return out;
  },
  
  /** xor a block of 4 words together.
   * @private
   */
  _xor4: function(x,y) {
    return [x[0]^y[0],x[1]^y[1],x[2]^y[2],x[3]^y[3]];
  },

  /** byteswap a word array inplace.
   * (does not handle partial words)
   * @param {sjcl.bitArray} a word array
   * @return {sjcl.bitArray} byteswapped array
   */
  byteswapM: function(a) {
    var i, v, m = 0xff00;
    for (i = 0; i < a.length; ++i) {
      v = a[i];
      a[i] = (v >>> 24) | ((v >>> 8) & m) | ((v & m) << 8) | (v << 24);
    }
    return a;
  }
};
// core/codecBytes.js
/** @fileOverview Bit array codec implementations.
 *
 * @author Emily Stark
 * @author Mike Hamburg
 * @author Dan Boneh
 */

/**
 * Arrays of bytes
 * @namespace
 */
sjcl.codec.bytes = {
  /** Convert from a bitArray to an array of bytes. */
  fromBits: function (arr) {
    var out = [], bl = sjcl.bitArray.bitLength(arr), i, tmp;
    for (i=0; i<bl/8; i++) {
      if ((i&3) === 0) {
        tmp = arr[i/4];
      }
      out.push(tmp >>> 24);
      tmp <<= 8;
    }
    return out;
  },
  /** Convert from an array of bytes to a bitArray. */
  toBits: function (bytes) {
    var out = [], i, tmp=0;
    for (i=0; i<bytes.length; i++) {
      tmp = tmp << 8 | bytes[i];
      if ((i&3) === 3) {
        out.push(tmp);
        tmp = 0;
      }
    }
    if (i&3) {
      out.push(sjcl.bitArray.partial(8*(i&3), tmp));
    }
    return out;
  }
};
// core/aes.js
/** @fileOverview Low-level AES implementation.
 *
 * This file contains a low-level implementation of AES, optimized for
 * size and for efficiency on several browsers.  It is based on
 * OpenSSL's aes_core.c, a public-domain implementation by Vincent
 * Rijmen, Antoon Bosselaers and Paulo Barreto.
 *
 * An older version of this implementation is available in the public
 * domain, but this one is (c) Emily Stark, Mike Hamburg, Dan Boneh,
 * Stanford University 2008-2010 and BSD-licensed for liability
 * reasons.
 *
 * @author Emily Stark
 * @author Mike Hamburg
 * @author Dan Boneh
 */

/**
 * Schedule out an AES key for both encryption and decryption.  This
 * is a low-level class.  Use a cipher mode to do bulk encryption.
 *
 * @constructor
 * @param {Array} key The key as an array of 4, 6 or 8 words.
 */
sjcl.cipher.aes = function (key) {
  if (!this._tables[0][0][0]) {
    this._precompute();
  }
  
  var i, j, tmp,
    encKey, decKey,
    sbox = this._tables[0][4], decTable = this._tables[1],
    keyLen = key.length, rcon = 1;
  
  if (keyLen !== 4 && keyLen !== 6 && keyLen !== 8) {
    throw new sjcl.exception.invalid("invalid aes key size");
  }
  
  this._key = [encKey = key.slice(0), decKey = []];
  
  // schedule encryption keys
  for (i = keyLen; i < 4 * keyLen + 28; i++) {
    tmp = encKey[i-1];
    
    // apply sbox
    if (i%keyLen === 0 || (keyLen === 8 && i%keyLen === 4)) {
      tmp = sbox[tmp>>>24]<<24 ^ sbox[tmp>>16&255]<<16 ^ sbox[tmp>>8&255]<<8 ^ sbox[tmp&255];
      
      // shift rows and add rcon
      if (i%keyLen === 0) {
        tmp = tmp<<8 ^ tmp>>>24 ^ rcon<<24;
        rcon = rcon<<1 ^ (rcon>>7)*283;
      }
    }
    
    encKey[i] = encKey[i-keyLen] ^ tmp;
  }
  
  // schedule decryption keys
  for (j = 0; i; j++, i--) {
    tmp = encKey[j&3 ? i : i - 4];
    if (i<=4 || j<4) {
      decKey[j] = tmp;
    } else {
      decKey[j] = decTable[0][sbox[tmp>>>24      ]] ^
                  decTable[1][sbox[tmp>>16  & 255]] ^
                  decTable[2][sbox[tmp>>8   & 255]] ^
                  decTable[3][sbox[tmp      & 255]];
    }
  }
};

sjcl.cipher.aes.prototype = {
  // public
  /* Something like this might appear here eventually
  name: "AES",
  blockSize: 4,
  keySizes: [4,6,8],
  */
  
  /**
   * Encrypt an array of 4 big-endian words.
   * @param {Array} data The plaintext.
   * @return {Array} The ciphertext.
   */
  encrypt:function (data) { return this._crypt(data,0); },
  
  /**
   * Decrypt an array of 4 big-endian words.
   * @param {Array} data The ciphertext.
   * @return {Array} The plaintext.
   */
  decrypt:function (data) { return this._crypt(data,1); },
  
  /**
   * The expanded S-box and inverse S-box tables.  These will be computed
   * on the client so that we don't have to send them down the wire.
   *
   * There are two tables, _tables[0] is for encryption and
   * _tables[1] is for decryption.
   *
   * The first 4 sub-tables are the expanded S-box with MixColumns.  The
   * last (_tables[01][4]) is the S-box itself.
   *
   * @private
   */
  _tables: [[[],[],[],[],[]],[[],[],[],[],[]]],

  /**
   * Expand the S-box tables.
   *
   * @private
   */
  _precompute: function () {
   var encTable = this._tables[0], decTable = this._tables[1],
       sbox = encTable[4], sboxInv = decTable[4],
       i, x, xInv, d=[], th=[], x2, x4, x8, s, tEnc, tDec;

    // Compute double and third tables
   for (i = 0; i < 256; i++) {
     th[( d[i] = i<<1 ^ (i>>7)*283 )^i]=i;
   }
   
   for (x = xInv = 0; !sbox[x]; x ^= x2 || 1, xInv = th[xInv] || 1) {
     // Compute sbox
     s = xInv ^ xInv<<1 ^ xInv<<2 ^ xInv<<3 ^ xInv<<4;
     s = s>>8 ^ s&255 ^ 99;
     sbox[x] = s;
     sboxInv[s] = x;
     
     // Compute MixColumns
     x8 = d[x4 = d[x2 = d[x]]];
     tDec = x8*0x1010101 ^ x4*0x10001 ^ x2*0x101 ^ x*0x1010100;
     tEnc = d[s]*0x101 ^ s*0x1010100;
     
     for (i = 0; i < 4; i++) {
       encTable[i][x] = tEnc = tEnc<<24 ^ tEnc>>>8;
       decTable[i][s] = tDec = tDec<<24 ^ tDec>>>8;
     }
   }
   
   // Compactify.  Considerable speedup on Firefox.
   for (i = 0; i < 5; i++) {
     encTable[i] = encTable[i].slice(0);
     decTable[i] = decTable[i].slice(0);
   }
  },
  
  /**
   * Encryption and decryption core.
   * @param {Array} input Four words to be encrypted or decrypted.
   * @param dir The direction, 0 for encrypt and 1 for decrypt.
   * @return {Array} The four encrypted or decrypted words.
   * @private
   */
  _crypt:function (input, dir) {
    if (input.length !== 4) {
      throw new sjcl.exception.invalid("invalid aes block size");
    }
    
    var key = this._key[dir],
        // state variables a,b,c,d are loaded with pre-whitened data
        a = input[0]           ^ key[0],
        b = input[dir ? 3 : 1] ^ key[1],
        c = input[2]           ^ key[2],
        d = input[dir ? 1 : 3] ^ key[3],
        a2, b2, c2,
        
        nInnerRounds = key.length/4 - 2,
        i,
        kIndex = 4,
        out = [0,0,0,0],
        table = this._tables[dir],
        
        // load up the tables
        t0    = table[0],
        t1    = table[1],
        t2    = table[2],
        t3    = table[3],
        sbox  = table[4];
 
    // Inner rounds.  Cribbed from OpenSSL.
    for (i = 0; i < nInnerRounds; i++) {
      a2 = t0[a>>>24] ^ t1[b>>16 & 255] ^ t2[c>>8 & 255] ^ t3[d & 255] ^ key[kIndex];
      b2 = t0[b>>>24] ^ t1[c>>16 & 255] ^ t2[d>>8 & 255] ^ t3[a & 255] ^ key[kIndex + 1];
      c2 = t0[c>>>24] ^ t1[d>>16 & 255] ^ t2[a>>8 & 255] ^ t3[b & 255] ^ key[kIndex + 2];
      d  = t0[d>>>24] ^ t1[a>>16 & 255] ^ t2[b>>8 & 255] ^ t3[c & 255] ^ key[kIndex + 3];
      kIndex += 4;
      a=a2; b=b2; c=c2;
    }
        
    // Last round.
    for (i = 0; i < 4; i++) {
      out[dir ? 3&-i : i] =
        sbox[a>>>24      ]<<24 ^ 
        sbox[b>>16  & 255]<<16 ^
        sbox[c>>8   & 255]<<8  ^
        sbox[d      & 255]     ^
        key[kIndex++];
      a2=a; a=b; b=c; c=d; d=a2;
    }
    
    return out;
  }
};
// core/gcm.js
/** @fileOverview GCM mode implementation.
 *
 * @author Juho Vähä-Herttua
 */

/**
 * Galois/Counter mode.
 * @namespace
 */ 
sjcl.mode.gcm = {
  /**
   * The name of the mode.
   * @constant
   */
  name: "gcm",
  
  /** Encrypt in GCM mode.
   * @static
   * @param {Object} prf The pseudorandom function.  It must have a block size of 16 bytes.
   * @param {bitArray} plaintext The plaintext data.
   * @param {bitArray} iv The initialization value.
   * @param {bitArray} [adata=[]] The authenticated data.
   * @param {Number} [tlen=128] The desired tag length, in bits.
   * @return {bitArray} The encrypted data, an array of bytes.
   */
  encrypt: function (prf, plaintext, iv, adata, tlen) {
    var out, data = plaintext.slice(0), w=sjcl.bitArray;
    tlen = tlen || 128;
    adata = adata || [];

    // encrypt and tag
    out = sjcl.mode.gcm._ctrMode(true, prf, data, adata, iv, tlen);

    return w.concat(out.data, out.tag);
  },
  
  /** Decrypt in GCM mode.
   * @static
   * @param {Object} prf The pseudorandom function.  It must have a block size of 16 bytes.
   * @param {bitArray} ciphertext The ciphertext data.
   * @param {bitArray} iv The initialization value.
   * @param {bitArray} [adata=[]] The authenticated data.
   * @param {Number} [tlen=128] The desired tag length, in bits.
   * @return {bitArray} The decrypted data.
   */
  decrypt: function (prf, ciphertext, iv, adata, tlen) {
    var out, data = ciphertext.slice(0), tag, w=sjcl.bitArray, l=w.bitLength(data);
    tlen = tlen || 128;
    adata = adata || [];

    // Slice tag out of data
    if (tlen <= l) {
      tag = w.bitSlice(data, l-tlen);
      data = w.bitSlice(data, 0, l-tlen);
    } else {
      tag = data;
      data = [];
    }

    // decrypt and tag
    out = sjcl.mode.gcm._ctrMode(false, prf, data, adata, iv, tlen);

    if (!w.equal(out.tag, tag)) {
      throw new sjcl.exception.corrupt("gcm: tag doesn't match");
    }
    return out.data;
  },

  /* Compute the galois multiplication of X and Y
   * @private
   */
  _galoisMultiply: function (x, y) {
    var i, j, xi, Zi, Vi, lsb_Vi, w=sjcl.bitArray, xor=w._xor4;

    Zi = [0,0,0,0];
    Vi = y.slice(0);

    // Block size is 128 bits, run 128 times to get Z_128
    for (i=0; i<128; i++) {
      xi = (x[Math.floor(i/32)] & (1 << (31-i%32))) !== 0;
      if (xi) {
        // Z_i+1 = Z_i ^ V_i
        Zi = xor(Zi, Vi);
      }

      // Store the value of LSB(V_i)
      lsb_Vi = (Vi[3] & 1) !== 0;

      // V_i+1 = V_i >> 1
      for (j=3; j>0; j--) {
        Vi[j] = (Vi[j] >>> 1) | ((Vi[j-1]&1) << 31);
      }
      Vi[0] = Vi[0] >>> 1;

      // If LSB(V_i) is 1, V_i+1 = (V_i >> 1) ^ R
      if (lsb_Vi) {
        Vi[0] = Vi[0] ^ (0xe1 << 24);
      }
    }
    return Zi;
  },

  _ghash: function(H, Y0, data) {
    var Yi, i, l = data.length;

    Yi = Y0.slice(0);
    for (i=0; i<l; i+=4) {
      Yi[0] ^= 0xffffffff&data[i];
      Yi[1] ^= 0xffffffff&data[i+1];
      Yi[2] ^= 0xffffffff&data[i+2];
      Yi[3] ^= 0xffffffff&data[i+3];
      Yi = sjcl.mode.gcm._galoisMultiply(Yi, H);
    }
    return Yi;
  },

  /** GCM CTR mode.
   * Encrypt or decrypt data and tag with the prf in GCM-style CTR mode.
   * @param {Boolean} encrypt True if encrypt, false if decrypt.
   * @param {Object} prf The PRF.
   * @param {bitArray} data The data to be encrypted or decrypted.
   * @param {bitArray} iv The initialization vector.
   * @param {bitArray} adata The associated data to be tagged.
   * @param {Number} tlen The length of the tag, in bits.
   */
  _ctrMode: function(encrypt, prf, data, adata, iv, tlen) {
    var H, J0, S0, enc, i, ctr, tag, last, l, bl, abl, ivbl, w=sjcl.bitArray;

    // Calculate data lengths
    l = data.length;
    bl = w.bitLength(data);
    abl = w.bitLength(adata);
    ivbl = w.bitLength(iv);

    // Calculate the parameters
    H = prf.encrypt([0,0,0,0]);
    if (ivbl === 96) {
      J0 = iv.slice(0);
      J0 = w.concat(J0, [1]);
    } else {
      J0 = sjcl.mode.gcm._ghash(H, [0,0,0,0], iv);
      J0 = sjcl.mode.gcm._ghash(H, J0, [0,0,Math.floor(ivbl/0x100000000),ivbl&0xffffffff]);
    }
    S0 = sjcl.mode.gcm._ghash(H, [0,0,0,0], adata);

    // Initialize ctr and tag
    ctr = J0.slice(0);
    tag = S0.slice(0);

    // If decrypting, calculate hash
    if (!encrypt) {
      tag = sjcl.mode.gcm._ghash(H, S0, data);
    }

    // Encrypt all the data
    for (i=0; i<l; i+=4) {
       ctr[3]++;
       enc = prf.encrypt(ctr);
       data[i]   ^= enc[0];
       data[i+1] ^= enc[1];
       data[i+2] ^= enc[2];
       data[i+3] ^= enc[3];
    }
    data = w.clamp(data, bl);

    // If encrypting, calculate hash
    if (encrypt) {
      tag = sjcl.mode.gcm._ghash(H, S0, data);
    }

    // Calculate last block from bit lengths, ugly because bitwise operations are 32-bit
    last = [
      Math.floor(abl/0x100000000), abl&0xffffffff,
      Math.floor(bl/0x100000000), bl&0xffffffff
    ];

    // Calculate the final tag block
    tag = sjcl.mode.gcm._ghash(H, tag, last);
    enc = prf.encrypt(J0);
    tag[0] ^= enc[0];
    tag[1] ^= enc[1];
    tag[2] ^= enc[2];
    tag[3] ^= enc[3];

    return { tag:w.bitSlice(tag, 0, tlen), data:data };
  }
};
  return sjcl;
}

  function buildOfficialMail(spec) {
    const U={esc:pdfEscape_,wName:w=>"رقم "+w};
    const data = typeof spec === "string" ? { rawBody: spec } : (spec || {});
    const wRaw = data.wilaya && data.wilaya !== "00" ? U.wName(data.wilaya) : "";
    const wClean = wRaw ? String(wRaw).replace(/^\d{2}\s*/, "").trim() : "";
    const dirLine = wClean ? `مديرية الشباب والرياضة لولاية ${wClean}` : "الإدارة المركزية — وزارة الرياضة";
    const officeLine = data.officeLabel || (wClean ? "مكتب الجمعيات الرياضية" : "");
    const title = data.title || "";
    const greeting = data.greeting || "";
    const intro = data.intro || "";
    const details = Array.isArray(data.details) ? data.details.filter(d => d && d[0]) : [];
    const listTitle = data.listTitle || "";
    const listItems = Array.isArray(data.listItems) ? data.listItems.filter(Boolean) : [];
    const rawBody = data.rawBody || "";
    const footerNote = data.footerNote || "أُرسل آلياً عبر منصة AssociaTech-DZ";

    const textLines = [
      "الجمهورية الجزائرية الديمقراطية الشعبية",
      "وزارة الرياضة",
      dirLine,
      ...(officeLine ? [officeLine] : []),
      "----------------------------------------",
      ...(title ? [`الموضوع: ${title}`, ""] : []),
      ...(greeting ? [greeting, ""] : []),
      ...(intro ? [intro, ""] : []),
      ...(rawBody ? [rawBody, ""] : []),
      ...details.map(([k, v]) => `• ${k}: ${v ?? "—"}`),
      ...(listTitle ? ["", `${listTitle}:`] : []),
      ...listItems.map(item => `- ${item}`),
      "",
      "----------------------------------------",
      footerNote
    ];

    const detailsHtml = details.length
      ? `<table style="width:100%;border-collapse:collapse;margin:14px 0;font-size:14px;background:#f8fbf9;border:1px solid #d5e6dc;border-radius:8px;overflow:hidden">
          ${details.map(([k, v]) => `<tr>
            <td style="padding:9px 12px;border-bottom:1px solid #e2eee7;font-weight:700;color:#065f37;width:36%;vertical-align:top">${U.esc(k)}</td>
            <td style="padding:9px 12px;border-bottom:1px solid #e2eee7;color:#0f291e;vertical-align:top">${U.esc(v ?? "—")}</td>
          </tr>`).join("")}
        </table>`
      : "";

    const listHtml = listItems.length
      ? `${listTitle ? `<div style="font-weight:700;color:#065f37;margin:14px 0 6px;font-size:14px">${U.esc(listTitle)}:</div>` : ""}
         <ul style="margin:0 0 14px;padding:0 20px 0 0;color:#0f291e;font-size:14px;line-height:1.8">
           ${listItems.map(item => `<li>${U.esc(item)}</li>`).join("")}
         </ul>`
      : "";

    const rawHtml = rawBody
      ? `<div style="margin:10px 0;font-size:14px;color:#0f291e;line-height:1.85;white-space:pre-line">${U.esc(rawBody)}</div>`
      : "";

    const htmlBody = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<body style="margin:0;padding:18px;background:#f2f7f4;font-family:Tahoma,Arial,sans-serif;direction:rtl;text-align:right;color:#0f291e">
  <div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #d5e6dc;border-radius:14px;overflow:hidden">
    <div style="background:linear-gradient(120deg,#065f37,#0a7a46);color:#ffffff;padding:18px 22px">
      <div style="font-size:12px;opacity:.92">الجمهورية الجزائرية الديمقراطية الشعبية</div>
      <div style="font-size:14px;font-weight:700;margin-top:2px">وزارة الرياضة</div>
      <div style="font-size:15px;font-weight:800;margin-top:4px">${U.esc(dirLine)}${officeLine ? ` — ${U.esc(officeLine)}` : ""}</div>
    </div>
    <div style="padding:20px 22px;line-height:1.85">
      ${title ? `<h2 style="margin:0 0 12px;font-size:17px;color:#065f37;border-bottom:2px solid #e8f4ed;padding-bottom:8px">${U.esc(title)}</h2>` : ""}
      ${greeting ? `<p style="margin:0 0 10px;font-size:14px;font-weight:700">${U.esc(greeting)}</p>` : ""}
      ${intro ? `<p style="margin:0 0 12px;font-size:14px;color:#0f291e">${U.esc(intro)}</p>` : ""}
      ${rawHtml}
      ${detailsHtml}
      ${listHtml}
      <div style="margin-top:18px;padding-top:12px;border-top:1px dashed #d5e6dc;font-size:12px;color:#536b5f">
        ${U.esc(footerNote)}
      </div>
    </div>
  </div>
</body>
</html>`;

    return { body: textLines.join("\n"), htmlBody };
  }
function officialSend_(recipient,subject,rawBody,options,wilaya){
  const message=buildOfficialMail({rawBody,title:subject,wilaya});
  return sendGmail_(recipient,subject,message,options);
}

// Reuse the existing national mail grant only for verified, registered notices.
function centralNoticeGrant_(grants,auth,email,request) {
  // Match the portal's existing centralEmail when no script override is set.
  const owner=CENTRAL_EMAIL.trim().toLowerCase() || "djaghalifateh@gmail.com";
  if (!auth.idToken || !email || email!==owner ||
      auth.role!=="MJS-ADMIN" || auth.username!==auth.role || auth.wilaya!=="00" || auth.assocId) return null;
  if (request.action!=="authorize" && !(request.action==="registeredNotice" &&
      request.mode==="registered" && request.noticeType==="NOTICE" && !request.reportId)) return null;
  return grants.find(g=>g && g.role===auth.role && g.username===auth.username && g.wilaya==="*" &&
    !g.assocId && !g.loginEmail && !g.driveOnly && Array.isArray(g.allow) && g.allow.includes("mail") &&
    (!g.expiresAt || Date.parse(g.expiresAt)>Date.now()));
}

// Gmail API uses the existing gmail.send scope. Preserve plain text, HTML and PDF.
function sendGmail_(recipient,subject,message,options) {
  if (!recipient || /[\r\n]/.test(recipient) || /[\r\n]/.test(subject)) throw new Error("GMAIL_REJECTED");
  const utf8=Utilities.Charset.UTF_8;
  const encode=s=>Utilities.base64Encode(String(s),utf8);
  const wrap=b=>(b.match(/.{1,76}/g)||[]).join("\r\n");
  const chars=Array.from(String(subject)), words=[];
  for(let i=0;i<chars.length;i+=11) words.push("=?UTF-8?B?"+encode(chars.slice(i,i+11).join(""))+"?=");
  const mix="mix_"+Utilities.getUuid(), alt="alt_"+Utilities.getUuid();
  const lines=["To: "+recipient,"Subject: "+words.join("\r\n "),"MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="'+mix+'"',"","--"+mix,
    'Content-Type: multipart/alternative; boundary="'+alt+'"',""];
  for(const [type,value] of [["plain",message.body],["html",message.htmlBody]]) {
    lines.push("--"+alt,"Content-Type: text/"+type+"; charset=UTF-8",
      "Content-Transfer-Encoding: base64","",wrap(encode(value)));
  }
  lines.push("--"+alt+"--");
  for(const blob of options?.attachments||[]) {
    const name=String(blob.getName()||"attachment").replace(/[\r\n]/g,"_");
    const type=blob.getContentType()||"";
    const safeType=/^[\w.+-]+\/[\w.+-]+$/.test(type)?type:"application/octet-stream";
    const fileName=encodeURIComponent(name).replace(/['()*]/g,c=>"%"+c.charCodeAt(0).toString(16));
    lines.push("--"+mix,"Content-Type: "+safeType,"Content-Transfer-Encoding: base64",
      "Content-Disposition: attachment; filename*=UTF-8''"+fileName,"",wrap(Utilities.base64Encode(blob.getBytes())));
  }
  lines.push("--"+mix+"--","");
  const response=UrlFetchApp.fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send",{
    method:"post",contentType:"application/json",muteHttpExceptions:true,
    headers:{Authorization:"Bearer "+ScriptApp.getOAuthToken()},
    payload:JSON.stringify({raw:Utilities.base64EncodeWebSafe(lines.join("\r\n"),utf8)})
  });
  const status=response.getResponseCode(), text=response.getContentText();
  if (status===403 && /SERVICE_DISABLED|accessNotConfigured/.test(text)) throw new Error("GMAIL_API_DISABLED");
  if (status===403 && /ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficientPermissions/.test(text)) throw new Error("GMAIL_SCOPE");
  if (status===429 || /rateLimitExceeded|dailyLimitExceeded/.test(text)) throw new Error("GMAIL_QUOTA");
  if (status<200 || status>=300) throw new Error(status>=500?"GMAIL_UNCONFIRMED":"GMAIL_REJECTED");
  let receipt;
  try { receipt=JSON.parse(text); } catch (_) {}
  if (!receipt?.id) throw new Error("GMAIL_UNCONFIRMED");
  // Only remember successful API acceptance, never recipients, subjects or tokens.
  try{CacheService.getScriptCache().put("ATDZ_LAST_GMAIL_OK",new Date().toISOString(),21600);}catch(_){}
  return receipt.id;
}

// Administrative cleanup occurs only after the portal has backed up and verified replacement.
function cleanupDemo_(p){
  if(p.portalAuth?.role!=="ADMIN-ALL" || staticBridgeRequest_({...p,action:"authorize"}).action!=="authorize")
    repFail_("ADMIN_REQUIRED");
  const gov=firebaseMailRecord_("associatech_dz_governance/national_summary");
  if(!p.code || !repList_(gov?.accounts).some(a=>a.role==="ADMIN-ALL" && a.active!==false &&
    a.username===p.portalAuth.username && a.code===p.code))repFail_("ADMIN_REQUIRED");
  const ids=new Set(p.associations);
  if(!ids.size || Array.from(ids).some(id=>!/^ASS-MODEL_(?:[1-9]|1[0-8])-\d{2}-\d+$/.test(id)))repFail_("NOT_DEMO");
  const clubs=firebaseMailRecord_("associatech_dz_clubs")||{};
  if(p.preflight){
    if(Array.from(ids).some(id=>clubs[id]?.club?.id!==id))repFail_("MODEL_CHANGED");
    return {ok:true,before:Date.now()};
  }
  if(!Number.isFinite(p.before)||p.before>Date.now()||Date.now()-p.before>1800000)repFail_("MODEL_CHANGED");
  const live=new Set(),sessions=new Set(),keys=new Set(),controls=new Set();
  for(const c of repList_(clubs))for(const d of repList_(c.dossiers))if(d.repSession)live.add(fieldId_(d));
  for(const d of repList_(p.retired)){
    if(!ids.has(d.assocId)||!repIdOk_(d.id)||!/^RS-[a-f0-9]{32}$/.test(d.sid)||live.has(d.sid))repFail_("MODEL_CHANGED");
    sessions.add(d.sid);
    controls.add(repControlKey_(fieldRef_(d)));
  }
  const props=PropertiesService.getScriptProperties(), all=props.getProperties();
  for(const k of Object.keys(all))if(k.startsWith("REP_GRANT_")){
    const g=JSON.parse(all[k]);
    if(ids.has(g.assocId)&&sessions.has(g.sessionId))keys.add(k);
  }
  for(const k of Object.keys(all)){
    if(k.startsWith("REP_DEVICE_ACCOUNT_")){
      const t=JSON.parse(all[k]).token;
      if(t && keys.has("REP_GRANT_"+bridgeDigest_(t)))keys.add(k);
    }
    if(controls.has(k)){
      const s=JSON.parse(all[k]);
      if(!sessions.has(s.sessionId))continue;
      keys.add(k);
      if(/^REP_SNAP_[a-zA-Z0-9_-]+_$/.test(s.cache?.key))for(let i=0;i<s.cache.parts;i++)keys.add(s.cache.key+i);
    }
  }
  for(const sid of sessions){
    keys.add("REP_DEVICE_"+sid);
    const prefix="REP_RECEIPT_"+bridgeDigest_(sid).slice(0,24)+"_";
    for(const k of Object.keys(all))if(k.startsWith(prefix))keys.add(k);
  }
  const activeFiles=new Set(repList_(firebaseMailRecord_("associatech_dz_files")).map(f=>f.file?.driveId));
  const folders=DriveApp.getFoldersByName(DRIVE_FOLDER_NAME);
  let trashed=0;
  while(folders.hasNext()){
    const files=folders.next().getFiles();
    while(files.hasNext()){
      const f=files.next();
      if(activeFiles.has(f.getId())||f.getDateCreated().getTime()>=p.before)continue;
      let meta;
      try{meta=JSON.parse(f.getDescription());}catch(_){continue;}
      if(meta?.associatechScope!==true || !ids.has(meta.assocId) || meta.assocId.split("-")[2]!==meta.wilaya)continue;
      if(!p.files?.includes(f.getId()) && !p.uploads?.includes(meta.uploadId))continue;
      f.setTrashed(true);trashed++;
    }
  }
  for(const k of keys)if(all[k]!=null)props.deleteProperty(k);
  return {ok:true,trashed};
}

function clubMobile_(p){
  if(["listWilayas","listClubs","resolveClub"].includes(p.operation))return clubDirectory_(p);
  if(!repIdOk_(p.assocId)||!/^\d{2}$/.test(p.wilaya)||typeof p.code!=="string"||!p.code)repFail_("CLUB_SCOPE");
  const path="associatech_dz_clubs/"+p.assocId, r=repFetch_(path,{headers:{"X-Firebase-ETag":"true"}});
  const doc=JSON.parse(r.getContentText()), a=doc?.club, b=a?.boardTransition, op=p.operation;
  if(!a||doc.deleted||a.deleted||a.id!==p.assocId||a.wilaya!==p.wilaya||doc.wilaya!==p.wilaya||a.accessCode!==p.code)repFail_("CLUB_SCOPE");
  const dossiers=repList_(doc.dossiers).filter(x=>!x.deleted&&x.assocId===a.id&&(!x.wilaya||x.wilaya===a.wilaya));
  const d=dossiers.find(x=>x.id===p.dossierId),now=new Date().toISOString();
  const closed=!!(a.registrationConfirmedAt||a.initialRegistrationConfirmedAt||a.initialRegistrationConfirmed||a.registrationConfirmed||b||
    dossiers.some(x=>x.appointmentConfirmed||x.repSession||["HELD","ARCHIVED","ACCREDITED"].includes(x.status)));
  const members=repList_(a.members!=null||a.registerEstablished?a.members:dossiers.slice(-1)[0]?.members).filter(x=>!clubGuest_(x));
  const locked=dossiers.some(x=>{
    if(!x.repSession||x.status!=="APPROVED")return false;
    const s=fieldState_(x);return !!(s.phase||s.deviceId||s.terminal);
  });
  const h=r.getAllHeaders(),etag=h.ETag||h.Etag||h.etag;
  if(!etag)repFail_("CLUB_REFRESH");
  const rev=Number(doc.rev||0),stamp=bridgeDigest_(etag);
  const ctx={p,a,doc,d,dossiers,members,closed,locked,stamp,now};
  if(op==="getClubState")return {ok:true,rev,stamp,fieldLocked:locked,registrationConfirmed:closed,
    stage:b?.stage||"",mandateId:b?.mandateId,reportId:b?.reportId,
    winners:repList_(b?.winners).map(x=>({candidateId:x.candidateId,name:x.name}))};
  if(op==="syncClub"||op==="getClubProfile")return clubView_(ctx);
  if(op==="listMinutes"||op==="getMinutesPdf")return clubArchive_(a,p);
  if(op==="getDocument"){
    const f=clubFile_(a,p.fileId,d?.id),file=DriveApp.getFileById(f.driveId);
    if(!canReadFile_(file,{assocId:a.id,wilaya:a.wilaya}))repFail_("CLUB_FILE");
    const dataBase64=Utilities.base64Encode(file.getBlob().getBytes());
    if(bridgeDigest_(dataBase64)!==f.contentDigest)repFail_("CLUB_FILE_CONFLICT");
    return {ok:true,fileId:f.id,fileName:f.name,mimeType:f.mime,dataBase64};
  }
  const legacy=["confirmRegistration","submitInstallation","addGuest","appealCandidacy"].includes(op);
  if(p.dossierId&&!d)repFail_("MEETING_CLOSED");
  if(!legacy&&!repIdOk_(p.requestId))repFail_("CLUB_REQUEST_ID");
  if(p.requestId && !repIdOk_(p.requestId))repFail_("CLUB_REQUEST_ID");
  const digest=p.requestId?bridgeDigest_(JSON.stringify({...p,code:undefined})):"";
  if(p.requestId&&doc.clubAck?.id===p.requestId){
    if(digest!==doc.clubAck.digest)repFail_("CLUB_CONFLICT");
    return {ok:true,duplicate:true,rev:doc.clubAck.rev,recordId:doc.clubAck.recordId};
  }
  if(p.rev!==rev||((!legacy||p.stamp!==undefined)&&p.stamp!==stamp))repFail_("CLUB_REFRESH");
  if(locked)repFail_("FIELD_LOCK");
  if(a.active===false||["معاقبة","متوقفة","SUSPENDED","INACTIVE"].includes(a.status))repFail_("CLUB_INACTIVE");
  if(op==="uploadDocument")return {...clubUpload_(a,p,d,now),rev,stamp};
  let recordId="";
  if(op==="confirmRegistration"){
    if(!members.length)repFail_("EMPTY_REGISTER");
    a.initialRegistrationConfirmed=true;if(!a.initialRegistrationConfirmedAt)a.initialRegistrationConfirmedAt=now;
  }else if(op==="submitInstallation"){
    if(!b || !["INSTALLATION","DOCUMENTS"].includes(b.stage)||!b.mandateId||b.mandateId!==p.mandateId||
       b.reportId!==p.reportId||!repIdOk_(p.minutesId))repFail_("MANDATE_INVALID");
    const file=firebaseMailRecord_("associatech_dz_files/"+p.minutesId),f=file?.file;
    if(!f||f.id!==p.minutesId||!f.driveId||file.deleted||f.deleted||f.wilaya!==a.wilaya||f.assocId!==a.id||
       (f.dossierId && f.dossierId!==b.dossierId))repFail_("MINUTES_REQUIRED");
    const winners=repList_(b.winners),source=repList_(p.positions),used=new Set();
    const offices=["نائب الرئيس الأول","نائب الرئيس الثاني","نائب الرئيس الثالث","الأمين العام","نائب الأمين العام","أمين المال","نائب أمين المال","عضو المكتب التنفيذي"];
    if(winners.length<2||source.length!==winners.length||p.presidentId!==winners[0].candidateId)repFail_("BOARD_INVALID");
    const positions=winners.map(({candidateId},i)=>{
      const match=source.filter(x=>x.candidateId===candidateId), position=match[0]?.position;
      if(match.length!==1 || (i===0?position!=="رئيس الجمعية":!offices.includes(position)) ||
         (position!=="عضو المكتب التنفيذي"&&used.has(position)))repFail_("BOARD_INVALID");
      used.add(position);return {candidateId,position};
    });
    b.installation={mandateId:b.mandateId,reportId:b.reportId,minutesId:f.id,presidentId:p.presidentId,positions,submittedAt:now};
    b.stage="DOCUMENTS";
  }else if(op==="addGuest"){
    if(!d||!["PENDING","APPROVED"].includes(d.status)||d.appointmentConfirmed||d.repSession||d.startedAt||d.sessionStarted||Number(d.convocationRound||1)>1)repFail_("INVITATIONS_CLOSED");
    const guest=p.guest, attendees=repList_(d.members);
    if(!guest?.identityBox||!guest.ninTag||!repIdentityRows_([guest])[0]||!guest.labelBox||!repIdOk_(guest.mailId)||
       attendees.concat(members).some(m=>m.mailId===guest.mailId||clubTag_(m)===guest.ninTag))repFail_("GUEST_INVALID");
    const row={...clubProof_(a,guest),mailId:guest.mailId,position:"مدعو",guestOnly:true,category:"NON_VOTING",paid:false};
    if(d.guestProofRequired){
      if(!guest.proofFileId || !repList_(d.attachments).some(f=>(f.id||f.fileId)===guest.proofFileId && f.category==="إثبات الصفة"))repFail_("PROOF_REQUIRED");
      row.proofFileId=guest.proofFileId;
    }
    d.members=[...attendees,row];
  }else if(op==="appealCandidacy"){
    const candidate=repList_(doc.candidates).find(x=>x.id===p.candidateId&&x.dossierId===d?.id&&x.assocId===a.id&&x.status==="REJECTED");
    const appeals=repList_(doc.appeals);
    if(d?.type!=="AGE"||!["PENDING","APPROVED"].includes(d.status)||d.appointmentConfirmed||d.repSession||!candidate||
      !p.ninTag || !members.some(m=>clubTag_(m)===p.ninTag&&m.mailId&&m.mailId===candidate.mailId)||
      typeof p.reason!=="string"||!p.reason.trim()||p.reason.length>700||appeals.some(x=>x.candidateId===candidate.id))repFail_("APPEAL_INVALID");
    doc.appeals=[...appeals,{id:"APP-"+Utilities.getUuid(),appealType:"CANDIDACY",candidateId:candidate.id,dossierId:d.id,
      assocId:a.id,wilaya:a.wilaya,assocName:a.name,appellant:candidate.name,email:candidate.email||"",fileId:p.fileId?clubFile_(a,p.fileId,d.id).id:"",position:candidate.position,subject:String(p.reason).slice(0,700),status:"PENDING",createdAt:now}];
  }else recordId=clubWrite_(ctx);
  if(op==="addGuest")recordId=p.guest.mailId;
  if(op==="appealCandidacy")recordId=doc.appeals[doc.appeals.length-1].id;
  if(p.requestId)doc.clubAck={id:p.requestId,digest,recordId,rev:rev+1};
  else delete doc.clubAck;
  doc.rev=Number(doc.rev||0)+1;doc.updatedAt=now;doc.originDevice="clubMobile";doc.opId=Utilities.getUuid();
  repFetch_(path,{method:"put",headers:{"if-match":etag},contentType:"application/json",payload:JSON.stringify(doc)});
  return {ok:true,rev:doc.rev,recordId};
}

// Club mobile additions. All writes use the same lock, scoped club and CAS as V40.
function clubDirectory_(p){
  const manager=p.operation==="listWilayas"||p.operation==="listClubs";
  if(typeof p.code!=="string"||!p.code||(!/^\d{2}$/.test(p.wilaya||"")&&p.operation!=="listWilayas"))repFail_("CLUB_SCOPE");
  if(manager){
    const gov=firebaseMailRecord_("associatech_dz_governance/national_summary");
    if(!p.username||!repList_(gov?.accounts).some(u=>u.role==="ADMIN-ALL"&&u.username===p.username&&u.active!==false&&!u.deleted&&u.code===p.code))repFail_("CLUB_SCOPE");
    if(gov.demoEmpty)return {ok:true,wilayas:[],clubs:[],empty:true};
  }
  const rows=repList_(firebaseMailRecord_("associatech_dz_clubs")).filter(c=>!c.deleted&&c.club&&!c.club.deleted&&
    c.wilaya===c.club.wilaya && (!c.clubId||c.clubId===c.club.id) && (manager||c.club.accessCode===p.code));
  const wilayas=Array.from(new Set(rows.map(c=>c.wilaya))).sort();
  if(p.operation==="listWilayas")return {ok:true,wilayas,empty:!wilayas.length};
  const clubs=rows.filter(c=>c.wilaya===p.wilaya).map(c=>clubPick_(c.club,"id name wilaya status"));
  if(!manager && clubs.length!==1)repFail_("CLUB_SCOPE");
  return {ok:true,clubs,empty:!clubs.length};
}
function clubPick_(x,fields){
  const out={};
  for(const k of fields.split(" "))if(x[k]!=null && ["string","boolean","number"].includes(typeof x[k]))out[k]=x[k];
  return out;
}
function clubText_(v,n){
  if(typeof v!=="string"||!v.trim()||v.length>n||/[\u0000-\u0008]/.test(v))repFail_("CLUB_INPUT");
  return v.trim();
}
function clubGuest_(m){ return isRosterGuest(m); }
function clubTag_(m){
  return m.ninTag || (idNin_(m.nin)?bridgeDigest_("ATDZ-NIN2|"+idNin_(m.nin)):"");
}
function clubName_(a,m){
  return m.labelBox ? repLabelReader_({assocId:a.id,wilaya:a.wilaya})(m.labelBox,m.ninTag) : m.name;
}
function clubProof_(a,v){
  const identityBox=repBox_(v?.identityBox),ninTag=v?.ninTag;
  if(!identityBox||!v?.labelBox||!/^[a-f0-9]{64}$/.test(ninTag||""))repFail_("IDENTITY_INVALID");
  const row={identityBox,ninTag,labelBox:{iv:v.labelBox.iv,data:v.labelBox.data},nin:"—",name:"عضو",email:""};
  const name=clubText_(clubName_(a,row),200);
  if(name==="عضو"||name==="مدعو")repFail_("IDENTITY_INVALID");
  if(v.email){
    row.email=clubText_(v.email,254);
    if(!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(row.email))repFail_("CLUB_EMAIL");
  }
  return row;
}
function clubFile_(a,id,did){
  if(!repIdOk_(id))repFail_("CLUB_FILE");
  const rec=firebaseMailRecord_("associatech_dz_files/"+id),f=rec?.file;
  if(!f||rec.deleted||f.deleted||f.id!==id||f.wilaya!==a.wilaya||f.assocId!==a.id||!f.driveId||
     f.fromRole!=="CLUB"||f.source!=="CLUB_APP"||(f.dossierId&&f.dossierId!==did))repFail_("CLUB_FILE");
  return f;
}
function clubUpload_(a,p,d,now){
  const bytes=repBytes_(p),category=clubText_(p.category,100);
  if(!/^CLF-[A-Za-z0-9_-]{8,96}$/.test(p.fileId)||p.dossierId&&!d)repFail_("CLUB_FILE");
  const path="associatech_dz_files/"+p.fileId, scope={assocId:a.id,wilaya:a.wilaya};
  const old=firebaseMailRecord_(path),hash=bridgeDigest_(p.dataBase64);
  if(old){
    const f=clubFile_(a,p.fileId,d?.id);
    if(f.contentDigest!==hash||f.category!==category||f.name!==p.fileName||f.mime!==p.mimeType||(f.dossierId||"")!==(d?.id||""))repFail_("CLUB_FILE_CONFLICT");
    return {ok:true,fileId:f.id,duplicate:true};
  }
  const settings=firebaseMailRecord_("associatech_dz_governance/national_summary/settings");
  if(bytes.length>1024*(Number(settings?.maxFileKB)||700))repFail_("CLUB_FILE_SIZE");
  const folder=getOrCreateFolder_();
  let file=existingUpload_(folder,p.fileName,scope,p.fileId,false);
  if(file&&bridgeDigest_(Utilities.base64Encode(file.getBlob().getBytes()))!==hash)repFail_("CLUB_FILE_CONFLICT");
  if(!file){
    file=folder.createFile(Utilities.newBlob(bytes,p.mimeType,p.fileName));
    storeScope_(file,scope,p.fileId,false);
  }
  const local=firebaseMailRecord_("associatech_dz_governance/wilaya_"+a.wilaya+"/entities");
  const bureau=repList_(local||firebaseMailRecord_("associatech_dz_governance/national_summary/entities"))
    .filter(e=>e.type==="BUREAU"&&e.wilaya===a.wilaya&&e.id&&!e.deleted&&e.active!==false);
  const f={...scope,toKey:"assoc:"+a.id,toLabel:a.name,sharedWith:bureau.map(e=>"ent:"+e.id),
    id:p.fileId,dossierId:d?.id||"",category,name:p.fileName,mime:p.mimeType,size:bytes.length,
    subject:category,fromRole:"CLUB",fromName:a.name,fromUser:a.id,source:"CLUB_APP",status:"STORED",driveId:file.getId(),
    driveUrl:file.getUrl(),createdAt:now,updatedAt:now,contentDigest:hash};
  if(!repCreate_(path,{...scope,fileId:f.id,file:f,updatedAt:now,rev:1,originDevice:"clubMobile",opId:f.id}))repFail_("CLUB_FILE_CONFLICT");
  return {ok:true,fileId:f.id};
}
function clubArchive_(a,p){
  const own=x=>x&&!x.deleted&&x.assocId===a.id&&x.wilaya===a.wilaya&&x.inspectionVisa&&x.accreditedAt;
  const valid=(x,r)=>x?.originalArchiveId===r.id&&x.assocId===a.id&&x.wilaya===a.wilaya&&x.visaDate&&x.inspectionVisa&&!x.deleted;
  if(p.operation==="listMinutes"){
    const minutes=repList_(firebaseMailRecord_("associatech_dz_archive")).filter(own).map(r=>({
      ...clubPick_(r,"id dossierId documentKind type heldAt inspectionVisa visaDate accreditedAt"),
      corrections:repList_(r.corrections).filter(c=>valid(c,r)).map(c=>clubPick_(c,"id inspectionVisa visaDate"))}));
    return {ok:true,minutes};
  }
  if(!repIdOk_(p.archiveId))repFail_("MINUTES_INVALID");
  const r=firebaseMailRecord_("associatech_dz_archive/"+p.archiveId);
  if(!own(r)||r.id!==p.archiveId)repFail_("MINUTES_INVALID");
  let printable=r;
  if(p.correctionId){
    const c=repList_(r.corrections).find(x=>x.id===p.correctionId&&valid(x,r));
    if(!c)repFail_("MINUTES_INVALID");
    printable={...r,...clubPick_(c,"inspectionVisa visaDate place inspectionNote issuerRole qrImage"),originalVisa:r.inspectionVisa,correctionReason:c.reason||"مستند مؤيد محفوظ لدى المفتشية"};
  }
  const pdf=reportPdf_(printable,a,r.id);
  return {ok:true,archiveId:r.id,mimeType:"application/pdf",fileName:pdf.getName(),dataBase64:Utilities.base64Encode(pdf.getBytes())};
}
function clubView_(ctx){
  const {p,a,doc,dossiers,members,closed,locked,stamp}=ctx;
  const person=m=>({...clubPick_(m,"mailId email position category paid guestOnly"),name:clubName_(a,m),ninTag:clubTag_(m),
    paymentStatus:m.paid?"PAID":m.pendingPayment?.id?"PENDING":"UNPAID",receiptId:m.pendingPayment?.id||m.paymentReceipt?.id||""});
  const decision=x=>clubPick_(x,"id dossierId name appellant candidateGroup position candidateId mailId status decisionNote createdAt submittedAt requestFileId fileId pvId visa");
  const files=items=>repList_(items).map(x=>clubPick_(x,"id fileId category name size date dossierId mime"));
  const result={ok:true,rev:Number(doc.rev||0),stamp,registrationConfirmed:closed,fieldLocked:locked,
    club:clubPick_(a,"id name wilaya level status accreditation email address phone presidentName registerEstablished"),
    members:members.map(person),applications:repList_(a.membershipApplications).map(x=>({...decision(x),name:clubName_(a,x)})),
    resignations:repList_(a.resignationRequests).map(decision),
    candidates:repList_(doc.candidates).filter(x=>x.assocId===a.id&&!x.deleted).map(decision),
    appeals:repList_(doc.appeals).filter(x=>x.assocId===a.id&&x.appealType==="CANDIDACY"&&!x.deleted).map(decision),
    dossiers:dossiers.map(x=>({...clubPick_(x,"id type status submittedAt time place fiscalYear fiscalPeriod executiveSeats convocationRound initialInviteIssued initialInviteSent appointmentConfirmed appointmentConfirmedAt finalInviteSent decisionNote guestProofRequired approvedArchiveId"),
      phase:x.repSession?fieldState_(x).phase||"READY":"",agenda:Object.values(x.agenda||{}).filter(y=>typeof y==="string"),
      auditorCandidates:Object.values(x.auditorCandidates||{}).filter(y=>typeof y==="string"),
      attachments:files(x.attachments),guests:repList_(x.members).filter(clubGuest_).map(person)}))};
  const b=a.boardTransition;
  if(b)result.board={...clubPick_(b,"stage mandateId reportId dossierId"),winners:repList_(b.winners).map(x=>clubPick_(x,"candidateId name")),
    minutesId:b.installation?.minutesId,positions:repList_(b.installation?.positions).map(x=>clubPick_(x,"candidateId position"))};
  if(p.operation==="syncClub"){
    result.minutes=clubArchive_(a,{operation:"listMinutes"}).minutes;
    result.files=files(repList_(firebaseMailRecord_("associatech_dz_files")).filter(x=>!x.deleted).map(x=>x.file)
      .filter(f=>f&&!f.deleted&&f.fromRole==="CLUB"&&f.source==="CLUB_APP"&&f.assocId===a.id&&f.wilaya===a.wilaya));
  }
  return result;
}
function clubAgenda_(p,a,d){
  for(const key of ["applicationIds","resignationIds","fileIds","auditorCandidates"])if(p[key]!=null&&!Array.isArray(p[key]))repFail_("CLUB_INPUT");
  const items=(value,n)=>Array.from(new Set(Object.values(value||{}).map(x=>clubText_(x,n))));
  const agenda=items(p.agenda,500),auditors=items(p.auditorCandidates,200);
  if(!Array.isArray(p.agenda)||agenda.length>100||agenda.some(x=>/^قبول\s+(استقالة|انخراط)/.test(x)))repFail_("AGENDA_INVALID");
  if((auditors.length || agenda.some(x=>/(انتخاب|اختيار|تعيين|اقتراح).*محافظ.*الحسابات/.test(x)))&&auditors.length<3)repFail_("AUDITORS_INVALID");
  if(auditors.length&&!agenda.some(x=>/محافظ.*الحسابات/.test(x)))agenda.push("انتخاب محافظ الحسابات");
  if(d.type==="AGE"){
    if(!Number.isInteger(p.executiveSeats)||p.executiveSeats<1||p.executiveSeats>100)repFail_("SEATS_INVALID");
    d.executiveSeats=p.executiveSeats;
    for(const title of ["انتخاب رئيس الجمعية","انتخاب أعضاء المكتب التنفيذي"])if(!agenda.includes(title))agenda.push(title);
  }
  const select=(ids,rows,title)=>items(ids,180).map(id=>{
    const item=repList_(rows).find(x=>x.id===id&&x.status==="PENDING_GA");
    if(!item)repFail_("REQUEST_INVALID");
    const name=clubText_(clubName_(a,item),200);
    if(agenda.includes(title+name))repFail_("AMBIGUOUS_REQUEST");
    agenda.push(title+name);
    return title==="قبول انخراط "?{applicationId:id,name,ninTag:item.ninTag}:
      {requestId:id,name,ninTag:item.ninTag,mailId:item.mailId,position:item.position};
  });
  d.membershipApplicants=select(p.applicationIds,a.membershipApplications,"قبول انخراط ");
  d.resignationRequests=select(p.resignationIds,a.resignationRequests,"قبول استقالة ");
  if(!agenda.length)repFail_("AGENDA_INVALID");
  d.agenda=agenda;d.auditorCandidates=auditors;
}
function clubWrite_(ctx){
  const {p,doc,a,d,dossiers,members,closed,now}=ctx,op=p.operation;
  const scope={wilaya:a.wilaya,assocId:a.id,assocName:a.name};
  const uid=prefix=>prefix+"-"+Utilities.getUuid();
  const match=()=>{
    const r=members.filter(m=>m.mailId&&m.mailId===p.mailId&&p.ninTag&&clubTag_(m)===p.ninTag);
    if(r.length!==1)repFail_("MEMBER_INVALID");
    return r[0];
  };
  const open=x=>x&&["APPROVED","PENDING"].includes(x.status)&&!x.appointmentConfirmed&&!x.repSession&&!x.startedAt&&!x.sessionStarted&&
    !x.sessionStartedAt&&!x.sessionClosed&&!x.cancelledAt&&!x.canceledAt&&!x.approvedReportId&&!x.noQuorumReportId&&!repList_(x.attendanceSheet).length&&Number(x.convocationRound||1)===1;
  const link=(meeting,ids)=>{
    const rows=repList_(meeting.attachments);
    for(const id of ids){
      const f=clubFile_(a,id,meeting.id);
      if(!rows.some(r=>(r.id||r.fileId)===id))rows.push({id,name:f.name,size:f.size,category:f.category,date:now,source:"CLUB_APP"});
    }
    meeting.attachments=rows;
  };
  if(op==="registerMember"||op==="submitMembership"){
    const row=clubProof_(a,p.person);
    if(members.some(m=>clubTag_(m)===row.ninTag)||repList_(a.membershipApplications).some(x=>x.status==="PENDING_GA"&&x.ninTag===row.ninTag))repFail_("MEMBER_EXISTS");
    if(op==="registerMember"){
      if(closed||dossiers.some(x=>x.status==="APPROVED"))repFail_("REGISTRATION_CLOSED");
      const position=p.position||"عضو جمعية عامة";
      if(!["رئيس الجمعية","نائب الرئيس الأول","نائب الرئيس الثاني","نائب الرئيس الثالث","الأمين العام","نائب الأمين العام","أمين المال","نائب أمين المال","عضو المكتب التنفيذي","عضو جمعية عامة"].includes(position) ||
        (!["عضو جمعية عامة","عضو المكتب التنفيذي"].includes(position)&&members.some(m=>m.position===position)))repFail_("POSITION_INVALID");
      Object.assign(row,{mailId:uid("MEM"),paid:false,category:position==="عضو جمعية عامة"?"GENERAL":"EXECUTIVE",position});
      a.members=[...members,row];a.registerEstablished=true;
      for(const draft of dossiers.filter(x=>x.status==="PENDING"&&open(x))){
        if(repList_(draft.members).some(m=>clubTag_(m)===row.ninTag))repFail_("MEMBER_EXISTS");
        draft.members=[...repList_(draft.members),row];
      }
      return row.mailId;
    }
    const f=clubFile_(a,p.fileId);
    const application={...row,id:uid("APP"),requestFileId:f.id,requestFileName:f.name,submittedAt:now,status:"PENDING_GA"};
    a.membershipApplications=[...repList_(a.membershipApplications),application];
    return application.id;
  }
  if(op==="submitPayment"){
    const m=match();
    if(m.paid||dossiers.some(x=>((x.status==="PENDING"||x.status==="APPROVED")&&!open(x))||(x.status==="POSTPONED"&&x.outcome==="NO_QUORUM")))repFail_("PAYMENT_CLOSED");
    const f=clubFile_(a,p.fileId,d?.id);
    if(!["application/pdf","image/jpeg","image/png"].includes(f.mime)||members.some(x=>x!==m&&(x.pendingPayment?.id===f.id||x.paymentReceipt?.id===f.id)))repFail_("CLUB_FILE");
    m.pendingPayment={id:f.id,name:f.name,submittedAt:now};
    a.members=members;a.registerEstablished=true;
    return f.id;
  }
  if(op==="submitResignation"){
    const m=match(),requests=repList_(a.resignationRequests);
    if(requests.some(x=>x.status==="PENDING_GA"&&x.mailId===m.mailId))repFail_("REQUEST_EXISTS");
    const item={id:uid("RES"),name:clubName_(a,m),mailId:m.mailId,ninTag:p.ninTag,position:m.position,
      requestFileId:clubFile_(a,p.fileId).id,status:"PENDING_GA",submittedAt:now};
    a.resignationRequests=[...requests,item];return item.id;
  }
  if(op==="requestGA"){
    if(!["AGO","AGEx","AGE"].includes(p.type)||!members.length||dossiers.some(x=>["PENDING","APPROVED"].includes(x.status)||x.status==="POSTPONED"&&x.outcome==="NO_QUORUM"))repFail_("GA_UNAVAILABLE");
    const date=p.date||"",time=p.time||"";
    if((date||time)&&(!/^\d{4}-\d\d-\d\d$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||
      !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date))repFail_("SCHEDULE_INVALID");
    const meeting={...scope,id:uid("DOS"),source:"CLUB_APP",type:p.type,status:"PENDING",submittedAt:date,time,createdAt:now,
      place:clubText_(p.place,300),fiscalYear:clubText_(p.fiscalYear,12),fiscalPeriod:clubText_(p.fiscalPeriod,120),
      appointmentConfirmed:false,initialInviteSent:false,convocationRound:1,guestProofRequired:true,members:members.map(m=>({...m}))};
    clubAgenda_(p,a,meeting);link(meeting,Object.values(p.fileIds||{}));
    doc.dossiers=[...repList_(doc.dossiers),meeting];return meeting.id;
  }
  if(op==="registerFcmToken"){
    return fcmRegisterToken_({token:p.token,role:"CLUB",wilaya:a.wilaya,assocId:a.id,deviceId:p.deviceId||""});
  }
  if(!open(d))repFail_("MEETING_CLOSED");
  if(op==="updateAgenda"){
    if(d.status!=="PENDING"||d.bureauReviewDate||Object.values(d.agenda||{}).some(t=>String(t).includes("[إلزامي]")))repFail_("AGENDA_LOCKED");
    clubAgenda_(p,a,d);return d.id;
  }
  if(op==="attachDocument"){
    link(d,[p.fileId]);return d.id;
  }
  if(op==="submitCandidacy"){
    const m=match(),group=p.candidateGroup,rows=repList_(doc.candidates);
    if(d.type!=="AGE"||!["PRESIDENT","EXECUTIVE"].includes(group)||!repList_(d.members).some(x=>!clubGuest_(x)&&x.mailId===m.mailId)||
      rows.some(x=>x.dossierId===d.id&&x.candidateGroup===group&&(x.mailId===m.mailId||clubTag_(x)===p.ninTag)))repFail_("CANDIDACY_INVALID");
    const candidate={...scope,id:uid("CND"),dossierId:d.id,mailId:m.mailId,ninTag:p.ninTag,name:clubName_(a,m),email:m.email||"",
      position:group==="PRESIDENT"?"رئيس الجمعية":"عضو المكتب التنفيذي",candidateGroup:group,status:"PENDING",createdAt:now,source:"CLUB_APP",
      fileId:p.fileId?clubFile_(a,p.fileId,d.id).id:""};
    doc.candidates=[...rows,candidate];return candidate.id;
  }
  repFail_("CLUB_OPERATION");
}
