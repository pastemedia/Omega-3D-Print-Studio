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
    page.click('#browsePrinters')
    page.select_option('#vendorFilter','Creality')
    page.fill('#findPreset','ender-3 0.4')
    page.check('#fitPreset')
    key='Creality / Creality Ender-3 (0.4 mm nozzle)'
    page.select_option('#presetList',key)
    assert '3, 3' in page.inner_text('#presetInfo')
    page.screenshot(path='dist/Library.png')
    page.click('#usePreset')
    assert 'Planning only' in page.inner_text('#size')
    saved=download('#save')
    assert json.loads(saved)['bed']==key
    page.click('#undo')
    assert page.input_value('#printer')!=key
    page.set_input_files('#file',dict(name='catalog.omega3d',mimeType='application/json',buffer=saved))
    assert page.input_value('#printer')==key
    page.click('#slice')
    page.locator("#layerInfo:not(:empty)").wait_for()
    assert page.is_hidden('#generate')
    page.click('#closeSlice')
    page.click('#make')
    assert page.is_hidden('#native') and page.is_hidden('#saveJob')
    page.click('#closeProd')
    page.click('#browsePrinters')
    page.fill('#findPreset','nonexistentzzz')
    assert page.is_disabled('#usePreset')
    browser.close()
    server.shutdown()
