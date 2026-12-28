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
    page.click('#fresh')
    page.set_input_files('#stl','node_modules/occt-import-js/test/testfiles/cube-units/cube-mm.step')
    page.wait_for_selector('#copy')
    assert parts()[0]['w']==1000
    page.click('#fresh')
    page.get_by_text('Box',exact=True).click()
    page.click('#copy')
    page.locator('input[type=color]').evaluate("(el)=>{el.value='#ee5522';el.dispatchEvent(new Event('change'))}")
    model=download('#export3')
    page.click('#fresh')
    page.set_input_files('#stl',{'name':'test.3mf','mimeType':'application/zip','buffer':model})
    page.wait_for_selector("#parts button:nth-child(2)")
    assert [o['color'] for o in parts()]==['#47cdb6','#ee5522']
    page.screenshot(path="dist/Multicolour.png")
    page.click('#fresh')
    page.get_by_text('Box',exact=True).click()
    page.click('summary')
    page.click('#hollow')
    page.wait_for_selector("#feedback:has-text('Hollowed')")
    assert parts()[0]['kind']=='Solid'
    page.click('#slice')
    page.fill('#swaps','5, 10')
    page.locator('#swaps').blur()
    page.wait_for_selector('#generate:enabled')
    code=download('#generate')
    assert code.count(b'M600')==2
    assert b"M600\nG90\nM83\n;LAYER:4" in code
    assert b"M600\nG90\nM83\n;LAYER:9" in code
    page.click('#closeSlice')
    page.click('#fresh')
    page.get_by_text('Sphere',exact=True).click()
    page.click('#refine')
    page.click('#fit')
    page.check("#mirror")
    page.select_option('#brush','Raise')
    page.locator('main canvas').click()
    page.wait_for_selector("#feedback:has-text('Raise applied')")
    assert 'Raise applied' in page.inner_text('#feedback'),page.inner_text('#feedback')
    page.screenshot(path='dist/Sculpt.png')
    # Check the worker, project persistence and a second preview on the same plate.
    import subprocess
    data = subprocess.check_output(['node', '--input-type=module', '-e', """
        import {BoxGeometry,Mesh} from 'three'
        import {STLExporter} from 'three/addons/exporters/STLExporter.js'
        const box=new Mesh(new BoxGeometry(20,20,20,92,92,92))
        process.stdout.write(Buffer.from(new STLExporter().parse(box,{binary:true}).buffer))
    """])
    page.click('#fresh')
    page.click('#engineering summary')
    page.set_input_files('#stl',dict(name='dense.stl',mimeType='model/stl',buffer=data))
    page.wait_for_selector('#report:has-text("Closed edges verified")')
    saved = download('#save')
    assert 'packed' in json.loads(saved)['parts'][0]
    page.click('#fresh')
    page.set_input_files('#file',dict(name='dense.omega3d', mimeType='application/json', buffer=saved))
    page.wait_for_selector('#report:has-text("Closed edges verified")')
    page.select_option('#printer','Prusa MK4S')
    page.click('#slice')
    page.wait_for_selector('#generate:enabled')
    page.locator('#layer').evaluate("el=>{el.value='47';el.dispatchEvent(new Event('input'))}")
    page.wait_for_selector('#layerInfo:has-text("Layer 47 / 100")')
    browser.close()
