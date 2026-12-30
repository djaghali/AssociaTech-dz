// Run with node tests/rosters.cjs. No network, credentials or production data.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const crypto = require("node:crypto").webcrypto;
const w = {crypto,addEventListener(){},App:{
  role:()=>w.currentUser.role, isNat:()=>w.currentUser.role==="ADMIN-ALL",
  vis:rows=>rows.filter(r=>w.App.isNat() || r.wilaya===w.currentUser.wilaya),render(){}
}};
const ctx=vm.createContext({window:w,crypto,TextEncoder,TextDecoder,console,atob,btoa,
  document:{getElementById:()=>null},localStorage:{getItem:()=>null,setItem(){}},setTimeout,clearTimeout
});
const run=p=>vm.runInContext(fs.readFileSync("js/"+p+".js","utf8"),ctx,{filename:p});
for(const file of ["config","permissions","seed","state","board","ui-core"])run(file);
let response,mail=0,saves=0,upload=false;
w.AT_MAIL={visibleFiles:()=>w.state.files,uploadCore:async(f,o)=>{
  assert.ok(o.storageOnly);
  return upload?{id:"external",driveId:"sample"}:false;
},sendMail:async(subject,body,target,kind)=>{
  assert.equal(kind,"CODE_REGEN");
  assert.equal(target.email,"new@example.invalid");
  assert.ok(saves);
  mail++;return {ok:true};
}};
Object.assign(w.UI,{formModal:async()=>response,openModal(){},toast(){}});
run("workflows");run("pages");
vm.runInContext(fs.readFileSync("js/firebase-sync.js","utf8").replace("    replaceDemoModel,","    checkFieldWrites,replaceDemoModel,"),ctx);
const S=w.AT_STATE,B=w.AT_BOARD,F=w.AT_FLOWS;
S.saveState=async o=>{assert.ok(o.clubId);saves++};
const bureau={role:"DJS-BUREAU",wilaya:"04",username:"test"};
w.currentUser=bureau;
const st=w.state=S.normalize(w.AT_SEED.build("MODEL_16"));
const messages=[];
Object.assign(w.AT_MAIL,{getNoticeRouting:async()=>({ok:true,mode:"demo"}),
 sendMail:async(subject,body,target,kind,opts)=>{messages.push([kind,opts.stage]);return {ok:true,confirmed:true}}});
w.AT_SYNC.flushSessionChanges=async()=>true;
w.UI.toast=console.log;
(async()=>{
 const d=st.dossiers.find(x=>x.wilaya==="04" && x.modelCase==="ROUNDTRIP");
 Object.assign(d,{submittedAt:"",time:"",appointmentConfirmed:false,assemblyNumber:"AG-TEST"});
 delete d.repSession;
 assert.ok(!S.activeAppointment(d));
 await F.confirmGAAppointment(d.id);
 assert.equal(messages.length,0);
 response={d:"2027-01-05",tm:"10:45",p:"Test"};
 await F.rescheduleGA(d.id);
 assert.ok(S.activeAppointment(d));
 assert.ok(!d.repSession);
 await F.sendInvites(d.id);
 assert.ok(d.initialInviteSent&&!d.repSession);
 await F.confirmGAAppointment(d.id);
 assert.ok(d.finalInviteSent&&d.repSession);
 assert.deepEqual(messages.filter(m=>m[0]==="REP_ASSIGN").map(m=>m[1]),["initial","final"]);
 assert.equal(messages.length,2*(d.members.length+1));
 st.fieldReports=[{id:"LIVE-RS-"+d.repSession.codeHash.slice(0,32),phase:"NOT_HELD",sessionId:"RS-"+d.repSession.codeHash.slice(0,32),
   documentKind:"SESSION_PROGRESS",assocId:d.assocId,dossierId:d.id,wilaya:d.wilaya,repId:d.repId,convocationRound:1}];
 assert.ok(!S.activeAppointment(d));
 console.log("PASS manual schedule, initial and final notices, deadline review");
})().catch(e=>{console.error(e);process.exitCode=1});
