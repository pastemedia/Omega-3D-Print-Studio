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
const {sliceNative,sliceResin}=require('./engine.cjs')
const fs=require('node:fs')
const job=JSON.parse(fs.readFileSync(0,'utf8'))
const task=job.format==='resin'?sliceResin(process.argv[1],job):sliceNative(process.argv[1],fs.readFileSync('fixture.ini','utf8'),job)
task.then(({report})=>console.log(JSON.stringify({report})))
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
    page.add_init_script("""window.production={slice:job=>window.sliceJob(job),
        network:async request=>request.token ? {file:'test.gcode'} :
        {state:'Operational',percent:null,token:'local-test'}}""")
    page.goto(f'http://127.0.0.1:{server.server_port}')
    # A single saved body with two disconnected shells passes the coarse bed check.
    code="""
import {part} from './model.mjs'
import {combine} from './boolean.mjs'
import init from 'manifold-3d'
const k=await init();k.setup()
const parts=[combine(k,{...part('Box'),x:-15,w:8,d:8,h:2},{...part('Box'),x:10,y:5,w:4,d:4,h:1,z:1},'add')]
console.log(JSON.stringify({version:1,bed:"Prusa SL1",parts}))
"""
    data=subprocess.check_output(['node','--input-type=module','-e',code])
    page.set_input_files('#file',dict(name='island.omega3d',mimeType='application/json',buffer=data))
    page.click('#slaOpen')
    page.fill('#slaNormal','2.5')
    page.fill('#slaInitial','30')
    page.click('#slaRun')
    page.wait_for_selector('#slaSave:enabled',timeout=90000)
    assert page.inner_text('#islandSummary').startswith('1 island')
    page.screenshot(path='dist/Island.png')
    with page.expect_download() as download:
        page.click('#islandCSV')
    rows=download.value.path().read_text().splitlines()
    assert len(rows)==2
    layer,z,x,y,area,pixels=map(float,rows[1].split(','))
    assert layer==21 and z==1.05 and abs(area-16)<0.5 and abs(x-12)<.15 and abs(y-3)<.15
    page.check('#slaTrees')
    assert page.is_hidden('#islandPanel') and page.is_disabled('#slaSave')
    browser.close()
    server.shutdown()
