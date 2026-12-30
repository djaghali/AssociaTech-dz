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
const a=st.associations.find(x=>x.wilaya==="04" && x.members.length>=7);
a.members.forEach((m,i)=>{m.name="Test "+i;m.mailId="M"+i});
const old=structuredClone(a.members);
const d={id:"d1",type:"AGE",assocId:a.id,wilaya:"04",status:"ARCHIVED",approvedReportId:"report",executiveSeats:3};
st.dossiers=[d];st.appeals=[];st.fieldReports=[];
const cs=a.members.slice(3,7).map((m,i)=>({...m,id:"C"+i,assocId:a.id,dossierId:d.id,status:"APPROVED",candidateGroup:i?"EXECUTIVE":"PRESIDENT"}));
const r={id:"report",dossierId:d.id,assocId:a.id,documentKind:"PV",electionResults:[
  {kind:"PRESIDENT",resolved:true,seats:1,elected:cs.slice(0,1)},
  {kind:"EXECUTIVE",resolved:true,seats:3,elected:cs.slice(1)}
]};
const elect=(club,report=r)=>B.elected(club,d,report,"visa","2024-01-01",cs);
const issue=()=>F.boardAction(a.id,"issue");
const record=()=>F.boardAction(a.id,"record");
async function tests(){
  elect(a,{...r,documentKind:"NO_QUORUM"});assert.ok(!a.boardTransition);
  const bad={...a};elect(bad,{...r,electionResults:r.electionResults.slice(0,1)});
  assert.equal(bad.boardTransition.stage,"REVIEW");
  elect(a);const b=a.boardTransition;elect(a);
  assert.equal(b,a.boardTransition);assert.equal(b.stage,"ELECTED");
  assert.equal(b.winners[1].position,"");assert.ok(B.panel(a).includes("إصدار رمز"));
  const prior=a.accessCode,revision=a.boardRevision;
  const account={role:"CLUB",assocId:a.id,code:prior};st.accounts.push({...account});
  response={email:"new@example.invalid",reason:"test",verified:true};
  w.FB={};
  for(const actor of [account,{...bureau,wilaya:"05"},{role:"ADMIN-ALL"}]){
    w.currentUser=actor;await issue();
  }
  w.currentUser=bureau;
  st.appeals=[{status:"PENDING",assocId:a.id,dossierId:d.id,appealType:"CANDIDACY"}];await issue();st.appeals=[];
  response.verified=false;await issue();response.verified=true;
  assert.equal(a.accessCode,prior);assert.equal(saves,0);
  await issue();
  assert.equal(mail,1);assert.notEqual(a.accessCode,prior);
  assert.equal(st.accounts.at(-1).code,a.accessCode);
  assert.equal(b.stage,"INSTALLATION");assert.equal(a.previousBoardRevision,revision);
  w.currentUser=account;assert.ok(S.clubRestricted());assert.ok(!w.AT_PERMS.hasPerm("appeal.register"));
  w.currentUser={...account,code:a.accessCode};assert.ok(!S.clubRestricted());
  assert.ok(w.AT_PERMS.hasPerm("appeal.register"));assert.ok(!S.canStrike(a));
  let path;w.FB={ref:(_,key)=>key,get:async key=>({val:()=>({club:a})})};
  w.FB.ref=(_,key)=>{path=key;return key};
  w.currentUser=account;
  await assert.rejects(w.AT_SYNC.checkFieldWrites([a.id],{}),/الدخول/);
  w.currentUser=bureau;
  await assert.rejects(w.AT_SYNC.checkFieldWrites([a.id],{[path]:{club:{boardRevision:revision}}}),/المكتب/);
  assert.ok(S.canStrike(a));
  b.installation={mandateId:b.mandateId,reportId:r.id,minutesId:"minutes",presidentId:"C0",
    positions:b.winners.map((x,i)=>({candidateId:x.candidateId,position:["رئيس الجمعية","أمين المال","الأمين العام","عضو المكتب التنفيذي"][i]}))};
  const sub=b.installation;
  for(const diff of [{presidentId:"C1"},{mandateId:"old"},{positions:sub.positions.slice(1)},
     {positions:sub.positions.map((x,i)=>i===2?{...x,position:"أمين المال"}:x)}]){
    assert.equal(B.positions(b,{...sub,...diff}),null);
  }
  const f={id:"minutes",assocId:"wrong",wilaya:"04",driveId:"file"};st.files.push(f);
  assert.equal(B.project(a),null);f.assocId=a.id;assert.ok(B.project(a));
  assert.ok(B.panel(a).includes("تسجيل وثيقة"));
  response={issuer:"test",reference:"doc",date:"2024-02-01",verified:true,file:{}};
  await record();assert.equal(b.stage,"INSTALLATION");
  assert.equal(JSON.stringify(a.members),JSON.stringify(old));
  upload=true;await record();
  assert.equal(b.stage,"RECORDED");assert.equal(a.members[3].position,"رئيس الجمعية");
  assert.equal(a.members[0].category,"GENERAL");assert.ok(a.boardHistory.length);
  assert.equal(a.members.length,old.length);assert.ok(a.members.every((m,i)=>m.paid===old[i].paid));
  await issue();assert.equal(mail,1);
  const m=a.members[0];
  a.resignationRequests=[{id:"req",name:m.name,mailId:m.mailId,status:"PENDING_GA"}];
  const vote=yes=>S.applyAccreditedMemberDecisions(a,{resignationRequests:[{...m,requestId:"req"}]},
    {id:"pv",voteItems:[{title:"قبول استقالة "+m.name,yes,no:1}]});
  vote(0);assert.equal(a.resignationRequests[0].status,"REJECTED");assert.equal(a.members.length,old.length);
  a.resignationRequests[0].status="PENDING_GA";vote(3);
  assert.equal(a.resignationRequests[0].status,"APPROVED");assert.equal(a.members.length,old.length-1);
  assert.equal(a.membershipHistory.at(-1).source,"GA");
  const unpaid=a.members.findIndex(x=>!x.paid);
  const receipt={id:"CLF-12345678",name:"fee.pdf",assocId:a.id,wilaya:"04",driveId:"sample",source:"CLUB_APP",fromRole:"CLUB"};
  a.members[unpaid].pendingPayment={id:receipt.id};
  st.files.push(receipt);
  response={reason:"test",acceptReceipt:true};
  w.currentUser=account;await F.togglePaid(a.id,unpaid);assert.ok(!a.members[unpaid].paid);
  w.currentUser=bureau;await F.togglePaid(a.id,unpaid);
  assert.ok(a.members[unpaid].paid && !a.members[unpaid].pendingPayment);
  assert.equal(a.members[unpaid].paymentReceipt.id,receipt.id);
  console.log("Board transition, code rotation, permissions, stale writes, installation and resignations OK");
}
tests().catch(e=>{console.error(e);process.exitCode=1});
