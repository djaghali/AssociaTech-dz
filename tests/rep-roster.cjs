// No network or real identities. Emulate Apps Script with Node's standard crypto.
const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),crypto=require("node:crypto");
const read=p=>fs.readFileSync(p,"utf8");
const w={crypto:crypto.webcrypto,addEventListener(){},App:{role:()=>"ADMIN-ALL",isNat:()=>true}};
const ctx=vm.createContext({window:w,TextEncoder,btoa,atob,document:{getElementById(){return null}},console,crypto:w.crypto,localStorage:{getItem(){return null},setItem(){}},setTimeout,clearTimeout});
for(const p of ["config","permissions","seed","state","firebase-sync","workflows"])
  vm.runInContext(read("js/"+p+".js").replace("    replaceDemoModel,","    mergeFieldReports,replaceDemoModel,").replace("return {\n    createAssoc","return {\n    prepareRepSession,prepareModelAccounts,memberIdentity_,createAssoc"),ctx);
const seed=w.AT_SEED, S=w.AT_STATE, rep={id:"SAMPLE",wilaya:"04",fullName:"Sample Member",nin:"000000000000000001",status:"APPROVED",accessCode:"TEST"};
w.currentUser={role:"ADMIN-ALL",username:"admin",wilaya:"00",code:"TEST"};
const prev=w.state=S.normalize(seed.build("MODEL_3"));
prev.representatives.push(rep);
let db;
w.FB={db:{},ref:(db,path)=>path,get:async()=>({exists:()=>true,val:()=>({national_summary:prev})}),update:async(_,data)=>{db=data}};
const props={MEMBER_LABEL_ROOT_V2:crypto.randomUUID()},signed=b=>Array.from(new Int8Array(b));
const store={deleteProperty:k=>delete props[k],getProperty:k=>props[k]||null,setProperty:(k,v)=>props[k]=v,getProperties:()=>({...props})};
const hmac=(key,s)=>crypto.createHmac("sha256",key).update(s).digest();
const bridge=vm.createContext({PropertiesService:{getScriptProperties:()=>store},Utilities:{
  Charset:{UTF_8:"utf8"},getUuid:()=>crypto.randomUUID(),computeHmacSha256Signature:(s,k)=>signed(hmac(k,s)),
  base64Decode:s=>signed(Buffer.from(s,"base64")),newBlob:b=>({getBytes:()=>signed(Buffer.from(b)),getDataAsString:()=>Buffer.from(b).toString("utf8")})}});
vm.runInContext(read(process.env.FIELD_BRIDGE_SOURCE || "apps-script/Code.gs"),bridge);
const digest=s=>crypto.createHash("sha256").update(s).digest("hex");
Object.assign(bridge,{bridgeDigest_:digest,noticeRouting_:()=>({mode:"official"}),consumeRepBudget_:()=>true,withScriptLock_:f=>f(),jsonOut_:o=>o,
  firebaseMailRecord_:path=>path.split("/").reduce((o,k)=>o?.[k],db)});
const zlib=require("node:zlib");
Object.assign(bridge.Utilities,{
  base64Encode:b=>Buffer.from(b).toString("base64"),
  gzip:b=>bridge.Utilities.newBlob(zlib.gzipSync(Buffer.from(b.getBytes()))),
  ungzip:b=>bridge.Utilities.newBlob(zlib.gunzipSync(Buffer.from(b.getBytes())))
});
bridge.console=console;
bridge.repFetch_=(path,options)=>{
  const [root,id]=path.split("/");
  assert.equal(root,"associatech_dz_field_reports");
  assert.equal(options.method,"put");
  (db[root]||={})[id]=JSON.parse(options.payload);
};
ctx.fetch=async(_,req)=>{
  const p=JSON.parse(req.body);
  return {json:async()=>({ok:true,key:hmac(props.MEMBER_LABEL_ROOT_V2,"ATDZ-LABEL2|"+p.wilaya+"|"+p.assocId).toString("base64")})};
};
(async()=>{
  const s=S.normalize(seed.build("MODEL_16"));s.meta.demoModelId="MODEL_16";
  await w.AT_FLOWS.prepareModelAccounts(prev,s,true,rep.id);
  const d=s.dossiers.find(x=>x.modelCase==="ROUNDTRIP");
  assert.ok(!d.repSession && !d.time && !d.submittedAt);
  Object.assign(d,{submittedAt:new Date(Date.now()+3600000).toISOString().slice(0,10),time:new Date(Date.now()+3600000).toISOString().slice(11,16),appointmentConfirmed:true});
  await w.AT_FLOWS.prepareRepSession(d);
  const fullName="عضو تجريبي Test", nin="000000000000000002";
  const proof=await w.AT_FLOWS.memberIdentity_(d,nin,fullName,{birthDate:"2001-01-01",cardNumber:"ABC1234"});
  assert.equal(proof.identityBox.mode,"FULL");
  Object.assign(d.members[4],proof,{name:fullName});
  assert.equal(await w.AT_SYNC.replaceDemoModel(s),true);
  const src=db.associatech_dz_clubs[d.assocId].dossiers[0].members;
  assert.equal(src[4].name,"عضو");
  const p={operation:"startMyAssignment",wilaya:"04",repCode:"TEST",nin:rep.nin,assocId:d.assocId,dossierId:d.id,
     issuedAt:d.repSession.issuedAt,deviceId:"TEST-DEVICE"};
  const a=bridge.repAssignment_({...p,repId:rep.id},false);
  const raw=JSON.stringify(a.bundle);
  assert.equal(a.bundle.members[3].name,"عضو");
  const attempt=()=>bridge.repMobile_(p);
  assert.equal(bridge.repMobile_({...p,repCode:"invalid"}).ok,false);
  const backup=JSON.stringify(props), good=JSON.stringify(src);
  for(const [mutate,error] of [
    [m=>m[4].labelBox.iv="AAAAAAAAAAAAAAAA","REP_ROSTER_LABEL_INVALID"],
    [m=>m[4].identityBox.salt="","REP_ROSTER_IDENTITY_INVALID"],
    [m=>m[4].ninTag=m[3].ninTag,"REP_ROSTER_IDENTITY_INVALID"],
    [m=>m[4].mailId=m[3].mailId,"REP_ROSTER_INVALID"],
    [m=>delete m[4].paid,"REP_ROSTER_INVALID"],
    [m=>m[3].name="عضو","REP_ROSTER_LABEL_INVALID"]
  ]){
    mutate(src);assert.equal(attempt().error,error);assert.equal(JSON.stringify(props),backup);
    src.splice(0,src.length,...JSON.parse(good));
  }
  db.associatech_dz_field_reports||={};
  const initialDb=JSON.stringify(db), initialProps=JSON.stringify(props);
  const start=attempt();assert.equal(start.ok,true,start.error);
  const members=start.bundle.members;
  assert.equal(members[3].name,rep.fullName);assert.equal(members[3].paid,true);
  assert.equal(members[4].name,fullName);assert.equal(members[4].paid,false);
  for(const [i,n] of [[3,rep.nin],[4,nin]]){
    const m=members[i],mode=i===3?"NIN":"FULL";
    assert.equal(m.id,"M-"+(i+1));
    const tag=digest("ATDZ-NIN2|"+n);
    const ref=hmac(start.grant,["ATDZ-MATCH2",start.bundle.sessionId,mode,tag].join("|")).toString("hex");
    assert.equal(m.identityMatch.ref,ref);
    assert.equal(m.identityMatch.mode,mode);
    assert.ok(!JSON.stringify(m).includes(n));
    assert.ok(!("labelBox" in m||"ninTag" in m||"nin" in m));
  }
  assert.equal(bridge.repMobile_({...p,deviceId:"OTHER"}).error,"REP_DEVICE_BOUND");
  assert.equal(attempt().grant,start.grant);
  assert.equal(JSON.stringify(a.bundle),raw);
  const restored=bridge.repGrant_({deviceId:p.deviceId,grant:start.grant},false);
  assert.equal(restored.g.fingerprint,a.fingerprint);
  assert.equal(JSON.stringify(restored.a.bundle),raw);
  assert.equal(JSON.stringify(src),good);
  assert.ok(!JSON.stringify(props).includes(fullName));
  const savedDb=initialDb, savedProps=initialProps;
  const reset=()=>{db=JSON.parse(savedDb);for(const k of Object.keys(props))delete props[k];Object.assign(props,JSON.parse(savedProps));};
  const date=bridge.fieldTime_(d);
  let now=date-3600001;
  bridge.Date=class extends Date{constructor(...args){super(...(args.length?args:[now]));} static now(){return now;}};
  const versions=JSON.stringify([s.accounts,s.settings,s.permissions,s.representatives,s.meta]);
  reset();
  const modern={...p,fieldVersion:1};
  assert.equal(bridge.repMobile_(modern).error,"REP_SESSION_TOO_EARLY");
  now++;
  const claim=bridge.repMobile_(modern);
  assert.equal(claim.bundle.field.phase,"RESERVED");
  const sid=claim.bundle.sessionId, live=()=>db.associatech_dz_field_reports["LIVE-"+sid];
  assert.equal(live().phase,"RESERVED");
  const mobile=(operation,extra={})=>bridge.repMobile_({operation,grant:claim.grant,deviceId:p.deviceId,...extra});
  const snapshot={attendanceSheet:[{memberId:"M-4",signed:true}],officialAttendees:[],votedIds:[],notes:"test-only"};
  const cp={revision:0,requestId:"check1",phase:"ATTENDANCE",snapshot};
  assert.equal(mobile("syncCheckpoint",cp).error,"REP_RECEIPT_REQUIRED");
  assert.equal(mobile("confirmReceipt").phase,"RECEIVED");
  assert.equal(mobile("confirmReceipt").revision,0);
  assert.equal(mobile("syncCheckpoint",{...cp,snapshot:{...snapshot,nin:"redacted"}}).error,"REP_CHECKPOINT_INVALID");
  assert.equal(mobile("syncCheckpoint",{...cp,snapshot:{...snapshot,attendanceSheet:[{memberId:"M-999",signed:true}]}}).error,"REP_CHECKPOINT_INVALID");
  assert.equal(mobile("syncCheckpoint",cp).revision,1);
  assert.equal(mobile("syncCheckpoint",cp).revision,1);
  assert.equal(mobile("syncCheckpoint",{...cp,phase:"OPEN"}).error,"REP_CHECKPOINT_CONFLICT");
  assert.equal(live().summaryCounts.personal,1);
  assert.equal(live().summaryCounts.paid,1);
  assert.ok(!JSON.stringify(live()).includes("test-only"));
  now=date+7200000;
  bridge.checkFieldDeadlines();
  assert.equal(live().phase,"ATTENDANCE");
  assert.equal(mobile("readCheckpoint").snapshot.notes,"test-only");
  w.state=s;
  const project=()=>{
    const report=live();
    w.AT_SYNC.mergeFieldReports({exists:()=>true,key:report.id,val:()=>report},true);
    assert.ok(!s.results.find(r=>r.id===report.id));
    return S.fieldRecord(d);
  };
  assert.equal(project().phase,"ATTENDANCE");
  assert.equal(S.canAmendMeeting(d),false);
  assert.equal(S.fieldLock(d.assocId).review,false);
  const pause={revision:1,requestId:"pause",kind:"PAUSE",reason:"test emergency",repCode:"TEST"};
  assert.equal(mobile("emergencySession",{...pause,repCode:"wrong"}).error,"REP_ACCOUNT_INVALID");
  assert.equal(mobile("emergencySession",{...pause,reason:" "}).error,"REP_REASON_REQUIRED");
  assert.equal(mobile("emergencySession",pause).phase,"PAUSED");
  assert.equal(live().emergencyReason,pause.reason);
  assert.equal(live().emergencySnapshot.notes,"test-only");
  assert.equal(mobile("syncCheckpoint",{...cp,revision:2}).error,"REP_SESSION_PAUSED");
  assert.equal(mobile("confirmSessionEnd",{repCode:"TEST"}).error,"REP_SESSION_PAUSED");
  const move={...modern,deviceId:"DEVICE2",operation:"transferSession",requestId:"handover",revision:2,epoch:0,confirmTransfer:true};
  assert.equal(bridge.repMobile_({...move,repCode:"wrong"}).error,"REP_ACCOUNT_INVALID");
  assert.equal(bridge.repMobile_({...move,revision:1}).error,"REP_CHECKPOINT_CONFLICT");
  const transferred=bridge.repMobile_(move);
  assert.ok(transferred.ok,transferred.error);
  assert.equal(transferred.bundle.field.snapshot.notes,"test-only");
  assert.equal(transferred.bundle.field.phase,"PAUSED");
  assert.equal(transferred.bundle.field.epoch,1);
  assert.equal(bridge.repMobile_(move).grant,transferred.grant);
  assert.notEqual(transferred.grant,claim.grant);
  assert.equal(mobile("confirmSessionEnd",{repCode:"TEST"}).error,"REP_DEVICE_REVOKED");
  assert.equal(mobile("syncCheckpoint",cp).error,"REP_DEVICE_REVOKED");
  assert.equal(mobile("submitFieldReport").error,"REP_DEVICE_REVOKED");
  const next=(operation,extra={})=>bridge.repMobile_({operation,deviceId:move.deviceId,grant:transferred.grant,...extra});
  assert.equal(next("resumeSession",{repCode:"TEST",revision:2,requestId:"resume"}).phase,"ATTENDANCE");
  const end={kind:"END",revision:3,reason:"exception",requestId:"end",repCode:"TEST"};
  assert.equal(next("emergencySession",end).phase,"EMERGENCY");
  assert.equal(next("emergencySession",end).revision,4);
  assert.equal(next("submitFieldReport").error,"REP_SESSION_CLOSED");
  assert.equal(project().review,true);
  assert.equal(S.fieldRecord({...d,convocationRound:2}),null);
  assert.equal(S.fieldRecord({...d,repSession:{...d.repSession,codeHash:"b".repeat(64)}}),null);
  reset();
  now=date+7199999;
  bridge.checkFieldDeadlines();
  assert.ok(!live());
  now++;
  bridge.checkFieldDeadlines();
  assert.equal(live().phase,"NOT_HELD");
  assert.equal(bridge.repMobile_(modern).error,"REP_SESSION_CLOSED");
  assert.equal(project().review,true);
  assert.equal(live().rev,1);
  bridge.checkFieldDeadlines();
  assert.equal(live().rev,1);
  assert.equal(JSON.stringify([s.accounts,s.settings,s.permissions,s.representatives,s.meta]),versions);
  console.log("PASS: deadline, reservation, receipt, checkpoints, emergency, takeover, revoked device, field lock, no fake PV");
  console.log("PASS: model 16, NIN and FULL labels, V3 references, integrity failures before writes, stable fingerprint and device");
})().catch(e=>{console.error(e);process.exitCode=1});
