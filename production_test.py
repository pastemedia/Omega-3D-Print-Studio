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

def slice_job(job):
    code = """
const {sliceNative}=require('./engine.cjs')
const fs=require('node:fs')
sliceNative(process.argv[1],fs.readFileSync('fixture.ini','utf8'),
JSON.parse(fs.readFileSync(0,'utf8'))).then(({report})=>console.log(JSON.stringify({report})))
"""
    return json.loads(subprocess.check_output(
        ['node','-e',code,sys.argv[1]],input=json.dumps(job),text=True))

with sync_playwright() as p:
    server=ThreadingHTTPServer(('127.0.0.1',0),SimpleHTTPRequestHandler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--enable-unsafe-swiftshader'])
    page=browser.new_page(viewport={'width':1440,'height':900})
    page.on('pageerror',lambda e:print(e))
    page.expose_function('sliceJob',slice_job)
    page.add_init_script('window.production={slice:job=>window.sliceJob(job)}')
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
    page.click('#native')
    page.wait_for_selector('#saveJob:enabled')
    assert '3 walls · 23% · gyroid' in page.inner_text('#cost')
    assert 'Tower included' in page.inner_text('#cost')
    Path('dist').mkdir(exist_ok=True)
    page.screenshot(path='dist/Production.png')
    page.locator('#prices input').first.fill('1900')
    assert page.is_disabled('#saveJob')
    browser.close()
