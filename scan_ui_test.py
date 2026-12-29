"""Exercise the real scan renderer and exports with a recorded engine result."""

import base64
import io
import json
import sys
import zipfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

root = Path(sys.argv[1])
scan = json.loads((root / "scan.json").read_text())
texture = (root / "atlas.jpg").read_bytes()
Path("dist").mkdir(exist_ok=True)
with sync_playwright() as p:
    server = ThreadingHTTPServer(("127.0.0.1", 0), SimpleHTTPRequestHandler)
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(
        executable_path="/usr/bin/chromium", args=["--enable-unsafe-swiftshader"]
    )
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.expose_function(
        "getScan", lambda: dict(scan=scan, jpg=base64.b64encode(texture).decode())
    )
    page.add_init_script("""window.scanning={progress(){},cancel(){},async run(mode,detail){
      const {scan,jpg}=await getScan();
      if(scan.report.grid!==(detail==="fine"?128:80))throw Error("Detail mismatch");
      return {scan,atlas:Uint8Array.from(atob(jpg),s=>s.charCodeAt(0))};
    }}""")
    page.goto(f"http://127.0.0.1:{server.server_port}")
    page.click("#fresh")
    page.click("#scanOpen")
    if scan["report"]["grid"] == 128:
        page.select_option("#scanDetail", "fine")
    page.select_option("#scanBackground", scan["report"]["background"])
    page.click("#scanPick")
    page.wait_for_selector("#scanPick:enabled", timeout=90000)
    assert page.is_enabled("#scanAdd"), (page.inner_text("#scanStatus"), errors)
    page.fill("#scanMeasured", "100")
    page.screenshot(path="dist/Scan.png")
    page.check("#scanCameras")
    page.screenshot(path="dist/Scan-cameras.png")
    page.fill("#scanSize", "500")
    assert page.is_disabled("#scanAdd")
    page.fill("#scanSize", "75")
    page.fill("#scanMeasured", "75")
    page.fill("#scanPrinted", "74.5")
    assert "Print − original -0.50" in page.inner_text("#scanDifference")
    page.select_option("#scanAxis", "0")
    assert not page.input_value("#scanPrinted")
    page.fill("#scanMeasured", "75")
    page.select_option("#scanAxis", "2")
    assert page.input_value("#scanPrinted") == "74.5"
    # Keep mocked print readings out of the exported sample.
    page.fill("#scanPrinted", "")
    page.select_option("#scanAxis", "1")
    page.fill("#scanMeasured", "75")
    page.select_option("#scanAxis", "2")

    def download(button):
        with page.expect_download() as result:
            page.click(button)
        return result.value.path().read_bytes()

    archive = download("#scanExport")
    Path("dist/Scan.zip").write_bytes(archive)
    with zipfile.ZipFile(io.BytesIO(archive)) as z:
        assert z.read("atlas.jpg") == texture
        obj = z.read("scan.obj").decode()
        assert obj.count("\nf ") == len(scan["faces"]) // 3
        assert obj.count("\nvt ") == len(scan["faces"])
        assert b"map_Kd atlas.jpg" in z.read("scan.mtl")
        report = json.loads(z.read("cameras.json"))
        assert report["units"] == "mm" and report["dimensionCheck"]["measuredMm"] == 75
        assert report["dimensionCheck"]["axis"] == "Z"
        assert len(report["dimensionChecks"]) == 3
        assert all("printedMm" not in row for row in report["dimensionChecks"])
    page.click("#scanAdd")
    data = download("#save")
    Path("dist/Scan.omega3d").write_bytes(data)
    o = json.loads(data)["parts"][0]
    assert abs(max(o["w"], o["d"], o["h"]) - 75) < 0.01
    Path("dist/Scan.stl").write_bytes(download("#exportBtn"))
    assert not errors, errors
    browser.close()
    server.shutdown()
