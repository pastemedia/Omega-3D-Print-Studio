"""Exercise picture import with a generated asymmetric gradient fixture."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright
from pathlib import Path
import json, struct, base64

Path("dist").mkdir(exist_ok=True)
with sync_playwright() as p:
    server = ThreadingHTTPServer(("127.0.0.1", 0), SimpleHTTPRequestHandler)
    Thread(target=server.serve_forever, daemon=True).start()
    browser=p.chromium.launch(executable_path="/usr/bin/chromium",args=["--enable-unsafe-swiftshader"])
    page=browser.new_page(viewport={"width":1440,"height":900})
    errors=[]
    page.on("pageerror",lambda e: errors.append(str(e)))
    page.goto(f"http://127.0.0.1:{server.server_port}")
    page.click("#fresh")
    page.click("#photoOpen")
    data=page.evaluate("""()=>{
        const c=document.createElement('canvas');c.width=480;c.height=320;
        const ctx=c.getContext('2d');
        ctx.fillStyle='#151515';ctx.fillRect(0,0,480,320);
        const g=ctx.createLinearGradient(0,30,0,300);
        g.addColorStop(0,'white');g.addColorStop(1,'#777');
        ctx.fillStyle=g;
        ctx.beginPath();ctx.arc(327,100,50,0,Math.PI*2);ctx.fill();
        ctx.beginPath();ctx.moveTo(28,280);ctx.lineTo(178,55);ctx.lineTo(286,210);
        ctx.lineTo(370,155);ctx.lineTo(450,280);ctx.closePath();ctx.fill();
        return c.toDataURL().split(',')[1];
    }""")
    page.set_input_files("#photoFile",dict(name="mountain.png",mimeType="image/png",buffer=base64.b64decode(data)))
    page.wait_for_selector("#photoApply:enabled")
    for mode in ["logo","lithophane","relief"]:
        page.select_option("#photoMode",mode)
        page.wait_for_selector("#photoApply:enabled")
        assert page.is_visible("#photoThreshold")== (mode=="logo")
    page.fill("#photoSize","900")
    page.wait_for_selector('#photoStatus:has-text("Reduce size")')
    page.fill("#photoSize","90")
    page.fill("#photoRise","5")
    page.wait_for_selector("#photoApply:enabled")
    assert "90.00 × 60.00" in page.inner_text("#photoStatus")
    page.screenshot(path="dist/Picture.png")
    page.click("#photoApply")
    def download(button):
        with page.expect_download() as result:
            page.click(button)
        return result.value.path().read_bytes()
    data=download("#save")
    obj=json.loads(data)["parts"][0]
    assert obj["kind"]=="Solid" and obj["w"]==90 and obj["d"]==60
    page.click("#undo")
    assert page.inner_text("#count")=="0"
    page.set_input_files("#file",dict(name="panel.omega3d",mimeType="application/json",buffer=data))
    page.wait_for_selector('#count:has-text("1")')
    stl=download("#exportBtn")
    triangles=struct.unpack_from("<I",stl,80)[0]
    assert len(stl)==84+50*triangles and triangles*3==len(obj["faces"])
    Path("dist/Picture.omega3d").write_bytes(data)
    Path("dist/Picture.stl").write_bytes(stl)
    assert not errors,errors
    print(triangles,"STL triangles")
    browser.close()
    server.shutdown()
