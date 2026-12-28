from pathlib import Path
from playwright.sync_api import sync_playwright
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from threading import Thread
import json
with sync_playwright() as p:
    server=ThreadingHTTPServer(('127.0.0.1',0),SimpleHTTPRequestHandler)
    Thread(target=server.serve_forever,daemon=True).start()
    browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--enable-unsafe-swiftshader'])
    page=browser.new_page(viewport={'width':1400,'height':890})
    page.on('pageerror',lambda e:print(e))
    page.on('dialog',lambda d:(print(d.message),d.dismiss()))
    page.set_default_timeout(30000)
    page.goto(f'http://127.0.0.1:{server.server_port}')
    def download(button):
        with page.expect_download() as grab:
            page.click(button)
        return grab.value.path().read_bytes()
    def parts():
        return json.loads(download('#save'))['parts']
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("console",lambda m:errors.append(m.text) if m.type=="error" and "404" not in m.text else None)
    page.click('#fresh')
    page.get_by_text("Box",exact=True).click()
    page.click('#sculpt summary')
    page.fill('#wall','1')
    page.fill('#drain','0')
    page.click('#hollow')
    page.wait_for_selector('#feedback:has-text("Hollowed")')
    before=parts()
    page.click('#sculpt summary')
    page.click('#engineering summary')
    page.click('#inspectPrint')
    page.wait_for_selector('#probeExport:enabled')
    assert page.inner_text('#wallStats')=='1.000 mm'
    assert '1 sealed' in page.inner_text('#shellStats')
    assert '1156.0' in page.inner_text('#riskStats')
    page.check('#probeDots')
    page.locator('#checkCut').press('Home')
    assert '0.36 mm' in page.inner_text('#cutValue')
    page.locator('#checkCut').press('End')
    page.locator('#checkCut').press('PageDown')
    page.uncheck('#probeDots')
    assert page.inner_text('#cutValue')=='32.40 mm'
    page.screenshot(path='dist/Cavity.png')
    csv=download('#probeExport').decode().splitlines()
    assert len(csv)>4096 and abs(min(float(row.split(',')[-1]) for row in csv[1:])-1)<1e-5
    page.fill('#wallLimit','0.8')
    assert page.inner_text('#riskStats').startswith('0 thin')
    page.fill('#wallLimit','-1')
    assert 'wall limit' in page.inner_text('#checkStatus')
    page.fill('#wallLimit','1.2')
    page.click('#checkClose')
    assert before==parts()
    page.click('#fresh')
    page.get_by_text("Flange",exact=True).click()
    page.click('#inspectPrint')
    page.wait_for_selector('#probeExport:enabled')
    page.fill('#wallLimit','6.5')
    page.uncheck('#probeDots')
    page.click('#checkFit')
    page.screenshot(path='dist/Inspection.png')
    page.click('#checkClose')
    assert not errors,errors
    browser.close()
    server.shutdown()
