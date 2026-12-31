/* انتقال المكتب بعد تأشيرة المفتشية. محضر الانتخاب يبقى مستقلاً عن وثيقة الاعتماد. */
window.AT_BOARD = (() => {
  const rows = x => Object.values(x || {}).filter(Boolean);
  const offices = ["نائب الرئيس الأول","نائب الرئيس الثاني","نائب الرئيس الثالث","الأمين العام","نائب الأمين العام","أمين المال","نائب أمين المال","عضو المكتب التنفيذي"];
  const stages = {
    REVIEW:"نتائج غير مكتملة أو متعارضة · يلزم تدقيق المحضر",
    ELECTED:"مكتب منتخب · بانتظار اتصال الرئيس بمكتب الجمعيات",
    INSTALLATION:"في انتظار توزيع المناصب ورفع محضر التنصيب من التطبيق",
    DOCUMENTS:"تم التنصيب · في انتظار وثيقة الاعتماد الخارجي",
    RECORDED:"تم تسجيل وثيقة الاعتماد الخارجي"
  };
  const active = a => !!a?.boardTransition && a.boardTransition.stage!=="RECORDED";
  const awaitingInstallation = a => ["INSTALLATION","DOCUMENTS"].includes(a?.boardTransition?.stage);
  const office = (a,perm) => !!a && window.App.role()==="DJS-BUREAU" &&
    a.wilaya===window.currentUser?.wilaya && window.AT_PERMS.hasPerm(perm) &&
    !window.AT_STATE.fieldLock(a.id);
  function advance(a){
    a.previousBoardRevision=a.boardRevision||"";
    a.boardRevision=window.AT_UTILS.uid("BOARD");
  }
  function same(m,c) {
    if(m.ninTag && c.ninTag)return m.ninTag===c.ninTag;
    if(/^\d{18}$/.test(c.nin||"") && /^\d{18}$/.test(m.nin||""))return c.nin===m.nin;
    return !!c.mailId && m.mailId===c.mailId;
  }
  function elected(a,d,r,visa,date,candidates) {
    if(!a || !d || d.type!=="AGE" || r.documentKind==="NO_QUORUM" || !visa ||
       !r.id || d.approvedReportId!==r.id || d.status!=="ARCHIVED" ||
       d.assocId!==a.id || r.assocId!==a.id || r.dossierId!==d.id || a.wilaya!==d.wilaya ||
       a.boardTransition?.reportId===r.id || rows(a.boardHistory).some(b=>b.reportId===r.id))return;
    const review={reportId:r.id,dossierId:d.id,visa,date,stage:"REVIEW"};
    advance(a);
    if(active(a)){
      a.boardConflicts=[...rows(a.boardConflicts).filter(x=>x.reportId!==r.id),review];
      return;
    }
    const items=rows(r.electionResults);
    const seats=Number(d.executiveSeats);
    const winners=[], people=[];
    let valid=Number.isInteger(seats) && seats>0 && seats<=100;
    for(const [kind,count] of [["PRESIDENT",1],["EXECUTIVE",seats]]){
      const group=items.filter(x=>x.kind===kind), item=group[0];
      if(group.length!==1 || item.resolved===false || Number(item.remainingSeats||0)!==0 ||
         Number(item.seats)!==count || rows(item.elected).length!==count){valid=false;break;}
      for(const win of rows(item.elected)){
        const matches=rows(candidates).filter(c=>c.id===win.id && c.assocId===a.id &&
          c.dossierId===d.id && c.status==="APPROVED" && (c.candidateGroup===kind ||
          (!c.candidateGroup && window.AT_STATE.candidateGroup?.(c)===kind)));
        const c=matches[0];
        if(matches.length!==1 || !c.id || !win.name || c.name!==win.name || people.some(p=>p.id===c.id || same(p,c))){
          valid=false;break;
        }
        const matched=window.AT_STATE.registeredMembers(a).filter(m=>same(m,c));
        if(matched.length>1){valid=false;break;}
        people.push(c);
        winners.push({candidateId:c.id,name:win.name,memberKey:matched[0]?.mailId||matched[0]?.ninTag||"",
          position:kind==="PRESIDENT"?"رئيس الجمعية":""});
      }
    }
    if(a.boardTransition?.stage==="RECORDED"){
      a.boardHistory=[...rows(a.boardHistory),a.boardTransition];
    }
    a.boardTransition=valid?{...review,stage:"ELECTED",winners}:review;
    a.executiveBoardStatus=valid?"ELECTED_PENDING":"ELECTION_REVIEW";
  }
  // Only accept a complete installation for this mandate and the fixed president.
  function positions(b,submission){
    if(!b || !["INSTALLATION","DOCUMENTS"].includes(b.stage) ||
       !submission || !b.mandateId || submission.mandateId!==b.mandateId ||
       submission.reportId!==b.reportId || !submission.minutesId)return null;
    const list=rows(b.winners), source=rows(submission.positions), used=new Set();
    if(list.length<2 || list.length!==source.length || submission.presidentId!==list[0].candidateId)return null;
    const result=[];
    for(const [i,w] of list.entries()){
      const pair=source.filter(x=>x.candidateId===w.candidateId);
      if(pair.length!==1)return null;
      const p=pair[0].position;
      if(i===0 ? p!=="رئيس الجمعية" : !offices.includes(p))return null;
      if(p!=="عضو المكتب التنفيذي" && used.has(p))return null;
      used.add(p);
      result.push({...w,position:p});
    }
    return result;
  }
  function submitted(a){
    const b=a?.boardTransition, s=b?.installation;
    if(!s || !rows(window.state.files).some(f=>f.id===s.minutesId && f.assocId===a.id &&
       f.wilaya===a.wilaya && (!f.dossierId || f.dossierId===b.dossierId) && f.driveId && !f.deleted))return null;
    return positions(b,s);
  }
  function project(a){
    const list=submitted(a);
    if(!list)return null;
    const members=window.AT_STATE.registeredMembers(a);
    const links=list.map(w=>members.filter(m=>w.memberKey && (m.mailId===w.memberKey || m.ninTag===w.memberKey)));
    if(links.some(x=>x.length!==1) || new Set(links.flat()).size!==list.length)return null;
    const update=m=>{
      if(window.AT_STATE.isGuest(m))return {...m};
      const index=links.findIndex(([x])=>same(m,x) || x===m);
      if(index>=0)return {...m,category:"EXECUTIVE",position:list[index].position};
      return m.category==="EXECUTIVE"?{...m,category:"GENERAL",position:"عضو جمعية عامة"}:{...m};
    };
    return {list,members:members.map(update),update};
  }
  function panel(a){
    const b=a.boardTransition, history=rows(a.boardHistory);
    if(!b && !history.length)return "";
    const U=window.AT_UTILS,e=U.esc;
    const members=b?.stage==="RECORDED"?rows(b.winners):submitted(a)||rows(b?.winners);
    let boardIndex=0;
    const render=list=>{
      const draw=w=>'<tr><td>'+e(w.name)+'</td><td>'+e(w.position||"يحدده الرئيس المنتخب")+'</td></tr>';
      return window.UI.table(["المنتخب","المنصب"],list.length>25 && window.AT_GRID ?
        window.AT_GRID.rows("board-"+boardIndex++,list,draw,{scope:a.id}) : list.map(draw));
    };
    const link=(id,label)=>id && window.AT_MAIL.visibleFiles().some(f=>f.id===id && f.assocId===a.id && !f.deleted)
      ? '<button class="btn btn-sm" data-file="'+e(id)+'" onclick="AT_MAIL.openFile(this.dataset.file)">'+label+'</button>':"";
    const links=x=>link(x.installation?.minutesId,"محضر التنصيب")+link(x.external?.fileId,"وثيقة الاعتماد");
    const conflicts=rows(a.boardConflicts).length>0;
    const action=(op,label)=>'<button class="btn btn-blue" onclick="AT_FLOWS.boardAction(this.dataset.club,this.dataset.op)" data-club="'+e(a.id)+'" data-op="'+op+'">'+label+'</button>';
    const canIssue=office(a,"assoc.regen") && !conflicts;
    let html='<section class="panel"><h3>المكتب التنفيذي</h3>';
    if(b){
      html+='<p>'+e(awaitingInstallation(a)?(submitted(a)?stages.DOCUMENTS:stages.INSTALLATION):stages[b.stage]||stages.REVIEW)+' · تأشيرة المحضر '+e(b.visa)+'</p>';
      if(conflicts)html+='<p>يوجد محضر آخر يستلزم المراجعة. أوقفت إجراءات الانتقال.</p>';
      if(members.length)html+=render(members);
      html+=links(b);
      if(canIssue && ["ELECTED","INSTALLATION","DOCUMENTS"].includes(b.stage))
        html+=action("issue",b.stage==="ELECTED"?"إصدار رمز الرئيس المنتخب":"تجديد رمز الرئيس المنتخب");
      if(awaitingInstallation(a)){
        html+='<p>الرمز الجديد يتيح كامل صلاحيات الجمعية. يوزّع الرئيس المنتخب المناصب ويرفع الوثائق من تطبيق الجمعية.</p>';
        if(submitted(a)){
          html+='<p>محضر التنصيب مرفوع. بانتظار تسجيل الاعتماد الصادر عن الجهة المختصة.</p>';
          if(!project(a))html+='<p>تعذرت مطابقة جميع المنتخبين مع سجل المنخرطين. لا يمكن تغيير المكتب تلقائيًا.</p>';
          else if(!conflicts && office(a,"assoc.create") && window.AT_PERMS.hasPerm("files.upload"))
            html+=action("record","تسجيل وثيقة الاعتماد الخارجي");
        }else if(b.installation)html+='<p>بيانات التنصيب أو وثيقته غير مكتملة.</p>';
      }
      if(b.external)html+='<p>الجهة المصدرة '+e(b.external.issuer)+' · المرجع '+e(b.external.reference)+' · '+e(b.external.date)+'</p>';
    }
    if(history.length)html+='<details><summary>المكاتب السابقة ('+history.length+')</summary>'+history.map(h=>
      '<p>'+e(h.visa||"المكتب السابق")+'</p>'+render(rows(h.winners))+links(h)).join("")+'</details>';
    return html+'</section>';
  }
  return {advance,active,awaitingInstallation,office,elected,positions,project,panel,submitted,offices};
})();
