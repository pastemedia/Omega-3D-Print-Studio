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
";WIDTH:0.6","G1 X200 E8","G1 Y50",";LAYER_CHANGE","G1 X120 Z1",
"G1 Y150","G1 X180","G1 Y70","G1 X210","G1 Y100.25","G1 X180","G1 X210","G1 Y105","G1 X180","G1 Y95 E1","M104 S0"
].join("\n");
const result=reviewPaths(text,"Prusa MK4S",null,{nozzle_diameter:"0.4"},undefined,{radius:5,height:0.5});
const frames=[1,2].map(i=>{
const r=result.layer(i);
return {...r,segments:[...r.segments],curved:[...r.curved],rates:[...r.rates]};
});
console.log(JSON.stringify({frames,report:{path:result.summary,total:0,grams:[0],costs:[0],
changes:0,time:"test",layer:0.2,layers:2,warnings:result.warnings}}));
"""
data = subprocess.check_output(["node", "--input-type=module", "-e", code], text=True)
assert len(json.loads(data)["report"]["path"]["nozzleReview"]["hits"]) == 6
with sync_playwright() as p:
    server = ThreadingHTTPServer(("127.0.0.1", 0), SimpleHTTPRequestHandler)
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path="/usr/bin/chromium",
        args=["--no-sandbox", "--enable-unsafe-swiftshader"])
    page = browser.new_page(viewport={"width": 1400, "height": 890})
    page.add_init_script("const fixture=" + data + """;window.production={
        network:async()=>{},slice:async job=>job.head?.radius===5&&job.head.height===0.5?({report:fixture.report}):({error:"missing head"}),
        layer:async n=>fixture.frames[n-1]}""")
    page.goto(f"http://127.0.0.1:{server.server_port}")
    page.click("#fresh")
    page.select_option("#printer", "Prusa MK4S")
    page.get_by_text("Cylinder", exact=True).click()
    page.click("#make")
    page.check("#headEnable")
    expect(page.locator("#native")).to_be_disabled()
    page.fill("#headRadius","5")
    page.fill("#headHeight","0.5")
    page.click("#native")
    expect(page.locator("#jobStatus")).to_contain_text("Upload held")
    expect(page.locator("#transfer")).to_be_hidden()
    page.click("#pathOpen")
    page.click("#nextNozzle")
    expect(page.locator("#nozzleStatus")).to_contain_text("Travel L2 · line 10")
    expect(page.locator("#pathStatus")).to_contain_text("Layer 2 / 2")
    page.screenshot(path="dist/Nozzle.png")
    page.click("#nextNozzle")
    expect(page.locator("#nozzleStatus")).to_contain_text("line 12")
    page.click("#nextNozzle")
    expect(page.locator("#nozzleStatus")).to_contain_text("XY offset 0.250 mm")
    expect(page.locator("#nozzleStatus")).to_contain_text("Nozzle Ø 0.4 · Line 0.600 mm")
    page.screenshot(path="dist/Bead.png")
    page.click("#nextNozzle")
    page.click("#nextNozzle")
    expect(page.locator("#nozzleStatus")).to_contain_text("Head R 5 · underside +0.5 mm")
    page.screenshot(path="dist/Head.png")
    page.click("#nextNozzle")
    expect(page.locator("#nozzleStatus")).to_contain_text("Extrude L2 · line 19")
    page.screenshot(path="dist/Extrusion.png")
    with page.expect_download() as grab:
        page.click("#nozzleCsv")
    rows = grab.value.path().read_text().splitlines()
    assert rows[0].startswith("move_layer,move_line,") and rows[0].endswith(",move_kind")
    assert rows[1:] == [
        "2,10,1,6,120,100,1,2,false,false,,,,,,,travel",
        "2,12,1,6,180,100,1,2,false,false,,,,,,,travel",
        "2,15,1,6,180,100.25,1,2,false,false,0.25,0.4,0.6,false,,,travel",
        "2,16,1,6,200,100.25,1,2,false,false,0.25,0.4,0.6,false,,,travel",
        "2,18,1,6,180,105,1,2,false,false,5,0.4,0.6,false,5,0.5,travel",
        "2,19,1,6,180,100,1,2,false,false,,,,,,,extrusion",
    ], rows
    browser.close()
