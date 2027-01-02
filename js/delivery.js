// A bounded, browser-local projection. Never add tracking writes to the outbox or RTDB.
window.AT_DELIVERY=(()=>{
  const U=window.AT_UTILS, esc=x=>U.esc(String(x??"")), prefix="ATDZ_delivery_";
  const states={accepted:"قبلت الخدمة",failed:"فشل",pending:"قيد الإرسال",unknown:"غير مؤكد",
    skipped:"لم يُرسل",posted:"منشور",opened:"تم الفتح",partial:"نجاح جزئي"};
  const channels={mail:"البريد",push:"FCM",internal:"داخل المنصة"};
  const types={NOTICE:"إشعار",INVITES:"استدعاء",REP_ASSIGN:"تكليف",GA_REQUEST:"طلب جمعية عامة",
    APPEAL_DECISION:"قرار طعن",PV_ACCREDITED:"محضر معتمد",REP_APPROVED:"اعتماد ممثل",
    REP_REJECTED:"رفض ممثل",ENTITY_REGISTERED:"تسجيل جهة",INTERNAL:"داخلي"};
  const model=()=>window.state?.meta?.demoModelId||window.state?.meta?.demoModel||"live";
  function key(){
    const u=window.currentUser;
    if(!u?.username||!u.role)return "";
    return prefix+encodeURIComponent(model())+"."+JSON.stringify([u.username,u.role,u.wilaya,u.entityId,u.assocId]);
  }
  let cache,filters={},timer,redraw;
  function flush(){
    if(!cache?.dirty)return;
    try{localStorage.setItem(cache.key,JSON.stringify(cache.rows));cache.dirty=false}
    catch{cache.volatile=true}
  }
  window.addEventListener("pagehide",flush);
  function ledger(){
    const k=key();
    if(!k)return null;
    if(cache?.key!==k){
      flush();cache={key:k,rows:[]};filters={};
      try{
        const data=JSON.parse(localStorage.getItem(k)||"[]");
        if(Array.isArray(data))cache.rows=data.filter(x=>x&&channels[x.channel]&&x.id).slice(0,1000)
          .map(x=>x.status==="pending"?{...x,status:"unknown"}:x);
      }catch{cache.volatile=true}
    }
    return cache;
  }
  function clear(id){
    try{
      const p=prefix+encodeURIComponent(id)+".";
      if(cache?.key.startsWith(p))cache=null;
      for(let i=localStorage.length-1;i>=0;i--){
        const k=localStorage.key(i);if(k?.startsWith(p))localStorage.removeItem(k);
      }
    }catch(e){U?.recordError?.("delivery.clear",e);}
  }
  function save(c,row){
    if(c!==cache||key()!==c.key)return;
    c.rows=[row,...c.rows.filter(r=>r.id!==row.id)].slice(0,1000);
    c.dirty=true;
    clearTimeout(timer);timer=setTimeout(flush,180);
    if(document.getElementById("deliveryCenter")){
      clearTimeout(redraw);redraw=setTimeout(()=>{
        if(document.getElementById("deliveryCenter")&&c===cache&&key()===c.key)window.App.render(true);
      },120);
    }
  }
  function pushRows(c,base,result){
    const list=Array.isArray(result?.outcomes)?result.outcomes.slice(0,40):[];
    const specific=base.direct;
    const groups=new Map();
    for(const x of list){
      const group=x.recipient;
      if(!groups.has(group))groups.set(group,[]);
      groups.get(group).push(x.status);
    }
    const batch=base.id.replace(/^MAIL-NOTICE-|^PUSH-/,"");
    const put=(suffix,status,target,note)=>save(c,{...base,id:base.id+suffix,channel:"push",status,target,note,batch});
    for(const [group,items] of groups){
      const ok=items.filter(s=>s==="accepted").length;
      const status=ok===items.length?"accepted":ok?"partial":items.every(s=>s==="failed")?"failed":"unknown";
      put(":"+group,status,specific||("مستلم "+group+" ضمن الدفعة"),"أجهزة مقبولة "+ok+" / "+items.length);
    }
    const left=Number(result?.matched)-list.length;
    if(list.length&&left>0)put(":rest","skipped","خارج حد الدفعة",left+" جهاز");
    if(!list.length){
      const empty=result?.reason==="NO_TOKENS"||result?.matched===0;
      put(":summary",empty?"skipped":specific&&result?.sent>0&&result.sent===result.matched?"accepted":"unknown",
        specific||"دفعة أجهزة",empty?"لا يوجد جهاز مطابق":result?.matched?"إجمالي القبول "+result.sent+" / "+result.matched:"لم يرد تفصيل");
    }
  }
  function start(payload,id,channel){
    try{
      const c=ledger();if(!c)return;
      const ref=payload.recipient||{},w=ref.wilaya||window.currentUser.wilaya;
      const direct=ref.repId||(ref.kind==="representative"&&ref.id)||ref.assocId||"";
      const target=[ref.assocId,ref.id||ref.repId].filter(Boolean).join(" / ")||payload.routeKind||"غير محدد";
      const previous=c.rows.find(x=>x.id===id);
      const queued=id&&window.state?.pendingQueue?.find(x=>x.kind==="EMAIL_NOTICE"&&x.id===id);
      const attempts=Math.max(previous?.attempts||0,Number(queued?.retries)||0)+1;
      const row={id:id||U.uid("PUSH"),channel,w,direct,target,attempts,
        type:payload.type||"NOTICE",title:U.maskSensitiveText(String(payload.subject||"")).slice(0,150),
        at:U.nowStr(),status:"pending"};
      if(channel==="mail")save(c,row);
      return result=>{
        try{
          if(c!==cache||c.key!==key())return;
          row.at=U.nowStr();
          if(channel==="push")return pushRows(c,row,result);
          row.status=["CODE_SUPERSEDED","MEETING_EXPIRED","SESSION_CHANGED","MAIL_DISABLED"].includes(result?.error)?"skipped":result?.ok===true&&result.mailSent===true?"accepted":
            result?.ok||/NETWORK|UNCONFIRMED|TIMEOUT/.test(result?.error||"")?"unknown":"failed";
          row.note=/^[A-Z0-9_]{2,60}$/.test(result?.error||"")?result.error:"";
          save(c,row);
          if(result?.push)pushRows(c,{...row,id:row.id+":push:"+row.attempts,attempts:1},result.push);
        }catch(e){U?.recordError?.("delivery.finish",e);}
      };
    }catch(e){U?.recordError?.("delivery.start",e);}
  }
  function center(mine){
    const c=ledger(),records=c?.rows||[], opened=new Map(records.filter(r=>r.channel==="internal").map(r=>[r.id,r]));
    const entities=new Map([...(window.state.associations||[]),...(window.state.entities||[])].map(x=>[x.id,x.wilaya]));
    const names=new Map(),memberClubs=new Set(records.filter(r=>r.target?.includes(" / ")).map(r=>r.target.split(" / ")[0]));
    for(const a of window.App.vis(window.state.associations||[])){
      names.set(a.id,a.name);
      if(!memberClubs.has(a.id))continue;
      for(const m of Object.values(a.members||{})){
        if(m?.mailId)names.set(a.id+" / "+m.mailId,m.fullName||m.name);
      }
    }
    for(const rep of window.App.vis(window.state.representatives||[]))names.set(rep.id,rep.fullName||rep.name);
    const internal=mine.map(n=>{
      const target=String(n.target||"ALL"),id="internal:"+n.id,ref=target.replace(/^(ASSOC|ENTITY):/,"");
      return {id,canOpen:!!n.id,channel:"internal",type:"INTERNAL",target,at:n.sentAt,by:n.by,
        title:U.maskSensitiveText(n.title||""),body:U.maskSensitiveText(n.body||""),
        w:entities.get(ref)||target.match(/(?:^|W:)(\d{2})$/)?.[1]||"",
        status:opened.has(id)?"opened":"posted",note:opened.get(id)?.at};
    });
    const rows=[...records.filter(r=>r.channel!=="internal"),...internal].map(r=>({...r,
      name:names.get(String(r.target).replace(/^ASSOC:/,""))||""}));
    const select=(k,label,opts)=>'<label>'+label+' <select data-delivery="'+k+'"><option value="">الكل</option>'+
      Object.entries(opts).map(([v,t])=>'<option value="'+esc(v)+'" '+(filters[k]===v?"selected":"")+'>'+esc(t)+'</option>').join("")+'</select></label>';
    const values=(k,fn)=>Object.fromEntries([...new Set(rows.map(r=>r[k]).filter(Boolean))].sort().map(v=>[v,fn(v)]));
    const bar=select("channel","القناة",channels)+select("type","النوع",values("type",v=>types[v]||v))+
      select("w","الولاية",values("w",v=>v+" "+(U.wName(v)||"")))+select("status","الحالة",states)+select("retry","المحاولات",{yes:"أُعيدت محاولته"});
    const list=rows.filter(r=>Object.entries(filters).every(([k,v])=>!v||(k==="retry"?r.attempts>1:r[k]===v)));
    const draw=r=>`<article class="alert alert-info" style="overflow-wrap:anywhere;line-height:1.9">
      <strong>${esc(r.title)}</strong> · ${esc(channels[r.channel])} · ${esc(types[r.type]||r.type)}
      <div>المستلم ${esc(r.name)} <bdi>${esc(r.target)}</bdi> · ${esc(r.w)} · <b>${esc(states[r.status])}</b>
      ${r.attempts>1?" · أُعيدت محاولته ("+esc(r.attempts)+")":""} ${esc(r.note)}</div>
      <small>${esc(r.at)} ${esc(r.by)} ${r.batch?" · دفعة "+esc(r.batch):""}</small>
      ${r.channel==="internal"?`<details data-open-notice="${r.canOpen?esc(r.id):""}"><summary>عرض الإشعار</summary><div style="white-space:pre-line">${esc(r.body)}</div></details>`:""}
      </article>`;
    return window.UI.head("مركز الإشعارات","",window.AT_PERMS.hasPerm("notices.send")?
      '<button type="button" class="btn btn-primary" onclick="AT_FLOWS.sendNotice()">إشعار جديد</button>':"")+
      '<div class="panel" id="deliveryCenter"><p class="small">سجل الإرسال لهذا الحساب على هذا المتصفح، آخر 1000 سجل. القبول لا يؤكد الوصول. الفتح يخص عرض الإشعار الداخلي هنا فقط. أرقام مستلمي البث تخص الدفعة الواحدة.</p>'+
      (c?.volatile?'<p>الحفظ المحلي غير متاح حاليًا.</p>':"")+'<div class="toolbar no-print" style="flex-wrap:wrap">'+bar+'</div>'+
      window.AT_GRID.render(null,window.AT_GRID.rows("notifications",list,draw,{size:50,scope:JSON.stringify(filters),
        fields:r=>[r.title,r.target,r.name,r.batch,r.by,r.body,r.w,r.note,types[r.type],states[r.status]].join(" ")}))+'</div>';
  }
  document.addEventListener("change",e=>{
    const k=e.target.dataset?.delivery;
    if(k&&e.target.closest("#deliveryCenter")){filters[k]=e.target.value;window.App.render()}
  });
  document.addEventListener("toggle",e=>{
    const id=e.target.dataset?.openNotice;
    if(!id||!e.target.open||!e.target.closest("#deliveryCenter"))return;
    const c=ledger();
    if(c&&!c.rows.some(x=>x.id===id)){
      save(c,{id,channel:"internal",status:"opened",at:U.nowStr()});
      clearTimeout(redraw);
      e.target.closest("article").querySelector("b").textContent=states.opened;
    }
  },true);
  return {center,start,clear};
})();
