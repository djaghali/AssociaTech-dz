"""Local Chromium with real data channels, mocked rendezvous and no external ICE servers."""
from playwright.sync_api import sync_playwright
import json, os

def run(p):
    browser=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"),headless=True)
    signals={}
    def signal(role, packet):
        assert set(packet)<=set(("to","nonce","peer","sdp"))
        assert "private text" not in json.dumps(packet)
        remote=signals.get(packet["to"])
        signals[role]=packet["nonce"]
        if packet.get("sdp") and packet.get("peer")==remote:
            signals[(packet["nonce"],remote)]=packet["sdp"]
        return dict(ok=True,remote=remote,sdp=signals.get((remote,packet["nonce"])))
    def client(role):
        page=browser.new_page()
        page.route("**/*",lambda r:r.fulfill(content_type="text/html",body="<main></main>"))
        page.goto("https://offline.invalid/")
        page.expose_function("signal",lambda data:signal(role,data))
        page.evaluate("""role=>{
          window.currentUser={role,username:role,wilaya:"04"};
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
        assert page.locator("#officeSend").is_disabled()
        assert not page.locator("input[type=file]").count()
        page.click("#officeConnect")
    for page in (a,b):
        page.wait_for_function("!document.querySelector('#officeSend').disabled",timeout=26000)
    for sender,receiver,msg in ((a,b,"private text <img src=x>"),(b,a,"رسالة من المكتب")):
        sender.fill("#officeText",msg)
        sender.click("#officeSend")
        receiver.get_by_text(msg,exact=True).wait_for(timeout=5000)
        sender.get_by_text("استلم المتصفح").first.wait_for(timeout=5000)
        assert not receiver.locator("#officeLog img").count()
    a.select_option("#officePeer","INSPECTION")
    assert "private text" not in a.inner_text("#officeLog")
    b.wait_for_function("document.querySelector('#officeSend').disabled",timeout=8000)
    a.select_option("#officePeer","DJS-BUREAU")
    assert "private text" in a.inner_text("#officeLog")
    assert "private text" not in json.dumps(signals)
    assert a.evaluate("localStorage.length")==1
    a.evaluate("AT_CHAT.leave(); currentUser.role='ADMIN-ALL'")
    assert a.evaluate("AT_CHAT.render()")==""
    browser.close()
    print("Chromium WebRTC passed")
with sync_playwright() as pw:
    run(pw)
