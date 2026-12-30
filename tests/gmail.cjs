const assert=require("node:assert/strict"), vm=require("node:vm"), fs=require("node:fs");
const email="owner@example.org";
const auth={idToken:"test",role:"MJS-ADMIN",username:"MJS-ADMIN",wilaya:"00"};
const entry={role:auth.role,username:auth.username,wilaya:"*",allow:["mail"]};
const props={CENTRAL_EMAIL:email,PORTAL_STATIC_BRIDGE_GRANTS:JSON.stringify([entry])};
let raw, status=200, response='{"id":"sent-id"}', i=0;
const s=vm.createContext({
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]})},
  Utilities:{Charset:{UTF_8:"utf8"},getUuid:()=>String(++i),
    base64Encode:v=>Buffer.from(v).toString("base64"),base64EncodeWebSafe:v=>Buffer.from(v).toString("base64url")},
  ScriptApp:{getOAuthToken:()=>"fake"},
  UrlFetchApp:{fetch:(url,opt)=>{
    assert.equal(url,"https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    assert.equal(opt.headers.Authorization,"Bearer fake");
    raw=Buffer.from(JSON.parse(opt.payload).raw,"base64url").toString();
    return {getResponseCode:()=>status,getContentText:()=>response};
  }}
});
vm.runInContext(fs.readFileSync("apps-script/Code.gs","utf8"),s);
s.bridgeGoogleEmail_=()=>email;
const notice={action:"registeredNotice",mode:"registered",noticeType:"NOTICE",portalAuth:auth};
const verify=(req={})=>s.staticBridgeRequest_({...notice,...req});
assert.equal(verify().action,"registeredNotice");
assert.equal(verify({action:"authorize"}).canMail,true);
for(const change of [{action:"mail"},{action:"noticeSettings"},{action:"inbox"},{action:"upload"},
  {mode:"demo"},{reportId:"abc"},{noticeType:"PV_ACCREDITED"},{portalAuth:{...auth,wilaya:"04"}},
  {portalAuth:{...auth,username:"ADMIN-ALL"}}]) assert.ok(verify(change).error);
for(const change of [{driveOnly:true},{allow:[]},{expiresAt:"2000-01-01"},{loginEmail:"other@example.org"}]){
  props.PORTAL_STATIC_BRIDGE_GRANTS=JSON.stringify([{...entry,...change}]);
  assert.ok(verify().error);
}
props.PORTAL_STATIC_BRIDGE_GRANTS=JSON.stringify([entry]);
s.bridgeGoogleEmail_=()=>"other@example.org";
assert.ok(verify().error);
const fallback=vm.createContext({PropertiesService:{getScriptProperties:()=>({getProperty:k=>k==="CENTRAL_EMAIL"?"":props[k]})}});
vm.runInContext(fs.readFileSync("apps-script/Code.gs","utf8"),fallback);
fallback.bridgeGoogleEmail_=()=>fs.readFileSync("js/config.js","utf8").match(/centralEmail:\s*"([^"]+)"/)[1];
assert.equal(fallback.staticBridgeRequest_(notice).action,"registeredNotice");
const subject="اختبار الإشعار عبر الجسر ✅", to="recipient+tag@example.org";
const blob={getName:()=>"محضر.pdf",getContentType:()=>"application/pdf",getBytes:()=>[0,255,1]};
const send=()=>s.sendGmail_(to,subject,{body:"مرحبا",htmlBody:"<b>مرحبا</b>"},{attachments:[blob]});
assert.equal(send(),"sent-id");
assert.ok(raw.startsWith("To: "+to+"\r\n"));
assert.equal([...raw.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map(m=>Buffer.from(m[1],"base64").toString()).join(""),subject);
for(const value of ["مرحبا","<b>مرحبا</b>",blob.getBytes()]) assert.ok(raw.includes(Buffer.from(value).toString("base64")));
assert.ok(raw.includes(encodeURIComponent(blob.getName())));
assert.throws(()=>s.sendGmail_(to,"A\r\nBcc: bad",{},{}),/GMAIL_REJECTED/);
for(const [code,body,reason] of [[200,"{}","UNCONFIRMED"],[503,"","UNCONFIRMED"],[403,"SERVICE_DISABLED","API_DISABLED"],
  [403,"insufficientPermissions","SCOPE"],[429,"","QUOTA"],[400,"{}","REJECTED"]]) {
  status=code;response=body;
  assert.throws(send,new RegExp("GMAIL_"+reason));
}
console.log("Gmail MIME, receipts, failures and national notice grant OK");
