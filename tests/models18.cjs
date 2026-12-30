const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const w={crypto:require("node:crypto").webcrypto,addEventListener(){},App:{role:()=>"ADMIN-ALL",isNat:()=>true}};
const ctx=vm.createContext({window:w,TextEncoder,btoa,atob,document:{getElementById(){return null}},console,crypto:require("node:crypto").webcrypto,localStorage:{getItem(){return null},setItem(){}},setTimeout,clearTimeout});
const load=p=>fs.readFileSync("js/"+p+".js","utf8");
for(const p of ["config","permissions","seed","state","firebase-sync"]) vm.runInContext(load(p).replace("    replaceDemoModel,","    mergeFieldReports,replaceDemoModel,"),ctx);
vm.runInContext(load("workflows").replace("return {\n    createAssoc","return {\n    prepareRepSession,prepareModelAccounts,createAssoc"),ctx);
const seed=w.AT_SEED, S=w.AT_STATE;
const bridge=vm.createContext({console,PropertiesService:{getScriptProperties:()=>({getProperty:()=>null})}});
vm.runInContext(fs.readFileSync("apps-script/Code.gs","utf8"),bridge);
bridge.bridgeDigest_=s=>require("node:crypto").createHash("sha256").update(s).digest("hex");
const rep={id:"REAL-test",wilaya:"04",fullName:"Synthetic",nin:"000000000000000001",status:"APPROVED",accessCode:"TEST",email:"test@example.org",identityBox:{test:true}};
w.currentUser={role:"ADMIN-ALL",username:"admin",wilaya:"00"};
const previous=S.normalize(seed.build("MODEL_3"));
previous.representatives.push(rep);
previous.entities[0].notificationUpdatedAt="2026-12-28";
previous.entities[0].notificationEmail="test@example.org";
let written;
w.FB={db:{},ref:(db,path)=>path,get:async()=>({exists:()=>true,val:()=>({national_summary:previous,wilaya_04:{representatives:[rep]}})}),update:async(_,data)=>{written=data}};
(async()=>{
 assert.equal(Object.keys(seed.DEMO_MODELS).length,18);
 for(const id of Object.keys(seed.DEMO_MODELS)){
   w.state=previous;
   const s=S.normalize(seed.build(id,{association:"club@example.org",rep:"rep@example.org",member:"member@example.org"}));s.meta.demoModelId=id;
   const model=seed.DEMO_MODELS[id];
   assert.equal(s.associations.length,model.clubCount);
   assert.equal(new Set(s.associations.map(a=>a.wilaya)).size,model.wilayaLimit);
   if(id==="MODEL_18"){
     assert.equal(s.associations.length,350);
     assert.equal(s.associations.slice(0,5).map(x=>x.members.length).join(","),"10,30,50,100,200");
     for(const list of [s.archive,s.appeals,s.candidates,s.results.filter(r=>r.documentKind==="NO_QUORUM"),s.results.filter(r=>!r.accredited && r.documentKind==="PV")])
       assert.equal(new Set(list.map(x=>x.wilaya)).size,69);
   }
   for(const c of s.associations){
     assert.match(c.name,/^ASS\/\d\d\/\d\d$/);
     assert.equal(c.email,"club@example.org");
     assert.equal(new Set(c.members.map(m=>m.email)).size,c.members.length);
     assert.ok(c.members.every(m=>/^member\+.+@example.org$/.test(m.email)));
     assert.ok(seed.expected[c.modelCase]);
   }
   assert.ok(s.candidates.every(c=>!/(PRESIDENT|EXECUTIVE)/.test(c.name)));
   assert.equal(new Set(s.candidates.map(c=>c.name)).size,s.candidates.length);
   const assigned=await w.AT_FLOWS.prepareModelAccounts(previous,s,true,rep.id);
   if(["MODEL_13","MODEL_16"].includes(id)){
     const bios=s.dossiers.filter(d=>d.practiceMemberId);
     assert.equal(bios.filter(d=>d.modelCase.startsWith("BIO_")).length,3);
     for(const d of bios){
       if(d.status==="APPROVED")assert.equal(d.repId,rep.id);
       const m=d.members.find(m=>m.mailId===d.practiceMemberId);
       assert.equal(m.identityBox.mode,"NIN");
       assert.ok(!JSON.stringify(d).includes(rep.nin));
       assert.equal(m.ninTag.length,64);
       const identity=bridge.repIdentityRows_(d.members)[d.members.indexOf(m)];
       assert.equal(identity.mode,"NIN");
       assert.equal(identity.tag,bridge.bridgeDigest_("ATDZ-NIN2|"+rep.nin));
       assert.equal(m.name,rep.fullName);
       const links=s.candidates.filter(c=>c.dossierId===d.id && c.mailId===m.mailId);
       if(d.modelCase==="BIO_APPEAL"){
         assert.equal(links[0].status,"REJECTED");
         assert.ok(!s.appeals.some(a=>a.dossierId===d.id));
       }
       if(d.modelCase==="BIO_RESIGN")assert.ok(!d.resignationRequests?.length);
       if(d.modelCase==="BIO_CANDIDATE")assert.equal(links.length,0);
       if(["AGE","BIO_APPEAL"].includes(d.modelCase))assert.equal(links[0].ninTag,m.ninTag);
     }
     if(id==="MODEL_16"){
       const roles=s.associations.slice(0,12).map(a=>a.members.find(m=>m.name===rep.fullName));
       assert.equal(roles.map(m=>m?.paid?"Y":m?"N":"-").join(""),"YNYYYYYYY--Y");
       assert.equal(roles[2].ninTag,roles[11].ninTag);
       assert.equal(roles[3].category,"EXECUTIVE");
       assert.equal(roles[8].category,"EXECUTIVE");
       assert.equal(s.associations[5].members.filter(m=>m.paid).length,1);
     }
   }
   assert.equal(assigned,true,id);
   assert.equal(s.representatives.filter(x=>x.id===rep.id).length,1);
   assert.equal(JSON.stringify(s.representatives.find(x=>x.id===rep.id)),JSON.stringify(rep));
   assert.equal(s.entities[0].notificationEmail,"test@example.org");
   for(const item of s.dossiers.filter(x=>["PENDING","APPROVED"].includes(x.status))){
     assert.ok(!item.submittedAt && !item.time && !item.repSession,id+" "+item.modelCase);
     const local=new Date(Date.now()+3600000).toISOString();
     Object.assign(item,{submittedAt:local.slice(0,10),time:local.slice(11,16),appointmentConfirmed:true});
     await w.AT_FLOWS.prepareRepSession(item);
   }
   const d=s.dossiers.find(d=>d.repSession);
   assert.equal(d.repSession.repId,rep.id);
   assert.equal(d.repSession.codeHash.length,64);
   assert.equal(d.status,"APPROVED");
   assert.equal(await w.AT_SYNC.replaceDemoModel(s),true);
   const gov=written.associatech_dz_governance.national_summary;
   assert.equal(gov.demoModelId,id);
   assert.equal(gov.representatives.filter(x=>x.id===rep.id).length,1);
   assert.equal(written.associatech_dz_clubs[d.assocId].dossiers[0].repSession.repId,rep.id);
   assert.equal(written.associatech_dz_field_reports,null);
   bridge.firebaseMailRecord_=path=>path.split("/").reduce((o,k)=>o?.[k],written);
   bridge.jsonOut_=x=>x;
   const list=bridge.repMyAssignments_({},rep);
   const ready=s.dossiers.filter(x=>x.wilaya==="04" && x.status==="APPROVED" && x.modelCase!=="APPEAL");
   assert.equal(list.assignments.length,ready.length);
   for(const row of list.assignments){
     assert.ok(ready.some(x=>x.id===row.dossierId));
     assert.equal(bridge.repAssignment_({...row,repId:rep.id,wilaya:rep.wilaya},false).bundle.repId,rep.id);
   }
   if(id==="MODEL_16"){
     w.state=s;
     assert.ok(S.detectNinConflicts().length);
     const report={id:"sample",dossierId:d.id,assocId:d.assocId,repId:rep.id,wilaya:"04",sessionId:"RS-"+d.repSession.codeHash.slice(0,32),dossierStatus:"HELD",
       attendanceSheet:[{memberId:"M-4",name:"عضو",signed:true},{memberId:"M-5",name:"عضو",signed:false}]};
     w.AT_SYNC.mergeFieldReports({exists:()=>true,key:"sample",val:()=>report},true);
     const result=s.results.find(r=>r.id==="sample");
     assert.equal(result.attendanceSheet[0].name,rep.fullName);
     assert.equal(result.attendanceSheet[1].name,"عضو");
     assert.equal(report.attendanceSheet[0].name,"عضو");
     w.state=previous;
   }
   console.log(id,s.associations.length,s.candidates.length,d.modelCase,JSON.stringify(written).length);
 }
 const v=seed.build("MODEL_3"),a=v.associations[0];
 a.name+=" — "+seed.CASES.AGE.title;v.candidates[0].name="مترشح/04/01/PRESIDENT/1";
 v.archive=[{assocName:a.name}];const orig=a.name;seed.cleanDemoNames(v);
 assert.equal(a.name,"ASS/04/01");assert.equal(v.candidates[0].name,"مترشح/04/01/01");assert.equal(v.archive[0].assocName,orig);
 const no=seed.build("MODEL_1");
 assert.equal(no.associations[0].email,seed.demoMailbox("association"));
 assert.equal(seed.carryDemoAccounts(previous,no,{w:{representatives:[{...rep,status:"DELETED",deleted:true}]}}),null);
 assert.ok(!no.representatives.some(x=>x.id===rep.id));
 console.log("PASS");
})().catch(e=>{console.error(e);process.exitCode=1});
