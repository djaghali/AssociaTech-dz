const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const props = new Map(), files = [], mail = [], records = {};
let mailFailure = false, lock = false, pdfHtml = '';
const it = arr => ({hasNext: () => arr.length > 0, next: () => arr.shift()});
const folder = {getId: () => 'folder', getFilesByName: name => it(files.filter(f => f.getName() === name)), createFile: b => {
  const f = {desc:'', getId:()=> 'F'+(files.indexOf(f)+1),getName:()=>b.name,getDescription:()=>f.desc,setDescription:x=>f.desc=x,getUrl:()=> 'https://example.invalid/'+f.getId(),getParents:()=>it([folder]),getBlob:()=>b,getMimeType:()=>b.mime,setTrashed:x=>f.trashed=x};
  files.push(f); return f;
}};
const cache = new Map();
const blob = (data,mime,name)=> ({data,mime,name,getBytes:()=>Buffer.from(data),getAs:type=>{pdfHtml=data;return blob('%PDF-1.7 test',type,name)},setName(n){this.name=n;return this;}});
const ctx = vm.createContext({
  console, Date, JSON,
  ContentService:{MimeType:{JSON:'json'},createTextOutput: s => ({setMimeType(){return JSON.parse(s)}})},
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v),getProperties:()=>Object.fromEntries(props),setProperties:x=>Object.entries(x).forEach(([k,v])=>props.set(k,v)),deleteProperty:k=>props.delete(k)})},
  LockService:{getScriptLock:()=>({tryLock(){if(lock)return false;lock=true;return true},releaseLock(){lock=false}})},
  CacheService:{getScriptCache:()=>({get:k=>cache.get(k),put:(k,v)=>cache.set(k,v),remove:k=>cache.delete(k)})},
  DriveApp:{getFoldersByName:()=>it([folder]),getFileById:id=>files.find(f=>f.getId()===id)},
  MailApp:{sendEmail(...args){if(mailFailure)throw Error('mock mail failure');mail.push(args)}},
  UrlFetchApp:{fetch:(url,opt={})=>{
    const path=url.replace(/^.*app\//,'').replace(/\.json$/,'');
    if(opt.method==='put') records[path]=JSON.parse(opt.payload);
    if(opt.method==='delete') delete records[path];
    return {getResponseCode:()=>200,getContentText:()=>JSON.stringify(records[path]||null),getAllHeaders:()=>({ETag:'mock-etag'})};
  }},
  Utilities:{computeHmacSha256Signature:(s,key)=>Array.from(crypto.createHmac("sha256",key).update(s).digest()),newBlob:blob,base64Decode:s=>Buffer.from(s,'base64'),base64Encode:b=>Buffer.from(b).toString('base64'),computeDigest:(alg,s)=>Array.from(crypto.createHash('sha256').update(s).digest()),DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'}}
});
vm.runInContext(fs.readFileSync('apps-script/Code.gs','utf8'),ctx);
const send = (p) => ctx.doPost({postData:{contents:JSON.stringify(p)}});
const demo = (p) => send({action:'demoBridge',demoKey:'ATDZ-PAGES-DEMO-V1',demoRole:'DJS-BUREAU',demoWilaya:'04',...p});
const upload = {operation:'upload',routeKind:'association',fileName:'test.jpg',mimeType:'image/jpeg',dataBase64:'YWJj',subject:'[AssociaTech-DZ] test',body:'test',meta:{id:'F-TEST',wilaya:'04',assocId:'club-test'}};
assert.equal(demo({...upload,demoKey:'bad'}).error,'INVALID_DEMO_KEY');
assert.equal(demo({...upload,demoRole:'MJS-MINISTER'}).error,'BRIDGE_OPERATION_FORBIDDEN');
assert.equal(demo({...upload,meta:{...upload.meta,wilaya:'05'}}).error,'BRIDGE_PAYLOAD_REJECTED');
assert.equal(demo({operation:'inbox'}).error,'BRIDGE_OPERATION_FORBIDDEN');
mailFailure=true;
const partial=demo(upload);
assert.equal(partial.ok,true); assert.equal(partial.mailSent,false); assert.equal(partial.mailError,'BRIDGE_MAIL_SEND_FAILED'); assert.equal(files.length,1);
mailFailure=false;
const retry=demo(upload); assert.equal(retry.id,partial.id); assert.equal(retry.mailSent,true); assert.equal(files.length,1);
assert.equal(mail[0][0],'champdetirainmlila@gmail.com');
assert.equal(demo({operation:'file',id:retry.id}).data,'YWJj');
assert.equal(demo({operation:'file',id:retry.id,demoWilaya:'05'}).error,'FILE_SCOPE_FORBIDDEN');
const privateFile=folder.createFile(blob('secret','text/plain','private.txt'));
privateFile.setDescription(JSON.stringify({associatechScope:true,wilaya:'04',assocId:''}));
assert.equal(demo({operation:'file',id:privateFile.getId()}).error,'FILE_SCOPE_FORBIDDEN');
const admin=demo({...upload,demoRole:'ADMIN-ALL',meta:{...upload.meta,id:'F-ADMIN'}});
assert.equal(admin.ok,true); assert.equal(admin.mailSent,false);
const notice={operation:'notice',noticeType:'APPEAL_DECISION',routeKind:'members',mode:'demo',noticeId:'MAIL-NOTICE-TEST-1',subject:'[AssociaTech-DZ] test',body:'test'};
assert.equal(demo({...notice,demoRole:'DJS-DIRECTOR'}).ok,true);
assert.equal(mail.at(-1)[0],'popip0001000@gmail.com');
assert.equal(demo({...notice,demoRole:'ADMIN-ALL'}).error,'MAIL_DISABLED');
records['associatech_dz_clubs/club-test']={wilaya:'04',club:{id:'club-test',accreditation:'ABC-04'}};
const report={assocId:'club-test',wilaya:'04',assocName:'جمعية التجربة',issuerRole:'المفتشية الولائية لأم البواقي',inspectionVisa:'INS-04-TEST',accreditedAt:'2026-12-16',heldAt:'2026-12-15',type:'AGO',summary:'خلاصة تجريبية',agenda:['بند أول'],voteItems:[{title:'بند أول',yes:5,no:1}],presentCount:6,quorumRequired:4};
records['associatech_dz_archive/ARC-TEST']=report;
const reportNotice={...notice,noticeType:'PV_ACCREDITED',demoRole:'INSPECTION',recipient:{kind:'association',id:'club-test',wilaya:'04'},reportId:'ARC-TEST',noticeId:'MAIL-NOTICE-PDF-1'};
assert.equal(demo({...reportNotice,demoRole:'DJS-BUREAU'}).error,'BRIDGE_OPERATION_FORBIDDEN');
report.voteCodesSheet=[{voteCode:'VT-1A2B-3C4D-5E6F-7890',choices:{'A-1':'PRIVATE-CHOICE'}}];
assert.equal(demo(reportNotice).ok,true);
assert.equal(mail.at(-1)[3].attachments.length,1);
assert.doesNotMatch(pdfHtml,/VT-1A2B|PRIVATE-CHOICE|ملحق التحقق/);
assert.equal(mail.at(-1)[0],'champdetirainmlila@gmail.com'); assert.equal(mail.at(-1)[3].attachments[0].name,'PV-ARC-TEST.pdf');
assert.doesNotMatch(pdfHtml,/الجهة المصدرة|الاشتراك السنوي المحدد/); assert.match(pdfHtml,/مديرية الشباب والرياضة/); assert.match(pdfHtml,/INS-04-TEST/);
assert.match(pdfHtml,/خلاصة تجريبية/);
const pdfClub=records['associatech_dz_clubs/club-test'];
const repAddress={id:'R-04',wilaya:'04',status:'APPROVED',email:'rep@example.invalid'};
const repPath='associatech_dz_governance/wilaya_04/representatives';
records[repPath]=[repAddress,{...repAddress,id:"R-05"}];
Object.assign(report,{repId:'R-04',dossierId:'D-04',documentKind:'PV'});
pdfClub.dossiers=[{id:'D-04',repId:'R-04',wilaya:'04',assocId:'club-test',approvedArchiveId:'ARC-TEST'}];
const rp={...reportNotice,noticeId:'MAIL-NOTICE-PDF-REP',recipient:{kind:'representative',id:'R-04',assocId:'club-test',wilaya:'04'}};
const countPDF=mail.length;
assert.equal(demo({...rp,demoRole:'DJS-BUREAU'}).ok,false);
assert.equal(demo({...rp,recipient:{...rp.recipient,id:'R-05'}}).ok,false);
pdfClub.dossiers[0].repId='R-05';assert.equal(demo(rp).ok,false);
pdfClub.dossiers[0].repId='R-04';assert.equal(mail.length,countPDF);
mailFailure=true;assert.equal(demo(rp).ok,false);mailFailure=false;
assert.equal(demo(rp).ok,true);assert.equal(demo(rp).ok,true);assert.equal(mail.length,countPDF+1);
assert.equal(mail.at(-1)[0],ctx.noticeRouting_().addresses.representative);
assert.equal(mail.at(-1)[3].attachments.length,1);
assert.doesNotMatch(pdfHtml,/VT-1A2B|PRIVATE-CHOICE|ملحق التحقق/);
assert.match(pdfHtml,/ABC-04/);
const oldRoutes=props.get('PORTAL_NOTICE_ROUTING');
props.set('PORTAL_NOTICE_ROUTING',JSON.stringify({mode:"registered",addresses:{}}));
assert.equal(ctx.sendRoutedNotice_({...rp,mode:"registered",noticeId:"MAIL-NOTICE-PDF-REG"},{role:"INSPECTION",wilaya:"04"}).ok,true);
assert.equal(mail.at(-1)[0],repAddress.email);
if(oldRoutes)props.set('PORTAL_NOTICE_ROUTING',oldRoutes);else props.delete('PORTAL_NOTICE_ROUTING');
delete records[repPath];
console.log('PASS: separate approved PDFs, assigned REP only, no annex, demo and registered mode, retry');
const correctedNotice={...reportNotice,correctionId:"COR-1",noticeId:"MAIL-NOTICE-PDF-C1"};
assert.equal(demo(correctedNotice).error,"MAIL_REPORT_NOT_FOUND");
report.corrections={"COR-1":{id:"COR-1",originalArchiveId:"ARC-TEST",wilaya:"04",assocId:"club-test",
  place:"المكان المصحح",reason:"خطأ مادي",issuerRole:"المفتشية",visaDate:"2026-12-17",inspectionVisa:"VISA-C1",
  voteItems:[],presentCount:999,electionResults:[{title:"tamper"}]}};
assert.equal(demo(correctedNotice).ok,true);
assert.match(pdfHtml,/محضر تصحيحي/);
for (const term of ["المكان المصحح","INS-04-TEST","VISA-C1","خطأ مادي","5 نعم"]) assert.ok(pdfHtml.includes(term),term);
assert.doesNotMatch(pdfHtml,/999|tamper|VT-1A2B|PRIVATE-CHOICE/);
const newVisa="INS/04/2026/0003";
const fresh=ctx.reportPdfHtml_({...report,inspectionVisa:newVisa,totalMemberCount:19,totalVotingCount:15,presentCount:10,
  voteItems:[{title:"المصادقة على التقرير الأدبي",yes:5,no:0,abstain:0}]},{});
assert.equal(fresh.split(newVisa).length-1,2);
assert.match(fresh,/رقم التأشيرة<.th><td dir="ltr">INS/);
assert.match(fresh,/منهم 4 غير مسددين[.]/);
assert.match(fresh,/تمت المصادقة بالإجماع على «التقرير الأدبي»/);
assert.doesNotMatch(fresh,/استُبعدوا|على بند /);
const nMail=mail.length;
const store=demo({...upload,storageOnly:true,demoRole:"INSPECTION",meta:{...upload.meta,id:"F-ONLY"}});
assert.ok(store.ok && store.id && !store.mailSent && !store.mailError);
assert.equal(mail.length,nMail);
records.associatech_dz_clubs={a:{club:{id:"a"},dossiers:[{id:"1"},{id:"1"}]},b:{club:{id:"b"},dossiers:{a:{id:"2"},b:{id:"3",deleted:true}}},c:{club:{id:"c"},deleted:true}};
assert.deepEqual(send({action:"overviewTotals"}),{ok:true,associations:2,assemblies:2});
console.log("PASS: only national counts, optional Drive-only attachments, approval PDF excludes codes, corrections retain outcomes");
assert.equal(demo({...reportNotice,reportId:'ARC-OTHER'}).error,'MAIL_REPORT_NOT_FOUND');
props.set('PORTAL_NOTICE_ROUTING',JSON.stringify({mode:'registered',addresses:{}}));
assert.equal(demo(upload).error,'MAIL_MODE_CHANGED');
console.log('PASS: demo scope, private files denied, Drive ID persists across retry, admin mail disabled, appeal routing, PDF attachment and header, registered mode isolated');
fs.writeFileSync(path.join(os.tmpdir(),'associatech-synthetic-report.html'),pdfHtml);

// Directorate tests. All records/Drive/mail are mocked; no live data is touched.
props.set('PORTAL_NOTICE_ROUTING',JSON.stringify({mode:'demo',addresses:{}}));
const code='AGO7K2', hash=crypto.createHash('sha256').update(code).digest('hex');
const scope={assocId:'club-rep',dossierId:'DOS-REP',repId:'REP-TEST',wilaya:'04',deviceId:'DEVICE-1'};
const assigned={id:scope.dossierId,assocId:scope.assocId,repId:scope.repId,wilaya:'04',status:'APPROVED',type:'AGO',convocationRound:2,submittedAt:'2026-12-16',time:'16:00',place:'test',assocName:'test',agenda:['agenda'],members:[{name:'Synthetic 1',paid:true,category:'GENERAL'},{name:'Synthetic 2',paid:false,category:'GENERAL'},{name:'Synthetic 3',paid:true,category:'EXECUTIVE'}],repSession:{codeHash:hash,round:2,repId:scope.repId,expiresAt:'2099-12-31T23:59:59Z'}};
records['associatech_dz_clubs/club-rep']={wilaya:'04',dossiers:[assigned],candidates:[],appeals:[]};
records['associatech_dz_governance/wilaya_04']={representatives:[{id:scope.repId,wilaya:'04',status:'APPROVED',accessCode:'REP-SYNTHETIC'}]};
props.set("MEMBER_LABEL_ROOT_V2","synthetic-private-test-root");
const labelAuth={action:"memberLabelKey",role:"CLUB",wilaya:"04",assocId:"club-test",code:"club-test-only"};
pdfClub.club.accessCode=labelAuth.code;
assert.equal(send({...labelAuth,code:"other"}).ok,false);
assert.equal(send({...labelAuth,wilaya:"16"}).ok,false);
assert.equal(send({...labelAuth,role:"REP"}).ok,false);
assert.equal(send(labelAuth).ok,true);
assert.equal(Buffer.from(send(labelAuth).key,"base64").length,32);
const mobile=p=>send({action:'repMobile',demoKey:'ATDZ-PAGES-DEMO-V1',...p});
const activate={operation:'activateSession',...scope,sessionCode:code,repCode:'REP-SYNTHETIC'};
assert.equal(mobile({...activate,sessionCode:'AGO8M3'}).error,'REP_CODE_INVALID');
assert.equal(mobile({...activate,sessionCode:'AGE8M3'}).error,'REP_CODE_INVALID');
// Independent mobile-equivalent derivation with synthetic inputs.
assert.equal(ctx.doGet().identityMatchVersion,2);
const fixture={"box":{"v":2,"mode":"FULL","salt":"AQEBAQEBAQEBAQEBAQEBAQ==","iv":"AgICAgICAgICAgIC","data":"c6gXCQ2NtutvlENEr6sAEzmiCiXHajmkr8na+njqyQjB+wGTNNGcHeDgsInGOJ9Uz0GFL5M7NKFn5qDzaRocx6kcWOaXPXyZxxM0SWELSRGrkcTm7oP/dcVU/ovX/DPPrg=="},"tag":"dac2e224cd804640d6c1a28f86c2f4cf91a6479331d0ccdd7a4346000027549d","ref":"88b7493c6bf934fd3955d07698e8224eccc43e24dbb855dd8ef5b8350a168004"};
const card={nin:"000xxxxxxxx001",ninTag:fixture.tag,identityBox:fixture.box};
const rowFor=m=>ctx.repIdentityRows_([m])[0];
assert.equal(rowFor({...card,identityBox:null}),null);
assert.equal(rowFor({...card,identityBox:{...fixture.box,iv:"short"}}),null);
assert.equal(rowFor({...card,birthDate:"2000-02-29"}),null);
assert.ok(ctx.repIdentityRows_([card,{nin:'000000000000000001'}]).every(x=>x===null));
Object.assign(assigned.members[0],card,{photo:'not-for-mobile',faceTemplate:'not-for-mobile'});
assigned.members[1].nin='000000000000000002';
const granted=mobile(activate); assert.equal(granted.ok,true); assert.equal(granted.bundle.rules.secondRoundMinPaidPresent,1);
const idRows=granted.bundle.members.map(m=>m.identityMatch);
assert.equal(granted.bundle.identityMatchVersion,2);
assert.deepEqual(idRows.map(m=>m.mode),['FULL','NIN','UNAVAILABLE']);
const mobileRef=(mode,n)=>crypto.createHmac('sha256',granted.grant).update('ATDZ-MATCH2|'+granted.bundle.sessionId+'|'+mode+'|'+crypto.createHash('sha256').update('ATDZ-NIN2|'+n).digest('hex')).digest('hex');
assert.equal(idRows[0].ref,mobileRef('FULL','000000000000000001'));
assert.equal(idRows[1].ref,mobileRef('NIN',assigned.members[1].nin));
const openBox=(n,c,b,box=idRows[0].box)=>{
 const k=crypto.pbkdf2Sync('ATDZ-ID2|'+n+'|'+c+'|'+b,Buffer.from(box.salt,'base64'),210000,32,'sha256');
 const dec=crypto.createDecipheriv('aes-256-gcm',k,Buffer.from(box.iv,'base64'));
 const bytes=Buffer.from(box.data,'base64');
 dec.setAAD(Buffer.from('ATDZ-BOX2|FULL|'+fixture.tag));dec.setAuthTag(bytes.subarray(-16));
 return JSON.parse(Buffer.concat([dec.update(bytes.subarray(0,-16)),dec.final()]).toString());
};
const readings=['000000000000000001','AB001234','2000-02-29'];
assert.deepEqual(openBox(...readings),[...readings,'2030-12-31','عضو اختبار']);
for(let i=0;i<3;i++){ const bad=[...readings];bad[i]+='1';assert.throws(()=>openBox(...bad)); }
assert.throws(()=>openBox(...readings,{...fixture.box,data:"a"+fixture.box.data.slice(1)}));
assert.notEqual(ctx.repIdentityRef_(rowFor(card),'RS-OTHER',granted.grant).ref,idRows[0].ref);
assert.notEqual(ctx.repIdentityRef_(rowFor(card),granted.bundle.sessionId,'b'.repeat(64)).ref,idRows[0].ref);
assert.doesNotMatch(JSON.stringify(granted.bundle),/000000000000000001|not-for-mobile|identityDigest|faceTemplate|cardNumber|birthDate/);
assert.equal(mobile(activate).bundle.members[0].identityMatch.ref,idRows[0].ref);
assert.equal(mobile({...activate,deviceId:'DEVICE-2'}).error,'REP_DEVICE_BOUND');
assert.equal(granted.bundle.agenda[0].executiveAllowed,false);
for(const type of ['AGO','AGEx']) {
  assert.equal(ctx.repExecutiveVoteAllowed_(type,'التقرير الأدبي',{}),false);
  assert.equal(ctx.repExecutiveVoteAllowed_(type,'[إلزامي] بند خاص',{executiveVotePolicy:{[type]:{allowTitles:['بند خاص']}}}),true);
}
assert.equal(ctx.repExecutiveVoteAllowed_('AGE','انتخاب',{}),true);
assert.equal(ctx.repExecutiveVoteAllowed_('AGEx','سحب الثقة',{executiveVotePolicy:{AGEx:{defaultAllowed:true,denyTitles:['سحب الثقة']}}}),false);
const auth={grant:granted.grant,deviceId:scope.deviceId};
const req=(operation,extra={})=>mobile({operation,...auth,...extra});
assert.equal(req('listDemoScenarios').scenarios.length,18);
assert.equal(req('getDemoScenario',{scenarioId:'DEMO-4'}).bundle.convocationRound,2);
const attachment={fileId:'F-TEST',fileName:'rep-test.txt',mimeType:'text/plain',dataBase64:'YWJj'};
const up=req('uploadRepAttachment',attachment); assert.equal(up.ok,true);assert.equal(up.mailSent,false);
assert.equal(req('uploadRepAttachment',attachment).driveId,up.driveId);
assert.equal(req('uploadRepAttachment',{...attachment,dataBase64:'eHl6'}).error,'REP_FILE_CONFLICT');
assert.equal(req('retrieveRepAttachment',{fileId:up.fileId}).data,'YWJj');
assert.equal(req('retrieveRepAttachment',{fileId:'not-mine'}).error,'REP_FILE_FORBIDDEN');
assert.equal(req('validateDemoDelivery',{...attachment,runId:'TEST-ONE',report:{sample:true}}).error,'REP_TEST_CLEANUP_REQUIRED');
props.set('REP_TEST_CLEANUP_ENABLED','1');
const test=req('validateDemoDelivery',{...attachment,runId:'TEST-ONE',report:{sample:true}});
assert.equal(test.ok,true);assert.equal(test.fileVerified,true); assert.equal(files.at(-1).trashed,true);
assert.equal(Object.keys(records).some(k=>k.includes('rep_test_runs')),false);
const mobileReport={sessionId:granted.bundle.sessionId,rulesVersion:granted.bundle.rulesVersion,convocationRound:2,documentKind:'PV',summary:'synthetic',attendanceSheet:[{memberId:'M-2',signed:true}],voteItems:[{yes:1,no:0,abstain:0}]};
assert.equal(req('submitFieldReport',{report:mobileReport}).error,'REP_QUORUM_INVALID');
mobileReport.attendanceSheet[0].lateArrival=true; mobileReport.attendanceSheet[0].arrivedAt='2026-12-16T16:01:00Z';
mobileReport.attendanceSheet.push({memberId:'M-1',signed:true});
mobileReport.attendanceSheet.push({memberId:'M-3',signed:true});
assert.equal(req('submitFieldReport',{report:{...mobileReport,voteItems:[{yes:2,no:0,abstain:0}]}}).error,'REP_VOTES_INVALID');
mobileReport.attachmentRefs=[{fileId:up.fileId,driveId:up.driveId}];
for(const key of ['photo','nin','faceTemplate','identityMatch','cardImage','birthDate'])
  assert.equal(req('submitFieldReport',{report:{...mobileReport,[key]:'reject'}}).error,'REP_REPORT_INVALID');
assigned.members[0].identityBox={...fixture.box,data:'a'+fixture.box.data.slice(1)};
assert.equal(req('submitFieldReport',{report:mobileReport}).error,'REP_SESSION_CHANGED');
assigned.members[0].identityBox=fixture.box;
console.log('PASS: offline identity vectors, binding, partial/duplicate data, no biometrics or ID in report');
const receipt=req('submitFieldReport',{report:mobileReport});assert.equal(receipt.ok,true);
assert.equal(req('submitFieldReport',{report:mobileReport}).duplicate,true);
assert.equal(req('submitFieldReport',{report:{...mobileReport,summary:'different'}}).error,'REP_REPORT_CONFLICT');
assert.equal(records['associatech_dz_field_reports/'+receipt.reportId].quorumRequired,1);
assert.equal(records['associatech_dz_field_reports/'+receipt.reportId].attendanceSheet[1].lateArrival,true);
const stored=records['associatech_dz_field_reports/'+receipt.reportId];
assert.equal(stored.presentCount,2);
assert.equal(stored.voteItems[0].eligibleVoterCount,1);
assert.equal(stored.voteItems[0].executiveAllowed,false);
assert.match(stored.voteItems[0].excludeExecNote,/مستثنون/);
records['associatech_dz_governance/national_summary']={settings:{executiveVotePolicy:{AGO:{defaultAllowed:false,allowTitles:['agenda']}}}};
assert.equal(req('retrieveRepAttachment',{fileId:up.fileId}).error,'REP_SESSION_CHANGED');
delete records['associatech_dz_governance/national_summary'];
assigned.convocationRound=3;
assert.equal(req('retrieveRepAttachment',{fileId:up.fileId}).error,'REP_ASSIGNMENT_UNAVAILABLE');
console.log('PASS: REP activation, device binding, scoped file upload/read, idempotency, temporary test cleanup, round-2 quorum, report ACK/conflict, stale assignment rejected');
// A separate synthetic election, including an auditor, with runoff and PDF.
const code2='AGE9P4', scope2={...scope,assocId:'club-election',dossierId:'DOS-ELECTION'};
const ed={...assigned,id:scope2.dossierId,assocId:scope2.assocId,type:'AGE',convocationRound:2,executiveSeats:2,agenda:['انتخاب محافظ الحسابات'],auditorCandidates:['Auditor A','Auditor B','Auditor C'],repSession:{...assigned.repSession,round:2,codeHash:crypto.createHash('sha256').update(code2).digest('hex')}};
const ec=[['P1','President A','PRESIDENT'],['P2','President B','PRESIDENT'],['E1','Executive A','EXECUTIVE'],['E2','Executive B','EXECUTIVE'],['E3','Executive C','EXECUTIVE']].map(([id,name,candidateGroup])=>({id,name,candidateGroup,status:'APPROVED',dossierId:ed.id}));
records['associatech_dz_clubs/'+ed.assocId]={wilaya:'04',dossiers:[ed],candidates:ec,appeals:[]};
const eg=mobile({...activate,...scope2,sessionCode:code2});assert.equal(eg.ok,true,JSON.stringify(eg));
const items=eg.bundle.agenda;
assert.equal(items.map(i=>i.kind).join(','),'AUDITOR,PRESIDENT,EXECUTIVE');
const rounds=(item,votes,cast=2)=>({ballotsCast:cast,blank:0,candidateVotes:item.candidates.map((c,i)=>({candidateId:c.id,votes:votes[i]}))});
const eReport={sessionId:eg.bundle.sessionId,rulesVersion:eg.bundle.rulesVersion,convocationRound:2,documentKind:'PV',summary:'Election',attendanceSheet:[{memberId:'M-1',signed:true},{memberId:'M-3',signed:true}],voteItems:[],electionResults:[{ballotId:items[0].id,rounds:[rounds(items[0],[2,0,0])]},{ballotId:items[1].id,rounds:[rounds(items[1],[2,0])]},{ballotId:items[2].id,rounds:[rounds(items[2],[2,1,1])]}]};
const submitE=()=>mobile({operation:'submitFieldReport',grant:eg.grant,deviceId:scope2.deviceId,report:eReport});
assert.equal(submitE().error,'REP_BALLOT_RUNOFF_REQUIRED');
eReport.electionResults[2].rounds.push({ballotsCast:2,blank:0,candidateVotes:[{candidateId:'E2',votes:2},{candidateId:'E3',votes:0}]});
const er=submitE();assert.equal(er.ok,true,JSON.stringify(er));
const electionStored=records['associatech_dz_field_reports/'+er.reportId];
assert.equal(electionStored.electionResults[2].elected.map(x=>x.id).join(','),'E1,E2');
assert.equal(electionStored.presidentName,'President A');
const eh=ctx.reportPdfHtml_({...electionStored,issuerRole:'المفتشية'}, {accreditation:'TEST'});
assert.match(eh,/Executive B/); assert.match(eh,/Auditor A/); assert.match(eh,/وزارة الشباب والرياضة/);
console.log('PASS: full election report rejects unresolved runoff and preserves results and header in PDF');

for (let i=1;i<=18;i++) {
 // Original grant was deliberately invalidated later in this test; use current synthetic election grant.
 const q=mobile({operation:'getDemoScenario',grant:eg.grant,deviceId:scope2.deviceId,scenarioId:'DEMO-'+i});
 assert.equal(q.ok,true,JSON.stringify(q));assert.equal(q.bundle.isDemo,true);assert.equal(q.bundle.wilaya,'04');assert.equal(q.bundle.contractVersion,2);assert.ok(q.bundle.testInstruction);
 if(i===10)assert.ok(q.bundle.members.every(m=>!m.paid));
 if(i===4)assert.equal(q.bundle.members.filter(m=>m.paid&&m.category!=='NON_VOTING').length,1);
 if(i===9)assert.equal(q.bundle.agenda.find(x=>x.kind==='AUDITOR').candidates.length,4);
 if(i===8)assert.equal(q.bundle.agenda.find(x=>x.kind==='EXECUTIVE').seats,2);
}
console.log('PASS: 18 scoped Android demo scenarios');

// One ticket for all eligible items. No external services in this suite.
const voteCode='VT-1A2B-3C4D-5E6F-7890', otherCode='VT-1111-2222-3333-4444';
const setupTickets=(letter,members,extra={})=>{
  const secret='AGO'+letter+'23';
  const d={...assigned,convocationRound:2,id:'DOS-'+letter,assocId:'ASSOC-'+letter,
    agenda:['التقرير المالي','التقرير الأدبي'],members,...extra,
    repSession:{...assigned.repSession,codeHash:crypto.createHash('sha256').update(secret).digest('hex')}};
  records['associatech_dz_clubs/'+d.assocId]={wilaya:'04',dossiers:[d],candidates:[],appeals:[]};
  const request={...activate,assocId:d.assocId,dossierId:d.id,sessionCode:secret};
  return {d,request};
};
const roster=assigned.members.map((m,i)=>({...m,email:'receiver'+i+'@example.org'}));
// A bureau restriction applies to attendance alone. Invalid proof cannot be signed.
const guest={category:"NON_VOTING",name:"طبيب تجريبي",position:"طبيب",nin:"TEST",proofFileId:"PROOF"};
const limited=setupTickets("F",[...roster,guest],{allowUnpaidAttendance:false,fiscalYear:"2025",
  fiscalPeriod:"H1",assemblyNumber:"AG/04/0025/2026/001",agenda:["تحديد مبلغ الاشتراك السنوي"]});
const sg=mobile(limited.request);
assert.equal(sg.ok,true);
assert.equal(sg.bundle.members[1].attendanceAllowed,false);
assert.equal(sg.bundle.members[3].attendanceAllowed,false);
const submitLimited=report=>mobile({operation:"submitFieldReport",deviceId:scope.deviceId,grant:sg.grant,report});
const limitedReport={sessionId:sg.bundle.sessionId,rulesVersion:sg.bundle.rulesVersion,reportCode:sg.bundle.reportCode,
  convocationRound:2,documentKind:"PV",summary:"internal-only",carriedDocs:["ورقة خاصة"],attendanceSheet:[{memberId:"M-1",signed:true}],
  voteItems:[{yes:0,no:1,abstain:0,proposedFee:"100"}]};
for(const memberId of ["M-2","M-4"])assert.equal(submitLimited({...limitedReport,attendanceSheet:[...limitedReport.attendanceSheet,{memberId,signed:true}]}).error,"REP_ATTENDANCE_FORBIDDEN");
assert.equal(submitLimited({...limitedReport,reportCode:"unknown"}).error,"REP_REPORT_INVALID");
assert.equal(submitLimited({...limitedReport,sessionConfirmed:false}).error,"REP_REPORT_NOT_FINAL");
assert.equal(submitLimited({...limitedReport,votingClosed:false}).error,"REP_REPORT_NOT_FINAL");
const ack=submitLimited(limitedReport);
assert.equal(ack.ok,true,JSON.stringify(ack));
assert.equal(ack.reportCode,sg.bundle.reportCode);
const denied=records["associatech_dz_field_reports/"+ack.reportId];
assert.equal(denied.subscriptionFee,"");
assert.equal(denied.voteItems[0].proposedFee,"100");
assert.equal(denied.assemblyNumber,limited.d.assemblyNumber);
assert.equal(denied.carriedDocs[0],"ورقة خاصة");
const refusedHtml=ctx.reportPdfHtml_({...denied,minutesVersion:2,inspectionVisa:"0001/2026/04/INS"},{});
assert.match(refusedHtml,/للسداسي الأول لسنة 2025/);
assert.match(refusedHtml,/رُفض المقترح/);
assert.match(refusedHtml,/100 دج/);
assert.doesNotMatch(refusedHtml,/الجهة المصدرة|الاشتراك السنوي المحدد|ورقة خاصة|internal-only/);
assert.equal(ctx.canAttend(guest,{attachments:[{id:"PROOF",category:"إثبات الصفة"}]},{}),true);
assert.equal(ctx.canAttend(roster[1],{allowUnpaidAttendance:true},{allowUnpaidAttendance:false}),false);
console.log("PASS: admission, report code, semester, rejected subscription, separate paper file and PDF");
// 9 paid attendees + one late paid attendee meet the 10/15 threshold.
const late=setupTickets("B",Array.from({length:19},(_,i)=>({name:"Test "+i,paid:i<15,category:i<5?"EXECUTIVE":"GENERAL"})),
  {convocationRound:1,agenda:["تقرير تجريبي"]});
late.d.repSession.round=1;
const lg=mobile(late.request);
assert.equal(lg.ok,true,JSON.stringify(lg));
assert.equal(lg.bundle.sessionFlow.closeVoting,"LAST_ELIGIBLE_BALLOT");
const lateReport={sessionId:lg.bundle.sessionId,rulesVersion:lg.bundle.rulesVersion,convocationRound:1,
  documentKind:"PV",votingClosed:true,sessionConfirmed:true,votingClosedAt:"2026-12-18T12:30:00Z",
  attendanceSheet:Array.from({length:10},(_,i)=>({memberId:"M-"+(i+1),signed:true,lateArrival:i===9,arrivedAt:i===9?"2026-12-18T12:20:00Z":"2026-12-18T11:00:00Z"})),
  voteItems:[{yes:4,no:0,abstain:1}]};
const finalSubmit=patch=>mobile({operation:"submitFieldReport",deviceId:scope.deviceId,grant:lg.grant,report:{...lateReport,...patch}});
assert.equal(finalSubmit({voteItems:[{yes:4,no:0,abstain:0}]}).error,"REP_VOTES_INVALID");
assert.equal(finalSubmit({votingClosedAt:"2026-12-18T12:19:59Z"}).error,"REP_ATTENDANCE_INVALID");
assert.equal(finalSubmit({documentKind:"NO_QUORUM",reason:"test",voteItems:[]}).error,"REP_QUORUM_INVALID");
const done=finalSubmit({});assert.equal(done.ok,true,JSON.stringify(done));
const snapshot=records["associatech_dz_field_reports/"+done.reportId];
assert.equal(snapshot.presentCount,10);assert.equal(snapshot.openingPresentCount,9);
assert.equal(snapshot.quorumMet,true);assert.equal(snapshot.summary,"");assert.equal(snapshot.votingClosed,true);
assert.match(ctx.reportPdfHtml_(snapshot,{}),/10 من أصل 15/);
assert.equal(finalSubmit({}).duplicate,true);
assert.equal(finalSubmit({voteItems:[{yes:5,no:0,abstain:0}]}).error,"REP_REPORT_CONFLICT");
console.log("PASS: late 10th attendee, final quorum, incomplete ballots, optional notes, immutable final delivery");
const trial=setupTickets('D',roster);
const dg=mobile(trial.request);
assert.equal(dg.receiptVersion,1);
const sendTicket=(g,overrides={})=>mobile({operation:'sendVoteReceipt',mode:g.receiptMode,
  memberId:'M-1',voteCode,deviceId:scope.deviceId,grant:g.grant,sessionId:g.bundle.sessionId,...overrides});
const before=mail.length;
for (const [override,err] of [
  [{memberId:'M-2'},'REP_RECEIPT_INELIGIBLE'],[{memberId:'M-3'},'REP_RECEIPT_INELIGIBLE'],
  [{deviceId:'another'},'REP_GRANT_EXPIRED'],[{sessionId:'other'},'REP_RECEIPT_SCOPE'],
  [{to:'else@example.org'},'REP_RECEIPT_INVALID'],[{choices:{a:'yes'}},'REP_RECEIPT_INVALID'],
  [{voteCode:'123'},'REP_RECEIPT_INVALID'],[{mode:'registered'},'REP_RECEIPT_SCOPE']
])assert.equal(sendTicket(dg,override).error,err);
mailFailure=true;
assert.equal(sendTicket(dg).error,'REP_RECEIPT_SEND_FAILED');
assert.equal(mail.length,before);
mailFailure=false;
assert.equal(sendTicket(dg).mailSent,true);
assert.equal(sendTicket(dg).duplicate,true);
assert.equal(sendTicket(dg,{voteCode:otherCode}).error,'REP_RECEIPT_CONFLICT');
assert.equal(mail.length,before+1);
assert.equal(mail.at(-1)[0],ctx.noticeRouting_().addresses.members);
assert.match(mail.at(-1)[1],/إيصال/);
assert.ok(mail.at(-1)[2].includes(voteCode));
assert.doesNotMatch(mail.at(-1)[2],/Synthetic|التقرير المالي|@|نعم|M-1/);
assert.ok(!JSON.stringify([...props]).includes(voteCode));
const dr={...mobileReport,sessionId:dg.bundle.sessionId,attachmentRefs:[],voteItems:[{yes:1,no:0,abstain:0},{yes:0,no:1,abstain:0}]};
const postReport=(g,r)=>mobile({operation:'submitFieldReport',deviceId:scope.deviceId,grant:g.grant,report:r});
const row={voteCode,choices:{'A-1':'yes','A-2':'no'}};
assert.equal(postReport(dg,dr).error,'REP_VOTE_SHEET_REQUIRED');
for(const bad of [[{...row,memberId:'M-1'}],[{...row,email:'a@example.org'}],[{...row,choices:{'A-1':'no','A-2':'yes'}}],[row,row],[{...row,choices:{'A-1':'yes'}}]]){
 assert.equal(postReport(dg,{...dr,voteCodesSheet:bad}).error,'REP_VOTE_SHEET_INVALID');
}
dr.voteCodesSheet=[row];
const saved=postReport(dg,dr);
assert.equal(saved.ok,true,JSON.stringify(saved));
assert.equal(postReport(dg,dr).duplicate,true);
const finalReport=records['associatech_dz_field_reports/'+saved.reportId];
const ticketRows=finalReport.voteCodesSheet;
assert.equal(ticketRows.length,1);
assert.equal(ticketRows[0].choices['A-1'],'التقرير المالي — نعم');
assert.equal(ticketRows[0].choices['A-2'],'التقرير الأدبي — لا');
assert.doesNotMatch(JSON.stringify(ticketRows),/memberId|@|recordedAt|Synthetic/);
const mailed=ctx.reportPdfHtml_(finalReport,{});
assert.doesNotMatch(mailed,/ملحق التحقق|VT-1A2B|التقرير الأدبي — لا/);
assert.ok(mailed.includes('التقرير المالي'));
assert.equal(mail.length,before+1);
const electionRows=[
 {voteCode,choices:{'A-1-R1':['AUD-1'],'A-2-R1':['P1'],'A-3-R1':['E1','E2'],'A-3-R2':['E2']}},
 {voteCode:otherCode,choices:{'A-1-R1':['AUD-1'],'A-2-R1':['P1'],'A-3-R1':['E1','E3'],'A-3-R2':['E2']}}
];
const sheets=ctx.repVoteSheet_({...eReport,voteCodesSheet:electionRows},eg.bundle,electionStored.attendanceSheet,[],electionStored.electionResults);
assert.equal(sheets.length,2);assert.ok(sheets.every(t=>Object.keys(t.choices).length===4));
assert.ok(sheets.every(t=>t.choices['A-3-R2'].includes('Executive B')));
console.log('PASS: one ticket per ballot, demo routing, eligibility, retry, anonymous annex, multiple items, elections and runoff');
props.set('PORTAL_NOTICE_ROUTING',JSON.stringify({mode:'registered',addresses:{}}));
const real=setupTickets('E',roster);
assert.equal(mobile(real.request).error,'REP_MAIL_FORBIDDEN');
const portalAuth={role:'REP',username:'testrep',credential:'x'.repeat(43)};
const grant={role:portalAuth.role,username:portalAuth.username,entityId:scope.repId,assocId:real.d.assocId,wilaya:'04',allow:['mail'],tokenHash:ctx.bridgeDigest_(portalAuth.credential)};
props.set('PORTAL_STATIC_BRIDGE_GRANTS',JSON.stringify([grant]));
assert.equal(mobile({...trial.request,portalAuth}).error,'REP_MAIL_FORBIDDEN');
const rg=mobile({...real.request,portalAuth});
assert.equal(rg.ok,true,JSON.stringify(rg));
assert.equal(sendTicket(rg,{portalAuth}).mailSent,true);
assert.equal(mail.at(-1)[0],roster[0].email);
assert.equal(sendTicket(rg,{portalAuth}).duplicate,true);
assert.equal(sendTicket(rg).error,'REP_MAIL_FORBIDDEN');
assert.equal(mail.length,before+2);
real.d.members[0].email='changed@example.org';
assert.equal(sendTicket(rg,{portalAuth}).error,'REP_RECEIPT_SCOPE');
real.d.members[0].email='';
assert.equal(sendTicket(mobile({...real.request,portalAuth}),{portalAuth}).error,'REP_RECEIPT_ADDRESS');
real.d.members[0].email=real.d.members[1].email;
assert.equal(sendTicket(mobile({...real.request,portalAuth}),{portalAuth}).error,'REP_RECEIPT_SHARED_ADDRESS');
assert.equal(mail.length,before+2);
console.log('PASS: registered mail grant, real-address resolution with simulated transport, missing/shared/changed address rejected');
props.set('PORTAL_NOTICE_ROUTING',JSON.stringify({mode:'demo',addresses:{}}));
const throttle=setupTickets('T',roster);
for(let i=0;i<5;i++) assert.equal(mobile({...throttle.request,sessionCode:'AGO8M3'}).error,'REP_CODE_INVALID');
assert.equal(mobile({...throttle.request,sessionCode:'AGO8M3'}).error,'REP_CODE_RATE_LIMITED');
console.log('PASS: representative session-code attempts are throttled after five failures');
