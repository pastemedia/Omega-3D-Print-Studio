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
    import statistics
    page.add_init_script("""
      window.Worker=class extends Worker {
        postMessage(data,...rest){
          if(data.action==="Raise" && data.o) {
            const copy=structuredClone(data)
            window.sendStroke=()=>super.postMessage(copy,...rest)
          } else super.postMessage(data,...rest)
        }
      }
      window.addEventListener('pointerup',()=>window.t0=performance.now(),true)
      window.addEventListener('pointerup',()=>window.elapsed=performance.now()-window.t0)
    """)
    page.goto(f'http://127.0.0.1:{server.server_port}')
    page.click('#fresh')
    page.get_by_text('Box',exact=True).click()
    page.click('#fit')
    page.click('#sculpt summary')
    page.check('#dynamic')
    page.select_option('#brush','Raise')
    page.fill('#detail','1')
    times=[]
    for i in range(6):
        page.locator("main canvas").click()
        times.append(page.evaluate("window.elapsed"))
        if page.locator("#pendingStroke[open]").count():
            page.evaluate("window.sendStroke()")
            page.wait_for_selector('#pendingStroke',state="hidden")
        assert 'Raise applied' in page.inner_text('#feedback')
        page.click('#undo')
    print("pointerup ms",times,"median excluding warmup",statistics.median(times[1:]))
    browser.close()
    server.shutdown()
