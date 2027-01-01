const {JSDOM}=require("jsdom"),fs=require("node:fs"),assert=require("node:assert/strict");
const signals=new Map(),connections=new Map(),actors=[];
let polls=0,trickled=0,acknowledged=false;
const rtc=require("werift"),vm=require("node:vm");
const srv={CacheService:{getScriptCache:()=>({remove:k=>signals.delete(k),get:k=>signals.get(k)||null,put:(k,v)=>signals.set(k,v)})}};
const gs=fs.readFileSync("apps-script/Code.gs","utf8");
vm.runInNewContext(gs.slice(gs.indexOf("function officeBox_"),gs.indexOf("function staticBridgeRequest_")),srv);
const props=new Map();
srv.PropertiesService={getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)})};
srv.LockService={getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})};
class Peer extends rtc.RTCPeerConnection{
 constructor(){super({iceServers:[],iceAdditionalHostAddresses:["127.0.0.1"],iceUseIpv6:false});}
}
function client(role){
  const w=new JSDOM(fs.readFileSync("index.html","utf8"),{url:"https://local.invalid/",runScripts:"outside-only"}).window;
  actors.push(w);Object.defineProperty(w.document,"hidden",{value:false});
  const d=w.document,q=id=>d.getElementById("office"+id);
  Object.assign(w,{requestAnimationFrame(){},scrollTo(){},fetch:()=>{throw Error("unexpected request")},TextEncoder,TextDecoder,structuredClone,RTCPeerConnection:Peer});
  for(const tag of d.scripts)if(tag.src.includes("/js/")&&!tag.src.includes("qrcode"))w.eval(fs.readFileSync("js/"+tag.src.split("/js/")[1].split("?")[0],"utf8"));
  d.dispatchEvent(new w.Event("DOMContentLoaded"));
  w.state=w.AT_STATE.normalize(w.AT_SEED.build("MODEL_16"));
  w.currentUser=w.state.accounts.find(x=>x.role===role&&x.wilaya==="04");
  const before=JSON.stringify(w.state);
  const timer=w.setTimeout.bind(w);
  w.setTimeout=(f,t)=>timer(f,t===4000||t===20000?200:t);
  w.AT_MAIL.officeSignal=async data=>{
    polls++;
    // Force all routes through Trickle ICE even when the local RTC stack
    // completes gathering synchronously before returning its description.
    for(const packet of data.signals||[]){
      if(packet.sdp)packet.sdp=packet.sdp.replace(/^a=(?:candidate:.*|end-of-candidates)\r?\n/gm,"");
      if(packet.applied)acknowledged=true;
      if(packet.ice?.length)trickled++;
    }
    const result=srv.officeSignal_({role,wilaya:"04",signal:JSON.stringify(data)});
    if(!result.ok) console.log("bridge error",result.error);
    return result;
  };
  w.App.go("overview");
  return {w,q,before,send(text){q("Text").value=text;q("Send").click()}};
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const a=client("DJS-DIRECTOR"),b=client("DJS-BUREAU");
  a.w.App.go("officeChat");
  await delay(550);
  assert.match(a.q("-DJS-BUREAU").textContent,/🟢/);
  assert.equal(b.q("Chat"),null);
  assert.ok(![...signals.values()].some(v=>String(v).startsWith("v=0")));
  a.q("-DJS-BUREAU").click();
  for(let j=0;j<180&&!a.q("-DJS-BUREAU").textContent.includes("🔵");j++)await delay(200);
  assert.match(a.q("-DJS-BUREAU").textContent,/🔵/);
  assert.equal(b.q("Chat"),null);
  a.send("background");
  await delay(400);
  assert.equal(b.q("Unread").textContent,"1");
  assert.equal(props.size,0);
  b.w.App.go("officeChat");await delay(50);
  assert.match(b.q("-DJS-DIRECTOR").textContent,/🔵/);
  assert.match(b.q("Log").textContent,/background/);
  const steps=a.q("Steps").textContent;
  assert.match(steps,/أُنشئ العرض/);
  assert.match(steps,/طُبّق الرد/);
  assert.match(b.q("Steps").textContent,/أُنشئ الرد/);
  assert.equal(steps.split("\n")[0],"القناة 04-DIR-BUR");
  assert.equal(steps.split("\n")[1],b.q("Steps").textContent.split("\n")[1]);
  assert.equal(steps.split("\n")[0],b.q("Steps").textContent.split("\n")[0]);
  assert.doesNotMatch(steps,/ice-pwd|candidate:|v=0|background|127\.0/);
  assert.ok(![...signals.values()].some(v=>String(v).startsWith("v=0")));
  assert.ok(trickled>=2&&acknowledged,"Trickle and answer ACK required");
  console.log("PASS one-sided DJS-DIRECTOR -> bureau in background");
  a.send("private text <img src=x>");b.send("رسالة من المكتب");
  await delay(650);
  for(const x of [a,b]){
    assert.match(x.q("Log").textContent,/private text/);
    assert.match(x.q("Log").textContent,/رسالة من المكتب/);
    assert.match(x.q("Log").textContent,/استلم المتصفح/);
    assert.equal(x.q("Log").querySelector("img"),null);
    assert.equal(JSON.stringify(x.w.state),x.before);
    assert.equal(x.w.state.associations.length,17);
  }
  a.w.App.go("notifications");
  b.send("unread");await delay(350);
  assert.equal(a.q("Unread").textContent,"1");
  a.w.App.go("officeChat");await delay(25);
  assert.equal(a.q("Unread").textContent,"");
  assert.equal(props.size,0);
  a.q("-INSPECTION").click();
  for(let i=1;i<=3;i++){a.send("offline"+i);await delay(25)}
  assert.equal(props.size,3);assert.ok(a.q("Send").disabled);
  a.w.dispatchEvent(new a.w.Event("pagehide"));
  const inspector=client("INSPECTION");inspector.w.App.go("officeChat");await delay(600);
  assert.match(inspector.q("Log").textContent,/offline3/);
  assert.doesNotMatch(JSON.stringify([...props]),/offline/);
  assert.equal(JSON.stringify(inspector.w.state),inspector.before);
  console.log("queue + ACK after sender exits passed");
  console.log("Two loopback RTC clients passed");
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{actors.forEach(w=>w.close());process.exit(process.exitCode||0)});
