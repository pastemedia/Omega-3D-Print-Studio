// Generate editable CAD geometry and check synthetic jobs. Never print the fixture.
import init from "replicad-opencascadejs";
import occt from "occt-import-js";
import { setOC, measureVolume } from "replicad";
import M from "manifold-3d";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { defaults } from "./design.mjs";
import { buildShape, tessellate } from "./cad.mjs";
import { mesh, part, valid } from "./model.mjs";
import { fromTriangles, measures } from "./stl.mjs";
import { meshRoundSession } from "./mesh-round.mjs";
import { sliceNative } from "./production.mjs";
import assert from "node:assert/strict";
setOC(await init());
const kernel = await M();
kernel.setup();
const feature = defaults("Sketch");
feature.operations = [
  {
    kind: "Hole",
    section: "Slot",
    span: 7,
    diameter: 3,
    spin: 0,
    depth: 4,
    enabled: true,
    x: 24,
    y: 20,
    z: 6,
    tilt: 10,
    azimuth: 0,
    pattern: "Polar",
    count: 6,
    radius: 10,
    sweep: 360,
  },
];
const plate = { ...fromTriangles(kernel, tessellate(feature)), feature };
const geometry = mesh(part("Bushing")).geometry;
const cut = meshRoundSession(
  kernel,
  (geometry.index ? geometry.toNonIndexed() : geometry).attributes.position
    .array,
);
const { rims, lines } = cut({});
assert.equal(rims.length, 4);
const chosen = rims.map((_, i) => lines.length + i);
const ring = fromTriangles(
  kernel,
  cut({
    chosen,
    radius: 1,
    radii: Object.fromEntries(chosen.map((id) => [id, [1, 2]])),
  }).points,
);
const project = { version: 1, bed: "Prusa XL 2T", parts: [plate] };
assert.ok(valid(JSON.parse(JSON.stringify(project))));
await mkdir("dist", { recursive: true });
await writeFile("dist/Oriented-slots.omega3d", JSON.stringify(project));
const body = buildShape(feature);
const expected =
  12 *
  (64 * 42 -
    (26 * 18) / 2 -
    (6 * (3 * 4 + Math.PI * 1.5 ** 2)) / Math.cos(Math.PI / 18));
let bytes;
try {
  assert.ok(Math.abs(measureVolume(body) - expected) < 0.001);
  bytes = new TextEncoder().encode(
    (await body.blobSTEP().text()).replace(/[ \t]+$/gm, ""),
  );
} finally {
  body.delete();
}
const reader = await occt();
const imported = reader.ReadStepFile(bytes, null);
assert.ok(imported.success);
assert.equal(imported.meshes.length, 1);
const { attributes, index } = imported.meshes[0];
const points = new Float32Array(index.array.length * 3);
index.array.forEach((id, i) =>
  points.set(attributes.position.array.slice(3 * id, 3 * id + 3), i * 3),
);
const actual = measures(mesh(fromTriangles(kernel, points)).geometry).volume;
console.log("STEP volume in cubic mm", expected, actual);
assert.ok(Math.abs(actual - expected) / expected < 0.001);
await writeFile("dist/Oriented-slots.step", bytes);
if (process.argv[2]) {
  const ini = await readFile(new URL("./fixture.ini", import.meta.url), "utf8");
  for (const [name, model, count] of [
    ["Six inclined slots", plate, 60],
    ["Four variable rim fillets", ring, 100],
  ]) {
    const { report, layer } = await sliceNative(process.argv[2], ini, {
      project: { ...project, parts: [model] },
      slots: { [model.color]: 1 },
      width: 45,
      rates: [1200, 1200],
    });
    assert.equal(report.layers, count);
    for (let i = 1; i <= count; i++) assert.ok(layer(i).segments.length > 0);
    console.log(name, count, "nonempty layers");
  }
}
