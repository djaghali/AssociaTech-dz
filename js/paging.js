// One in-memory catalogue per visible view, never persisted or shared across logins.
window.AT_GRID=(()=>{
  const U=window.AT_UTILS, sizes=[10,25,50,100], views=new Map();
  let user=null,model=null,page="",seq=0;
  const normalize=s=>String(s??"").normalize("NFKC").toLowerCase()
    .replace(/[\u064b-\u065f\u0640]/g,"").replace(/[إأآ]/g,"ا")
    .replace(/[٠-٩]/g,n=>String(n.charCodeAt(0)-1632)).replace(/\s+/g," ").trim();
  function index(list,fields){
    const text=list.map((x,i)=>normalize(fields(x,i))),grams=new Map();
    // Lazily index only when a search is made. Verify substring matches after lookup.
    let indexed=false;
    return input=>{
      const q=normalize(input);
      if(!q)return list.map((_,i)=>i);
      if(!indexed&&q.length>=3){
        text.forEach((value,i)=>{
          for(let k=0;k<=value.length-3;k++){
            const key=value.slice(k,k+3);
            if(!grams.has(key))grams.set(key,[]);
            const bucket=grams.get(key);
            if(bucket.at(-1)!==i)bucket.push(i);
          }
        });indexed=true;
      }
      let ids;
      for(let k=0;k<=q.length-3;k++){
        const bucket=grams.get(q.slice(k,k+3));
        if(!bucket)return [];
        if(!ids||ids.length>bucket.length)ids=bucket;
      }
      return (ids||list.map((_,i)=>i)).filter(i=>text[i].includes(q));
    };
  }
  const catalogue=new Map();
  function search(key,list,extract,query){
    begin(page);
    let hit=catalogue.get(key);
    if(!hit||hit.list.length!==list.length||list.some((x,i)=>x!==hit.list[i])){
      hit={list:[...list],lookup:index(list,extract)};
      catalogue.set(key,hit);
    }
    return hit.lookup(query).map(i=>list[i]);
  }
  function invalidate(){catalogue.clear();}
  function reset(){invalidate();views.clear();user=null;model=null;page="";}
  function begin(name){
    const m=window.state?.meta?.demoModelId;
    if(user!==window.currentUser||model!==m||name!==page){reset();page=name;user=window.currentUser;model=m;}
  }
  const fields=x=>[x.name,x.fullName,x.assocName,x.appellant,x.accreditation,x.grade,x.position,
    x.wilaya,x.wilaya?U.wName(x.wilaya):"",x.commune,x.municipality,x.city,x.submittedAt,x.time,x.place,
    x.accreditedAt,x.heldAt,x.inspectionVisa,x.assemblyNumber,x.reportCode,x.status,x.type,x.subject,
    x.title,x.by,x.sentAt,x.timestamp,x.actor,x.action,U.maskSensitiveText(x.details||x.body||"")].join(" ");
  function rows(key,list,draw,options={}){
    return {grid:true,key,list,draw,length:list.length,options};
  }
  function select(v){
    if(!v.query)return v.list.map((_,i)=>i);
    v.lookup??=index(v.list,v.options.fields||fields);
    return v.lookup(v.query);
  }
  function body(v,print=false){
    const hits=select(v),count=hits.length,last=Math.max(1,Math.ceil(count/v.size));
    v.number=Math.min(Math.max(1,v.number),last);
    const offset=print?0:(v.number-1)*v.size;
    const visible=print?hits:hits.slice(offset,offset+v.size);
    const rendered=visible.map(i=>v.draw(v.list[i],i));
    const result=v.cards?rendered.join("")||'<div class="empty">لا توجد إشعارات مطابقة.</div>':v.table(v.headers,rendered,v.empty);
    if(print)return result;
    const nav=`<div class="toolbar no-print" style="margin-block:10px;gap:8px;flex-wrap:wrap">
      <label>حجم الصفحة <select aria-label="حجم الصفحة" data-grid-size>${sizes.map(n=>`<option ${v.size===n?"selected":""}>${n}</option>`).join("")}</select></label>
      <span role="status">عرض ${count?offset+1:0} إلى ${offset+visible.length} من ${count}</span>
      <button type="button" class="btn btn-sm" data-grid-step="-1" ${v.number<=1?"disabled":""}>السابق</button>
      <span>صفحة ${v.number} من ${last}</span>
      <button type="button" class="btn btn-sm" data-grid-step="1" ${v.number>=last?"disabled":""}>التالي</button>
    </div>`;
    return nav+result;
  }
  function render(headers,source,empty,table){
    begin(page);
    const {key,options}=source,prior=views.get(key),old=prior?.options.scope===options.scope?prior:null;
    const v={...source,headers,empty,table,cards:!headers,id:old?.id||"at-grid-"+(++seq),
      size:old?.size||options.size||25,number:old?.number||1,query:options.query??old?.query??""};
    views.set(key,v);
    const input=options.external?"":`<input type="search" data-grid-query class="form-input no-print" style="max-width:360px" autocomplete="off" placeholder="بحث في جميع النتائج…" aria-label="بحث في ${U.esc(headers?.[0]||"الإشعارات")}" value="${U.esc(v.query)}">`;
    return `<section id="${v.id}" data-grid>${input}<div data-grid-body>${body(v)}</div></section>`;
  }
  function update(key,query,step=0,size){
    const v=views.get(key);
    if(!v||user!==window.currentUser||model!==window.state?.meta?.demoModelId)return false;
    const panel=document.getElementById(v.id)?.querySelector("[data-grid-body]");
    if(!panel)return false;
    if(query!==undefined){v.query=query;v.number=1;}
    if(sizes.includes(size)){v.size=size;v.number=1;}
    v.number+=step;
    panel.innerHTML=body(v);
    return true;
  }
  function handle(e){
    const el=e.target,id=el.closest?.("[data-grid]")?.id;
    if(!id)return;
    const v=[...views.values()].find(item=>item.id===id);
    if(!v)return;
    if(e.type==="input"&&el.hasAttribute("data-grid-query"))update(v.key,el.value);
    if(e.type==="change"&&el.hasAttribute("data-grid-size"))update(v.key,undefined,0,Number(el.value));
    if(e.type==="click"&&el.hasAttribute("data-grid-step"))update(v.key,undefined,Number(el.dataset.gridStep));
  }
  for(const event of ["input","change","click"])document.addEventListener(event,handle);
  for(const event of ["beforeprint","afterprint"])window.addEventListener(event,()=>{
    if(user!==window.currentUser||model!==window.state?.meta?.demoModelId)return;
    for(const v of views.values()){
      const box=document.getElementById(v.id)?.querySelector("[data-grid-body]");
      if(box)box.innerHTML=body(v,event==="beforeprint");
    }
  });
  function filtered(key,list){
    const v=views.get(key);
    if(!v?.query||user!==window.currentUser||model!==window.state?.meta?.demoModelId)return list;
    return index(list,v.options.fields||fields)(v.query).map(i=>list[i]);
  }
  // Keep identical table rows and their focus when a remote update arrives.
  function patch(root,html){
    if(!root.querySelector("[data-grid]")){root.innerHTML=html;return;}
    const template=document.createElement("template");template.innerHTML=html;
    function sync(a,b){
      if(a.isEqualNode(b))return;
      if(a.tagName==="INPUT"&&b.tagName==="INPUT"&&a===document.activeElement&&a.value===b.value)return;
      if(a.nodeType!==1||b.nodeType!==1||a.tagName!==b.tagName||a.id!==b.id||["TR","OPTION","INPUT","BUTTON"].includes(a.tagName)){
        a.replaceWith(b.cloneNode(true));return;
      }
      for(const attr of Array.from(a.attributes))if(!b.hasAttribute(attr.name))a.removeAttribute(attr.name);
      for(const attr of b.attributes)if(a.getAttribute(attr.name)!==attr.value)a.setAttribute(attr.name,attr.value);
      children(a,b);
    }
    function children(a,b){
      while(a.childNodes.length>b.childNodes.length)a.lastChild.remove();
      Array.from(b.childNodes).forEach((node,i)=>{
        const old=a.childNodes[i];if(old)sync(old,node);else a.appendChild(node.cloneNode(true));
      });
    }
    children(root,template.content);
  }
  return {begin,reset,invalidate,search,index,normalize,fields,rows,render,update,filtered,patch};
})();
