// Run with node tests/rosters.cjs. No network, credentials or production data.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const crypto = require("node:crypto").webcrypto;
const w = {crypto,addEventListener(){},App:{
  role:()=>w.currentUser.role, isNat:()=>w.currentUser.role==="ADMIN-ALL",
  vis:rows=>rows.filter(r=>w.App.isNat() || r.wilaya===w.currentUser.wilaya),render(){}
}};
w.confirm=()=>true;
const ctx=vm.createContext({window:w,crypto,TextEncoder,TextDecoder,console,atob,btoa,
  document:{getElementById:()=>null},localStorage:{getItem:()=>null,setItem(){}},setTimeout,clearTimeout,
  fetch:async(url,req)=>{
    assert.equal(JSON.parse(req.body).action,"memberLabelKey");
    return {json:async()=>({ok:true,key:Buffer.alloc(32,9).toString("base64")})};
  }
});
const run=p=>vm.runInContext(fs.readFileSync("js/"+p+".js","utf8"),ctx,{filename:p});
for(const file of ["config","permissions","seed","state","ui-core"])run(file);
let uploads=0, saves=0, html="", form, response;
w.AT_MAIL={visibleFiles:()=>[],uploadCore:async(f,o)=>{
  assert.equal(o.storageOnly,true);
  assert.equal(o.category,"إثبات الصفة");
  return {id:"ATT-"+(++uploads),name:"test.pdf",size:f.size,category:o.category};
}};
Object.assign(w.UI,{
  formModal:async opt=>{form=opt;return typeof response==="function"?response(opt):response;},
  openModal:(title,body)=>{html=body;},toast(){},askReason:async()=>"test"
});
const S=w.AT_STATE;
S.saveState=async options=>{assert.ok(options.clubId);saves++;};
run("workflows");run("pages");
const F=w.AT_FLOWS;
const bureau={role:"DJS-BUREAU",wilaya:"04",code:"test",username:"test"};
w.currentUser=bureau;
const json=JSON.stringify;
async function tests(){
  let meetings=0;
  for(const key of Object.keys(w.AT_SEED.DEMO_MODELS)){
    const st=w.state=S.normalize(w.AT_SEED.build(key));
    const before=json(st);
    for(const a of st.associations){
      assert.equal(S.registeredMembers(a).length,a.members.length);
      assert.equal(a.members.some(S.isGuest),false);
    }
    for(const d of st.dossiers){
      meetings++;
      const a=st.associations.find(a=>a.id===d.assocId);
      const {members,guests}=S.splitRoster(d);
      assert.ok(members.length<=a.members.length);
      assert.notEqual(d.members,a.members);
      assert.notEqual(d.members[0],a.members[0]);
      assert.equal(guests.length,1);
      assert.equal(guests[0].position,"ممثل الأنصار");
      assert.ok(w.AT_UTILS.canAttend(guests[0],d,st.settings));
      assert.equal(S.calculateQuorum(d).votingCount,members.length);
      assert.equal(S.calculateQuorum(d).paidVotingCount,members.filter(m=>m.paid).length);
      assert.equal(S.eligibleAgendaVoters([{...guests[0],paid:true,signed:true}],d.type,"",st.settings),0);
    }
    assert.equal(json(st),before);
  }
  const st=w.state=S.normalize(w.AT_SEED.build("MODEL_16"));
  const settings=json([st.settings,st.permissions,st.accounts,st.representatives,st.meta]);
  const first=st.dossiers[0], a=st.associations[0];
  assert.equal(a.name,"ASS/04/01");
  // The previous model stored a guest at the end of both arrays.
  a.members.push({...first.members.at(-1),paid:true});
  a.members[3].name=first.members[3].name="TEST MEMBER";
  first.repSession={codeHash:"a".repeat(64),round:1};
  const before=json(st);
  F.viewAssoc(a.id);
  assert.match(html,/سجل المنخرطين \(9\)/);
  assert.doesNotMatch(html,/ممثل الأنصار/);
  assert.equal(S.registeredMembers(a)[3].name,"TEST MEMBER");
  assert.equal(S.registeredMembers(a)[3].paid,true);
  assert.doesNotMatch(w.AT_PAGES.PAGES.members(),/ممثل الأنصار/);
  F.viewDossier(first.id);
  assert.match(html,/المدعوون \(1\)/);
  assert.match(html,/لم يصل كشف الحضور/);
  assert.match(html,/ممثل الأنصار/);
  assert.equal(json(st),before);
  assert.equal(S.registeredMembers({id:a.id}).length,9);
  assert.equal(S.registeredMembers({id:a.id,registerEstablished:true}).length,0);
  assert.equal(S.registeredMembers({id:a.id,members:[]}).length,0);
  const d=st.dossiers.find(x=>x.modelCase==="AGO"), club=st.associations.find(c=>c.id===d.assocId);
  assert.ok(d && club);
  const original=json(club),count=d.members.length,restored=club.members.at(-1);
  response={member:"0",reason:"  "};
  await F.restoreRegistrant(d.id);
  assert.equal(saves,0);
  response={member:"0",reason:"test omission",paid:true};
  for(const role of ["REP","CLUB","INSPECTION","DJS-DIRECTOR","MJS-ADMIN","DJS-BUREAU"]){
    w.currentUser={role,wilaya:role==="DJS-BUREAU"?"05":"04"};
    await F.restoreRegistrant(d.id);
  }
  w.currentUser=bureau;
  const perm=st.permissions["members.add"];
  st.permissions["members.add"]=[];
  await F.restoreRegistrant(d.id);
  st.permissions["members.add"]=perm;
  for(const flags of [{status:"CANCELED"},{status:"HELD"},{status:"ARCHIVED"},{status:"POSTPONED"},
    {convocationRound:2},{repSession:{deviceId:"device"}},{sessionStarted:true},{startedAt:"yesterday"}]){
    assert.equal(S.canAmendMeeting({...d,...flags}),false);
  }
  const valid=response;
  response=()=>{d.sessionStarted=true;return valid;};
  await F.restoreRegistrant(d.id);
  delete d.sessionStarted;
  response=valid;
  d.appointmentConfirmed=true;
  assert.equal(F.canEditPayment(club),false);
  await F.restoreRegistrant(d.id);
  assert.equal(saves,0);
  response={...valid,beforeStart:true};
  await F.restoreRegistrant(d.id);
  await F.restoreRegistrant(d.id);
  assert.equal(d.members.length,count+1);
  assert.deepEqual(d.members.at(-1),restored);
  assert.notEqual(d.members.at(-1),restored);
  assert.equal(saves,1);
  assert.equal(json(club),original);
  assert.match(st.auditLogs[0].details,/test omission/);
  assert.equal(st.auditLogs[0].sensitive,true);
  const guest={n:"Guest <test>",nin:"000000000000000099",position:"طبيب",reason:"test guest",beforeStart:true,proof:{size:88}};
  for(const invalid of [{reason:" "},{proof:null},{nin:club.members[0].nin},{beforeStart:false},{position:"رئيس الجمعية"}]){
    response={...guest,...invalid}; await F.addGuest(d.id);
  }
  assert.equal(uploads,0);
  const q=S.calculateQuorum(d);
  response=guest;
  await F.addGuest(d.id);
  await F.addGuest(d.id);
  assert.equal(uploads,1);
  assert.equal(saves,2);
  assert.equal(json(club),original);
  const g=d.members.at(-1);
  assert.ok(g.labelBox && g.identityBox && g.ninTag);
  assert.ok(!json(d).includes(guest.nin));
  assert.equal(g.paid,false);
  assert.equal(g.category,"NON_VOTING");
  assert.equal(w.AT_UTILS.canAttend(g,d,st.settings),true);
  assert.match(html,/Guest &lt;test&gt;/);
  assert.equal(S.calculateQuorum(d).quorumRequired,q.quorumRequired);
  assert.equal(S.calculateQuorum(d).paidVotingCount,q.paidVotingCount);
  const applicant={...g,id:"APP1",name:"applicant",ninTag:"test-applicant",status:"PENDING_GA"};
  club.membershipApplications=[applicant];
  response={application:"APP1",proof:{size:5},reason:"pending",beforeStart:true};
  await F.addGuest(d.id);
  assert.equal(d.members.at(-1).position,"طالب انخراط");
  assert.ok(S.isGuest(d.members.at(-1)));
  assert.equal(applicant.status,"PENDING_GA");
  assert.equal(S.registeredMembers(club).length,9);
  const event={...{id:"LIVE-RS-"+"a".repeat(32),sessionId:"RS-"+"a".repeat(32)},phase:"ATTENDANCE",
    documentKind:"SESSION_PROGRESS",assocId:a.id,dossierId:first.id,wilaya:a.wilaya,repId:first.repId,
    convocationRound:1,updatedAt:new Date().toISOString()};
  st.fieldReports=[event];
  F.viewDossier(first.id);
  assert.match(html,/التعديلات الإدارية مجمّدة/);
  assert.doesNotMatch(html,/إضافة مدعو|تعديل الموعد|إلغاء الطلب/);
  const locked=json(st);
  await F.removeMember(a.id,1);
  await F.addGuest(first.id);
  await F.cancelGA(first.id);
  assert.equal(json(st),locked);
  event.phase="NOT_HELD";
  F.viewDossier(first.id);
  assert.match(html,/تدخل إداري مطلوب/);
  assert.match(html,/تعديل الموعد/);
  assert.doesNotMatch(html,/إضافة مدعو/);
  st.fieldReports=[];
  const report={dossierId:first.id,assocId:a.id,wilaya:a.wilaya,sessionId:"RS-"+"a".repeat(32),
    attendanceSheet:[{...a.members[0],memberId:"1",signed:true},{...a.members[1],memberId:"2",signed:true},
      {...a.members[2],signed:false},{...a.members.at(-1),signed:true}],
    proxies:[{principalId:"2",status:"ACTIVE"}],officialAttendees:[{name:"official",role:"محضر قضائي"}]};
  st.results.push(report);
  assert.equal(S.canAmendMeeting(first),false);
  assert.equal(S.meetingReport({...first,convocationRound:2}),null);
  assert.equal(S.meetingReport({...first,repSession:{codeHash:"b".repeat(64)}}),null);
  F.viewDossier(first.id);
  assert.match(html,/الحضور الشخصي \(2\)/);
  assert.match(html,/بوكالة \(1\)/);
  assert.match(html,/الحضور الرسمي \(1\)/);
  assert.doesNotMatch(html,/إضافة مدعو/);
  const history=json([report,first]);
  await F.removeMember(a.id,1);
  assert.equal(S.registeredMembers(a).length,8);
  assert.equal(json([report,first]),history);
  const reg=st.associations.find(c=>c.modelCase==="REG");
  const meetingsBefore=st.dossiers.length;
  const positions=["نائب الرئيس الأول","نائب الرئيس الثاني","نائب الأمين العام","نائب أمين المال","عضو المكتب التنفيذي"];
  response=o=>{
    if(!o.fields.length)return {};
    const opts=o.fields.find(f=>f.id==="p").options;
    for(const p of positions)assert.ok(opts.some(([v])=>p===v));
    return {n:"new",nin:"000000000000000098",p:positions[3],cat:"EXECUTIVE",paid:true,r:"test"};
  };
  await F.addMember(reg.id);
  assert.equal(reg.members.at(-1).position,positions[3]);
  assert.equal(st.dossiers.length,meetingsBefore);
  assert.equal(json([st.settings,st.permissions,st.accounts,st.representatives,st.meta]),settings);
  console.log("PASS: 18 models,",meetings,"meetings, legacy register, bureau scope, identity, guest, attendance, proxies, history, permissions");
}
tests().catch(e=>{console.error(e);process.exitCode=1;});
