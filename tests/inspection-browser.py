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
    assert 'دون تاريخ اعتماد' in page.inner_text('#mainContent')
    ev('AT_FLOWS.openCorrection("ARC-NODATE")')
    assert page.locator('#pvCorrection').count()==0
    ev('AT_FLOWS.openCorrection(state.archive.find(x=>x.wilaya!=="04").id)')
    assert page.locator('#pvCorrection').count()==0
    ev('''() => { window.FB={ref:()=>({}),update:async(ref,updates)=>window.writes.push(updates)};window.writes=[];
      window.pv=localRows("results").find(r=>!r.accredited&&r.documentKind!=="NO_QUORUM");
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
    assert page.locator('.insp-file').count()==8
    assert page.locator('.insp-file[required]').count()==0
    assert not page.is_disabled('#inspSubmitBtn')
    page.click('#inspSubmitBtn')
    page.wait_for_function("pv.accredited && !document.querySelector('#modal.open')")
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
    page.locator('.insp-file').nth(3).set_input_files(dummy)
    page.locator('#inspExtraFile').set_input_files(dummy)
    page.click('#inspSubmitBtn')
    page.wait_for_function("nq.accredited && !document.querySelector('#modal.open')")
    assert ev('nq.extraFiles.length===2 && nq.extraFiles[0].category.includes("محافظ الحسابات")')
    assert all(x.get('storageOnly') and not x.get('routeKind') and not x.get('to') for x in requests if x.get('operation')=='upload')
    assert ev('savedSettings===JSON.stringify(state.settings) && savedPerms===JSON.stringify(state.permissions)')
    print('PASS: gateway, six roles, overview, appeal lock, no files, file categories, no-quorum, two corrections, approval/print/annex, mocked transport',len(requests))
    assert not errors,errors
    browser.close()
