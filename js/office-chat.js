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
  // Device-local preference. No media request, server call or message content.
  let audio,lastPing=-Infinity,level=70,sound=true,soundKey;
  function readSound(){
    soundKey="ATDZ_office_volume:"+JSON.stringify([user.wilaya,user.username,user.entityId,user.role]);
    level=70;sound=true;
    try{
      const pref=JSON.parse(localStorage.getItem(soundKey)||"null");
      if(pref&&Number.isInteger(pref.level)&&pref.level>=0&&pref.level<=100){
        level=pref.level;sound=level>0&&!pref.muted;
      }else sound=localStorage.getItem("ATDZ_office_sound")!=="off";
    }catch{}
  }
  const showSteps=()=>window.state?.settings?.officeChatDiagnostics===true;
  function refreshControls(){
    if(!active())return;
    const slot=el("officeDebugSlot"),area=el("officeDebugArea");
    if(!slot||!area)return;
    if(!showSteps()){
      if(slot.childElementCount){slot.replaceChildren();area.replaceChildren()}
      return;
    }
    if(el("officeDebug"))return;
    slot.innerHTML='<button type="button" class="btn" id="officeDebug" title="تشخيص الاتصال" aria-label="تشخيص الاتصال" aria-controls="officeSteps" aria-expanded="false">🩺</button>';
    area.innerHTML='<div id="officeSteps" class="alert alert-info" style="white-space:pre-line" role="status" hidden></div>';
    diagnostics(selected);
  }
  window.AT_STATE?.subscribe?.("state:changed",refreshControls);
  function updateSound(){
    try{localStorage.setItem(soundKey,JSON.stringify({level,muted:!sound}))}catch{}
    el("officeVolume").value=level;
    el("officePercent").textContent=level+"%";
    el("officeMute").textContent=sound?"كتم الصوت":"تشغيل الصوت";
    el("officePreview").disabled=!sound;
    el("officeSound").textContent=sound?"🔔":"🔕";
    el("officeSound").title=el("officeSound").ariaLabel=soundLabel();
    if(sound)unlock();
  }
  function togglePanel(id,target){
    const panel=el(target);
    if(!panel)return;
    panel.hidden=!panel.hidden;
    el(id).setAttribute("aria-expanded",String(!panel.hidden));
  }
  function unlock(){
    if(!sound||!valid())return;
    try{
      const Context=window.AudioContext||window.webkitAudioContext;
      if(!Context)return;
      if(!audio||audio.state==="closed")audio=new Context();
      if(audio.state==="suspended")audio.resume().catch(()=>{});
    }catch{}
  }
  document.addEventListener("click",unlock);
  document.addEventListener("keydown",unlock);
  function tone(hz,seconds){
    if(!sound||audio?.state!=="running"||!valid())return;
    try{
      const osc=audio.createOscillator(),gain=audio.createGain(),t=audio.currentTime;
      osc.frequency.value=hz;
      gain.gain.setValueAtTime(0,t);
      gain.gain.linearRampToValueAtTime((hz===660 ? .40 : hz===990 ? .30 : .20)*level/100,t+.015);
      gain.gain.exponentialRampToValueAtTime(.0001,t+seconds);
      osc.connect(gain);gain.connect(audio.destination);
      osc.start(t);osc.stop(t+seconds);
    }catch{}
  }
  function stopRing(c){
    clearTimeout(c.ringTimer);c.banner?.remove();c.banner=null;
  }
  function incoming(c){
    if(c.alerted)return;
    c.alerted=true;
    const banner=c.banner=document.createElement("div");
    banner.dir="rtl";banner.setAttribute("role","status");
    banner.style.cssText="position:fixed;bottom:1rem;inset-inline-start:1rem;z-index:9999;max-width:90vw;padding:12px 18px;border-radius:14px;background:#105940;color:white;box-shadow:0 5px 22px #0003";
    banner.textContent="طلب اتصال من "+roles[c.to]+" · جارٍ الربط تلقائيًا ";
    const mute=document.createElement("button");
    mute.type="button";mute.className="btn";mute.textContent=sound?"كتم الرنين":"إخفاء";
    mute.onclick=()=>stopRing(c);
    banner.append(mute);document.body.append(banner);
    const until=Date.now()+30000;
    function pulse(){
      if(!live(c)||open(c)||!c.connecting||Date.now()>=until)return stopRing(c);
      tone(660,.42);c.ringTimer=setTimeout(pulse,2000);
    }
    pulse();
  }
  function soundLabel(){return sound?"مستوى صوت التنبيهات "+level+"%":"التنبيهات مكتومة"}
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
    if(!c.requested)c.started=performance.now();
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
    diagnostics(selected);
    const c=selected,full=!open(c)&&c.count>=3;
    el("officeSend").disabled=c.busy||full;
    el("officeWarning").textContent=c.warning||(full?"قائمة الانتظار ممتلئة (3/3).":c.volatile?"تعذّر الحفظ المحلي. الرسائل في الذاكرة فقط.":"");
  }
  function store(c){
    c.rows=c.rows.slice(-80);
    try{localStorage.setItem(c.key,JSON.stringify(c.rows));c.volatile=false}
    catch(err){c.volatile=true;window.AT_UTILS?.recordError?.("chat.store",err);}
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
    const fresh=!c.rows.some(r=>r.id===m.id&&!r.mine);
    if(fresh)
      c.rows.push({id:m.id,text:m.text,at:m.at||Date.now(),mine:false,unread:true});
    const notify=fresh&&(document.hidden||!active()||c!==selected);
    const saved=store(c);draw(c);
    if(notify&&performance.now()-lastPing>=1000){lastPing=performance.now();tone(990,.22)}
    return saved;
  }
  function reset(c){
    stopRing(c);
    clearTimeout(c.deadline);
    const old=c.pc;
    Object.assign(c,{pc:null,dc:null,attempt:undefined,remote:null,sdp:undefined,answered:false,stored:false,seen:false,received:false,connecting:false});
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
    const retry=()=>{
      if(!current())return;
      if(open(c))c.dc=null;
      finish(c,"انقطع الاتصال المباشر");
    };
    dc.onopen=()=>{
      if(!current())return;
      clearTimeout(c.deadline);c.failed=false;c.connecting=false;
      c.ending={attempt:c.attempt,peer:c.remote,end:true};
      stopRing(c);c.alerted=false;tone(880,.3);
      trace(c,"فُتحت القناة المباشرة");
      if(c.started!=null)trace(c,"من اختيار الجهة حتى الاتصال · "+((performance.now()-c.started)/1000).toFixed(1)+" ث");
      c.started=null;paint();schedule();
    };
    pc.oniceconnectionstatechange=()=>{
      if(current())trace(c,"ICE · "+pc.iceConnectionState);
    };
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
    if(offer){
      trace(c,"وصل العرض من الجسر");
      await pc.setRemoteDescription({type:"offer",sdp:offer});
      if(!current())return;
      c.seen=true;trace(c,"طُبّق العرض · إنشاء الرد");schedule();
    }
    await pc.setLocalDescription(offer?await pc.createAnswer():await pc.createOffer());
    for(let i=0;i<60&&current()&&pc.iceGatheringState!=="complete";i++)await new Promise(r=>setTimeout(r,100));
    if(current()){
      c.remote=remote;c.sdp=pc.localDescription.sdp;
      trace(c,offer?"أُنشئ الرد":"أُنشئ العرض");schedule();
    }
  }
  // Ephemeral, allowlisted milestones only. Never persist SDP, candidates or text.
  function trace(c,step){
    if(!live(c))return;
    c.trace??=[];
    if(c.trace.at(-1)!==step)c.trace.push(step);
    c.trace=c.trace.slice(-15);
    if(active()&&c===selected)diagnostics(c);
  }
  function diagnostics(c){
    const target=el("officeSteps");if(!target||!showSteps()||!c)return;
    const id=c.attempt||c.last;
    target.textContent=(id?"المحاولة "+id.slice(0,8)+"\n":"")+
      (c.trace?.join("\n")||"بانتظار اختيار جهة أو طلب وارد");
  }
  function finish(c,reason){
    if(!live(c)||!c.attempt||open(c))return;
    trace(c,reason);
    c.ending={attempt:c.attempt,peer:c.remote,end:true};
    c.last=c.attempt;
    reset(c);c.failed=true;
    if(!c.initiator){
      clearTimeout(c.rearm);
      c.rearm=setTimeout(()=>{if(!c.connecting)c.alerted=false},95000);
    }
    c.requested=!!c.initiator;
    c.fastUntil=Date.now()+15000;paint();schedule();
  }
  function packet(c){
    const base={version:2,to:c.to,nonce:c.nonce};
    if(c.ending)return {...base,...c.ending};
    if(!c.attempt){
      if(c.requested)base.begin=c.proposed??=random();
      return base;
    }
    Object.assign(base,{attempt:c.attempt,peer:c.remote,seen:c.seen});
    if(c.sdp&&!c.stored){
      base.kind=c.caller?"offer":"answer";base.sdp=c.sdp;
    }
    return base;
  }
  async function link(c,r,sent){
    if(!live(c)||!sent)return;
    if(sent.end){
      if(c.ending?.attempt===sent.attempt&&(r.ended===sent.attempt||
        ["PEER_GONE","PEER_CHANGED","EXPIRED"].includes(r.error))){
        c.ending=null;
        if(!open(c)&&c.requested)schedule();
      }
      return;
    }
    if(open(c)||c.ending||sent.attempt!==c.attempt)return;
    if(r.error==="RETRY"){trace(c,"الجسر مشغول · إعادة المحاولة");return}
    if(r.version!==2){trace(c,"تعذر تأكيد إصدار التفاوض في الجسر");c.failed=true;return}
    c.checked=true;c.unknown=false;c.available=!!r.remote;
    if(r.error){
      const message=({PEER_CHANGED:"تغيّرت جلسة الجهة",PEER_GONE:"غادرت الجهة",
        EXPIRED:"انتهت المحاولة",INVALID_SDP:"رفض الجسر وصف الاتصال",
        OFFER_MISSING:"العرض غير متوفر",SDP_CONFLICT:"تعارض وصف الاتصال"})[r.error]||"رفض الجسر الطلب";
      if(c.attempt)finish(c,message);
      else{c.proposed=null;c.failed=true;trace(c,message)}
      return;
    }
    if(!r.attempt){
      c.connecting=false;
      if(!c.requested)c.failed=false;
      return;
    }
    if(!c.attempt){
      c.trace=[];c.proposed=null;c.attempt=r.attempt;c.remote=r.remote;c.caller=r.caller;
      c.initiator=r.caller;c.requested=true;c.connecting=true;c.failed=false;
      trace(c,"تم اكتشاف الجهة");
      trace(c,c.caller?"بدء العرض من هذا الجهاز":"استقبال طلب الاتصال في الخلفية");
      if(!c.caller){clearTimeout(c.rearm);incoming(c)}
      c.deadline=setTimeout(()=>{if(c.attempt===r.attempt)finish(c,"انتهت مهلة التفاوض")},r.remaining);
    }
    if(c.attempt!==r.attempt||r.remote!==c.remote||r.caller!==c.caller)return;
    if(!window.RTCPeerConnection)return finish(c,"المتصفح لا يدعم الاتصال المباشر");
    if(!c.stored&&(c.caller?r.offered:r.answered)){
      c.stored=true;trace(c,c.caller?"حفظ الجسر العرض":"حفظ الجسر الرد");
    }
    if(c.caller&&r.seen&&!c.received){c.received=true;trace(c,"طبّق الطرف الآخر العرض")}
    if(!c.pc&&(c.caller||r.sdp)){
      await setup(c,c.remote,c.caller?null:r.sdp);
    }else if(c.caller&&c.pc&&r.sdp&&!c.answered){
      const pc=c.pc;
      trace(c,"وصل الرد من الجسر");
      await pc.setRemoteDescription({type:"answer",sdp:r.sdp});
      if(c.pc===pc){c.answered=true;trace(c,"طُبّق الرد على هذا الجهاز")}
    }
  }
  async function poll(){
    if(!valid()||running)return;
    const group=channels;
    const sentAt=performance.now();
    running=true;wake=false;
    const ack=group.flatMap(c=>[...c.acks].map(id=>({from:c.to,id})));
    const signals=group.filter(c=>!open(c)||c.ending).map(packet);
    let watchdog,failed=false;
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
        const sent=signals.find(x=>x.to===c.to);
        if(!sent||!res.links[c.to]){c.negotiating=false;return}
        const nonce=c.nonce;
        link(c,res.links[c.to],sent).catch(e=>{
          if(live(c)&&nonce===c.nonce&&c.attempt){
            const name=["OperationError","InvalidStateError","TypeError","RTCError","NotSupportedError"].includes(e?.name)?e.name:"RTC";
            finish(c,"تعذّرت خطوة التفاوض · "+name);
          }
        })
          .finally(()=>{c.negotiating=false;if(live(c))paint()});
      }));
    }catch{
      failed=true;
      if(group===channels)for(const c of group)if(!open(c)){
        if(c.requested)trace(c,"تأخر رد الجسر أو تعذّر الوصول إليه");
        if(!c.attempt){c.available=false;c.unknown=true;c.connecting=false;c.failed=!!c.requested}
      }
    }finally{
      clearTimeout(watchdog);
      if(group===channels&&valid()){
        running=false;paint();
        if(failed)schedule(5000);
        else if(wake)schedule();
        else if(group.some(c=>!open(c)||c.ending||c.count||c.acks.size)){
          const fast=group.some(c=>!open(c)&&((c.connecting&&!c.failed)||c.fastUntil>Date.now()));
          // Count bridge latency towards the interval. Keep one poll in flight.
          const period=fast?1000:active()?3000:5000;
          schedule(Math.max(250,period-Math.floor(performance.now()-sentAt)));
        }
      }
    }
  }
  function leave(){
    clearTimeout(timer);clearTimeout(scanTimer);scanned=false;
    const old=channels;
    channels=[];user=null;selected=null;running=false;wake=false;
    old.forEach(c=>{clearTimeout(c.rearm);reset(c)});badge();
    lastPing=-Infinity;
    try{audio?.close().catch(()=>{})}catch{}
    audio=null;
    el("officeLog")?.replaceChildren();
    if(el("officeText"))el("officeText").value="";
  }
  function start(){
    if(valid())return;
    if(user)leave();
    if(!allowed())return;
    user=window.currentUser;readSound();
    if(navigator.userActivation?.isActive)unlock();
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
    setTimeout(()=>{if(active()){refreshControls();el("officeText").value=selected.draft||"";draw(selected)}},0);
    return window.UI.head("المحادثات الإدارية","ولاية "+esc(user.wilaya))+
      `<div class="panel" id="officeChat">
        <div class="officeHead">
          <div class="toolbar" aria-live="polite">
            ${channels.map(c=>'<button type="button" class="btn" data-office="'+c.to+'" id="office-'+c.to+'">'+roles[c.to]+'</button>').join("")}
          </div>
          <div id="officeTools" class="no-print" dir="ltr">
            <button class="btn" type="button" id="officeSound" title="${soundLabel()}" aria-label="${soundLabel()}" aria-controls="officeAudio" aria-expanded="false">${sound?"🔔":"🔕"}</button>
            <span id="officeDebugSlot"></span>
            <div id="officeAudio" dir="rtl" hidden>
              <label for="officeVolume">مستوى صوت التنبيهات</label>
              <output id="officePercent" for="officeVolume" dir="ltr">${level}%</output>
              <input type="range" dir="ltr" id="officeVolume" min="0" max="100" step="1" value="${level}">
              <div class="officeAudioButtons">
                <button type="button" class="btn" id="officeMute">${sound?"كتم الصوت":"تشغيل الصوت"}</button>
                <button type="button" class="btn btn-primary" id="officePreview" ${sound?"":"disabled"}>تجربة الصوت</button>
              </div>
            </div>
          </div>
        </div>
        <div id="officeDebugArea"></div>
        <div role="log" aria-label="رسائل المحادثة" id="officeLog" style="height:36vh;overflow:auto;padding:12px"></div>
        <form id="officeForm" class="toolbar">
        <input class="form-input" style="flex:1;min-width:150px" aria-label="رسالة نصية" id="officeText" autocomplete="off" maxlength="600" placeholder="اكتب رسالة…">
        <button class="btn btn-primary" id="officeSend">إرسال</button></form>
        <small>آخر 80 رسالة محفوظة على هذا المتصفح. عند غياب الاتصال المباشر يحتفظ الجسر بثلاث رسائل لكل جهة حتى الاستلام أو مرور 48 ساعة.</small>
        <div role="alert" id="officeWarning"></div></div>`;
  }
  document.addEventListener("click",e=>{
    if(!active())return;
    const id=e.target.id;
    if(id==="officeSound"){togglePanel(id,"officeAudio");return}
    if(!el("officeAudio").hidden&&!el("officeAudio").contains(e.target))togglePanel("officeSound","officeAudio");
    if(id==="officeDebug"&&showSteps()){togglePanel(id,"officeSteps");return}
    if(id==="officeMute"){
      sound=!sound;
      if(sound&&!level)level=70;
      updateSound();return;
    }
    if(id==="officePreview"){
      unlock();
      if(audio?.state==="suspended")audio.resume().then(()=>tone(660,.42)).catch(()=>{});
      else tone(660,.42);
      return;
    }
    const c=channels.find(x=>x.to===e.target.dataset?.office);
    if(c)request(c);
    if(c){selected=c;el("officeText").value=c.draft||"";draw(c)}
  });
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&active()&&!el("officeAudio").hidden){
      togglePanel("officeSound","officeAudio");el("officeSound").focus();
    }
  });
  document.addEventListener("input",e=>{
    if(active()&&e.target.id==="officeVolume"){
      level=e.target.valueAsNumber;sound=level>0;updateSound();return;
    }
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
