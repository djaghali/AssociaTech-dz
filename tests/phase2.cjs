const assert=require('node:assert/strict'), fs=require('node:fs'),vm=require('node:vm');
const window={document:{getElementById:()=>null}}, writes=[],sent=[],auth=[],queue=[];
const memory=new Map();
const storage={getItem:k=>memory.get(k)||null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
let db={},accept=false,reason=null;
async function fetch(url,opts){
 const path='associatech_dz_governance/wilaya_04';
 if(url===window.AT_CONFIG.firebase.databaseURL+path+'/representatives.json')
   return {ok:true,json:async()=>db[path]?.representatives||[]};
 assert.equal(url,window.AT_CONFIG.staticBridgeUrl);
 const data=JSON.parse(opts.body);
 const result={ok:true,mode:'registered',canMail:true};
 if(data.action!=='noticeRouting'){
   assert.equal(data.portalAuth.idToken,'fake.google.test');
   assert.equal(data.portalAuth.wilaya,'04');
   assert.equal(data.portalAuth.role,'DJS-BUREAU');
 }
 if(data.action==='authorize')auth.push(data.portalAuth.username);
 else if(data.action==='registeredNotice'){sent.push(data);result.mailSent=true;}
 else assert.equal(data.action,'noticeRouting');
 return {ok:true,json:async()=>result};
}
window.confirm=()=>true;
const context=vm.createContext({window,console,TextEncoder,TextDecoder,structuredClone,btoa,atob,crypto:require('node:crypto').webcrypto,localStorage:storage,Date,JSON,
  document:window.document,fetch,AbortSignal,setTimeout:()=>1,clearTimeout:()=>{},navigator:{onLine:true}});
for(const name of ['config','permissions','seed','state','demo','firebase-sync','email-bridge','workflows','pages']){
 const src=fs.readFileSync('js/'+name+'.js','utf8').replace('    getLastSyncTime,','    mergeGovDocs, getLastSyncTime,');
 vm.runInContext(src,context,{filename:name});
}
window.UI={head:()=>'',table:(_,rows)=>rows.join(''),toast:()=>{},formModal:async opt=>{
  assert(!opt.fields.some(f=>f.id==='bridgeCredential'));return {confirm:accept}},askReason:async()=>reason};
window.App={vis:rows=>rows.filter(r=>r.wilaya===window.currentUser.wilaya),role:()=>window.currentUser.role,render:()=>{},isNat:()=>false};
window.getPortalBridgeToken=async interactive=>{assert.equal(interactive,false);return 'fake.google.test'};
window.FB={get:async path=>({val:()=>db[path]??null}),ref:(_,p)=>p,update:async(_,updates)=>{writes.push(updates);Object.assign(db,structuredClone(updates))}};
const {AT_STATE:S,AT_MAIL:M,AT_SYNC:sync,AT_FLOWS:F}=window;
(async()=>{
 assert.equal(window.AT_CONFIG.firebase.projectId,'associatech-dz-djf');
 assert.equal(window.AT_PERMS.getSettings({firebaseProjectId:'associatech-web'}).firebaseProjectId,'associatech-dz-djf');
 const legacy=JSON.stringify({meta:{projectId:'associatech-web'},associations:[],pendingQueue:[{kind:'FIRESTORE_BATCH'}]});
 memory.set('associatech_dz_v20_modular',legacy);
 window.state=S.loadLocal();
 assert.equal(window.state.pendingQueue.length,0);
 assert(window.state.meta.fallbackSeed);
 const cloud=window.AT_SEED.build("MODEL_2");
 const national={accounts:cloud.accounts,representatives:cloud.representatives,entities:cloud.entities,scope:'national_summary',updatedAt:'2026-01-01'};
 sync.mergeGovDocs([{exists:()=>true,key:'national_summary',val:()=>national}]);
 assert.equal(window.state.meta.demoModel,'MODEL_2');
 assert.equal(window.state.associations.length,0);
 assert(!window.state.accounts.some(a=>a.username.includes("MODEL_1-")));
 assert.deepEqual(window.state.representatives.map(r=>r.id).sort(),cloud.representatives.map(r=>r.id).sort());
 S.persistLocal();
 assert.equal(memory.get('associatech_dz_v20_modular'),legacy);
 assert.equal(S.loadLocal().meta.demoModel,'MODEL_2');
 for(const id of Object.keys(window.AT_SEED.DEMO_MODELS)){
  const state=window.state=S.normalize(window.AT_SEED.build(id));
  window.currentUser=state.accounts.find(a=>a.role==='DJS-BUREAU'&&a.wilaya==='04');
  assert.equal(window.currentUser.username,'DJS-'+id+'-04');
  const results=await Promise.all([M.restoreBridge(),M.ensureBridge()]);
  assert(results.every(Boolean));assert(M.bridgeConnected());
  const view=window.AT_PAGES.PAGES['rep-requests']();
  assert(view.includes('حذف الممثل')&&view.includes('إعادة توليد الكود'));
  M.disconnectBridge();
 }
 assert.equal(new Set(auth).size,18);assert.equal(auth.length,18);
 const s=window.state;
 const rep={id:'REP-SAMPLE',status:'APPROVED',email:'test@example.invalid',wilaya:'04',fullName:'Sample',accessCode:'REP-04-000000'};
 const other={role:'REP',entityId:'OTHER',name:'Sample',wilaya:'04',code:'unchanged',username:'other'};
 s.representatives.push(rep);s.accounts.push(other);
 const pv=JSON.stringify(s.archive);
 const view=()=>window.AT_PAGES.PAGES['rep-requests']();
 const actor=window.currentUser;
 window.currentUser={...actor,role:'MJS-MINISTER'};assert(!view().includes('حذف الممثل'));
 await F.deleteRepresentative(rep.id);await F.regenRepresentative(rep.id);
 window.currentUser=actor;
 await F.regenRepresentative(rep.id);await F.deleteRepresentative(rep.id);
 assert.equal(writes.length,0);assert.equal(sent.length,0);
 const stale={recipient:{kind:'representative',id:rep.id,wilaya:'04'},type:'REP_CODE_REGEN',body:'Code: '+rep.accessCode};
 S.enqueueSyncOp({id:'OLD',kind:'EMAIL_NOTICE',payload:stale});
 accept=true;
 await Promise.all([F.regenRepresentative(rep.id),F.regenRepresentative(rep.id)]);
 assert.equal(writes.length,1);assert.equal(sent.length,1);
 const saved=()=>db['associatech_dz_governance/wilaya_04'].representatives.find(r=>r.id===rep.id);
 assert.equal(saved().accessCode,rep.accessCode);assert.notEqual(rep.accessCode,'REP-04-000000');
 assert.equal(other.code,'unchanged');assert(sent[0].body.endsWith(rep.accessCode));assert(!S.getSyncQueue().some(o=>o.id==='OLD'));
 assert.equal((await M.postNotice(stale,'OLD')).error,'CODE_SUPERSEDED');
 reason='test removal';
 s.dossiers.push({repId:rep.id,status:'APPROVED'});await F.deleteRepresentative(rep.id);
 assert.equal(writes.length,1);s.dossiers.pop();
 await F.deleteRepresentative(rep.id);
 assert.equal(saved().status,'DELETED');assert(!saved().accessCode);assert(!saved().email);
 assert(!s.accounts.some(a=>a.entityId===rep.id));assert.equal(pv,JSON.stringify(s.archive));assert.equal(sent.length,1);
 const snap=(key,rs)=>({key,exists:()=>true,val:()=>({scope:key,updatedAt:'2099-01-01',representatives:rs}),forEach(){assert.fail('not a collection')}});
 sync.mergeGovDocs([snap('national_summary',[rep])]);
 assert(!view().includes('REP-SAMPLE'));
 const newRequest={id:'NEW',wilaya:'04',status:'PENDING',fullName:'new'};
 sync.mergeGovDocs([snap('wilaya_04',{new:newRequest})]);
 assert(s.representatives.some(r=>r.id==='NEW'));
 assert(view().includes('approveRepresentativeRequest'));
 const extra={...newRequest,id:'ANOTHER'};
 sync.mergeGovDocs([snap('wilaya_04',{new:newRequest,extra})]);
 assert(s.representatives.some(r=>r.id===extra.id));
 const outside={...newRequest,id:'OUTSIDE',wilaya:'16'};
 s.representatives.push(outside);
 await F.approveRepresentativeRequest(outside.id);
 await F.rejectRepresentativeRequest(outside.id);
 assert.equal(outside.status,'PENDING');
 assert.equal(writes.length,2);
 assert.equal(sent.length,1);
 console.log('PASS: 18 models, silent authorization, controls, permission/confirmation, RTDB roundtrip, stale notices, deletion, active assignment and archive protection');
 const snapshots=new Map();
 context.indexedDB={open:()=>{
   const request={result:{close(){},transaction(){
     const tx={objectStore(){return {
       delete(k){return {result:snapshots.delete(k)}},get(k){return {result:snapshots.get(k)}},put(data,k){snapshots.set(k,data);return {result:k}}
     }}};
     queueMicrotask(()=>tx.oncomplete());
     return tx;
   }}};
   queueMicrotask(()=>request.onsuccess());
   return request;
 }};
 let selection={confirm:true,model:'MODEL_1',reset:false};
 let loggedOut=0;
 window.UI.formModal=async()=>selection;
 let message;
 window.UI.openModal=(t,m)=>message=m;
 window.FB.get=async path=>({exists:()=>db[path]!=null,val:()=>structuredClone(db[path]??null)});
 db.associatech_dz_governance={national_summary:{demoModelId:"MODEL_18",accounts:s.accounts,settings:s.settings,permissions:s.permissions,representatives:s.representatives}};
 window.App.logout=async()=>{loggedOut++};
 await F.installDemoModel();assert.equal(snapshots.size,0);
 window.currentUser=s.accounts.find(a=>a.role==='ADMIN-ALL');
 await F.installDemoModel();
 assert.match(message,/تعارض/); assert.equal(writes.length,2);
 for(const r of s.representatives.filter(x=>["NEW","ANOTHER","OUTSIDE"].includes(x.id))) Object.assign(r,{status:"APPROVED",accessCode:"TEST-"+r.id});
 const savedNew=()=>window.state.representatives.some(r=>r.id==="NEW" && r.accessCode==="TEST-NEW");
 message="";
 const originalUpdate=window.FB.update;
 window.FB.onValue=()=>()=>{};
 window.FB.update=async()=>{throw Error('simulated refusal')};
 await F.installDemoModel();
 assert.equal(window.state,s);assert.equal(loggedOut,0);
 assert.equal(sync.getDataSyncQueue().length,0);assert.equal(writes.length,2);
 window.FB.update=originalUpdate;
 await F.installDemoModel();
 assert.equal(loggedOut,1,message);assert.equal(writes.length,3);
 assert.equal(window.state.meta.demoModelId,'MODEL_1');
 assert.equal(writes.at(-1).associatech_dz_governance.national_summary.demoModelId,'MODEL_1');
 assert.equal(writes.at(-1).associatech_dz_field_reports,null);
 assert(savedNew());
 await F.restorePreviousModel();
 assert.equal(window.state.meta.demoModelId,'MODEL_18');assert.equal(writes.length,4);
 assert(window.state.representatives.some(r=>r.id==='NEW'));
 selection={confirm:true,model:'MODEL_18',reset:true};
 await F.installDemoModel();
 assert(savedNew());
 assert.equal(writes.length,5);
 assert(snapshots.has('MODEL_1'));assert.equal(sent.length,1);
 assert.equal(memory.get('associatech_dz_v20_modular'),legacy);
 console.log("PASS: admin-only model switch, simulated failed write, independent backups, restore and single model reset");
})().catch(e=>{console.error(e);process.exitCode=1});
