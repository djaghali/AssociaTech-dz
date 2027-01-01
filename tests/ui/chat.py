"""Local Chromium with real data channels, mocked rendezvous and no external ICE servers."""
from playwright.sync_api import sync_playwright
import json, os

def run(p):
    browser=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"),headless=True,args=["--disable-features=WebRtcHideLocalIpsWithMdns","--allow-loopback-in-peer-connection"])
    # Run the offline handoff in real browser contexts even on loopback-only CI.
    pending={}
    def offline(role):
        page=browser.new_page()
        page.route("**/*",lambda r:r.fulfill(content_type="text/html",body='<span id="officeUnread"></span><main></main>'))
        page.goto("https://offline.invalid/")
        def box(req):
            assert req['op']=='box'
            for ack in req.get("ack",[]):
                if ack["id"] in pending and pending[ack["id"]]["to"]==role:
                    del pending[ack["id"]]
            sent=req.get("send")
            if sent:
                assert len(pending)<3
                pending[sent["id"]]={**sent,"from":role,"until":2200000000000,"at":1700000000000}
            return dict(ok=True,links={},inbox=[x for x in pending.values() if x["to"]==role],
                        pending={r:[x["id"] for x in pending.values() if x["from"]==role and x["to"]==r] for r in ("DJS-DIRECTOR","DJS-BUREAU","INSPECTION")},
                        receipts=[],sent=pending.get(sent["id"]) if sent else None)
        page.expose_function("box",box)
        page.evaluate("""role=>{
          window.currentUser={role,username:role,wilaya:"04"};
          window.AT_UTILS={esc:s=>s};window.UI={head:()=>""};window.AT_MAIL={officeSignal:box};
        }""",role)
        page.add_script_tag(path="js/office-chat.js")
        page.evaluate("AT_CHAT.start()")
        return page
    show="document.querySelector('main').innerHTML=AT_CHAT.render()"
    first=offline("DJS-DIRECTOR")
    first.evaluate(show)
    for j in range(3):
        first.fill("#officeText","offline "+str(j))
        first.click("#officeSend")
        first.wait_for_function("document.querySelector('#officeText').value===''")
    assert first.is_disabled("#officeSend") and len(pending)==3
    first.close()
    second=offline("DJS-BUREAU")
    second.wait_for_function("document.querySelector('#officeUnread').textContent==='3'")
    second.evaluate(show)
    second.get_by_text("offline 2",exact=True).wait_for(timeout=5000)
    assert second.inner_text("#officeUnread")=="" and not pending
    second.reload()
    second.evaluate("""()=>{window.currentUser={role:'DJS-BUREAU',username:'DJS-BUREAU',wilaya:'04'};
      window.AT_UTILS={esc:s=>s};window.UI={head:()=>""};window.AT_MAIL={officeSignal:box}}""")
    second.add_script_tag(path="js/office-chat.js")
    second.evaluate(show)
    second.get_by_text("offline 2",exact=True).wait_for(timeout=5000)
    second.close()
    print("Chromium offline handoff, unread, local history passed",flush=True)
    if os.environ.get("CHAT_QUEUE_ONLY")=="1":
        browser.close()
        return
    signals={}
    def signal(role, packet):
        assert set(packet)<=set(("to","nonce","peer","sdp","request"))
        assert "private text" not in json.dumps(packet)
        remote=signals.get(packet["to"])
        signals[role]=packet["nonce"]
        if packet.get("sdp") and packet.get("peer")==remote:
            signals[(packet["nonce"],remote)]=packet["sdp"]
        if packet.get("request"): signals["invite"+role]=packet["nonce"]
        return dict(ok=True,invited=bool(remote and signals.get("invite"+packet["to"])==remote),remote=remote,sdp=signals.get((remote,packet["nonce"])))
    def client(role):
        page=browser.new_page()
        page.on("pageerror",lambda e:print(e,flush=True))
        page.route("**/*",lambda r:r.fulfill(content_type="text/html",body="<main></main>"))
        page.goto("https://offline.invalid/")
        def batch(data):
            return dict(ok=True,links={x["to"]:signal(role,x) for x in data["signals"] if x["to"]!="INSPECTION"},
                        pending={"DJS-DIRECTOR":[],"DJS-BUREAU":[], "INSPECTION":[]},inbox=[],receipts=[])
        page.expose_function("signal",batch)
        page.evaluate("""role=>{
          const timer=setTimeout; window.setTimeout=(f,t)=>timer(f,t===20000?300:t);window.currentUser={role,username:role,wilaya:"04"};
          window.AT_UTILS={esc:s=>s};window.UI={head:()=>""};
          window.AT_MAIL={officeSignal:signal};
          const PC=window.RTCPeerConnection;
          window.RTCPeerConnection=class extends PC{constructor(){super({iceServers:[]})}};
        }""",role)
        page.add_script_tag(path="js/office-chat.js")
        page.evaluate("document.querySelector('main').innerHTML=AT_CHAT.render()")
        return page
    a=client("DJS-DIRECTOR")
    b=client("DJS-BUREAU")
    for page in (a,b):
        assert not page.locator("#officeConnect").count()
        assert not page.locator("input[type=file]").count()

    a.click("#office-DJS-BUREAU")
    for page in (a,b):
        page.get_by_text("🔵").first.wait_for(timeout=24000)
    for sender,receiver,msg in ((a,b,"private text <img src=x>"),(b,a,"رسالة من المكتب")):
        sender.fill("#officeText",msg)
        sender.click("#officeSend")
        receiver.get_by_text(msg,exact=True).wait_for(timeout=5000)
        sender.get_by_text("استلم المتصفح").first.wait_for(timeout=5000)
        assert not receiver.locator("#officeLog img").count()
    a.click("#office-INSPECTION")
    assert "private text" not in a.inner_text("#officeLog")
    assert "🔵" in b.inner_text("#office-DJS-DIRECTOR")
    a.click("#office-DJS-BUREAU")
    assert "private text" in a.inner_text("#officeLog")
    assert "private text" not in json.dumps(signals)
    assert a.evaluate("localStorage.length")==1
    a.evaluate("AT_CHAT.leave(); currentUser.role='ADMIN-ALL'")
    assert a.evaluate("AT_CHAT.render()")==""
    browser.close()
    print("Chromium WebRTC passed")
with sync_playwright() as pw:
    run(pw)
