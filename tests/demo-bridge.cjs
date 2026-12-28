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

// The retired public transport must fail closed even with legacy properties.
for(const mode of [undefined,'demo','registered']){
 if(mode)props.set('PORTAL_NOTICE_ROUTING',JSON.stringify({mode,addresses:{}}));
 assert.equal(send({action:'noticeRouting'}).mode,'registered');
 for(const operation of ['upload','file','notice','inbox']){
  assert.equal(demo({...upload,operation}).error,'MAIL_MODE_CHANGED');
 }
}
assert.equal(mail.length,0);assert.equal(files.length,0);
const grant=(wilaya,secret)=>({role:'DJS-BUREAU',wilaya,allow:['upload','file','mail'],
 recipients:['club@example.invalid'],tokenHash:ctx.bridgeDigest_(secret.repeat(43))});
const identity=(wilaya,secret)=>({role:'DJS-BUREAU',wilaya,credential:secret.repeat(43)});
props.set('PORTAL_STATIC_BRIDGE_GRANTS',JSON.stringify([grant('04','A'),grant('05','B')]));
const portalAuth=identity('04','A');
const payload={...upload,action:'upload',portalAuth,routeKind:'',to:'club@example.invalid'};
mailFailure=true;
const partial=send(payload);
assert.equal(partial.ok,true,JSON.stringify(partial));assert.equal(partial.mailSent,false);
assert.equal(partial.mailError,'BRIDGE_MAIL_SEND_FAILED');assert.equal(files.length,1);
mailFailure=false;
const retry=send(payload);assert.equal(retry.id,partial.id);assert.equal(retry.mailSent,true);
assert.equal(send(payload).id,partial.id);assert.equal(mail.length,1);assert.equal(files.length,1);
assert.equal(mail[0][0],payload.to);
const read={action:'file',portalAuth,id:retry.id};
assert.equal(send(read).data,payload.dataBase64);
assert.equal(send({...read,portalAuth:identity('05','B')}).error,'FILE_SCOPE_FORBIDDEN');
assert.equal(send({...read,portalAuth:identity('05','A')}).error,'BRIDGE_CREDENTIAL_REJECTED');
const stored=send({...payload,to:'other@example.invalid',meta:{...upload.meta,id:'F-OTHER'}});
assert(stored.ok && stored.id && !stored.mailSent);assert.equal(mail.length,1);
assert.equal(stored.mailError,'BRIDGE_RECIPIENT_FORBIDDEN');
const report={assocId:'club-test',wilaya:'04',assocName:'جمعية التجربة',issuerRole:'المفتشية الولائية لأم البواقي',inspectionVisa:'INS-04-TEST',accreditedAt:'2026-12-16',heldAt:'2026-12-15',type:'AGO',summary:'خلاصة تجريبية',agenda:['بند أول'],voteItems:[{title:'بند أول',yes:5,no:1}],presentCount:6,quorumRequired:4};
const newVisa="INS/04/2026/0003";
const fresh=ctx.reportPdfHtml_({...report,inspectionVisa:newVisa,totalMemberCount:19,totalVotingCount:15,presentCount:10,
  voteItems:[{title:"المصادقة على التقرير الأدبي",yes:5,no:0,abstain:0}]},{});
assert.equal(fresh.split(newVisa).length-1,2);
assert.match(fresh,/رقم التأشيرة<.th><td dir="ltr">INS/);
assert.match(fresh,/منهم 4 غير مسددين لا يُحتسبون في النصاب/);
assert.match(fresh,/تمت المصادقة بالإجماع على «التقرير الأدبي»/);
assert.doesNotMatch(fresh,/استُبعدوا|على بند /);
records.associatech_dz_clubs={a:{club:{id:"a"},dossiers:[{id:"1"},{id:"1"}]},b:{club:{id:"b"},dossiers:{a:{id:"2"},b:{id:"3",deleted:true}}},c:{club:{id:"c"},deleted:true}};
assert.deepEqual(send({action:"overviewTotals"}),{ok:true,associations:2,assemblies:2});

console.log("PASS: retired public bridge denied, scoped upload and retrieval, retry deduplication, recipient restrictions, report and totals");
