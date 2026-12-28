from pathlib import Path
from playwright.sync_api import sync_playwright
import struct, json
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--enable-unsafe-swiftshader'])
    page=browser.new_page(viewport={'width':1320,'height':820})
    page.on('pageerror',lambda e:print(e))
    page.set_default_timeout(30000)
    from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
    import threading
    server=ThreadingHTTPServer(('127.0.0.1',0), SimpleHTTPRequestHandler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    page.goto(f'http://127.0.0.1:{server.server_port}/')
    page.wait_for_selector('#copy')
    page.screenshot(path='/tmp/studio.png')
    def download(selector):
        with page.expect_download() as info:
            page.click(selector)
        return info.value.path().read_bytes()
    data=download('#exportBtn')
    assert len(data)==84+50*struct.unpack_from('<I',data,80)[0]
    file=download('#save')
    page.click('#fresh')
    page.get_by_text('Box',exact=True).click()
    page.get_by_label('Width',exact=True).fill('350')
    page.get_by_label('Width',exact=True).press('Enter')
    assert page.is_disabled('#exportBtn')
    page.click('#undo')
    page.click('#copy')
    assert page.inner_text('#count')=='2'
    page.select_option('#printer','Mars 5 Ultra')
    page.reload()
    assert page.inner_text('#count')=='2'
    page.set_input_files('#file',{'name':'sample.omega3d','mimeType':'application/json','buffer':file})
    page.wait_for_selector('#parts button:has-text("Vase")')
    assert json.loads(download('#save'))==json.loads(file)
    import io,zipfile
    from PIL import Image
    page.click('#fresh')
    page.get_by_text('Plate',exact=True).click()
    page.click('#slice')
    page.wait_for_selector('#generate:enabled',timeout=8000)
    page.screenshot(path='dist/FDM.png')
    code=download('#generate').decode()
    assert code.count(';LAYER:')==25 and 'G1 X' in code and 'NaN' not in code
    page.click('#closeSlice')
    page.select_option('#printer','Mars 5 Ultra')
    page.click('#slice')
    page.wait_for_selector('#generate:enabled')
    page.screenshot(path='dist/Resin.png')
    page.fill("#normal","3.1")
    page.locator("#normal").blur()
    page.wait_for_selector("#generate:enabled")
    archive=zipfile.ZipFile(io.BytesIO(download('#generate')))
    assert json.loads(archive.read("manifest.json"))["exposureSeconds"]["normal"]==3.1
    assert len(archive.namelist())==102
    schedule=archive.read("exposure.csv").decode().splitlines()
    assert schedule[5:7]==["5,30","6,3.1"]
    image=Image.open(archive.open('00001.png'))
    assert image.size==(1530,770)
    assert image.getpixel((765,385))[0]==255
    assert image.getpixel((1045,230))[0]==0
    page.click('#closeSlice')
    page.click('#fresh')
    page.select_option('#printer','Prusa MK4S')
    page.get_by_text('Flange',exact=True).click()
    page.click('#fit')
    page.screenshot(path='dist/Flange.png')
    page.click('#fresh')
    page.get_by_text('Box',exact=True).click()
    page.click('#copy')
    for label,value in [('X','12'),('Y','0')]:
        page.get_by_label(label,exact=True).fill(value)
        page.get_by_label(label,exact=True).press('Enter')
    page.select_option('#op','subtract')
    page.on('dialog',lambda d: (print(d.message),d.dismiss()))
    page.click('#apply')
    assert page.inner_text('#count')=='1'
    assert json.loads(download('#save'))['parts'][0]['kind']=='Solid'
    page.click('#undo')
    assert page.inner_text('#count')=='2'
    page.click('#fresh')
    page.get_by_text('Sphere',exact=True).click()
    page.click('#slice')
    page.wait_for_selector('#generate:enabled')
    assert not page.inner_text('#summary').startswith('0 ')
    page.screenshot(path='dist/Supports.png')
    page.uncheck('#supports')
    page.wait_for_selector('#generate:enabled')
    assert page.inner_text('#summary').startswith('0 ')
    page.click('#closeSlice')
    page.click('#fresh')
    page.select_option('#printer','Mars 5 Ultra')
    page.set_input_files('#stl',{'name':'vase.stl','mimeType':'model/stl','buffer':data})
    page.wait_for_selector('#parts button:has-text("Solid")')
    assert page.is_disabled('#exportBtn')
    page.get_by_text('Centre & fit to bed').click()
    assert page.is_enabled('#exportBtn')
    assert 'cm³' in page.inner_text('#metrics')
    page.screenshot(path='dist/Imported.png')
    page.click('#undo')
    assert page.is_disabled('#exportBtn')
    page.click('#redo')
    assert page.is_enabled('#exportBtn')
    page.click('#slice')
    page.wait_for_selector('#generate:enabled')
    browser.close()
