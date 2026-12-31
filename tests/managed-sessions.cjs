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
  UrlFetchApp:{fetch:(url,opt={})=>{
    const path=url.replace(/^.*app\//,'').replace(/\.json$/,'');
    if(opt.method==='put') records[path]=JSON.parse(opt.payload);
    if(opt.method==='delete') delete records[path];
    return {getResponseCode:()=>200,getContentText:()=>JSON.stringify(records[path]||null),getAllHeaders:()=>({ETag:'mock-etag'})};
  }},
  Utilities:{getUuid:()=>crypto.randomUUID(),computeHmacSha256Signature:(s,key)=>Array.from(crypto.createHmac("sha256",key).update(s).digest()),newBlob:blob,base64Decode:s=>Buffer.from(s,'base64'),base64Encode:b=>Buffer.from(b).toString('base64'),computeDigest:(alg,s)=>Array.from(crypto.createHash('sha256').update(s).digest()),DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'}}
});
ctx.Date=class extends Date {static now(){return Date.parse("2026-12-16T15:00:00Z")}};
vm.runInContext(fs.readFileSync('apps-script/Code.gs','utf8'),ctx);
ctx.sendGmail_=(...args)=>{if(mailFailure)throw Error('mock mail failure');mail.push(args)};
const send = (p) => ctx.doPost({postData:{contents:JSON.stringify(p)}});
const code='AGO7K2', hash=crypto.createHash('sha256').update(code).digest('hex');
const scope={assocId:'club-rep',dossierId:'DOS-REP',repId:'REP-TEST',wilaya:'04',deviceId:'DEVICE-1'};
const assigned={id:scope.dossierId,assocId:scope.assocId,repId:scope.repId,wilaya:'04',status:'APPROVED',type:'AGO',convocationRound:2,submittedAt:'2026-12-16',time:'16:00',place:'test',assocName:'test',agenda:['agenda'],members:[{name:'Synthetic 1',paid:true,category:'GENERAL'},{name:'Synthetic 2',paid:false,category:'GENERAL'},{name:'Synthetic 3',paid:true,category:'EXECUTIVE'}],repSession:{codeHash:hash,round:2,repId:scope.repId,expiresAt:'2099-12-31T23:59:59Z'}};
assigned.members.forEach((m,i)=>m.nin=String(990+i)+"0".repeat(15));
records['associatech_dz_clubs/club-rep']={wilaya:'04',dossiers:[assigned],candidates:[],appeals:[]};
records['associatech_dz_governance/wilaya_04']={representatives:[{id:scope.repId,wilaya:'04',status:'APPROVED',accessCode:'REP-SYNTHETIC'}]};
props.set("MEMBER_LABEL_ROOT_V2","synthetic-private-test-root");
const mobile=p=>send({action:'repMobile',demoKey:'ATDZ-PAGES-DEMO-V1',...p});
const account = {deviceId:scope.deviceId,wilaya:scope.wilaya,nin:"990000000000000001",repCode:"REP-SYNTHETIC"};
records["associatech_dz_governance/wilaya_04"].representatives[0].nin=account.nin;
const savedClubs=records.associatech_dz_clubs;
records.associatech_dz_clubs={...savedClubs,[scope.assocId]:records["associatech_dz_clubs/"+scope.assocId]};
const listed=mobile({...account,operation:"listMyAssignments"});
assert.equal(listed.ok,true,JSON.stringify(listed));
assert.deepEqual(listed.assignments.map(x=>x.dossierId),[scope.dossierId]);
assert.equal(mobile({...account,repCode:"bad",operation:"listMyAssignments"}).error,"REP_ACCOUNT_INVALID");
const start={...account,...listed.assignments[0],operation:"startMyAssignment"};
const firstStart=mobile(start);
assert.equal(firstStart.ok,true,JSON.stringify(firstStart));
assert.equal(mobile(start).grant,firstStart.grant);
const secondStart=mobile({...start,deviceId:"DEVICE-2"});
assert.equal(secondStart.error,"REP_DEVICE_BOUND");

assert.equal(mobile({...start,dossierId:"wrong"}).error,"REP_ASSIGNMENT_UNAVAILABLE");
assert.equal(mobile({...start,issuedAt:"old"}).error,"REP_SESSION_CHANGED");
records.associatech_dz_clubs=savedClubs;
console.log("PASS: account assignments, retry and second device");

assert.equal(mobile({operation:"adminSessions"}).error,"REP_ADMIN_REQUIRED");
const portalAuth={role:"ADMIN-ALL",username:"admin",credential:"x".repeat(43)};
props.set("PORTAL_STATIC_BRIDGE_GRANTS",JSON.stringify([{role:"ADMIN-ALL",username:"admin",wilaya:"*",allow:[],tokenHash:ctx.bridgeDigest_(portalAuth.credential)}]));
records.associatech_dz_clubs={[scope.assocId]:records["associatech_dz_clubs/"+scope.assocId]};
const control={operation:"setSessionPaused",portalAuth,assocId:scope.assocId,dossierId:scope.dossierId,round:2};
assert.equal(mobile({operation:"adminSessions",portalAuth}).sessions[0].started,true);
assert.equal(mobile({...control,paused:true}).ok,true);
assert.equal(mobile(start).error,"REP_SESSION_PAUSED");
assert.equal(mobile({...control,paused:false}).ok,true);
assert.equal(mobile(start).grant,firstStart.grant);
assert.equal(mobile({...start,deviceId:"DEVICE-2"}).error,"REP_DEVICE_BOUND");
for(const operation of ["activateSession","listDemoScenarios","validateDemoDelivery"])
  assert.equal(mobile({operation}).error,"REP_OPERATION_FORBIDDEN");
console.log("PASS: owner device, admin suspend/resume, retired session-code and demo operations");
