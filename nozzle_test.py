"""Browser check using a synthetic, deliberately unsafe G-code trace. Never print."""
import json
import subprocess
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright, expect

code = r"""
import {reviewPaths} from "./path-review.mjs";
const text = [
"M83","M104 S215",";LAYER_CHANGE","G1 X40 Y100 Z2 F600",
"G1 X200 E8","G1 Y50",";LAYER_CHANGE","G1 X120 Z1",
"G1 Y150","G1 X180","G1 Y70","M104 S0"
].join("\n");
const result=reviewPaths(text,"Prusa MK4S");
const frames=[1,2].map(i=>{
const r=result.layer(i);
return {...r,segments:[...r.segments],curved:[...r.curved],rates:[...r.rates]};
});
console.log(JSON.stringify({frames,report:{path:result.summary,total:0,grams:[0],costs:[0],
changes:0,time:"test",layer:0.2,layers:2,warnings:result.warnings}}));
"""
data = subprocess.check_output(["node", "--input-type=module", "-e", code], text=True)
assert len(json.loads(data)["report"]["path"]["nozzleReview"]["hits"]) == 2
with sync_playwright() as p:
    server = ThreadingHTTPServer(("127.0.0.1", 0), SimpleHTTPRequestHandler)
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path="/usr/bin/chromium",
        args=["--no-sandbox", "--enable-unsafe-swiftshader"])
    page = browser.new_page(viewport={"width": 1400, "height": 890})
    page.add_init_script("const fixture=" + data + """;window.production={
        network:async()=>{},slice:async()=>({report:fixture.report}),
        layer:async n=>fixture.frames[n-1]}""")
    page.goto(f"http://127.0.0.1:{server.server_port}")
    page.click("#fresh")
    page.select_option("#printer", "Prusa MK4S")
    page.get_by_text("Cylinder", exact=True).click()
    page.click("#make")
    page.click("#native")
    expect(page.locator("#jobStatus")).to_contain_text("Upload held")
    expect(page.locator("#transfer")).to_be_hidden()
    page.click("#pathOpen")
    page.click("#nextNozzle")
    expect(page.locator("#nozzleStatus")).to_contain_text("Travel L2 · line 9")
    expect(page.locator("#pathStatus")).to_contain_text("Layer 2 / 2")
    page.screenshot(path="dist/Nozzle.png")
    page.click("#nextNozzle")
    expect(page.locator("#nozzleStatus")).to_contain_text("line 11")
    with page.expect_download() as grab:
        page.click("#nozzleCsv")
    rows = grab.value.path().read_text().splitlines()
    assert rows[1:] == ["2,9,1,5,120,100,1,2,false,false","2,11,1,5,180,100,1,2,false,false"], rows
    browser.close()
