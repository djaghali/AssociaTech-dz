const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const crypto = require('node:crypto');
const props = new Map(), files = [], mail = [], records = {};
let mailFailure = false, lock = false, pdfHtml = '';
const it = arr => ({hasNext: () => arr.length > 0, next: () => arr.shift()});
const folder = {getId: () => 'folder', getFilesByName: name => it(files.filter(f => f.getName() === name)), createFile: b => {
  const f = {desc:'', getId:()=> 'F'+(files.indexOf(f)+1),getName:()=>b.name,getDescription:()=>f.desc,setDescription:x=>f.desc=x,getUrl:()=> 'https://example.invalid/'+f.getId(),getParents:()=>it([folder]),getBlob:()=>b,getMimeType:()=>b.mime};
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
  UrlFetchApp:{fetch:url=>({getResponseCode:()=>200,getContentText:()=>JSON.stringify(records[url.replace(/^.*app\//,'').replace(/\.json$/,'')]||null)})},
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
