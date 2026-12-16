/* ===================== البيانات التجريبية الأولية ===================== */
window.AT_SEED = (() => {
  const DEFAULT_FB_PROJECT_ID = "associatech-dz-djf";
  const DEFAULT_FB_AUTH_DOMAIN = "associatech-dz-djf.firebaseapp.com";
  const DEFAULT_FB_DB_URL = "https://associatech-dz-djf-default-rtdb.europe-west1.firebasedatabase.app/";
  const DEFAULT_CENTRAL_EMAIL = "djaghalifateh@gmail.com";

  const uid = p => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
  const genCode = p => `${p}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const today = () => new Date().toISOString().slice(0, 10);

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
  const allCases=Object.keys(CASES);
  const mk=(label,wilayaLimit,cases,description)=>({label,wilayaLimit,cases,description:wilayaLimit+" ولاية — "+description});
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
    MODEL_13: mk("المحاكاة الشاملة لدورة حياة الجمعية",69,allCases,"جميع السيناريوهات من الطلب إلى التدقيق والرقابة الوطنية")
  };

  function buildDemoModel(modelId) {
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
    const safeEmail=(s,w,n)=>s+"."+modelId.toLowerCase()+"."+w+"."+n+"@example.invalid";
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
       attendanceSheet:signed,agenda:nonQuorum?[]:d.agenda,voteItems,electionResults:[],outcome:nonQuorum?"NO_QUORUM":"APPROVED_BY_MAJORITY",summary:"محضر اصطناعي — "+CASES[key].title,checkedDocs:[],attachments:[],extraFiles:[],inspectionVisa:accredited?"INS-"+d.wilaya+"-MODEL-"+d.id.slice(-2):"",accreditedAt:accredited?d.submittedAt:"",issuerRole:accredited?"المفتشية الولائية":"",reason:nonQuorum?"لم يكتمل النصاب القانوني":""};
      if(nonQuorum){let second=new Date(d.submittedAt+"T12:00:00Z");second.setUTCDate(second.getUTCDate()+8);d.secondConvocationDate=second.toISOString().slice(0,10);d.outcome="NO_QUORUM";d.noQuorumReportId=report.id;d.postponedReason=report.reason;report.secondConvocationDate=d.secondConvocationDate;}
      S.results.push(report);
      if(accredited)S.archive.push({...report,id:"ARC-"+d.id,pvId:report.id,cleanedAt:d.submittedAt});
    }
    wilayas.forEach(([w,name],wi)=>{
      S.directorates.push({id:"DIR-"+modelId+"-"+w,wilaya:w,name,email:safeEmail("directorate",w,1)});
      addEntity("DIRECTORATE",w,"مديرية/"+w,"DIR-"+w+"-7777");addEntity("BUREAU",w,"مكتب الجمعيات/"+w,"DJS-"+w+"-8821");addEntity("INSPECTION",w,"مفتشية/"+w,"INS-"+w+"-5555");
      [1,2].forEach(n=>S.representatives.push({id:"REP-"+modelId+"-"+w+"-0"+n,fullName:"ممثل/"+w+"/0"+n,email:safeEmail("rep",w,n),wilaya:w,status:n===1?"APPROVED":wi%2?"REJECTED":"PENDING",accessCode:"REP-"+w+"-"+(n===1?"MODEL":"02"),createdAt:today()}));
      // All selected cases in 04, and rotating cases in the remaining wilayas.
      const cases=w==="04"?model.cases:Array.from({length:Math.min(3,model.cases.length)},(_,j)=>model.cases[(wi*3+j)%model.cases.length]);
      cases.forEach((key,i)=>{
        const c=i+1,cs=CASES[key],tail=String(c).padStart(2,"0"),assocId="ASS-"+modelId+"-"+w+"-"+tail,assocName="ASS/"+w+"/"+tail+" — "+cs.title;
        const members=Array.from({length:10},(_,m)=>({name:"عضو/"+w+"/"+tail+"/"+(m+1),nin:"900"+w+tail+String(m+1).padStart(11,"0"),mailId:"MEM-"+assocId+"-"+(m+1),email:safeEmail("member",w,tail+"-"+m),category:m<3?"EXECUTIVE":m===9?"NON_VOTING":"GENERAL",position:m===0?"رئيس الجمعية":m===1?"الأمين العام":m===2?"أمين المال":m===9?"ممثل الأنصار":"عضو جمعية عامة",paid:key==="ZERO"?false:key==="SECOND"?m===3:m!==4&&m!==8}));
        const club={id:assocId,wilaya:w,name:assocName,level:c%3===0?"رابطة":c%2===0?"ولائية":"بلدية",accreditation:w+"/MODEL/"+modelId+"/"+tail,accessCode:"CLB-"+w+"-"+modelId+"-"+tail,email:safeEmail("association",w,tail),status:key==="CANCELED"?"متوقفة":key==="CONFLICT"&&wi%2?"معاقبة":"نشطة",driveAttachments:[],members,modelCase:key};
        S.associations.push(club);
        S.accounts.push({username:"CLB-"+assocId,code:club.accessCode,role:"CLUB",wilaya:w,name:assocName,assocId});
        if(!cs.type)return;
        const id="DOS-"+assocId;
        let agenda=cs.type==="AGE"?["انتخاب رئيس الجمعية","انتخاب أعضاء المكتب التنفيذي"]:cs.type==="AGEx"?["استقالة أعضاء المكتب التنفيذي","سحب الثقة من الرئيس","تعديل القانون الأساسي"]:["التقرير الأدبي","التقرير المالي","قبول الانخراطات","قبول الاستقالات","مبلغ الاشتراك السنوي"];
        if(key==="AUDITOR")agenda=["التقرير المالي","انتخاب محافظ الحسابات"];
        const d={id,wilaya:w,assocId,assocName,type:cs.type,status:cs.status,submittedAt:today(),time:"16:00",place:"قاعة اختبار/"+w+"/"+tail,members,repId:"REP-"+modelId+"-"+w+"-01",repName:"ممثل/"+w+"/01",source:"MODEL",agenda,convocationRound:cs.round||1,initialInviteSent:false,modelCase:key};
        if(key==="CANCELED")d.cancelReason="إلغاء اصطناعي لاختبار سجل التدقيق";
        if(cs.type==="AGE"){d.executiveSeats=key==="TIE"?2:3;
          const groups=[["PRESIDENT",2],["EXECUTIVE",d.executiveSeats+2]];
          groups.forEach(([g,n])=>Array.from({length:n},(_,j)=>S.candidates.push({id:"CND-"+assocId+"-"+g+"-"+j,wilaya:w,dossierId:id,assocId,assocName,name:"مترشح/"+w+"/"+tail+"/"+g+"/"+(j+1),nin:"901"+w+tail+String((g==="PRESIDENT"?0:100)+j).padStart(11,"0"),candidateGroup:g,position:g==="PRESIDENT"?"رئيس الجمعية":"عضو المكتب التنفيذي",status:"APPROVED",source:"MODEL",fileId:"",email:safeEmail("candidate",w,tail+"-"+g+"-"+j)})));
          if(["APPEAL","APPEAL_REJECTED","CONFLICT"].includes(key)){
            for(const [j,status] of ["PENDING","REJECTED"].entries())S.candidates.push({id:"CND-"+assocId+"-EXTRA-"+j,wilaya:w,dossierId:id,assocId,assocName,name:"مترشح إضافي/"+j,candidateGroup:"PRESIDENT",position:"رئيس الجمعية",status,decisionNote:status==="REJECTED"?"وثيقة ناقصة — تجربة":"",source:"MODEL",fileId:""});
            S.appeals.push({id:"APP-"+assocId,wilaya:w,dossierId:id,assocId,assocName,appellant:"طاعن اصطناعي/"+tail,email:safeEmail("appeal",w,tail),appealType:"CANDIDACY",position:"رئيس الجمعية",subject:"طعن اصطناعي",status:key==="APPEAL"?"PENDING":"REJECTED",decisionNote:key==="APPEAL"?"":"رفض تجريبي بعد المراجعة",createdAt:today(),source:"MODEL"});
          }
        }
        if(key==="AUDITOR")d.auditorCandidates=Array.from({length:4},(_,j)=>"محافظ حسابات افتراضي "+(j+1));
        if(["REVIEW","ARCHIVE","POSTPONED"].includes(key))historical(d,key);
        S.dossiers.push(d);
      });
    });
    const conflicts=S.dossiers.filter(d=>d.modelCase==="CONFLICT");
    if(conflicts.length){const other=S.dossiers.find(d=>d.id!==conflicts[0].id&&d.wilaya===conflicts[0].wilaya)||S.dossiers.find(d=>d.id!==conflicts[0].id);if(other)other.members[0].nin=conflicts[0].members[0].nin;}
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
      enforceSixDocsLock: base.enforceSixDocsLock !== false,
      enableExtendedWilayas: base.enableExtendedWilayas !== false,
      centralEmail: base.centralEmail || DEFAULT_CENTRAL_EMAIL,
      firebaseProjectId: base.firebaseProjectId || DEFAULT_FB_PROJECT_ID,
      firebaseAuthDomain: base.firebaseAuthDomain || DEFAULT_FB_AUTH_DOMAIN,
      firebaseDatabaseURL: base.firebaseDatabaseURL || DEFAULT_FB_DB_URL
    };
  }

  function build(modelId = "MODEL_1") {
    if (DEMO_MODELS[modelId]) return buildDemoModel(modelId);
    const S = {
      accounts: [],
      entities: [],
      directorates: [],
      associations: [],
      dossiers: [],
      candidates: [],
      appeals: [],
      results: [],
      archive: [],
      representatives: [],
      inboxAttachments: [],
      files: [],
      notifications: [],
      auditLogs: [],
      pendingQueue: [],
      settings: buildDefaultSettings(),
      permissions: window.AT_PERMS?.cloneDefaults ? window.AT_PERMS.cloneDefaults() : {},
      meta: {
        rev: 1,
        updatedAt: new Date().toISOString(),
        originDevice: "local",
        projectId: DEFAULT_FB_PROJECT_ID,
        databaseURL: DEFAULT_FB_DB_URL
      }
    };

    S.accounts.push(
      { username: "admin", code: "ADMIN-2026", role: "ADMIN-ALL", wilaya: "00", name: "الاختبار الشامل (Admin)" },
      { username: "MJS-MINISTER", code: "MIN-2026-9999", role: "MJS-MINISTER", wilaya: "00", name: "وزير الرياضة" },
      { username: "MJS-ADMIN", code: "MJS-2026-1111", role: "MJS-ADMIN", wilaya: "00", name: "الإدارة المركزية لوزارة الرياضة" }
    );

    const addEntity = (type, wilaya, name, email, username, code) => {
      const id = `ENT-${type}-${wilaya}`;
      const role = window.AT_CONST?.ENTITY_TYPES?.[type]?.role || type;
      S.entities.push({ id, type, wilaya, name, email, username, code, active: true, createdAt: today() });
      S.accounts.push({ username, code, role, wilaya, name, entityId: id });
      return id;
    };

    const levels = ["بلدية", "ولائية", "رابطة"];
    const sts = ["نشطة", "نشطة", "نشطة", "متوقفة", "معاقبة"];
    const gaT = ["AGO", "AGEx", "AGE"];
    const gaS = ["HELD", "APPROVED", "PENDING", "POSTPONED"];
    const counts = [5, 4, 3, 3, 3, 3, 3, 3, 3, 2];
    const execTitles = window.AT_CONST?.EXEC_TITLES || ["الرئيس", "الأمين العام", "أمين المال", "عضو تنفيذي", "عضو تنفيذي"];
    const mandatoryAgendaDefaults = window.AT_CONST?.MANDATORY_AGENDA_DEFAULTS || {};
    const mandatorySixDocs = window.AT_CONST?.MANDATORY_SIX_DOCS || [];

    const w58 = Array.isArray(window.AT_CONST?.DZ_WILAYAS_58) ? window.AT_CONST.DZ_WILAYAS_58 : [];
    const wExt = Array.isArray(window.AT_CONST?.DZ_WILAYAS_EXTENDED) ? window.AT_CONST.DZ_WILAYAS_EXTENDED : [];
    const allWilayaLabels = Array.from(new Set([...w58, ...wExt]));
    const seedWilayas = allWilayaLabels.map(label => [label.slice(0, 2), label.slice(3)]);

    seedWilayas.forEach(([w, n], wi) => {
      S.directorates.push({ id: `DIR-${w}`, wilaya: w, name: n, email: `djs.${w}@sports.gov.dz` });
      addEntity("DIRECTORATE", w, `مدير الشباب والرياضة لولاية ${n}`, `djs.${w}@sports.gov.dz`, `DJS-${w}-DIRECTOR`, `DIR-${w}-7777`);
      addEntity("BUREAU", w, `مكتب الجمعيات لولاية ${n}`, `bureau.${w}@sports.gov.dz`, `DJS-${w}-BUREAU`, `DJS-${w}-8821`);
      addEntity("INSPECTION", w, `المفتشية لولاية ${n}`, `inspection.${w}@sports.gov.dz`, `INS-${w}`, `INS-${w}-5555`);

      const associationCount = counts[wi] || (2 + (wi % 3));
      for (let c = 1; c <= associationCount; c++) {
        const nn = String(c).padStart(2, "0");
        const id = `club-${w}-${nn}`;
        const clubName = c === 1 ? `النادي الرياضي الهاوي ${n} 01` : `جمعية شباب ${n} ${nn}`;
        const status = sts[(wi + c) % 5];
        const code = id === "club-04-01" ? "CLB04-DEMO" : genCode(`CLB${w}`);

        S.associations.push({
          id, wilaya: w, name: clubName, level: levels[(wi + c) % 3],
          accreditation: `${w}/2026/${nn}`, accessCode: code,
          email: `${id}@associatech.dz`, status, driveAttachments: []
        });

        // أعضاء متنوعون: مكتب تنفيذي + جمعية عامة + حاضرون دون تصويت (مدرب / طبيب / ممثل الأنصار)
        const members = Array.from({ length: 11 }, (_, i) => {
          if (i < 5) {
            return {
              name: `${clubName} - عضو تنفيذي ${i + 1}`,
              nin: i === 0 && (id === "club-04-01" || id === "club-16-01")
                ? "19850401000123456" // حالة تعدد عهدات تجريبية للرصد
                : `100${w}198${c}0000000${i + 1}`,
              category: "EXECUTIVE",
              position: execTitles[i] || "عضو تنفيذي",
              paid: i < 4
            };
          }
          if (i < 9) {
            return {
              name: `${clubName} - منخرط ${i + 1}`,
              nin: `100${w}199${c}0000000${i + 1}`,
              category: "GENERAL",
              position: "عضو جمعية عامة",
              paid: i < 8
            };
          }
          const nonVotingTitles = ["مدرب", "طبيب الفريق", "ممثل الأنصار"];
          return {
            name: `${clubName} - ${nonVotingTitles[i - 9]}`,
            nin: `100${w}197${c}0000000${i + 1}`,
            category: "NON_VOTING",
            position: nonVotingTitles[i - 9],
            paid: true
          };
        });

        const type = id === "club-04-02" ? "AGE" : gaT[(wi + c) % 3];
        const st = id === "club-04-02" ? "APPROVED" : gaS[(wi + c) % 4];
        const dossierId = `DOS-${id}`;

        const dossierAttachments = [
          { id: `ATT-${id}-REQ`, name: `طلب_عقد_الجمعية_${nn}.pdf`, source: "APP", category: "طلب جمعية عامة", size: 185000, date: "2026-12-01" },
          { id: `ATT-${id}-MOR`, name: `التقرير_الأدبي_${nn}.pdf`, source: "APP", category: "التقرير الأدبي", size: 240000, date: "2026-12-01" },
          { id: `ATT-${id}-FIN`, name: `التقرير_المالي_محافظ_الحسابات_${nn}.pdf`, source: "APP", category: "التقرير المالي", size: 310000, date: "2026-12-01" }
        ];

        const dossierAgenda = [...(mandatoryAgendaDefaults[type] || [])];
        const attendanceSheet = members.map((m, idx) => ({
          num: String(idx + 1).padStart(2, "0"),
          name: m.name,
          position: m.position,
          idNumber: m.nin,
          category: m.category,
          signed: idx < 7
        }));

        const voteItems = dossierAgenda.map((agTitle, agIdx) => ({
          title: agTitle,
          yes: agIdx === 0 ? 7 : 6,
          no: agIdx === 0 ? 0 : 1,
          abstain: 0,
          unanimous: agIdx === 0,
          excludeExecNote: agIdx === 0 ? "(عدم تصويت أعضاء المكتب في الشق الأدبي/المالي عند الاقتضاء)" : ""
        }));

        const voteCodesSheet = Array.from({ length: 7 }, (_, vi) => {
          const code = `VT-${w}${nn}-${String(vi + 1).padStart(2, "0")}${String.fromCharCode(65 + ((wi + c + vi) % 26))}${(vi + 3) % 9}`;
          const choices = {};
          voteItems.forEach((vItem, vIdx) => {
            choices[vItem.title] = (vIdx > 0 && vi === 6) ? "لا" : "نعم";
          });
          return {
            voteCode: code,
            method: type === "AGE" ? "اقتراع سري إلكتروني" : "تصويت إلكتروني بالرمز",
            recordedAt: `16:${String(25 + vi * 3).padStart(2, "0")}:14`,
            choices
          };
        });

        const repNameAuto = (st === "APPROVED" || st === "HELD") ? `ممثل المديرية ${w}` : "";
        const meetingDate = `2026-12-${String(5 + ((wi + c) % 20)).padStart(2, "0")}`;
        const secondDate = new Date(`${meetingDate}T00:00:00`);
        secondDate.setDate(secondDate.getDate() + 8);
        const secondDateText = `${secondDate.getFullYear()}-${String(secondDate.getMonth() + 1).padStart(2, "0")}-${String(secondDate.getDate()).padStart(2, "0")}`;

        S.dossiers.push({
          id: dossierId, wilaya: w, assocId: id, assocName: clubName, type, status: st,
          initialInviteSent: st === "HELD",
          submittedAt: meetingDate,
          time: "16:00",
          place: `دار الشباب - ${n}`,
          agenda: dossierAgenda,
          repId: st === "APPROVED" || st === "HELD" ? `REP-${w}-1` : "",
          repName: repNameAuto,
          attachments: dossierAttachments,
          source: "APP",
          voteItems,
          attendanceSheet,
          voteCodesSheet,
          members,
          ...(st === "POSTPONED" ? {
            outcome: (wi + c) % 2 === 0 ? "NO_QUORUM" : "POSTPONED_OTHER",
            convocationRound: 1,
            secondConvocationDate: (wi + c) % 2 === 0 ? secondDateText : "",
            postponedReason: (wi + c) % 2 === 0 ? "لم يكتمل النصاب القانوني" : "تعذر عقد الجلسة لظرف طارئ"
          } : {})
        });

        if (st === "POSTPONED" && (wi + c) % 2 === 0) {
          const nq = {
            id: `PV-NQ-${id}`, dossierId, documentKind: "NO_QUORUM", wilaya: w, assocId: id,
            assocName: clubName, type, fiscalYear: "2026", accredited: false,
            accreditedAt: "", heldAt: meetingDate,
            place: `دار الشباب - ${n}`, presentCount: 2, totalVotingCount: 8, quorumRequired: 6,
            presentUnpaidCount: 1, presentNonVotingCount: 1, quorumMet: false,
            attendanceSheet: members.map((m, idx) => ({ num: String(idx + 1).padStart(2, "0"), name: m.name, position: m.position, idNumber: m.nin, category: m.category, paid: m.paid, signed: idx < 4 })),
            summary: `محضر إثبات عدم اكتمال النصاب: حضر 2 من المصوتين المسددين، والنصاب المطلوب 6. الجلسة الثانية مبرمجة بتاريخ ${secondDateText} بعد ثمانية أيام.`
          };
          S.dossiers[S.dossiers.length - 1].noQuorumReportId = nq.id;
          S.results.push(nq);
        }

        if (st === "HELD") {
          const isAccredited = c % 2 === 1;
          const heldAtDate = meetingDate;
          const autoVisa = isAccredited ? `INS-${w}-2026-${c}` : "";
          const pv = {
            id: `PV-${id}`, dossierId, wilaya: w, assocId: id, assocName: clubName, type,
            fiscalYear: "2026",
            accredited: isAccredited,
            accreditedAt: isAccredited ? "2026-12-01" : "",
            heldAt: heldAtDate,
            startTime: "16:00",
            endTime: "19:00",
            repName: repNameAuto || `ممثل المديرية ${w}`,
            openingNote: `افتتحت الجلسة من طرف رئيس النادي ${members[0].name} مرحباً بالحضور ومذكراً بجدول الأعمال.`,
            inspectionVisa: autoVisa,
            visaDate: isAccredited ? "2026-12-01" : "",
            inspectionNote: isAccredited ? "تم التحقق من المحضر الوارد من التطبيق والوثائق المرفقة والمسلمة." : "",
            checkedDocs: isAccredited ? mandatorySixDocs.map(d => d.key) : [],
            subscriptionFee: "1500",
            place: `دار الشباب - ${n}`,
            presidentName: members[0].name,
            presidentNin: members[0].nin,
            quorumMet: true,
            presentCount: 7,
            totalVotingCount: 9,
            execPresentCount: 4,
            generalPresentCount: 3,
            quorumRequired: 6,
            votingMethod: type === "AGE" ? "الاقتراع السري" : "التصويت بالرمز الإلكتروني",
            agenda: dossierAgenda,
            voteItems,
            attendanceSheet,
            voteCodesSheet,
            appSubmittedAt: heldAtDate,
            appReport: "محضر ميداني مرفوع عبر تطبيق الممثل: حضر 7 من أصل 8 مصوتين مسددين (النصاب المطلوب 6). تمت المصادقة بالأغلبية المطلقة.",
            attachments: dossierAttachments,
            extraFiles: [],
            summary: `انعقدت الجمعية العامة ${type === "AGE" ? "الانتخابية" : type === "AGEx" ? "الاستثنائية" : "العادية"} لـ ${clubName} بحضور النصاب القانوني.`
          };
          S.results.push(pv);
          if (isAccredited) {
            S.archive.push({
              id: `ARC-${id}`,
              pvId: pv.id,
              dossierId,
              wilaya: w,
              assocId: id,
              assocName: clubName,
              type,
              fiscalYear: pv.fiscalYear,
              heldAt: heldAtDate,
              startTime: pv.startTime,
              endTime: pv.endTime,
              repName: pv.repName,
              openingNote: pv.openingNote,
              accreditedAt: "2026-12-01",
              inspectionVisa: autoVisa,
              visaDate: "2026-12-01",
              presidentName: pv.presidentName,
              presidentNin: pv.presidentNin,
              subscriptionFee: pv.subscriptionFee,
              place: pv.place,
              presentCount: pv.presentCount,
              totalVotingCount: pv.totalVotingCount,
              execPresentCount: pv.execPresentCount,
              generalPresentCount: pv.generalPresentCount,
              quorumRequired: pv.quorumRequired,
              votingMethod: pv.votingMethod,
              agenda: pv.agenda,
              voteItems: pv.voteItems,
              attendanceSheet: pv.attendanceSheet,
              voteCodesSheet: pv.voteCodesSheet,
              summary: pv.summary,
              cleanedAt: "2026-12-01"
            });
          }
        }
      }
    });

    S.candidates.push(
      {
        id: "CND-1", wilaya: "04", dossierId: "DOS-club-04-01", assocId: "club-04-01",
        assocName: "النادي الرياضي الهاوي أم البواقي 01", name: "كريم بن علي",
        nin: "19850401000123456", position: "رئيس الجمعية", status: "APPROVED",
        decisionNote: "ملف كامل ومطابق للشروط", driveUrl: ""
      },
      {
        id: "CND-2", wilaya: "04", dossierId: "DOS-club-04-02", assocId: "club-04-02",
        assocName: "جمعية شباب أم البواقي 02", name: "سمير منصوري",
        nin: "10004198200000004", position: "رئيس الجمعية", status: "REJECTED",
        decisionNote: "نقص في شهادة السوابق العدلية عند الإيداع", driveUrl: ""
      },
      {
        id: "CND-3", wilaya: "16", dossierId: "DOS-club-16-01", assocId: "club-16-01",
        assocName: "النادي الرياضي الهاوي الجزائر 01", name: "رشيد بوزيد",
        nin: "10016198100000003", position: "الأمين العام", status: "PENDING",
        decisionNote: "", driveUrl: ""
      }
    );

    S.appeals.push(
      {
        id: "APP-04-1", wilaya: "04", dossierId: "DOS-club-04-02", assocId: "club-04-02",
        assocName: "جمعية شباب أم البواقي 02", appellant: "سمير منصوري",
        nin: "10004198200000004", email: "samir.mansouri@associatech.dz",
        appealType: "CANDIDACY", position: "رئيس الجمعية",
        subject: "طعن في رفض الترشح لرئاسة الجمعية مع إرفاق الوثيقة المستكملة",
        status: "PENDING", decisionNote: "", createdAt: today()
      },
      {
        id: "APP-25-1", wilaya: "25", dossierId: "DOS-club-25-01", assocId: "club-25-01",
        assocName: "النادي الرياضي الهاوي قسنطينة 01", appellant: "فريد بوعلام",
        nin: "10025198100000002", email: "farid.25@associatech.dz",
        appealType: "MEMBERSHIP", position: "عضو جمعية عامة",
        subject: "اعتراض على عدم إدراج العضو في قائمة المنخرطين رغم تسديد الاشتراك",
        status: "ACCEPTED", decisionNote: "تم التحقق من وصل التسديد وإدراج المعني في قائمة الجمعية العامة", createdAt: today()
      }
    );

    S.associations.forEach((assoc, index) => {
      if (index % 6 !== 0) return;
      const dossier = S.dossiers.filter(d => d.assocId === assoc.id).slice(-1)[0];
      const status = ["PENDING", "APPROVED", "REJECTED"][index % 3];
      S.candidates.push({
        id: `CND-DEMO-${assoc.wilaya}-${index + 1}`, wilaya: assoc.wilaya, dossierId: dossier?.id || "", assocId: assoc.id,
        assocName: assoc.name, name: `مترشح تجريبي ${index + 1}`, nin: `198${assoc.wilaya}${String(index + 1).padStart(11, "0")}`,
        position: index % 2 ? "الأمين العام" : "رئيس الجمعية", status, decisionNote: status === "PENDING" ? "" : "سجل تجريبي لاختبار الحالات", driveUrl: ""
      });
      if (index % 12 === 0) {
        const appealStatus = ["PENDING", "ACCEPTED", "REJECTED"][Math.floor(index / 12) % 3];
        S.appeals.push({
          id: `APP-DEMO-${assoc.wilaya}-${index + 1}`, wilaya: assoc.wilaya, dossierId: dossier?.id || "", assocId: assoc.id,
          assocName: assoc.name, appellant: `طاعن تجريبي ${index + 1}`, nin: `199${assoc.wilaya}${String(index + 1).padStart(11, "0")}`,
          email: `appeal.${assoc.wilaya}.${index + 1}@sports.gov.dz`, appealType: "CANDIDACY", position: "رئيس الجمعية",
          subject: "طعن تجريبي لاختبار دورة الترشيحات والطعون", status: appealStatus,
          decisionNote: appealStatus === "PENDING" ? "" : "قرار تجريبي", createdAt: today()
        });
      }
    });

    S.representatives.push(
      ...seedWilayas.map(([w, name], wi) => ({
        id: `REP-${w}-1`, wilaya: w, fullName: `ممثل المديرية لولاية ${name}`,
        nin: `199${w}${String(wi + 1).padStart(11, "0")}`, grade: wi % 2 ? "مفتش رئيسي" : "مفتش شباب ورياضة",
        email: `rep.${w}@sports.gov.dz`, address: `مديرية الشباب والرياضة — ولاية ${name}`,
        status: "APPROVED", accessCode: `REP-${w}-${String(wi + 1).padStart(2, "0")}`,
        proposalReason: "", proposedAt: ""
      }))
    );

    // ضمان وجود مفتشية مستقلة لكل ولاية
    seedWilayas.forEach(([code, name]) => {
      if (!S.entities.some(e => e.type === "INSPECTION" && e.wilaya === code)) {
        addEntity("INSPECTION", code, `المفتشية لولاية ${name}`, `inspection.${code}@sports.gov.dz`, `INS-${code}`, `INS-${code}-5555`);
      }
    });

    S.auditLogs.push(
      { id: uid("AUD"), timestamp: "2026-12-01 10:15", wilaya: "04", actor: "مكتب الجمعيات - أم البواقي", action: "رفض ترشح", details: "سمير منصوري: نقص في شهادة السوابق العدلية", sensitive: true },
      { id: uid("AUD"), timestamp: "2026-12-01 11:00", wilaya: "04", actor: "المفتشية لولاية أم البواقي", action: "اعتماد المفتشية بعد المراقبة", details: "النادي الرياضي الهاوي أم البواقي 01 — INS-04-2026-1", sensitive: false }
    );

    return S;
  }

  return { build, DEMO_MODELS, CASES };
})();