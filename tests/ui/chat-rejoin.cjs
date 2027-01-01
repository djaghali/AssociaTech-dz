const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),{JSDOM}=require("jsdom");
const bridge=fs.readFileSync("apps-script/Code.gs","utf8"),cache=new Map();
const srv={LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},CacheService:{getScriptCache:()=>({remove:k=>cache.delete(k),get:k=>cache.get(k),put:(k,v)=>cache.set(k,v)})},
  PropertiesService:{getScriptProperties:()=>({getProperty:()=>null})}};
vm.runInNewContext(bridge.slice(bridge.indexOf("function officeBox_"),bridge.indexOf("function staticBridgeRequest_")),srv);
const w=new JSDOM('<main></main>',{url:"https://local.invalid",runScripts:"outside-only"}).window;
const office="DJS-BUREAU",inspector="INSPECTION",first="1".repeat(32),second="2".repeat(32);
const sdp="v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";
const call=(role,obj)=>srv.officeSignal_({role,wilaya:"04",signal:JSON.stringify(obj)});
let answers=0,attempts=0,other,bad=false;
class TestPC{
 constructor(){this.iceGatheringState="complete"}
 createDataChannel(){return this.dc={readyState:"connecting"}}
 async setRemoteDescription(){}
 async createAnswer(){answers++;return {sdp}}
 async setLocalDescription(x){this.localDescription=x}
 close(){this.dc.readyState="closed";this.dc.onclose()}
}
const timer=w.setTimeout.bind(w);
w.setTimeout=(fn,n)=>timer(fn,n>=40000?n:Math.min(n,5));
Object.assign(w,{currentUser:{username:"I",role:inspector,wilaya:"04"},AT_UTILS:{esc:s=>s},UI:{head:()=>""},RTCPeerConnection:TestPC,
 AT_MAIL:{officeSignal:async data=>{
   const req=data.signals.find(x=>x.to===office);
   if(!req)return {ok:false};
   attempts++;
   if(attempts===1||attempts===4){
     other=req.nonce;
     const nonce=attempts===1?first:second;
     const attempt=attempts===1?"a".repeat(32):"b".repeat(32);
     const packet={version:2,nonce,to:inspector};
     call(inspector,{version:2,nonce:other,to:office});
     call(office,{...packet,begin:attempt});
     call(office,{...packet,attempt,peer:other,kind:"offer",sdp});
   }
   if(attempts>4&&req.peer===first&&req.sdp)bad=true;
   return call(inspector,data);
 }}});
w.eval(fs.readFileSync("js/office-chat.js","utf8"));w.AT_CHAT.start();
setTimeout(()=>{
 w.dispatchEvent(new w.Event("pagehide"));w.close();
 assert.ok(attempts>=4);
 assert.equal(bad,false,"answer for a previous browser kept blocking the new offer");
 assert.equal(answers,2);
 console.log("PASS: inspector answers renewed bureau offer");
},150);
