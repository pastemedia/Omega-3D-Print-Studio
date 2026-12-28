import { createRequire } from "node:module";
const { sliceNative } = process.argv[4]
  ? createRequire(import.meta.url)(process.argv[4])
  : await import("./production.mjs");
import { part } from "./model.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const exe = process.argv[2];
const ini = await readFile(
  process.argv[3] || new URL("./fixture.ini", import.meta.url),
  "utf8",
);
const parts = [-1, 1].map((n, i) => ({
  ...part("Box"),
  x: n * 18,
  w: 12,
  d: 12,
  h: 1,
  color: i ? "#ff0000" : "#44bbcc",
}));
const job = {
  project: { bed: "Prusa XL 2T", version: 1, parts },
  slots: { "#ff0000": 2, "#44bbcc": 1 },
  width: 45,
  rates: [1200, 1600],
};
const { bytes, report } = await sliceNative(exe, ini, job);
console.log(report);
assert.match(bytes.toString(), /^T1\b/m);
assert.match(bytes.toString(), /^T0\b/m);
assert.ok(report.purge > 0 && report.changes > 0);
const single = await sliceNative(exe, ini, {
  ...job,
  slots: { "#ff0000": 1, "#44bbcc": 1 },
});
assert.equal(single.report.purge, 0);
assert.equal(single.report.changes, 0);
const trialIni = ini + "\nextrusion_multiplier = 0.95,1.02\n";
const tile = (percent) =>
  sliceNative(exe, trialIni, {
    ...job,
    flowTrial: { tile: true, tool: 2, percent },
  });
const baselineTile = await tile(0),
  higherTile = await tile(2);
assert.equal(higherTile.report.layers, 10);
assert.equal(higherTile.report.tower, null);
assert.equal(higherTile.report.grams[0], 0);
assert.ok(higherTile.report.grams[1] > baselineTile.report.grams[1]);
assert.match(
  higherTile.bytes.toString(),
  /^; extrusion_multiplier = 0\.95,1\.0404$/m,
);
const flowRatio =
  higherTile.report.path.peakFlow / baselineTile.report.path.peakFlow;
assert.ok(Math.abs(flowRatio - 1.02) < 0.001);
console.log("Tool 2 tile peak flow ratio", flowRatio);
const posts = await sliceNative(
  exe,
  ini +
    "\nretract_length = 1.3,1.1\nfilament_retract_length = nil,0.75\nwipe = 1,1\n",
  {
    ...job,
    flowTrial: { kind: "retract", tool: 2, tile: true, delta: 0.1 },
  },
);
assert.equal(posts.report.flowTrial.adjusted, 0.85);
assert.ok(posts.report.flowTrial.retractions.matched >= 50);
assert.equal(posts.report.tower, null);
assert.match(
  posts.bytes.toString(),
  /^; filament_retract_length = nil,0\.85$/m,
);
console.log("Tool 2 retraction posts", posts.report.flowTrial);
const reuse = await sliceNative(
  exe,
  ini + "\nretract_length = 1.3,1.1\nfilament_retract_length = 0.95,0.75\n",
  {
    ...job,
    flowTrial: {
      kind: "retract",
      tool: 2,
      tile: false,
      delta: 0.1,
      expectedBase: posts.report.flowTrial.base,
    },
  },
);
assert.ok(reuse.report.tower);
assert.match(
  reuse.bytes.toString(),
  /^; filament_retract_length = 0\.95,0\.85$/m,
);
assert.equal(reuse.report.flowTrial.adjusted, posts.report.flowTrial.adjusted);
console.log(
  "Two-tool plate after retraction trial",
  reuse.report.flowTrial.retractions,
);
const heatTower = await sliceNative(
  exe,
  ini + "\ntemperature = 210,205\nfirst_layer_temperature = 215,210\n",
  {
    ...job,
    flowTrial: {
      kind: "temperature",
      tool: 2,
      tile: true,
      low: 195,
      high: 215,
    },
  },
);
assert.equal(heatTower.report.layers, 160);
assert.equal(heatTower.report.tower, null);
const heatLines = heatTower.bytes.toString().split("\n");
for (const band of heatTower.report.flowTrial.bands) {
  assert.equal(heatLines[band.line - 1].trim(), "M104 S" + band.target);
  assert.ok(Math.abs(heatTower.layer(band.first).z - band.first / 5) < 0.001);
}
console.log("Temperature tower", heatTower.report.flowTrial.bands);
const compensatedJob = {
  ...job,
  project: { ...job.project, parts: [{ ...parts[0], h: 20 }] },
  slots: { "#44bbcc": 1 },
  cubeReadings: [19.8, 20, 19.05],
};
const original = structuredClone(compensatedJob);
const calibrated = await sliceNative(
  exe,
  ini + "\nfilament_shrinkage_compensation_xy = 0%,0%\n",
  compensatedJob,
);
assert.deepEqual(compensatedJob, original);
assert.equal(calibrated.report.layers, 105);
assert.deepEqual(calibrated.report.compensation.factors, [
  20 / 19.8,
  1,
  20 / 19.05,
]);
console.log("Compensated 20 mm body", calibrated.report.layers, "layers");
const second = await sliceNative(exe, ini, {
  ...job,
  slots: { "#ff0000": 2, "#44bbcc": 2 },
});
console.log(second.report);
assert.ok(second.report.grams[1] > 0);
const tuned = await sliceNative(exe, ini, {
  ...job,
  slots: { "#ff0000": 1, "#44bbcc": 1 },
  settings: {
    layer_height: 0.1,
    perimeters: 3,
    fill_density: 23,
    fill_pattern: "gyroid",
    top_solid_layers: 2,
    bottom_solid_layers: 2,
    support_material: "0",
  },
});
assert.equal(tuned.report.layer, "0.1");
assert.match(tuned.bytes.toString(), /^; fill_pattern = gyroid/m);
assert.match(tuned.bytes.toString(), /^; perimeters = 3/m);
assert.match(tuned.bytes.toString(), /^; fill_density = 23%/m);
assert.ok(tuned.report.layers > single.report.layers);
// Obstruct the fixture's default tower site. Path review must also see the
// relocated extrusion in the output, including with the 2.9 metadata format.
const relocated = structuredClone(job);
Object.assign(relocated.project.parts[0], { x: -140, y: 115 });
const moved = await sliceNative(exe, ini, relocated);
assert.ok(moved.report.tower.x > report.tower.x);
assert.ok(moved.report.purge > 0);
// Cross the old 100k limit through the actual native slicer.
const { Mesh, BoxGeometry } = await import("three");
const { STLExporter } = await import("three/addons/exporters/STLExporter.js");
const { importSTL } = await import("./stl.mjs");
const dense = importSTL(
  null,
  new STLExporter().parse(new Mesh(new BoxGeometry(20, 20, 2, 92, 92, 92)), {
    binary: true,
  }).buffer,
);
const denseJob = await sliceNative(exe, ini, {
  ...job,
  project: { ...job.project, parts: [dense] },
  slots: { [dense.color]: 1 },
});
assert.ok(denseJob.report.grams[0] > 0);
console.log("Dense 101568 triangle native slice passed");

// Follow remeshing and a normal-based stroke through native FDM export.
const { default: init } = await import("manifold-3d");
const { changeShape } = await import("./tools.mjs");
const kernel = await init();
kernel.setup();
const remeshed = changeShape(kernel, part("Box"), "Remesh", { spacing: 2 });
const sculpt = changeShape(kernel, remeshed, "Inflate", {
  point: [0, 0, 36],
  normal: [0, 0, 1],
  radius: 8,
  strength: 0.8,
  frontOnly: true,
});
const sculptJob = await sliceNative(exe, ini, {
  ...job,
  project: { ...job.project, parts: [sculpt] },
  slots: { [sculpt.color]: 1 },
});
assert.ok(sculptJob.report.grams[0] > 0);
assert.ok(sculptJob.report.layers > 180);
console.log("Remeshed and inflated part", sculptJob.report.layers, "layers");
const lighter = changeShape(kernel, remeshed, "Inflate", {
  point: [0, 0, 36],
  normal: [0, 0, 1],
  radius: 8,
  strength: 0.8,
  pressure: 0.5,
  frontOnly: true,
});
const lighterJob = await sliceNative(exe, ini, {
  ...job,
  project: { ...job.project, parts: [lighter] },
  slots: { [lighter.color]: 1 },
});
assert.ok(lighterJob.report.grams[0] > 0);
assert.ok(lighterJob.report.layers > 180);
assert.ok(lighterJob.report.layers < sculptJob.report.layers);
console.log("Half-pressure inflation", lighterJob.report.layers, "layers");

// Exercise the native engine's own arc fitter, including a real wipe tower.
const roundJob = {
  ...job,
  project: {
    ...job.project,
    parts: parts.map((o) => ({ ...o, kind: "Cylinder" })),
  },
};
const repeats = Number(process.env.OMEGA_LINEAR_RUNS ?? 1);
assert.ok(
  Number.isInteger(repeats) && repeats >= 1 && repeats <= 100,
  "OMEGA_LINEAR_RUNS must be 1–100",
);
for (let run = 0; run <= repeats; run++) {
  const arc_fitting = run === 0 ? "emit_center" : "disabled";
  if (run > 0) console.log("Linear regression", run, "of", repeats);
  const result = await sliceNative(exe, ini, {
    ...roundJob,
    settings: { arc_fitting },
  });
  const commands = result.bytes.toString().match(/^G[23] /gm)?.length ?? 0;
  assert.equal(commands > 0, arc_fitting === "emit_center");
  assert.equal(result.report.path.arcs, commands);
  let curved = 0;
  for (let i = 1; i <= result.report.path.layers; i++) {
    const frame = result.layer(i);
    assert.equal(frame.curved.length * 6, frame.segments.length);
    curved += frame.curved.reduce((sum, n) => sum + n, 0);
  }
  assert.ok(commands ? curved >= commands : curved === 0);
  console.log(
    arc_fitting,
    commands,
    "arcs",
    curved,
    "preview chords",
    result.bytes.length,
    "bytes",
  );
}

// Confirm that the emitted file, per-layer index and whole-job summary agree.
const capped = await sliceNative(exe, ini, {
  ...job,
  settings: { max_volumetric_speed: 5.5 },
});
const path = capped.report.path;
assert.match(capped.bytes.toString(), /^; max_volumetric_speed = 5\.5\s*$/m);
assert.ok(path.peakLayer && path.peakFlow > 0);
assert.equal(path.flow[0].limit, 5.5);
assert.equal(path.flow[1].limit, 5.5);
const peakFrame = capped.layer(path.peakLayer);
assert.ok(
  Math.abs(peakFrame.rates[peakFrame.peakIndex / 6] - path.peakFlow) < 1e-4,
);
const sourceLine = path.flowLayers[path.peakLayer - 1].line;
assert.match(
  capped.bytes.toString().split("\n")[sourceLine - 1],
  /^G[0123] .*E/,
);
assert.equal(
  path.flow.reduce((n, t) => n + t.moves, 0),
  path.extrusions,
);
assert.equal(
  path.flow.reduce((n, t) => n + t.over, 0),
  path.flowLayers.reduce((n, l) => n + l.over, 0),
);
console.log(
  "Peak flow",
  path.peakFlow,
  "mm3/s at layer",
  path.peakLayer,
  "line",
  sourceLine,
);

// Slice a real tapered internal blend through the same engine used for the plate.
const { bracketFixture } = await import("./bracket-fixture.mjs");
const { fromTriangles } = await import("./stl.mjs");
const bracket = bracketFixture(kernel);
const inside = bracket({}).inside.indexOf(true);
assert.ok(inside >= 0);
const blended = fromTriangles(
  kernel,
  bracket({ chosen: [inside], radii: { [inside]: [1, 4] } }).points,
);
const blendJob = await sliceNative(exe, ini, {
  ...job,
  project: { ...job.project, parts: [blended] },
  slots: { [blended.color]: 1 },
});
assert.equal(blendJob.report.layers, 100);
for (const i of [1, 50, 100]) assert.ok(blendJob.layer(i).segments.length > 0);
console.log("Tapered inside fillet", blendJob.report.layers, "layers");
const { meshRoundSession } = await import("./mesh-round.mjs");
const { mesh: buildMesh } = await import("./model.mjs");
const bushing = buildMesh(part("Bushing")).geometry;
const sweep = meshRoundSession(kernel, bushing.attributes.position.array);
const loops = sweep({});
assert.equal(loops.rims.length, 4);
const ring = fromTriangles(
  kernel,
  sweep({
    chosen: loops.rims.map((_, i) => loops.lines.length + i),
    radius: 1.5,
  }).points,
);
const ringJob = await sliceNative(exe, ini, {
  ...job,
  project: { ...job.project, parts: [ring] },
  slots: { [ring.color]: 1 },
});
assert.equal(ringJob.report.layers, 100);
for (const layer of [1, 50, 100])
  assert.ok(ringJob.layer(layer).segments.length > 0);
console.log("Four circular edge fillets", ringJob.report.layers, "layers");
const stock = buildMesh({ ...part("Box"), w: 30, d: 24, h: 20 }).geometry;
const edgeSession = meshRoundSession(
  kernel,
  (stock.index ? stock.toNonIndexed() : stock).attributes.position.array,
);
const selection = edgeSession({});
assert.equal(selection.corners.length, 8);
const roundedStock = fromTriangles(
  kernel,
  edgeSession({ chosen: selection.lines.map((_, i) => i), radius: 3 }).points,
);
const roundedJob = await sliceNative(exe, ini, {
  ...job,
  project: { ...job.project, parts: [roundedStock] },
  slots: { [roundedStock.color]: 1 },
});
assert.equal(roundedJob.report.layers, 100);
for (let i = 1; i <= 100; i++)
  assert.ok(roundedJob.layer(i).segments.length > 0);
console.log(
  "Eight spherical corners",
  roundedJob.report.layers,
  "nonempty layers",
);
const mixedRadii = Object.fromEntries(
  selection.lines.map(([a, b], i) => {
    const r = 1 + a.findIndex((x, j) => x !== b[j]);
    return [i, [r, r]];
  }),
);
const mixedStock = fromTriangles(
  kernel,
  edgeSession({
    chosen: selection.lines.map((_, i) => i),
    radii: mixedRadii,
    transition: true,
  }).points,
);
const mixedJob = await sliceNative(exe, ini, {
  ...job,
  project: { ...job.project, parts: [mixedStock] },
  slots: { [mixedStock.color]: 1 },
});
assert.equal(mixedJob.report.layers, 100);
for (let i = 1; i <= 100; i++) assert.ok(mixedJob.layer(i).segments.length > 0);
console.log(
  "Unequal 1/2/3 mm fillets",
  mixedJob.report.layers,
  "nonempty layers",
);
