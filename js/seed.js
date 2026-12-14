/* ===================== البيانات التجريبية الأولية ===================== */
window.AT_SEED = (() => {
  const DEFAULT_FB_PROJECT_ID = "associatech-dz-djf";
  const DEFAULT_FB_AUTH_DOMAIN = "associatech-dz-djf.firebaseapp.com";
  const DEFAULT_FB_DB_URL = "https://associatech-dz-djf-default-rtdb.europe-west1.firebasedatabase.app/";
  const DEFAULT_CENTRAL_EMAIL = "djaghalifateh@gmail.com";

  const uid = p => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
  const genCode = p => `${p}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const today = () => new Date().toISOString().slice(0, 10);

  const DEMO_MODELS = {
    MODEL_1: { label: "نموذج ولاية أم البواقي المبسط", description: "ولاية واحدة — تسجيل ممثلي المديرية وأعضاء الجمعيات.", wilayaLimit: 1 },
    MODEL_2: { label: "نموذج أم البواقي الموسع للجمعيات العامة", description: "نفس الولاية — سير الجمعيات العامة والاستدعاءات والمحاضر والطعون.", wilayaLimit: 1 },
    MODEL_3: { label: "نموذج العشرة ولايات وتضارب المصالح", description: "10 ولايات — ترشيحات، طعون، حالات AGE وتعدد العهدات.", wilayaLimit: 10 },
    MODEL_4: { label: "نموذج ثلاثين ولاية", description: "30 ولاية — تغطية تشغيلية واسعة مع حالات متدرجة.", wilayaLimit: 30 },
    MODEL_5: { label: "النموذج الوطني الشامل 69 ولاية", description: "كل الولايات — جمعيات وممثلون ومحاضر وترشيحات وطعون.", wilayaLimit: 69 }
  };

  function buildDemoModel(modelId) {
    const model = DEMO_MODELS[modelId] || DEMO_MODELS.MODEL_1;
    const allLabels = Array.from(new Set([
      ...(window.AT_CONST?.DZ_WILAYAS_58 || []),
      ...(window.AT_CONST?.DZ_WILAYAS_EXTENDED || [])
    ]));
    const selectedLabels = allLabels.filter(label => String(label).startsWith("04 "))
      .concat(allLabels.filter(label => !String(label).startsWith("04 ")))
      .slice(0, model.wilayaLimit);
    const wilayas = selectedLabels.map(label => [String(label).slice(0, 2), String(label).slice(3)]);
    if (!wilayas.length) wilayas.push(["04", "أم البواقي"]);
    if (model.wilayaLimit === 1 && wilayas[0][0] !== "04") wilayas.splice(0, wilayas.length, ["04", "أم البواقي"]);

    const S = {
      accounts: [
        { username: "admin", code: "ADMIN-2026", role: "ADMIN-ALL", wilaya: "00", name: "الاختبار الشامل" },
        { username: "MJS-MINISTER", code: "MIN-2026-9999", role: "MJS-MINISTER", wilaya: "00", name: "رقابة وطنية" },
        { username: "MJS-ADMIN", code: "MJS-2026-1111", role: "MJS-ADMIN", wilaya: "00", name: "الإدارة المركزية" }
      ],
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
        originDevice: "demo-model",
        projectId: "associatech-dz-djf",
        databaseURL: "https://associatech-dz-djf-default-rtdb.europe-west1.firebasedatabase.app/",
        demoModel: modelId,
        demoModelLabel: model.label
      },
      sessionDirty: { clubs: false, dossiers: false, governance: false, files: false, archive: false, audit: false, count: 0, deletedClubs: [], wilayas: [] }
    };

    const addEntity = (type, wilaya, name, username, code) => {
      const role = window.AT_CONST?.ENTITY_TYPES?.[type]?.role || type;
      const id = `ENT-${type}-${wilaya}-${modelId}`;
      S.entities.push({ id, type, wilaya, name, email: `model.${modelId.toLowerCase()}.${wilaya}@example.dz`, username, code, active: true, createdAt: today() });
      S.accounts.push({ username, code, role, wilaya, name, entityId: id });
    };

    wilayas.forEach(([w, name], wilayaIndex) => {
      S.directorates.push({ id: `DIR-${modelId}-${w}`, wilaya: w, name, email: `model.${modelId.toLowerCase()}.${w}@example.dz` });
      addEntity("DIRECTORATE", w, `مديرية/${w}`, `DIR-${modelId}-${w}`, `DIR-${w}-7777`);
      addEntity("BUREAU", w, `مكتب الجمعيات/${w}`, `DJS-${modelId}-${w}`, `DJS-${w}-8821`);
      addEntity("INSPECTION", w, `مفتشية/${w}`, `INS-${modelId}-${w}`, `INS-${w}-5555`);

      S.representatives.push({
        id: `REP-${modelId}-${w}-01`,
        fullName: `ممثل/${w}/01`,
        email: `rep.${modelId.toLowerCase()}.${w}@example.dz`,
        wilaya: w,
        status: "APPROVED",
        accessCode: `REP-${w}-MODEL`,
        createdAt: today()
      });
      if (model.wilayaLimit >= 3) {
        S.representatives.push({
          id: `REP-${modelId}-${w}-02`,
          fullName: `ممثل/${w}/02`,
          email: `rep2.${modelId.toLowerCase()}.${w}@example.dz`,
          wilaya: w,
          status: wilayaIndex % 2 ? "PENDING" : "APPROVED",
          accessCode: `REP-${w}-02`,
          createdAt: today()
        });
      }

      const associationCount = modelId === "MODEL_1" ? 2 : modelId === "MODEL_2" ? 3 : modelId === "MODEL_3" ? 4 : modelId === "MODEL_4" ? 5 : 3;
      for (let c = 1; c <= associationCount; c++) {
        const assocId = `ASS-${modelId}-${w}-${String(c).padStart(2, "0")}`;
        const assocName = `ASS/${w}/${String(c).padStart(2, "0")}`;
        const status = c % 5 === 0 ? "معاقبة" : c % 4 === 0 ? "متوقفة" : "نشطة";
        S.associations.push({
          id: assocId,
          wilaya: w,
          name: assocName,
          level: c % 3 === 0 ? "رابطة" : c % 2 === 0 ? "ولائية" : "بلدية",
          accreditation: `${w}/MODEL/${modelId}/${String(c).padStart(2, "0")}`,
          accessCode: `CLB-${w}-${modelId}-${String(c).padStart(2, "0")}`,
          email: `association.${modelId.toLowerCase()}.${w}.${String(c).padStart(2, "0")}@example.dz`,
          status,
          driveAttachments: []
        });

        const memberCount = modelId === "MODEL_1" ? 5 : 8;
        const members = Array.from({ length: memberCount }, (_, i) => ({
          name: `عضو/${assocName}/${String(i + 1).padStart(2, "0")}`,
          nin: `198${w}${String(wilayaIndex + 1).padStart(2, "0")}${String(c).padStart(2, "0")}${String(i + 1).padStart(8, "0")}`.slice(0, 18),
          category: i < 3 ? "EXECUTIVE" : i === memberCount - 1 ? "NON_VOTING" : "GENERAL",
          position: i === 0 ? "رئيس الجمعية" : i === 1 ? "الأمين العام" : i === 2 ? "أمين المال" : i === memberCount - 1 ? "ممثل الأنصار" : "عضو جمعية عامة",
          paid: i !== 4
        }));

        if (modelId !== "MODEL_1") {
          const dossierId = `DOS-${assocId}`;
          const type = c === 1 && modelId !== "MODEL_4" ? "AGE" : c % 2 ? "AGO" : "AGEx";
          const dossierStatus = modelId === "MODEL_2" && c === 1 ? "APPROVED"
            : modelId === "MODEL_3" && c === 2 ? "HELD"
            : modelId === "MODEL_4" && c === 3 ? "POSTPONED"
            : c === 1 && modelId === "MODEL_5" ? "HELD"
            : "PENDING";
          S.dossiers.push({
            id: dossierId,
            wilaya: w,
            assocId,
            assocName,
            type,
            status: dossierStatus,
            submittedAt: `2026-12-${String(5 + c).padStart(2, "0")}`,
            time: "16:00",
            place: `قاعة/${w}/${String(c).padStart(2, "0")}`,
            members,
            repId: `REP-${modelId}-${w}-01`,
            repName: `ممثل/${w}/01`,
            source: "MODEL",
            agenda: type === "AGE" ? ["انتخاب المكتب التنفيذي", "التصديق على الحسابات"] : ["التقرير الأدبي", "التقرير المالي"],
            initialInviteSent: dossierStatus !== "PENDING"
          });
        } else {
          // النموذج المبسط يركّز على التسجيل والأعضاء دون فتح جلسات وهمية متتابعة.
          S.associations.find(a => a.id === assocId).members = members;
        }

        if (model.wilayaLimit >= 3 && c <= 2) {
          const candidateId = `CND-${modelId}-${w}-${String(c).padStart(2, "0")}`;
          const candidateStatus = c === 1 ? "PENDING" : "REJECTED";
          S.candidates.push({
            id: candidateId,
            wilaya: w,
            dossierId: modelId !== "MODEL_1" ? `DOS-${assocId}` : "",
            assocId,
            assocName,
            name: `مترشح/${assocName}/${String(c).padStart(2, "0")}`,
            nin: `198${w}${String(c).padStart(14, "0")}`.slice(0, 18),
            position: c === 1 ? "رئيس الجمعية" : "الأمين العام",
            status: candidateStatus,
            decisionNote: candidateStatus === "REJECTED" ? "نماذج اختبار: ملف ناقص بصيغة التجربة." : "",
            source: "MODEL",
            fileId: ""
          });
        }

        if (model.wilayaLimit >= 10 && c === 1) {
          S.appeals.push({
            id: `APP-${modelId}-${w}-${String(c).padStart(2, "0")}`,
            wilaya: w,
            dossierId: `DOS-${assocId}`,
            assocId,
            assocName,
            appellant: `طاعن/${assocName}/01`,
            nin: `199${w}${String(c).padStart(14, "0")}`.slice(0, 18),
            email: `appeal.${modelId.toLowerCase()}.${w}@example.dz`,
            appealType: "CANDIDACY",
            position: "رئيس الجمعية",
            subject: "طعن تجريبي في ترشح مرفوض لاختبار الإحالة والبت",
            status: "PENDING",
            decisionNote: "",
            createdAt: today(),
            source: "MODEL"
          });
        }
      }
    });

    if (model.wilayaLimit >= 3) {
      const conflictAssoc = S.associations.find(a => a.wilaya === "04") || S.associations[0];
      if (conflictAssoc) {
        const dossier = S.dossiers.find(d => d.assocId === conflictAssoc.id);
        if (dossier && dossier.members?.[0]) dossier.members[0].nin = "19850401000123456";
        S.associations.filter(a => a.wilaya === "04").slice(1).forEach((a, index) => {
          if (!S.dossiers.find(d => d.assocId === a.id)?.members?.[0]) return;
          S.dossiers.find(d => d.assocId === a.id).members[0].nin = "19850401000123456";
        });
      }
    }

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
      bridgeUrl: base.bridgeUrl || "",
      bridgeKey: base.bridgeKey || "ATDZ-2026-SECRET",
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

  return { build, DEMO_MODELS };
})();