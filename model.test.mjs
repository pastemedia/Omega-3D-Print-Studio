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
        "Bambu Lab X1C": "M1002",
        "Voron 2.4 300": "PRINT_START",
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

import { zipSync, strToU8 } from "fflate";
import { mirrorSolid, splitSolid, createTextSolid } from "./boolean.mjs";
import { computeAdaptiveLayers } from "./slice.mjs";
import {
  encodeGoo,
  decodeGooHeader,
  rleEncodeLayer,
  rleDecodeLayer,
} from "./goo.mjs";

test("v0.6.0: multi-part resin suction cups never mask sealed cavity with another part's vented hole", async () => {
  const kernel = await Module();
  kernel.setup();
  const ventedPlate = { ...part("Plate"), w: 46, d: 38, x: -35 };
  const sealedBox = hollow(
    kernel,
    { ...part("Box"), w: 30, d: 30, h: 30, x: 40 },
    2.5,
    0,
  );
  const job = prepare(
    { version: 1, bed: "Mars 5 Ultra", parts: [ventedPlate, sealedBox] },
    0.1,
  );
  const sc = detectSuctionCups(job, layerContours);
  assert.ok(sc.count >= 1, `Expected >=1 suction cup, got ${sc.count}`);
});

test("v0.6.0: tree supports avoid interior part contours", () => {
  const job = prepare(plate({ ...part("Box"), w: 30, d: 30, h: 30 }), 0.2);
  const posts = [{ X: 0, Y: 0, h: 20, steep: true }];
  const avoid = [
    [
      [-15, -15],
      [15, -15],
      [15, 15],
      [-15, 15],
    ],
  ];
  const segs = supportLayer(job, 10, posts, "tree", avoid);
  assert.ok(Array.isArray(segs) && segs.length > 0);
  // Every routed point should stay clear of the interior of the keep-out square
  for (const s of segs) {
    for (const [x, y] of s) {
      const inside = x > -14.5 && x < 14.5 && y > -14.5 && y < 14.5;
      assert.equal(inside, false, `Tree point (${x}, ${y}) collided inside part`);
    }
  }
});

test("v0.6.0: smart hollow cuts bottom drain hole on Ring and reduces volume", async () => {
  const kernel = await Module();
  kernel.setup();
  const ring = { ...part("Ring"), w: 50, d: 50, h: 22 };
  const origVol = analyzePart(ring).volumeCm3;
  const hNoDrain = hollow(kernel, ring, 2.0, 0);
  const hDrain = hollow(kernel, ring, 2.0, 4.0);
  assert.equal(analyzePart(hDrain).watertight, true);
  assert.ok(analyzePart(hDrain).volumeCm3 < origVol * 0.9);
  assert.ok(
    analyzePart(hDrain).volumeCm3 < analyzePart(hNoDrain).volumeCm3,
    "Expected bottom drain hole on Ring to remove material",
  );
});

test("v0.6.0: recombine preserves user post-combine position and rotation", async () => {
  const kernel = await Module();
  kernel.setup();
  const a = part("Box");
  const b = { ...part("Box"), x: 12 };
  const sub = combine(kernel, a, b, "subtract");
  sub.x += 25;
  sub.y -= 10;
  sub.z = 5;
  sub.rx = 15;
  sub.ry = -20;
  sub.angle = 30;
  sub.name = "CustomBool";
  const updated = recombine(kernel, sub, { op: "intersect" });
  assert.equal(updated.name, "CustomBool");
  assert.equal(updated.rx, 15);
  assert.equal(updated.ry, -20);
  assert.equal(updated.angle, 30);
  assert.equal(updated.z, 5);
  assert.ok(Math.abs(updated.y - -10) < 0.05);
});

test("v0.6.0: 3MF unit=inch, comment stripping, p:path sub-models, and meter-scale STL auto-scale", () => {
  const inchModel = `<?xml version="1.0" encoding="UTF-8"?>
  <!-- leading comment -->
  <model unit="inch" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
    <resources>
      <object id="1" name="InchCube" type="model">
        <mesh>
          <vertices>
            <vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="1" y="1" z="0"/><vertex x="0" y="1" z="0"/>
            <vertex x="0" y="0" z="1"/><vertex x="1" y="0" z="1"/><vertex x="1" y="1" z="1"/><vertex x="0" y="1" z="1"/>
          </vertices>
          <triangles>
            <triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="3" v3="2"/>
            <triangle v1="4" v2="5" v3="6"/><triangle v1="4" v2="6" v3="7"/>
            <triangle v1="0" v2="1" v3="5"/><triangle v1="0" v2="5" v3="4"/>
            <triangle v1="1" v2="2" v3="6"/><triangle v1="1" v2="6" v3="5"/>
            <triangle v1="2" v2="3" v3="7"/><triangle v1="2" v2="7" v3="6"/>
            <triangle v1="3" v2="0" v3="4"/><triangle v1="3" v2="4" v3="7"/>
          </triangles>
        </mesh>
      </object>
    </resources>
    <build><item objectid="1"/></build>
  </model>`;
  const inchZip = zipSync({ "3D/3dmodel.model": strToU8(inchModel) });
  const [cube] = importMesh("inch.3mf", inchZip.buffer);
  assert.ok(Math.abs(cube.w - 25.4) < 0.05, `Expected 25.4 mm, got ${cube.w}`);

  // External p:path sub-model
  const rootModel = `<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">
    <resources>
      <object id="2" type="model"><components><component p:path="/3D/Objects/sub.model" objectid="1"/></components></object>
    </resources>
    <build><item objectid="2"/></build>
  </model>`;
  const subModel = `<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
    <resources><object id="1" name="SubPart" type="model"><mesh>
      <vertices>
        <vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="10" y="10" z="0"/><vertex x="0" y="10" z="0"/>
        <vertex x="0" y="0" z="10"/><vertex x="10" y="0" z="10"/><vertex x="10" y="10" z="10"/><vertex x="0" y="10" z="10"/>
      </vertices>
      <triangles>
        <triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="3" v3="2"/>
        <triangle v1="4" v2="5" v3="6"/><triangle v1="4" v2="6" v3="7"/>
        <triangle v1="0" v2="1" v3="5"/><triangle v1="0" v2="5" v3="4"/>
        <triangle v1="1" v2="2" v3="6"/><triangle v1="1" v2="6" v3="5"/>
        <triangle v1="2" v2="3" v3="7"/><triangle v1="2" v2="7" v3="6"/>
        <triangle v1="3" v2="0" v3="4"/><triangle v1="3" v2="4" v3="7"/>
      </triangles>
    </mesh></object></resources>
  </model>`;
  const extZip = zipSync({
    "3D/3dmodel.model": strToU8(rootModel),
    "3D/Objects/sub.model": strToU8(subModel),
  });
  const extParts = importMesh("ext.3mf", extZip.buffer);
  assert.equal(extParts.length, 1);
  assert.ok(Math.abs(extParts[0].w - 10) < 0.05);

  // Meter-scale ASCII STL (0.05 m cube -> 50 mm)
  const stlMesh = new STLExporter().parse(
    mesh({ ...part("Box"), w: 0.05, d: 0.05, h: 0.05 }),
    { binary: true },
  );
  const [scaled] = importMesh("meters.stl", stlMesh.buffer);
  assert.ok(Math.abs(scaled.w - 50) < 0.1, `Expected 50 mm, got ${scaled.w}`);
});

test("v0.6.0: merged brim union, combing travel, and adaptive layers", () => {
  const b1 = { ...part("Box"), w: 20, d: 20, h: 10, x: -12 };
  const b2 = { ...part("Box"), w: 20, d: 20, h: 10, x: 12 };
  const job = prepare({ version: 1, bed: "Prusa MK4S", parts: [b1, b2] }, 0.2);
  const det = layerDetail(job, 0, 20, { adhesion: "brim", brim: 4 });
  assert.ok(det.brim.length > 0);
  // 2 parts 4 mm apart with 4 mm brim merge into fewer loops than 2*numRings
  const merged = layerDetail(job, 0, 20, { adhesion: "skirt" });
  assert.equal(merged.brim.length, 2, "Adjacent parts share unified skirt loops");

  // Combing suppresses retraction for short internal travel moves
  const boxJob = prepare(plate({ ...part("Box"), w: 20, d: 20, h: 4 }), 0.2);
  const paths = [
    [
      [-6, 0],
      [-2, 0],
    ],
    [
      [2, 0],
      [6, 0],
    ],
  ];
  const contours = [
    [
      [-10, -10],
      [10, -10],
      [10, 10],
      [-10, 10],
    ],
  ];
  const gComb = gcode(boxJob, 5, paths, {
    retract: 0.8,
    combing: true,
    partContours: contours,
  });
  const gNoComb = gcode(boxJob, 5, paths, {
    retract: 0.8,
    combing: false,
    partContours: contours,
  });
  assert.ok(
    (gComb.match(/G1 E-/g) || []).length <=
      (gNoComb.match(/G1 E-/g) || []).length,
  );

  // Adaptive layers on Sphere produce thinner layers near poles than equator
  const sJob = prepare(plate({ ...part("Sphere"), w: 24, d: 24, h: 24 }), 0.2);
  const sched = computeAdaptiveLayers(sJob, 0.2);
  assert.ok(sched.length > sJob.count);
  assert.ok(sched.some((s) => s.h < 0.19));
  assert.ok(sched.some((s) => Math.abs(s.h - 0.2) < 1e-6));
});

test("v0.6.0: splitSolid with alignment pins, mirrorSolid, and createTextSolid", async () => {
  const kernel = await Module();
  kernel.setup();
  const box = { ...part("Box"), w: 40, d: 30, h: 24 };
  const [a, b] = splitSolid(kernel, box, "z", 0, true);
  assert.ok(valid(plate(a)) && valid(plate(b)));
  assert.equal(analyzePart(a).watertight, true);
  assert.equal(analyzePart(b).watertight, true);
  assert.ok(a.h > 12, "Half A should include alignment pin height");

  const mir = mirrorSolid(kernel, box, "x");
  assert.equal(analyzePart(mir).watertight, true);

  const txt = createTextSolid(kernel, "HI", 14, 3, 2, "#47cdb6");
  assert.ok(valid(plate(txt)));
  assert.equal(analyzePart(txt).watertight, true);
  assert.ok(txt.h >= 4.9);
});

test("v0.6.0: Elegoo .goo V3.0 binary header and RLE encode/decode round-trip", () => {
  const pxW = 40,
    pxH = 30;
  const g0 = new Uint8Array(pxW * pxH);
  g0.fill(0);
  for (let i = 100; i < 450; i++) g0[i] = 255;
  for (let i = 450; i < 520; i++) g0[i] = 128;
  const enc = rleEncodeLayer(g0);
  const dec = rleDecodeLayer(enc, g0.length);
  const expected = g0.map((v) => (v >= 128 ? 255 : 0));
  assert.deepEqual(dec, expected);

  const goo = encodeGoo({
    printer: "Mars 5 Ultra",
    bed: [153, 77, 165, "Resin"],
    step: 0.05,
    layers: [g0, g0],
    settings: { normal: 2.5, bottom: 30, base: 1, liftMm: 5, liftSpeed: 60, restSec: 1 },
    resX: pxW,
    resY: pxH,
  });
  const hdr = decodeGooHeader(goo);
  assert.equal(hdr.version, "3.0");
  assert.equal(hdr.layerCount, 2);
  assert.equal(hdr.resX, pxW);
  assert.equal(hdr.resY, pxH);
  assert.equal(hdr.baseLayers, 1);
  assert.ok(Math.abs(hdr.normalExposure - 2.5) < 0.01);
  assert.ok(Math.abs(hdr.bottomExposure - 30) < 0.01);
  assert.ok(Math.abs(hdr.layerHeight - 0.05) < 0.001);
  assert.ok(goo.byteLength > hdr.layersOffset);
});

test("v0.6.0: custom printer profile validates, slices, and allows custom simulation header", () => {
  const custom = {
    version: 1,
    bed: "My CoreXY",
    customBed: { name: "My CoreXY", size: [300, 300, 350, "FDM"] },
    parts: [part("Box")],
  };
  assert.equal(valid(custom), true);
  const job = prepare(custom, 0.2);
  assert.deepEqual(job.bed, [300, 300, 350, "FDM"]);
  const det = layerDetail(job, 0, 20);
  assert.ok(det.paths.length > 0);
  assert.throws(() => header("My CoreXY", materials.PLA));
  const h = header("My CoreXY", materials.PLA, true);
  assert.ok(h.includes("M140 S60"));
  assert.ok(h.includes("M109 S210"));
});

import fs from "node:fs";
import { parseTTF } from "./fonts.mjs";
import { createReliefSolid } from "./relief.mjs";

test("v0.7.0: vector/TTF 3D text supports sans, serif, mono, block, custom .ttf, multiline, and bevels", async () => {
  const kernel = await Module();
  kernel.setup();
  for (const font of ["sans", "serif", "mono", "block"]) {
    const s = createTextSolid(kernel, "Hi", 14, 3, 2, "#47cdb6", { font });
    assert.ok(valid(plate(s)), `${font} text should be valid`);
    assert.equal(analyzePart(s).watertight, true, `${font} text should be watertight`);
  }
  const ml = createTextSolid(kernel, "Hi\n3D", 12, 3, 1.5, "#47cdb6", {
    font: "serif",
    bevelMm: 0.3,
  });
  assert.ok(valid(plate(ml)));
  assert.equal(analyzePart(ml).watertight, true);
  assert.ok(ml.d > 24, `Expected multiline depth > 24, got ${ml.d}`);

  const ttfBuf = fs.readFileSync("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf");
  const parsed = parseTTF(ttfBuf);
  assert.ok(parsed.name.includes("DejaVu"));
  const custom = createTextSolid(kernel, "Go!", 14, 3, 1.5, "#47cdb6", {
    font: parsed,
    bevelMm: 0.25,
  });
  assert.ok(valid(plate(custom)));
  assert.equal(analyzePart(custom).watertight, true);
});

test("v0.7.0: image-to-relief and lithophane solids are watertight with correct thickness polarity", () => {
  const w = 32,
    h = 24;
  // Left half dark (0), right half bright (255)
  const gray = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      gray[y * w + x] = x < w / 2 ? 0 : 255;
    }
  }
  const lithoFlat = createReliefSolid({
    gray,
    imgW: w,
    imgH: h,
    widthMm: 60,
    baseMm: 0.8,
    reliefMm: 2.6,
    mode: "lithophane",
    shape: "flat",
    borderMm: 0,
    resolution: 40,
  });
  const reliefFlat = createReliefSolid({
    gray,
    imgW: w,
    imgH: h,
    widthMm: 60,
    baseMm: 0.8,
    reliefMm: 2.6,
    mode: "relief",
    shape: "flat",
    borderMm: 0,
    resolution: 40,
  });
  const avgZSide = (solid, rightHalf) => {
    const { vertices } = unpackMesh(solid);
    let sum = 0,
      cnt = 0;
    for (let i = 0; i < vertices.length; i += 3) {
      if (vertices[i + 2] > 0.1 && (rightHalf ? vertices[i] > 10 : vertices[i] < -10)) {
        sum += vertices[i + 2];
        cnt++;
      }
    }
    return sum / cnt;
  };
  assert.ok(
    avgZSide(lithoFlat, false) > avgZSide(lithoFlat, true) + 1.5,
    "Lithophane must be thicker where image is dark",
  );
  assert.ok(
    avgZSide(reliefFlat, true) > avgZSide(reliefFlat, false) + 1.5,
    "Bas-relief must be thicker where image is bright",
  );

  for (const [label, opts] of [
    ["flat litho", { mode: "lithophane", shape: "flat" }],
    ["flat relief", { mode: "relief", shape: "flat" }],
    ["curved litho", { mode: "lithophane", shape: "curved" }],
    ["medallion relief", { mode: "relief", shape: "medallion" }],
  ]) {
    const s = createReliefSolid({
      gray,
      imgW: w,
      imgH: h,
      widthMm: 50,
      baseMm: 0.8,
      reliefMm: 2.2,
      borderMm: 2,
      resolution: 40,
      ...opts,
    });
    assert.ok(valid(plate(s)), `${label} should be valid`);
    const a = analyzePart(s);
    assert.equal(a.watertight, true, `${label} must be watertight`);
    assert.equal(a.openEdges, 0, `${label} openEdges`);
    assert.equal(a.nonManifoldEdges, 0, `${label} nonManifoldEdges`);
  }
});

test("v0.7.0: involute and helical Gear profiles are watertight and FDM sliceable", () => {
  for (const patch of [
    {},
    { pressureAngle: 14.5 },
    { helix: 20, h: 12 },
  ]) {
    const g = { ...part("Gear"), ...patch };
    assert.ok(valid(plate(g)));
    const a = analyzePart(g);
    assert.equal(a.watertight, true);
    assert.equal(a.openEdges, 0);
    assert.equal(a.nonManifoldEdges, 0);
    const job = prepare(plate(g), 0.2);
    assert.ok(layerDetail(job, 5, 20).paths.length > 0);
  }
  assert.equal(valid(plate({ ...part("Gear"), pressureAngle: 30 })), false);
  assert.equal(valid(plate({ ...part("Gear"), helix: 60 })), false);
});

test("v0.7.0: ISO metric Bolt, headless stud, and threaded HexNut are watertight and sliceable", () => {
  const m10Bolt = {
    ...part("Bolt"),
    w: 19.6,
    d: 17,
    h: 20,
    shaft: 10,
    pitch: 1.5,
    headH: 6.4,
  };
  const stud = { ...m10Bolt, w: 10, d: 10, h: 16, headH: 0 };
  const m10Nut = {
    ...part("HexNut"),
    w: 19.6,
    d: 17,
    h: 8,
    bore: 10,
    pitch: 1.5,
    clearance: 0.25,
  };
  for (const [label, o] of [
    ["M10 Bolt", m10Bolt],
    ["Headless stud", stud],
    ["M10 threaded HexNut", m10Nut],
  ]) {
    assert.ok(valid(plate(o)), `${label} should be valid`);
    const a = analyzePart(o);
    assert.equal(a.watertight, true, `${label} must be watertight`);
    assert.equal(a.openEdges, 0, `${label} openEdges`);
    assert.equal(a.nonManifoldEdges, 0, `${label} nonManifoldEdges`);
    const fdmJob = prepare(plate(o), 0.2);
    assert.ok(layerDetail(fdmJob, 10, 20).paths.length > 0);
    const resJob = prepare({ ...plate(o), bed: "Mars 5 Ultra" }, 0.1);
    assert.ok(layerContours(resJob, 10).length > 0);
  }
  assert.equal(valid(plate({ ...m10Bolt, pitch: 8 })), false);
  assert.equal(valid(plate({ ...m10Nut, pitch: 5 })), false);
});

import {
  SKETCH_PRESETS,
  expandFilletedProfile,
  createSketchSolid,
  createLoftSolid,
  createPipeSolid,
  createCylindricalWrapSolid,
} from "./cad.mjs";

test("v0.8.0: 2D Profile Sketcher Extrude and Revolve presets are watertight and sliceable", async () => {
  const kernel = await Module();
  kernel.setup();
  const cases = [
    ["bracket extrude + twist", { ...SKETCH_PRESETS.bracket, heightMm: 14, twistDeg: 15, scaleTop: 0.85 }],
    ["shaft revolve", { ...SKETCH_PRESETS.shaft, revolveDeg: 360 }],
    ["pulley revolve", { ...SKETCH_PRESETS.pulley, revolveDeg: 360 }],
    ["goblet revolve", { ...SKETCH_PRESETS.goblet, revolveDeg: 360 }],
    ["partial 180 revolve", { ...SKETCH_PRESETS.shaft, revolveDeg: 180 }],
  ];
  for (const [label, opts] of cases) {
    const s = createSketchSolid(kernel, opts);
    assert.ok(valid(plate(s)), `${label} should be valid`);
    const a = analyzePart(s);
    assert.equal(a.watertight, true, `${label} must be watertight`);
    assert.equal(a.openEdges, 0, `${label} openEdges`);
    assert.equal(a.nonManifoldEdges, 0, `${label} nonManifoldEdges`);
    const job = prepare(plate(s), 0.2);
    assert.ok(layerDetail(job, 5, 20).paths.length > 0, `${label} should slice`);
  }
});

test("v0.8.0: Loft solids (solid, twisted, hollow duct, hex-to-star) are watertight and sliceable", () => {
  const cases = [
    ["solid square->circle twist", { bottomShape: "square", topShape: "circle", twistDeg: 30, wallMm: 0 }],
    ["hollow duct square->circle", { bottomShape: "square", topShape: "circle", wallMm: 2.5 }],
    ["solid hex->star", { bottomShape: "hex", topShape: "star", wallMm: 0 }],
  ];
  for (const [label, opts] of cases) {
    const s = createLoftSolid({
      bottomW: 40,
      bottomD: 40,
      topW: 24,
      topD: 24,
      heightMm: 36,
      ...opts,
    });
    assert.ok(valid(plate(s)), `${label} should be valid`);
    const a = analyzePart(s);
    assert.equal(a.watertight, true, `${label} must be watertight`);
    assert.equal(a.openEdges, 0, `${label} openEdges`);
    assert.equal(a.nonManifoldEdges, 0, `${label} nonManifoldEdges`);
    const job = prepare(plate(s), 0.2);
    assert.ok(layerDetail(job, 10, 20).paths.length > 0);
  }
});

test("v0.8.0: Curved Pipe/Sweep presets (elbow, u-bend, s-curve, handle, coil) are watertight", () => {
  const cases = [
    ["hollow elbow90", { pathPreset: "elbow90", profile: "circle", wallMm: 2.5 }],
    ["solid handle", { pathPreset: "handle", profile: "hex", wallMm: 0 }],
    ["hollow ubend180", { pathPreset: "ubend180", profile: "circle", wallMm: 2.0 }],
    ["hollow scurve", { pathPreset: "scurve", profile: "square", wallMm: 2.0 }],
    ["solid coil", { pathPreset: "coil", profile: "circle", wallMm: 0, outerDia: 10, radiusMm: 20, lengthMm: 45 }],
  ];
  for (const [label, opts] of cases) {
    const s = createPipeSolid(opts);
    assert.ok(valid(plate(s)), `${label} should be valid`);
    const a = analyzePart(s);
    assert.equal(a.watertight, true, `${label} must be watertight`);
    assert.equal(a.openEdges, 0, `${label} openEdges`);
    assert.equal(a.nonManifoldEdges, 0, `${label} nonManifoldEdges`);
  }
});

test("v0.8.0: Cylindrical Surface Wrap text and motif image emboss/deboss are watertight", async () => {
  const kernel = await Module();
  kernel.setup();
  const baseSolid = createCylindricalWrapSolid(kernel, {
    mode: "text",
    effect: "emboss",
    cylDia: 48,
    cylHeight: 40,
    wallMm: 3,
    depthMm: 1.5,
    text: "HI",
    font: "sans",
    fontSize: 12,
  });
  const debossed = createCylindricalWrapSolid(kernel, {
    mode: "text",
    effect: "deboss",
    cylDia: 48,
    cylHeight: 40,
    wallMm: 3,
    depthMm: 1.2,
    text: "HI",
    font: "sans",
    fontSize: 12,
  });
  const bandOnly = createCylindricalWrapSolid(kernel, {
    mode: "text",
    effect: "emboss",
    cylDia: 48,
    cylHeight: 40,
    wallMm: 3,
    depthMm: 1.5,
    text: "HI",
    includeBase: false,
  });
  assert.ok(
    analyzePart(baseSolid).volumeCm3 > analyzePart(debossed).volumeCm3,
    "Embossed cylinder volume must exceed debossed cylinder volume",
  );
  for (const [label, s] of [
    ["text emboss", baseSolid],
    ["text deboss", debossed],
    ["text band only", bandOnly],
  ]) {
    assert.ok(valid(plate(s)), `${label} should be valid`);
    const a = analyzePart(s);
    assert.equal(a.watertight, true, `${label} must be watertight`);
    assert.equal(a.openEdges, 0, `${label} openEdges`);
    assert.equal(a.nonManifoldEdges, 0, `${label} nonManifoldEdges`);
  }

  // Image motif wrap (hollow emboss sleeve + solid deboss cylinder)
  const w = 32,
    h = 16;
  const gray = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) gray[y * w + x] = x > 8 && x < 24 && y > 3 && y < 13 ? 255 : 0;

  const imgEmboss = createCylindricalWrapSolid(kernel, {
    mode: "image",
    effect: "emboss",
    cylDia: 46,
    cylHeight: 36,
    wallMm: 3,
    depthMm: 1.6,
    gray,
    imgW: w,
    imgH: h,
    arcDeg: 180,
  });
  const imgDeboss = createCylindricalWrapSolid(kernel, {
    mode: "image",
    effect: "deboss",
    cylDia: 46,
    cylHeight: 36,
    wallMm: 0,
    depthMm: 1.5,
    gray,
    imgW: w,
    imgH: h,
    arcDeg: 180,
  });
  for (const [label, s] of [
    ["image emboss sleeve", imgEmboss],
    ["image deboss solid", imgDeboss],
  ]) {
    assert.ok(valid(plate(s)), `${label} should be valid`);
    const a = analyzePart(s);
    assert.equal(a.watertight, true, `${label} must be watertight`);
    assert.equal(a.openEdges, 0, `${label} openEdges`);
    assert.equal(a.nonManifoldEdges, 0, `${label} nonManifoldEdges`);
  }
});

function measureBore(o, maxR) {
  const m = mesh(o);
  const pos = m.geometry.attributes.position;
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    count = 0;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i);
    if (Math.hypot(x, y) < maxR) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      count++;
    }
  }
  assert.ok(count >= 16, `expected bore vertices, got ${count}`);
  return {
    spanX: maxX - minX,
    spanY: maxY - minY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

test("v0.9.0: smooth HexNut keeps circular 64-segment bore accuracy", () => {
  for (const nut of [
    { ...part("HexNut"), w: 24, d: 24, bore: 10 },
    { ...part("HexNut"), bore: 10 },
  ]) {
    assert.ok(valid(plate(nut)), "HexNut should be valid");
    const a = analyzePart(nut);
    assert.equal(a.watertight, true, "HexNut must be watertight");
    const b = measureBore(nut, 6);
    assert.ok(
      Math.abs(b.spanX - b.spanY) < 0.02,
      `HexNut bore should be circular: ${b.spanX} vs ${b.spanY}`,
    );
    assert.ok(
      b.spanX >= 9.99 && b.spanX <= 10.02,
      `HexNut bore X span out of range: ${b.spanX}`,
    );
    assert.ok(
      b.spanY >= 9.99 && b.spanY <= 10.02,
      `HexNut bore Y span out of range: ${b.spanY}`,
    );
  }
});

test("v0.9.0: odd-tooth Gear (15T and 17T) keeps zero-distortion centered bore", () => {
  for (const teeth of [15, 17]) {
    const g = { ...part("Gear"), w: 44, d: 44, bore: 8, teeth };
    assert.ok(valid(plate(g)), `${teeth}T gear should be valid`);
    const a = analyzePart(g);
    assert.equal(a.watertight, true, `${teeth}T gear must be watertight`);
    const b = measureBore(g, 5);
    assert.ok(Math.abs(b.cx) < 0.01, `${teeth}T bore cx=${b.cx}`);
    assert.ok(Math.abs(b.cy) < 0.01, `${teeth}T bore cy=${b.cy}`);
    assert.ok(
      Math.abs(b.spanX - 8) < 0.02 && Math.abs(b.spanY - 8) < 0.02,
      `${teeth}T bore span=${b.spanX}x${b.spanY}`,
    );
  }
});

test("v0.9.0: per-part holeTol adjusts bore size and enforces bounds", () => {
  const base = { ...part("Bushing"), bore: 10, holeTol: 0 };
  const slip = { ...part("Bushing"), bore: 10, holeTol: 0.25 };
  assert.ok(valid(plate(slip)), "Bushing with holeTol=0.25 should be valid");
  assert.equal(
    valid(plate({ ...part("Bushing"), bore: 10, holeTol: 1.0 })),
    false,
    "holeTol=1.0 must be rejected",
  );
  const aBase = analyzePart(base);
  const aSlip = analyzePart(slip);
  assert.equal(aBase.watertight, true);
  assert.equal(aSlip.watertight, true);
  const bBase = measureBore(base, 6);
  const bSlip = measureBore(slip, 6);
  assert.ok(
    Math.abs(bSlip.spanX - bBase.spanX - 0.25) < 0.02,
    `expected +0.25 mm bore X, got ${bSlip.spanX - bBase.spanX}`,
  );
  assert.ok(
    Math.abs(bSlip.spanY - bBase.spanY - 0.25) < 0.02,
    `expected +0.25 mm bore Y, got ${bSlip.spanY - bBase.spanY}`,
  );
  const threaded = {
    ...part("HexNut"),
    w: 19.6,
    d: 17,
    h: 8,
    bore: 10,
    pitch: 1.5,
    clearance: 0.25,
    holeTol: 0.2,
  };
  assert.ok(valid(plate(threaded)), "threaded HexNut with holeTol should be valid");
  assert.equal(analyzePart(threaded).watertight, true);
});

test("v0.9.0: sketcher corner fillets expand vertices and remain watertight", async () => {
  const kernel = await Module();
  kernel.setup();
  const sharpBracket = {
    ...SKETCH_PRESETS.bracket,
    points: SKETCH_PRESETS.bracket.points.map(([x, y]) => [x, y, 0]),
    heightMm: 12,
  };
  const filletedBracket = { ...SKETCH_PRESETS.bracket, heightMm: 12 };
  assert.ok(
    expandFilletedProfile(filletedBracket.points, 6).length >
      sharpBracket.points.length,
    "expandFilletedProfile should add arc vertices",
  );
  const sSharpB = createSketchSolid(kernel, sharpBracket);
  const sFilletB = createSketchSolid(kernel, filletedBracket);
  const sharpShaft = {
    ...SKETCH_PRESETS.shaft,
    points: SKETCH_PRESETS.shaft.points.map(([x, y]) => [x, y, 0]),
    revolveDeg: 360,
  };
  const filletShaft = { ...SKETCH_PRESETS.shaft, revolveDeg: 360 };
  const sSharpS = createSketchSolid(kernel, sharpShaft);
  const sFilletS = createSketchSolid(kernel, filletShaft);
  assert.ok(
    meshStats(sFilletB).triangles > meshStats(sSharpB).triangles,
    "filleted bracket should have more triangles",
  );
  assert.ok(
    meshStats(sFilletS).triangles > meshStats(sSharpS).triangles,
    "filleted shaft should have more triangles",
  );
  for (const [label, s] of [
    ["filleted bracket extrude", sFilletB],
    ["filleted shaft revolve", sFilletS],
  ]) {
    const a = analyzePart(s);
    assert.equal(a.watertight, true, `${label} must be watertight`);
    assert.equal(a.openEdges, 0, `${label} openEdges`);
    assert.equal(a.nonManifoldEdges, 0, `${label} nonManifoldEdges`);
  }
});

test("v0.9.0: global XY shrinkage scales 3MF export and FDM slicing without mutating Z", () => {
  const box = part("Box");
  const nomProj = plate(box);
  const shrProj = { ...plate(box), shrinkage: 1.0 };
  assert.ok(valid(shrProj), "shrinkage=1.0 should be valid");
  assert.equal(
    valid({ ...plate(box), shrinkage: 5 }),
    false,
    "shrinkage=5 must be rejected",
  );

  // 3MF export check
  const bytes = export3MF(shrProj, [mesh(box)]);
  const unzipped = unzipSync(bytes);
  const xml = strFromU8(unzipped["3D/3dmodel.model"]);
  assert.ok(
    xml.includes('name="XYShrinkagePercent">1</metadata>'),
    "3MF metadata should embed XYShrinkagePercent",
  );
  const importedParts = importMesh("shrunk.3mf", bytes.buffer);
  assert.equal(importedParts.length, 1);
  const imported = importedParts[0];
  const m = mesh(imported);
  assert.ok(
    Math.abs(imported.w - box.w * 1.01) < 0.02,
    `3MF w=${imported.w}, expected ${box.w * 1.01}`,
  );
  assert.ok(
    Math.abs(imported.d - box.d * 1.01) < 0.02,
    `3MF d=${imported.d}, expected ${box.d * 1.01}`,
  );
  assert.ok(
    Math.abs(imported.h - box.h) < 0.02,
    `3MF h=${imported.h}, expected ${box.h}`,
  );
  assert.ok(m.geometry.attributes.position.count > 0);

  // FDM slicing check
  const nomJob = prepare(nomProj, 0.2);
  const shrJob = prepare(shrProj, 0.2);
  assert.equal(shrJob.count, nomJob.count, "Z layer count must stay unchanged");
  const nomSpanX = nomJob.bounds[2] - nomJob.bounds[0];
  const shrSpanX = shrJob.bounds[2] - shrJob.bounds[0];
  const nomSpanY = nomJob.bounds[3] - nomJob.bounds[1];
  const shrSpanY = shrJob.bounds[3] - shrJob.bounds[1];
  assert.ok(
    Math.abs(shrSpanX / nomSpanX - 1.01) < 0.002,
    `slice X scale=${shrSpanX / nomSpanX}`,
  );
  assert.ok(
    Math.abs(shrSpanY / nomSpanY - 1.01) < 0.002,
    `slice Y scale=${shrSpanY / nomSpanY}`,
  );
  // Check actual sliced wall contours at layer 5
  const cNom = layerContours(nomJob, 5).flatMap((p) => p);
  const cShr = layerContours(shrJob, 5).flatMap((p) => p);
  const cSpan = (pts) => {
    let minX = Infinity,
      maxX = -Infinity;
    for (const p of pts) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
    }
    return maxX - minX;
  };
  assert.ok(
    Math.abs(cSpan(cShr) / cSpan(cNom) - 1.01) < 0.003,
    `contour X scale=${cSpan(cShr) / cSpan(cNom)}`,
  );
});

import { exportSTEP } from "./io.mjs";
import {
  solveSketchConstraints,
  mateParts,
  createCalibrationParts,
} from "./cad.mjs";
import {
  subdivideSolid,
  smoothSolid,
  bevelEdgesSolid,
  createSculptBase,
  applySculptBrush,
  packSculptedGeometry,
  buildVertexNeighbors,
} from "./sculpt.mjs";
import { fitArcs } from "./slice.mjs";

test("v1.0.0: ISO STEP AP214 export and import round-trip preserves dimensions, watertightness, and XY shrinkage", () => {
  const box = { ...part("Box"), w: 40, d: 30, h: 20, name: "MountBlock" };
  const shrProj = { ...plate(box), shrinkage: 1.0 };
  const bytes = exportSTEP(shrProj, [mesh(box)]);
  const text = new TextDecoder().decode(bytes);
  assert.ok(text.startsWith("ISO-10303-21;"), "missing STEP preamble");
  assert.ok(text.includes("MANIFOLD_SOLID_BREP('MountBlock'"), "missing MANIFOLD_SOLID_BREP");
  assert.ok(text.includes("SI_UNIT(.MILLI.,.METRE.)"), "missing SI mm unit");
  assert.ok(text.trimEnd().endsWith("END-ISO-10303-21;"), "missing STEP terminator");

  const reimported = importMesh("mount.step", bytes.buffer);
  assert.equal(reimported.length, 1);
  const p = reimported[0];
  assert.ok(Math.abs(p.w - 40.4) < 0.02, `STEP w=${p.w}`);
  assert.ok(Math.abs(p.d - 30.3) < 0.02, `STEP d=${p.d}`);
  assert.ok(Math.abs(p.h - 20.0) < 0.02, `STEP h=${p.h}`);
  const a = analyzePart(p);
  assert.equal(a.watertight, true, "re-imported STEP must be watertight");
  assert.equal(a.openEdges, 0);
});

test("v1.0.0: 2D Sketch constraint solver converges on horizontal, vertical, length, equal, symmetricX, and fixed constraints", async () => {
  const pts = [
    [0, 0, 0],
    [38, 4, 0],
    [41, 22, 0],
    [2, 19, 0],
  ];
  const constraints = [
    { type: "fixed", a: 0, x: 0, y: 0 },
    { type: "horizontal", a: 0, b: 1 },
    { type: "length", a: 0, b: 1, value: 40 },
    { type: "vertical", a: 1, b: 2 },
    { type: "length", a: 1, b: 2, value: 25 },
    { type: "horizontal", a: 2, b: 3 },
    { type: "equal", a1: 0, b1: 1, a2: 3, b2: 2 },
  ];
  const res = solveSketchConstraints(pts, constraints, 80);
  assert.ok(res.converged, `constraint residual=${res.residual}`);
  assert.ok(Math.abs(res.points[1][0] - 40) < 0.02);
  assert.ok(Math.abs(res.points[1][1]) < 0.02);
  assert.ok(Math.abs(res.points[2][0] - 40) < 0.02);
  assert.ok(Math.abs(res.points[2][1] - 25) < 0.02);

  const sym = solveSketchConstraints(
    [
      [12, 5, 0],
      [-8, 9, 0],
    ],
    [{ type: "symmetricX", a: 0, b: 1 }],
  );
  assert.ok(sym.converged);
  assert.ok(Math.abs(sym.points[0][0] + sym.points[1][0]) < 0.01);
  assert.ok(Math.abs(sym.points[0][1] - sym.points[1][1]) < 0.01);

  const kernel = await Module();
  kernel.setup();
  const s = createSketchSolid(kernel, { points: pts, constraints, heightMm: 10 });
  assert.equal(s.cadRecipe?.type, "sketch");
  assert.equal(s.cadRecipe?.constraints?.length, constraints.length);
  assert.ok(Math.abs(s.w - 40) < 0.05);
  assert.ok(Math.abs(s.d - 25) < 0.05);
  assert.equal(analyzePart(s).watertight, true);
});

test("v1.0.0: Assembly mates align concentric, stackTop, flushX, and exact pitch-matched gearMesh", () => {
  const base = { ...part("Box"), w: 40, d: 30, h: 10, x: 15, y: -5, z: 0 };
  const top = { ...part("Cylinder"), w: 20, d: 20, h: 12, x: -30, y: 20, z: 0 };
  const c = mateParts(top, base, "concentric");
  assert.equal(c.x, 15);
  assert.equal(c.y, -5);
  const st = mateParts(top, base, "stackTop", 0.5);
  assert.equal(st.z, 10.5);
  const fx = mateParts(top, base, "flushX", 1);
  assert.equal(fx.x, 15 + 20 + 10 + 1);

  const g1 = { ...part("Gear"), w: 50, d: 50, teeth: 16, x: -20, y: 10, z: 0, angle: 0 };
  const g2 = { ...part("Gear"), w: 40, d: 40, teeth: 12, x: 30, y: 0, z: 0, angle: 0 };
  const gm = mateParts(g2, g1, "gearMesh", 0.2);
  const expectedRp1 = 25 * (16 / 18);
  const expectedRp2 = 20 * (12 / 14);
  assert.ok(Math.abs(gm.x - (-20 + expectedRp1 + expectedRp2 + 0.2)) < 0.01);
  assert.equal(gm.y, 10);
  assert.ok(Math.abs(gm.angle - 15) < 0.01);
  assert.throws(() => mateParts(base, g1, "gearMesh"));
});

test("v1.0.0: 3D edge chamfer and fillet refine sharp creases and remain watertight", async () => {
  const kernel = await Module();
  kernel.setup();
  const box = { ...part("Box"), w: 30, d: 30, h: 20 };
  const baseA = analyzePart(box);
  const cham = bevelEdgesSolid(kernel, box, 1.5, "chamfer");
  const fill = bevelEdgesSolid(kernel, box, 1.5, "fillet");
  const cA = analyzePart(cham);
  const fA = analyzePart(fill);
  assert.equal(cA.watertight, true, "chamfered box must be watertight");
  assert.equal(cA.openEdges, 0);
  assert.equal(fA.watertight, true, "filleted box must be watertight");
  assert.equal(fA.openEdges, 0);
  assert.ok(cA.volumeCm3 < baseA.volumeCm3, "chamfer should shave corner volume");
  assert.ok(fA.volumeCm3 < baseA.volumeCm3, "fillet should round corner volume");
  assert.ok(meshStats(cham).triangles > meshStats(box).triangles);
  assert.ok(meshStats(fill).triangles > meshStats(box).triangles);
});

test("v1.0.0: Loop subdivision and Taubin smooth refine closed meshes with zero open edges", () => {
  const box = { ...part("Box"), w: 24, d: 24, h: 24 };
  const baseTris = meshStats(box).triangles;
  const sub1 = subdivideSolid(box, 1);
  assert.equal(meshStats(sub1).triangles, baseTris * 4, "Loop subdivision quadruples faces");
  const aSub = analyzePart(sub1);
  assert.equal(aSub.watertight, true);
  assert.equal(aSub.openEdges, 0);
  assert.equal(aSub.nonManifoldEdges, 0);

  const sm = smoothSolid(sub1, 4);
  const aSm = analyzePart(sm);
  assert.equal(aSm.watertight, true);
  assert.equal(aSm.openEdges, 0);
  assert.ok(aSm.volumeCm3 > 0);
});

test("v1.0.0: Organic Sculpt clay base and 6 brushes with X symmetry remain watertight and FDM sliceable", () => {
  const clay = createSculptBase("sphere", 48, 3);
  const a0 = analyzePart(clay);
  assert.equal(a0.watertight, true, "clay base must be watertight");
  assert.equal(a0.openEdges, 0);
  assert.ok(meshStats(clay).triangles >= 320);

  const raw = unpackMesh(clay);
  const pos = new Float32Array(raw.vertices);
  const idx = new Uint32Array(raw.faces);
  const nbrs = buildVertexNeighbors(pos.length / 3, idx);
  const hit = { x: 18, y: 0, z: 16 };
  const nrm = { x: 0.75, y: 0, z: 0.66 };

  const clayRes = applySculptBrush(pos, idx, hit, nrm, {
    brush: "clay",
    radius: 12,
    strength: 0.8,
    symmetryX: true,
    neighbors: nbrs,
  });
  assert.equal(clayRes.mirrored, true);
  assert.ok(clayRes.modifiedCount > 4);
  const afterClay = packSculptedGeometry(clay, pos, idx);
  const aClay = analyzePart(afterClay);
  assert.equal(aClay.watertight, true);
  assert.ok(aClay.volumeCm3 > a0.volumeCm3, "clay brush should add volume");

  const carvePos = new Float32Array(raw.vertices);
  applySculptBrush(carvePos, idx, hit, nrm, {
    brush: "carve",
    radius: 12,
    strength: 0.8,
    symmetryX: true,
  });
  const afterCarve = packSculptedGeometry(clay, carvePos, idx);
  assert.ok(analyzePart(afterCarve).volumeCm3 < a0.volumeCm3, "carve brush should remove volume");

  for (const brush of ["smooth", "pinch", "flatten", "grab"]) {
    const p2 = new Float32Array(raw.vertices);
    const res = applySculptBrush(p2, idx, hit, nrm, {
      brush,
      radius: 12,
      strength: 0.5,
      dragDelta: { x: 1, y: 0, z: 2 },
      neighbors: nbrs,
    });
    assert.ok(res.modifiedCount > 0, `${brush} should modify vertices`);
  }

  const job = prepare(plate(afterClay), 0.2);
  assert.ok(layerDetail(job, 20, 15).paths.length > 0);
});

test("v1.0.0: Calibration test-plate generator creates watertight tolerance, xycross (100x100mm), overhang, and retraction prints", async () => {
  const kernel = await Module();
  kernel.setup();
  for (const type of ["tolerance", "xycross", "overhang", "retraction"]) {
    const items = createCalibrationParts(kernel, type);
    assert.ok(items.length >= 1, `${type} returned empty`);
    if (type === "tolerance") assert.equal(items.length, 2, "tolerance returns gauge + 8mm pin");
    if (type === "xycross") {
      assert.ok(Math.abs(items[0].w - 100) < 0.1, `xycross w=${items[0].w}`);
      assert.ok(Math.abs(items[0].d - 100) < 0.1, `xycross d=${items[0].d}`);
    }
    for (const item of items) {
      assert.ok(valid(plate(item)), `${type} part ${item.name} must be valid`);
      const a = analyzePart(item);
      assert.equal(a.watertight, true, `${type} part ${item.name} must be watertight`);
      assert.equal(a.openEdges, 0);
      const job = prepare(plate(item), 0.2);
      assert.ok(layerDetail(job, 2, 20).paths.length > 0);
    }
  }
});

test("v1.0.0: Production FDM slicing supports Klipper/Marlin PA & accel, elephant foot, scarf seam Z-ramp, wipe, and G2/G3 arc fitting", () => {
  const kh = header("Voron 2.4 300", materials.ABS, false, {
    firmware: "klipper",
    pa: 0.045,
    accel: 6000,
  });
  assert.ok(kh.includes("SET_PRESSURE_ADVANCE ADVANCE=0.0450"));
  assert.ok(kh.includes("SET_VELOCITY_LIMIT ACCEL=6000"));
  const mh = header("Prusa MK4S", materials.PLA, false, {
    firmware: "marlin",
    pa: 0.03,
    accel: 4000,
  });
  assert.ok(mh.includes("M900 K0.0300"));
  assert.ok(mh.includes("M204 P4000 T4800"));

  // Elephant foot compensation shrinks layer 0 outer wall span without altering layer 5
  const boxJob = prepare(plate({ ...part("Box"), w: 30, d: 30, h: 10 }), 0.2);
  const spanX = (paths) => {
    const xs = paths.flat().map((p) => p[0]);
    return Math.max(...xs) - Math.min(...xs);
  };
  const l0Nom = layerDetail(boxJob, 0, 0, { walls: 1 }).walls;
  const l0Ef = layerDetail(boxJob, 0, 0, { walls: 1, elephantFootMm: 0.3 }).walls;
  const l5Ef = layerDetail(boxJob, 5, 0, { walls: 1, elephantFootMm: 0.3 }).walls;
  assert.ok(
    Math.abs(spanX(l0Nom) - spanX(l0Ef) - 0.6) < 0.05,
    `elephant foot delta=${spanX(l0Nom) - spanX(l0Ef)}`,
  );
  assert.ok(Math.abs(spanX(l5Ef) - spanX(l0Nom)) < 0.05);

  // Scarf joint seam emits ramped Z moves inside perimeter
  const scarfDet = layerDetail(boxJob, 5, 0, { walls: 2, seam: "scarf" });
  const scarfCode = gcode(boxJob, 5, scarfDet.paths);
  assert.match(scarfCode, /G1 X[\d.]+ Y[\d.]+ Z[\d.]+ E/, "scarf Z-ramped move missing");

  // Wipe-on-retract emits E0 wipe before retraction on inter-part travel (> 1.5 mm)
  const twoJob = prepare(
    plate(
      { ...part("Box"), x: -25, w: 16, d: 16, h: 6 },
      { ...part("Box"), x: 25, w: 16, d: 16, h: 6 },
    ),
    0.2,
  );
  const twoDet = layerDetail(twoJob, 5, 0, { walls: 1 });
  const wipeCode = gcode(twoJob, 5, twoDet.paths, { wipeMm: 1.0, combing: false });
  assert.ok(wipeCode.includes(" E0 F2400"), "wipe-on-retract E0 move missing");

  // Arc fitting compresses Cylinder outer loop into G2/G3 commands
  const cylJob = prepare(plate({ ...part("Cylinder"), w: 40, d: 40, h: 10 }), 0.2);
  const cylDet = layerDetail(cylJob, 5, 0, { walls: 1 });
  const rawCode = gcode(cylJob, 5, cylDet.paths, { arcFitting: false });
  const arcCode = gcode(cylJob, 5, cylDet.paths, { arcFitting: true });
  assert.ok(fitArcs(cylDet.paths[0], 0.02).some((c) => c.type === "G2" || c.type === "G3"));
  assert.match(arcCode, /G[23] X[\d.]+ Y[\d.]+ I-?[\d.]+ J-?[\d.]+ E/);
  assert.ok(arcCode.split("\n").length < rawCode.split("\n").length);
});

test("v1.0.0: Multi-material AMS slots, height color swaps (M600/T1), prime tower, and 3MF metadata", () => {
  const p1 = { ...part("Box"), x: -25, w: 20, d: 20, h: 10, extruder: 1, color: "#47cdb6" };
  const p2 = { ...part("Box"), x: 25, w: 20, d: 20, h: 10, extruder: 2, color: "#f4b961" };
  const proj = {
    ...plate(p1, p2),
    ams: [
      { color: "#47cdb6", material: "PLA" },
      { color: "#f4b961", material: "PLA" },
      { color: "#e06c75", material: "PETG" },
      { color: "#61afef", material: "ABS" },
    ],
    colorSwaps: [{ zMm: 4.0, slot: 3 }],
  };
  assert.ok(valid(proj), "multi-material AMS project should be valid");
  assert.equal(valid({ ...plate({ ...p1, extruder: 5 }) }), false);

  const bytes = export3MF(proj, proj.parts.map(mesh));
  const xml = strFromU8(unzipSync(bytes)["3D/3dmodel.model"]);
  assert.ok(xml.includes('name="ExtruderMap">2:1,3:2</metadata>'));
  assert.ok(xml.includes('name="ColorSwapsMm">4:T2</metadata>'));
  assert.ok(xml.includes("Slot 2 -"));

  const job = prepare(proj, 0.2);
  const det = layerDetail(job, 10, 0, { walls: 1 });
  const code = gcode(job, 10, det.paths, {
    colorSwap: { slot: 3, mode: "m600" },
    primeTower: true,
  });
  assert.ok(code.includes("M600"), "missing M600 color swap");
  assert.ok(code.includes("T1"), "missing T1 extruder tool change");
  assert.ok(code.includes(";PRIME_TOWER"), "missing prime tower");
});





