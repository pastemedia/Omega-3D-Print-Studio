import { prepare, layer } from "./slice.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { BoxGeometry, Mesh } from "three";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { importSTL } from "./stl.mjs";
import { denseSTL, unpack } from "./dense.mjs";
import { assignedPlate } from "./driver.mjs";
import { unzipSync, strFromU8 } from "fflate";
function box(n = 1) {
  return new STLExporter().parse(
    new Mesh(new BoxGeometry(20, 20, 20, n, n, n)),
    { binary: true },
  ).buffer;
}
test("packed STL survives project reload and tool-assigned 3MF export", () => {
  const p = JSON.parse(JSON.stringify(importSTL(null, box(92))));
  assert.equal(unpack(p.packed).faces.length, 304704);
  const job = prepare({ version: 1, parts: [p], bed: "Prusa MK4S" }, 0.2);
  const indexed = layer(job, 51, 15);
  assert.ok(indexed.length > 0);
  job.triangles[0].bounds = null;
  assert.deepEqual(layer(job, 51, 15), indexed);
  const files = unzipSync(
    assignedPlate(
      { version: 1, parts: [p], bed: "Prusa MK4S" },
      { [p.color]: 1 },
    ),
  );
  assert.equal(
    strFromU8(files["3D/3dmodel.model"]).match(/<triangle /g).length,
    101568,
  );
  assert.match(
    strFromU8(files["Metadata/Slic3r_PE_model.config"]),
    /lastid="101567"/,
  );
});
test("reject truncated, nonfinite, open and inconsistently oriented meshes", () => {
  assert.throws(() => denseSTL(box().slice(0, -1)), /complete/);
  const b = box();
  new DataView(b).setFloat32(96, NaN, true);
  assert.throws(() => denseSTL(b), /finite/);
  const open = box().slice(0, -50);
  new DataView(open).setUint32(80, 11, true);
  assert.throws(() => denseSTL(open), /closed/);
  const a = new Uint8Array(box());
  const corner = a.slice(96, 108);
  a.copyWithin(96, 108, 120);
  a.set(corner, 108);
  assert.throws(() => denseSTL(a.buffer), /oriented/);
});
test("voxel remesh reduces a dense binary STL to an editable closed body", async () => {
  const { default: init } = await import("manifold-3d");
  const { changeShape } = await import("./tools.mjs");
  const k = await init();
  k.setup();
  const dense = importSTL(null, box(92));
  const body = changeShape(k, dense, "Remesh", { spacing: 1.5 });
  assert.ok(body.faces.length < 300000);
  assert.ok(!body.packed);
  const job = prepare({ version: 1, parts: [body], bed: "Prusa MK4S" }, 0.2);
  assert.ok(layer(job, 45, 10).length > 0);
});
