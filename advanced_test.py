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
    page.click('#fresh')
    page.get_by_text('Box',exact=True).click()
    page.click('#roundEdges')
    page.wait_for_selector('#edgeMessage:has-text("12 edges")')
    canvas=page.locator('#edgeView canvas')
    img=Image.open(BytesIO(canvas.screenshot())).convert("RGB")
    x,y=next((x,y) for y in range(img.height//2,img.height) for x in range(img.width) if img.getpixel((x,y))[1]>130)
    canvas.click(position=dict(x=x,y=y))
    page.wait_for_selector('#roundApply:enabled')
    page.screenshot(path='dist/EdgeFillet.png')
    page.click('#variable summary')
    page.locator('#edgeSizes input').first.fill('1')
    page.locator('#edgeSizes input').last.fill('2')
    page.screenshot(path='dist/VariableFillet.png')
    page.click('#roundApply')
    page.wait_for_selector('#roundDialog',state='hidden')
    assert parts()[0]['kind']=='Solid'
    page.click('#undo')
    page.click('#fit')
    page.click('#sculpt summary')
    page.check('#dynamic')
    page.select_option('#brush','Raise')
    b=page.locator('main canvas').bounding_box()
    x,y=b['x']+b['width']/2,b['y']+b['height']/2
    page.mouse.move(x-35,y)
    page.fill('#strength','2')
    page.mouse.down()
    page.mouse.move(x+35,y,steps=10)
    page.wait_for_selector('#hint:has-text("Release to commit"):has-text("Live")')
    assert '1 samples' not in page.inner_text('#hint').split(' · ')
    page.screenshot(path='dist/LiveSculpt.png')
    page.mouse.up()
    assert 'Raise applied' in page.inner_text('#feedback'),page.inner_text('#feedback')
    page.click('#engineering summary')
    page.wait_for_selector('#report:has-text("boundary edges")')
    print(page.inner_text('#report'))
    assert '0 boundary edges' in page.inner_text('#report').split(' · ')
    page.click('#undo')
    assert parts()[0]['kind']=='Box'
    page.click('#remesh')
    page.wait_for_selector('#feedback:has-text("Remesh applied")')
    assert len(parts()[0]['faces'])>1000
    page.uncheck('#dynamic')
    page.check('#frontOnly')
    page.select_option('#brush','Inflate')
    page.select_option('#falloff','Sharp')
    page.fill('#strength','0.4')
    page.locator('main canvas').click()
    page.wait_for_selector('#feedback:has-text("Inflate applied")')
    page.screenshot(path='dist/Remesh.png')
    page.click('#undo')
    page.click('#undo')
    assert parts()[0]['kind']=='Box'
    page.click('#copy')
    page.click('#assembly')
    page.select_option('#relation','Stack')
    page.fill('#gap','2')
    page.click('#mate')
    saved=download('#save')
    page.click('#fresh')
    page.set_input_files('#file',dict(name='mate.omega3d',mimeType='application/json',buffer=saved))
    page.wait_for_selector('#parts button:nth-child(2)')
    height=page.get_by_label('Height',exact=True)
    height.fill('51')
    height.blur()
    assert parts()[1]['z']==53
    page.click('#assembly')
    page.fill('#joints input[aria-label^="Mate clearance"]','5')
    page.locator('#joints input[aria-label^="Mate clearance"]').blur()
    assert parts()[1]['z']==56
    page.click('#assembly')
    turn=page.get_by_label('Relative rotation 2 to 1')
    turn.fill('45')
    turn.blur()
    assert parts()[1]['angle']==45
    page.click('#assembly')
    tilt=page.get_by_label('Relative X °')
    tilt.fill('30')
    tilt.blur()
    assert parts()[1]['roll']==30
    roll=page.get_by_label('X rotation',exact=True)
    roll.fill('90')
    roll.blur()
    page.get_by_text('Drop to bed',exact=True).click()
    root,child=parts()
    assert root['roll']==90 and child['y']<root['y']-40
    page.click('#fit')
    page.screenshot(path='dist/Assembly3D.png')
    page.click('#fresh')
    page.get_by_text('Box',exact=True).click()
    page.click('#linkCopy')
    width=page.get_by_label('Width',exact=True)
    width.fill('41')
    width.blur()
    assert [p['w'] for p in parts()]==[41,41]
    page.click('#unlink')
    width.fill('35')
    width.blur()
    assert [p['w'] for p in parts()]==[41,35]
    page.click('#fresh')
    page.get_by_text('Box',exact=True).click()
    page.click('#meshRound')
    page.wait_for_selector('#edgeMessage:has-text("12 edges")')
    page.locator('#edgeList button').first.click()
    page.click('#roundApply')
    page.wait_for_selector('#roundDialog',state='hidden')
    assert parts()[0]['kind']=='Solid'
    page.click('#undo')
    page.click('#copy')
    for axis,value in [('X','50'),('Y','0')]:
        field=page.get_by_label(axis,exact=True)
        field.fill(value)
        field.blur()
    page.click('#topView')
    page.click('#assembly')
    page.select_option('#relation','Surface')
    page.fill('#gap','3')
    page.click('#mate')
    canvas=page.locator('main canvas')
    b=canvas.bounding_box()
    canvas.click(position=dict(x=b['width']/2+105,y=b['height']/2))
    page.wait_for_selector('#hint:has-text("reference surface")')
    canvas.click()
    a,b=parts()
    assert a['links'][0]['mode']=='Surface'
    assert abs(b['z']-39)<.02
    page.click('#assembly')
    page.click('#loopPanel summary')
    page.fill('#loopLength','47')
    page.click('#closeLoop')
    a,b=parts()
    assert len(a['links'])==2
    assert abs(((a['x']-b['x'])**2+(a['y']-b['y'])**2+(a['z']-b['z'])**2)**.5-47)<.001
    page.click('#assembly')
    page.screenshot(path='dist/SurfaceLoop.png')
    page.keyboard.press('Escape')
    page.set_input_files('#file','examples/Coupled-clearances.omega3d')
    page.click('#parts button:nth-child(4)')
    width=page.get_by_label('Width',exact=True)
    width.fill('42')
    width.blur()
    updated=parts()
    assert abs(updated[2]['x']-updated[0]['x']-36.3)<1e-6
    assert abs(updated[2]['z']-47.0139341047)<1e-6
    page.click('#front')
    page.screenshot(path='dist/Coupled.png')
    width.fill('300')
    width.blur()
    assert parts()==updated
    page.click('#undo')
    assert parts()[3]['w']==36
    page.click('#assembly')
    minimum=page.get_by_label('Minimum clearance 2 to 1',exact=True)
    minimum.fill('0.5')
    minimum.blur()
    protected=parts()
    assert protected[0]['links'][0]['minGap']==0.5
    width.fill('42')
    width.blur()
    assert parts()==protected
    page.click('#assembly')
    assert minimum.input_value()=='0.5'
    page.screenshot(path='dist/Minimum.png')
    minimum.fill('')
    minimum.blur()
    width.fill('42')
    width.blur()
    assert abs(parts()[0]['links'][0]['gap']-0.3)<1e-6
    browser.close()
