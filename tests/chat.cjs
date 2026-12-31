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
const cache=new Map();
srv.CacheService={getScriptCache:()=>({get:k=>cache.get(k)||null,put:(k,v,ttl)=>{assert.equal(ttl,90);cache.set(k,v)}})};
(async()=>{
  const before=JSON.stringify(model),d=actor("DJS-DIRECTOR"),b=actor("DJS-BUREAU"),i=actor("INSPECTION");
  const n="1".repeat(32),m="2".repeat(32);
  const call=(a,to,nonce,extra={})=>{w.currentUser=a;return M.officeSignal({to,nonce,...extra})};
  const a=await call(d,b.role,n);
  assert.equal(a.ok,true,JSON.stringify(a));assert.equal(a.remote,null);
  assert.equal((await call(b,d.role,m)).remote,n);
  assert.equal((await call(i,d.role,m)).remote,null);
  const sdp="v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";
  assert.equal((await call(d,b.role,n,{peer:m,sdp})).ok,true);
  assert.equal((await call(b,d.role,m)).sdp,sdp);
  assert.equal((await call(d,b.role,n,{peer:m,sdp:"message"})).ok,false);
  assert.equal((await call(d,b.role,n,{peer:m,sdp:sdp+"m=audio 0"})).ok,false);
  assert.equal((await call(d,d.role,n)).ok,false);
  assert.equal((await call({...b,code:"incorrect"},d.role,m)).ok,false);
  for(const role of ["CLUB","REP","ADMIN-ALL","MJS-MINISTER","MJS-ADMIN"])assert.equal((await call({role},b.role,m)).ok,false);
  const other=model.accounts.find(a=>a.role===b.role&&a.wilaya!=="04");
  assert.ok(other);assert.equal((await call(other,d.role,m)).remote,null);
  assert.equal(JSON.stringify(model),before);
  console.log("Verified office signal permissions, scope, cache and unchanged state");
})().catch(e=>{console.error(e);process.exitCode=1});
