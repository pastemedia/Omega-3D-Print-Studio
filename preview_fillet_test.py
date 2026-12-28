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
    # Count requests that actually calculate geometry, excluding edge discovery.
    page.add_init_script("""window.filletComputations = 0;
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function(data, ...rest) {
        if(data?.edgeJob?.chosen) window.filletComputations++;
        return send.call(this, data, ...rest);
      };""")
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
    before = parts()

    def inspect():
        page.click("#roundPreview")
        expect(page.locator("#filletStats")).to_be_visible(timeout=30000)
        expect(page.locator("[data-view=result]")).to_have_attribute(
            "aria-pressed", "true"
        )
        return page.locator("#filletStats").inner_text()

    page.click("#meshRound")
    page.click("#selectCorners")
    page.fill("#edgeRadius", "5")
    stats = inspect()
    assert "46,656" in stats and "Δ -" in stats, stats
    page.screenshot(path="dist/FilletPreview.png")

    def canvas_pixels():
        from PIL import Image
        from io import BytesIO

        image = Image.open(BytesIO(page.locator("#edgeView canvas").screenshot()))
        return image.crop((0, 60, image.width, image.height - 60)).tobytes()

    result = canvas_pixels()
    page.click("[data-view=original]")
    assert canvas_pixels() != result
    page.click("[data-view=result]")
    assert canvas_pixels() == result
    page.fill("#edgeRadius", "4")
    expect(page.locator("[data-view=result]")).to_be_disabled()
    expect(page.locator("#filletStats")).to_be_hidden()
    assert inspect() != stats
    page.select_option("#edgeFilter", "outside")
    expect(page.locator("[data-view=result]")).to_be_enabled()
    page.fill("#edgeRadius", "19")
    page.click("#roundPreview")
    expect(page.locator("#edgeMessage")).to_contain_text("available edge length")
    expect(page.locator("[data-view=result]")).to_be_disabled()
    expect(page.locator("#filletStats")).to_be_hidden()
    page.click("#roundClose")
    assert parts() == before
    page.click("#meshRound")
    page.click("#selectCorners")
    page.fill("#edgeRadius", "5")
    assert inspect() == stats
    requests = page.evaluate("window.filletComputations")
    assert requests > 0
    page.click("#roundApply")
    page.wait_for_selector("#roundDialog", state="hidden")
    assert page.evaluate("window.filletComputations") == requests
    part = parts()[0]
    # Recompute signed volume from saved triangles independently of Three.js.
    from math import fsum

    xyz = part["vertices"]
    faces = part["faces"]

    def determinant(i):
        (a, b, c), (d, e, f), (g, h, j) = [
            xyz[v * 3 : v * 3 + 3] for v in faces[i : i + 3]
        ]
        return a * (e * j - f * h) - b * (d * j - f * g) + c * (d * h - e * g)

    volume = abs(fsum(determinant(i) for i in range(0, len(faces), 3))) / 6
    assert f"{volume:,.3f}" in stats, (volume, stats)
    assert f"{len(part['faces'])//3:,} triangles" in stats
    page.click("#undo")
    assert parts() == before
    page.click("#roundEdges")
    page.locator("#edgeList [data-edge]").first.click()
    inspect()
    page.click("[data-view=edges]")
    page.locator("#edgeList [data-edge]").first.click()
    expect(page.locator("#roundApply")).to_be_disabled()
    expect(page.locator("[data-view=result]")).to_be_disabled()
    page.locator("#edgeList [data-edge]").first.click()
    inspect()
    requests = page.evaluate("window.filletComputations")
    assert requests > 0
    page.click("#roundApply")
    page.wait_for_selector("#roundDialog", state="hidden")
    assert page.evaluate("window.filletComputations") == requests
    assert parts()[0]["kind"] == "Solid"
    assert not errors, errors
    print(
        "Mesh and CAD previews, camera comparison, invalidation, cancellation, commit and undo passed"
    )
    page.click("#fresh")
    page.get_by_text("Box", exact=True).click()
    page.click("#linkCopy")
    page.click("#assembly")
    page.select_option("#relation", "Side")
    page.fill("#gap", "5")
    page.click("#mate")
    before = parts()
    assert len(before) == 2 and before[0]["family"] == before[1]["family"]
    for action in ("roundClose", "roundApply"):
        page.click("#meshRound")
        page.click("#selectCorners")
        page.fill("#edgeRadius", "5")
        summary = inspect()
        assert (
            "2 parts · 2 updated" in summary
            and f"Summed Δ {2*(volume-46656):,.3f}" in summary
        ), summary
        expect(page.locator("#filletProject")).to_have_attribute("aria-pressed", "true")
        page.screenshot(path="dist/FilletAssembly.png")
        assert canvas_pixels() != result
        page.click("#filletProject")
        assert page.locator("#filletStats").inner_text() == stats
        page.click("#filletProject")
        page.click("[data-view=original]")
        original = canvas_pixels()
        page.click("[data-view=result]")
        assert original != canvas_pixels()
        page.click("#" + action)
        page.wait_for_selector("#roundDialog", state="hidden")
        if action == "roundClose":
            assert parts() == before
    after = parts()
    for a, b in zip(before, after):
        assert all(
            a.get(key) == b.get(key)
            for key in ("x", "y", "z", "family", "uid", "links")
        )
        assert b["kind"] == "Solid"
    assert after[0]["vertices"] == after[1]["vertices"]
    page.click("#undo")
    assert parts() == before
    assert not errors, errors
    print("Whole project comparison, linked geometry, mate retention and undo passed")
