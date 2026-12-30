const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
const id="ASS-MODEL_16-04-01",sid="RS-"+"a".repeat(32);
const props={REP_GRANT_old:JSON.stringify({assocId:id,sessionId:sid}),REP_GRANT_live:JSON.stringify({assocId:"else",sessionId:sid}),MEMBER_LABEL_ROOT_V2:"keep"};
const box={Utilities:{getUuid:()=>"example"},PropertiesService:{getScriptProperties:()=>({getProperty:()=>null,getProperties:()=>({...props}),deleteProperty:k=>delete props[k]})}};
vm.createContext(box);vm.runInContext(fs.readFileSync("apps-script/Code.gs","utf8"),box);
box.bridgeDigest_=s=>require("node:crypto").createHash("sha256").update(s).digest("hex");
const b={stage:"INSTALLATION",mandateId:"m",reportId:"r",winners:[{candidateId:"p"},{candidateId:"q"}]};
let doc={club:{id,wilaya:"04",accessCode:"new",members:[{mailId:"member",ninTag:"tag"}],boardTransition:b},wilaya:"04",rev:1,
 dossiers:[{id:"d",assocId:id,type:"AGE",status:"PENDING"}],candidates:[{id:"c",mailId:"member",assocId:id,dossierId:"d",status:"REJECTED"}]};
box.repFetch_=(path,o)=>{
 assert.equal(path,"associatech_dz_clubs/"+id);
 if(o.method){assert.equal(o.headers["if-match"],"etag");doc=JSON.parse(o.payload);return;}
 return {getAllHeaders:()=>({ETag:"etag"}),getContentText:()=>JSON.stringify(doc)};
};
box.firebaseMailRecord_=path=>path==="associatech_dz_files/file"?{file:{id:"file",driveId:"document",wilaya:"04",assocId:id}}:null;
const call=(operation,other)=>box.clubMobile_({operation,assocId:id,wilaya:"04",code:"new",rev:doc.rev,dossierId:"d",...other});
assert.throws(()=>call("confirmRegistration",{code:"old"}),/CLUB_SCOPE/);
call("confirmRegistration");assert.ok(doc.club.initialRegistrationConfirmed);
assert.throws(()=>call("confirmRegistration",{rev:1}),/REFRESH/);
const appeal={reason:"test",candidateId:"c",ninTag:"tag"};
call("appealCandidacy",appeal);assert.throws(()=>call("appealCandidacy",appeal),/APPEAL_INVALID/);
assert.equal(doc.appeals[0].appealType,"CANDIDACY");
const installation={reportId:"r",mandateId:"m",minutesId:"file",presidentId:"p",positions:[{candidateId:"p",position:"رئيس الجمعية"},{candidateId:"q",position:"الأمين العام"}]};
assert.throws(()=>call("submitInstallation",{...installation,presidentId:"q"}),/BOARD_INVALID/);
call("submitInstallation",installation);
assert.equal(doc.club.boardTransition.stage,"DOCUMENTS");
assert.equal(doc.club.members.length,1);
doc.dossiers[0].appointmentConfirmed=true;
assert.throws(()=>call("addGuest"),/INVITATIONS_CLOSED/);
box.bridgeDigest_=x=>x;
box.staticBridgeRequest_=()=>({action:"authorize"});
const actor={username:"admin",role:"ADMIN-ALL",code:"test"};
box.firebaseMailRecord_=path=>path.endsWith("national_summary")?{accounts:[actor]}:path.endsWith("clubs")?{[id]:doc}:{};
const retired={id:"d",assocId:id,sid};
const request={portalAuth:{username:"admin",role:actor.role},code:"test",associations:[id],retired:[retired],files:["demo","other"]};
assert.throws(()=>box.cleanupDemo_({...request,code:"wrong"}),/ADMIN_REQUIRED/);
assert.throws(()=>box.cleanupDemo_({...request,associations:["real"]}),/NOT_DEMO/);
request.before=box.cleanupDemo_({...request,preflight:true}).before;
const iter=arr=>({hasNext:()=>!!arr.length,next:()=>arr.shift()}),trash=[];
const file=(fid,assocId)=>({getDateCreated:()=>new Date(0),getId:()=>fid,
 getDescription:()=>JSON.stringify({assocId,associatechScope:true,wilaya:"04"}),setTrashed:()=>trash.push(fid)});
box.DriveApp={getFoldersByName:()=>iter([{getFiles:()=>iter([file("demo",id),file("other","real"),file("unlinked",id)])}])};
box.cleanupDemo_(request);assert.deepEqual(trash,["demo"]);
assert.ok(props.REP_GRANT_live && !props.REP_GRANT_old && props.MEMBER_LABEL_ROOT_V2);
const html=box.reportPdfHtml_({voteItems:[{title:"<test>",yes:5}],electionResults:[{rounds:[{candidateVotes:[{name:"<name>",votes:3}]}]}]},{});
assert.ok(html.includes("المداولة") && html.includes("&lt;name&gt;")&&!html.includes("<test>"));
assert.ok(box.buildOfficialMail({rawBody:"<test>"}).htmlBody.includes("&lt;test&gt;"));
console.log("PASS club revision, installation, candidacy, registration, scoped cleanup, PDF and mail templates");
