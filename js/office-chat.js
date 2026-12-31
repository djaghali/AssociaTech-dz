// Live, pairwise office chat. The bridge exchanges only SDP and random rendezvous IDs.
window.AT_CHAT=(()=>{
  const roles={"DJS-DIRECTOR":"المدير","DJS-BUREAU":"مكتب الجمعيات",INSPECTION:"المفتشية"};
  const allowed=(u=window.currentUser)=>!!u&&Object.hasOwn(roles,u.role)&&!!u.username&&/^(0[1-9]|[1-6][0-9])$/.test(u.wilaya);
  const el=id=>document.getElementById(id),esc=window.AT_UTILS.esc;
  const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
  let owner,peer,session,rows=[],key,volatile=false;
  const active=()=>allowed()&&owner===window.currentUser&&!!el("officeChat");
  const live=s=>s===session&&active();
  const validText=t=>typeof t==="string"&&t.length<=600&&!!t.trim();
  function draw(){
    const log=el("officeLog");if(!log||!active())return;
    log.replaceChildren();
    for(const r of rows){
      const box=document.createElement("div"),label=document.createElement("small"),body=document.createElement("div");
      box.style.cssText="width:fit-content;max-width:82%;border-radius:12px;padding:9px 14px;margin-block:8px;overflow-wrap:anywhere;"+
        (r.mine?"background:#e0f5ec;color:#064d35":"background:#e9eef6;color:#20354b;margin-inline-start:auto");
      label.textContent=(r.mine?"أنت":roles[peer])+" · "+new Date(r.at).toLocaleTimeString("ar-DZ")+
        (r.mine?r.ack?" · استلم المتصفح":" · لم يتأكد الاستلام":"");
      body.style.whiteSpace="pre-wrap";body.dir="auto";body.textContent=r.text;
      box.append(label,body);log.append(box);
    }
    if(!rows.length)log.textContent="لا توجد رسائل محلية مع هذه الجهة.";
    log.scrollTop=log.scrollHeight;
    el("officeWarning").textContent=volatile?"تعذّر الحفظ على المتصفح. الرسائل الحالية في الذاكرة فقط.":"";
  }
  function save(){
    rows=rows.slice(-80);
    try{localStorage.setItem(key,JSON.stringify(rows))}catch{volatile=true}
    draw();
  }
  function status(msg){
    if(!active())return;
    el("officeStatus").textContent=msg;
    el("officeConnect").textContent=session?"قطع الاتصال":"اتصال";
    el("officeSend").disabled=el("officeText").disabled=session?.dc?.readyState!=="open";
  }
  function stop(msg="غير متصل"){
    const s=session;session=null;
    if(s){clearTimeout(s.deadline);s.pc?.close()}
    status(msg);
  }
  function leave(){
    stop();owner=null;rows=[];peer=null;key=null;
    el("officeLog")?.replaceChildren();
    if(el("officeText"))el("officeText").value="";
  }
  function choose(to){
    if(!allowed()||!Object.hasOwn(roles,to)||to===owner.role)return;
    stop();peer=to;volatile=false;
    key="ATDZ_local_chat:"+JSON.stringify([owner.wilaya,owner.username,owner.entityId,owner.role,peer]);
    rows=[];
    try{rows=JSON.parse(localStorage.getItem(key)||"[]").filter(r=>r&&validText(r.text)).slice(-80)}
    catch{volatile=true}
    if(active()){el("officeText").value="";draw()}
  }
  function render(){
    leave();if(!allowed())return "";
    owner=window.currentUser;
    const others=Object.keys(roles).filter(x=>x!==owner.role);
    choose(others[0]);
    setTimeout(draw,0);
    return window.UI.head("المحادثات الإدارية","ولاية "+esc(owner.wilaya))+
      `<div class="panel" id="officeChat">
        <p>يختار كل طرف الجهة الأخرى ويضغط «اتصال». ابقيا في هذه الصفحة حتى انتهاء المحادثة.</p>
        <div class="toolbar"><label>الجهة <select id="officePeer">${others.map(x=>'<option value="'+x+'">'+roles[x]+'</option>').join("")}</select></label>
        <button type="button" class="btn btn-primary" id="officeConnect">اتصال</button>
        <span role="status" id="officeStatus">غير متصل</span></div>
        <div role="log" aria-label="رسائل المحادثة" id="officeLog" style="height:36vh;overflow:auto;padding:12px"></div>
        <form id="officeForm" class="toolbar">
        <input class="form-input" style="flex:1;min-width:150px" aria-label="رسالة نصية" id="officeText" autocomplete="off" maxlength="600" placeholder="اكتب رسالة…" disabled>
        <button class="btn btn-primary" id="officeSend" disabled>إرسال</button></form>
        <small>نص فقط. آخر 80 رسالة لكل محادثة على هذا المتصفح. تنقطع المحادثة عند مغادرة الصفحة. لا يُرسل شيء عند غياب الطرف الآخر.</small>
        <div role="alert" id="officeWarning"></div></div>`;
  }
  function receive(s,raw){
    if(!live(s)||typeof raw!=="string"||raw.length>5000)return;
    try{
      const msg=JSON.parse(raw);
      if(!/^[a-f0-9]{32}$/.test(msg.id))return;
      if(msg.kind==="ack"){
        const row=rows.find(r=>r.mine&&r.id===msg.id);
        if(row){row.ack=true;save()}
      }else if(msg.kind==="text"&&validText(msg.text)){
        if(!rows.some(r=>r.id===msg.id)){
          rows.push({id:msg.id,text:msg.text,mine:false,at:Date.now()});save();
        }
        s.dc.send(JSON.stringify({kind:"ack",id:msg.id}));
      }
    }catch{}
  }
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  async function setup(s,remote,offer){
    const old=s.pc;
    const pc=s.pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});
    old?.close();
    const dc=s.dc=pc.createDataChannel("office",{negotiated:true,id:0,ordered:true});
    const current=()=>live(s)&&s.pc===pc;
    dc.onmessage=e=>{if(current())receive(s,e.data)};
    dc.onopen=()=>{if(current()){clearTimeout(s.deadline);status("متصل مباشرة مع "+roles[peer])}};
    dc.onclose=()=>{if(current())stop("انقطع الاتصال")};
    pc.onconnectionstatechange=()=>{if(current()&&pc.connectionState==="failed")stop("تعذر الاتصال المباشر. تحققا من الشبكة.")};
    if(offer)await pc.setRemoteDescription({type:"offer",sdp:offer});
    await pc.setLocalDescription(offer?await pc.createAnswer():await pc.createOffer());
    for(let i=0;i<60&&current()&&pc.iceGatheringState!=="complete";i++)await wait(100);
    if(current()){s.remote=remote;s.sdp=pc.localDescription.sdp;s.answered=false}
  }
  async function connect(){
    if(!window.RTCPeerConnection)return status("المتصفح لا يدعم الاتصال المباشر");
    const s=session={nonce:random(),to:peer},caller=owner.role<peer;
    status("بانتظار اتصال "+roles[peer]);
    s.deadline=setTimeout(()=>{if(live(s))stop("انتهت مهلة الاتصال. حاولا مجددًا معًا.")},90000);
    try{
      while(live(s)&&s.dc?.readyState!=="open"){
        const result=await window.AT_MAIL.officeSignal({to:s.to,nonce:s.nonce,peer:s.remote,sdp:s.sdp});
        if(!live(s)||s.dc?.readyState==="open")return;
        if(!result?.ok)return stop("تعذر الربط. تحقّق من اتصال الجسر وحساب المصلحة.");
        if(result.remote&&result.remote!==s.remote&&(caller||result.sdp)){
          await setup(s,result.remote,caller?null:result.sdp);
          continue;
        }
        if(caller&&result.remote===s.remote&&s.remote&&result.sdp&&!s.answered){
          s.answered=true;
          await s.pc.setRemoteDescription({type:"answer",sdp:result.sdp});
        }
        await wait(4000);
      }
    }catch{if(live(s)&&s.dc?.readyState!=="open")stop("تعذر إنشاء الاتصال المباشر")}
  }
  document.addEventListener("click",e=>{if(active()&&e.target.id==="officeConnect")session?stop():connect()});
  document.addEventListener("change",e=>{if(active()&&e.target.id==="officePeer")choose(e.target.value)});
  document.addEventListener("submit",e=>{
    if(e.target.id!=="officeForm")return;
    e.preventDefault();
    if(!active()||session?.dc?.readyState!=="open")return;
    const field=el("officeText"),text=field.value.trim();if(!validText(text))return;
    const id=random();
    try{session.dc.send(JSON.stringify({kind:"text",id,text}))}
    catch{return stop("تعذّر إرسال الرسالة")}
    rows.push({mine:true,id,text,at:Date.now()});field.value="";save();field.focus();
  });
  window.addEventListener("pagehide",leave);
  window.addEventListener("pageshow",e=>{if(e.persisted&&el("officeChat")&&allowed())window.App.render()});
  return {render,allowed,active,leave};
})();
