const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const source=fs.readFileSync("apps-script/Code.gs","utf8");
let sent=0,mail=0,removed=0;
const tokens=Array.from({length:42},(_,i)=>({token:"private-token-xxxxxxxx"+i,role:"REP",repId:"private-rep-"+Math.floor(i/2),wilaya:"04"}));
const ctx=vm.createContext({firebaseMailRecord_:()=>tokens,ScriptApp:{getOAuthToken:()=>"fake"},PROJECT_ID:"test",
  UrlFetchApp:{fetch(){const i=sent++;return {getResponseCode:()=>i===1?404:200,getContentText:()=>""}}},
  repPut_:()=>removed++,jsonOut_:x=>x,withScriptLock_:f=>f(),CacheService:{getScriptCache:()=>({get(){},put(){}})},
  repNoticeGuard_:()=>null,officialSend_:()=>mail++});
vm.runInContext(source.slice(source.indexOf("function sendFcmPush_"),source.indexOf("function pdfEscape_"))+
 source.slice(source.indexOf("function sendNoticeMessage_"),source.indexOf("function fcmRegisterToken_")),ctx);
const r=ctx.sendNoticeMessage_({noticeId:"MAIL-NOTICE-1",subject:"[AssociaTech-DZ] A",body:"x",recipient:{wilaya:"04"}},"a@example.invalid");
assert.equal(mail,1);assert.equal(r.mailSent,true);assert.equal(sent,40);assert.equal(removed,1);
assert.equal(r.push.sent,39);assert.equal(r.push.matched,42);assert.equal(r.push.outcomes.length,40);
assert.equal(r.push.outcomes[1].recipient,r.push.outcomes[0].recipient);
assert.equal(r.push.outcomes[1].status,"failed");assert.doesNotMatch(JSON.stringify(r),/private-/);
assert.equal(ctx.sendFcmPush_({wilaya:"05"}).matched,0);
ctx.firebaseMailRecord_=()=>{throw Error("offline")};
assert.equal(ctx.sendNoticeMessage_({noticeId:"MAIL-NOTICE-2",subject:"[AssociaTech-DZ] A",body:"x",recipient:{wilaya:"04"}},"a@example.invalid").mailSent,true);
console.log("Bridge delivery passed");
