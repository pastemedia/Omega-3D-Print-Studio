import assert from "node:assert/strict";
import test from "node:test";
import { reviewPaths } from "./path-review.mjs";
const start =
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
test("arcs omit chords, travel and shutdown risks stay visible", () => {
  const r = job("G1 X11 E.2\nG2 X14 I1.5 E1\nG1 Y20 E.2\nG0 X-2");
  assert.equal(r.summary.arcs, 1);
  assert.equal(r.summary.print, 9);
  assert.equal(r.layer(1).segments.length, 18);
  for (const text of ["Arc", "Travel", "T0 last", "Bed last"])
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
