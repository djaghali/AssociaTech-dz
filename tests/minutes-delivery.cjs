const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const read=p=>fs.readFileSync(p,'utf8');
const stored=[],sent=[], props=new Map(), queue=new Map();
props.set("CENTRAL_EMAIL","central@example.invalid");
const user={role:'INSPECTION',username:'INS-MODEL_3-04',wilaya:'04'};
const grant={role:user.role,wilaya:'04',loginEmail:'owner@example.org',allow:['minutesOnly']};
const arc={id:'ARC-1',assocId:'A',assocName:'Club',repId:'R',dossierId:'D',wilaya:'04',inspectionVisa:'INS/04/1',visaDate:'2026-12-28',accreditedAt:'2026-12-28',paperDocumentsConfirmed:true};
const rep={id:'R',wilaya:'04',email:'rep@example.org',status:'APPROVED'};
const club={id:'A',wilaya:'04',email:'club@example.org'};
const records={'associatech_dz_archive/ARC-1':arc,'associatech_dz_clubs/A':{club,wilaya:'04',dossiers:[{id:'D',repId:'R',assocId:'A',wilaya:'04',approvedArchiveId:arc.id}]},'associatech_dz_governance/wilaya_04/representatives':[rep]};
const srv=vm.createContext({console,PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)})},
  CacheService:{getScriptCache:()=>({get:()=>null,put(){}})},MailApp:{sendEmail:(...args)=>sent.push(args)}});
vm.runInContext(read('apps-script/Code.gs'),srv);
Object.assign(srv,{jsonOut_:x=>x,withScriptLock_:fn=>fn(),bridgeGoogleEmail_:()=>grant.loginEmail,bridgeDigest_:v=>v,firebaseMailRecord_:k=>records[k],reportPdf_:()=>({pdf:true,getName:()=>"test.pdf"}),getOrCreateFolder_:()=>({createFile:b=>stored.push(b)}),storeScope_:()=>{},existingUpload_:()=>stored[0]});
const call=d=>srv.doPost({postData:{contents:JSON.stringify(d)}});
const auth={...user,idToken:'fake.token'};
let seq=0;
const w={currentUser:user,AT_CONFIG:{firebase:{apiKey:'fake'},staticBridgeUrl:'test'},AT_UTILS:{uid:k=>k+'-'+(++seq)},getPortalBridgeToken:async interactive=>{assert.equal(interactive,false);return 'fake.token'},
  AT_STATE:{getSyncQueue:()=>[...queue.values()],enqueueSyncOp:o=>queue.set(o.id,{...o,retries:1}),dequeueSyncOp:id=>queue.delete(id)},state:{representatives:[rep]}};
const client=vm.createContext({window:w,console,setTimeout,clearTimeout,fetch:async(url,req)=>({ok:true,json:()=>call(JSON.parse(req.body))})});
for(const file of ['firebase-sync','email-bridge'])vm.runInContext(read('js/'+file+'.js'),client);
const flow=read('js/workflows.js');
vm.runInContext('const M=window.AT_MAIL;'+flow.slice(flow.indexOf('const noticeTarget ='),flow.indexOf('const entityNoticeKind'))+flow.slice(flow.indexOf('async function deliverMinutes'),flow.indexOf('async function sendRepSession')),client);
client.findA=()=>club;
(async()=>{
  assert.equal((await client.deliverMinutes(arc,'subject','body')).ok,false);
  assert.equal(queue.size,2);
  assert.ok([...queue.values()].every(o=>o.lastError==='BRIDGE_CREDENTIAL_REJECTED'));
  props.set('INSPECTION_MINUTES_OWNER_SHA256',grant.loginEmail);
  for (const kind of ['inspection','bureau','directorate']) {
    const t={email:'old@example.org',notificationEmail:'office@example.org'};
    assert.equal(srv.officialAddress_({kind},t,false),'central@example.invalid');
    assert.equal(srv.officialAddress_({kind},t,true),t.notificationEmail);
    assert.equal(srv.officialAddress_({kind},{email:t.email},true),'central@example.invalid');
  }
  for (const kind of ['representative','association','members']) {
    assert.equal(srv.officialAddress_({kind},{email:'own@example.org'},true),'own@example.org');
    assert.equal(srv.officialAddress_({kind},{email:'missing@example.invalid'},true),'');
  }
  const preview=()=>call({action:"previewMinutes",mode:"registered",portalAuth:auth,reportId:arc.id,recipient:{kind:"association",id:"A",wilaya:"04"},previewOnly:true});
  assert.equal(preview().sent,false);
  assert.equal(sent.length,0);
  for(let i=1;i<=69;i++){
    const wilaya=String(i).padStart(2,'0');
    assert.equal(call({action:'authorize',portalAuth:{...auth,wilaya,username:'INS-MODEL_2-'+wilaya}}).ok,true);
  }
  assert.equal(call({action:'registeredNotice',mode:'registered',reportId:arc.id,recipient:{kind:'association',wilaya:'05',id:'A'},portalAuth:auth}).ok,false);
  for(const action of ['upload','file','mail','inbox','registeredNotice','noticeSettings'])
    assert.equal(call({action,portalAuth:auth}).error,'BRIDGE_OPERATION_FORBIDDEN');
  assert.equal(call({action:'authorize',portalAuth:{...auth,wilaya:'05'}}).ok,false);
  assert.equal(call({action:'authorize',portalAuth:{...auth,role:'ADMIN-ALL'}}).ok,false);
  assert.equal(await w.AT_MAIL.restoreBridge(),true);
  await new Promise(done=>setTimeout(done,1500));
  assert.equal(queue.size,0);
  assert.equal(preview().sent,true);
  assert.equal(stored.length,1);
  assert.deepEqual(sent.map(a=>a[0]).sort(),[club.email,rep.email]);
  assert.ok(sent.every(a=>a[3].attachments[0].pdf && a[1].includes(arc.inspectionVisa)));
  assert.equal((await client.deliverMinutes(arc,'subject','body')).ok,true);
  assert.equal(sent.length,2);
  delete arc.accreditedAt;
  assert.equal((await client.deliverMinutes(arc,'subject','body')).ok,false);
  assert.equal(sent.length,2);
  console.log('PASS: silent recovery, two scoped PDFs, deduplication, denied operations, wrong role/province, unapproved minutes');
})().catch(e=>{console.error(e);process.exitCode=1});
