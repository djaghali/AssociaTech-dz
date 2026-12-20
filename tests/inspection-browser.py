from pathlib import Path
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
import os

# Run at the repository root with Python Playwright and Chromium.
# Network requests are intercepted, including the Google and Firebase endpoints.

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"),args=['--no-sandbox'])
    page=browser.new_page(viewport={"width":1440,"height":1050}, locale='ar-DZ')
    errors=[]
    page.on('pageerror',lambda e:(errors.append(str(e)),print('ERROR',e)))
    page.set_default_timeout(4500)
    requests=[]
    def serve(route):
        url=urlsplit(route.request.url)
        if url.hostname=="demo.invalid":
            path=Path(url.path[1:] or "index.html")
            if path.is_file():return route.fulfill(path=path)
        if route.request.method=="POST":
            data=route.request.post_data_json
            if data.get('action')=='memberLabelKey':
                return route.fulfill(json={"ok":True,"key":"AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE="},headers={"access-control-allow-origin":"*"})
            requests.append(data)
            return route.fulfill(json={"ok":True,"mode":"demo","associations":225,"assemblies":215,"confirmed":True,"id":"DRIVE-TEST"},headers={"access-control-allow-origin":"*"})
        route.abort()
    page.route('**/*',serve)
    page.goto('https://demo.invalid/')
    ev=page.evaluate
    ev('''() => { window.state=AT_STATE.normalize(AT_SEED.build("MODEL_13"));
        window.account = role=>state.accounts.find(a=>a.role===role && ["00","04"].includes(a.wilaya));
        window.goAs = role=>{window.currentUser=account(role); App.go("overview")};
        window.localRows = key => state[key].filter(x=>x.wilaya==="04");
        window.savedSettings=JSON.stringify(state.settings); window.savedPerms=JSON.stringify(state.permissions);
    }''')
    gate=os.getenv("AT_GATE_CODE")
    assert gate,"Set AT_GATE_CODE to the current preview code."
    page.fill('#entryCode',gate)
    page.fill('#loginPass',ev('account("INSPECTION").code'))
    page.click('#loginForm button')
    page.wait_for_function("document.querySelector('#nationalShares')?.textContent.includes('225')")
    assert 'ملغاة' in page.inner_text('#mainContent') and '9.3٪' in page.inner_text('#nationalShares')
    for role in ['INSPECTION','DJS-BUREAU']:
        ev('r=>goAs(r)',role)
        ev('AT_FLOWS.sendNotice()')
        assert page.locator('select#noticeCategory').count()==0
        assert page.is_visible('#noticeSearch')
        assert page.locator('#noticeAssociationPicker input[type=checkbox]').count()>1
        page.locator('#noticeAssociationPicker input[type=checkbox]').first.check()
        assert not page.inner_text('#noticeAssociationSelectionCount').startswith('0 ')
        assert ';' in page.input_value('#noticeEmails')
        page.select_option('#noticeAssociationDelivery','MEMBERS')
        assert page.is_visible('#noticeEntityPickerGroup')
        assert not page.inner_text('#noticeAssociationSelectionCount').startswith('0 ')
        page.locator('#noticeRecipients input[type=checkbox]').first.check()
        assert ev('document.querySelector("#noticeEmails").value.length>0')
        page.click('#modal .modal-close')
    ev('goAs("ADMIN-ALL"); AT_FLOWS.sendNotice()')
    assert page.locator('select#noticeCategory').count()==1
    page.click('#modal .modal-close')
    ev('state.archive.push({...localRows("archive")[0], id:"ARC-NODATE", accreditedAt:"", inspectionVisa:"TEST"})')
    for role in ['INSPECTION','DJS-BUREAU','DJS-DIRECTOR']:
        ev('r=>goAs(r)',role)
        assert page.locator('.stat-ring').count()==8
        assert ev('document.querySelectorAll(".stat-counts b")[3].textContent == localRows("archive").length-1')
        assert page.locator('#mainContent table,#mainContent button').count()==0
        assert page.locator('#nationalShares').inner_text().count('225')==1
        assert ev('document.querySelectorAll(".stat-counts b")[1].textContent == localRows("dossiers").length')
    page.set_viewport_size({"width":390,"height":850})
    page.wait_for_timeout(180)
    assert ev('document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".stat-slice")].every(e=>e.scrollWidth<=e.clientWidth)')
    page.set_viewport_size({"width":1440,"height":1050})
    for role in ['DJS-DIRECTOR','MJS-ADMIN','MJS-MINISTER','ADMIN-ALL','DJS-BUREAU','INSPECTION']:
        ev('r=>goAs(r)',role)
        if role in ['MJS-ADMIN','MJS-MINISTER','ADMIN-ALL']:assert page.locator('#c1').count()==1
        for page_id in ['assemblies','files','candidacies','audit','archive']:
            ev('id=>App.go(id)',page_id)
        assert (page.locator('#mainContent').get_by_text('محضر تصحيحي',exact=True).count()>0)==(role=='INSPECTION'),role
        if role!='INSPECTION':
            ev('AT_FLOWS.openCorrection(localRows("archive")[0].id)')
            assert page.locator('#pvCorrection').count()==0
        if role=='MJS-ADMIN':ev('App.go("settings")')
    ev("""() => {
      goAs("DJS-BUREAU");
      const pending=state.dossiers.find(x=>x.status==="PENDING");
      if(pending)AT_FLOWS.viewDossier(pending.id);
    }""")
    assert page.locator('body').get_by_text('المزيد من الإجراءات', exact=True).count()>0
    assert page.locator('body').get_by_text('اعتماد الطلب وتعيين الممثل', exact=True).count()>0
    assert page.locator('body').get_by_text('إلغاء الطلب بتعليل', exact=True).count()>0
    ev('UI.closeModal()')
    ev("""() => {
      goAs("DJS-BUREAU");
      const approved=state.dossiers.find(x=>x.status==="APPROVED");
      if(approved)AT_FLOWS.viewDossier(approved.id);
    }""")
    assert page.locator('body').get_by_text('تأكيد الموعد', exact=True).count()>0
    assert page.locator('body').get_by_text('المزيد من الإجراءات', exact=True).count()>0
    ev('UI.closeModal()')
    ev("""() => {
      state.candidates.push(
        ...["PENDING","REJECTED","APPROVED"].flatMap((status,group)=>[
          {id:"ORDER-"+group+"-2",wilaya:"04",assocId:"ORDER-2",assocName:"02 جمعية اختبار",name:"مرشح ب",nin:"1",position:"عضو",status},
          {id:"ORDER-"+group+"-1",wilaya:"04",assocId:"ORDER-1",assocName:"01 جمعية اختبار",name:"مرشح أ",nin:"2",position:"رئيس",status}
        ])
      );
      state.appeals.push(
        {id:"ORDER-APPEAL-PENDING",wilaya:"04",assocId:"ORDER-1",assocName:"01 جمعية اختبار",appellant:"طاعن",nin:"3",subject:"طعن قيد الدراسة",status:"PENDING"},
        {id:"ORDER-APPEAL-REJECTED",wilaya:"04",assocId:"ORDER-2",assocName:"02 جمعية اختبار",appellant:"طاعن نهائي",nin:"4",subject:"طعن مرفوض",status:"REJECTED"}
      );
      goAs("DJS-BUREAU");App.go("candidacies");
    }""")
    assert ev("""() => {
      const titles=[...document.querySelectorAll("#mainContent > .panel > h3")].map(x=>x.textContent);
      const candidacy=titles.filter(x=>x.startsWith("ملفات الترشح —"));
      const appealTitles=[...document.querySelectorAll("#mainContent .panel h3")].map(x=>x.textContent);
      const firstRows=[...document.querySelectorAll("#mainContent > .panel")].slice(0,3).map(panel=>
        [...panel.querySelectorAll("tbody tr")].map(row=>row.children[3].textContent));
      return candidacy[0].includes("قيد الانتظار") && candidacy[1].includes("مرفوض") &&
        candidacy[2].includes("مقبول") && firstRows.every(rows=>rows.join("|")==="01 جمعية اختبار|02 جمعية اختبار") &&
        appealTitles.some(x=>x.includes("الطعون قيد الانتظار")) &&
        appealTitles.some(x=>x.includes("الطعون المرفوضة نهائياً"));
    }""")
    ev("""() => {
      state.candidates=state.candidates.filter(x=>!x.id.startsWith("ORDER-"));
      state.appeals=state.appeals.filter(x=>!x.id.startsWith("ORDER-"));
    }""")
    assert 'دون تاريخ اعتماد' in page.inner_text('#mainContent')
    ev('AT_FLOWS.openCorrection("ARC-NODATE")')
    assert page.locator('#pvCorrection').count()==0
    ev('AT_FLOWS.openCorrection(state.archive.find(x=>x.wilaya!=="04").id)')
    assert page.locator('#pvCorrection').count()==0
    ev('''() => { window.FB={ref:()=>({}),update:async(ref,updates)=>window.writes.push(updates)};window.writes=[];
      window.pv=localRows("results").find(r=>!r.accredited&&r.documentKind!=="NO_QUORUM");
      pv.extraFiles=[{id:"LEGACY-INSPECTION-ATTACHMENT",name:"نسخة رقمية قديمة"}];
      pv.voteCodesSheet=[{voteCode:"VT-1A2B-3C4D-5E6F-7890",choices:{"A-1":"تقرير — نعم","A-2":"ميزانية — لا"}}];
      window.pending=state.dossiers.find(x=>x.id===pv.dossierId);
      window.prevType=pending.type; pending.type="AGE";
      state.appeals.push({id:"TEST",assocId:pv.assocId,dossierId:pv.dossierId,status:"PENDING"});
      AT_FLOWS.openInspectionWorkbench(pv.id)
    }''')
    assert page.is_disabled('#inspSubmitBtn')
    ev('AT_FLOWS.confirmAccreditation(pv.id)')
    assert not ev("pv.accredited")
    ev('state.appeals.pop(); pending.type=prevType; App.go("audit"); AT_FLOWS.openInspectionWorkbench(pv.id)')
    assert page.locator('.insp-file').count()==0
    assert page.locator('.insp-reviewed').count()==len(ev('AT_CONST.INSPECTION_ATTACHMENTS'))
    assert page.is_disabled('#inspSubmitBtn')
    page.check('#inspArchiveConfirmed')
    assert not page.is_disabled('#inspSubmitBtn')
    page.click('#inspSubmitBtn')
    page.wait_for_function("pv.accredited && !document.querySelector('#modal.open')")
    assert ev('pv.extraFiles.length===0 && pv.paperDocumentsConfirmed===true')
    assert ev('writes.length && Object.keys(writes[0]).filter(k=>k.includes("archive")).length===1')
    ev('''() => { App.go("archive");window.arc=state.archive.find(x=>x.pvId===pv.id);
        window.n=state.archive.length;window.orig=JSON.stringify(arc);AT_FLOWS.openCorrection(arc.id) }''')
    page.fill('#pvCorrection [name="place"]','المكان المصحح')
    page.click('#pvCorrection button[type=submit]')
    assert not ev('!!arc.corrections')
    page.fill('#pvCorrection [name="reason"]','خطأ مادي')
    page.click('#pvCorrection button[type=submit]')
    page.wait_for_function("!!arc.corrections && !document.querySelector('#modal.open')")
    assert ev('Object.keys(writes.at(-1)).filter(k=>k.includes("archive")).every(k=>k.includes("/corrections/")) && Object.keys(writes.at(-1)).some(k=>k.includes("/corrections/"))')
    assert ev('state.archive.length===n && JSON.stringify({...arc,corrections:undefined})===orig')
    assert requests[-1]['correctionId']==ev('AT_FLOWS.versions(arc)[0].id')
    ev('AT_FLOWS.openCorrection(arc.id)')
    page.fill('#pvCorrection [name=note]', 'ملاحظة ثانية')
    dummy={"name":"proof.txt","mimeType":"text/plain","buffer":b"TEST"}
    page.locator('[name=evidence]').set_input_files(dummy)
    page.click('#pvCorrection button[type=submit]')
    page.wait_for_function("AT_FLOWS.versions(arc).length===2 && !document.querySelector('#modal.open')")
    assert ev('AT_FLOWS.versions(arc)[1].evidence.length===1 && AT_FLOWS.versions(arc)[1].place==="المكان المصحح"')
    ev('AT_FLOWS.viewPV(arc.id,AT_FLOWS.versions(arc)[1].id)')
    assert 'محضر تصحيحي' in page.inner_text('#pv') and 'المكان المصحح' in page.inner_text('#pv')
    page.click('[data-pv-tab=votecodes]')
    page.fill('#pvVoteCodeInput','VT-1A2B-3C4D-5E6F-7890')
    assert 'ميزانية' in page.inner_text('#pvVoteVerifyResult')
    ev('window.print=()=>{}')
    page.emulate_media(media="print")
    ev('AT_FLOWS.printPV("doc")')
    assert page.is_visible('[data-pv-sec=doc]') and not page.is_visible('[data-pv-sec=votecodes]') and not page.is_visible('[data-pv-sec=attendance]')
    assert page.pdf(format='A4').startswith(b'%PDF')
    ev('AT_FLOWS.printPV("codes")')
    assert not page.is_visible('[data-pv-sec=doc]') and page.is_visible('[data-pv-sec=votecodes]') and not page.is_visible('[data-pv-sec=attendance]')
    assert page.pdf(format='A4').startswith(b'%PDF')
    ev('AT_FLOWS.printPV("all")')
    assert page.is_visible('[data-pv-sec=votecodes]') and page.is_visible('[data-pv-sec=attendance]') and not page.is_visible('#pvVoteVerifyResult')
    page.emulate_media(media='screen')
    ev('window.dispatchEvent(new Event("afterprint")); UI.closeModal();AT_FLOWS.viewPV(arc.id)')
    assert 'المكان المصحح' not in page.inner_text('#pv')
    ev('UI.closeModal();window.nq=localRows("results").find(r=>!r.accredited&&r.documentKind==="NO_QUORUM"); AT_FLOWS.openInspectionWorkbench(nq.id)')
    page.locator('.insp-reviewed').nth(3).check()
    page.fill('#inspOtherDocs','وثيقة ورقية إضافية')
    assert page.locator('.insp-file').count()==0
    assert page.is_disabled('#inspSubmitBtn')
    page.check('#inspArchiveConfirmed')
    page.click('#inspSubmitBtn')
    page.wait_for_function("nq.accredited && !document.querySelector('#modal.open')")
    assert ev('nq.checkedDocs.includes(AT_CONST.INSPECTION_ATTACHMENTS[3]) && nq.checkedDocs.includes("وثيقة ورقية إضافية") && nq.extraFiles.length===0')
    assert all(x.get('storageOnly') and not x.get('routeKind') and not x.get('to') for x in requests if x.get('operation')=='upload')
    assert ev('savedSettings===JSON.stringify(state.settings) && savedPerms===JSON.stringify(state.permissions)')
    print('PASS: gateway, six roles, overview, appeal lock, no files, file categories, no-quorum, two corrections, approval/print/annex, mocked transport',len(requests))
    # New request -> bureau -> representative -> inspector -> administrative archive
    ev("""() => {
      goAs('DJS-BUREAU');
      const serials={};
      FB.runTransaction=async (ref,apply)=>{const result=apply(serials[ref]);serials[ref]=result;return {committed:true,snapshot:{val:()=>result}}};
      FB.ref=(db,path)=>path;
      window.testClub=localRows('associations')[0];
      testClub.name="النادي الرياضي الهاوي بسوق نعمان — نموذج تجريبي";
      testClub.accreditation="04/0025";
      window.roster=Array.from({length:19},(_,i)=>({name:i===0?'رئيس النادي التجريبي':'عضو '+i,nin:String(80000+i),category:i<5?'EXECUTIVE':'GENERAL',position:i===0?'رئيس الجمعية':'عضو',paid:i<15}));
      state.dossiers.push({id:"OLDER",assocId:testClub.id,wilaya:'04',members:roster,status:'ARCHIVED'});
      AT_FLOWS.requestGA()
    }""")
    submit='#modalBody form button[type=submit]'
    page.select_option('#f_a',ev("testClub.id"))
    page.fill('#f_year','2025')
    page.select_option('#f_period','H2')
    page.fill('#f_d','2026-03-30')
    page.fill('#f_p','سوق نعمان')
    page.set_input_files('#f_f',dummy)
    page.fill('#f_ag','قبول عضو جديد')
    page.click(submit)
    page.wait_for_function('state.dossiers.at(-1).fiscalPeriod==="H2"')
    ev("window.req=state.dossiers.at(-1);AT_FLOWS.viewDossier(req.id)")
    page.get_by_text("إضافة حاضر وإثبات صفته",exact=True).click()
    assert page.input_value('#f_cat')=="NON_VOTING"
    page.fill('#f_n','الطبيب')
    page.fill('#f_nin','000000000000000001')
    page.fill('#f_cardNumber','ab-001234')
    page.fill('#f_birthDate','2000-02-29')
    page.fill('#f_expiryDate','2030-12-31')
    page.select_option('#f_cat','NON_VOTING')
    page.fill('#f_p','طبيب')
    page.fill('#f_r','صفة رسمية')
    page.click(submit)
    assert page.is_visible('#f_proof') and ev("req.members.length===19")
    page.set_input_files('#f_proof',dummy)
    page.click(submit)
    page.wait_for_function("req.members.length===20")
    assert ev('req.members[19].proofFileId && req.agenda.length===5 && req.assemblyNumber.startsWith("AG/04/")')
    assert ev("req.members[19].nin")=="000xxxxxxxx001"
    assert ev("req.members[19].identityBox.mode")=="FULL"
    assert ev("!('cardNumber' in req.members[19]) && !('birthDate' in req.members[19])")
    assert ev("req.members[19].labelBox && !JSON.stringify(writes.at(-1)).includes('AB001234')")
    import hashlib,base64,json
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    m=ev('req.members[19]');box=m['identityBox'];b64=base64.b64decode
    key=hashlib.pbkdf2_hmac('sha256',b'ATDZ-ID2|000000000000000001|AB001234|2000-02-29',b64(box['salt']),210000,32)
    payload=AESGCM(key).decrypt(b64(box['iv']),b64(box['data']),('ATDZ-BOX2|FULL|'+m['ninTag']).encode())
    assert json.loads(payload)==['000000000000000001','AB001234','2000-02-29','2030-12-31','الطبيب']
    ev('UI.closeModal();void AT_FLOWS.approveGA(req.id)')
    assert page.is_checked('#f_allowUnpaid')
    page.check('#f_review_0')
    page.uncheck('#f_allowUnpaid')
    page.click(submit)
    page.wait_for_function("req.status==='APPROVED'")
    ev('void AT_FLOWS.completeSession(req.id)')
    assert page.is_disabled('#f_attendee_15') and not page.is_disabled('#f_attendee_19')
    for i in [*range(10),19]:page.check(f'#f_attendee_{i}')
    for i in range(5):page.fill(f'#f_vote_yes_{i}','5')
    page.fill('#f_vote_yes_2','4')
    page.fill('#f_vote_abstain_2','1')
    page.fill('#f_fee_3','100')
    page.fill('#f_openedBy','السيد أمين منصوري، الأمين العام')
    page.fill('#f_endTime','12:00')
    page.check('#f_carried_0')
    page.fill('#f_summary','معلومة داخلية تخص الممثل')
    page.click(submit)
    page.wait_for_function("req.status==='HELD'")
    ev("goAs('INSPECTION');window.newReport=state.results.at(-1);AT_FLOWS.openInspectionWorkbench(newReport.id)")
    assert ev("newReport.totalVotingCount===15 && newReport.presentCount===10 && newReport.quorumRequired===10 && newReport.presentNonVotingCount===1 && newReport.voteItems[0].eligibleVoterCount===5")
    page.check('.insp-reviewed >> nth=1')
    page.fill('#inspOtherDocs','عقد رسمي')
    page.check('#inspArchiveConfirmed')
    page.click('#inspSubmitBtn')
    page.wait_for_function("newReport.accredited && !document.querySelector('#modal.open')")
    ev('window.newArc=state.archive.find(a=>a.pvId===newReport.id); AT_FLOWS.viewPV(newArc.id)')
    assert ev(r'/^INS\/04\/\d{4}\/\d{4}$/.test(newArc.inspectionVisa) && newArc.qrPayload===AT_UTILS.buildPvQrText(newArc) && newArc.qrPayload.split("\n").length===8')
    assert ev('newArc.checkedDocs.length===2 && newArc.carriedDocs.length===1 && newArc.requestAttachments.length===2 && newArc.bureauReviewedDocs.length===1')
    assert page.locator('[data-pv-sec=doc] .pv-qr-box svg').count()==1
    assert ev('newArc.qrImage.startsWith("data:image/gif;base64,")')
    if os.getenv("QR_READER"):
        page.add_script_tag(path=os.environ["QR_READER"])
        assert ev("""async () => {
          const img=new Image();img.src=newArc.qrImage;await img.decode();
          const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
          const c=canvas.getContext('2d');c.drawImage(img,0,0);
          return jsQR(c.getImageData(0,0,img.width,img.height).data,img.width,img.height)?.data===newArc.qrPayload
        }""")
        print('PASS: actual QR bitmap decoded, all UTF-8 lines agree')
    page.emulate_media(media="print")
    assert not page.is_visible("#toastContainer") and not page.is_visible("#modal .tabs")
    if os.getenv("TEST_PDF"):
        ev('AT_FLOWS.printPV("doc")')
        page.pdf(path=os.environ['TEST_PDF'],format='A4')
        ev('window.dispatchEvent(new Event("afterprint"))')
    page.emulate_media(media="screen")
    doc=page.inner_text('[data-pv-sec=doc]')
    assert doc.count(ev("newArc.inspectionVisa"))==2 and 'رقم التأشيرة' in doc
    assert 'منهم 4 غير مسددين.' in doc and 'استُبعدوا' not in doc and ' بند ' not in doc
    assert 'بالإجماع على «التقرير الأدبي»' in doc
    assert ev('Array.from(document.querySelectorAll("[data-pv-sec=doc] [dir=ltr]")).filter(n=>n.textContent===newArc.inspectionVisa && getComputedStyle(n).direction==="ltr").length===2')
    assert "حضر عند الافتتاح" not in doc and doc.index("ملاحظة:")>doc.index("تاريخ الاعتماد")
    for t in ['الاثنين الموافق 30/03/2026','بحضور 10 من أصل 19','منهم 4 غير مسددين','(10 من أصل 15 عضوًا مسددًا)','من طرف السيد أمين منصوري','للسداسي الثاني لسنة 2025' ,'الجمهورية الجزائرية','100 دج','بالإجماع','بالأغلبية','من أصل 15','المخوّلين بالتصويت 5',ev("newArc.inspectionVisa")]:assert t in doc,(t,doc)
    for t in ['الجهة المصدرة','الاشتراك السنوي المحدد','عقد رسمي','proof.txt','معلومة داخلية']:assert t not in doc
    ev('UI.closeModal();AT_FLOWS.viewArchiveFiles(newArc.id)')
    assert 'عقد رسمي' in page.inner_text('#modalBody') and 'معلومة داخلية' in page.inner_text('#modalBody')
    ev("UI.closeModal();App.go('archive')")
    page.fill('#arcq',ev('newArc.inspectionVisa'))
    page.wait_for_function("document.querySelectorAll('#archiveTableRegion tbody tr').length===1")
    assert ev('savedSettings===JSON.stringify(state.settings) && savedPerms===JSON.stringify(state.permissions)')
    print('PASS: request, half-year, guest proof, bureau review, 19/15/10/5, fee, archive, QR text, visa search')
    # Real form with mocked transport. Replace a legacy list, then edit email only.
    ev("""() => {
      goAs('DJS-BUREAU');
      window.idD={id:"ID-T",assocId:testClub.id,assocName:"TEST",wilaya:"04",members:[],status:"PENDING"};
      state.dossiers.push(idD);
    }""")
    tag="dac2e224cd804640d6c1a28f86c2f4cf91a6479331d0ccdd7a4346000027549d"
    for text in ['Test,000000000000000001,GENERAL,member,1,,ab-001234,29/02/2000',
                 'Test,000000000000000001,GENERAL,member,1',
                 '[{"name":"Test","nin":"000000000000000001","cardNumber":"AB001234","birthDate":"2000-02-29","photo":"SKIP","faceTemplate":"SKIP"}]']:
        ev("UI.closeModal();window.beforeList=idD.members;void AT_FLOWS.importMembers(testClub.id)")
        page.fill('#f_text',text)
        page.check('#f_replace')
        page.fill('#f_r','synthetic')
        page.click(submit)
        page.wait_for_function("beforeList!==idD.members")
        assert ev('idD.members[0].ninTag')==tag
        assert ev("!/(cardNumber|birthDate|faceTemplate|photo|SKIP)/.test(JSON.stringify(idD.members))")
    ev("UI.closeModal();void AT_FLOWS.editMemberEmail(idD.id,0)")
    page.fill('#f_email','synthetic@example.invalid')
    page.click(submit)
    page.wait_for_function("idD.members[0].email==='synthetic@example.invalid'")
    assert ev('idD.members[0].ninTag')==tag
    assert ev('savedSettings===JSON.stringify(state.settings) && savedPerms===JSON.stringify(state.permissions)')
    ev('UI.closeModal();AT_FLOWS.viewAssoc(testClub.id)')
    assert '000xxxxxxxx001' in page.inner_text('#modalBody')
    assert '000000000000000001' not in page.inner_text('#modalBody')
    ev("idD.members[0].name='عضو'")
    ev("AT_FLOWS.restoreMemberNames()")
    assert ev("idD.members[0].name")=='Test'
    assert ev("!JSON.stringify(writes.at(-1)).includes('000000000000000001')")
    assert any(v.get('recipient',{}).get('kind')=='representative' and v.get('reportId') for v in requests)
    print('PASS: encrypted identities and scoped names, import CSV/JSON, legacy replace, email edit, no photo, unchanged settings and permissions')
    ev("""async()=>{testClub.status="نشطة";idD.members[0].position="رئيس الجمعية";
        state.archive.push({id:"TEST-MIX",assocId:"OTHER",presidentNin:"000000000000000001",presidentName:"synthetic"});
        await AT_STATE.prepareLegacyTags()}""")
    assert ev('AT_STATE.detectNinConflicts().some(c=>c.entries.some(e=>e.assocId==="OTHER"))')
    assert not errors,errors
    browser.close()
