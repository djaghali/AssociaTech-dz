const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const w={crypto:require("node:crypto").webcrypto,addEventListener(){},App:{role:()=>"ADMIN-ALL",isNat:()=>true}};
const ctx=vm.createContext({window:w,structuredClone,TextDecoder,TextEncoder,btoa,atob,document:{getElementById(){return null}},console,crypto:require("node:crypto").webcrypto,localStorage:{getItem(){return null},setItem(){}},setTimeout,clearTimeout});
const load=p=>fs.readFileSync("js/"+p+".js","utf8");
for(const p of ["config","permissions","seed","state","demo","firebase-sync"]) vm.runInContext(load(p).replace("    replaceDemoModel,","    mergeGovDocs,mergeFieldReports,replaceDemoModel,"),ctx);
let bridgeCalls=0,permit=false;
w.AT_MAIL={cleanupDemo:async p=>{
  bridgeCalls++;
  if(!permit)return {ok:false,error:"BRIDGE_CREDENTIAL_REJECTED"};
  return p.preflight?{ok:true,before:Date.now()}:{ok:true};
}};
vm.runInContext(load("workflows").replace("return {\n    createAssoc","return {\n    prepareRepSession,prepareModelAccounts,createAssoc"),ctx);
const seed=w.AT_SEED, S=w.AT_STATE;
const bridge=vm.createContext({console,PropertiesService:{getScriptProperties:()=>({getProperty:()=>null})}});
vm.runInContext(fs.readFileSync("apps-script/Code.gs","utf8"),bridge);
bridge.bridgeDigest_=s=>require("node:crypto").createHash("sha256").update(s).digest("hex");
const rep={id:"REAL-test",wilaya:"04",fullName:"Synthetic",nin:"000000000000000001",status:"APPROVED",accessCode:"TEST",email:"test@example.org",identityBox:{test:true}};
w.currentUser={role:"ADMIN-ALL",username:"admin",wilaya:"00"};
const previous=S.normalize(seed.build("MODEL_3"));
previous.representatives.push(rep);
w.currentUser.code=previous.accounts.find(x=>x.role==="ADMIN-ALL").code;
const D=w.AT_DEMO;
const cache=new Map();
const store=async(k,v)=>v===undefined?cache.get(k):v===null?cache.delete(k):cache.set(k,structuredClone(v));
const gov={national_summary:structuredClone(previous)};
const data={governance:gov,clubs:previous.associations.map(club=>({club})),files:null};
let written;
// Only local doubles. Exercise the actual recipient lookup up to the transport.
const sent=[];
Object.assign(bridge,{
  firebaseMailRecord_:path=>path.split("/").reduce((obj,key)=>obj?.[key],written),
  withScriptLock_:fn=>fn(),jsonOut_:x=>x,
  CacheService:{getScriptCache:()=>({get:()=>null,put(){}})},
  sendGmail_:to=>sent.push(to)
});
function checkRoutes(s){
  const d=s.dossiers.find(d=>d.practiceMemberId)||s.dossiers[0];
  const m=d.members.find(m=>m.mailId===d.practiceMemberId)||d.members[0];
  const virtual=s.representatives.find(r=>r.source==="MODEL" && r.status==="APPROVED");
  assert.match(m.email,/^popip0001000\+.+@gmail\.com$/);
  const routes=[
    [{kind:"association",id:d.assocId,wilaya:d.wilaya},seed.demoMailbox("association")],
    [{kind:"members",id:m.mailId,assocId:d.assocId,dossierId:d.id,wilaya:d.wilaya},m.email],
    [{kind:"representative",id:virtual.id,wilaya:virtual.wilaya},seed.demoMailbox("rep")],
    [{kind:"representative",id:rep.id,wilaya:rep.wilaya},rep.email]
  ];
  for(const [recipient,expected] of routes){
    const n=sent.length;
    const r=bridge.sendRoutedNotice_({recipient,mode:"registered",noticeType:"NOTICE",
      subject:"[AssociaTech-DZ] Test",body:"Offline",noticeId:"MAIL-NOTICE-"+n},{wilaya:"*"},false);
    assert.equal(r.mailSent,true,r.error);
    assert.equal(sent.length,n+1);
    assert.equal(sent[n],expected);
  }
}
function checkRestore(s,prev){
  const copy=structuredClone(s);
  const mark=r=>{r.email="old@example.invalid";};
  for(const a of copy.associations){
    assert.equal(a.email,seed.demoMailbox("association"));
    mark(a);
    for(const m of a.members){
      assert.match(m.email,/^popip0001000\+.+@gmail\.com$/);
      mark(m);
    }
  }
  for(const d of copy.dossiers)if(d.status!=="HELD")for(const m of d.members){
    if(m.mailId===d.practiceMemberId)m.email="test+old@example.org";
    else mark(m);
  }
  for(const r of [...copy.candidates,...copy.appeals,...copy.representatives])if(r.source==="MODEL")mark(r);
  seed.carryDemoAccounts(prev,copy,gov,null);
  for(const k of ["associations","dossiers","candidates","appeals","representatives","archive","settings","permissions"])
    assert.ok(JSON.stringify(copy[k])===JSON.stringify(s[k]),s.meta.demoModelId+" restore "+k);
  return copy;
}
w.FB={db:{},ref:(db,path)=>path,get:async()=>({exists:()=>true,val:()=>gov}),update:async(_,data)=>{written=data}};
async function test(){
  w.state=previous;
  previous.pendingQueue=[{kind:"EMAIL_NOTICE"}];
  previous.notifications=[{id:"test"}];
  previous.meta.demoModelId="MODEL_3";
  D.check(data,previous);
  assert.throws(()=>D.check({...data,clubs:[{clubId:"real"}]},previous),/NON_DEMO/);
  assert.throws(()=>D.check({...data,archive:[{assocId:"real"}]},previous),/NON_DEMO/);
  const local=S.serializeStateForLocal(previous);
  await D.saveBackup(data,local,store);
  assert.equal(cache.size,1);
  await assert.rejects(D.saveBackup(data,local,async(k,v)=>{
    if(v)return store(k,v);
    const value=structuredClone(cache.get(k));value.iv[0]^=1;return value;
  }));
  const next=D.blank(previous);
  await w.AT_FLOWS.prepareModelAccounts(previous,next,false);
  D.preserve(previous,next,gov);
  const eq=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b));
  eq(next.permissions,previous.permissions);
  eq(next.representatives,[rep]);
  assert.ok(next.accounts.every(x=>x.role!=="CLUB"));
  w.currentUser.role="DJS-BUREAU";
  assert.ok(!D.allowed());assert.equal(await w.AT_SYNC.replaceDemoModel(next),false);
  assert.ok(!written);
  w.currentUser.role="ADMIN-ALL";
  assert.ok(await w.AT_SYNC.replaceDemoModel(next));
  const roots=Object.fromEntries(Object.entries(w.AT_CONFIG.collections).map(([key,path])=>[key,written[path]]));
  D.verify(roots,next);
  for(const k of ["clubs","dossiers","fieldReports","files","audit","archive"])assert.equal(roots[k],null);
  w.state=previous;
  w.AT_SYNC.mergeGovDocs([{key:"national_summary",exists:()=>true,val:()=>({...roots.governance.national_summary,opId:"remote"})}]);
  assert.ok(w.state.meta.demoEmpty);
  for(const k of ["associations","dossiers","notifications","pendingQueue","archive","files","fieldReports"])assert.equal(w.state[k].length,0);
  eq(w.state.representatives.map(({updatedAt,...r})=>r),[rep]);
  gov.national_summary=roots.governance.national_summary;
  for(const id of Object.keys(seed.DEMO_MODELS)){
    const s=S.normalize(seed.build(id));
    s.meta.demoModelId=id;
    await w.AT_FLOWS.prepareModelAccounts(next,s,true,rep.id);
    D.preserve(next,s,gov);
    assert.ok(s.associations.every(x=>x.registerEstablished));
    for(const c of s.candidates.filter(x=>x.status==="APPROVED")){
      const a=s.associations.find(x=>x.id===c.assocId);
      assert.equal(a.members.filter(m=>m.mailId===c.mailId && m.nin===c.nin).length,1);
    }
    assert.ok(await w.AT_SYNC.replaceDemoModel(s));
    D.verify(Object.fromEntries(Object.entries(w.AT_CONFIG.collections).map(([key,path])=>[key,written[path]])),s);
    checkRoutes(s);
    const restored=checkRestore(s,next);
    assert.ok(await w.AT_SYNC.replaceDemoModel(restored));
    checkRoutes(restored);
  }
  assert.equal(sent.length,144);
  const collision=S.normalize(seed.build("MODEL_16",{member:rep.email}));
  await w.AT_FLOWS.prepareModelAccounts(next,collision,true,rep.id);
  const meeting=collision.dossiers.find(d=>d.practiceMemberId);
  const member=meeting.members.find(m=>m.mailId===meeting.practiceMemberId);
  assert.match(member.email,/^popip0001000\+.+@gmail\.com$/);
  assert.equal(collision.associations.find(a=>a.id===meeting.assocId).members.find(m=>m.mailId===member.mailId).email,member.email);
  assert.equal(collision.representatives.find(r=>r.id===rep.id).email,rep.email);
  console.log("PASS: 18 builds and 18 restores, 144 offline mail routes");
  // Drive the admin action with isolated IndexedDB and database doubles.
  let modal,db=structuredClone(written),writes=0;
  const table=new Map();
  ctx.indexedDB={open(){
    const req={result:{close(){},transaction(){
      const tx={objectStore:()=>({get:k=>({result:table.get(k)}),delete:k=>({result:table.delete(k)}),
        put:(v,k)=>({result:table.set(k,structuredClone(v))})})};
      queueMicrotask(()=>tx.oncomplete());return tx;
    }}};
    queueMicrotask(()=>req.onsuccess());return req;
  }};
  ctx.localStorage.removeItem=()=>{};
  let choice={confirm:true,model:"MODEL_16",practice:true},logouts=0;
  w.App.logout=async()=>{logouts++};
  w.UI={formModal:async()=>choice,openModal:(t,m)=>modal=m,toast:m=>modal=m};
  w.App.render=()=>{};w.AT_SYNC.attachRealtimeListeners=()=>{};
  w.FB.get=async path=>({exists:()=>db[path]!=null,val:()=>structuredClone(db[path]??null)});
  w.FB.update=async(_,changes)=>{db=structuredClone(changes);writes++};
  w.currentUser.code=w.state.accounts.find(x=>x.role==="ADMIN-ALL").code;
  await w.AT_FLOWS.installDemoModel(true);
  assert.equal(writes,0,modal);
  assert.equal(bridgeCalls,1);
  permit=true;
  await w.AT_FLOWS.installDemoModel(true);
  assert.equal(bridgeCalls,3);
  permit=false;
  assert.equal(writes,1,modal);assert.ok(w.state.meta.demoEmpty);assert.equal(table.size,1);
  await w.AT_FLOWS.installDemoModel(false);
  assert.equal(writes,2,modal);assert.equal(w.state.meta.demoModelId,"MODEL_16");
  assert.equal(w.state.dossiers.filter(d=>d.repSession).length,0);
  await w.AT_FLOWS.installDemoModel(false);
  assert.equal(writes,2,"active without reset must not replace");
  assert.equal(logouts,1);
  w.state.associations[0].testNote="saved in 16";
  w.state.associations[0].email="association.model_16.04.01@example.invalid";
  w.state.associations[0].members[0].email="member.model_16.04.01-1@example.invalid";
  w.state.associations[0].members[1].email="custom@example.org";
  const permissions=JSON.stringify(w.state.permissions);
  choice.model="MODEL_18";
  await w.AT_FLOWS.installDemoModel();
  assert.equal(writes,3,modal);
  assert.equal(w.state.associations.length,350);
  assert.equal(w.state.meta.previousModel,"MODEL_16");
  w.state.associations[0].testNote="saved in 18";
  await w.AT_FLOWS.restorePreviousModel();
  assert.equal(writes,4,modal);
  assert.equal(w.state.associations[0].testNote,"saved in 16");
  assert.equal(w.state.associations[0].email,seed.demoMailbox("association"));
  assert.equal(w.state.associations[0].members[0].email,seed.demoEmail("member","04","01-1","MODEL_16"));
  assert.equal(w.state.associations[0].members[1].email,"custom@example.org");
  await w.AT_FLOWS.installDemoModel();
  assert.equal(writes,5,modal);
  assert.equal(w.state.associations[0].testNote,"saved in 18");
  choice.reset=true;
  await w.AT_FLOWS.installDemoModel();
  assert.equal(writes,6,modal);
  assert.equal(w.state.associations[0].testNote,undefined);
  assert.equal(w.state.associations.length,350);
  await w.AT_FLOWS.restorePreviousModel();
  assert.equal(writes,7,modal);
  assert.equal(w.state.associations[0].testNote,"saved in 18");
  assert.equal(bridgeCalls,3);
  assert.equal(logouts,6);
  assert.equal(JSON.stringify(w.state.permissions),permissions);
  assert.equal(w.state.representatives.filter(r=>r.id===rep.id && r.accessCode===rep.accessCode).length,1);
  assert.ok(table.has("MODEL_16"));
  assert.ok(table.has("previous"));
  // Simulate a saved local copy of the original five-club performance model.
  const snapshots=new Map([["MODEL_13","active"],["MODEL_16","other"],["previous",JSON.stringify({meta:{demoModelId:"MODEL_13"}})]]);
  const scopedStore=async(k,v)=>v===null?snapshots.delete(k):snapshots.get(k);
  await D.clearHistory(scopedStore,"MODEL_13");
  assert.deepEqual([...snapshots],[["MODEL_16","other"]]);
  const old=JSON.parse(table.get("MODEL_18"));
  old.associations=old.associations.slice(0,5);
  const ids=new Set(old.associations.map(a=>a.id));
  for(const key of ["dossiers","candidates","appeals","results","archive","accounts"])
    old[key]=old[key].filter(r=>!r.assocId || ids.has(r.assocId));
  choice.model="MODEL_16";choice.reset=false;
  await w.AT_FLOWS.installDemoModel();
  table.set("MODEL_18",JSON.stringify(old));
  choice.model="MODEL_18";
  await w.AT_FLOWS.installDemoModel();
  assert.equal(w.state.associations.length,5,modal);
  choice.reset=true;
  await w.AT_FLOWS.installDemoModel();
  assert.equal(w.state.associations.length,350,modal);
  await w.AT_FLOWS.restorePreviousModel();
  assert.equal(w.state.associations.length,5,modal);
  assert.equal(bridgeCalls,3);
  console.log("PASS verified backup, corrupt backup refused, admin scope, empty reload, all 18 clean builds and election links");
}
test().catch(e=>{console.error(e);process.exitCode=1});
