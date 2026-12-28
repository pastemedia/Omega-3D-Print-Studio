"""Exercise the production panel via Chromium and the bundled native engine.
Supply an absolute path to the PrusaSlicer CLI. The test fixture is not printable.
"""
import json
import subprocess
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

layers={}
complete_shutdown=False
def slice_job(job):
    code = """
const {sliceNative,sliceResin}=require('./engine.cjs')
const fs=require('node:fs')
const job=JSON.parse(fs.readFileSync(0,'utf8'))
const task=job.format==='resin'?sliceResin(process.argv[1],job):sliceNative(process.argv[1],fs.readFileSync('fixture.ini','utf8').replace('end_gcode = M104 S0',job.testShutdown?'end_gcode = M104 T0 S0\\\\nM104 T1 S0\\\\nM140 S0':'end_gcode = M104 T0 S200'),job)
task.then(({report,layer})=>{
 const previews={}
 if(layer)for(const i of [1,report.path.layers,report.path.peakLayer,...report.path.flowLayers.flatMap((r,i)=>r.over?[i+1]:[])]){
 const r=layer(i)
 previews[i]={...r,segments:[...r.segments],curved:[...r.curved],rates:[...r.rates]}
 }
 console.log(JSON.stringify({report,previews}))
})
"""
    job['testShutdown']=complete_shutdown
    result=json.loads(subprocess.check_output(
        ['node','-e',code,sys.argv[1]],input=json.dumps(job),text=True))

    layers.clear()
    layers.update(result.pop('previews'))
    return result

with sync_playwright() as p:
    server=ThreadingHTTPServer(('127.0.0.1',0),SimpleHTTPRequestHandler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--enable-unsafe-swiftshader'])
    page=browser.new_page(viewport={'width':1440,'height':900})
    page.on('pageerror',lambda e:print(e))
    page.expose_function('sliceJob',slice_job)
    page.expose_function('layerJob',lambda n:layers[str(n)])
    page.add_init_script("""window.production={layer:n=>window.layerJob(n),slice:job=>window.sliceJob(job),
        network:async request=>request.token ? {file:'test.gcode'} :
        {state:'Operational',percent:null,token:'local-test'}}""")
    page.goto(f'http://127.0.0.1:{server.server_port}')
    page.click('#fresh')
    page.select_option('#printer','Prusa XL 2T')
    page.click('#cal')
    page.click('#cube')
    page.click('#cal')
    page.fill('#mx','19.8')
    page.click('#applyCal')
    assert abs(float(page.get_by_label('Width',exact=True).input_value())-400/19.8)<.00001
    page.click('#undo')
    page.click('#copy')
    page.locator('input[type=color]').evaluate("(el)=>{el.value='#ee5522';el.dispatchEvent(new Event('change'))}")
    for field,value in [('X','40'),('Y','0'),('Height','1')]:
        control=page.get_by_label(field,exact=True)
        control.fill(value)
        control.press('Enter')
    page.click('#make')
    assert 'Auto wipe' in page.inner_text('#planning')
    page.locator('#routes select').last.select_option('1')
    assert 'Single tool' in page.inner_text('#planning')
    page.locator('#routes select').last.select_option('2')
    page.locator('#prices input').last.fill('1600')
    page.click('#process summary')
    page.fill('[name=perimeters]','3')
    page.fill('[name=fill_density]','23')
    page.select_option('[name=fill_pattern]','gyroid')
    page.fill('[name=max_volumetric_speed]','5.5')
    page.click('#native')
    page.wait_for_selector('#saveJob:enabled')
    assert page.is_hidden('#transfer')
    assert 'Upload held' in page.inner_text('#jobStatus')
    assert 'M104 line' in page.inner_text('#jobStatus')
    Path('dist').mkdir(exist_ok=True)
    page.screenshot(path='dist/HeaterHold.png')
    complete_shutdown=True
    page.click('#native')
    page.wait_for_selector('#transfer:visible')
    assert 'Upload held' not in page.inner_text('#jobStatus')
    assert '3 walls · 23% · gyroid' in page.inner_text('#cost')
    assert 'Tower included' in page.inner_text('#cost')
    Path('dist').mkdir(exist_ok=True)
    page.screenshot(path='dist/Production.png')
    page.click('#pathOpen')
    page.wait_for_selector('#pathStatus:has-text("Layer 1 /")')
    assert "nozzle 200" in page.inner_text('#pathHeat')
    page.check('#pathTravel')
    assert "T1" in page.inner_text("#toolKey")
    page.screenshot(path="dist/FirstLayer.png")
    page.locator('#pathLayer').press('End')
    last=page.locator('#pathLayer').get_attribute('max')
    page.wait_for_selector(f'#pathStatus:has-text("Layer {last} /")')
    page.screenshot(path="dist/Toolpaths.png")
    page.check('#pathFlow')
    assert '5.5 limit' in page.inner_text('#flowTools'),page.inner_text('#flowTools')
    with page.expect_download() as output:
        page.click('#flowSave')
    rows=output.value.path().read_text().splitlines()[1:]
    assert len(rows)==int(last)
    peak=max(rows,key=lambda line:float(line.split(',')[1] or 0)).split(',')
    page.click('#peakLayer')
    page.wait_for_selector(f'#pathStatus:has-text("Layer {peak[0]} /")')
    assert 'line '+peak[3] in page.inner_text('#flowReadout')
    page.screenshot(path="dist/Flow.png")
    flagged=[int(row.split(',')[0]) for row in rows if int(row.split(',')[4])]
    if flagged:
        page.click('#nextFlow')
        selected=next((n for n in flagged if n>int(peak[0])),flagged[0])
        page.wait_for_selector(f'#pathStatus:has-text("Layer {selected} /")')
        assert 'First flagged line' in page.inner_text('#flowReadout')
    page.uncheck('#pathFlow')
    page.locator('#pathProgress').press('Home')
    assert '0 /' in page.inner_text('#pathStatus')
    page.click('#pathClose')
    page.click('#transfer')
    page.fill('#netHost','http://192.168.1.12:5000')
    page.check('#netHttp')
    page.fill('#netKey','example-api-key')
    page.click('#netCheck')
    page.wait_for_selector('#netUpload:enabled')
    assert 'Operational' in page.inner_text('#netStatus')
    page.screenshot(path='dist/Network.png')
    page.select_option('#netService','Moonraker')
    assert page.is_disabled('#netUpload') and not page.input_value('#netKey')
    assert not page.is_checked('#netHttp')
    page.fill('#netHost','https://printer.local')
    page.fill('#netKey','example-api-key')
    page.click('#netCheck')
    page.click('#netUpload')
    assert 'test.gcode' in page.inner_text('#netStatus')
    assert not page.input_value('#netKey')
    page.fill('#netKey','discard-on-close')
    page.click('#netClose')
    from playwright.sync_api import expect
    expect(page.locator("#netKey")).to_have_value("")
    page.locator('#prices input').first.fill('1900')
    assert page.is_hidden('#transfer')
    assert page.is_hidden("#pathOpen")
    assert page.is_disabled('#saveJob')
    page.click('#closeProd')
    page.click('#fresh')
    page.select_option('#printer','Mars 5 Ultra')
    assert page.is_hidden('#slaOpen')
    page.select_option('#printer','Prusa XL 2T')
    page.get_by_text('Cylinder',exact=True).click()
    height=page.get_by_label('Height',exact=True)
    height.fill('1')
    height.press('Enter')
    page.click('#make')
    if not page.locator('#process').evaluate('(el)=>el.open'):
        page.click('#process summary')
    page.select_option('[name=arc_fitting]','emit_center')
    page.click('#native')
    page.wait_for_selector('#saveJob:enabled')
    page.click('#pathOpen')
    page.wait_for_selector('#pathStatus:has-text("Layer 1 /")')
    page.check('#pathCurves')
    assert not page.inner_text('#pathTotals').startswith('0 arcs')
    page.locator('#pathLayer').press('End')
    page.wait_for_selector('#pathStatus:has-text("Layer 5 /")')
    page.screenshot(path='dist/Arcs.png')
    page.click('#pathClose')
    page.click('#closeProd')
    page.click('#fresh')
    page.select_option('#printer','Prusa SL1S SPEED')
    page.get_by_text('Box',exact=True).click()
    height=page.get_by_label('Height',exact=True)
    height.fill('1')
    height.press('Enter')
    page.click('#slaOpen')
    page.click('#slaRun')
    assert page.is_disabled('#slaSave')
    page.fill('#slaNormal','2.5')
    page.fill('#slaInitial','30')
    page.fill('#slaFade','5')
    page.check('#slaTrees')
    page.click('#slaRun')
    page.wait_for_selector('#slaSave:enabled',timeout=90000)
    assert '160 layers' in page.inner_text('#slaStatus')
    assert page.is_visible('#islandPanel')
    print(page.inner_text('#islandSummary'))
    page.screenshot(path='dist/NativeResin.png')
    page.fill('#slaFade','6')
    assert page.is_hidden('#islandPanel')
    assert page.is_disabled('#slaSave')
    browser.close()
