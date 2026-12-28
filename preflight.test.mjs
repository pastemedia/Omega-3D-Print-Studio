import test from "node:test";
import assert from "node:assert/strict";
import init from "manifold-3d";
import { part } from "./model.mjs";
import { changeShape } from "./tools.mjs";
import { combine } from "./boolean.mjs";
import { inspectBody, summarize, wallCsv } from "./preflight.mjs";

const k = await init();
k.setup();
const box = part("Box");
test("wall sampling recovers exact thickness and internal roof area of a sealed box", () => {
  const o = changeShape(k, box, "hollow", { wall: 1, drain: 0 });
  const copy = structuredClone(o);
  const r = inspectBody(k, o);
  assert.deepEqual(o, copy);
  assert.equal(r.cavities, 1);
  assert.equal(r.floating, 0);
  const s = summarize(r, 1.2, 45);
  assert.ok(Math.abs(s.min - 1) < 1e-5);
  assert.equal(s.overhang, 34 * 34);
  assert.ok(s.thin > 0 && s.flags.includes(3));
  assert.equal(summarize(r, 1, 45).thin, 0);
  assert.equal(wallCsv(r).split("\n").length, r.samples.length + 1);
});
test("open drain keeps a thin wall but connects both surfaces", () => {
  const r = inspectBody(
    k,
    changeShape(k, box, "hollow", { wall: 1, drain: 4 }),
  );
  assert.equal(r.cavities, 0);
  assert.ok(summarize(r, 1.1, 45).thin > 0);
});
test("rotated part changes overhang area with slope, not nominal wall distance", () => {
  const r = inspectBody(k, { ...box, z: 30, roll: 30, angle: 15 });
  assert.equal(r.floating, 1);
  assert.equal(summarize(r, 2, 20).overhang, 0);
  const s = summarize(r, 2, 45);
  assert.ok(Math.abs(s.overhang - 1296) < 0.01);
  assert.ok(Math.abs(s.min - 36) < 0.001);
  assert.ok(Math.abs(summarize(r, 2, 75).overhang - 2592) < 0.01);
});
test("build plate contact and separate floating shell are classified independently", () => {
  const r = inspectBody(k, combine(k, box, { ...box, x: 60, z: 4 }, "add"));
  assert.equal(r.floating, 1);
  assert.equal(r.cavities, 0);
  assert.equal(summarize(r, 2, 45).overhang, 1296);
  assert.equal(summarize(r, 2, 45).unmeasured, 0);
});
test("large mesh uses a bounded probe budget, reports uncovered faces and rejects bad limits", () => {
  const r = inspectBody(k, part("Vase"));
  assert.equal(r.attempts, 16384);
  assert.ok(summarize(r, 1, 45).unmeasured > 0);
  for (const [wall, angle] of [
    [NaN, 45],
    [0, 10],
    [1, 90],
    [1, -2],
  ])
    assert.throws(() => summarize(r, wall, angle), /wall limit/);
  assert.throws(() => inspectBody(k, { packed: true }), /Simplify/);
});
