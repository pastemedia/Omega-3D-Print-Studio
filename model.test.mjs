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

import { packMesh, unpackMesh, meshStats } from "./model.mjs";
import { importMesh, export3MF } from "./io.mjs";
import { layerDetail, estimateFdm } from "./slice.mjs";
import { resinEstimate } from "./process.mjs";

test("3-axis rotation rests flat on Base Z and slices to rotated height", () => {
  const tilted = { ...part("Plate"), rx: 90, z: 0 };
  const m = mesh(tilted);
  const box = new Vector3();
  m.geometry.computeBoundingBox();
  const job = prepare(plate(tilted), 0.2);
  // Plate is 70x45x5; rotated 90° around X puts depth (45 mm) along Z -> 225 layers.
  assert.equal(job.count, 225);
  assert.ok(layer(job, 0).length > 0);
  assert.ok(layer(job, 224).length > 0);
  const flipped = { ...part("Cone"), rx: 180, z: 3 };
  const fm = mesh(flipped);
  fm.updateMatrixWorld();
  let minZ = Infinity;
  const pos = fm.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    box.fromBufferAttribute(pos, i).applyMatrix4(fm.matrixWorld);
    minZ = Math.min(minZ, box.z);
  }
  assert.ok(Math.abs(minZ - 3) < 0.001);
});

test("compact binary Solid codec shrinks Vase union Vase below 750 KB and keeps legacy support", async () => {
  const kernel = await Module();
  kernel.setup();
  const merged = combine(
    kernel,
    part("Vase"),
    { ...part("Vase"), x: 40 },
    "add",
  );
  assert.equal(typeof merged.mesh64, "string");
  assert.equal(merged.vertices, undefined);
  const sizeBytes = JSON.stringify(merged).length;
  assert.ok(sizeBytes < 750000, `Expected < 750 KB, got ${sizeBytes}`);
  assert.ok(valid(plate(merged)));
  const stats = meshStats(merged);
  assert.ok(stats.triangles > 10000 && stats.volumeCm3 > 50);
  // Legacy raw vertices/faces format still validates & unpacks
  const legacy = {
    ...part("Solid"),
    vertices: [0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10],
    faces: [0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2],
    w: 10,
    d: 10,
    h: 10,
  };
  assert.ok(valid(plate(legacy)));
  assert.equal(unpackMesh(legacy).faces.length, 12);
});

test("STL, OBJ, and multi-part colored 3MF import/export round-trip", () => {
  const box = { ...part("Box"), name: "BaseBlock", color: "#ff5533", x: -25 };
  const cyl = { ...part("Cylinder"), name: "Pin", color: "#3388ff", x: 25 };
  const p = plate(box, cyl);
  const objs = p.parts.map(mesh);

  // Binary STL import
  const stlBuf = new STLExporter().parse(objs[0], { binary: true }).buffer;
  const importedStl = importMesh("Bracket.stl", stlBuf);
  assert.equal(importedStl.length, 1);
  assert.equal(importedStl[0].name, "Bracket");
  assert.ok(Math.abs(importedStl[0].w - 36) < 0.01);

  // ASCII STL import
  const asciiStl = new STLExporter().parse(objs[0], { binary: false });
  const asciiBuf = new TextEncoder().encode(asciiStl).buffer;
  assert.equal(importMesh("AsciiCube.stl", asciiBuf).length, 1);

  // OBJ import
  const objText = [
    "o TestPrism",
    "v 0 0 0",
    "v 20 0 0",
    "v 20 20 0",
    "v 0 20 0",
    "v 0 0 15",
    "v 20 0 15",
    "v 20 20 15",
    "v 0 20 15",
    "f 1 3 2",
    "f 1 4 3",
    "f 5 6 7",
    "f 5 7 8",
    "f 1 2 6",
    "f 1 6 5",
    "f 2 3 7",
    "f 2 7 6",
    "f 3 4 8",
    "f 3 8 7",
    "f 4 1 5",
    "f 4 5 8",
  ].join("\n");
  const importedObj = importMesh(
    "Prism.obj",
    new TextEncoder().encode(objText).buffer,
  );
  assert.equal(importedObj.length, 1);
  assert.equal(importedObj[0].w, 20);
  assert.equal(importedObj[0].h, 15);

  // Multi-part colored 3MF export & re-import
  const zip3mf = export3MF(p, objs);
  const reimported = importMesh("Assembly.3mf", zip3mf.buffer);
  assert.equal(reimported.length, 2);
  assert.equal(reimported[0].name, "BaseBlock");
  assert.equal(reimported[0].color, "#ff5533");
  assert.equal(reimported[1].name, "Pin");
  assert.equal(reimported[1].color, "#3388ff");
  assert.ok(valid(plate(...reimported)));
});

test("advanced FDM slicing: infill patterns, brim, walls, retraction, cooling, and estimate", () => {
  const job = prepare(plate(part("Box")), 0.2);
  const rect = layerDetail(job, 10, 20, { pattern: "rectilinear", walls: 2 });
  const grid = layerDetail(job, 10, 20, { pattern: "grid", walls: 2 });
  const conc = layerDetail(job, 10, 20, { pattern: "concentric", walls: 3 });
  assert.equal(rect.walls.length, 2);
  assert.equal(conc.walls.length, 3);
  assert.ok(grid.infill.length > rect.infill.length);
  assert.ok(conc.infill.length > 0);

  const l0Brim = layerDetail(job, 0, 20, { brim: 4 });
  const l1Brim = layerDetail(job, 1, 20, { brim: 4 });
  assert.ok(l0Brim.brim.length >= 8);
  assert.equal(l1Brim.brim.length, 0);

  const code0 = gcode(job, 0, l0Brim.paths, { retract: 0.8, cooling: true });
  const code1 = gcode(job, 1, rect.paths, { retract: 0.8, cooling: true });
  const code2 = gcode(job, 2, rect.paths, {
    retract: 1.0,
    cooling: true,
    zhop: 0.4,
  });
  assert.ok(code0.includes("M106 S0"));
  assert.ok(code1.includes("M106 S128"));
  assert.ok(code2.includes("M106 S255"));
  assert.ok(code2.includes("G1 E-1.000000 F2400"));
  assert.ok(code2.includes("G1 E1.000000 F2400"));

  const est = estimateFdm(job, [rect.paths], job.count);
  assert.ok(est.filamentMeters > 0 && est.weightGrams > 0 && est.minutes > 0);
});

test("island-aware supports detect overhanging island without false positives on Box or Vase", async () => {
  const kernel = await Module();
  kernel.setup();
  // Box and Vase should have zero island supports
  assert.equal(pillars(prepare(plate(part("Box")), 0.2)).length, 0);
  assert.equal(
    pillars(prepare(plate(part("Vase")), 0.2)).filter((p) => p.island).length,
    0,
  );
  // T-shape with narrow overhanging tip (2x2 mm bar jutting past 4 mm grid at z=15)
  const stem = { ...part("Box"), w: 6, d: 6, h: 20 };
  const arm = { ...part("Box"), w: 12, d: 2, h: 4, x: 9, y: 1.7, z: 16 };
  const tee = combine(kernel, stem, arm, "add");
  const posts = pillars(prepare(plate(tee), 0.2));
  assert.ok(posts.length > 0);
});

test("resinEstimate includes exposure, lift/retract, and rest time", () => {
  const est = resinEstimate(
    { normal: 2, bottom: 20, base: 5, liftMm: 5, liftSpeed: 60, restSec: 1 },
    100,
  );
  // Exposure = 5*20 + 95*2 = 290 s; each layer = (10 / 1) + 1 = 11 s -> 1100 s
  assert.equal(est.exposureSeconds, 290);
  assert.equal(est.liftSeconds, 1100);
  assert.ok(Math.abs(est.totalMinutes - 1390 / 60) < 0.01);
});

import { analyzePart, bestOrientation } from "./model.mjs";
import { recombine, hollow, repairMesh } from "./boolean.mjs";
import { layerContours } from "./slice.mjs";
import { materials, detectSuctionCups } from "./process.mjs";

test("Gear, HexNut, Bracket parameter constraints and bevel chamfer remain valid and watertight", () => {
  assert.equal(valid(plate({ ...part("Gear"), teeth: 5 })), false);
  assert.equal(valid(plate({ ...part("HexNut"), bore: 22 })), false);
  assert.equal(valid(plate({ ...part("Bracket"), wall: 0.5 })), false);
  for (const kind of ["Plate", "Bushing", "Flange", "Gear", "HexNut", "Bracket"]) {
    const beveled = { ...part(kind), bevel: 0.8 };
    assert.equal(valid(plate(beveled)), true, kind + " bevel should be valid");
    const a = analyzePart(beveled);
    assert.equal(a.watertight, true, kind + " beveled mesh should be watertight");
  }
});

test("analyzePart and bestOrientation flip inverted Cone upright", () => {
  const wideCone = { ...part("Cone"), w: 80, d: 80, h: 20 };
  const upright = analyzePart(wideCone);
  assert.equal(upright.watertight, true);
  assert.ok(upright.bedContactMm2 > 4000);
  const inverted = { ...wideCone, rx: 180 };
  const invA = analyzePart(inverted);
  assert.ok(invA.overhangPct > 20, `Got ${invA.overhangPct}`);
  const best = bestOrientation(inverted);
  assert.equal(best.overhangPct, 0);
  assert.ok(best.bedContactMm2 > 4000);
});

test("non-destructive Boolean recipe supports recombine and unpacking", async () => {
  const kernel = await Module();
  kernel.setup();
  const a = part("Box"),
    b = { ...part("Box"), x: 12 };
  const sub = combine(kernel, a, b, "subtract");
  assert.ok(sub.recipe);
  assert.equal(sub.recipe.op, "subtract");
  assert.ok(valid(plate(sub)));
  assert.equal(sub.w, 12);
  const inter = recombine(kernel, sub, { op: "intersect" });
  assert.equal(inter.recipe.op, "intersect");
  assert.equal(inter.w, 24);
  const nudged = recombine(kernel, sub, { dx: 6 });
  assert.equal(nudged.recipe.right.x, 18);
  assert.equal(nudged.w, 18);
});

test("hollow creates watertight shell with lower volume and drain hole, and detects sealed resin suction cup", async () => {
  const kernel = await Module();
  kernel.setup();
  const box = { ...part("Box"), w: 30, d: 30, h: 30 };
  const origVol = analyzePart(box).volumeCm3;
  // Sealed hollow (drainMm = 0) -> suction cup detected on Resin!
  const sealed = hollow(kernel, box, 2.5, 0);
  const sealedVol = analyzePart(sealed).volumeCm3;
  assert.ok(sealedVol < origVol * 0.6, `Expected < 60% vol, got ${sealedVol}/${origVol}`);
  assert.equal(analyzePart(sealed).watertight, true);
  const sealedJob = prepare({ ...plate(sealed), bed: "Mars 5 Ultra" }, 0.1);
  assert.ok(detectSuctionCups(sealedJob, layerContours).count > 0);
  // Drained hollow (drainMm = 6) -> bottom vented from layer 0 -> 0 suction cups!
  const drained = hollow(kernel, box, 2.5, 6);
  const drainedJob = prepare({ ...plate(drained), bed: "Mars 5 Ultra" }, 0.1);
  assert.equal(detectSuctionCups(drainedJob, layerContours).count, 0);
  // Repair produces watertight solid
  const repaired = repairMesh(kernel, box);
  assert.equal(analyzePart(repaired).watertight, true);
});

test("gyroid infill, skirt adhesion, random seam, bridge detection, materials, and tree supports", async () => {
  const kernel = await Module();
  kernel.setup();
  const job = prepare(plate(part("Box")), 0.2);
  const gyroid = layerDetail(job, 10, 20, { pattern: "gyroid" });
  assert.ok(gyroid.infill.length > 0);
  const skirt = layerDetail(job, 0, 20, { adhesion: "skirt" });
  assert.equal(skirt.brim.length, 2);
  const randSeam = layerDetail(job, 5, 20, { seam: "random" });
  assert.equal(randSeam.walls.length, 2);

  // Material header temperatures & cost estimate
  assert.ok(header("Prusa MK4S", materials.PETG).includes("M109 S240"));
  assert.ok(header("Prusa MK4S", materials.PETG).includes("M140 S80"));
  const est = estimateFdm(job, [gyroid.paths], job.count, materials.PETG);
  assert.ok(est.costUsd > 0 && est.weightGrams > 0);

  // Bridge detection on T-shape overhang
  const stem = { ...part("Box"), w: 8, d: 20, h: 10 };
  const top = { ...part("Box"), w: 30, d: 20, h: 4, z: 10 };
  const tee = combine(kernel, stem, top, "add");
  const teeJob = prepare(plate(tee), 0.2);
  const bridgeLayer = layerDetail(teeJob, 50, 20, { bridges: true });
  assert.ok(bridgeLayer.bridges.length > 0);
  const bg = gcode(teeJob, 50, bridgeLayer.paths, {
    bridgePaths: bridgeLayer.bridges,
    fanMax: 40,
  });
  assert.ok(bg.includes("M106 S255"));

  // Tree supports on Sphere (45° overhang zone reaches ~5.2 mm -> layer 18 is ~3.7 mm)
  const sJob = prepare(plate(part("Sphere")), 0.2);
  const posts = pillars(sJob);
  const treeBase = supportLayer(sJob, 0, posts, "tree");
  const treeMid = supportLayer(sJob, 18, posts, "tree");
  assert.ok(treeBase.length > 0 && treeBase.length < posts.length);
  assert.ok(treeMid.length > treeBase.length);
});

import { unzipSync, strFromU8 } from "fflate";
test("3MF export embeds print metadata XML tags", () => {
  const p = plate(part("Box"));
  const zip3mf = export3MF(p, p.parts.map(mesh), {
    Printer: "Prusa MK4S",
    Material: "PETG",
  });
  const xml = strFromU8(unzipSync(zip3mf)["3D/3dmodel.model"]);
  assert.ok(xml.includes('<metadata name="Printer">Prusa MK4S</metadata>'));
  assert.ok(xml.includes('<metadata name="Material">PETG</metadata>'));
  assert.equal(importMesh("meta.3mf", zip3mf.buffer).length, 1);
});
