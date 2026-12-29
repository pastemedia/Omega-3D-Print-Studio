from playwright.sync_api import sync_playwright, expect
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
import json

with sync_playwright() as p:
    server = ThreadingHTTPServer(("127.0.0.1", 0), SimpleHTTPRequestHandler)
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(
        executable_path="/usr/bin/chromium",
        args=["--no-sandbox", "--enable-unsafe-swiftshader"],
    )
    page = browser.new_page(viewport={"width": 1400, "height": 890})
    page.on("pageerror", lambda e: print(e))
    page.on("dialog", lambda d: (print(d.message), d.dismiss()))
    page.set_default_timeout(30000)
    page.goto(f"http://127.0.0.1:{server.server_port}")

    def download(button):
        with page.expect_download() as grab:
            page.click(button)
        return grab.value.path().read_bytes()

    def parts():
        return json.loads(download("#save"))["parts"]

    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.click("#fresh")
    page.set_input_files("#file", "examples/Interference.omega3d")
    page.click("#parts button:nth-child(4)")
    initial = parts()
    page.click("#assembly")
    page.check("#guardEnable")
    page.click("#cancelJoin")
    x = page.get_by_label("X", exact=True)

    def move(value):
        x.fill(str(value))
        x.blur()

    def blocked(pair):
        expect(page.locator("#guardStatus")).to_contain_text(pair, timeout=20000)
        page.screenshot(path="dist/Guard.png")
        page.click("#guardDismiss")
    # Delay a simulated worker response to exercise cancel and error handling.
    page.evaluate("""() => {
      window.NativeWorker = window.Worker
      window.Worker = class {
        constructor(){ window.pendingGuard = this }
        postMessage(){}
        terminate(){}
      }
    }""")
    move(53)
    page.click("#guardDismiss")
    page.evaluate("pendingGuard.onmessage({data:{blocked:[]}})")
    assert parts() == initial
    move(53)
    page.evaluate("pendingGuard.onerror()")
    expect(page.locator("#guardStatus")).to_contain_text("Edit cancelled")
    page.click("#guardDismiss")
    assert parts() == initial
    page.evaluate("() => { window.Worker = window.NativeWorker }")
    # The destination is clear. Reaching it crosses three other boxes.
    page.click("#assembly")
    page.check("#guardTravel")
    page.click("#cancelJoin")
    move(-95)
    expect(page.locator("#guardStatus")).to_contain_text("Parts 2 + 4 · Path crosses material")
    page.screenshot(path="dist/Travel.png")
    page.click("#guardDismiss")
    assert parts() == initial
    move(53)
    page.wait_for_selector("#guardDialog", state="hidden")
    assert parts()[3]["x"] == 53
    page.click("#undo")
    page.click("#assembly")
    page.uncheck("#guardTravel")
    page.click("#cancelJoin")
    move(-95)
    page.wait_for_selector("#guardDialog", state="hidden")
    assert parts()[3]["x"] == -95
    page.click("#undo")
    assert parts() == initial
    move(52)
    blocked("Parts 2 + 4 · New overlap · 0 → 1296")
    assert parts() == initial
    move(53)
    page.wait_for_selector("#guardDialog", state="hidden")
    assert parts()[3]["x"] == 53
    page.click("#undo")
    assert parts() == initial
    page.click("#parts button:nth-child(3)")
    move(-20)
    blocked("Parts 1 + 3 · Increased overlap")
    assert parts() == initial
    page.set_input_files("#file", "examples/Coupled-clearances.omega3d")
    expect(page.locator("#parts button:nth-child(4)")).to_contain_text("Box 4 · A3")
    page.click("#parts button:nth-child(4)")
    initial = parts()
    width = page.get_by_label("Width", exact=True)
    width.fill("48")
    width.blur()
    blocked("Parts 1 + 2")
    assert parts() == initial
    page.click("#assembly")
    gap = page.get_by_label("Mate clearance 4 to 3", exact=True)
    gap.fill("-1")
    gap.blur()
    blocked("Parts 3 + 4")
    assert parts() == initial
    page.click("#assembly")
    page.uncheck("#guardEnable")
    page.click("#cancelJoin")
    width.fill("48")
    width.blur()
    assert parts()[3]["w"] == 48
    page.set_input_files("#file", "examples/Travel.omega3d")
    page.wait_for_selector("#parts button:nth-child(4)", state="detached")
    page.click("#assembly")
    page.check("#guardEnable")
    page.check("#guardTravel")
    page.click("#cancelJoin")
    page.get_by_text("Drop to bed", exact=True).click()
    expect(page.locator("#guardStatus")).to_contain_text("Parts 1 + 2 · Path crosses material")
    page.click("#guardDismiss")
    assert parts()[0]["z"] == 60
    move(60)
    page.wait_for_selector("#guardDialog", state="hidden")
    page.get_by_text("Drop to bed", exact=True).click()
    page.wait_for_selector("#guardDialog", state="hidden")
    assert parts()[0]["z"] == 0
    page.set_input_files("#file", "examples/Rotation.omega3d")
    expect(width).to_have_value("100")
    initial = parts()
    page.click("#assembly")
    page.check("#guardRotation")
    page.click("#cancelJoin")
    angle = page.get_by_label("Z axis", exact=True)
    for degrees in ("90", "360"):
        angle.fill(degrees)
        angle.blur()
        expect(page.locator("#guardStatus")).to_contain_text("Rotation overlaps at 45°")
        page.screenshot(path="dist/Rotation.png")
        page.click("#guardDismiss")
        assert parts() == initial
    angle.fill("-90")
    angle.blur()
    page.wait_for_selector("#guardDialog", state="hidden")
    assert parts()[0]["angle"] == -90
    page.click("#undo")
    assert parts() == initial
    assert not errors, errors
    browser.close()
