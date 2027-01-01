const {JSDOM}=require("jsdom"),fs=require("node:fs"),assert=require("node:assert/strict");
const signals=new Map(),connections=new Map(),actors=[];
let polls=0;
const vm=require("node:vm");
const srv={CacheService:{getScriptCache:()=>({remove:k=>signals.delete(k),get:k=>signals.get(k)||null,put:(k,v)=>signals.set(k,v)})}};
const gs=fs.readFileSync("apps-script/Code.gs","utf8");
vm.runInNewContext(gs.slice(gs.indexOf("function officeBox_"),gs.indexOf("function staticBridgeRequest_")),srv);
const props=new Map();
srv.PropertiesService={getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)})};
srv.LockService={getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})};
class Peer {
  constructor(){this.iceGatheringState="complete";this.id="v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=test:"+connections.size;connections.set(this.id,this)}
  createDataChannel(name,opts){
    assert.equal(name,"office");assert.equal(opts.id,0);
    return this.dc={readyState:"connecting",send:data=>queueMicrotask(()=>this.other.dc.onmessage({data}))};
  }
  async setRemoteDescription(d){
    this.other=connections.get(d.sdp);
    if(d.type==="answer")for(const p of [this,this.other]){p.dc.readyState="open";p.dc.onopen()}
  }
  async createAnswer(){return {type:"answer",sdp:this.id}}
  async createOffer(){return {type:"offer",sdp:this.id}}
  async setLocalDescription(d){this.localDescription=d}
  close(){for(const p of [this,this.other].filter(Boolean))if(p.dc.readyState!=="closed"){p.dc.readyState="closed";p.dc.onclose()}}
}
function client(role){
  const w=new JSDOM(fs.readFileSync("index.html","utf8"),{url:"https://local.invalid/",runScripts:"outside-only"}).window;
  const sounds=[];
  w.AudioContext=class {
    state="running";currentTime=0;
    createOscillator(){return {frequency:{},connect(){},start(){sounds.push(this.frequency.value)},stop(){}}}
    createGain(){return {connect(){},gain:{setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}}}}
    async close(){this.state="closed"}
  };
  actors.push(w);Object.defineProperty(w.document,"hidden",{value:false});
  const d=w.document,q=id=>d.getElementById("office"+id);
  Object.assign(w,{requestAnimationFrame(){},scrollTo(){},fetch:()=>{throw Error("unexpected request")},TextEncoder,TextDecoder,structuredClone,RTCPeerConnection:Peer});
  for(const tag of d.scripts)if(tag.src.includes("/js/")&&!tag.src.includes("qrcode"))w.eval(fs.readFileSync("js/"+tag.src.split("/js/")[1].split("?")[0],"utf8"));
  d.dispatchEvent(new w.Event("DOMContentLoaded"));
  w.state=w.AT_STATE.normalize(w.AT_SEED.build("MODEL_16"));
  w.currentUser=w.state.accounts.find(x=>x.role===role&&x.wilaya==="04");
  const before=JSON.stringify(w.state);
  const timer=w.setTimeout.bind(w);
  w.setTimeout=(f,t)=>timer(f,f.name==="poll"&&t>=250&&t<=5000?15:t);
  w.AT_MAIL.officeSignal=async data=>{
    polls++;
    return srv.officeSignal_({role,wilaya:"04",signal:JSON.stringify(data)});
  };
  w.App.go("overview");
  return {w,q,before,sounds,send(text){q("Text").value=text;q("Send").click()}};
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const a=client("DJS-DIRECTOR"),b=client("DJS-BUREAU"),i=client("INSPECTION");

  await delay(180);
  for(const x of [a,b])x.w.App.go("officeChat");
  await delay(20);
  assert.equal(connections.size,0);
  assert.match(a.q("-DJS-BUREAU").textContent,/🟢/);
  a.w.document.body.click();
  b.q("-DJS-DIRECTOR").click();
  await delay(160);
  assert.equal(connections.size,2);
  assert.deepEqual(a.sounds,[660,880]);
  assert.deepEqual(b.sounds,[880]);
  assert.equal(b.q("Debug"),null);
  assert.equal(b.q("Steps"),null);
  b.q("Text").value="keep";
  b.w.state.settings.officeChatDiagnostics=true;
  b.w.AT_STATE.emit("state:changed",{source:"remote"});
  assert.ok(b.q("Steps").hidden);
  b.q("Debug").click();
  assert.equal(b.q("Steps").hidden,false);
  assert.match(b.q("Steps").textContent,/من اختيار الجهة حتى الاتصال/);
  delete b.w.state.settings.officeChatDiagnostics;
  b.w.AT_STATE.emit("state:changed",{source:"remote"});
  assert.equal(b.q("Debug"),null);
  assert.equal(b.q("Steps"),null);
  assert.equal(b.q("Text").value,"keep");
  assert.equal(connections.size,2);
  assert.doesNotMatch(a.w.document.body.textContent,/طلب اتصال من/);
  assert.match(a.q("-DJS-BUREAU").textContent,/🔵/);
  assert.equal(a.q("Chat").querySelector("input[type=file]"),null);
  assert.equal(i.q("Chat"),null);
  a.send("private text <img src=x>");b.send("رسالة من المكتب");
  await delay(40);
  for(const x of [a,b]){
    assert.match(x.q("Log").textContent,/private text/);
    assert.match(x.q("Log").textContent,/رسالة من المكتب/);
    assert.match(x.q("Log").textContent,/استلم المتصفح/);
    assert.equal(x.q("Log").querySelector("img"),null);
    assert.equal(JSON.stringify(x.w.state),x.before);
    assert.equal(x.w.state.associations.length,17);
  }

  a.q("Text").value="draft";a.w.App.render(true);
  assert.equal(a.q("Text").value,"draft");
  assert.match(a.q("-INSPECTION").textContent,/🟢/);
  a.q("-INSPECTION").click();
  await delay(200);
  assert.equal(connections.size,4);
  assert.match(a.q("-INSPECTION").textContent,/🔵/);
  assert.match(b.q("-INSPECTION").textContent,/🟢/);
  assert.equal(i.q("Chat"),null);
  assert.doesNotMatch(a.q("Log").textContent,/private text/);
  assert.match(b.q("-DJS-DIRECTOR").textContent,/🔵/);
  a.w.App.go("notifications");
  b.send("unread");await delay(25);
  assert.equal(a.q("Unread").textContent,"1");
  assert.equal(a.sounds.filter(n=>n===990).length,1);
  a.w.App.go("officeChat");await delay(25);
  a.q("-DJS-BUREAU").click();
  assert.match(a.q("Log").textContent,/unread/);
  assert.equal(a.q("Unread").textContent,"");
  assert.match(a.q("Log").textContent,/private text/);
  assert.doesNotMatch(JSON.stringify([...signals]),/private text/);
  a.q("Sound").click();
  assert.equal(a.q("Volume").value,"70");
  a.q("Volume").value=95;
  a.q("Volume").dispatchEvent(new a.w.Event("input",{bubbles:true}));
  assert.equal(a.q("Percent").textContent,"95%");
  a.q("Preview").click();
  assert.equal(a.sounds.at(-1),660);
  a.q("Mute").click();
  assert.ok(a.q("Preview").disabled);
  a.w.App.go("notifications");
  b.send("muted");await delay(25);
  assert.equal(a.q("Unread").textContent,"1");
  assert.equal(a.sounds.filter(n=>n===990).length,1);
  a.w.App.go("officeChat");await delay(25);
  assert.ok(a.q("Preview").disabled);
  assert.equal(a.q("Volume").value,"95");
  i.w.App.go("officeChat");await delay(20);
  i.q("-DJS-BUREAU").click();b.q("-INSPECTION").click();
  await delay(220);
  assert.equal(connections.size,6);
  assert.match(i.q("-DJS-BUREAU").textContent,/🔵/);
  assert.match(b.q("-INSPECTION").textContent,/🔵/);
  assert.equal(JSON.stringify(i.w.state),i.before);
  a.w.currentUser=a.w.state.accounts.find(x=>x.role==="ADMIN-ALL");a.w.App.go("officeChat");
  assert.equal(a.q("Chat"),null);
  const w=a.w,admin=w.AT_ADMIN_PAGES;
  const settings=JSON.stringify(w.state.settings);
  const saves=[];
  w.AT_STATE.saveState=async opts=>saves.push(opts);
  assert.match(admin.PAGES.settings(),/id="set_officeDiagnostics"/);
  await admin.setOfficeDiagnostics({checked:true});
  assert.equal(saves.length,1);
  assert.equal(w.state.settings.officeChatDiagnostics,true);
  const clean={...w.state.settings};delete clean.officeChatDiagnostics;
  assert.equal(JSON.stringify(clean),settings);
  w.currentUser=w.state.accounts.find(x=>x.role==="MJS-ADMIN");
  assert.doesNotMatch(admin.PAGES.settings(),/id="set_officeDiagnostics"/);
  await admin.setOfficeDiagnostics({checked:false});
  assert.equal(saves.length,1);
  assert.equal(w.state.settings.officeChatDiagnostics,true);
  console.log("PASS admin-only toggle, live visibility, draft, volume, preview and mute");
  console.log("Three clients: selective, retained and simultaneous calls passed");
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>actors.forEach(w=>w.close()));
