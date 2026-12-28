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
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("console",lambda m:errors.append(m.text) if m.type=="error" and "404" not in m.text else None)
    # Hold the first worker request to reproduce pointerup during meshing.
    page.add_init_script("""window.Worker=class extends Worker {
      postMessage(data,...rest){
        if(data.action==="Raise" && data.o) {
            const copy=structuredClone(data)
            window.sendStroke=()=>super.postMessage(copy,...rest)
        } else super.postMessage(data,...rest)
      }
    }""")
    page.goto(f'http://127.0.0.1:{server.server_port}')
    def download(button):
        with page.expect_download() as grab:
            page.click(button)
        return grab.value.path().read_bytes()
    def parts():
        return json.loads(download('#save'))['parts']
    page.click('#fresh')
    page.get_by_text('Box',exact=True).click()
    page.click('#fit')
    page.click('#sculpt summary')
    page.check('#dynamic')
    page.check('#mirror')
    page.select_option('#brush','Raise')
    page.fill('#strength','1')
    before=parts()
    b=page.locator('main canvas').bounding_box()
    x,y=b['x']+b['width']/2,b['y']+b['height']/2
    def drag():
        page.mouse.move(x-35,y)
        page.mouse.down()
        page.mouse.move(x+35,y,steps=5)
    drag()
    page.keyboard.press('Escape')
    page.mouse.up()
    assert parts()==before
    page.mouse.click(x,y)
    page.click('#cancelStroke')
    assert parts()==before
    drag()
    page.mouse.up()
    page.wait_for_selector('#pendingStroke[open]')
    page.evaluate("window.sendStroke()")
    page.wait_for_selector('#feedback:has-text("Raise applied")')
    quick=parts()
    assert quick[0]['kind']=='Solid'
    page.click('#undo')
    assert parts()==before
    drag()
    page.evaluate("window.sendStroke()")
    page.wait_for_selector('#hint:has-text("Release to commit"):has-text("Live")')
    page.screenshot(path='dist/Brush.png')
    page.mouse.up()
    assert parts()==quick
    page.click('#undo')
    page.fill('#strength','0')
    page.mouse.click(x,y)
    page.evaluate("window.sendStroke()")
    page.wait_for_selector('#feedback:has-text("Radius must")')
    assert parts()==before
    session=page.context.new_cdp_session(page)
    def tap(force):
        for kind in ("mousePressed", "mouseReleased"):
            session.send("Input.dispatchMouseEvent",dict(type=kind,x=x,y=y,button="left",buttons=int(kind=="mousePressed"),pointerType="pen",force=force,clickCount=1))
        page.wait_for_selector('#pendingStroke[open]')
        page.evaluate("window.sendStroke()")
        page.wait_for_selector('#pendingStroke', state='hidden')
        result=parts()
        assert result[0]['kind']=='Solid'
        page.click('#undo')
        return result
    page.fill('#strength','1')
    quarter=tap(0.25)
    full=tap(1)
    assert quarter!=full
    page.uncheck('#penPressure')
    assert tap(0.25)==full
    page.fill('#strength','0.25')
    assert tap(1)==quarter
    assert not errors, errors
    browser.close()
    server.shutdown()
