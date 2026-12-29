import { reviewPaths } from "./path-review.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import {
  builtInBeds as beds,
  mesh,
  part,
  shapes,
  valid,
  check,
} from "./model.mjs";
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
      if (expected[name]) assert.ok(header(name).includes(expected[name]));
      else assert.throws(() => header(name));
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

import { importSTL, measures } from "./stl.mjs";
test("STL round trips all primitives with placement reset", async () => {
  const kernel = await Module();
  kernel.setup();
  for (const kind of shapes) {
    const obj = mesh({ ...part(kind), x: 17, z: 4 });
    const bytes = new STLExporter().parse(obj, { binary: true }).buffer;
    const result = importSTL(kernel, bytes);
    assert.equal(result.x, 0);
    assert.equal(result.z, 0);
    assert.ok(
      Math.abs(
        measures(mesh(result).geometry).volume / measures(obj.geometry).volume -
          1,
      ) < 0.001,
    );
  }
});
test("ASCII STL preserves scale through save, reopen and slicing", async () => {
  const kernel = await Module();
  kernel.setup();
  const stl = new STLExporter().parse(
    mesh({ ...part("Box"), w: 10, d: 20, h: 30 }),
  );
  const solid = importSTL(kernel, new TextEncoder().encode(stl).buffer);
  const project = JSON.parse(JSON.stringify(plate(solid)));
  assert.ok(valid(project));
  const stats = measures(mesh(project.parts[0]).geometry);
  assert.equal(stats.area, 2200);
  assert.equal(stats.volume, 6000);
  assert.equal(prepare(project, 0.2).count, 150);
  assert.ok(layer(prepare(project, 0.2), 0).length > 0);
});
test("invalid, open and oversized STL inputs are rejected", async () => {
  const kernel = await Module();
  kernel.setup();
  const encode = (o) =>
    new STLExporter().parse(mesh(o), { binary: true }).buffer;
  const buf = encode(part("Box"));
  assert.throws(() => importSTL(kernel, buf.slice(0, -1)));
  const open = buf.slice(0, -50);
  new DataView(open).setUint32(80, 11, true);
  assert.throws(() => importSTL(kernel, open), /closed/);
  new DataView(buf).setFloat32(96, NaN, true);
  assert.throws(() => importSTL(kernel, buf), /invalid/);
  assert.throws(
    () => importSTL(kernel, encode({ ...part("Box"), w: 1500 })),
    /Dimensions/,
  );
  assert.throws(() =>
    importSTL(kernel, new TextEncoder().encode("solid x\nendsolid").buffer),
  );
});

import { importModels, to3MF } from "./formats.mjs";
import { changeShape } from "./tools.mjs";
import { swaps } from "./process.mjs";
import { unzipSync, strFromU8 } from "fflate";
test("OBJ repairs winding, repeated and degenerate faces, rejects holes", async () => {
  const kernel = await Module();
  kernel.setup();
  const source =
    "v 0 0 0\nv 12 0 0\nv 0 12 0\nv 0 0 12\nf 1 2 3\nf 1 2 4\nf 1 4 3\nf 2 3 4\nf 1 2 3\nf 1 1 2\n";
  const [o] = await importModels(
    kernel,
    "test.OBJ",
    new TextEncoder().encode(source).buffer,
  );
  assert.equal(o.flipped, 1);
  assert.equal(o.removed, 2);
  assert.equal(measures(mesh(o).geometry).volume, 288);
  await assert.rejects(
    importModels(
      kernel,
      "open.obj",
      new TextEncoder().encode(source.replace("f 2 3 4", "")).buffer,
    ),
    /closed/,
  );
});
test("hollowing creates a cavity, then a drain through the base", async () => {
  const k = await Module();
  k.setup();
  const box = part("Box");
  const shell = changeShape(k, box, "hollow", { wall: 2, drain: 0 });
  assert.equal(
    Math.round(measures(mesh(shell).geometry).volume),
    36 ** 3 - 32 ** 3,
  );
  const drilled = changeShape(k, box, "hollow", { wall: 2, drain: 4 });
  const job = prepare({ ...plate(drilled), bed: "Mars 5 Ultra" }, 0.1);
  assert.equal(layer(job, 0).length, 2);
  assert.equal(layer(job, 100).length, 2);
  assert.equal(layer(job, 359).length, 1);
  assert.throws(() => changeShape(k, box, "hollow", { wall: 20, drain: 0 }));
});
test("sculpt brushes change subdivided solids", async () => {
  const k = await Module();
  k.setup();
  const r = changeShape(k, part("Box"), "refine");
  assert.equal(r.faces.length, 144);
  for (const a of ["Raise", "Carve", "Smooth", "Pinch"]) {
    const out = changeShape(k, r, a, {
      point: [16, 16, 36],
      normal: [0, 0, 1],
      strength: 0.3,
      radius: 10,
    });
    assert.ok(valid(plate(out)));
    assert.notEqual(measures(mesh(out).geometry).volume, 36 ** 3);
  }
});
test("3MF palette, assignments and manual swaps", () => {
  const bytes = to3MF(
    plate(part("Box"), { ...part("Box"), x: 50, color: "#ff0000" }),
  );
  const xml = strFromU8(unzipSync(bytes)["3D/3dmodel.model"]);
  assert.match(xml, /displaycolor="#FF0000"/);
  assert.match(xml, /pid="1" pindex="1"/);
  assert.deepEqual(swaps("Prusa MK4S", "3, 5", 5), [3, 5]);
  for (const text of ["1", "6", "3,3", "5,4", "NaN", "0"])
    assert.throws(() => swaps("Prusa MK4S", text, 5));
  assert.throws(() => swaps("Kobra S1", "2", 5));
});

import {
  calibration,
  profileFor,
  planPlate,
  parseStats,
  assignedPlate,
} from "./driver.mjs";
import { readFileSync } from "node:fs";
const fixture = readFileSync(new URL("./fixture.ini", import.meta.url), "utf8");
const dual = {
  version: 1,
  bed: "Prusa XL 2T",
  parts: [
    { ...part("Box"), x: -30, color: "#ffffff" },
    { ...part("Box"), x: 30, color: "#000000" },
  ],
};
const slots = { "#ffffff": 1, "#000000": 2 };
test("reject config mismatches, external scripts and duplicates", () => {
  assert.equal(profileFor(dual.bed, fixture).printer_model, "XL2");
  for (const text of [
    fixture + "post_process = example\n",
    fixture + "layer_height = 0.4",
    fixture.replace("360x360", "330x330"),
    fixture.replace("0.4,0.4", "0.4"),
  ])
    assert.throws(() => profileFor(dual.bed, text));
  assert.throws(() => profileFor("Prusa MK4S", fixture));
});
test("two material routes include Prusa volume ranges and optional tower", () => {
  const text = strFromU8(
    unzipSync(assignedPlate(dual, slots))["Metadata/Slic3r_PE_model.config"],
  );
  assert.match(text, /extruder" value="2"/);
  assert.match(text, /lastid="11"/);
  assert.ok(planPlate(dual, slots).tower);
  assert.equal(planPlate(dual, { ...slots, "#000000": 1 }).tower, null);
  assert.throws(() => planPlate(dual, { ...slots, "#000000": 3 }));
  const full = {
    ...dual,
    parts: dual.parts.map((o, i) => ({
      ...o,
      x: i ? 90 : -90,
      w: 179,
      d: 359,
    })),
  };
  assert.throws(() => planPlate(full, slots), /clear tower/);
});
test("postflight detects wipe extrusion outside reserved rectangle", () => {
  const tower = { x: 20, y: 20, width: 45 };
  const text =
    ";LAYER_CHANGE\nG1 Z0.2\n;TYPE:Wipe tower\nG1 X22 Y25\nG1 X45 E1\n";
  reviewPaths(text, "Prusa XL 2T", tower);
  assert.throws(() => reviewPaths(text + "G1 Y190 E2", "Prusa XL 2T", tower));
});
test("grams per tool include purge mass only once", () => {
  const text =
    "; filament used [g] = 20, 40\n; total toolchanges = 7\n; total filament used for wipe tower [g] = 10\n;TYPE:Wipe tower\n";
  const plan = planPlate(dual, slots);
  assert.equal(parseStats(text, plan, [1000, 2000]).total, 100);
  assert.throws(() => parseStats("", plan, [1000, 2000]));
  assert.throws(() => parseStats(text, plan, [1000]));
});
test("20 mm test cube computes bounded axis corrections", () => {
  assert.deepEqual(calibration([20, 19.8, 20.1]), [1, 20 / 19.8, 20 / 20.1]);
  assert.throws(() => calibration([0, 20, 20]));
});
test("adjacent colour regions can touch but cannot penetrate", () => {
  const touching = {
    ...dual,
    parts: dual.parts.map((o, i) => ({ ...o, x: i ? 18 : -18 })),
  };
  assert.ok(planPlate(touching, slots).tower);
  touching.parts[1].x = 17;
  assert.throws(() => planPlate(touching, slots));
});

test("PrusaSlicer 2.9 reads reserved tower coordinates from the 3MF plate", () => {
  const name = "Metadata/Prusa_Slicer_wipe_tower_information.xml";
  assert.equal(unzipSync(assignedPlate(dual, slots))[name], undefined);
  const tower = { x: 75, y: 275, width: 45 };
  const xml = strFromU8(unzipSync(assignedPlate(dual, slots, tower))[name]);
  assert.match(
    xml,
    /bed_idx="0" position_x="75" position_y="275" rotation_deg="0"/,
  );
});
test("voxel remesh keeps a through bore and checks grid bounds", async () => {
  const k = await Module();
  k.setup();
  const o = part("Bushing");
  const rebuilt = changeShape(k, o, "Remesh", { spacing: 2 });
  assert.ok(valid(plate(rebuilt)));
  const volume = (o) => measures(mesh(o).geometry).volume;
  assert.ok(Math.abs(volume(rebuilt) / volume(o) - 1) < 0.03);
  const job = prepare({ ...plate(rebuilt), bed: "Mars 5 Ultra" }, 0.1);
  assert.equal(layer(job, Math.floor(job.count / 2)).length, 2);
  assert.throws(
    () => changeShape(k, part("Box"), "Remesh", { spacing: 0.2 }),
    /Grid/,
  );
  assert.throws(() => changeShape(k, o, "Remesh", { spacing: NaN }), /spacing/);
});
test("front protection preserves reverse faces and inflate follows normals", async () => {
  const k = await Module();
  k.setup();
  const o = part("Sphere");
  const opts = {
    point: [0, 0, o.h],
    normal: [0, 0, 1],
    radius: 80,
    strength: 0.5,
  };
  const volume = (o) => measures(mesh(o).geometry).volume;
  const inflated = changeShape(k, o, "Inflate", opts);
  const guarded = changeShape(k, o, "Inflate", { ...opts, frontOnly: true });
  const deflated = changeShape(k, o, "Deflate", opts);
  assert.ok(
    volume(inflated) > volume(guarded) &&
      volume(guarded) > volume(o) &&
      volume(deflated) < volume(o),
  );
  assert.ok(Math.abs(guarded.h - o.h - 0.5) < 0.01);
  assert.ok(inflated.h > guarded.h + 0.1);
});
test("stroke cell lookup matches direct brush sampling and sharp falloff reduces displacement", async () => {
  const k = await Module();
  k.setup();
  const o = part("Sphere");
  const sample = { point: [0, 0, o.h], normal: [0, 0, 1] };
  const options = { ...sample, radius: 12, strength: 1 };
  const direct = changeShape(k, o, "Raise", options);
  const lookup = changeShape(k, o, "Raise", {
    ...options,
    samples: Array(16).fill(sample),
  });
  assert.deepEqual(lookup.vertices, direct.vertices);
  const sharp = changeShape(k, o, "Raise", { ...options, falloff: "Sharp" });
  assert.ok(
    measures(mesh(sharp).geometry).volume <
      measures(mesh(direct).geometry).volume,
  );
});
test("remeshing preserves the void of a hollow box in middle layers", async () => {
  const k = await Module();
  k.setup();
  const shell = changeShape(k, part("Box"), "hollow", { wall: 4, drain: 0 });
  const output = changeShape(k, shell, "Remesh", { spacing: 1.5 });
  const job = prepare({ ...plate(output), bed: "Mars 5 Ultra" }, 0.1);
  assert.equal(layer(job, 15).length, 1);
  assert.equal(layer(job, 180).length, 2);
  assert.equal(layer(job, 340).length, 1);
});
test("pressure scales mirrored strokes like equivalent brush strength", async () => {
  const k = await Module();
  k.setup();
  const o = part("Sphere");
  const opts = {
    point: [8, 0, 34],
    normal: [0, 0, 1],
    radius: 8,
    strength: 1,
    mirror: true,
  };
  for (const action of [
    "Raise",
    "Carve",
    "Inflate",
    "Deflate",
    "Flatten",
    "Crease",
    "Pinch",
    "Smooth",
  ]) {
    const a = changeShape(k, o, action, { ...opts, pressure: 0.25 });
    const b = changeShape(k, o, action, { ...opts, strength: 0.25 });
    assert.deepEqual(a.vertices, b.vertices, action);
    assert.deepEqual(a.faces, b.faces, action);
    assert.equal(a.h, b.h);
  }
  for (const pressure of [-1, 1.1, NaN, Infinity])
    assert.throws(
      () => changeShape(k, o, "Raise", { ...opts, pressure }),
      /pressure/,
    );
  assert.throws(
    () => changeShape(k, o, "Raise", { ...opts, pressure: 0 }),
    /No vertices/,
  );
});
test("slice-only correction uses printer axes for rotated models and preserves the project", () => {
  const p = {
    ...dual,
    parts: [{ ...dual.parts[0], w: 10, d: 20, h: 15, x: 40, angle: 90 }],
  };
  const saved = structuredClone(p);
  const readings = [19.8, 20.2, 19.5];
  const [x, y, z] = calibration(readings);
  const plan = planPlate(p, slots, 45, readings);
  const box = plan.boxes[0];
  assert.ok(Math.abs(box.min.x - 30 * x) < 1e-5);
  assert.ok(Math.abs(box.max.y - 5 * y) < 1e-5);
  assert.equal(box.min.z, 0);
  assert.ok(Math.abs(box.max.z - 15 * z) < 1e-5);
  const xml = strFromU8(
    unzipSync(assignedPlate(p, slots, null, readings))["3D/3dmodel.model"],
  );
  const vertices = [
    ...xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g),
  ];
  for (const [i, axis, offset] of [
    [1, "x", 180],
    [2, "y", 180],
    [3, "z", 0],
  ]) {
    const values = vertices.map((v) => Number(v[i]) - offset);
    assert.ok(Math.abs(Math.min(...values) - box.min[axis]) < 1e-5);
    assert.ok(Math.abs(Math.max(...values) - box.max[axis]) < 1e-5);
  }
  assert.deepEqual(p, saved);
  assert.ok(Math.abs(planPlate(p, slots).boxes[0].min.x - 30) < 1e-6);
});
test("corrected seams remain shared and a newly out-of-bed plate is refused", () => {
  const p = { ...dual, parts: dual.parts.map((o, i) => ({ ...o, x: i * 36 })) };
  const [a, b] = planPlate(p, slots, 45, [19, 20, 21]).boxes;
  assert.ok(Math.abs(a.max.x - b.min.x) < 1e-6);
  p.parts[1].x = 161;
  assert.ok(planPlate(p, slots));
  assert.throws(() => planPlate(p, slots, 45, [19, 20, 20]), /Outside/);
  for (const invalid of [null, Array(3), [19, 20, 22], ["20", 20, 20]])
    assert.throws(() => assignedPlate(p, slots, null, invalid), /readings/);
});
test("native slicing rejects stacked profile shrinkage before launching the slicer", async () => {
  const { sliceNative } = await import("./production.mjs");
  for (const axis of ["xy", "z"])
    await assert.rejects(
      sliceNative(
        "unused",
        fixture + "\nfilament_shrinkage_compensation_" + axis + " = 0%,0.35%\n",
        { project: dual, slots, cubeReadings: [20, 19.9, 20] },
      ),
      /already adjusts/,
    );
});
test("slice compensation moves the purge tower when the original reserve becomes obstructed", () => {
  const p = {
    ...dual,
    parts: [{ ...dual.parts[0], x: -90, y: 110 }, dual.parts[1]],
  };
  assert.equal(planPlate(p, slots).tower.x, 15);
  const { tower, boxes } = planPlate(p, slots, 45, [19, 20, 20]);
  assert.ok(boxes[0].min.x + 180 < 70);
  assert.ok(tower.x > boxes[0].max.x + 180 + 10);
});
import { flowJob, trialProfile, confirmFlow } from "./flow-calibration.mjs";
const trial = { tile: true, tool: 2, percent: 2 };
test("tile replaces the plate only in the trial and plate mode requires a used tool", () => {
  const saved = structuredClone(dual);
  const result = flowJob(dual, slots, trial, 2);
  const [p] = result.project.parts;
  assert.equal(result.project.parts.length, 1);
  assert.deepEqual([p.w, p.d, p.h, result.slots[p.color]], [30, 30, 2, 2]);
  assert.deepEqual(dual, saved);
  assert.equal(
    flowJob(dual, slots, { ...trial, tile: false }, 2).project,
    dual,
  );
  assert.throws(
    () =>
      flowJob(
        dual,
        { "#ffffff": 1, "#000000": 1 },
        { ...trial, tile: false },
        2,
      ),
    /assigned/,
  );
  for (const bad of [
    { percent: 6 },
    { percent: -5.5 },
    { percent: 1.25 },
    { percent: null },
    { tool: 3 },
    { tool: 0 },
    { tile: "no" },
  ])
    assert.throws(() => flowJob(dual, slots, { ...trial, ...bad }, 2));
});
test("flow adjustment starts from the original per-tool value on every trial", () => {
  const text = fixture + "\nextrusion_multiplier = 0.95,1.02\n";
  const conf = profileFor(dual.bed, text);
  for (const percent of [-5, -0.5, 0, 2, 5]) {
    const { ini, report } = trialProfile(text, conf, { ...trial, percent }, 2);
    const parsed = profileFor(dual.bed, ini);
    assert.deepEqual(parsed.extrusion_multiplier.split(",").map(Number), [
      0.95,
      report.adjusted,
    ]);
    assert.ok(Math.abs(report.adjusted - 1.02 * (1 + percent / 100)) < 1e-7);
    assert.equal(conf.extrusion_multiplier, "0.95,1.02");
    confirmFlow(
      "; extrusion_multiplier = " + parsed.extrusion_multiplier + "\r\n",
      parsed,
    );
    for (const unexpected of ["", "1,1", "0.95,bad", "0.95"])
      assert.throws(
        () => confirmFlow("; extrusion_multiplier = " + unexpected, parsed),
        /confirm/,
      );
  }
  assert.throws(
    () => trialProfile(text, conf, { ...trial, expectedBase: 1 }, 2),
    /different starting/,
  );
});
test("flow calibration handles inherited values and rejects ambiguous lists", () => {
  for (const value of [undefined, "1", "1.0,1.0"]) {
    const { ini } = trialProfile(
      fixture,
      { extrusion_multiplier: value },
      trial,
      2,
    );
    assert.equal(profileFor(dual.bed, ini).extrusion_multiplier, "1,1.02");
  }
  for (const value of ["", "0.9,1,1", "1.0,1.2", "1,0.1", "1,NaN", "1,1%"])
    assert.throws(() =>
      trialProfile(fixture, { extrusion_multiplier: value }, trial, 2),
    );
});
test("retraction posts leave the design intact, route to one tool and use bounded increments", () => {
  const saved = structuredClone(dual);
  const rt = { kind: "retract", tile: true, tool: 2, delta: -0.15 };
  const result = flowJob(dual, slots, rt, 2);
  assert.deepEqual(dual, saved);
  const { boxes, tools, tower } = planPlate(result.project, result.slots);
  assert.equal(tower, null);
  assert.deepEqual(tools, [2]);
  assert.equal(boxes[1].min.x - boxes[0].max.x, 22);
  assert.equal(boxes[0].max.z, 12);
  for (const delta of [NaN, 0.01, 0.31, -0.35, null, "0.1"])
    assert.throws(() => flowJob(dual, slots, { ...rt, delta }, 2), /0.05/);
});
test("temperature tower has three open windows and one shared tool without changing the plate", () => {
  const saved = structuredClone(dual);
  const trial = {
    kind: "temperature",
    tile: true,
    tool: 2,
    low: 190,
    high: 210,
  };
  const t = flowJob(dual, slots, trial, 2);
  const plan = planPlate(t.project, t.slots);
  assert.deepEqual(plan.tools, [2]);
  assert.equal(plan.tower, null);
  const geometry = mesh(t.project.parts[0]).geometry;
  assert.ok(
    Math.abs(measures(geometry).volume - (32 * 32 - 3 * 18 * 8) * 10) < 0.001,
  );
  assert.deepEqual(dual, saved);
});

test("local brush normals and smoothing match a whole-mesh scan at the boundary", async () => {
  const k = await Module();
  k.setup();
  const body = part("Sphere");
  const focus = { point: [8, 0, 34], normal: [0, 0, 1], pressure: 0.4 };
  // Distant zero-pressure samples expand the scan bounds without affecting
  // which sample is nearest to a vertex on the sphere.
  const distant = [-100, 100].map((v) => ({
    point: [v, v, v],
    normal: [0, 0, 1],
    pressure: 0,
  }));
  for (const action of ["Inflate", "Smooth", "Raise", "Deflate"]) {
    const opts = {
      radius: 8,
      strength: 0.4,
      frontOnly: true,
      mirror: true,
      samples: [focus],
    };
    const local = changeShape(k, body, action, opts);
    const full = changeShape(k, body, action, {
      ...opts,
      samples: [focus, ...distant],
    });
    assert.deepEqual(local.vertices, full.vertices, action);
    assert.deepEqual(local.faces, full.faces, action);
    assert.equal(local.h, full.h, action);
  }
});

const configValue = (text, key, value) =>
  text.replace(new RegExp("^" + key + " = .*$", "m"), key + " = " + value);
for (const [key, value] of [
  ["bed_shape", "x0,360x0,360x360,0x360"],
  ["bed_shape", "0x0,360x,360x360,0x360"],
  ["max_print_height", "0x168"],
  ["layer_height", "Infinity"],
  ["layer_height", "1e-1"],
  ["layer_height", "0.6"],
  ["single_extruder_multi_material", "true"],
  ["single_extruder_multi_material", "2"],
  ["nozzle_diameter", "4e-1,0.4"],
  ["filament_diameter", "1.75,0"],
  ["filament_diameter", "1.75,1.75,1.75"],
  ["filament_diameter", "1.75,"],
  ["printer_technology", ""],
])
  test("profile rejects " + key + " = " + value, () => {
    const text =
      key === "printer_technology"
        ? fixture + "\nprinter_technology = \n"
        : configValue(fixture, key, value);
    assert.throws(() => profileFor(dual.bed, text));
  });
test("MMU slots share a physical nozzle while independent tools may differ", () => {
  let text = fixture;
  for (const [key, value] of Object.entries({
    bed_shape: "0x0,250x0,250x210,0x210",
    max_print_height: "220",
    printer_model: "MK4SMMU3",
    nozzle_diameter: ".4,0.40,0.400,.4,0.4",
    filament_diameter: "1.75",
    single_extruder_multi_material: "1",
  }))
    text = configValue(text, key, value);
  const name = "Prusa MK4S MMU3";
  assert.equal(profileFor(name, text).printer_model, "MK4SMMU3");
  assert.throws(() =>
    profileFor(
      name,
      configValue(text, "nozzle_diameter", "0.4,0.4,0.4,0.4,0.6"),
    ),
  );
  assert.equal(
    profileFor(dual.bed, configValue(fixture, "nozzle_diameter", ".4, .6"))
      .printer_model,
    "XL2",
  );
});
test("profile accepts BOM, CRLF, decimal coordinates and conventional spacing", () => {
  const ini = configValue(
    fixture,
    "bed_shape",
    "0.00x0, 360.0x0, 360x360, 0x360.00",
  );
  assert.equal(
    profileFor(dual.bed, "\uFEFF" + ini.replaceAll("\n", "\r\n")).printer_model,
    "XL2",
  );
});

const mixedProfile = configValue(fixture, "nozzle_diameter", "0.6,0.25");
for (const [key, value] of [
  ["layer_height", "0.3"],
  ["first_layer_height", "0.3"],
  ["first_layer_height", "150%"],
  ["first_layer_height", "-5%"],
  ["first_layer_height", "NaN"],
  ["first_layer_height", "0"],
  ["max_layer_height", "0.5,0.15"],
  ["min_layer_height", "0.1,0.22"],
  ["max_layer_height", "0.5,0.3,0.2"],
])
  test(
    "reject mixed-tool " + key + " " + value + " before executable lookup",
    async () => {
      const { sliceNative } = await import("./production.mjs");
      const ini = fixture.includes("\n" + key + " =")
        ? configValue(mixedProfile, key, value)
        : mixedProfile + "\n" + key + " = " + value + "\n";
      await assert.rejects(
        sliceNative("unused", ini, { project: dual, slots }),
        /layer height/i,
      );
    },
  );

import { processProfile, checkLayerHeights, layerTools } from "./driver.mjs";
const mixedConfig = profileFor(dual.bed, mixedProfile);
test("a parked nozzle does not limit a single-tool layer override", () => {
  const change = { layer_height: 0.4 };
  const ini = processProfile(mixedProfile, mixedConfig, change, [1]);
  const conf = profileFor(dual.bed, ini);
  checkLayerHeights(conf, [1]);
  assert.throws(() => checkLayerHeights(conf, [1, 2]), /Tool 2/);
  assert.throws(
    () => processProfile(mixedProfile, mixedConfig, change, [2]),
    /layer_height/,
  );
});
test("percentage first layers follow final overrides", () => {
  const ini = configValue(mixedProfile, "first_layer_height", "150%");
  const original = profileFor(dual.bed, ini);
  assert.throws(() => checkLayerHeights(original, [2]), /Tool 2 first layer/);
  const changed = processProfile(ini, original, { layer_height: 0.15 }, [2]);
  checkLayerHeights(profileFor(dual.bed, changed), [2]);
  checkLayerHeights({ ...original, first_layer_height: "125%" }, [2]);
});
for (const setting of [
  "support_material_extruder",
  "support_material_interface_extruder",
])
  test(setting + " respects support overrides and raft selection", () => {
    const conf = { ...mixedConfig, [setting]: "2", support_material: "0" };
    assert.deepEqual(layerTools(conf, [1]), [1]);
    assert.deepEqual(layerTools({ ...conf, raft_layers: "1" }, [1]), [1, 2]);
    assert.deepEqual(layerTools({ ...conf, [setting]: "0" }, [1], "1"), [1]);
    assert.throws(
      () => layerTools({ ...conf, [setting]: "3" }, [1], "1"),
      /Invalid tool/,
    );
    assert.throws(
      () =>
        processProfile(
          mixedProfile,
          conf,
          { support_material: "1", layer_height: 0.3 },
          [1],
        ),
      /layer_height/,
    );
    assert.doesNotThrow(() =>
      processProfile(
        mixedProfile,
        { ...conf, support_material: "1" },
        { support_material: "0", layer_height: 0.3 },
        [1],
      ),
    );
  });
test("all 31 five-tool assignments use only their tightest active limit", () => {
  const conf = {
    ...mixedConfig,
    nozzle_diameter: "0.25,0.3,0.4,0.5,0.6",
    min_layer_height: "0.1",
    max_layer_height: "0.15,0.16,0.19,0.2,0.25",
  };
  for (let mask = 1; mask < 32; mask++) {
    const tools = [1, 2, 3, 4, 5].filter((n) => mask & (1 << (n - 1)));
    if (mask & 7)
      assert.throws(() => checkLayerHeights(conf, tools), /layer height/);
    else checkLayerHeights(conf, tools);
  }
});
import { completeOffsets, toolOffsets } from "./driver.mjs";
for (const count of [1, 2, 5])
  test("one explicit neutral offset per nozzle or slot: " + count, () => {
    const conf = { nozzle_diameter: Array(count).fill("0.4").join(",") };
    const expected = Array(count).fill("0x0");
    assert.deepEqual(toolOffsets(conf), expected);
    assert.equal(
      completeOffsets("G", conf),
      "G\nextruder_offset = " + expected.join(",") + "\n",
    );
  });
test("preserve calibrated offsets and expand a single zero in a Windows profile", () => {
  const calibrated = fixture + "\nextruder_offset = 0x0,-0.2x0.1\n";
  assert.equal(
    completeOffsets(calibrated, profileFor(dual.bed, calibrated)),
    calibrated,
  );
  const original = "\uFEFFextruder_offset = 0x0\r\n" + fixture;
  assert.equal(
    completeOffsets(original, profileFor(dual.bed, original)),
    original.replace("0x0", "0x0,0x0"),
  );
});
for (const value of ["1x0", "0x", "0x0,0x0,0x0", "0x0,NaNx0", "0x0,Infinityx0"])
  test("reject ambiguous offset " + value, () => {
    assert.throws(
      () => profileFor(dual.bed, fixture + "\nextruder_offset = " + value),
      /offset/,
    );
  });

import { repair as repairSoup } from "./repair.mjs";
test("isolated triangular gaps up to 1 mm close without filling larger openings", () => {
  const gap = (size) => {
    const a = [0, 0, 0],
      b = [size, 0, 0],
      c = [0, size, 0],
      d = [0, 0, 3];
    return [a, b, d, b, c, d, c, a, d].flat();
  };
  const result = repairSoup(gap(0.5));
  assert.equal(result.patched, 1);
  assert.equal(result.points.length, 36);
  assert.equal(repairSoup(result.points).patched, 0);
  assert.throws(() => repairSoup(gap(0.8)), /closed/);
  assert.throws(() => repairSoup(gap(0.5).slice(0, 9)), /closed/);
});
import { repeatedCube } from "./driver.mjs";
test("cube medians tolerate a single outlier per axis and preserve input", () => {
  const values = [
    [20, 19.9, 20.1],
    [19, 20, 20.2],
    [20.1, 21, 19.8],
  ];
  const { median, spread } = repeatedCube(values);
  assert.deepEqual(median, [20, 20, 20.1]);
  assert.deepEqual(
    spread.map((n) => n.toFixed(2)),
    ["1.10", "1.10", "0.40"],
  );
  assert.equal(values[0][0], 20);
  assert.throws(() => repeatedCube(values.slice(1)));
  assert.throws(() => repeatedCube([...values.slice(1), [10, 20, 20]]));
});
test("secondary support tool reserves wipe tower space", () => {
  const mono = { ...slots, "#000000": 1 };
  assert.ok(planPlate(dual, mono, 45, undefined, [2]).tower);
  assert.throws(() => planPlate(dual, mono, 45, undefined, [3]), /tool/i);
});

import { pictureSolid } from "./picture.mjs";
const gradient = {
  width: 3,
  height: 2,
  data: new Uint8ClampedArray(
    [0, 127, 255, 255, 127, 0].flatMap((n) => [n, n, n, 255]),
  ),
};
const options = { size: 60, base: 1, rise: 2, mode: "relief" };
for (const mode of ["relief", "lithophane", "logo"])
  test(mode + " produces a sealed, sliceable solid", () => {
    const o = pictureSolid(gradient, { ...options, mode });
    assert.ok(valid(plate(o)));
    assert.deepEqual([o.w, o.d], [60, 40]);
    const edges = new Map();
    for (let i = 0; i < o.faces.length; i += 3)
      for (let j = 0; j < 3; j++) {
        const a = o.faces[i + j],
          b = o.faces[i + ((j + 1) % 3)];
        const key = a + ":" + b;
        assert.ok(!edges.has(key));
        edges.set(key, true);
      }
    for (const edge of edges.keys())
      assert.ok(edges.has(edge.split(":").reverse().join(":")));
    assert.ok(Math.abs(o.vertices[2] - (mode === "relief" ? 1 : 3)) < 1e-6);
    assert.ok(layer(prepare(plate(o), 0.2), 1).length);
  });
test("picture handles alpha and rejects invalid images", () => {
  const data = gradient.data.slice();
  data[11] = 0;
  assert.equal(pictureSolid({ ...gradient, data }, options).vertices[8], 1);
  assert.throws(() => pictureSolid(gradient, { ...options, rise: NaN }));
  assert.throws(
    () =>
      pictureSolid({ ...gradient, data: new Uint8ClampedArray(24) }, options),
    /contrast/,
  );
});
test("fine detail stays inside project geometry limits", () => {
  const data = new Uint8ClampedArray(216 * 216 * 4).fill(255);
  data[3] = 0;
  const solid = pictureSolid({ width: 216, height: 216, data }, options);
  assert.ok(valid(plate(solid)));
  assert.ok(solid.faces.length <= 300000);
});
test("photo smoothing reduces peaks and keeps transparent regions flat", () => {
  const data = gradient.data.slice();
  data[3] = 0;
  const o = pictureSolid({ ...gradient, data }, { ...options, smooth: 1 });
  assert.ok(o.h < 3 && o.h > 1);
  assert.equal(o.vertices[2], 1);
  assert.throws(() => pictureSolid(gradient, { ...options, smooth: 4 }));
});

import { turntableSolid } from "./turntable.mjs";
function silhouette(span, offset = 0) {
  const data = new Uint8ClampedArray(24 * 24 * 4);
  for (let y = 2; y < 22; y++)
    for (let x = 12 - span / 2 + offset; x < 12 + span / 2 + offset; x++)
      data[4 * (24 * y + x) + 3] = 255;
  return { width: 24, height: 24, data };
}
for (const count of [1, 2, 8, 24])
  test(count + " view construction is oriented, sealed and sliceable", () => {
    const frames = Array.from({ length: count }, (_, i) =>
      silhouette(i === 0 || (i === count / 2 && count > 2) ? 16 : 10),
    );
    const o = turntableSolid(frames, { size: 60 });
    assert.ok(valid(plate(o)));
    assert.equal(o.h, 60);
    if (count <= 2) assert.deepEqual([o.w, o.d], [48, count === 1 ? 48 : 30]);
    const edges = new Set();
    let volume = 0;
    for (let i = 0; i < o.faces.length; i += 3) {
      const ids = o.faces.slice(i, i + 3);
      const [[a, b, c], [d, e, f], [g, h, j]] = ids.map((k) =>
        o.vertices.slice(3 * k, 3 * k + 3),
      );
      volume +=
        (a * (e * j - f * h) - b * (d * j - f * g) + c * (d * h - e * g)) / 6;
      ids.forEach((id, k) => {
        const key = id + ":" + ids[(k + 1) % 3];
        assert.ok(!edges.has(key));
        edges.add(key);
      });
    }
    for (const edge of edges)
      assert.ok(edges.has(edge.split(":").reverse().join(":")));
    assert.ok(volume > 0);
    if (count === 1)
      assert.ok(Math.abs(volume / (Math.PI * 24 ** 2 * 60) - 1) < 0.001);
    assert.ok(layer(prepare(plate(o), 0.2), 1).length);
  });
test("rejects empty, clipped and inconsistent silhouettes", () => {
  for (const frames of [
    [],
    [silhouette(0)],
    [silhouette(24)],
    Array(4).fill(silhouette(4, 6)),
    Array(25).fill(silhouette(6)),
  ])
    assert.throws(() => turntableSolid(frames, { size: 60 }));
});

test("full silhouettes retain a through-hole and reject isolated fragments", async () => {
  const kernel = await Module();
  kernel.setup();
  const front = silhouette(18),
    side = silhouette(10);
  for (let y = 8; y < 16; y++)
    for (let x = 8; x < 16; x++) front.data[4 * (24 * y + x) + 3] = 0;
  const options = { kernel, carve: true, size: 60, smooth: 1 };
  const o = turntableSolid([front, side], options);
  assert.ok(valid(plate(o)));
  assert.ok(layer(prepare(plate(o), 0.2), 1).length);
  assert.ok(Math.abs(o.w - 54) < 1 && Math.abs(o.d - 30) < 1);
  const edges = new Set();
  for (let i = 0; i < o.faces.length; i += 3)
    for (let j = 0; j < 3; j++) {
      const a = o.faces[i + j],
        b = o.faces[i + ((j + 1) % 3)];
      assert.ok(!edges.has(a + ":" + b));
      edges.add(a + ":" + b);
    }
  for (const e of edges) assert.ok(edges.has(e.split(":").reverse().join(":")));
  // Euler characteristic zero for one connected closed surface with one tunnel.
  assert.equal(o.vertices.length / 3 - edges.size / 2 + o.faces.length / 3, 0);
  assert.throws(() => turntableSolid([front], options), /front and right/);
  for (let y = 0; y < 24; y++)
    for (let x = 8; x < 16; x++) front.data[4 * (24 * y + x) + 3] = 0;
  assert.throws(() => turntableSolid([front, side], options), /fragments/);
});

test("eight full masks retain an opening visible from opposing views", async () => {
  const kernel = await Module();
  kernel.setup();
  const frames = Array.from({ length: 8 }, () => silhouette(16));
  for (const i of [0, 4])
    for (let y = 8; y < 16; y++)
      for (let x = 8; x < 16; x++) frames[i].data[4 * (24 * y + x) + 3] = 0;
  const o = turntableSolid(frames, { kernel, carve: true, size: 80 });
  assert.ok(valid(plate(o)));
  assert.equal(o.vertices.length / 3 - o.faces.length / 6, 0);
});

import { estimateAxis } from "./turntable.mjs";
test("paired alignment restores asymmetric projections in both construction modes", async () => {
  const kernel = await Module();
  kernel.setup();
  function views(dx) {
    return [1, 0, -1, 0].map((direction, i) => {
      const frame = silhouette(i % 2 ? 8 : 10, dx);
      for (let y = 2; y < 12; y++) {
        const start = y * 24 * 4;
        const row = frame.data.slice(start, start + 96);
        frame.data.fill(0, start, start + 96);
        frame.data.set(row.slice(12, 84), start + 12 + direction * 8);
      }
      return frame;
    });
  }
  const frames = views(3);
  const axis = estimateAxis(frames);
  assert.equal(axis, 0.625);
  for (const carve of [false, true]) {
    const options = { size: 60, kernel, carve };
    const ref = turntableSolid(views(0), options);
    const fixed = turntableSolid(frames, { ...options, axis });
    assert.ok(valid(plate(fixed)));
    for (const key of ["w", "d", "h"])
      assert.ok(Math.abs(fixed[key] - ref[key]) < 0.01);
    assert.ok(Math.abs(fixed.w - 36) < 1);
  }
});
test("alignment flags odd sets, inconsistent framing and invalid manual axes", () => {
  const views = Array.from({ length: 8 }, () => silhouette(10));
  assert.throws(() => estimateAxis(views.slice(1)), /even/);
  views[1] = silhouette(10, 6);
  assert.throws(() => estimateAxis(views), /Views 2 and 6/);
  for (const axis of [0, NaN, 1])
    assert.throws(() => turntableSolid(views, { size: 60, axis }), /axis/);
});

import { scanArchive, scanSolid } from "./scan-panel.mjs";
test("scan sizing retains indexed geometry and per-corner texture seams in OBJ", () => {
  const scan = {
    vertices: [0, 0, 0, 1, 0, 0, 0, 0.5, 0, 0, 0, 0.25],
    faces: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
    uv: Array(4).fill([0, 0, 1, 0, 0, 1]).flat(),
    report: { cameras: [{ position: [1, 2, 3] }] },
  };
  const solid = scanSolid(scan, 80);
  assert.ok(valid(plate(solid)));
  assert.deepEqual([solid.w, solid.d, solid.h], [80, 40, 20]);
  assert.throws(() => scanSolid(scan, NaN));
  const files = unzipSync(
    scanArchive({ scan, atlas: new Uint8Array([12, 34]) }, 80),
  );
  const obj = strFromU8(files["scan.obj"]);
  assert.match(obj, /f 1\/1 3\/2 2\/3\nf 1\/4 2\/5 4\/6/);
  assert.match(strFromU8(files["scan.mtl"]), /map_Kd atlas.jpg/);
  assert.deepEqual(
    JSON.parse(strFromU8(files["cameras.json"])).cameras[0].position,
    [80, 160, 240],
  );
});

import { dimensionCheck } from "./scan-panel.mjs";
test("caliper comparison distinguishes scale axis and signed measurement error", () => {
  const dims = [100, 80, 50];
  assert.ok(dimensionCheck(dims, 0, 100).scaleAxis);
  assert.equal(dimensionCheck(dims, 1, 100).errorPercent, -20);
  assert.equal(dimensionCheck(dims, 2, 49).errorMm, 1);
  for (const x of [0, NaN, -1, Infinity])
    assert.throws(() => dimensionCheck(dims, 1, x));
});

test("cooled readings remain distinct from scan and reference", () => {
  const c = dimensionCheck([90, 88, 50], 1, 87, 86);
  assert.equal(c.printMinusScanMm, -2);
  assert.equal(c.printMinusOriginalMm, -1);
  assert.equal(c.errorMm, 1);
  assert.throws(() => dimensionCheck([90, 88, 50], 1, 87, 0));
});
