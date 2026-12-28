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

    page.click("#fresh")
    page.get_by_text("Box", exact=True).click()
    data = json.loads(download("#save"))
    outline = [(0, 0), (30, 0), (30, 10), (10, 10), (10, 30), (0, 30)]
    vertices = [
        v for z in (0, 20) for x, y in outline for v in (x - 15, y - 15, z - 10)
    ]
    faces = []
    for a, b, c in [(0, 1, 3), (1, 2, 3), (0, 3, 5), (3, 4, 5)]:
        faces.extend([a, c, b, a + 6, b + 6, c + 6])
    for i in range(6):
        j = (i + 1) % 6
        faces.extend([i, j, j + 6, i, j + 6, i + 6])
    data["parts"][0].update(
        kind="Solid", w=30, d=30, h=20, vertices=vertices, faces=faces
    )
    page.set_input_files(
        "#file",
        dict(
            name="bracket.omega3d",
            mimeType="application/octet-stream",
            buffer=json.dumps(data).encode(),
        ),
    )
    page.click("#meshRound")
    page.wait_for_selector('#edgeMessage:has-text("18 edges")')
    page.select_option("#edgeFilter", "outside")
    expect(page.locator("#edgeList button")).to_have_count(17)
    page.select_option("#edgeFilter", "inside")
    inside = page.locator("#edgeList button")
    expect(inside).to_have_count(1)
    inside.click()
    page.fill("#edgeRadius", "40")
    page.click("#roundApply")
    page.wait_for_selector('#edgeMessage:has-text("clearance")')
    page.fill("#edgeRadius", "2")
    page.select_option("#edgeFilter", "all")
    expect(page.locator("#edgeList [data-side=inside]")).to_have_attribute(
        "aria-pressed", "true"
    )
    page.click("#variable summary")
    page.locator("#edgeSizes input").first.fill("1")
    page.locator("#edgeSizes input").last.fill("4")
    page.screenshot(path="dist/InsideFillet.png")
    page.click("#roundPreview")
    expect(page.locator("#filletStats")).to_contain_text("Δ +30.169 mm³", timeout=30000)
    page.locator("#edgeSizes input").last.fill("3")
    expect(page.locator("[data-view=result]")).to_be_disabled()
    page.locator("#edgeSizes input").last.fill("4")
    page.click("#roundApply")
    page.wait_for_selector("#roundDialog", state="hidden")
    result = parts()[0]
    assert len(result["faces"]) > len(faces)
    page.click("#undo")
    assert parts()[0]["faces"] == faces
    page.click("#redo")
    assert parts()[0] == result
    print("Inside fillet, retry, variable radius, undo and redo passed")
    page.click("#fresh")
    page.get_by_text("Bushing", exact=True).click()
    page.click("#meshRound")
    expect(page.locator("#edgeFilter")).to_have_value("rims")
    expect(page.locator("#edgeList button")).to_have_count(4)
    page.locator("#edgeList button").filter(has_text="Bore").first.click()
    page.locator("#edgeList button").filter(has_text="Rim").first.click()
    page.click("#variable summary")
    expect(page.locator("#edgeSizes input")).to_have_count(2)
    page.locator("#edgeSizes input").first.fill("1.5")
    page.locator("#edgeSizes input").last.fill("2")
    page.screenshot(path="dist/Rims.png")
    page.click("#roundApply")
    page.wait_for_selector("#roundDialog", state="hidden")
    ring = parts()[0]
    assert ring["kind"] == "Solid" and len(ring["faces"]) > 10000
    page.click("#undo")
    assert parts()[0]["kind"] == "Bushing"
    print("Bore and rim selection, individual radii and undo passed")
    page.click("#fresh")
    page.get_by_text("Box", exact=True).click()
    page.click("#meshRound")
    page.click("#selectCorners")
    expect(page.locator("#edgeMessage")).to_contain_text("8 spherical corners")
    expect(page.locator("#edgeList [aria-pressed=true]")).to_have_count(12)
    page.fill("#edgeRadius", "19")
    page.click("#roundApply")
    expect(page.locator("#edgeMessage")).to_contain_text("available edge length")
    page.fill("#edgeRadius", "3")
    page.click("#resetEdges")
    page.click("#selectCorners")
    page.screenshot(path="dist/Corners.png")
    page.click("#roundApply")
    page.wait_for_selector("#roundDialog", state="hidden")
    box = parts()[0]
    assert box["kind"] == "Solid" and len(box["faces"]) > 3000
    page.click("#fit")
    page.wait_for_timeout(300)
    page.screenshot(path="dist/RoundedBox.png")
    page.click("#undo")
    assert parts()[0]["kind"] == "Box"
    print("Eight blended corners, clearance retry and undo passed")
    page.click("#meshRound")
    page.click("#selectCorners")
    expect(page.locator("#cornerTransition")).not_to_be_checked()
    page.click("#variable summary")
    page.locator("#edgeSizes input").first.fill("1")
    page.locator("#edgeSizes input").nth(1).fill("2")
    page.click("#roundApply")
    expect(page.locator("#edgeMessage")).to_contain_text("same constant")
    page.check("#cornerTransition")
    page.click("#variable summary")
    page.screenshot(path="dist/Transitions.png")
    page.click("#roundApply")
    page.wait_for_selector("#roundDialog", state="hidden")
    mixed = parts()[0]
    assert mixed["kind"] == "Solid" and len(mixed["faces"]) > len(box["faces"])
    page.click("#undo")
    assert parts()[0]["kind"] == "Box"
    page.click("#redo")
    assert parts()[0] == mixed
    print("Unequal radius opt-in, retry, undo and redo passed")
