// Single active demo. There is no run table, generation counter or automatic restore.
window.AT_DEMO=(()=>{
  const rows=x=>Object.values(x||{}).filter(Boolean);
  const models=window.AT_SEED.DEMO_MODELS;
  const allowed=()=>window.currentUser?.role==="ADMIN-ALL" && window.AT_PERMS.hasPerm("settings.manage");
  const model=a=>/^ASS-MODEL_(?:[1-9]|1[0-8])-\d{2}-\d+$/.test(a||"");
  const idOf=s=>s.meta.demoEmpty?"":s.meta.demoModelId||s.meta.demoModel;
  const admin=x=>!["REP","CLUB"].includes(x.role);
  const virtual=r=>r.source==="MODEL" || /^REP-MODEL_\d+-\d{2}-\d+$/.test(r.id);
  function prepare(next){
    for(const a of next.associations){
      a.registerEstablished=true;
      const d=next.dossiers.find(x=>x.assocId===a.id);
      if(!d)continue;
      // Keep an unfinished application open for the initial-registration exercise.
      if(d.status!=="PENDING")a.initialRegistrationConfirmed=true;
      for(const m of d.members)if(m.guestOnly)m.name="ممثل الأنصار/"+a.name.slice(4);
      if(d.type!=="AGE")continue;
      for(const appeal of next.appeals.filter(x=>x.dossierId===d.id&&x.source==="MODEL")){
        const candidate=next.candidates.find(x=>x.dossierId===d.id&&x.status==="REJECTED");
        if(candidate)Object.assign(appeal,{candidateId:candidate.id,appellant:candidate.name,position:candidate.position});
      }
      const pool=a.members.filter(m=>m.paid && m.mailId!==d.practiceMemberId);
      const reserved=next.candidates.filter(c=>c.dossierId===d.id && c.mailId).map(c=>c.mailId);
      const usable=pool.filter(m=>!reserved.includes(m.mailId));
      for(const c of next.candidates.filter(c=>c.dossierId===d.id && !c.mailId && c.status==="APPROVED")){
        const m=usable.shift();
        if(!m){
          if(c.candidateGroup!=="EXECUTIVE" || next.candidates.filter(x=>x.dossierId===d.id && x.candidateGroup==="EXECUTIVE" && x.status==="APPROVED").length<=d.executiveSeats)throw Error("CANDIDATES");
          next.candidates=next.candidates.filter(x=>x!==c);
          continue;
        }
        Object.assign(c,{mailId:m.mailId,nin:m.nin,email:m.email});
      }
    }
  }
  function preserve(prev,next,cloud){
    const national=cloud.national_summary;
    if(!national || !national.accounts || !national.settings || !national.permissions)throw Error("GOVERNANCE");
    const merge=(base,extra,key)=>[...new Map([...extra,...base].map(x=>[key(x),x])).values()];
    const admins=merge(rows(national.accounts).filter(admin),prev.accounts.filter(admin),a=>a.username);
    if(!admins.some(a=>a.role==="ADMIN-ALL" && a.username===window.currentUser.username && a.code===window.currentUser.code))
      throw Error("GOVERNANCE");
    const office=x=>x.type+"-"+x.wilaya;
    const offices=merge(prev.entities,rows(national.entities),office);
    // Retain established offices (including those outside the selected model).
    const retained=offices.map(e=>({...e,...next.settings.demoOfficeRoutes?.[e.type+"_"+e.wilaya]}));
    const ids=new Set(retained.map(office));
    const extras=next.entities.filter(e=>!ids.has(office(e)));
    next.entities=[...retained,...extras];
    next.directorates=merge(prev.directorates,next.directorates,d=>d.wilaya);
    next.accounts=[...admins,...next.accounts.filter(a=>!admin(a)||extras.some(e=>e.id===a.entityId))];
    const real=rows(cloud.national_summary.representatives).filter(r=>!virtual(r)&&!r.deleted&&r.status==="APPROVED");
    for(const r of [...real,...prev.representatives.filter(r=>!virtual(r)&&r.status==="APPROVED"&&!r.deleted)]){
      const copy=next.representatives.find(x=>x.id===r.id);
      if(!copy || copy.nin!==r.nin || copy.accessCode!==r.accessCode)throw Error("REP_CONFLICT");
    }
    for(const doc of rows(cloud))for(const r of rows(doc.representatives)){
      if(!virtual(r)&&!r.deleted&&r.status!=="DELETED"&&!next.representatives.some(x=>x.id===r.id))
        throw Error("REP_CONFLICT");
    }
    next.settings={...next.settings,...national.settings,demoOfficeRoutes:{...national.settings.demoOfficeRoutes,...next.settings.demoOfficeRoutes}};
    next.permissions=structuredClone({...prev.permissions,...national.permissions});
  }
  function blank(prev){
    const s={accounts:[],entities:[],directorates:[],associations:[],dossiers:[],results:[],appeals:[],
      fieldReports:[],candidates:[],archive:[],representatives:[],files:[],inboxAttachments:[],
      pendingQueue:[],notifications:[],auditLogs:[],settings:structuredClone(prev.settings),
      permissions:structuredClone(prev.permissions),sessionDirty:window.AT_STATE.emptyDirty(),
      meta:{projectId:prev.meta.projectId,databaseURL:prev.meta.databaseURL,rev:prev.meta.rev,
        demoEmpty:true,demoModel:"",demoModelId:"",demoModelLabel:"لا يوجد نموذج نشط"}};
    return s;
  }
  async function read(){
    if(!allowed()||!window.FB)throw Error("DENIED");
    const fb=window.FB;
    const paths={...window.AT_CONFIG.collections,summary:window.AT_CONFIG.statePath};
    return Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([k,path])=>
      [k,(await fb.get(fb.ref(fb.db,path))).val()??null])));
  }
  function check(data,prev){
    const gov=data.governance?.national_summary;
    if(!gov || (gov.demoEmpty?!!idOf(prev):gov.demoModelId && gov.demoModelId!==idOf(prev)))throw Error("MODEL_CHANGED");
    if(prev.associations.some(a=>!model(a.id)) || rows(data.clubs).some(c=>!model(c.clubId||c.club?.id)) ||
       ["dossiers","archive","fieldReports"].some(k=>rows(data[k]).some(x=>!model(x.assocId)&&!x.deleted)))
      throw Error("NON_DEMO");
    if(rows(data.files).some(f=>f.assocId && !model(f.assocId) && !f.deleted))throw Error("NON_DEMO");
    if(!idOf(prev) && rows(data.clubs).length)throw Error("MODEL_CHANGED");
  }
  function reports(){
    return Object.fromEntries(Object.keys(models).map(id=>"ATDZ_Q3_TEST_REPORT_"+id).map(key=>[key,localStorage.getItem(key)]));
  }
  // A single verified local recovery copy. Never upload it with the active model.
  async function saveBackup(data,local,store){
    const raw=JSON.stringify({format:1,date:new Date().toISOString(),project:window.AT_CONFIG.firebase.projectId,
      data,local:JSON.parse(local),reports:reports()});
    const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(raw));
    await store("recovery.tmp",{key,iv,cipher});
    const verify=async k=>{
      const r=await store(k);
      const bytes=await crypto.subtle.decrypt({name:"AES-GCM",iv:r.iv},r.key,r.cipher);
      if(new TextDecoder().decode(bytes)!==raw)throw Error("BACKUP");
    };
    await verify("recovery.tmp");
    await store("recovery",await store("recovery.tmp"));
    await verify("recovery");
    await store("recovery.tmp",null);
  }
  async function clearHistory(store,active){
    if(!Object.hasOwn(models,active))return;
    localStorage.removeItem("ATDZ_Q3_TEST_REPORT_"+active);
    await store(active,null);
    window.AT_DELIVERY?.clear(active);
    const previous=await store("previous");
    if(!previous)return;
    let saved;
    try{saved=JSON.parse(previous)}catch{return}
    if(saved?.meta && idOf(saved)===active)await store("previous",null);
  }
  // RTDB removes empty nodes and can return arrays as objects. Compare retained values.
  function retained(source,target){
    if(source==null)return true;
    if(typeof source!=="object")return source===target;
    return Object.entries(source).every(([k,v])=>retained(v,target?.[k.replace(/[.#$/[\]\s]/g,"_")]));
  }
  function verify(data,next){
    const g=data.governance?.national_summary;
    if(!g || !!g.demoEmpty!==!!next.meta.demoEmpty || (g.demoModelId||"")!==idOf(next) ||
       rows(data.clubs).length!==next.associations.length || rows(data.dossiers).length!==next.dossiers.length ||
       rows(data.fieldReports).length!==rows(next.fieldReports).length ||
       rows(data.archive).length!==next.archive.length || rows(g.notifications).length!==next.notifications.length ||
       rows(g.accounts).length!==next.accounts.length || rows(g.representatives).length!==next.representatives.length ||
       next.representatives.some(r=>!rows(g.representatives).some(x=>x.id===r.id && x.accessCode===r.accessCode && x.nin===r.nin)) ||
       next.accounts.filter(admin).some(a=>!rows(g.accounts).some(x=>x.username===a.username && x.code===a.code && x.role===a.role)) ||
       !g.settings || !g.permissions || !retained(Object.fromEntries(Object.entries(next.permissions).map(([k,v])=>[k.replaceAll(".","_"),v])),g.permissions) ||
       !retained(window.AT_PERMS.withoutBridgeSecrets(next.settings),g.settings))throw Error("VERIFY");
  }
  return {blank,prepare,allowed,preserve,check,read,saveBackup,clearHistory,verify,idOf};
})();
