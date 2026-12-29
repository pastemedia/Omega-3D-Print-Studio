"""Browser checks for sketch, brush, calibration and production controls."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    server = ThreadingHTTPServer(("127.0.0.1", 0), SimpleHTTPRequestHandler)
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path="/usr/bin/chromium", args=["--enable-unsafe-swiftshader"])
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script("""window.production={slice:async job=>{
        window.job=job; return {error:'Captured for review'}
    }}""")
    page.goto(f"http://127.0.0.1:{server.server_port}")
    page.click("#fresh")
    page.select_option("#printer", "Prusa XL 2T")
    page.click("#cal")
    page.click("#cube")
    page.click("#cal")
    page.click("#repeatCube summary")
    for n, value in [(2,"19.9"), (3,"19.8")]:
        for axis in "XYZ":
            page.fill(f"#cube{n}{axis}", value)
    assert "19.90" in page.inner_text("#cubeRange")
    page.click("#useMedian")
    assert float(page.input_value("#mx")) == 19.9
    page.click("#closeCal")
    page.click("#sculpt summary")
    page.check("#dynamic")
    page.check("#relativeDetail")
    assert page.is_disabled("#detail")
    page.click("#sculpt summary")
    page.click("#make")
    page.click("#process summary")
    page.select_option("[name=support_material]", "1")
    page.click("#supportOptions summary")
    page.select_option("[name=support_material_style]", "organic")
    page.fill("[name=support_material_interface_extruder]", "2")
    assert "Auto wipe" in page.inner_text("#planning")
    page.click("#native")
    page.wait_for_function("window.job?.settings?.support_material_interface_extruder===2")
    assert page.evaluate("window.job.settings.support_material_style") == "organic"
    page.click("#closeProd")
    page.select_option("#printer", "Prusa SL1S SPEED")
    page.click("#slaOpen")
    page.check("#slaTrees")
    page.fill("#slaDensity","125")
    page.fill("#slaNormal","2.5")
    page.fill("#slaInitial","30")
    page.click("#slaRun")
    page.wait_for_function("window.job?.settings?.supportDensity===125")
    page.click("#slaClose")
    page.set_input_files("#file", "examples/Travel.omega3d")
    page.wait_for_selector("#parts button:nth-child(2)")
    page.click("#assembly")
    page.check("#guardEnable")
    page.check("#guardTravel")
    page.select_option("#relation", "Below")
    page.fill("#gap", "3")
    page.click("#mate")
    page.wait_for_selector('#guardStatus:has-text("Path crosses material")')
    page.click("#guardDismiss")
    assert float(page.get_by_label("Base Z", exact=True).input_value()) == 60
    page.click("#Sketch")
    page.locator("#params .edge select").first.select_option("EqualParallel")
    page.get_by_label("A reference edge").select_option("2")
    assert not errors, errors
    browser.close()
    server.shutdown()
    print("Sketch, mate travel, brush, calibration and support controls passed")
