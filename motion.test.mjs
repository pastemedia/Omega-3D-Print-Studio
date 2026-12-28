import test from "node:test";
import assert from "node:assert/strict";
import init from "manifold-3d";
import { part } from "./model.mjs";
import { mate } from "./design.mjs";
import { study, csvReport } from "./motion.mjs";
const k = await init();
k.setup();
const opts = {
  mode: "Static",
  axis: "X",
  index: 0,
  offset: [0, 0, 0],
  steps: 4,
  travel: 20,
  clearance: 0.5,
};
const plate = (...parts) => ({ version: 1, bed: "Prusa MK4S", parts });
const box = (x) => ({ ...part("Box"), w: 10, d: 10, h: 10, x });
test("volume, contact, near miss and clearance threshold", () => {
  for (const [x, kind] of [
    [8, "Overlap"],
    [10, "Contact"],
    [10.2, "Clearance"],
    [10.5, undefined],
  ]) {
    const hit = study(k, plate(box(0), box(x)), opts).samples[0].issues[0];
    assert.equal(hit?.kind, kind);
    if (x === 8) assert.ok(Math.abs(hit.volume - 200) < 1e-6);
    if (x === 10.2) assert.ok(Math.abs(hit.gap - 0.2) < 1e-5);
  }
});
test("shaft inside a bushing clears despite nested bounds", () => {
  const p = plate(part("Bushing"), {
    ...part("Cylinder"),
    w: 10,
    d: 10,
    h: 20,
  });
  assert.equal(study(k, p, opts).samples[0].issues.length, 0);
  p.parts[1].x = 3;
  assert.equal(study(k, p, opts).samples[0].issues[0].kind, "Overlap");
});
test("slide catches a collision between clear end poses without mutating the plate", () => {
  const p = plate(box(-20), box(0)),
    before = JSON.stringify(p);
  const options = { ...opts, mode: "Slide", travel: 40 };
  const result = study(k, p, options);
  assert.deepEqual(
    result.samples.map((s) => s.issues[0]?.kind),
    [undefined, "Contact", "Overlap", "Contact", undefined],
  );
  assert.equal(JSON.stringify(p), before);
  assert.match(csvReport(result, options), /1,2,Overlap,0,1000/);
});
test("offset hinge and rotated local slide", () => {
  const a = box(20),
    b = { ...box(0), y: 20 };
  const r = study(k, plate(a, b), {
    ...opts,
    mode: "Hinge",
    axis: "Z",
    offset: [-20, 0, 0],
    travel: 90,
  });
  assert.ok(r.samples.at(-1).issues[0].volume > 999);
  const c = { ...box(0), angle: 90 };
  assert.ok(
    study(k, plate(c, b), { ...opts, mode: "Slide", local: true }).samples.at(
      -1,
    ).issues[0].volume > 999,
  );
});
test("rigid assembly travels together and excludes internal pairs", () => {
  const p = plate(box(0), box(12), box(32));
  mate(p.parts, 1, 0, "Keep", 0);
  const r = study(k, p, { ...opts, mode: "Slide", group: true });
  assert.equal(r.pairs, 2);
  assert.equal(r.samples.at(-1).issues[0].a, 1);
  assert.throws(() => study(k, p, { ...opts, steps: 121 }));
});
test("negative travel yields analytic volumes at every sampled pose", () => {
  const samples = study(k, plate(box(25), box(0)), {
    ...opts,
    mode: "Slide",
    travel: -50,
    steps: 100,
    clearance: 2,
  }).samples;
  for (const { value, issues } of samples) {
    const distance = Math.abs(25 + value);
    const expected = Math.max(0, 10 - distance) * 100;
    assert.ok(Math.abs((issues[0]?.volume ?? 0) - expected) < 1e-5);
    assert.equal(issues.length, distance < 12 ? 1 : 0);
    if (distance > 10 && distance < 12)
      assert.ok(Math.abs(issues[0].gap - (distance - 10)) < 1e-6);
  }
});
test("clear endpoints can miss a thin obstacle and finer sampling detects it", () => {
  const p = plate({ ...box(-20), w: 1 }, { ...box(0), w: 1 });
  const params = { ...opts, mode: "Slide", travel: 40, steps: 1 };
  assert.ok(study(k, p, params).samples.every((s) => !s.issues.length));
  assert.equal(
    study(k, p, { ...params, steps: 2 }).samples[1].issues[0].kind,
    "Overlap",
  );
});
test("static inspection detects a fully enclosed body and includes all pairs", () => {
  const r = study(
    k,
    plate(box(0), { ...box(0), w: 4, d: 4, h: 4, z: 3 }, box(30)),
    opts,
  );
  assert.equal(r.pairs, 3);
  assert.ok(Math.abs(r.samples[0].issues[0].volume - 64) < 1e-6);
});
import { readFile } from "node:fs/promises";
test("demo lever clears its pivot and sweeps into a cylindrical stop", async () => {
  const p = JSON.parse(
    await readFile(new URL("./examples/Lever-stop.omega3d", import.meta.url)),
  );
  const { samples } = study(k, p, {
    ...opts,
    mode: "Hinge",
    axis: "Z",
    offset: [-20, 0, 0],
    travel: 180,
    steps: 36,
  });
  const hits = samples.filter((s) => s.issues.length);
  assert.equal(hits[0].value, 70);
  assert.equal(hits.at(-1).value, 110);
  assert.equal(hits.length, 9);
  // At 90 degrees a 10 mm strip crosses the centre of a radius-6
  // circular stop. Integrate its chord length over the strip, 6 mm high.
  const exactVolume = 12 * (5 * Math.sqrt(11) + 36 * Math.asin(5 / 6));
  assert.ok(Math.abs(samples[18].issues[0].volume / exactVolume - 1) < 0.001);
  for (let i = 0; i < 4; i++)
    assert.ok(
      Math.abs(hits[i].issues[0].volume - hits[8 - i].issues[0].volume) < 0.001,
    );
  assert.ok(
    hits.every(
      (s) =>
        s.issues.length === 1 && s.issues[0].a === 0 && s.issues[0].b === 2,
    ),
  );
});
