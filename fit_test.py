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
    page.get_by_text("Box", exact=True).click()
    page.click("#linkCopy")
    project = json.loads(download("#save"))

    # Four independent boxes. Part 3 cuts into part 1 and touches part 2.
    page.set_input_files("#file", "examples/Interference.omega3d")
    page.click("#parts button:nth-child(4)")
    initial = parts()
    page.click("#assembly")
    page.click("#checkAssembly")
    expect(page.locator("#fitSummary")).to_contain_text("6 pairs checked · 1 overlap · 1 contact")
    page.fill("#fitLimit", "3")
    expect(page.locator("#fitCsv")).to_be_disabled()
    page.click("#fitRun")
    expect(page.locator("#fitSummary")).to_contain_text("1 below clearance")
    page.screenshot(path="dist/ProjectReview.png")
    csv = download("#fitCsv").decode()
    assert len(csv.splitlines()) == 7, csv
    assert "1,3,3,Overlap,0,2592" in csv.splitlines(), csv
    assert "2,4,3,Clearance,2,0" in csv.splitlines(), csv
    page.click("#fitPairs button")
    expect(page.locator("#reviewNote")).to_contain_text("2592 mm³")
    page.screenshot(path="dist/ProjectOverlap.png")
    page.click("#reviewClose")
    page.click("#checkAssembly")
    expect(page.locator("#fitLimit")).to_have_value("0")
    page.fill("#fitLimit", "21")
    page.click("#fitRun")
    expect(page.locator("#fitSummary")).to_contain_text("incomplete")
    expect(page.locator("#fitCsv")).to_be_disabled()
    page.keyboard.press("Escape")
    page.click("#cancelJoin")
    assert parts() == initial
    expect(page.locator("#roundDialog #fitPanel")).to_have_count(1)

    def inspect(gap):
        project["parts"][1].update(x=36 + gap, y=0, z=0)
        page.set_input_files(
            "#file",
            dict(
                name="fit.omega3d",
                mimeType="application/octet-stream",
                buffer=json.dumps(project).encode(),
            ),
        )
        page.click("#meshRound")
        page.click("#selectCorners")
        page.fill("#edgeRadius", "4")
        page.click("#roundPreview")
        expect(page.locator("#fitSummary")).to_contain_text(
            "pair checked", timeout=30000
        )
        page.click("#fitSummary")

    inspect(-2)
    expect(page.locator("#fitSummary")).to_contain_text("1 overlap")
    expect(page.locator("#fitPairs")).to_contain_text("Reduced overlap")
    expect(page.locator("#fitPairs")).to_contain_text("2,592 mm³")
    page.screenshot(path="dist/FitCheck.png")
    toggle = page.locator("#fitPairs button")
    toggle.click()
    expect(toggle).to_have_text("Hide intersection", timeout=30000)
    expect(page.locator("#filletStats")).to_contain_text("1,995.459")
    page.screenshot(path="dist/Intersection.png")
    page.click('[data-view="original"]')
    expect(page.locator("#filletStats")).to_contain_text("2,592 mm³ intersection")
    page.click('[data-view="result"]')
    toggle.click()
    expect(toggle).to_have_text("Show intersection")
    expect(page.locator("#filletStats")).to_contain_text("Summed Δ")
    page.click("#roundClose")
    inspect(0)
    expect(toggle).to_have_count(0)
    expect(page.locator("#fitSummary")).to_contain_text("0 overlaps · 1 contact")
    page.click("#roundClose")
    inspect(2)
    expect(page.locator("#fitPairs")).to_contain_text("No contact")
    page.fill("#fitLimit", "3")
    page.click("#fitRun")
    expect(page.locator("#fitPairs")).to_contain_text("2.0000 mm gap", timeout=30000)
    page.fill("#edgeRadius", "1")
    expect(page.locator("#fitPanel")).to_be_hidden()
    page.click("#roundClose")
    assert parts() == project["parts"]
    assert not errors, errors
    print("Overlap, contact, near miss, invalidation and cancellation passed")
