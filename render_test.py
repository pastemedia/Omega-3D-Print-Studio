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
    from PIL import Image
    from io import BytesIO
    errors=[]
    page.on('console',lambda m:errors.append(m.text) if m.type=='error' and '404' not in m.text else None)
    page.on('pageerror',lambda e:errors.append(str(e)))
    before=parts()
    stl=download("#exportBtn")
    print(len(before),flush=True)
    page.click('#renderOpen')
    page.select_option('#finishName','Silk PLA')
    page.select_option('#finishLayer','0.2')
    page.wait_for_timeout(1200)
    page.screenshot(path='dist/MaterialStudio.png')
    print(errors,flush=True)
    page.select_option('#renderBackground','Transparent')
    img=Image.open(BytesIO(download('#renderPNG')))
    assert img.size==(2048,1536) and img.getchannel('A').getextrema()==(0,255)
    page.click('#renderSave')
    after=parts()
    assert stl==download("#exportBtn")
    assert after[0]['finish']['layer']==0.2
    assert [{k:v for k,v in a.items() if k!='finish'} for a in after]==before
    page.click('#undo')
    assert parts()==before
    page.click('#redo')
    saved=download('#save')
    page.click('#fresh')
    page.set_input_files('#file',dict(name='studio.omega3d',mimeType='application/json',buffer=saved))
    page.click('#renderOpen')
    assert page.input_value('#finishName')=='Silk PLA'
    page.select_option('#finishName','Rubber')
    page.click('#renderCancel')
    assert parts()==after
    assert not errors,errors
    page.set_viewport_size(dict(width=1040,height=720))
    page.click("#copy")
    page.click("#renderOpen")
    page.check("#renderSolo")
    page.select_option("#finishName","Rubber")
    page.click("#finishAll")
    page.select_option("#finishBody","0")
    assert page.input_value("#finishName")=="Rubber"
    page.click("#renderSave")
    both=parts()
    assert len(both)==2 and all(b["finish"]["name"]=="Rubber" for b in both)
    assert not errors,errors
    browser.close()
    server.shutdown()
