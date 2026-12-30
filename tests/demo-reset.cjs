const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const w={crypto:require("node:crypto").webcrypto,addEventListener(){},App:{role:()=>"ADMIN-ALL",isNat:()=>true}};
const ctx=vm.createContext({window:w,structuredClone,TextDecoder,TextEncoder,btoa,atob,document:{getElementById(){return null}},console,crypto:require("node:crypto").webcrypto,localStorage:{getItem(){return null},setItem(){}},setTimeout,clearTimeout});
const load=p=>fs.readFileSync("js/"+p+".js","utf8");
for(const p of ["config","permissions","seed","state","demo","firebase-sync"]) vm.runInContext(load(p).replace("    replaceDemoModel,","    mergeGovDocs,mergeFieldReports,replaceDemoModel,"),ctx);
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
  }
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
  w.UI={formModal:async()=>({confirm:true,model:"MODEL_16"}),openModal:(t,m)=>modal=m,toast:m=>modal=m};
  w.App.render=()=>{};w.AT_SYNC.attachRealtimeListeners=()=>{};
  w.FB.get=async path=>({exists:()=>db[path]!=null,val:()=>structuredClone(db[path]??null)});
  w.FB.update=async(_,changes)=>{db=structuredClone(changes);writes++};
  w.currentUser.code=w.state.accounts.find(x=>x.role==="ADMIN-ALL").code;
  await w.AT_FLOWS.installDemoModel(true);
  assert.equal(writes,1,modal);assert.ok(w.state.meta.demoEmpty);assert.equal(table.size,1);
  await w.AT_FLOWS.installDemoModel(false);
  assert.equal(writes,2,modal);assert.equal(w.state.meta.demoModelId,"MODEL_16");
  assert.equal(w.state.dossiers.filter(d=>d.repSession).length,0);
  await w.AT_FLOWS.installDemoModel(false);
  assert.equal(writes,3,modal);assert.equal(table.size,1);
  console.log("PASS verified backup, corrupt backup refused, admin scope, empty reload, all 18 clean builds and election links");
}
test().catch(e=>{console.error(e);process.exitCode=1});
