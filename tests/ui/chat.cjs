const {JSDOM}=require("jsdom"),fs=require("node:fs"),assert=require("node:assert/strict");
const signals=new Map(),connections=new Map(),actors=[];
let polls=0;
class Peer {
  constructor(){this.iceGatheringState="complete";this.id="pc"+connections.size;connections.set(this.id,this)}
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
  actors.push(w);
  const d=w.document,q=id=>d.getElementById("office"+id);
  Object.assign(w,{requestAnimationFrame(){},scrollTo(){},fetch:()=>{throw Error("unexpected request")},TextEncoder,TextDecoder,structuredClone,RTCPeerConnection:Peer});
  for(const tag of d.scripts)if(tag.src.includes("/js/")&&!tag.src.includes("qrcode"))w.eval(fs.readFileSync("js/"+tag.src.split("/js/")[1].split("?")[0],"utf8"));
  d.dispatchEvent(new w.Event("DOMContentLoaded"));
  w.state=w.AT_STATE.normalize(w.AT_SEED.build("MODEL_16"));
  w.currentUser=w.state.accounts.find(x=>x.role===role&&x.wilaya==="04");
  const before=JSON.stringify(w.state);
  const timer=w.setTimeout.bind(w);
  w.setTimeout=(f,t)=>timer(f,t===4000?10:t);
  w.AT_MAIL.officeSignal=async data=>{
    polls++;
    assert.ok(Object.keys(data).every(k=>["to","nonce","peer","sdp"].includes(k)));
    const remote=signals.get(data.to);
    signals.set(role,data.nonce);
    if(data.sdp&&remote===data.peer)signals.set(data.nonce+remote,data.sdp);
    return {ok:true,remote,sdp:signals.get(remote+data.nonce)};
  };
  w.App.go("officeChat");
  assert.ok(q("Send").disabled);
  assert.equal(d.querySelector("#officeChat input[type=file]"),null);
  return {w,q,before,send(text){q("Text").value=text;q("Send").click()}};
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const a=client("DJS-DIRECTOR"),b=client("DJS-BUREAU");
  a.q("Connect").click();b.q("Connect").click();
  await delay(180);
  assert.ok(!b.q("Send").disabled&&!a.q("Send").disabled);
  const old=polls;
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
  assert.equal(polls,old);
  a.q("Text").value="draft";a.w.App.render(true);
  assert.equal(a.q("Text").value,"draft");
  a.q("Peer").value="INSPECTION";a.q("Peer").dispatchEvent(new a.w.Event("change",{bubbles:true}));
  assert.doesNotMatch(a.q("Log").textContent,/private text/);
  assert.ok(b.q("Send").disabled);
  a.w.App.go("notifications");a.w.App.go("officeChat");await delay(25);
  assert.match(a.q("Log").textContent,/private text/);
  assert.doesNotMatch(JSON.stringify([...signals]),/private text/);
  a.w.currentUser=a.w.state.accounts.find(x=>x.role==="ADMIN-ALL");a.w.App.go("officeChat");
  assert.equal(a.q("Chat"),null);
  console.log("Two simulated clients passed");
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>actors.forEach(w=>w.close()));
