from playwright.sync_api import sync_playwright, expect
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
import json

with sync_playwright() as p:
    server = ThreadingHTTPServer(("127.0.0.1", 0), SimpleHTTPRequestHandler)
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(
        executable_path="/usr/bin/chromium",
        args=["--no-sandbox", "--enable-unsafe-swiftshader"],
    )
    page = browser.new_page(viewport={"width": 1400, "height": 890})
    page.on("pageerror", lambda e: print(e))
    page.on("dialog", lambda d: (print(d.message), d.dismiss()))
    page.set_default_timeout(30000)
    page.goto(f"http://127.0.0.1:{server.server_port}")

    def download(button):
        with page.expect_download() as grab:
            page.click(button)
        return grab.value.path().read_bytes()

    def parts():
        return json.loads(download("#save"))["parts"]

    def saved():
        expect(page.locator("#versions")).to_have_text("History · Saved")

    saved()
    original = parts()
    page.click("#fresh")
    saved()
    page.get_by_text("Box", exact=True).click()
    saved()
    box = parts()
    page.click("#versions")
    assert (
        json.loads(download("#historyList > div:first-child button:first-of-type"))[
            "parts"
        ]
        == box
    )
    page.screenshot(path="dist/Recovery.png")
    page.locator('#historyList button:text("Restore")').nth(1).click()
    assert parts() == []
    page.click("#undo")
    saved()
    assert parts() == box
    page.evaluate(
        """async()=>{let db=await new Promise(r=>{let q=indexedDB.open('omega-history');q.onsuccess=()=>r(q.result)})
    let tx=db.transaction('data','readwrite'),store=tx.objectStore('data')
    let q=store.openCursor(null,'prev');q.onsuccess=()=>q.result.update('corrupt')
    await new Promise(r=>tx.oncomplete=r)}"""
    )
    page.reload()
    expect(page.locator("#versions")).to_have_text("History · Check")
    assert parts() == []
    page = browser.new_page(viewport={"width": 1400, "height": 890})
    page.goto(f"http://127.0.0.1:{server.server_port}")
    saved()
    data = json.loads(download("#save"))
    data["testPadding"] = "a" * 6000000
    page.set_input_files(
        "#file",
        {
            "name": "large.omega3d",
            "mimeType": "application/octet-stream",
            "buffer": json.dumps(data).encode(),
        },
    )
    page.wait_for_timeout(500)
    saved()
    page.reload()
    saved()
    assert json.loads(download("#save")) == data
    page.evaluate(
        """()=>{IDBObjectStore.prototype.put=function(){this.transaction.abort()}}"""
    )
    page.click("#fresh")
    expect(page.locator("#versions")).to_have_text("Save manually")
    page.once("dialog", lambda d: d.accept())
    page.reload()
    saved()
    assert json.loads(download("#save")) == data
    for i in range(14):
        page.click("#fresh" if i % 2 == 0 else "#undo")
        saved()
    page.click("#versions")
    expect(page.locator("#historyList > div")).to_have_count(12)
    page = browser.new_page()
    page.add_init_script("Object.defineProperty(window,'indexedDB',{value:null})")
    page.goto(f"http://127.0.0.1:{server.server_port}")
    expect(page.locator("#versions")).to_have_text("Save manually")
    assert parts() == original
    page = browser.new_page()
    page.add_init_script(
        "if(!sessionStorage.seeded){sessionStorage.seeded=1;localStorage.setItem('omega3d-draft',JSON.stringify("
        + json.dumps(dict(version=1, parts=box, bed="Prusa MK4S"))
        + "))}"
    )
    page.goto(f"http://127.0.0.1:{server.server_port}")
    saved()
    assert parts() == box and not page.evaluate("localStorage.getItem('omega3d-draft')")
    page.evaluate(
        """()=>{for(let i=0;i<15;i++)document.querySelector(i%2?'#undo':'#fresh').click()}"""
    )
    saved()
    page.reload()
    saved()
    assert parts() == []
    # Apply the quota before IndexedDB opens to avoid cached space grants.
    page = browser.new_page()
    session = page.context.new_cdp_session(page)
    origin = f"http://127.0.0.1:{server.server_port}"
    session.send("Storage.overrideQuotaForOrigin", dict(origin=origin, quotaSize=1))
    page.add_init_script(
        "localStorage.setItem('omega3d-draft',JSON.stringify("
        + json.dumps(dict(version=1, parts=box, bed="Prusa MK4S"))
        + "))"
    )
    page.goto(origin)
    expect(page.locator("#versions")).to_have_text("Save manually", timeout=10000)
    assert parts() == box
    assert page.evaluate("localStorage.getItem('omega3d-draft')")
    print("Recovery checks passed")
