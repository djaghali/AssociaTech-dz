// Apps Script HTTP contract. No network or live identities.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const digest=s=>crypto.createHash('sha256').update(s).digest('hex'),root=crypto.randomUUID();
const b=vm.createContext({PropertiesService:{getScriptProperties:()=>({getProperty:k=>k==="MEMBER_LABEL_ROOT_V2"?root:null})},Utilities:{
  getUuid:crypto.randomUUID,Charset:{UTF_8:"utf8"},computeHmacSha256Signature:(s,k)=>crypto.createHmac("sha256",k).update(s).digest(),
  base64Encode:x=>Buffer.from(x).toString("base64"),base64Decode:x=>Array.from(Buffer.from(x,"base64")),
  newBlob:x=>({getBytes:()=>Array.from(Buffer.from(x)),getDataAsString:()=>Buffer.from(x).toString("utf8")})}});
vm.runInContext(fs.readFileSync("apps-script/Code.gs","utf8"),b);
const id='ASS-MODEL_16-04-01',code=crypto.randomUUID(),admin=crypto.randomUUID();
const gov={accounts:[{role:"ADMIN-ALL",username:"example",code:admin}]};
const clubs={},files={},archive={},drive={};
const db={associatech_dz_clubs:clubs,associatech_dz_files:files,associatech_dz_archive:archive,associatech_dz_governance:{national_summary:gov}};
const get=path=>path.split("/").reduce((o,k)=>o?.[k],db);
const iter=a=>({hasNext:()=>!!a.length,next:()=>a.shift()});
let writes=0;
const folder={getId:()=>"folder",getFilesByName:()=>iter([]),createFile(blob){
 const fid=crypto.randomUUID();let meta;
 return drive[fid]={getParents:()=>iter([folder]),getId:()=>fid,getBlob:()=>blob,getUrl:()=>"test",getDescription:()=>meta,setDescription:s=>meta=s};
}};
Object.assign(b,{bridgeDigest_:digest,withScriptLock_:fn=>fn(),jsonOut_:x=>x,firebaseMailRecord_:get,
 DriveApp:{getFileById:id=>drive[id],getFoldersByName:()=>iter([folder])},repFetch_:(path,options)=>{
 const text=JSON.stringify(get(path)??null),tag=digest(text);
 if(options.method){
   assert.equal(options.headers["if-match"],tag);const [r,i]=path.split("/");
   db[r][i]=JSON.parse(options.payload);writes++;
 }
 return {getAllHeaders:()=>({ETag:tag}),getContentText:()=>text};
}});
const call=(operation,params={})=>b.doPost({postData:{contents:JSON.stringify({action:"clubMobile",operation,code,assocId:id,wilaya:"04",...params})}});
const ok=r=>{assert.ok(r.ok,r.error);return r};
const read=()=>ok(call("getClubState"));
const keys=()=>{const {rev,stamp}=read();return {rev,stamp,requestId:crypto.randomUUID()}};
const write=(op,p)=>ok(call(op,{...keys(),...p}));
const host={code:admin,username:"example"};
assert.equal(call("listWilayas").error,"CLUB_SCOPE");
assert.equal(ok(call("listWilayas",host)).empty,true);
clubs[id]={clubId:id,club:{id,wilaya:"04",accessCode:code,name:"Example",members:[]},wilaya:"04",rev:1};
assert.equal(ok(call("listWilayas",host)).wilayas[0],"04");
assert.equal(ok(call("listClubs",host)).clubs[0].id,id);
assert.equal(ok(call("resolveClub")).clubs.length,1);
assert.equal(call("syncClub",{code:admin}).error,"CLUB_SCOPE");
assert.equal(call("syncClub",{wilaya:"05"}).error,"CLUB_SCOPE");
const proof=name=>{
 const ninTag=digest(name),iv=crypto.randomBytes(12);
 const key=crypto.createHmac("sha256",root).update("ATDZ-LABEL2|04|"+id).digest();
 const c=crypto.createCipheriv("aes-256-gcm",key,iv);
 c.setAAD(Buffer.from("ATDZ-NAME2|"+id+"|"+ninTag));
 const data=Buffer.concat([c.update(name),c.final(),c.getAuthTag()]).toString("base64");
 return {ninTag,identityBox:{mode:"NIN",v:2,salt:crypto.randomBytes(16).toString("base64"),iv:iv.toString("base64"),data:crypto.randomBytes(60).toString("base64")},labelBox:{iv:iv.toString("base64"),data}};
};
const person=proof("عضو تجريبي"),k=keys(),args={...k,person};
const mailId=ok(call("registerMember",args)).recordId;
assert.ok(ok(call("registerMember",args)).duplicate);
assert.equal(call("registerMember",{...args,position:"other"}).error,"CLUB_CONFLICT");
assert.equal(call("registerMember",{...k,requestId:"new",person}).error,"CLUB_REFRESH");
assert.equal(call("registerMember",{...keys(),person}).error,"MEMBER_EXISTS");
assert.equal(ok(call("getClubProfile")).members[0].name,"عضو تجريبي");
write("confirmRegistration");
assert.equal(call("registerMember",{...keys(),person:proof("another")}).error,"REGISTRATION_CLOSED");
const upload=(category,dossierId)=>{
 const payload={fileId:"CLF-"+crypto.randomUUID(),fileName:"test.pdf",mimeType:"application/pdf",dataBase64:"dGVzdA==",category,dossierId};
 const id=write("uploadDocument",payload).fileId;
 assert.ok(write("uploadDocument",payload).duplicate);
 assert.equal(ok(call("getDocument",{fileId:id,dossierId})).dataBase64,payload.dataBase64);
 return id;
};
const who={mailId,ninTag:person.ninTag};
write("submitPayment",{...who,fileId:upload("وصل تسديد اشتراك")});
assert.equal(clubs[id].club.members[0].paid,false);
assert.equal(ok(call("syncClub")).members[0].paymentStatus,"PENDING");
const application=write("submitMembership",{person:proof("طالب جديد"),fileId:upload("طلب انخراط خطي")}).recordId;
const resignation=write("submitResignation",{...who,fileId:upload("استقالة")}).recordId;
const ga={type:"AGE",agenda:[],place:"Test",fiscalYear:"2026",fiscalPeriod:"2026",executiveSeats:3,applicationIds:[application],resignationIds:[resignation]};
assert.equal(call("requestGA",{...keys(),...ga,date:"2026-02-30",time:"15:00"}).error,"SCHEDULE_INVALID");
const dossierId=write("requestGA",ga).recordId;
assert.equal(clubs[id].dossiers[0].time,"");
write("updateAgenda",{...ga,dossierId,agenda:["تقرير"]});
assert.equal(clubs[id].dossiers[0].agenda.length,5);
const proofFileId=upload("إثبات الصفة",dossierId);
write("attachDocument",{dossierId,fileId:proofFileId});
write("addGuest",{dossierId,guest:{...proof("مدعو تجريبي"),mailId:"guest",proofFileId}});
const candidateId=write("submitCandidacy",{...who,dossierId,candidateGroup:"PRESIDENT"}).recordId;
const appeal={dossierId,candidateId,ninTag:who.ninTag,reason:"test"};
assert.equal(call("appealCandidacy",{...keys(),...appeal}).error,"APPEAL_INVALID");
clubs[id].candidates[0].status="REJECTED";
write("appealCandidacy",appeal);
const s=ok(call("syncClub"));
assert.equal(s.appeals.length,1);assert.equal(s.candidates[0].status,"REJECTED");
assert.equal(s.members.length,1);assert.equal(s.dossiers[0].guests.length,1);
assert.ok(!JSON.stringify(s).includes(code)&&!JSON.stringify(s).includes("identityBox"));
const d=clubs[id].dossiers[0];d.status="APPROVED";d.appointmentConfirmed=true;
assert.equal(call("submitPayment",{...keys(),...who}).error,"PAYMENT_CLOSED");
d.repSession={codeHash:"a".repeat(64)};b.fieldState_=()=>({phase:"RECEIVED"});
assert.equal(call("uploadDocument",keys()).error,"FIELD_LOCK");
assert.ok(ok(call("syncClub")).fieldLocked);
archive.other={id:"other",assocId:"other",wilaya:"04",accreditedAt:"date",inspectionVisa:"visa"};
archive.own={...archive.other,id:"own",assocId:id};
assert.equal(ok(call("listMinutes")).minutes.length,1);
assert.equal(call("getMinutesPdf",{archiveId:"other"}).error,"MINUTES_INVALID");
b.reportPdf_=()=>({getName:()=>"file.pdf",getBytes:()=>[1,2]});
assert.equal(ok(call("getMinutesPdf",{archiveId:"own"})).dataBase64,"AQI=");
clubs[id].club.accessCode="rotated";assert.equal(call("syncClub").error,"CLUB_SCOPE");
delete clubs[id];assert.equal(call("getClubState").error,"CLUB_SCOPE");
assert.equal(ok(call("listClubs",host)).clubs.length,0);
console.log("PASS clubMobile directory, identity, payments, membership, meetings, documents, candidacy, scope, lock, reset",writes);
