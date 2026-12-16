const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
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
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)})},
  LockService:{getScriptLock:()=>({tryLock(){if(lock)return false;lock=true;return true},releaseLock(){lock=false}})},
  CacheService:{getScriptCache:()=>({get:k=>cache.get(k),put:(k,v)=>cache.set(k,v)})},
  DriveApp:{getFoldersByName:()=>it([folder]),getFileById:id=>files.find(f=>f.getId()===id)},
  MailApp:{sendEmail(...args){if(mailFailure)throw Error('mock mail failure');mail.push(args)}},
  UrlFetchApp:{fetch:(url,opt={})=>{
    const path=url.replace(/^.*app\//,'').replace(/\.json$/,'');
    if(opt.method==='put') records[path]=JSON.parse(opt.payload);
    if(opt.method==='delete') delete records[path];
    return {getResponseCode:()=>200,getContentText:()=>JSON.stringify(records[path]||null),getAllHeaders:()=>({ETag:'mock-etag'})};
  }},
  Utilities:{newBlob:blob,base64Decode:s=>Buffer.from(s,'base64'),base64Encode:b=>Buffer.from(b).toString('base64'),computeDigest:(alg,s)=>Array.from(crypto.createHash('sha256').update(s).digest()),DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'}}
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
assert.equal(demo(reportNotice).ok,true);
assert.equal(mail.at(-1)[0],'champdetirainmlila@gmail.com'); assert.equal(mail.at(-1)[3].attachments[0].name,'PV-ARC-TEST.pdf');
assert.match(pdfHtml,/الجهة المصدرة: المفتشية الولائية لأم البواقي/); assert.match(pdfHtml,/INS-04-TEST/);
assert.match(pdfHtml,/خلاصة تجريبية/);
assert.equal(demo({...reportNotice,reportId:'ARC-OTHER'}).error,'MAIL_REPORT_NOT_FOUND');
props.set('PORTAL_NOTICE_ROUTING',JSON.stringify({mode:'registered',addresses:{}}));
assert.equal(demo(upload).error,'MAIL_MODE_CHANGED');
console.log('PASS: demo scope, private files denied, Drive ID persists across retry, admin mail disabled, appeal routing, PDF attachment and issuer, registered mode isolated');
fs.writeFileSync('/tmp/associatech-synthetic-report.html',pdfHtml);

// Directorate tests. All records/Drive/mail are mocked; no live data is touched.
props.set('PORTAL_NOTICE_ROUTING',JSON.stringify({mode:'demo',addresses:{}}));
const code='A'.repeat(32), hash=crypto.createHash('sha256').update(code).digest('hex');
const scope={assocId:'club-rep',dossierId:'DOS-REP',repId:'REP-TEST',wilaya:'04',deviceId:'DEVICE-1'};
const assigned={id:scope.dossierId,assocId:scope.assocId,repId:scope.repId,wilaya:'04',status:'APPROVED',type:'AGO',convocationRound:2,submittedAt:'2026-12-16',time:'16:00',place:'test',assocName:'test',agenda:['agenda'],members:[{name:'Synthetic 1',paid:true,category:'GENERAL'},{name:'Synthetic 2',paid:false,category:'GENERAL'},{name:'Synthetic 3',paid:true,category:'EXECUTIVE'}],repSession:{codeHash:hash,round:2,repId:scope.repId,expiresAt:'2099-12-31T23:59:59Z'}};
records['associatech_dz_clubs/club-rep']={wilaya:'04',dossiers:[assigned],candidates:[],appeals:[]};
records['associatech_dz_governance/wilaya_04']={representatives:[{id:scope.repId,wilaya:'04',status:'APPROVED',accessCode:'REP-SYNTHETIC'}]};
const mobile=p=>send({action:'repMobile',demoKey:'ATDZ-PAGES-DEMO-V1',...p});
const activate={operation:'activateSession',...scope,sessionCode:code,repCode:'REP-SYNTHETIC'};
assert.equal(mobile({...activate,sessionCode:'B'.repeat(32)}).error,'REP_CODE_INVALID');
const granted=mobile(activate); assert.equal(granted.ok,true); assert.equal(granted.bundle.rules.secondRoundMinPaidPresent,1);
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
const code2='C'.repeat(32), scope2={...scope,assocId:'club-election',dossierId:'DOS-ELECTION'};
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
assert.match(eh,/Executive B/); assert.match(eh,/Auditor A/); assert.match(eh,/المفتشية/);
console.log('PASS: full election report rejects unresolved runoff and preserves results and issuer in PDF');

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
