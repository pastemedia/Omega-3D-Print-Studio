import test from "node:test";
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { beds, mesh, part, shapes, valid, check } from "./model.mjs";
for (const kind of shapes)
  test(kind + " STL dimensions and closed surface", () => {
    const o = { ...part(kind), w: 42, d: 53, h: 60, x: 10 };
    const g = new STLLoader().parse(
      new STLExporter().parse(mesh(o), { binary: true }).buffer,
    );
    g.computeBoundingBox();
    assert.ok(
      g.boundingBox.getSize(new Vector3()).distanceTo(new Vector3(42, 53, 60)) <
        0.001,
    );
    assert.ok(Math.abs(g.boundingBox.min.x + 11) < 0.001);
    const pos = g.attributes.position;
    const edges = new Map();
    const id = (i) =>
      new Vector3()
        .fromBufferAttribute(pos, i)
        .toArray()
        .map((x) => Math.round(x * 10000))
        .join(",");
    for (let i = 0; i < pos.count; i += 3)
      for (let j = 0; j < 3; j++) {
        const a = id(i + j),
          b = id(i + ((j + 1) % 3));
        const key = a < b ? a + "|" + b : b + "|" + a;
        edges.set(key, (edges.get(key) || 0) + (a < b ? 1 : -1));
      }
    assert.ok([...edges.values()].every((v) => v === 0));
  });
test("bounds, overlap and invalid input", () => {
  const a = mesh(part("Vase"));
  assert.equal(check([a], beds["Mars 5 Ultra"]), "Outside build volume");
  assert.equal(check([a, a], beds["Prusa MK4S"]), "Check possible overlap");
  const project = { version: 1, parts: [part("Box")], bed: "Prusa MK4S" };
  assert.ok(valid(project));
  project.parts[0].w = -1;
  assert.ok(!valid(project));
});

import { prepare, layer, gcode } from "./slice.mjs";
function plate(...parts) {
  return { version: 1, bed: "Prusa MK4S", parts };
}
test("CAD rejects touching holes and oversized bores", () => {
  assert.equal(valid(plate({ ...part("Plate"), bore: 14 })), false);
  assert.equal(valid(plate({ ...part("Bushing"), bore: 38 })), false);
});
test("slicer rejects floating parts, overlaps and unsupported layer heights", () => {
  assert.throws(() => prepare(plate({ ...part("Box"), z: 1 }), 0.2));
  assert.throws(() => prepare(plate(part("Plate"), part("Box")), 0.2));
  assert.throws(() => prepare(plate(part("Plate")), 0));
});
test("FDM deposition avoids bore on walls and alternating infill", () => {
  const job = prepare(plate(part("Bushing")), 0.2);
  for (const i of [0, 7, 8, 99]) {
    const paths = layer(job, i);
    for (const path of paths)
      for (let j = 1; j < path.length; j++) {
        const [x, y] = path[j - 1],
          dx = path[j][0] - x,
          dy = path[j][1] - y;
        const t = Math.max(
          0,
          Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy || 1)),
        );
        assert.ok(Math.hypot(x + t * dx, y + t * dy) > 7.15);
      }
    assert.match(gcode(job, i, paths), /G1 X[\d.]+ Y[\d.]+ E0\.\d+/);
  }
});
test("shorter objects receive their own solid top layers", () => {
  const job = prepare(
    plate({ ...part("Box"), x: -30, h: 4.05 }, { ...part("Box"), x: 30 }),
    0.2,
  );
  assert.equal(layer(job, 19, 0).filter((p) => p[0][0] > 0).length, 2);
  assert.ok(layer(job, 19, 0).filter((p) => p[0][0] < 0).length > 60);
  assert.equal(layer(job, 20, 0).length, 2);
});
test("resin preserves four through holes and outline", () => {
  const job = prepare({ ...plate(part("Plate")), bed: "Mars 5 Ultra" }, 0.05);
  assert.equal(job.count, 100);
  assert.equal(layer(job, 99).length, 5);
});
test("flange hole count and pitch constraints", () => {
  const flange = { ...part("Flange"), holes: 8 };
  assert.equal(valid(plate({ ...flange, holes: 24 })), false);
  assert.equal(valid(plate({ ...flange, pcd: 14 })), false);
  assert.equal(
    layer(prepare({ ...plate(flange), bed: "Mars 5 Ultra" }, 0.1), 1).length,
    10,
  );
});

import Module from "manifold-3d";
import { combine } from "./boolean.mjs";
import { pillars, supportLayer, exposure, header, footer } from "./process.mjs";
test("Boolean dimensions, persistence, empty intersection and slicing", async () => {
  const kernel = await Module();
  kernel.setup();
  const a = part("Box"),
    b = { ...a, x: 12 };
  for (const [op, w] of [
    ["add", 48],
    ["subtract", 12],
    ["intersect", 24],
  ]) {
    const solid = combine(kernel, a, b, op);
    assert.equal(solid.w, w);
    const job = prepare(JSON.parse(JSON.stringify(plate(solid))), 0.2);
    assert.ok(layer(job, 0).length);
  }
  assert.throws(() => combine(kernel, a, { ...b, x: 90 }, "intersect"));
  const bored = combine(
    kernel,
    a,
    { ...part("Cylinder"), w: 12, d: 12, h: 46, z: -5 },
    "subtract",
  );
  assert.equal(
    layer(prepare({ ...plate(bored), bed: "Mars 5 Ultra" }, 0.05), 1).length,
    2,
  );
});
for (const [name, [w, d, h, mode]] of Object.entries(beds))
  test(name + " simulated compatibility", () => {
    const p = { ...plate(part("Box")), bed: name };
    const job = prepare(p, mode === "FDM" ? 0.2 : 0.05);
    assert.throws(() =>
      prepare({ ...p, parts: [{ ...part("Box"), w: w + 1 }] }, job.step),
    );
    const first = layer(job, 0);
    if (mode === "Resin") {
      assert.throws(() => header(name));
      assert.equal(job.count, 720);
      assert.equal(first.length, 1);
    } else {
      const expected = {
        "Prusa MK4S": "M862.3",
        "Kobra S1": "G9111",
        "Ender-3 V3 SE": "M420 S1",
      };
      assert.ok(header(name).includes(expected[name]));
      assert.match(footer(job), /M104 S0\nM140 S0/);
      for (const i of [0, 90, 179])
        for (const m of gcode(job, i, layer(job, i)).matchAll(
          /X([\d.]+) Y([\d.]+)/g,
        )) {
          assert.ok(+m[1] <= w && +m[2] <= d);
        }
    }
  });
test("bed supports follow underside and end below sphere", () => {
  for (const bed of ["Prusa MK4S", "Mars 5 Ultra"]) {
    const job = prepare({ ...plate(part("Sphere")), bed }, 0.1);
    const posts = pillars(job);
    assert.ok(posts.length > 0);
    assert.equal(supportLayer(job, 0, posts).length, posts.length);
    assert.equal(supportLayer(job, 200, posts).length, 0);
    assert.equal(
      pillars(prepare({ ...plate(part("Box")), bed }, 0.1)).length,
      0,
    );
  }
});
test("exposure validation and base-layer clamping", () => {
  assert.equal(
    exposure({ normal: 2, bottom: 20, base: 4 }, 10).totalSeconds,
    92,
  );
  assert.equal(
    exposure({ normal: 2, bottom: 20, base: 4 }, 2).totalSeconds,
    40,
  );
  assert.throws(() => exposure({ normal: 3, bottom: 2, base: 4 }, 10));
});
test("default Cone slices all 180 FDM layers and emits valid G-code", () => {
  const job = prepare(plate(part("Cone")), 0.2);
  assert.equal(job.count, 180);
  for (let i = 0; i < job.count; i++) {
    const paths = layer(job, i, 20);
    assert.ok(paths.length > 0);
    const code = gcode(job, i, paths);
    assert.ok(code.includes(";LAYER:" + i) && !code.includes("NaN"));
  }
});
test("half-step heights slice cleanly without empty final layer", () => {
  for (const [bed, h, step] of [
    ["Prusa MK4S", 36.1, 0.2],
    ["Mars 5 Ultra", 5.025, 0.05],
  ]) {
    const job = prepare({ ...plate({ ...part("Box"), h }), bed }, step);
    for (let i = 0; i < job.count; i++) assert.ok(layer(job, i, 20).length > 0);
  }
});
test("exact bed-height parts slice cleanly within Z limit", () => {
  for (const [bed, h, step] of [
    ["Prusa MK4S", 220, 0.15],
    ["Ender-3 V3 SE", 250, 0.15],
  ]) {
    const job = prepare({ ...plate({ ...part("Box"), h }), bed }, step);
    assert.ok(job.count * step <= beds[bed][2] + 1e-6);
    assert.ok(layer(job, job.count - 1, 20).length > 0);
  }
});
test("thin-wall Bushing slices cleanly on FDM", () => {
  const bushing = { ...part("Bushing"), w: 36, d: 36, bore: 35.8 };
  assert.equal(valid(plate(bushing)), true);
  const job = prepare(plate(bushing), 0.2);
  assert.ok(layer(job, 0, 20).length > 0);
});
test("default Ring has natural height and slices cleanly on FDM and Resin", () => {
  const ring = part("Ring");
  assert.equal(ring.h, 10);
  for (const [bed, step] of [
    ["Prusa MK4S", 0.2],
    ["Mars 5 Ultra", 0.05],
  ]) {
    const job = prepare({ ...plate(ring), bed }, step);
    for (let i = 0; i < job.count; i++) assert.ok(layer(job, i, 20).length > 0);
  }
});
test("Boolean Solid rounds position and dimensions to 3 decimals", async () => {
  const kernel = await Module();
  kernel.setup();
  const out = combine(
    kernel,
    part("Sphere"),
    { ...part("Box"), x: 12 },
    "subtract",
  );
  for (const k of ["x", "y", "z", "w", "d", "h"])
    assert.equal(out[k], Math.round(out[k] * 1000) / 1000);
  assert.ok(valid(plate(out)));
});
