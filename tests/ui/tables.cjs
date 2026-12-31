const {JSDOM}=require("jsdom"),fs=require("node:fs"),assert=require("node:assert/strict");
const dom=new JSDOM(fs.readFileSync("index.html","utf8"),{url:"https://test.invalid/",runScripts:"outside-only"});
const w=dom.window,d=w.document;
Object.assign(w,{requestAnimationFrame(){},scrollTo(){},fetch:()=>{throw Error("NETWORK")},TextEncoder,TextDecoder,structuredClone});
for(const tag of d.scripts)if(tag.src.includes("/js/")&&!tag.src.includes("qrcode"))w.eval(fs.readFileSync("js/"+tag.src.split("/js/")[1].split("?")[0],"utf8"));
d.dispatchEvent(new w.Event("DOMContentLoaded"));
w.state=w.AT_STATE.normalize(w.AT_SEED.build("MODEL_18"));
const user=role=>w.state.accounts.find(x=>x.role===role&&["00","04"].includes(x.wilaya));
w.currentUser=user("ADMIN-ALL");
const q=x=>d.querySelector(x),all=x=>[...d.querySelectorAll(x)];
const go=page=>w.App.go(page),count=()=>all('#mainContent tbody tr').length;
const next=()=>q('[data-grid-step="1"]').click();
const input=(s,v)=>{const el=q(s);el.value=v;el.dispatchEvent(new w.Event("input",{bubbles:true}))};
go("settings");w.AT_ADMIN_PAGES.setSettingsTab("health");assert.ok(q("#healthBox"));
w.currentUser=user("MJS-ADMIN");go("settings");assert.ok(!q("#healthBox"));
w.currentUser=user("ADMIN-ALL");
go("associations");assert.equal(count(),25);
next();const r=q('tbody tr');assert.equal(count(),25);
w.AT_STATE.emit('state:changed',{source:'remote'});assert.equal(q('tbody tr'),r);
const item=w.App.vis(w.state.associations)[25];item.status="متوقفة";
w.AT_STATE.emit('state:changed',{source:'remote'});assert.match(q('tbody tr').textContent,/متوقفة/);
w.dispatchEvent(new w.Event("beforeprint"));assert.equal(count(),350);
w.dispatchEvent(new w.Event("afterprint"));assert.equal(count(),25);
w.AT_PAGES.filterAssocs("ASS/04/٠١");assert.equal(count(),1);
w.dispatchEvent(new w.Event("beforeprint"));assert.equal(count(),1);w.dispatchEvent(new w.Event("afterprint"));assert.equal(count(),1);
w.AT_PAGES.filterAssocs("no-such-record");assert.equal(count(),0);
w.AT_PAGES.filterAssocs("");assert.equal(count(),25);
for(const n of [10,50,100,25]){const select=q("[data-grid-size]");select.value=String(n);select.dispatchEvent(new w.Event("change",{bubbles:true}));assert.equal(count(),n)}
for(const page of ["assemblies","candidacies","audit","archive","rep-requests","notifications","logs","files"]){
 go(page);console.log(page,count());
 if(page==="archive"){assert.equal(count(),25);next();next();assert.equal(count(),19)}
}
w.state.auditLogs=Array.from({length:500},(_,i)=>({action:"test"+i,timestamp:"date",details:"audit",wilaya:"04"}));
go("logs");assert.equal(count(),50);input("[data-grid-query]","test499");assert.equal(count(),1);
assert.equal(w.AT_GRID.filtered("logs",w.state.auditLogs)[0].action,"test499");
w.state.notifications=w.state.auditLogs.map(x=>({title:x.action,body:x.details}));go("notifications");
assert.equal(all("#mainContent .alert").length,50);
go("associations"); w.AT_FLOWS.viewAssoc(w.state.associations.find(a=>a.members.length===200).id);assert.equal(all("#modalBody [data-grid] tbody tr").length,25);q("#modalBody [data-grid-step='1']").click();assert.equal(all("#modalBody [data-grid] tbody tr").length,25);w.UI.closeModal();
w.currentUser=user("DJS-BUREAU");go("associations");w.AT_PAGES.filterAssocs("ASS/05/");assert.equal(count(),0);
const query=term=>{q("#globalSearch").value=term;q("#globalSearch").dispatchEvent(new w.KeyboardEvent("keydown",{key:"Enter"}))};
query("ASS/05/");assert.equal(all("#modalBody tbody tr").length,0);w.UI.closeModal();
query("ASS/04/01");assert.ok(all("#modalBody tbody tr").length);w.UI.closeModal();
w.state=w.AT_STATE.normalize(w.AT_SEED.build("MODEL_16"));w.currentUser=user("ADMIN-ALL");go("associations");w.AT_PAGES.filterAssocs("");assert.equal(count(),17);
console.log("DOM passed");dom.window.close();
