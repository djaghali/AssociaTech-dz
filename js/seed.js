/* ===================== البيانات التجريبية الأولية ===================== */
window.AT_SEED = (() => {
  const DEFAULT_FB_PROJECT_ID = window.AT_CONFIG?.firebase?.projectId || "";
  const DEFAULT_FB_AUTH_DOMAIN = window.AT_CONFIG?.firebase?.authDomain || "";
  const DEFAULT_FB_DB_URL = window.AT_CONFIG?.firebase?.databaseURL || "";
  const DEFAULT_CENTRAL_EMAIL = window.AT_CONFIG?.centralEmail || "";

  const uid = p => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
  const genCode = p => `${p}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const today = () => window.AT_UTILS?.algeriaDate?.() || new Date().toISOString().slice(0, 10);

  // Keep MODEL_1..5 identifiers for existing installations. New generation only
  // happens when an operator explicitly chooses a model; publishing never resets data.
  const CASES = {
    REG: {title:"تسجيل جمعية وأعضائها وممثل جديد", type:"", status:""},
    AGO: {title:"عادية: التقارير والانخراط والاشتراك",type:"AGO",status:"PENDING"},
    AGEX: {title:"استثنائية: استقالة وسحب الثقة",type:"AGEx",status:"PENDING"},
    AGE: {title:"انتخاب الرئيس والمكتب (3 مقاعد)",type:"AGE",status:"APPROVED"},
    TIE: {title:"تعادل عند آخر مقعد أو في الرئاسة",type:"AGE",status:"APPROVED"},
    AUDITOR: {title:"محافظ الحسابات: 4 أسماء واختيار واحد",type:"AGO",status:"APPROVED"},
    FIRST: {title:"الدعوة الأولى: النصاب المكتمل",type:"AGO",status:"APPROVED"},
    NO_QUORUM: {title:"الدعوة الأولى: عدم اكتمال النصاب",type:"AGO",status:"APPROVED"},
    SECOND: {title:"الدعوة الثانية: مسدد واحد",type:"AGEx",status:"APPROVED",round:2},
    ZERO: {title:"لا يوجد مصوت مسدد",type:"AGO",status:"APPROVED"},
    ELIGIBLE: {title:"المكتب التنفيذي وغير المسدد والاستثناءات",type:"AGO",status:"APPROVED"},
    LATE: {title:"الحضور المتأخر أثناء التصويت",type:"AGEx",status:"APPROVED"},
    APPEAL: {title:"طعن معلق يقفل الجمعية الانتخابية",type:"AGE",status:"APPROVED"},
    APPEAL_REJECTED: {title:"ترشح مرفوض وطعن مفصول",type:"AGE",status:"PENDING"},
    REVIEW: {title:"محضر ميداني غير معتمد للمفتشية",type:"AGO",status:"HELD"},
    ARCHIVE: {title:"محضر معتمد مؤرشف",type:"AGEx",status:"HELD"},
    POSTPONED: {title:"محضر نقص النصاب وتأجيل للدعوة الثانية",type:"AGO",status:"POSTPONED"},
    FILES: {title:"رفع واسترجاع ملف وفشل الشبكة وإعادة المحاولة",type:"AGO",status:"APPROVED"},
    DEVICE: {title:"تكليف ممثل والتحقق من الجهاز والهوية",type:"AGE",status:"APPROVED"},
    CONFLICT: {title:"تعدد العهدات وتضارب رقم العضوية",type:"AGE",status:"PENDING"},
    CANCELED: {title:"طلب ملغى بتعليل",type:"AGEx",status:"CANCELED"}
  };
  const expected={
    REG:"حفظ التسجيل وظهوره بعد المزامنة",AGO:"مراجعة المنخرطين والمدعوين واستدراك أي نقص قبل التصويت على البنود",AGEX:"مراجعة البنود الاستثنائية على حدة",
    AGE:"انتخاب رئيس وثلاثة أعضاء",TIE:"تحديد المتعادلين وإعادة الاقتراع عند الحاجة",AUDITOR:"اختيار محافظ واحد من أربعة",
    FIRST:"السماح بالتصويت عند بلوغ الحد",NO_QUORUM:"توثيق عدم النصاب دون فتح الاقتراع",SECOND:"اختبار الدعوة الثانية بمسدد مؤهل واحد",
    ZERO:"منع التصويت عند انعدام المؤهلين",ELIGIBLE:"تطبيق أهلية كل بند",LATE:"تسجيل وقت الوصول وعدم فتح البنود المغلقة",
    APPEAL:"يبقى الاقتراع مقفلاً حتى الفصل",APPEAL_REJECTED:"عرض القرار ورفع قفل الطعن",REVIEW:"تدقيق المحضر واعتماده وإرسال نسختين",
    ARCHIVE:"عرض المحضر المعتمد والتحقق من التأشيرة",POSTPONED:"مراجعة التأجيل والدعوة الثانية",FILES:"استرداد الملف دون تكراره",
    DEVICE:"رفض فتح الجلسة من جهاز ثانٍ",CONFLICT:"إظهار تعارض العضوية",CANCELED:"عرض التعليل ومنع التكليف"
  };
  function scenario(key,title,result,extra={}){
    CASES[key]={title,type:"AGO",status:"APPROVED",...extra};
    expected[key]=result;
  }
  scenario("INVITES","استدعاءات الأعضاء","مطابقة عنوان كل عضو مع رسالة الاستدعاء");
  scenario("RECEIPTS","وصولات التصويت","وصول رمز كل مصوت إلى عنوانه المميز");
  scenario("DEPART","مغادرة عضو أثناء الجلسة","تسجيل السلوك الفعلي ومراجعة أهلية التصويت");
  scenario("WITHDRAW","انسحاب مترشح","مراجعة أثر الانسحاب على قائمة الاقتراع",{type:"AGE"});
  scenario("PAUSE","تعليق الجلسة ثم استئنافها","التحقق من حفظ حالة الجلسة عند الاستئناف");
  scenario("OFFLINE","انقطاع الشبكة عند الرفع","تسليم تقرير واحد بعد عودة الاتصال");
  scenario("ROUNDTRIP","تكليف جاهز للتجربة الميدانية","فتح التكليف ومزامنة المحضر مع المفتشية");
  scenario("CORRECTION","تصحيح محضر معتمد","بقاء الأصل مع نسخة تصحيح مستقلة",{status:"HELD",history:"ARCHIVE"});
  scenario("EXTRA_PV","محضر استثنائي قيد المراجعة","مطابقة نتائج البنود الاستثنائية",{type:"AGEx",status:"HELD",history:"REVIEW"});
  scenario("UNPAID","عضو غير مسدد","تسجيل الحضور دون التصويت");
  scenario("PRESIDENT_CHECK","رئيس الجمعية","مراجعة أهلية الرئيس حسب إعدادات المكتب");
  scenario("ABSENT","الممثل غير مسجل ضمن الأعضاء","رفض تسجيل حضوره كعضو");
  scenario("AUTO","الممثل فقط","تجربة الملء الكامل بزر المدير");
  scenario("MULTI","رئاسة أكثر من جمعية","ظهور تنبيه تعدد العهدات مع بقاء التكليف");
  scenario("BIO_CANDIDATE","عضو مؤهل للترشح","تقديم طلب الترشح من تطبيق الجمعية",{type:"AGE",status:"PENDING"});
  scenario("BIO_APPEAL","ترشح مرفوض","تقديم طعن من تطبيق الجمعية ومراجعة القفل",{type:"AGE",status:"PENDING"});
  scenario("BIO_RESIGN","استقالة عضو مكتب","تقديم الاستقالة من تطبيق الجمعية",{status:"PENDING"});
  const allCases=Object.keys(CASES);
  const loads=[10,30,50,100,200].map(size=>{
    const key="LOAD_"+size;
    scenario(key,"جمعية من "+size+" أعضاء","مطابقة العدد والصفحات وقياس زمن المزامنة",{size});
    return key;
  });
  const mk=(label,wilayaLimit,cases,description)=>({label,wilayaLimit,cases,description:wilayaLimit+" ولاية — "+description});
  const national=["AGO","APPEAL","REVIEW","ARCHIVE","POSTPONED"];
  const DEMO_MODELS = {
    MODEL_1: mk("أم البواقي: التسجيل والحضور",1,["REG","FIRST","ELIGIBLE"],"تسجيل الجمعيات والممثلين والأعضاء وأهلية الحضور"),
    MODEL_2: mk("الجمعيات العامة العادية والاستثنائية",1,["REG","AGO","AGEX","AUDITOR","REVIEW"],"طلبات وبنود واستدعاءات ومحاضر"),
    MODEL_3: mk("الطعون والترشيحات وتضارب العهدات",10,["AGE","APPEAL","APPEAL_REJECTED","CONFLICT","REVIEW"],"ولايات متنوعة وقبول ورفض الطعون وتعدد العهدات"),
    MODEL_4: mk("رقابة ثلاثين ولاية",30,["AGO","AGEX","AGE","FIRST","SECOND","POSTPONED","REVIEW","ARCHIVE","CANCELED"],"لوحات المؤشرات والمقارنة بين الولايات"),
    MODEL_5: mk("النموذج الوطني 69 ولاية",69,["REG","AGO","AGEX","AGE","APPEAL","CONFLICT","POSTPONED","REVIEW","ARCHIVE","CANCELED"],"تغطية كاملة للإدارة المركزية والوزير مع تنوع المؤشرات والحالات"),
    MODEL_6: mk("الانتخابات والتعادل",10,["AGE","TIE","APPEAL_REJECTED"],"الرئاسة والمكتب وعدد المقاعد وإعادة الاقتراع"),
    MODEL_7: mk("انتخاب محافظ الحسابات",10,["AUDITOR","AGO","AGEX"],"أربعة أسماء واختيار واحد والتعادل"),
    MODEL_8: mk("النصاب والدعوتان",10,["FIRST","NO_QUORUM","SECOND","ZERO","POSTPONED"],"حضور كاف وغير كاف وصفر مسدد"),
    MODEL_9: mk("أهلية التصويت والحضور المتأخر",10,["ELIGIBLE","LATE","AGO","AGEX","SECOND"],"استثناء المكتب حسب النوع والبند والمتأخرون"),
    MODEL_10: mk("الرقابة والمحاضر والملفات",10,["REVIEW","ARCHIVE","FILES","AGO","CANCELED"],"تدقيق المفتشية والاعتماد والمرفقات والإشعارات"),
    MODEL_11: mk("المزامنة والعمل دون إنترنت",10,["FILES","LATE","SECOND","REVIEW"],"اختبار الانقطاع والاسترجاع والتكرار من الأجهزة"),
    MODEL_12: mk("الصلاحيات والهوية ونطاق الولاية",30,["REG","DEVICE","CONFLICT","APPEAL","FILES"],"الأدوار والحدود الجغرافية والربط بجهاز واحد"),
    MODEL_13: mk("المحاكاة الشاملة لدورة حياة الجمعية",69,allCases,"جميع السيناريوهات من الطلب إلى التدقيق والرقابة الوطنية"),
    MODEL_14: mk("المراسلات والبريد الإلكتروني",1,["REG","DEVICE","INVITES","RECEIPTS","APPEAL_REJECTED","REVIEW","FILES"],"الاستدعاءات والوصولات ونسخ المحضر"),
    MODEL_15: mk("الحالات الاستثنائية أثناء الجلسة",1,["LATE","DEPART","NO_QUORUM","TIE","WITHDRAW","PAUSE","OFFLINE","DEVICE"],"سيناريوهات تُختبر يدويًا وفق القواعد الحالية"),
    MODEL_16: mk("التكامل بين المنصة والتطبيقين",1,["ROUNDTRIP","UNPAID","PRESIDENT_CHECK","ELIGIBLE","LATE","SECOND","BIO_CANDIDATE","BIO_APPEAL","BIO_RESIGN","ABSENT","AUTO","MULTI","REG","AGO","AGE","REVIEW","ARCHIVE"],"دورة كاملة وتكليف جاهز للاختبار السريع"),
    MODEL_17: mk("المحاضر والتصحيح والأرشفة",1,["REVIEW","EXTRA_PV","POSTPONED","ARCHIVE","CORRECTION","AGE"],"التدقيق والتصحيح والطباعة"),
    MODEL_18: mk("العرض الوطني الموسع والأداء",69,[...loads,...national],"ملفات وترشحات وطعون ومحاضر وأرشيف في كل ولاية، مع سجلات من 10 إلى 200 عضو في أم البواقي")
  };

  function regionalCases(id,model,wi){
    if(!wi)return model.cases;
    if(id==="MODEL_18")return national;
    if(id==="MODEL_5")return ["APPEAL",wi%2?"REVIEW":"ARCHIVE",["AGO","AGEX","POSTPONED","AGE","CANCELED"][wi%5]];
    const count=id==="MODEL_3"?4:id==="MODEL_4"?5:3;
    return Array.from({length:Math.min(count,model.cases.length)},(_,j)=>model.cases[(wi*count+j)%model.cases.length]);
  }
  for(const [id,m] of Object.entries(DEMO_MODELS)){
    m.clubCount=Array.from({length:m.wilayaLimit},(_,wi)=>regionalCases(id,m,wi).length).reduce((a,b)=>a+b,0);
    m.option=id.slice(6)+" · "+m.label+" ("+m.wilayaLimit+" ولاية، "+m.clubCount+" جمعية)";
  }
  const pad=n=>String(n).padStart(2,"0");
  // Only generated demo records use these defaults. Never redirect registered mail.
  const demoDefaults=Object.freeze({
    association:"champdetirainmlila@gmail.com",
    rep:"billallouaar81@gmail.com",
    member:"popip0001000@gmail.com"
  });
  function demoMailbox(key,mail){
    const value=String(mail?.[key]||"").trim();
    return value && !/\.invalid$/i.test(value) ? value : demoDefaults[key];
  }
  function demoEmail(kind,w,index,modelId,mail){
    if(kind==="association" || kind==="rep")return demoMailbox(kind,mail);
    if(["member","candidate","appeal"].includes(kind)){
      const tag=[modelId.slice(6),w,kind[0],index].join("-").toLowerCase().replace(/[^a-z0-9-]/g,"");
      return demoMailbox("member",mail).replace(/(\+[^@]*)?@/,"+"+tag+"@");
    }
    return DEFAULT_CENTRAL_EMAIL;
  }

  function buildDemoModel(modelId,mail) {
    const model=DEMO_MODELS[modelId]||DEMO_MODELS.MODEL_1;
    const labels=[...(window.AT_CONST?.DZ_WILAYAS_58||[]),...(window.AT_CONST?.DZ_WILAYAS_EXTENDED||[])];
    const byCode=new Map(labels.map(label=>[String(label).slice(0,2),String(label).slice(3)]));
    const spread=["04","16","25","31","19","23","05","06","13","30","12","11","01","47","08","39","22","02","15","17","18","26","36","40","49","50","55","56","59","69"];
    const wilayas=[...new Set([...spread,...byCode.keys()])].filter(w=>byCode.has(w)).slice(0,model.wilayaLimit).map(w=>[w,byCode.get(w)]);
    if(!wilayas.length)wilayas.push(["04","أم البواقي"]);
    const S={accounts:[
      {username:"admin",code:"ADMIN-2026",role:"ADMIN-ALL",wilaya:"00",name:"الاختبار الشامل"},
      {username:"MJS-MINISTER",code:"MIN-2026-9999",role:"MJS-MINISTER",wilaya:"00",name:"رقابة وطنية"},
      {username:"MJS-ADMIN",code:"MJS-2026-1111",role:"MJS-ADMIN",wilaya:"00",name:"الإدارة المركزية"}
    ],entities:[],directorates:[],associations:[],dossiers:[],candidates:[],appeals:[],results:[],archive:[],representatives:[],inboxAttachments:[],files:[],notifications:[],auditLogs:[],pendingQueue:[],settings:buildDefaultSettings(),permissions:window.AT_PERMS?.cloneDefaults?.()||{},
     meta:{rev:1,updatedAt:new Date().toISOString(),originDevice:"demo-model",projectId:DEFAULT_FB_PROJECT_ID,databaseURL:DEFAULT_FB_DB_URL,demoModel:modelId,demoModelLabel:model.label},
     sessionDirty:{clubs:[],dossiers:[],governance:false,files:false,archive:false,audit:false,count:0,deletedClubs:[],wilayas:[]}};
    const safeEmail=(s,w,n)=>demoEmail(s,w,n,modelId,mail);
    const addEntity=(type,w,label,code)=>{const id="ENT-"+type+"-"+modelId+"-"+w,username=({DIRECTORATE:"DIR",BUREAU:"DJS",INSPECTION:"INS"}[type]||type)+"-"+modelId+"-"+w,role=window.AT_CONST?.ENTITY_TYPES?.[type]?.role||type;
      S.entities.push({id,type,wilaya:w,name:label,email:safeEmail(type.toLowerCase(),w,1),username,code,active:true,createdAt:today()});
      S.accounts.push({username,code,role,wilaya:w,name:label,entityId:id});};
    function historical(d,key){
      const nonQuorum=key==="POSTPONED",accredited=key==="ARCHIVE",paid=d.members.filter(m=>m.paid&&m.category!=="NON_VOTING").length;
      const quorum=Math.max(1,Math.ceil(paid*2/3)),signed=d.members.map((m,i)=>({...m,num:String(i+1),idNumber:m.nin,memberId:"M-"+(i+1),signed:nonQuorum?i===0:true,lateArrival:false}));
      const present=signed.filter(m=>m.signed&&m.paid&&m.category!=="NON_VOTING").length;
      const eligible=signed.filter(m=>m.signed&&m.paid&&m.category==="GENERAL").length;
      const voteItems=nonQuorum?[]:d.agenda.map(title=>({title,yes:eligible,no:0,abstain:0,eligibleVoterCount:eligible,executiveAllowed:false}));
      const report={id:"PV-"+d.id,dossierId:d.id,documentKind:nonQuorum?"NO_QUORUM":"PV",wilaya:d.wilaya,assocId:d.assocId,assocName:d.assocName,type:d.type,convocationRound:1,rulesVersion:"ATDZ-2026-12-16-Q3",source:"MODEL",accredited,approvalStatus:accredited?"APPROVED":"PENDING",
       heldAt:d.submittedAt,place:d.place,repId:d.repId,repName:d.repName,fiscalYear:d.submittedAt.slice(0,4),startTime:d.time,endTime:"18:00",quorumMet:!nonQuorum,quorumRequired:quorum,presentCount:present,openingPresentCount:present,totalVotingCount:paid,
       execPresentCount:signed.filter(m=>m.signed&&m.paid&&m.category==="EXECUTIVE").length,generalPresentCount:eligible,presentUnpaidCount:signed.filter(m=>m.signed&&!m.paid&&m.category!=="NON_VOTING").length,presentNonVotingCount:signed.filter(m=>m.signed&&m.category==="NON_VOTING").length,
       attendanceSheet:signed,totalMemberCount:signed.filter(m=>m.category!=="NON_VOTING").length,
       officialAttendees:nonQuorum?[]:[{name:"رسمي/"+d.wilaya+"/01",role:"محضر قضائي"}],agenda:nonQuorum?[]:d.agenda,voteItems,electionResults:[],outcome:nonQuorum?"NO_QUORUM":"APPROVED_BY_MAJORITY",summary:"محضر تجريبي",paperDocumentsConfirmed:accredited,visaDate:accredited?d.submittedAt:"",checkedDocs:[],attachments:[],extraFiles:[],inspectionVisa:accredited?"INS-"+d.wilaya+"-MODEL-"+d.id.slice(-2):"",accreditedAt:accredited?d.submittedAt:"",issuerRole:accredited?"المفتشية الولائية":"",reason:nonQuorum?"لم يكتمل النصاب القانوني":""};
      if(nonQuorum){let second=new Date(d.submittedAt+"T12:00:00Z");second.setUTCDate(second.getUTCDate()+8);d.secondConvocationDate=second.toISOString().slice(0,10);d.outcome="NO_QUORUM";d.noQuorumReportId=report.id;d.postponedReason=report.reason;report.secondConvocationDate=d.secondConvocationDate;}
      S.results.push(report);
      if(accredited)S.archive.push({...report,id:"ARC-"+d.id,pvId:report.id,cleanedAt:d.submittedAt});
    }
    wilayas.forEach(([w,name],wi)=>{
      S.directorates.push({id:"DIR-"+modelId+"-"+w,wilaya:w,name,email:safeEmail("directorate",w,1)});
      addEntity("DIRECTORATE",w,"مديرية/"+w,"DIR-"+w+"-7777");addEntity("BUREAU",w,"مكتب الجمعيات/"+w,"DJS-"+w+"-8821");addEntity("INSPECTION",w,"مفتشية/"+w,"INS-"+w+"-5555");
      [1,2].forEach(n=>S.representatives.push({source:"MODEL",id:"REP-"+modelId+"-"+w+"-0"+n,fullName:"ممثل/"+w+"/0"+n,email:safeEmail("rep",w,n),wilaya:w,status:n===1?"APPROVED":wi%2?"REJECTED":"PENDING",accessCode:"REP-"+w+"-"+(n===1?"MODEL":"02"),createdAt:today()}));
      // All selected cases in 04, and rotating cases in the remaining wilayas.
      const cases=regionalCases(modelId,model,wi);
      cases.forEach((key,i)=>{
        const c=i+1,cs=CASES[key],tail=String(c).padStart(2,"0"),assocId="ASS-"+modelId+"-"+w+"-"+tail,assocName="ASS/"+w+"/"+tail;
        // Keep the standard test roles at their original indices. Load models
        // specify the size of the register, with one additional invitee per meeting.
        const count=cs.size||9;
        const offices=["رئيس الجمعية","الأمين العام","أمين المال"];
        if(key==="ELIGIBLE" || key==="BIO_RESIGN" || cs.size)
          offices.push(null,null,"نائب الرئيس الأول","نائب الأمين العام","نائب أمين المال","عضو المكتب التنفيذي");
        if(count>9)offices.push("نائب الرئيس الثاني");
        const members=Array.from({length:count},(_,m)=>({
          name:m<3?["رئيس","أمين عام","أمين مال"][m]+"/"+w+"/"+tail:"عضو/"+w+"/"+tail+"/"+pad(m-2),
          nin:"900"+w+tail+String(m+1).padStart(11,"0"),mailId:"MEM-"+assocId+"-"+(m+1),
          email:safeEmail("member",w,tail+"-"+(m+1)),category:offices[m]?"EXECUTIVE":"GENERAL",
          position:offices[m]||"عضو جمعية عامة",paid:key==="ZERO"?false:key==="SECOND"?m===3:m!==4&&m!==8
        }));
        const club={id:assocId,wilaya:w,name:assocName,level:c%3===0?"رابطة":c%2===0?"ولائية":"بلدية",accreditation:w+"/MODEL/"+modelId+"/"+tail,accessCode:"CLB-"+w+"-"+modelId+"-"+tail,email:safeEmail("association",w,tail),status:key==="CANCELED"?"متوقفة":key==="CONFLICT"&&wi%2?"معاقبة":"نشطة",driveAttachments:[],presidentName:members[0].name,members,modelCase:key};
        S.associations.push(club);
        S.accounts.push({username:"CLB-"+assocId,code:club.accessCode,role:"CLUB",wilaya:w,name:assocName,assocId});
        if(!cs.type)return;
        const id="DOS-"+assocId;
        let agenda=cs.type==="AGE"?["انتخاب رئيس الجمعية","انتخاب أعضاء المكتب التنفيذي"]:cs.type==="AGEx"?["استقالة أعضاء المكتب التنفيذي","سحب الثقة من الرئيس","تعديل القانون الأساسي"]:["التقرير الأدبي","التقرير المالي","قبول الانخراطات","قبول الاستقالات","مبلغ الاشتراك السنوي"];
        if(key==="AUDITOR")agenda=["التقرير المالي","انتخاب محافظ الحسابات"];
        const d={id,wilaya:w,assocId,assocName,type:cs.type,status:cs.status,submittedAt:today(),time:"16:00",place:"قاعة اختبار/"+w+"/"+tail,members,repId:"REP-"+modelId+"-"+w+"-01",repName:"ممثل/"+w+"/01",source:"MODEL",agenda,convocationRound:cs.round||1,initialInviteSent:false,modelCase:key};
        d.members=members.map(m=>({...m}));
        // A pending case for the bureau to restore a missed, already registered member.
        if(key==="AGO" && ["MODEL_13","MODEL_16"].includes(modelId) && d.status==="PENDING")d.members.pop();
        d.members.push({name:"عضو/"+w+"/"+tail+"/"+pad(count-2),position:"ممثل الأنصار",
          category:"NON_VOTING",guestOnly:true,paid:false,mailId:"GUEST-"+assocId+"-1",
          nin:"900"+w+tail+String(count+1).padStart(11,"0"),email:safeEmail("member",w,tail+"-"+(count+1))});
        if(key==="CANCELED")d.cancelReason="إلغاء اصطناعي لاختبار سجل التدقيق";
        if(cs.type==="AGE"){d.executiveSeats=key==="TIE"?2:3;
          const groups=[["PRESIDENT",2],["EXECUTIVE",d.executiveSeats+2]];
          groups.forEach(([g,n])=>Array.from({length:n},(_,j)=>S.candidates.push({id:"CND-"+assocId+"-"+g+"-"+j,wilaya:w,dossierId:id,assocId,assocName,name:"مترشح/"+w+"/"+tail+"/"+pad((g==="PRESIDENT"?0:2)+j+1),nin:"901"+w+tail+String((g==="PRESIDENT"?0:100)+j).padStart(11,"0"),candidateGroup:g,position:g==="PRESIDENT"?"رئيس الجمعية":"عضو المكتب التنفيذي",status:"APPROVED",source:"MODEL",fileId:"",email:safeEmail("candidate",w,tail+"-"+g+"-"+j)})));
          if(key==="BIO_APPEAL"){
            const m=members[3], c=S.candidates.find(x=>x.dossierId===id && x.candidateGroup==="PRESIDENT");
            Object.assign(c,{name:m.name,nin:m.nin,email:m.email,mailId:m.mailId,status:"REJECTED",decisionNote:"وثيقة ناقصة — تجربة"});
          }
          if(["APPEAL","APPEAL_REJECTED","CONFLICT"].includes(key)){
            for(const [j,status] of ["PENDING","REJECTED"].entries())S.candidates.push({id:"CND-"+assocId+"-EXTRA-"+j,wilaya:w,dossierId:id,assocId,assocName,name:"مترشح/"+w+"/"+tail+"/"+pad(d.executiveSeats+5+j),email:safeEmail("candidate",w,tail+"-extra-"+j),candidateGroup:"PRESIDENT",position:"رئيس الجمعية",status,decisionNote:status==="REJECTED"?"وثيقة ناقصة — تجربة":"",source:"MODEL",fileId:""});
            S.appeals.push({id:"APP-"+assocId,wilaya:w,dossierId:id,assocId,assocName,appellant:"طاعن اصطناعي/"+tail,email:safeEmail("appeal",w,tail),appealType:"CANDIDACY",position:"رئيس الجمعية",subject:"طعن اصطناعي",status:key==="APPEAL"?"PENDING":"REJECTED",decisionNote:key==="APPEAL"?"":"رفض تجريبي بعد المراجعة",createdAt:today(),source:"MODEL"});
          }
        }
        if(key==="AUDITOR")d.auditorCandidates=Array.from({length:4},(_,j)=>"محافظ/"+w+"/"+tail+"/"+pad(j+1));
        if(["REVIEW","ARCHIVE","POSTPONED"].includes(cs.history||key))historical(d,cs.history||key);
        if(["APPROVED","PENDING"].includes(d.status)){d.submittedAt="";d.time="";}
        S.dossiers.push(d);
      });
    });
    const conflicts=S.dossiers.filter(d=>d.modelCase==="CONFLICT");
    if(conflicts.length){const other=S.dossiers.find(d=>d.id!==conflicts[0].id&&d.wilaya===conflicts[0].wilaya)||S.dossiers.find(d=>d.id!==conflicts[0].id);if(other){other.members[0].nin=conflicts[0].members[0].nin;S.associations.find(a=>a.id===other.assocId).members[0].nin=other.members[0].nin;}}
    return S;
  }

  function buildDefaultSettings() {
    const base = window.AT_PERMS?.DEFAULT_SETTINGS || {};
    return {
      ...base,
      mailMode: base.mailMode || "central",
      syncMode: base.syncMode || "realtime",
      quorumNumerator: base.quorumNumerator || 2,
      quorumDenominator: base.quorumDenominator || 3,
      minVisaLength: base.minVisaLength || 3,
      maxFileKB: base.maxFileKB || 700,
      enforceReasonRequired: base.enforceReasonRequired !== false,
      enforceAgeAppealLock: base.enforceAgeAppealLock !== false,
      enableExtendedWilayas: base.enableExtendedWilayas !== false,
      centralEmail: base.centralEmail || DEFAULT_CENTRAL_EMAIL,
      firebaseProjectId: base.firebaseProjectId || DEFAULT_FB_PROJECT_ID,
      firebaseAuthDomain: base.firebaseAuthDomain || DEFAULT_FB_AUTH_DOMAIN,
      firebaseDatabaseURL: base.firebaseDatabaseURL || DEFAULT_FB_DB_URL
    };
  }

  function build(modelId = "MODEL_1",mail) {
    return buildDemoModel(Object.hasOwn(DEMO_MODELS,modelId)?modelId:"MODEL_1",mail);
  }

  // Restrict cosmetic migration to generated records. Signed minutes and archive remain immutable.
  function cleanDemoNames(s){
    const names=new Map();
    for(const a of s.associations||[]){
      const m=/^ASS-MODEL_\d+-(\d{2})-(\d{2})$/.exec(a.id);
      if(!m||!a.modelCase)continue;
      const short="ASS/"+m[1]+"/"+m[2];
      if(a.name===short+" — "+CASES[a.modelCase]?.title)a.name=short;
      if(a.name===short)names.set(a.id,short);
    }
    for(const rows of [s.accounts,s.dossiers,s.candidates,s.appeals,s.results]){
      for(const row of rows||[]){
        if(row.accredited || row.inspectionVisa)continue;
        const short=names.get(row.assocId);
        if(!short)continue;
        const field=row.role==="CLUB"?"name":"assocName";
        if(row[field]?.startsWith(short+" — "))row[field]=short;
      }
    }
    const groups=new Map();
    for(const c of s.candidates||[]){
      if(c.source!=="MODEL"||!names.has(c.assocId))continue;
      if(!groups.has(c.dossierId))groups.set(c.dossierId,[]);
      groups.get(c.dossierId).push(c);
    }
    for(const rows of groups.values()){
      const rank=c=>c.id.includes("-EXTRA-")?2:c.candidateGroup==="PRESIDENT"?0:1;
      rows.sort((a,b)=>rank(a)-rank(b)||a.id.localeCompare(b.id,"en",{numeric:true}));
      rows.forEach((c,i)=>{
        if(/^مترشح\/\d{2}\/\d{2}\/(PRESIDENT|EXECUTIVE)\/\d+$|^مترشح إضافي\/\d+$/.test(c.name))
          c.name=names.get(c.assocId).replace("ASS/","مترشح/")+"/"+pad(i+1);
      });
    }
    return s;
  }

  // A +tag is still the same inbox. Keep practice membership separate from the real mandate.
  const inbox=value=>String(value||"").trim().toLowerCase().replace(/\+[^@]*@/,"@");
  function practiceEmail(member,rep,model,w,index){
    return inbox(member.email)===inbox(rep.email) ? demoEmail("member",w,index,model) : member.email;
  }

  // Repair generated contacts without rewriting active assignments or signed reports.
  function refreshDemoMail(s,mail,realReps){
    const model=s.meta.demoModelId||s.meta.demoModel;
    if(!Object.hasOwn(DEMO_MODELS,model))return;
    const missing=r=>!String(r.email||"").trim() || /\.invalid\s*$/i.test(r.email);
    const repAddresses=new Set(realReps.map(r=>inbox(r.email)).filter(Boolean));
    const update=(r,kind,w,n)=>{
      if(missing(r))r.email=demoEmail(kind,w,n,model,mail);
    };
    for(const r of s.representatives||[]){
      if(r.id?.startsWith("REP-"+model+"-"))update(r,"rep",r.wilaya,Number(r.id.slice(-2)));
    }
    for(const a of s.associations||[]){
      if(!a.id?.startsWith("ASS-"+model+"-"))continue;
      const w=a.wilaya,tail=a.id.slice(-2);
      update(a,"association",w,tail);
      const roster=new Map(), prefix="MEM-"+a.id+"-";
      const dossiers=s.dossiers.filter(d=>d.assocId===a.id && d.source==="MODEL");
      const practice=new Set(dossiers.map(d=>d.practiceMemberId).filter(Boolean));
      const shared=m=>practice.has(m.mailId) && repAddresses.has(inbox(m.email));
      const repair=m=>missing(m) || shared(m);
      const members=(rows,register)=>Object.values(rows||{}).forEach(m=>{
        const id=m.mailId||"";
        if(id==="GUEST-"+a.id+"-1"){
          update(m,"member",w,tail+"-"+(roster.size+1));
          return;
        }
        if(!id.startsWith(prefix) || !/^\d+$/.test(id.slice(prefix.length)))return;
        // The same person may hold a real assignment and a demo membership.
        if(repair(m)){
          const index=tail+"-"+id.slice(prefix.length);
          m.email=roster.get(id)||demoEmail("member",w,index,model,mail);
          if(shared(m))m.email=demoEmail("member",w,index,model);
        }
        if(register)roster.set(id,m.email);
      });
      members(a.members,true);
      for(const d of dossiers)if(!d.repSession && d.status!=="HELD")members(d.members,false);
      for(const c of s.candidates||[])if(c.assocId===a.id && c.source==="MODEL"){
        if(roster.has(c.mailId) && repair(c))c.email=roster.get(c.mailId);
        else update(c,"candidate",w,tail+"-"+c.id.slice(("CND-"+a.id+"-").length));
      }
      for(const r of s.appeals||[])if(r.assocId===a.id && r.source==="MODEL")update(r,"appeal",w,tail);
    }
  }

  const virtual=r=>r.source==="MODEL" || /^REP-MODEL_\d+-\d{2}-\d+$/.test(r.id);
  const activeRep=r=>r && !virtual(r) && r.status==="APPROVED" && !r.deleted && r.active!==false;
  function practiceReps(s){return s.representatives.filter(r=>activeRep(r)&&r.wilaya==="04"&&r.nin&&r.accessCode);}
  function carryDemoAccounts(prev,next,cloud,mail){
    const reps=new Map(), accounts=new Map(), routes={...prev.settings.demoOfficeRoutes};
    const collect=doc=>{
      for(const r of Object.values(doc.representatives||{})){
        if(!r?.id || virtual(r))continue;
        const old=reps.get(r.id);
        if(old && (old.deleted || old.status==="DELETED"))continue;
        const stamp=x=>x.mailUpdatedAt||x.updatedAt||x.approvedAt||"";
        if(!old || r.deleted || r.status==="DELETED" || stamp(r)>=stamp(old))reps.set(r.id,r);
      }
      for(const a of Object.values(doc.accounts||{}))if(a?.role==="REP")accounts.set(a.entityId,a);
      for(const e of Object.values(doc.entities||{})){
        if(!e?.notificationUpdatedAt)continue;
        const key=e.type+"_"+e.wilaya;
        if(!routes[key]||routes[key].notificationUpdatedAt<e.notificationUpdatedAt)
          routes[key]={notificationEmail:e.notificationEmail||"",notificationUpdatedAt:e.notificationUpdatedAt};
      }
    };
    collect(prev);
    for(const doc of Object.values(cloud))if(doc)collect(doc);
    const keep=[...reps.values()].filter(activeRep);
    refreshDemoMail(next,mail,keep);
    next.representatives=next.representatives.filter(virtual);
    next.accounts=next.accounts.filter(a=>a.role!=="REP" || next.representatives.some(r=>r.id===a.entityId));
    for(const r of keep){
      if(!r.accessCode || next.representatives.some(x=>x.accessCode===r.accessCode || (r.nin && x.nin===r.nin)))
        throw Error("REP_CONFLICT");
      next.representatives.push({...r});
      const a=accounts.get(r.id);
      if(a)next.accounts.push({...a,code:r.accessCode});
    }
    for(const d of next.dossiers){
      if(d.repSession && !next.representatives.some(x=>x.id===d.repId))throw Error("REP_CONFLICT");
    }
    if(Object.keys(routes).length)next.settings.demoOfficeRoutes=routes;
    for(const e of next.entities)Object.assign(e,routes[e.type+"_"+e.wilaya]||{});
    const eligible=keep.filter(r=>r.wilaya==="04" && r.nin);
    return eligible.length===1 ? eligible[0] : null;
  }

  return { build, DEMO_MODELS, CASES, expected, demoMailbox, demoEmail, practiceEmail, cleanDemoNames, practiceReps, carryDemoAccounts };
})();
