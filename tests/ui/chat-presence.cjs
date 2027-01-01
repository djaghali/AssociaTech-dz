const {JSDOM}=require("jsdom"),fs=require("node:fs"),assert=require("node:assert/strict");
const w=new JSDOM("<main></main>",{url:"https://local.invalid",runScripts:"outside-only"}).window;
const d=w.document,clock=new Map(),pending=[];
let seq=0,now=0;
w.setTimeout=(fn,n=0)=>{clock.set(++seq,{fn,at:now+n});return seq};
w.clearTimeout=id=>clock.delete(id);
async function advance(end){
  for(;;){
    await new Promise(r=>setImmediate(r));
    const task=[...clock].sort((a,b)=>a[1].at-b[1].at)[0];
    if(!task||task[1].at>end)break;
    clock.delete(task[0]);now=task[1].at;task[1].fn();
  }
  now=end;
}
Object.assign(w,{currentUser:{role:"DJS-BUREAU",username:"office",wilaya:"04"},AT_UTILS:{esc:s=>s},UI:{head:()=>""},
  AT_MAIL:{officeSignal:data=>new Promise(resolve=>pending.push({data,resolve}))}});
w.eval(fs.readFileSync("js/office-chat.js","utf8"));
(async()=>{
 d.querySelector("main").innerHTML=w.AT_CHAT.render();
 const status=()=>d.getElementById("office-INSPECTION").textContent;
 await advance(39999);
 assert.match(status(),/جارٍ التحقق/);
 assert.equal(pending.length,1);
 assert.ok(pending[0].data.signals.every(s=>!s.request&&!s.sdp));
 await advance(40000);
 assert.match(status(),/تعذّر التحقق/);
 await advance(61000);
 assert.ok(pending.length>=2);
 const response={ok:true,inbox:[],pending:{INSPECTION:[],"DJS-DIRECTOR":[]},receipts:[],
    links:{INSPECTION:{version:2,remote:"1".repeat(32)},"DJS-DIRECTOR":{version:2,remote:null}}};
 pending.at(-1).resolve(response);
 await advance(61001);
 assert.match(status(),/🟢 متاح/);
 pending[0].resolve({...response,links:{INSPECTION:{version:2,remote:null}}});
 await advance(61002);
 assert.match(status(),/🟢 متاح/);
 console.log("PASS: scan deadline 40000 ms, late reply ignored, automatic recovery");
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>w.close());
