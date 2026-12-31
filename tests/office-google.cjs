const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const props=new Map(), owner="central@example.org", privateEmail="personal@example.org";
const grants=[{role:"ADMIN-ALL",username:"admin",wilaya:"*",driveOnly:true,allow:["ping","file","upload"]}];
props.set("PORTAL_STATIC_BRIDGE_GRANTS",JSON.stringify(grants));props.set("CENTRAL_EMAIL",owner);
const properties={getProperty:k=>props.get(k)||null,setProperty:(k,v)=>props.set(k,v),deleteProperty:k=>props.delete(k)};
const srv=vm.createContext({PropertiesService:{getScriptProperties:()=>properties},console});
vm.runInContext(fs.readFileSync("apps-script/Code.gs","utf8"),srv);
const central="central.mock", personal="other.mock", data=new Map(), storage=new Map();
const w={crypto:require('node:crypto').webcrypto,addEventListener(){},App:{role:()=>w.currentUser.role,render(){}}};
const ctx=vm.createContext({window:w,console,structuredClone,crypto:w.crypto,TextEncoder,TextDecoder,btoa,atob,
  localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
  fetch:async(_,req)=>({ok:true,json:()=>srv.doPost({postData:{contents:req.body}})})});
for(const f of ["config","permissions","seed","state","demo","email-bridge","drive-sync"])
  vm.runInContext(fs.readFileSync("js/"+f+".js","utf8"),ctx);
const model=w.AT_SEED.build("MODEL_13");w.state=model;
model.meta.demoModelId="MODEL_13";
const gov={...model,permissions:Object.fromEntries(Object.entries(model.permissions).map(([k,v])=>[k.replaceAll(".","_"),v])),demoModelId:"MODEL_13"};
const clubs=Object.fromEntries(model.associations.map(club=>[club.id,{club}]));
let content="",modal="",choice="personal";
Object.assign(srv,{bridgeDigest_:s=>s,bridgeGoogleEmail_:t=>t===central?owner:t===personal?privateEmail:"",
  jsonOut_:v=>v,withScriptLock_:fn=>fn(),firebaseMailRecord_:path=>path.endsWith("national_summary")?gov:clubs,
  Utilities:{newBlob:text=>text,Charset:{UTF_8:"utf8"},computeHmacSha256Signature:(v,k)=>Array.from(require("crypto").createHmac("sha256",k).update(v).digest())},DriveApp:{Access:{PRIVATE:1},createFile:text=>{
    content=text;return {getBlob:()=>({getDataAsString:()=>content}),getSharingAccess:()=>1,getId:()=>"file-id",getSize:()=>content.length};
  }}});
w.UI={formModal:async()=>({mode:choice}),toast:(msg,status)=>assert.notEqual(status,"err",msg),openModal:t=>modal=t};
w.AT_STATE.saveState=async()=>{};
w.getPortalBridgeToken=async(interactive,slot)=>slot?personal:central;
const M=w.AT_MAIL;
const roles=["ADMIN-ALL","DJS-BUREAU","DJS-DIRECTOR","MJS-MINISTER","INSPECTION","MJS-ADMIN"];
const actor=role=>model.accounts.find(a=>a.role===role&&["04","00"].includes(a.wilaya));
const auth=(a,t=central)=>({username:a.username,entityId:a.entityId,role:a.role,wilaya:a.wilaya,idToken:t});
const check=(a,t,p={})=>{
  const portalAuth=auth(a,t);
  const input=JSON.stringify([portalAuth.idToken,a.role,a.username,a.wilaya,p.action||"authorize",p.selectedToken||""]);
  portalAuth.accountProof=require("crypto").createHmac("sha256",a.code).update(input).digest("hex");
  return srv.staticBridgeRequest_({action:"authorize",portalAuth,...p});
};
(async()=>{
  for(const role of roles){
    const a=actor(role);assert.ok(a,role);w.currentUser=a;
    assert.equal(await M.restoreBridge(),true,role);
    assert.equal(M.isDriveOnly(),role==="ADMIN-ALL");
    assert.ok(check(a,personal).error);
    assert.ok(check({...a,code:"invalid"},central).error);
    M.disconnectBridge();
  }
  const director=actor("DJS-DIRECTOR");w.currentUser=director;
  assert.ok(await M.restoreBridge());await M.chooseBridge();
  assert.ok(M.bridgeConnected());assert.equal(check(director,personal).action,"authorize");
  assert.ok(check(actor("DJS-BUREAU"),personal).error);
  assert.ok(check(director,personal,{action:"upload"}).error);
  const notice={action:"registeredNotice",mode:"registered",noticeType:"NOTICE",recipient:{kind:"association",wilaya:"04"}};
  assert.equal(check(director,personal,notice).action,"registeredNotice");
  assert.ok(check(director,personal,{...notice,recipient:{...notice.recipient,wilaya:"05"}}).error);
  assert.equal(model.entities.find(e=>e.id===director.entityId).notificationEmail,privateEmail);
  assert.equal(srv.officialAddress_({kind:"directorate"},{notificationEmail:privateEmail},false),owner);
  choice="reset";await M.chooseBridge();assert.ok(check(director,personal).error);
  assert.equal(model.entities.find(e=>e.id===director.entityId).notificationEmail,"");
  w.currentUser=actor("ADMIN-ALL");assert.ok(check(w.currentUser,central,notice).error);
  assert.ok(await M.restoreBridge());assert.equal((await M.cleanupDemo({preflight:true,associations:Object.keys(clubs)})).ok,true);
  w.AT_SYNC={isCloudLoading:()=>false,getDataSyncQueue:()=>[]};
  w.AT_DEMO.read=async()=>({governance:{national_summary:gov},clubs});
  await w.AT_DRIVE_SYNC.pushBackup();
  assert.match(modal,/تم التحقق/);
  const copy=JSON.parse(content);
  assert.equal(copy.associations.length,242);
  assert.equal(copy.connection.staticBridgeUrl,w.AT_CONFIG.staticBridgeUrl);
  assert.equal(copy.connection.syncMode,copy.settings.syncMode);
  assert.ok(!copy.accounts.some(a=>a.code));assert.ok(!content.includes(central));
  assert.ok(!srv.officeBackup_({...copy,associations:[]}).ok);
  console.log("Six administrative roles, scoped personal link and reset, Drive backup verified");
})().catch(e=>{console.error(e);process.exitCode=1});
