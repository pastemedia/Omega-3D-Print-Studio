import test from "node:test";
import assert from "node:assert/strict";
import init from "replicad-opencascadejs";
import { setOC } from "replicad";
import M from "manifold-3d";
import {
  defaults,
  solve,
  mate,
  moveGroup,
  validateFeature,
} from "./design.mjs";
import { mesh, part, valid } from "./model.mjs";
import { fromTriangles, measures } from "./stl.mjs";
import { tessellate } from "./cad.mjs";
import { prepare, layer } from "./slice.mjs";
setOC(await init());
const k = await M();
k.setup();
const project = (parts) => ({ version: 1, bed: "Prusa MK4S", parts });
test("anchored axis, length and equality constraints", () => {
  const f = defaults("Sketch");
  f.lengths[0] = 70;
  const p = solve(f);
  assert.deepEqual(p[0], [0, 0]);
  assert.ok(Math.abs(p[1][0] - 70) < 1e-6 && Math.abs(p[2][0] - 70) < 1e-6);
  f.points = [
    [0, 0],
    [20, 0],
    [20, 20],
    [0, 12],
  ];
  f.rules = ["H", "V", "H", "Equal"];
  f.lengths = [20, 20, 20, 0];
  assert.ok(Math.abs(solve(f)[3][1] - 20) < 1e-5);
  f.rules[3] = "V";
  f.lengths[3] = 16;
  assert.throws(() => solve(f), /unresolved/);
});
test("reject crossed sketch and invalid feature dimensions", () => {
  assert.throws(
    () =>
      solve({
        ...defaults("Sketch"),
        points: [
          [0, 0],
          [10, 10],
          [10, 0],
          [0, 10],
        ],
        rules: ["", "", "", ""],
        lengths: [0, 0, 0, 0],
      }),
    /intersect/,
  );
  assert.throws(() => validateFeature({ ...defaults("Fillet"), radius: 30 }));
  assert.throws(() => validateFeature({ ...defaults("Sweep"), reach: 500 }));
});
for (const type of ["Sketch", "Fillet", "Loft", "Sweep"]) {
  test(type + " generates a closed editable solid that slices", () => {
    const feature = defaults(type);
    const o = { ...fromTriangles(k, tessellate(feature)), feature };
    const restored = JSON.parse(JSON.stringify(project([o])));
    assert.ok(valid(restored));
    assert.ok(measures(mesh(o).geometry).volume > 0);
    const job = prepare(restored, 0.2);
    for (const i of [0, Math.floor(job.count / 2)])
      assert.ok(layer(job, i).length > 0);
  });
}
test("alternate edge sets, square sweep and ruled loft", () => {
  for (const group of ["Top", "Bottom", "All"]) {
    const result = fromTriangles(
      k,
      tessellate({ ...defaults("Fillet"), group, end: 4 }),
    );
    assert.ok(measures(mesh(result).geometry).volume < 60 * 44 * 25);
  }
  for (const f of [
    { ...defaults("Sweep"), section: "Square" },
    { ...defaults("Loft"), ruled: true },
  ])
    assert.ok(fromTriangles(k, tessellate(f)).faces.length);
});
test("assembly merges sets and rotates rigidly around selected member", () => {
  const parts = ["Box", "Cylinder", "Plate"].map(part);
  mate(parts, 0, 1, "Side", 3);
  assert.equal(parts[0].x, 39);
  moveGroup(parts, 1, "angle", 90);
  assert.ok(Math.abs(parts[0].x) < 0.00001);
  assert.equal(parts[0].y, 39);
  mate(parts, 2, 1, "Stack", 1);
  assert.equal(parts[2].z, 37);
  moveGroup(parts, 0, "x", 12);
  assert.ok(Math.abs(parts[2].x - 12) < 0.00001);
  assert.ok(parts.every((o) => o.group === parts[1].group));
  assert.throws(() => mate(parts, 0, 2, "Keep", 0));
});
test("sketch fillets reduce volume and preserve the feature", () => {
  const f = defaults("Sketch");
  const plain = measures(mesh(fromTriangles(k, tessellate(f))).geometry).volume;
  const rounded = measures(
    mesh(fromTriangles(k, tessellate({ ...f, round: 3 }))).geometry,
  ).volume;
  assert.ok(rounded < plain && rounded > plain * 0.9);
});

import occt from "occt-import-js";
import { buildShape } from "./cad.mjs";
test("STEP solids reopen in independent import worker kernel", async () => {
  const reader = await occt();
  for (const type of ["Sketch", "Fillet", "Sweep", "Loft"]) {
    const shape = buildShape(defaults(type));
    try {
      const file = await shape.blobSTEP().arrayBuffer();
      const loaded = reader.ReadStepFile(new Uint8Array(file), null);
      assert.ok(loaded.success && loaded.meshes.length > 0);
      const indices = loaded.meshes.reduce(
        (sum, m) => sum + m.index.array.length,
        0,
      );
      assert.ok(indices >= 12);
    } finally {
      shape.delete();
    }
  }
});
