from pathlib import Path
from playwright.sync_api import sync_playwright
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
import json
server=ThreadingHTTPServer(('127.0.0.1',0),SimpleHTTPRequestHandler)
Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--enable-unsafe-swiftshader'])
    page=browser.new_page(viewport={'width':1440,'height':920})
    page.on('pageerror',lambda e:print(e))
    page.on('dialog',lambda d:(print(d.message),d.dismiss()))
    page.set_default_timeout(35000)
    page.goto(f'http://127.0.0.1:{server.server_port}')
    Path('dist').mkdir(exist_ok=True)
    def save():
        with page.expect_download() as info:
            page.click('#save')
        return info.value.path().read_bytes()
    page.click('#fresh')
    page.click('#Sketch')
    page.get_by_label("Insert vertex on edge").select_option("0")
    page.get_by_text("+ Vertex",exact=True).click()
    assert page.locator("#drawing circle").count()==6
    assert page.get_by_label("B Y",exact=True).input_value()=="-16"
    assert page.get_by_label("A length",exact=True).input_value()=="0"
    assert "AB H, AB length" in page.inner_text("#params")
    page.screenshot(path="dist/VertexEdit.png")
    page.get_by_text("Restore previous profile",exact=True).click()
    assert page.locator("#drawing circle").count()==5
    assert page.get_by_label("A length",exact=True).input_value()=="64"
    for _ in range(2):
        page.get_by_title('Remove vertex',exact=True).last.click()
    page.locator('#params .edge select').nth(1).select_option('')
    page.get_by_label('A length',exact=True).fill('100')
    page.get_by_label('B X',exact=True).fill('100')
    page.get_by_title('Fix B at entered coordinates').click()
    page.get_by_label('B length',exact=True).fill('0')
    page.get_by_label('C X',exact=True).fill('0')
    page.get_by_label('C Y',exact=True).fill('0')
    page.get_by_text('+ Point dimension',exact=True).click()
    page.get_by_label('Dimension 1 mm').fill('25')
    assert 'needs a direction' in page.inner_text('#cadStatus')
    page.get_by_label('Start angle 1').fill('-90')
    page.get_by_text('Set start angle',exact=True).click()
    assert float(page.get_by_label('C Y',exact=True).input_value())==-25
    assert float(page.get_by_label('C X',exact=True).input_value())==0
    assert '1 local degree of freedom' in page.inner_text('#cadStatus')
    page.screenshot(path='dist/StartAngle.png')
    page.get_by_title('Remove dimension',exact=True).click()
    page.get_by_label('C X',exact=True).fill('50')
    page.get_by_label('C Y',exact=True).fill('10')
    for vertex in ['B','C']:
        page.get_by_label(vertex+' length',exact=True).fill(str(2504**.5))
    page.get_by_text('Apply constraints',exact=True).click()
    assert abs(float(page.get_by_label('C Y',exact=True).input_value())-2)<1e-6
    page.click('#rebuild')
    page.wait_for_selector('#commitFeature:enabled')
    page.click('#commitFeature')
    feature=json.loads(save())['parts'][0]['feature']
    assert abs(feature['points'][2][1]-2)<1e-6
    for tool in ['Sketch','Loft','Sweep','Fillet']:
        page.click('#fresh')
        page.click('#'+tool)
        if tool=='Sketch':
            status=page.locator('#cadStatus')
            assert '0 degrees of freedom' in status.inner_text()
            page.get_by_label('A length').fill('0')
            assert '1 local degree of freedom' in status.inner_text()
            assert 'B X, C X' in status.inner_text()
            assert page.locator('#drawing circle[fill="#58baff"]').count()==2
            page.screenshot(path='dist/SketchFreedom.png')
            page.get_by_label('A length').fill('64')
            page.get_by_text('+ Point dimension',exact=True).click()
            page.get_by_label('Dimension 1 kind').select_option('ΔX')
            page.get_by_label('Dimension 1 mm').fill('64')
            assert 'Dependent at this position · Dimension 1' in status.inner_text()
            page.get_by_label('Dimension 1 mm').fill('70')
            assert 'Dimension 1 (AC)' in status.inner_text()
            assert page.is_disabled('#commitFeature')
            page.get_by_title('Remove dimension',exact=True).click()
            assert '0 degrees of freedom' in status.inner_text()
            page.locator('#params .edge select').first.select_option('Turn')
            page.get_by_label('A reference edge').select_option('4')
            page.get_by_label('A angle in degrees').fill('90')
            page.get_by_label('A length').fill('70')
            page.get_by_text('+ Point dimension',exact=True).click()
            page.get_by_label('Dimension 1 kind').select_option('ΔX')
            page.get_by_label('Dimension 1 mm').fill('70')
            page.screenshot(path='dist/Sketch.png')
            page.click('#rebuild')
        try:
            page.wait_for_selector('#commitFeature:enabled')
        except:
            print(tool,page.inner_text('#cadStatus'))
            raise
        print(tool,page.inner_text('#cadStatus'))
        page.screenshot(path='dist/'+tool+'Editor.png')
        if tool=='Sketch':
            with page.expect_download() as step:
                page.click('#stepOut')
            assert step.value.path().read_bytes().startswith(b'ISO-10303-21')
        page.click('#commitFeature')
        if tool=='Sketch':
            feature=json.loads(save())['parts'][0]['feature']
            assert feature['rules'][0]=='Turn:4:90'
            assert feature['dimensions']==[dict(kind='ΔX',a=0,b=2,value=70)]
        if tool=='Loft':
            page.screenshot(path='dist/Workspace.png')
            data=save()
            page.click('#fresh')
            page.set_input_files('#file',{'name':'loft.omega3d','mimeType':'application/json','buffer':data})
            page.click('.revise')
            page.get_by_label('Twist °').fill('12')
            page.click('#rebuild')
            page.click('#commitFeature')
            assert json.loads(save())['parts'][0]['feature']['twist']==12
    page.click('#copy')
    page.click('#assembly')
    page.select_option('#relation','Side')
    page.fill('#gap','4')
    page.click('#mate')
    page.get_by_label('X',exact=True).fill('50')
    page.get_by_label('X',exact=True).press('Enter')
    a,b=json.loads(save())['parts']
    assert a['group']==b['group'] and abs(b['x']-a['x']-a['w']-4)<.01
    page.click('#copy')
    assert 'group' not in json.loads(save())['parts'][-1]
    page.click('#undo')
    page.click('#assembly')
    page.click('#split')
    assert not any('group' in o for o in json.loads(save())['parts'])
    page.click('#fresh')
    page.click('#Fillet')
    page.click('.operations summary')
    page.get_by_label('Add Boss').click()
    page.get_by_label('Operation 1 diameter').fill('14')
    page.get_by_label('Add Hole').click()
    page.get_by_label('Operation 2 earlier').click()
    page.get_by_label('Operation 2 enabled').uncheck()
    page.click('#rebuild')
    page.click('#commitFeature')
    data=save()
    ops=json.loads(data)['parts'][0]['feature']['operations']
    assert [op['kind'] for op in ops]==['Hole','Boss'] and not ops[1]['enabled']
    page.click('#fresh')
    page.set_input_files('#file',dict(name='history.omega3d',mimeType='application/json',buffer=data))
    page.click('.revise')
    page.get_by_label('Operation 2 enabled').check()
    page.get_by_label('Operation 2 earlier').click()
    assert page.get_by_label('Operation 1 diameter').input_value()=='14'
    page.click('#rebuild')
    page.wait_for_selector('#commitFeature:enabled')
    page.screenshot(path='dist/History.png')
    with page.expect_download() as step:
        page.click('#stepOut')
    assert b'CYLINDRICAL_SURFACE' in step.value.path().read_bytes()
    page.click('#commitFeature')
    assert json.loads(save())['parts'][0]['feature']['operations'][0]['enabled']
    page.click('#fresh')
    page.click('#Sketch')
    page.click('.operations summary')
    page.get_by_label('Add Hole').click()
    def field(key):
        return page.get_by_label("Operation 1 "+key, exact=True)
    field("Section").select_option("Slot")
    field("diameter").fill("3")
    field("span").fill("7")
    field("Plane").select_option("Oriented")
    field("z").fill("6")
    field("tilt").fill("10")
    field("x").fill("24")
    field("y").fill("20")
    field("Pattern").select_option("Polar")
    field("count").fill("6")
    page.click("#rebuild")
    page.wait_for_selector("#commitFeature:enabled")
    with page.expect_download() as step:
        page.click("#stepOut")
    assert b"CYLINDRICAL_SURFACE" in step.value.path().read_bytes()
    page.screenshot(path="dist/OrientedPattern.png")
    page.click("#commitFeature")
    data=save()
    page.click("#fresh")
    page.set_input_files("#file",dict(name="pattern.omega3d",mimeType="application/json",buffer=data))
    page.click(".revise")
    assert field("tilt").input_value()=="10" and field("count").input_value()=="6"
    assert field("Section").input_value()=="Slot"
    browser.close()
