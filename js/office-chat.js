// Two independent direct channels per signed-in office. Only offline texts use the box.
window.AT_CHAT=(()=>{
  const roles={"DJS-DIRECTOR":"المدير","DJS-BUREAU":"مكتب الجمعيات",INSPECTION:"المفتشية"};
  const allowed=(u=window.currentUser)=>!!u&&Object.hasOwn(roles,u.role)&&!!u.username&&/^(0[1-9]|[1-6][0-9])$/.test(u.wilaya);
  const el=id=>document.getElementById(id),esc=window.AT_UTILS.esc;
  const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
  const validText=t=>typeof t==="string"&&t.length<=600&&!!t.trim();
  let user,channels=[],selected,timer,running=false,wake=false;
  const valid=()=>allowed()&&user===window.currentUser;
  const live=c=>valid()&&channels.includes(c);
  const active=()=>valid()&&!!el("officeChat");
  const open=c=>c.dc?.readyState==="open";
  const unread=c=>c.rows.filter(r=>r.unread&&!r.mine).length;
  const SCAN_MS=40000;
  let scanTimer,scanned=false;
  const state=c=>open(c)?"🔵 متصل مباشرة":c.failed?"🔴 تعذّر الاتصال المباشر":
    c.connecting?"🟡 جارٍ الاتصال":c.available?"🟢 متاح":c.unknown?"تعذّر التحقق":
    c.checked?"⚪ غير متصل":"جارٍ التحقق";
  function scan(){
    if(!scanned){
      scanned=true;
      const group=channels;
      scanTimer=setTimeout(()=>{
        if(group!==channels||!valid())return;
        for(const c of group)if(!c.checked&&!open(c))c.unknown=true;
        paint();
      },SCAN_MS);
    }
    schedule();
  }
  function request(c){
    if(open(c))return;
    c.requested=true;c.failed=false;c.fastUntil=Date.now()+15000;
    schedule();
  }
  function badge(){
    let b=el("officeUnread");
    if(!b&&valid()){
      const nav=el("sidebar")?.querySelector('button[onclick*="officeChat"]');
      if(!nav)return;
      b=document.createElement("span");b.id="officeUnread";b.className="nav-badge";nav.append(b);
    }
    if(!b)return;
    const n=valid()?channels.reduce((sum,c)=>sum+unread(c),0):0;
    b.textContent=n?String(n):"";b.style.display=n?"":"none";
    b.setAttribute("aria-label",n+" رسالة غير مقروءة");
  }
  function paint(){
    badge();if(!active())return;
    for(const c of channels){
      const b=el("office-"+c.to);
      b.textContent=roles[c.to]+" · "+state(c)+(unread(c)?" ("+unread(c)+")":"");
      b.setAttribute("aria-pressed",String(c===selected));
      b.classList.toggle("btn-primary",c===selected);
    }
    const c=selected,full=!open(c)&&c.count>=3;
    el("officeSend").disabled=c.busy||full;
    el("officeWarning").textContent=c.warning||(full?"قائمة الانتظار ممتلئة (3/3).":c.volatile?"تعذّر الحفظ المحلي. الرسائل في الذاكرة فقط.":"");
  }
  function store(c){
    c.rows=c.rows.slice(-80);
    try{localStorage.setItem(c.key,JSON.stringify(c.rows));c.volatile=false}
    catch{c.volatile=true}
    return !c.volatile;
  }
  function draw(c){
    if(!live(c))return;
    if(!active()||c!==selected){paint();return}
    if(!document.hidden&&unread(c)){
      c.rows.forEach(r=>r.unread=false);store(c);
    }
    const log=el("officeLog");log.replaceChildren();
    for(const r of c.rows){
      const box=document.createElement("div"),label=document.createElement("small"),body=document.createElement("div");
      box.style.cssText="width:fit-content;max-width:82%;border-radius:12px;padding:9px 14px;margin-block:8px;overflow-wrap:anywhere;"+
        (r.mine?"background:#e0f5ec;color:#064d35":"background:#e9eef6;color:#20354b;margin-inline-start:auto");
      const status=r.ack?"استلم المتصفح":!r.until?"لم يتأكد الاستلام":r.until<=Date.now()?"انتهت المهلة دون تأكيد":"في الانتظار";
      label.textContent=(r.mine?"أنت":roles[c.to])+" · "+new Date(r.at).toLocaleTimeString("ar-DZ")+(r.mine?" · "+status:"");
      body.style.whiteSpace="pre-wrap";body.dir="auto";body.textContent=r.text;
      box.append(label,body);log.append(box);
    }
    if(!c.rows.length)log.textContent="لا توجد رسائل محلية مع هذه الجهة.";
    log.scrollTop=log.scrollHeight;paint();
  }
  function receive(c,m){
    if(!live(c)||!validText(m.text)||!/^[a-f0-9]{32}$/.test(m.id))return false;
    if(!c.rows.some(r=>r.id===m.id&&!r.mine))
      c.rows.push({id:m.id,text:m.text,at:m.at||Date.now(),mine:false,unread:true});
    const saved=store(c);draw(c);return saved;
  }
  function reset(c,nonce=random()){
    const old=c.pc;
    Object.assign(c,{pc:null,dc:null,nonce,remote:null,sdp:undefined,answered:false,since:0,connecting:false});
    old?.close();
  }
  function schedule(ms=0){
    if(!valid())return;
    if(running){wake=true;return}
    clearTimeout(timer);timer=setTimeout(poll,ms);
  }
  async function setup(c,remote,offer){
    const pc=c.pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});
    const dc=c.dc=pc.createDataChannel("office",{negotiated:true,id:0,ordered:true});
    const current=()=>live(c)&&c.pc===pc;
    const retry=()=>{if(current()){reset(c);c.failed=true;c.fastUntil=Date.now()+15000;paint();schedule(4000)}};
    dc.onopen=()=>{if(current()){c.failed=false;paint();schedule()}};
    dc.onclose=retry;
    let interrupted;
    pc.onconnectionstatechange=()=>{
      if(!current())return;
      clearTimeout(interrupted);
      if(pc.connectionState==="failed")retry();
      else if(pc.connectionState==="disconnected")
        interrupted=setTimeout(()=>{if(pc.connectionState==="disconnected")retry()},8000);
    };
    dc.onmessage=e=>{
      if(!current()||typeof e.data!=="string"||e.data.length>5000)return;
      try{
        const m=JSON.parse(e.data);
        if(m.kind==="ack"){
          const r=c.rows.find(x=>x.mine&&x.id===m.id);
          if(r){r.ack=true;store(c);draw(c)}
        }else if(m.kind==="text"&&receive(c,{id:m.id,text:m.text}))
          dc.send(JSON.stringify({kind:"ack",id:m.id}));
      }catch{}
    };
    if(offer)await pc.setRemoteDescription({type:"offer",sdp:offer});
    await pc.setLocalDescription(offer?await pc.createAnswer():await pc.createOffer());
    for(let i=0;i<60&&current()&&pc.iceGatheringState!=="complete";i++)await new Promise(r=>setTimeout(r,100));
    if(current()){c.remote=remote;c.sdp=pc.localDescription.sdp;schedule()}
  }
  async function link(c,r){
    if(!live(c)||open(c)||!r)return;
    c.checked=true;c.unknown=false;c.available=!!r.remote;
    // Presence alone must never initiate RTC. A single click in either direction
    // elects the same offerer, including when both parties click together.
    if(r.invited)c.requested=true;
    if(!c.requested){c.connecting=false;c.failed=false;return}
    const caller=user.role<c.to;
    c.failed=false;c.connecting=c.available;
    if(!r.remote){if(c.pc)reset(c);c.since=0;return}
    // A stale SDP makes the bridge return only the new nonce. Advertise presence
    // without the old answer so the next request can fetch the new offer.
    if(c.remote&&c.remote!==r.remote){
      reset(c,c.nonce);
      c.connecting=true;
      if(!caller&&!r.sdp){schedule();return}
    }
    if(!window.RTCPeerConnection){c.failed=true;return}
    if(!c.since)c.since=Date.now();
    if(Date.now()-c.since>90000){reset(c);c.failed=true;c.fastUntil=Date.now()+15000;return}
    if(c.remote!==r.remote&&(caller||r.sdp)){
      const old=c.pc;c.pc=null;old?.close();c.answered=false;
      await setup(c,r.remote,caller?null:r.sdp);
    }else if(caller&&c.remote===r.remote&&r.sdp&&!c.answered){
      c.answered=true;await c.pc.setRemoteDescription({type:"answer",sdp:r.sdp});
    }
  }
  async function poll(){
    if(!valid()||running)return;
    const group=channels;
    running=true;wake=false;
    const ack=group.flatMap(c=>[...c.acks].map(id=>({from:c.to,id})));
    const signals=group.filter(c=>!open(c)).map(c=>({to:c.to,nonce:c.nonce,request:!!c.requested,peer:c.remote,sdp:c.sdp}));
    let watchdog;
    try{
      const res=await Promise.race([window.AT_MAIL.officeSignal({op:"box",signals,ack}),
        new Promise((_,reject)=>{watchdog=setTimeout(()=>reject(Error("timeout")),SCAN_MS)})]);
      clearTimeout(watchdog);
      if(group!==channels||!valid())return;
      if(!res?.ok||!res.links)throw Error("bridge");
      for(const a of ack)group.find(c=>c.to===a.from).acks.delete(a.id);
      for(const m of res.inbox){
        const c=group.find(x=>x.to===m.from);
        if(c&&receive(c,m)){c.acks.add(m.id);wake=true}
      }
      await Promise.all(group.map(async c=>{
        if(!c.busy){
          const pending=res.pending[c.to];
          c.count=pending.length;
          let changed=false;
          for(const r of c.rows)if(r.mine&&r.until&&!r.ack){
            if(res.receipts.includes(r.id)){r.ack=true;changed=true}
            else if(r.until<=Date.now()&&!r.expired){r.expired=true;changed=true}
          }
          if(changed){store(c);draw(c)}
        }
        if(!open(c)&&!res.links[c.to]){c.unknown=true;c.available=false;return}
        if(c.negotiating)return;
        c.negotiating=true;
        // Never make delivery of a queued text or a second invitation wait for ICE.
        link(c,res.links[c.to]).catch(()=>{if(live(c)){reset(c);c.failed=true}})
          .finally(()=>{c.negotiating=false;if(live(c))paint()});
      }));
    }catch{
      if(group===channels)for(const c of group)if(!open(c)){
        c.available=false;c.unknown=true;c.connecting=false;c.failed=!!c.requested;
      }
    }finally{
      clearTimeout(watchdog);
      if(group===channels&&valid()){
        running=false;paint();
        if(wake)schedule();
        else if(group.some(c=>!open(c)||c.count||c.acks.size)){
          const fast=group.some(c=>!open(c)&&((c.connecting&&!c.failed)||c.fastUntil>Date.now()));
          schedule(fast?4000:20000);
        }
      }
    }
  }
  function leave(){
    clearTimeout(timer);clearTimeout(scanTimer);scanned=false;
    const old=channels;
    channels=[];user=null;selected=null;running=false;wake=false;
    old.forEach(reset);badge();
    el("officeLog")?.replaceChildren();
    if(el("officeText"))el("officeText").value="";
  }
  function start(){
    if(valid())return;
    if(user)leave();
    if(!allowed())return;
    user=window.currentUser;
    channels=Object.keys(roles).filter(to=>to!==user.role).map(to=>{
      const key="ATDZ_local_chat:"+JSON.stringify([user.wilaya,user.username,user.entityId,user.role,to]);
      const c={key,to,rows:[],count:0,acks:new Set(),connecting:false};
      try{c.rows=JSON.parse(localStorage.getItem(key)||"[]").filter(r=>r&&validText(r.text)).slice(-80)}
      catch{c.volatile=true}
      c.nonce=random();return c;
    });
    selected=channels.find(c=>unread(c))||channels[0];badge();schedule();
  }
  function render(){
    start();if(!valid())return "";
    if(!scanned)selected=channels.find(c=>unread(c))||selected;
    scan();
    setTimeout(()=>{if(active()){el("officeText").value=selected.draft||"";draw(selected)}},0);
    return window.UI.head("المحادثات الإدارية","ولاية "+esc(user.wilaya))+
      `<div class="panel" id="officeChat"><div class="toolbar" aria-live="polite">
        ${channels.map(c=>'<button type="button" class="btn" data-office="'+c.to+'" id="office-'+c.to+'">'+roles[c.to]+'</button>').join("")}</div>
        <div role="log" aria-label="رسائل المحادثة" id="officeLog" style="height:36vh;overflow:auto;padding:12px"></div>
        <form id="officeForm" class="toolbar">
        <input class="form-input" style="flex:1;min-width:150px" aria-label="رسالة نصية" id="officeText" autocomplete="off" maxlength="600" placeholder="اكتب رسالة…">
        <button class="btn btn-primary" id="officeSend">إرسال</button></form>
        <small>آخر 80 رسالة محفوظة على هذا المتصفح. عند غياب الاتصال المباشر يحتفظ الجسر بثلاث رسائل لكل جهة حتى الاستلام أو مرور 48 ساعة.</small>
        <div role="alert" id="officeWarning"></div></div>`;
  }
  document.addEventListener("click",e=>{
    if(!active())return;
    const c=channels.find(x=>x.to===e.target.dataset?.office);
    if(c)request(c);
    if(c){selected=c;el("officeText").value=c.draft||"";draw(c)}
  });
  document.addEventListener("input",e=>{
    if(active()&&e.target.id==="officeText")selected.draft=e.target.value;
  });
  document.addEventListener("submit",async e=>{
    if(e.target.id!=="officeForm")return;
    e.preventDefault();if(!active())return;
    const c=selected,field=el("officeText"),text=field.value.trim();
    if(c.busy||!validText(text)||(!open(c)&&c.count>=3))return;
    request(c);
    const id=c.retry?.text===text?c.retry.id:random();
    const row={mine:true,id,text,at:Date.now()};
    c.busy=true;c.warning="";paint();
    try{
      if(open(c)&&!c.retry)c.dc.send(JSON.stringify({kind:"text",id,text}));
      else{
        c.retry={id,text};
        const r=await window.AT_MAIL.officeSignal({op:"box",send:{to:c.to,id,text}});
        if(!live(c))return;
        if(r?.error==="CHAT_FULL"){c.count=3;c.retry=null;return}
        if(!r?.ok||r.sent?.id!==id)throw Error("queue");
        row.at=r.sent.at||row.at;row.until=r.sent.until;row.ack=!!r.sent.received;
        c.count=r.pending[c.to].length;c.retry=null;schedule();
      }
      c.rows.push(row);store(c);
      if(c.draft?.trim()===text)c.draft="";
      if(active()&&selected===c&&el("officeText").value.trim()===text)el("officeText").value="";
    }catch{if(live(c))c.warning="لم يتأكد الإرسال. أعد المحاولة."}
    finally{if(live(c)){c.busy=false;draw(c)}}
  });
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&valid()){draw(selected);schedule()}});
  window.addEventListener("online",()=>schedule());
  window.addEventListener("pagehide",leave);
  window.addEventListener("pageshow",e=>{if(e.persisted){start();if(active())window.App.render()}});
  // The host calls leave on every non-chat render. Keep live channels until logout.
  function reconcile(){
    if(!window.document)return;
    if(user&&!valid())leave();
    start();badge();
  }
  const sidebar=el("sidebar"),dashboard=el("dashboard");
  const observer=new MutationObserver(reconcile);
  if(sidebar)observer.observe(sidebar,{childList:true});
  if(dashboard)observer.observe(dashboard,{attributes:true,attributeFilter:["class"]});
  return {render,allowed,active,leave:reconcile,start,badge};
})();
