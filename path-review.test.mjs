import assert from "node:assert/strict";
import test from "node:test";
import { reviewPaths } from "./path-review.mjs";
const start =
  "; filament_diameter = 1.75\n" +
  "M104 S215\nM190 R60\nG21\nG90\nM83\nG28\n;LAYER_CHANGE\nG1 X10 Y12 Z.2 F600\n";
const job = (lines, bed = "Prusa MK4S") => reviewPaths(start + lines, bed);
test("layer checkpoints restore XYZ, E, tool and feed on random access", () => {
  const r = job(
    "G1 X13 Y16 E1\nM82\nG92 E10\nG1 X15 E9\nT1\nM109 S220\n;LAYER_CHANGE\nG1 Z.4\nG91\nG1 X-3 Y4 E10\nG90\nM104 S0 T0\nM104 S0 T1\nM140 S0",
    "Prusa XL 2T",
  );
  assert.equal(r.summary.layers, 2);
  assert.equal(r.summary.print, 10);
  assert.equal(r.summary.travel, 2);
  assert.equal(r.summary.nozzle, 220);
  assert.equal(r.summary.bed, 60);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual([...r.layer(2).segments], [15, 16, 12, 20, 1, 600]);
  assert.equal(r.layer(2).z, 0.4);
  assert.deepEqual(
    [...r.layer(1).segments],
    [10, 12, 13, 16, 0, 600, 13, 16, 15, 16, -1, 600],
  );
  for (const i of [0, 3, 1.2, "1"]) assert.throws(() => r.layer(i), /range/);
});
test("rejects unintended machine commands and invalid values with source line numbers", () => {
  for (const line of [
    "M104 S291",
    "M109 R300",
    "M140 S121",
    "M190 R-1",
    "M104 T1 S200",
    "T9",
    "G20",
    "G92 X50",
    "G1 X2 X3",
    "G1 YNaN",
    "G1 F0",
    "G1 X-1 E.1",
    "G1 X251 E.1",
    "G1 Y211 E.1",
    "G1 X21 Z221 E.1",
    "G91\nG1 X-12 E.1",
    "M112",
    "M999",
    "G1 X-1\nG1 X1 E1",
    "G2 X251 I1 E1",
  ])
    assert.throws(() => job(line + "\nG1 X14 E.1"), /G-code line \d+/, line);
  assert.throws(() => job("G1 X11 E-1"), /No annotated/);
});
test("arcs use swept distance, travel and shutdown risks stay visible", () => {
  const r = job("G1 X11 E.2\nG2 X14 I1.5 E1\nG1 Y20 E.2\nG0 X-2");
  assert.equal(r.summary.arcs, 1);
  assert.ok(Math.abs(r.summary.print - 9 - 1.5 * Math.PI) < 1e-8);
  assert.ok(r.layer(1).segments.length > 18);
  for (const text of ["Travel", "T0 last", "Bed last"])
    assert.ok(r.warnings.some((w) => w.includes(text)));
});
test("compact lowercase, comments, shared MMU heater and custom parking", () => {
  const r = job(
    "t4\ng01x11y14e.2 ; M104 S400\n;TYPE:Custom\nG1 X-10\nM104 S0\nM140 S0",
    "Prusa MK4S MMU3",
  );
  assert.deepEqual(r.warnings, []);
  assert.equal(r.layer(1).segments[4], 4);
});

import { xyArc } from "./arc.mjs";
import { processProfile } from "./driver.mjs";
test("CW and CCW arcs choose opposite semicircles and end on the exact target", () => {
  for (const dir of [2, 3]) {
    const r = job("G" + dir + " X20 Y12 I5 E1");
    const { segments, curved } = r.layer(1);
    const y = [...segments].filter((_, i) => i % 6 === 3);
    assert.ok(curved.every((v) => v === 1));
    assert.ok(Math.abs(r.summary.print - 5 * Math.PI) < 1e-9);
    assert.ok(dir === 2 ? Math.max(...y) > 16.97 : Math.min(...y) < 7.03);
    assert.deepEqual([...segments.slice(-4)], [20, 12, 0, 600]);
  }
});
test("signed R selects minor and major paths, including travel", () => {
  for (const dir of [2, 3]) {
    const small = job("G" + dir + " X14 Y16 R4 E1");
    const large = job("G" + dir + " X14 Y16 R-4 E1");
    assert.ok(Math.abs(small.summary.print - 2 * Math.PI) < 1e-8);
    assert.ok(Math.abs(large.summary.print - 6 * Math.PI) < 1e-8);
  }
  const travel = job("G2 I3\nG1 X11 E.1");
  assert.ok(Math.abs(travel.summary.travel - 6 * Math.PI) < 1e-8);
  assert.equal(travel.layer(1).segments[4], -1);
});
test("absolute centre and relative endpoint modes survive layer jumps", () => {
  const r = job(
    "G90.1\nG91\n;LAYER_CHANGE\nG3 X10 I15 J12 Z.2 E1\nG91.1\nG2 I-5 E1",
  );
  assert.ok(Math.abs(r.summary.print - 15 * Math.PI) < 1e-8);
  const layer = r.layer(2);
  assert.equal(layer.z, 0.4);
  assert.deepEqual([...layer.segments.slice(-4)], [20, 12, 0, 600]);
});
test("interior extrema catch an escaping arc even when both endpoints fit", () => {
  assert.throws(() => job("G1 Y1\nG3 X20 I5 E1"), /outside build/);
  assert.doesNotThrow(() => job("G1 Y1\nG2 X20 I5 E1"));
  assert.throws(() => job("G2 I-6 E1"), /outside build/);
  assert.ok(
    job("G2 I-6\nG1 X11 E1").warnings.some((m) => m.includes("Travel")),
  );
  const tower = { x: 20, y: 20, width: 45 };
  const text = start + ";TYPE:Wipe tower\nG1 X20 Y13\n";
  assert.throws(
    () => reviewPaths(text + "G3 X30 I5 E1", "Prusa XL 2T", tower),
    /Tower extrusion/,
  );
  assert.doesNotThrow(() =>
    reviewPaths(text + "G2 X30 I5 E1", "Prusa XL 2T", tower),
  );
});
test("reject impossible, ambiguous and unsupported arcs with line references", () => {
  for (const line of [
    "G2 R8",
    "G2 X30 R4",
    "G2 X20 I2",
    "G2 X20 I5 R5",
    "G2 X20",
    "G2 I0 J0",
    "G18\nG2 I1",
    "G2 I3 P2",
    "G90.1\nG2 I15",
    "G2.1 X15",
    "T0.5",
  ])
    assert.throws(() => job(line + " E1"), /G-code line/, line);
});
test("analytic arc extrema enclose 180 swept paths sampled independently", () => {
  for (let i = 1; i <= 180; i++) {
    const a = i * 0.213,
      r = 1 + i / 3,
      angle = (i * Math.PI) / 91,
      dir = i % 2 ? 1 : -1;
    const x = (t) => 100 + r * Math.cos(a + t * dir),
      y = (t) => 100 + r * Math.sin(a + t * dir);
    const arc = xyArc(
      x(0),
      y(0),
      x(angle),
      y(angle),
      { I: 100, J: 100 },
      dir < 0,
      true,
    );
    assert.ok(Math.abs(arc.length - r * angle) < 1e-8);
    for (let j = 0; j <= 500; j++) {
      const t = (angle * j) / 500;
      assert.ok(
        x(t) >= arc.minX - 1e-8 &&
          x(t) <= arc.maxX + 1e-8 &&
          y(t) >= arc.minY - 1e-8 &&
          y(t) <= arc.maxY + 1e-8,
      );
    }
    arc.trace((x, y, u, v) =>
      assert.ok(
        r - Math.hypot((x + u) / 2 - 100, (y + v) / 2 - 100) <= 0.020001,
      ),
    );
  }
});
test("arc fitting is inherited unless explicitly overridden", () => {
  const conf = { nozzle_diameter: "0.4" },
    ini = "arc_fitting = disabled";
  assert.equal(processProfile(ini, conf, { arc_fitting: "" }), ini);
  assert.equal(
    processProfile(ini, conf, { arc_fitting: "emit_center" }),
    "arc_fitting = emit_center",
  );
  assert.throws(() => processProfile(ini, conf, { arc_fitting: "other" }));
});
test("tool diameters, lower active limits and source lines survive layer jumps", () => {
  const gcode =
    "G90\nM83\nG1 X10 Y12 Z0.2 F600\n;LAYER_CHANGE\nG1 X20 E1\nT1\n;LAYER_CHANGE\nG1 E-1\nG1 E1\nG1 Y22 E1\n; filament_diameter = 2,3\n; filament_max_volumetric_speed = 3,0\n; max_volumetric_speed = 6";
  const r = reviewPaths(gcode, "Prusa XL 2T", null, {
    filament_diameter: "1.75",
  });
  assert.deepEqual(
    r.summary.flow.map((t) => [t.moves, t.limit, t.over]),
    [
      [1, 3, 1],
      [1, 6, 1],
    ],
  );
  assert.equal(r.summary.peakLayer, 2);
  assert.equal(r.summary.flowLayers[1].firstOver, 10);
  assert.equal(r.summary.flowLayers[0].line, 5);
  assert.ok(Math.abs(r.layer(2).rates[0] - 2.25 * Math.PI) < 1e-5);
  assert.ok(Math.abs(r.layer(1).rates[0] - Math.PI) < 1e-5);
  assert.equal(r.layer(2).peakIndex, 0);
});
test("helical command uses 3D length and one rate for all preview chords", () => {
  const r = job(
    "G2 I5 Z3.2 E2\n; use_volumetric_e = 1\n; max_volumetric_speed = 0.5",
  );
  const expected = 20 / Math.hypot(10 * Math.PI, 3);
  assert.ok(Math.abs(r.summary.peakFlow - expected) < 1e-10);
  const frame = r.layer(1);
  assert.equal(frame.rates.length, frame.segments.length / 6);
  assert.ok(
    frame.rates.length > 10 &&
      frame.rates.every((x) => Math.abs(x - expected) < 1e-6),
  );
  assert.equal(r.summary.flow[0].over, 1);
});
test("relative and absolute E skip travel and retractions and respect 1% margin", () => {
  const r = job(
    "M82\nG92 E10\nG1 X20 E11.005\nG1 E10\nG1 X30 E11.02\nG0 X40\n; use_volumetric_e = 1\n; max_volumetric_speed = 1",
  );
  assert.equal(r.summary.flow[0].moves, 2);
  assert.equal(r.summary.flow[0].over, 1);
  assert.equal(r.layer(1).peakIndex, 6);
  assert.equal(r.layer(1).rates[2], -1);
});
test("unknown diameter, feed and firmware-dependent units stay unknown", () => {
  for (const setup of ["F600", ""]) {
    const r = reviewPaths(
      "M83\n;LAYER_CHANGE\nG1 X10 Y10 Z.2 " + setup + "\nG1 X20 E1",
      "Prusa MK4S",
      null,
      setup ? {} : { filament_diameter: 1.75 },
    );
    assert.equal(r.summary.flow[0].unknown, 1);
    assert.equal(r.summary.peakLayer, 0);
    assert.equal(r.layer(1).rates[0], -1);
  }
  const r = job("M200 D1.75\nG1 X30 E1");
  assert.equal(r.summary.flow[0].unknown, 1);
});
test("flow override accepts decimal limits and preserves profile when blank", () => {
  const ini = "max_volumetric_speed = 10",
    conf = { nozzle_diameter: "0.4" };
  assert.equal(processProfile(ini, conf, { max_volumetric_speed: "" }), ini);
  assert.equal(
    processProfile(ini, conf, { max_volumetric_speed: 5.5 }),
    "max_volumetric_speed = 5.5",
  );
  for (const value of [-1, 0, NaN, Infinity, "20", 201])
    assert.throws(() =>
      processProfile(ini, conf, { max_volumetric_speed: value }),
    );
});
test("failed motion review identifies the parameter and bounds diagnostic output", () => {
  for (const [code, reason] of [
    ["G1 X58.750 Y277.250 X2", /Duplicate X in G1 at column 21/],
    ["G1 YNaN", /Malformed parameter in G1 at column 4/],
    ["G1 X" + "9".repeat(500), /Non-finite X in G1/],
    ["G1 X1\0 Y2", /\\u0000/],
  ])
    assert.throws(
      () => job(code + " ; private file name"),
      (error) => {
        assert.match(error.message, /G-code line 10/);
        assert.match(error.message, reason);
        assert.doesNotMatch(error.message, /private|\0/i);
        assert.ok(error.message.length < 600);
        return true;
      },
    );
});
test("a second command cannot pass as an unused motion or heater parameter", () => {
  for (const line of ["G1 X11 M112", "G1X11G20", "M104 S210 g91", "G92 E0M999"])
    assert.throws(
      () => job(line + "\nG1 X14 E.1"),
      /Unexpected second command/,
    );
  assert.equal(job("G1 X11 E.1 ; M112").summary.print, 1);
});
test("modal commands, line prefixes and mixed newlines cannot conceal another move", () => {
  for (const line of [
    "G90G1 X10",
    "M83 M112",
    "T0 G20",
    "G28 X Y M999",
    "G91.1 G2",
    "M220 S100M112",
    "N5 G1 X500*10",
    ";comment\rM112",
  ])
    assert.throws(() => job(line + "\nG1 X14 E.1"), /G-code line \d+/);
  const r = job("G28 X Y\r\nG1 X10 Y12 Z.2\r;LAYER_CHANGE\rG1 X11 E.1");
  assert.equal(r.summary.layers, 2);
  assert.equal(r.layer(2).segments[2], 11);
});
test("turning off the active nozzle leaves an earlier hot tool flagged", () => {
  const program = "G1 X14 E1\nT1\nM109 S200\nG1 X18 E1\nM104 S0\nM140 S0\n";
  const check = (extra) => job(program + extra, "Prusa XL 2T").warnings;
  assert.deepEqual(check(""), [
    "T0 last explicit target 215 °C · verify shutdown",
  ]);
  assert.deepEqual(check("M104 T0 S0"), []);
});
test("explicit heater status includes final command lines, reheating and MMU shared nozzle", () => {
  const review = job("G1 X14 E1\nM104 S0\nM140 S0\nM109 R190\n");
  assert.deepEqual(review.summary.heaters[0], {
    heater: "T0",
    peak: 215,
    target: 190,
    line: 13,
    command: "M109",
  });
  assert.match(review.summary.uploadBlocks[0], /T0.*190.*13/);
  const shared = job("G1 X14 E1\nT1\nM104 S0\nM140 S0", "Prusa MK4S MMU3");
  assert.deepEqual(shared.summary.uploadBlocks, []);
  assert.equal(shared.summary.heaters.length, 2);
});
test("a second target cannot disguise an active heater", () => {
  for (const cmd of ["M104 S200 R0", "M190 R0 S90", "M140 R0", "M104 R0"])
    assert.throws(() => job("G1 X14 E1\n" + cmd), /heater target/);
});
test("extrusion after a previous heater shutdown stays visible", () => {
  const review = job("M104 S0\nG1 X12 E1\nM140 S0");
  assert.ok(review.warnings.some((s) => s.includes("T0 extrusion without")));
});
test("a hot bed or missing nozzle heat holds transfer independently", () => {
  const program = "G1 X14 E1\nM104 S0\n";
  const hotBed = job(program);
  assert.deepEqual(hotBed.summary.uploadBlocks, [
    "Bed · 60 °C at line 3 (M190)",
  ]);
  const cold = reviewPaths(
    start.replace("M104 S215", "; M104 S215") + program + "M140 S0",
    "Prusa MK4S",
  );
  assert.deepEqual(cold.summary.uploadBlocks, [
    "T0 extrusion without a positive explicit heater target at layer 1 · line 10",
    "No explicit nozzle heating detected",
  ]);
});
import { retractionTrace, retractProfile } from "./retraction.mjs";
const posts = {
  kind: "retract",
  tool: 2,
  tile: true,
  delta: 0.1,
  adjusted: 0.85,
};
function countRetracts(lines, length = "0.85") {
  const text =
    start + lines + "\n; filament_retract_length = nil," + length + "\n";
  const trace = retractionTrace(posts);
  reviewPaths(text, "Prusa XL 2T", null, {}, trace);
  return trace.verify(text);
}
test("retraction verification combines wipe moves, isolates tools and honours absolute E resets", () => {
  const program =
    "G1 X11 E1\nG1 E-.85\nT1\nG1 E-.25\nG1 X12 E-.60\nG1 E.85\nM82\nG92 E10\nG1 E9.15\nG1 E10\nG1 E9.5\nG1 E10\n;TYPE:Custom\nG1 E9.15";
  assert.deepEqual(countRetracts(program), { matched: 2, other: 1 });
  assert.throws(() => countRetracts(program, "1.1"), /did not confirm/);
  assert.throws(() => countRetracts("G1 X11 E1\nT1\nG1 E-.85"), /Too few/);
  assert.throws(() => countRetracts("M200 D1.75\nG1 X11 E1"), /M200/);
});
test("filament retraction overrides take priority without changing the other tool", () => {
  const base = {
    retract_length: "1.3,1.1",
    filament_retract_length: "nil,0.75",
  };
  const result = retractProfile(
    "filament_retract_length = nil,0.75\n",
    base,
    posts,
    2,
  );
  assert.equal(result.ini, "filament_retract_length = nil,0.85\n");
  assert.equal(result.report.source, "filament");
  assert.equal(result.report.base, 0.75);
  const inherited = retractProfile(
    "",
    { ...base, filament_retract_length: "0.9,nil" },
    posts,
    2,
  );
  assert.match(inherited.ini, /0.9,1.2/);
  assert.equal(inherited.report.source, "printer");
  for (const config of [
    {},
    { ...base, use_firmware_retraction: "1" },
    { ...base, use_volumetric_e: "1" },
    { retract_length: "2.5" },
    { retract_length: "bad" },
  ])
    assert.throws(() => retractProfile("", config, posts, 2));
  assert.throws(
    () => retractProfile("", base, { ...posts, expectedBase: 1.1 }, 2),
    /changed/,
  );
});
import {
  temperatureTrace,
  temperatureBands,
  temperatureProfile,
  temperatureJob,
} from "./temperature.mjs";
const tempTrial = {
  kind: "temperature",
  tile: true,
  tool: 1,
  low: 190,
  high: 210,
};
function heatCheck(edit = (text) => text) {
  const trial = { ...tempTrial, bands: temperatureBands(tempTrial) };
  let text = "G90\nM83\nM109 S200\nG1 X10 Y10 F1200\n";
  for (let i = 1; i <= 160; i++) {
    text += ";LAYER_CHANGE\nG1 Z" + i / 5 + "\n";
    const band = trial.bands.find((b) => b.first === i);
    if (band) text += "M104 S" + band.target + "\n";
    text += "G1 X" + (10 + (i % 2)) + " E0.1\n";
  }
  const trace = temperatureTrace(trial);
  const { summary } = reviewPaths(
    edit(text + "M104 S0\n"),
    "Prusa MK4S",
    null,
    {},
    trace,
  );
  trace.verify(summary);
  return trial.bands;
}
test("tower replay verifies all 160 depositing layers, target changes and explicit shutdown", () => {
  assert.deepEqual(
    heatCheck().map((b) => b.target),
    [210, 200, 190],
  );
  for (const edit of [
    (text) => text.replace("M104 S210", "M104 S211"),
    (text) => text.replace("M104 S200", ""),
    (text) => text.replace("M104 S190", "M104 S190\nM104 S200"),
    (text) => text.replace("M104 S0", ""),
    (text) => text.replace("G1 Z4.2", "G1 Z4.4"),
    (text) => text.replace("M109 S200", "M109 S185"),
  ])
    assert.throws(() => heatCheck(edit), /tower|Tower/);
});
test("temperature trials reject invalid ranges and preserve custom layer instructions", () => {
  for (const bad of [
    { low: 169 },
    { low: 203 },
    { high: 211 },
    { high: 281 },
    { low: NaN },
    { high: 230 },
  ])
    assert.throws(() => temperatureBands({ ...tempTrial, ...bad }));
  assert.throws(() =>
    temperatureJob({ bed: "Prusa MK4S" }, { ...tempTrial, tile: false }, 1),
  );
  const result = temperatureProfile(
    "layer_gcode = ; user\n",
    { layer_gcode: "; user" },
    tempTrial,
  );
  assert.ok(result.ini.includes("; user\\n{if layer_num == 10}M104 S210"));
  for (const conf of [
    { z_offset: "1" },
    { raft_layers: "1" },
    { spiral_vase: "1" },
  ])
    assert.throws(() => temperatureProfile("", conf, tempTrial));
});

import {
  pressureProgram,
  pressureTrace,
  pressureJob,
  pressureProfile,
} from "./pressure.mjs";
const pressureFixture =
  start.split(";LAYER_CHANGE")[0] +
  "M572 S0.035\n" +
  Array.from(
    { length: 110 },
    (_, i) =>
      ";LAYER_CHANGE\nG1 X" +
      (10 + (i % 2)) +
      " Y12 Z" +
      (i + 1) / 5 +
      " F600\nG1 X20 E1\n",
  ).join("") +
  "M104 S0\nM140 S0\n";
function checkPressure(edit = (x) => x) {
  const trial = { step: 0.005 };
  const code = edit(pressureProgram(pressureFixture, trial));
  const trace = pressureTrace(trial);
  trace.verify(reviewPaths(code, "Prusa MK4S", null, {}, trace).summary);
  return trial;
}
test("pressure sweep verifies settings during extrusion and the return to baseline", () => {
  const trial = checkPressure();
  assert.deepEqual(
    trial.bands.map((b) => b.value),
    [0.03, 0.035, 0.04],
  );
  assert.ok(trial.restoreLine > trial.bands[2].line);
  assert.throws(
    () => checkPressure((s) => s.replace("M572 S0.04 ", "M572 S0.09 ")),
    /mismatch/,
  );
  assert.throws(
    () =>
      checkPressure(
        (s) =>
          s.slice(0, s.lastIndexOf("M572")) +
          s.slice(s.indexOf("\n", s.lastIndexOf("M572"))),
      ),
    /mismatch at layer 101/,
  );
});
test("pressure program rejects missing, conflicting, persistent and out-of-range settings", () => {
  for (const cmd of [
    "",
    "M572 S0.099",
    "M572 S0.001",
    "M572 S0.03 D1",
    "M572 S0.03\nM900 K0.01",
    "M572 S0.03\nM500",
  ])
    assert.throws(() =>
      pressureProgram(pressureFixture.replace("M572 S0.035", cmd), {
        step: 0.005,
      }),
    );
  assert.throws(() =>
    pressureProgram(pressureFixture + "M572 S0.06", { step: 0.005 }),
  );
});
test("pressure tests require MK4S and a supported profile and step", () => {
  const t = { step: 0.002, tool: 1, tile: true };
  assert.throws(() => pressureJob({ bed: "Prusa XL 2T" }, t));
  assert.throws(() => pressureJob({ bed: "Prusa MK4S" }, { ...t, step: 0.1 }));
  assert.throws(() =>
    pressureProfile("", { printer_model: "MK4S", raft_layers: "1" }, t),
  );
});

test("a later reheat and clean shutdown cannot clear an earlier deposition hold", () => {
  const trace = job(
    "M104 S0\nG1 X13 E1\nG1 X14 E1\nM109 S215\nG1 X15 E1\nM104 S0\nM140 S0",
  );
  assert.deepEqual(trace.summary.uploadBlocks, [
    "T0 extrusion without a positive explicit heater target at layer 1 · line 11",
  ]);
});
test("each physical heater gets one hold and MMU material slots share a heater", () => {
  const moves = "T1\nG1 X13 E1\nM104 T0 S0\nG1 X14 E1\nT0\nG1 X15 E1\nM140 S0";
  const xl = job(moves, "Prusa XL 2T");
  assert.equal(xl.summary.uploadBlocks.length, 2);
  assert.match(xl.summary.uploadBlocks[0], /^T1 .*line 11$/);
  assert.match(xl.summary.uploadBlocks[1], /^T0 .*line 15$/);
  const mmu = job(moves, "Prusa MK4S MMU3");
  assert.equal(mmu.summary.uploadBlocks.length, 1);
  assert.match(mmu.summary.uploadBlocks[0], /^T0 .*line 13$/);
});
test("pressure trial rejects imprecise, stacked or superseded out-of-range startup settings", () => {
  for (const prefix of [
    "M572 S0.6",
    "M572 S0.0350004",
    "M 572 S0.03",
    "M400 M500",
    "M900 K0 M572 S0.035",
    "M400 SET_PRESSURE_ADVANCE ADVANCE=0.2",
  ])
    assert.throws(() =>
      pressureProgram(prefix + "\n" + pressureFixture, { step: 0.005 }),
    );
  const result = pressureProgram(
    pressureFixture
      .replaceAll(";LAYER_CHANGE", "  ;LAYER_CHANGE")
      .replaceAll("\n", "\r\n"),
    { step: 0.005 },
  );
  assert.equal(result.match(/Omega pressure trial\r\n/g).length, 4);
});

test("XL heater hold benchmark · four missing targets and two positive controls", () => {
  for (const [i, change] of [
    "M104 S0",
    "T1",
    "M104 S0\nT1",
    "M109 R0",
    "M104 S205",
    "T1\nM109 S205",
  ].entries()) {
    const program =
      "G90\nM83\nM104 S215\n;LAYER_CHANGE\nG1 X12 Y12 Z.2 F600\n" +
      change +
      "\nG1 X20 E1\nM104 T0 S0\nM104 T1 S0";
    const { summary } = reviewPaths(program, "Prusa XL 2T");
    assert.equal(summary.uploadBlocks.length, i < 4 ? 1 : 0, change);
  }
});

const nozzleJob = (body) => job(body + "\nM104 S0\nM140 S0").summary;
test("nozzle review holds a low crossing and retains source lines across layers", () => {
  const r = nozzleJob("G1 X20 E1\nG1 Y6\n;LAYER_CHANGE\nG1 X15 Z.1\nG1 Y18");
  assert.match(
    r.uploadBlocks.join(" "),
    /layer 2 .*line 14 crosses extrusion line 10/,
  );
  assert.deepEqual(r.nozzleReview.hits, [
    {
      line: 14,
      layer: 2,
      source: 10,
      sourceLayer: 1,
      x: 15,
      y: 12,
      tip: 0.1,
      printed: 0.2,
      arc: false,
    },
  ]);
});
test("tip height is interpolated at a crossing and future deposits cannot cause a hold", () => {
  const base = "G1 X20 E1\nG1 Y6\nG1 X15 Z.1\n";
  for (const z of [0.28, 0.3, 0.5])
    assert.deepEqual(nozzleJob(base + "G1 Y18 Z" + z).uploadBlocks, []);
  assert.equal(nozzleJob(base + "G1 Y18 Z.2").nozzleReview.hits.length, 1);
  assert.deepEqual(
    nozzleJob("G1 X20 E1\nG1 Y6\nG1 X15 Z.1\nG1 X12\nG1 Y18 Z.3 E1")
      .uploadBlocks,
    [],
  );
});
test("vertical descent, collinear reversal and arc crossings use earlier material only", () => {
  const prefix = "G1 X25 E1\n";
  assert.equal(nozzleJob(prefix + "G1 Z.1").nozzleReview.hits[0].x, 25);
  assert.equal(
    nozzleJob(prefix + "G1 X30\nG1 Z.1\nG1 X15").nozzleReview.hits.length,
    1,
  );
  const arc = nozzleJob(prefix + "G1 Y6\nG1 X15 Z.1\nG3 I0 J6");
  assert.ok(arc.nozzleReview.hits[0].arc);
  assert.ok(Math.abs(arc.nozzleReview.hits[0].x - 21) < 0.03);
  assert.deepEqual(
    nozzleJob(prefix + "G1 Y12.1\nG1 Z.1\nG1 X10").uploadBlocks,
    [],
  );
});
test("unbounded low travel produces an incomplete check instead of exhausting the grid", () => {
  const r = nozzleJob("G1 X20 E1\nG1 Y8\nG1 X9000000 Z.1");
  assert.ok(r.nozzleReview.limited);
  assert.match(r.uploadBlocks.join(" "), /incomplete/);
});

test("nozzle benchmark holds 12 lowered paths and accepts all raised controls", () => {
  for (let x = 21; x <= 32; x++)
    for (const z of [1, 2.5]) {
      const text = [
        "M83",
        "M104 S215",
        ";LAYER_CHANGE",
        "G1 X20 Y20 Z2 F600",
        "G1 X40 E1",
        "G1 Y10",
        "G1 X" + x + " Z" + z,
        "G1 Y30",
        "M104 S0",
      ].join("\n");
      const r = reviewPaths(text, "Prusa MK4S").summary;
      assert.equal(r.uploadBlocks.length, z === 1 ? 1 : 0);
      if (z === 1) assert.equal(r.nozzleReview.hits[0].x, x);
    }
});

function widthJob(offset, options = {}) {
  const {
    width = ";WIDTH:0.6",
    tool = "T0",
    height = 1,
    y = 7.9,
    diameters = "0.4,0.8",
  } = options;
  const text = [
    "M83",
    "M104 T0 S215",
    ";LAYER_CHANGE",
    width,
    "G1 X10 Y" + y + " Z2 F600",
    "G1 X30 E1",
    "G1 X40",
    tool,
    "G1 Y" + (y + offset) + " Z" + height,
    "G1 X20",
    "M104 T0 S0",
  ].join("\n");
  return reviewPaths(
    text,
    "Prusa XL 2T",
    null,
    { nozzle_diameter: diameters },
    undefined,
    options.head,
  ).summary;
}
test("bead width benchmark across grid seams holds 12 low passes and clears tangency and raised controls", () => {
  for (const sign of [-1, 1])
    for (const mm of [0.05, 0.1, 0.2, 0.3, 0.4, 0.49]) {
      const y = sign === 1 ? 7.99 : 8.01;
      const r = widthJob(sign * mm, { y });
      assert.match(r.uploadBlocks[0], /near extrusion line 6/);
      const [hit] = r.nozzleReview.hits;
      assert.ok(Math.abs(hit.separation - mm) < 1e-8);
      assert.equal(hit.diameter, 0.4);
      assert.equal(hit.width, 0.6);
      assert.equal(hit.estimated, false);
      assert.deepEqual(
        widthJob(sign * mm, { y, height: 2.1 }).uploadBlocks,
        [],
      );
      assert.deepEqual(widthJob(sign * (0.5 + mm), { y }).uploadBlocks, []);
    }
  for (const offset of [-0.5, 0.5])
    assert.deepEqual(widthJob(offset).uploadBlocks, []);
});
test("deposition width and active travel tool are independent", () => {
  assert.deepEqual(widthJob(0.6).uploadBlocks, []);
  const [hit] = widthJob(0.6, { tool: "T1" }).nozzleReview.hits;
  assert.equal(hit.diameter, 0.8);
  assert.equal(hit.width, 0.6);
  for (const width of ["", ";WIDTH:invalid", ";WIDTH:-2"]) {
    const [fallback] = widthJob(0.55, { tool: "T1", width }).nozzleReview.hits;
    assert.equal(fallback.width, 0.4);
    assert.equal(fallback.estimated, true);
  }
});
test("sloped tip can clip the side before reaching a clear centreline", () => {
  const text = [
    "M83",
    "M104 S200",
    ";LAYER_CHANGE",
    ";WIDTH:0.6",
    "G1 X10 Y10 Z2 F600",
    "G1 X30 E1",
    "G1 Y9",
    "G1 X20 Z1",
    "G1 Y11 Z3.2",
    "M104 S0",
  ].join("\n");
  const [hit] = reviewPaths(text, "Prusa MK4S", null, {
    nozzle_diameter: "0.4",
  }).summary.nozzleReview.hits;
  assert.ok(
    hit.tip < 1.991 && hit.y < 10 && hit.separation > 0 && hit.separation < 0.5,
  );
});
test("measured housing catches lateral passes and respects radial and vertical limits", () => {
  const head = { radius: 9, height: 0.5 };
  for (const sign of [-1, 1])
    for (const gap of [1, 2, 4, 6, 8.5, 9.29]) {
      const d = sign * gap;
      assert.deepEqual(widthJob(d).uploadBlocks, []);
      const job = widthJob(d, { head });
      assert.match(job.uploadBlocks[0], /Head envelope conflict/);
      assert.deepEqual(job.nozzleReview.hits[0].head, head);
      assert.deepEqual(widthJob(d, { head, height: 1.49 }).uploadBlocks, []);
      assert.deepEqual(widthJob(d, { head, height: 2.1 }).uploadBlocks, []);
    }
  for (const d of [-9.3, 9.3, 10])
    assert.deepEqual(widthJob(d, { head }).uploadBlocks, []);
});
test("reject invalid housing measurements", () => {
  for (const head of [
    null,
    {},
    { radius: 0, height: 0 },
    { radius: 201, height: 0 },
    { radius: 5, height: -1 },
    { radius: 1, height: NaN },
    { radius: "4", height: 0 },
  ])
    assert.throws(() => widthJob(3, { head }), /head radius/);
});

test("descending extrusion benchmark holds 12 low crossings and clears level and rising passes", () => {
  for (let x = 11; x <= 22; x++) {
    const trace = (end) =>
      reviewPaths(
        [
          "M83",
          "M104 S215",
          ";LAYER_CHANGE",
          "G1 X10 Y12 Z2 F600",
          "G1 X30 E1",
          "G1 Y6",
          "G1 X" + x,
          "G1 Y18 Z" + end + " E1",
          "M104 S0",
        ].join("\n"),
        "Prusa MK4S",
      ).summary;
    const r = trace(1);
    assert.match(
      r.uploadBlocks[0],
      /Low extrusion at layer 1 .*line 8 crosses extrusion line 5/,
    );
    const [hit] = r.nozzleReview.hits;
    assert.equal(hit.deposit, true);
    assert.equal(hit.x, x);
    assert.equal(hit.tip, 1.5);
    for (const z of [2, 3]) assert.deepEqual(trace(z).uploadBlocks, []);
  }
});
test("a low depositing arc uses earlier lines and remains a source for later travel", () => {
  const r = nozzleJob(
    "G1 X25 E1\nG1 Y9\nG1 X18 Z.1\nG3 X18 Y15 I0 J3 E1\nG1 X19\nG1 Z.05\nG1 Y13",
  );
  const [hit] = r.nozzleReview.hits;
  assert.equal(hit.deposit, true);
  assert.ok(hit.arc);
  assert.equal(hit.source, 10);
  assert.ok(
    r.nozzleReview.hits.some((h) => h.source === hit.line && !h.deposit),
  );
});
test("one sloping extrusion cannot cause its own collision", () => {
  for (const end of [0.1, 1])
    assert.deepEqual(nozzleJob("G1 X25 Z" + end + " E1").uploadBlocks, []);
});
test("a depositing pass beside a tall wall can strike just the housing", () => {
  const text =
    start + "G1 Z2\nG1 X30 E1\nG1 X50\nG1 Y16 Z1\nG1 X15 E1\nM104 S0\nM140 S0";
  const run = (head) =>
    reviewPaths(
      text,
      "Prusa MK4S",
      null,
      { nozzle_diameter: "0.4" },
      undefined,
      head,
    ).summary;
  assert.deepEqual(run().uploadBlocks, []);
  assert.deepEqual(run({ radius: 5, height: 1 }).uploadBlocks, []);
  const head = { radius: 5, height: 0.5 };
  const r = run(head);
  assert.match(r.uploadBlocks[0], /Head envelope conflict/);
  const [hit] = r.nozzleReview.hits;
  assert.equal(hit.deposit, true);
  assert.deepEqual(hit.head, head);
  assert.equal(hit.separation, 4);
});

import { requireHeaterReview } from "./network.mjs";
for (const command of [
  "M104 I1 S0",
  "M109 I2",
  "M140 S0 I1",
  "M190 I1",
  "M141 S55",
  "M191 R60",
  "M568 P1 S230",
  "G10 P0 R150 S215",
  "set_heater_temperature heater=extruder target=205",
])
  test("upload held for unverified heating via " + command, () => {
    const review = job("G1 X15 E1\nM104 S0\nM140 S0\n" + command);
    assert.equal(review.summary.uploadBlocks.length, 1);
    assert.match(
      review.summary.uploadBlocks[0],
      /Unverified heater command .* at line 13$/,
    );
    assert.ok(review.warnings.includes(review.summary.uploadBlocks[0]));
    assert.throws(
      () => requireHeaterReview({ path: review.summary }),
      /Upload held/,
    );
    assert.ok(review.layer(1));
  });
test("heater review ignores comments and plain firmware retracts", () => {
  const review = job(
    "G1 X15 E1\nG10 ; S240\nG11\nM104 S0 ; M141 S50\nM140 S0\n; SET_HEATER_TEMPERATURE",
  );
  requireHeaterReview({ path: review.summary });
});
test("unsupported heat warnings remain bounded and survive a later shutdown", () => {
  const r = job("G1 X15 E1\n" + "M141 S50\n".repeat(2000) + "M104 S0\nM140 S0");
  assert.equal(r.summary.uploadBlocks.length, 1);
  assert.match(r.summary.uploadBlocks[0], /M141 at line 11$/);
});

for (const change of ["M104 S1", "M109 R169.99", "M104 T0 S150", "M109 S120"])
  test("deposit held after " + change, () => {
    const r = job(
      change + "\nG1 X20 E1\nG1 X30 E1\nM109 S215\nM104 S0\nM140 S0",
    );
    assert.equal(r.summary.uploadBlocks.length, 1);
    assert.match(
      r.summary.uploadBlocks[0],
      /^T0 .*below 170 °C.*layer 1 · line 11$/,
    );
    assert.ok(r.warnings.includes(r.summary.uploadBlocks[0]));
    assert.throws(
      () => requireHeaterReview({ path: r.summary }),
      /Upload held/,
    );
  });
for (const override of ["M302 P1", "M302 S0", "M302 S160", "M302 P1 S200"])
  test("cold extrusion override held " + override, () => {
    const r = nozzleJob(override + "\nG1 X20 E1");
    assert.match(r.uploadBlocks.join(" "), /M302.*line 10/);
  });
test("standby and travel below threshold are allowed until deposition", () => {
  for (const command of ["M302", "M302 P0", "M302 S170", "M302 S180 P0"])
    assert.deepEqual(
      nozzleJob(command + "\nM104 S110\nG1 X20\nM109 R170\nG1 X30 E1")
        .uploadBlocks,
      [],
    );
});
test("standby heater belongs to physical tool, not material slot", () => {
  const body = "M104 T1 S150\nG1 X20 E1\nM104 T1 S0\nM104 T0 S0\nM140 S0";
  assert.deepEqual(job(body, "Prusa XL 2T").summary.uploadBlocks, []);
  assert.match(
    job(body, "Prusa MK4S MMU3").summary.uploadBlocks.join(" "),
    /^T0 .*150 °C/,
  );
});

test("XL isolates each standby tool at the threshold across 32 combinations", () => {
  for (let mask = 0; mask < 32; mask++) {
    const tools = [0, 1, 2, 3, 4];
    const code = [
      ...tools.map((i) => "M104 T" + i + " S" + (mask & (1 << i) ? 169 : 170)),
      ...tools.map((i) => "T" + i + "\nG1 X" + (20 + i * 10) + " E1"),
      ...tools.map((i) => "M104 T" + i + " S0"),
      "M140 S0",
    ].join("\n");
    const blocks = job(code, "Prusa XL 5T").summary.uploadBlocks;
    assert.deepEqual(
      blocks.map((b) => b.slice(0, 2)),
      tools.filter((i) => mask & (1 << i)).map((i) => "T" + i),
    );
  }
});
test("low target on a circular deposition is held", () => {
  const blocks = nozzleJob("M109 R160\nG2 X20 Y12 I5 J0 E1").uploadBlocks;
  assert.match(blocks.join(" "), /T0 extrusion target 160 °C/);
});
test("reject non-finite coordinates during wipe tower tool changes", () => {
  assert.throws(
    () => job(";TYPE:Wipe tower\nT3\nG1 X-INF Y279.250", "Prusa XL 5T"),
    /Malformed parameter in G1/,
  );
});

import { scanAccuracy } from "./scan-accuracy.mjs";
test("scan trial separates STL, toolpath and operator readings and rejects mismatched jobs", () => {
  const p = {
    parts: [{ kind: "Solid", w: 3, d: 4, h: 0.2, faces: [0, 1, 2] }],
  };
  const stl = Buffer.alloc(134);
  stl.writeUInt32LE(1, 80);
  stl.writeFloatLE(3, 108);
  stl.writeFloatLE(4, 124);
  stl.writeFloatLE(0.2, 128);
  const plan = {
    source: "measured",
    printer: "Prusa MK4S",
    technology: "FDM",
    nominalMm: [3, 4, 0.2],
    repeats: 2,
    toleranceMm: 0.2,
    maxSpreadMm: 0.1,
  };
  const bytes = Buffer.from(
    start + ";TYPE:External perimeter\n;WIDTH:0.4\nG1 X13 Y16 E1\n",
  );
  const pending = scanAccuracy(p, stl, bytes, plan);
  assert.equal(pending.physical, null);
  assert.ok(Math.abs(pending.pathMinusScan[0] - 0.4) < 1e-5);
  const records = ["A", "B"].map((id) => ({
    id,
    operator: "fixture",
    notes: "simulated",
    jobSha256: pending.jobSha256,
    completed: true,
    heatersOff: true,
    measuredMm: [3.01, 4.01, 0.2],
  }));
  const report = scanAccuracy(p, stl, bytes, plan, records);
  assert.equal(report.physical.assessment.outcome, "within-criteria");
  assert.ok(
    Math.abs(report.physical.attempts[0].printMinusPath[0] + 0.39) < 1e-5,
  );
  assert.throws(
    () => scanAccuracy(p, stl, Buffer.from(bytes + "\n"), plan, records),
    /reference/,
  );
  assert.throws(
    () =>
      scanAccuracy(p, stl, bytes, { ...plan, source: "synthetic" }, records),
    /physical/,
  );
  stl.writeFloatLE(5, 108);
  assert.throws(() => scanAccuracy(p, stl, bytes, plan), /spans/);
});
