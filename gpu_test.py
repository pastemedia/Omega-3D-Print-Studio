from playwright.sync_api import sync_playwright
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from threading import Thread
import argparse
import json
import shutil
from pathlib import Path
from graphics_probe import probe

if not __debug__:
    raise RuntimeError("Run with Python assertions enabled")
parser = argparse.ArgumentParser()
parser.add_argument("--hardware", action="store_true")
parser.add_argument("--browser", default=shutil.which("chromium"))
args = parser.parse_args()
Path("dist").mkdir(exist_ok=True)

with sync_playwright() as p:
    server=ThreadingHTTPServer(('127.0.0.1',0),SimpleHTTPRequestHandler)
    Thread(target=server.serve_forever,daemon=True).start()
    browser = p.chromium.launch(
        executable_path=args.browser, headless=not args.hardware,
        args=[] if args.hardware else ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    )
    page=browser.new_page(viewport={'width':1400,'height':890})
    page.on('pageerror',lambda e:print(e))
    page.on('dialog',lambda d:(print(d.message),d.dismiss()))
    page.set_default_timeout(60000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("console",lambda m:errors.append(m.text) if m.type=="error" and "404" not in m.text else None)
    # Hold the geometry worker to isolate the vertex shader.
    page.add_init_script("""window.Worker=class extends Worker {
      postMessage(data,...rest){
        if(data.action && data.o) {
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
    page.get_by_text("Sphere", exact=True).click()
    page.click("#fit")
    page.click("#sculpt summary")
    page.check("#mirror")
    page.fill("#strength","5")
    page.fill("#radius","12")
    canvas=page.locator("main canvas")
    graphics = probe(browser, canvas)
    print(json.dumps(graphics), flush=True)
    if args.hardware and graphics["classification"] != "hardware-candidate":
        raise RuntimeError("Hardware acceleration could not be verified")
    b=canvas.bounding_box()
    x,y=b["x"]+b["width"]/2,b["y"]+b["height"]/2
    before=parts()
    def drag(action,enabled):
        page.select_option("#brush",action)
        page.set_checked("#gpuPreview",enabled)
        page.mouse.move(x-45,y)
        page.mouse.down()
        page.mouse.move(x+45,y,steps=4)
        assert not errors,errors
        hint=page.inner_text("#hint")
        assert ("GPU preview" in hint)==enabled,hint
        return canvas.screenshot()
    def finish(action):
        page.mouse.up()
        page.wait_for_selector("#pendingStroke[open]")
        page.evaluate("window.sendStroke()")
        page.wait_for_selector("#feedback:has-text('"+action+" applied')")
        result=parts()
        page.click("#undo")
        assert parts()==before
        return result
    original=drag("Raise",False)
    control=finish("Raise")
    preview=drag("Raise",True)
    assert original!=preview
    page.screenshot(path="dist/GpuStroke.png")
    assert finish("Raise")==control
    page.fill("#strength","0.5")
    for action in ["Inflate","Deflate","Smooth","Carve","Flatten","Crease","Pinch"]:
        page.set_checked("#frontOnly",action in ["Inflate","Smooth"])
        drag(action,False)
        expected=finish(action)
        low=drag(action,True)
        if action=="Inflate": page.screenshot(path="dist/GpuInflate.png")
        assert finish(action)==expected,action
        page.fill("#strength","2")
        assert drag(action,True)!=low,action
        page.keyboard.press("Escape")
        page.mouse.up()
        assert parts()==before
        page.fill("#strength","0.5")
    page.select_option("#brush","Raise")
    page.check("#dynamic")
    assert page.is_disabled("#gpuPreview")
    page.uncheck("#dynamic")
    assert page.is_enabled("#gpuPreview")
    page.check("#frontOnly")
    assert page.is_enabled("#gpuPreview")
    page.select_option("#brush","Raise")
    page.mouse.move(x,y)
    page.mouse.down()
    assert "GPU preview" in page.inner_text("#hint")
    page.keyboard.press("Escape")
    page.mouse.up()
    assert parts()==before
    assert not errors,errors
    assert probe(browser, canvas) == graphics, "Graphics context changed"
    print("Eight sculpt tools passed:", graphics["classification"])
    browser.close()
    server.shutdown()
