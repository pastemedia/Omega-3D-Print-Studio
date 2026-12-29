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
import { edgeJob } from "./cad.mjs";
import { rebuild } from "./design.mjs";
import { changeShape } from "./tools.mjs";
import { inspectMesh } from "./topology.mjs";
test("pick individual edges on sewn mesh and sketch", () => {
  const g = mesh(part("Box")).geometry;
  for (const job of [
    { points: (g.index ? g.toNonIndexed() : g).attributes.position.array },
    { feature: defaults("Sketch") },
  ]) {
    const { lines } = edgeJob(job);
    assert.equal(lines.length, job.feature ? 15 : 12);
    const { points } = edgeJob({ ...job, chosen: [0, 1], radius: 1 });
    assert.ok(fromTriangles(k, points).faces.length > 36);
  }
});
test("local detail produces closed topology and supports engineering edits", () => {
  const o = { ...part("Box"), w: 40, h: 40, d: 40, x: 0, y: 0, z: 0 };
  const raised = changeShape(k, o, "Raise", {
    dynamic: true,
    detail: 2,
    radius: 6,
    strength: 1,
    point: [0, 0, 40],
    normal: [0, 0, 1],
  });
  assert.ok(raised.h > 40);
  for (const body of [
    raised,
    changeShape(k, raised, "Hull"),
    changeShape(k, raised, "Simplify", { tolerance: 0.1 }),
  ]) {
    const report = inspectMesh(mesh(body).geometry);
    assert.equal(report.boundary + report.nonmanifold + report.degenerate, 0);
  }
});
test("rotated mates regenerate through nested subassemblies", () => {
  const p = Array.from({ length: 4 }, () => ({
    ...part("Box"),
    w: 20,
    d: 20,
    h: 20,
    x: 0,
    y: 0,
    z: 0,
  }));
  mate(p, 1, 0, "Side", 2);
  mate(p, 3, 2, "Stack", 1);
  mate(p, 1, 3, "Stack", 2);
  moveGroup(p, 2, "angle", 90);
  const parts = structuredClone(p);
  parts[2].h = 30;
  parts[0].w = 40;
  rebuild(parts);
  assert.equal(parts[0].z, 53);
  assert.equal(parts[0].y, -32);
});
test("relative and directed sketch angles", () => {
  const s = defaults("Sketch");
  s.rules = ["Angle:0", "Perpendicular", "", "Parallel", "V"];
  assert.deepEqual(
    solve(s).map((p) => p.map(Math.round)),
    s.points,
  );
  s.rules.fill("Angle:0");
  assert.throws(() => solve(s));
});
import { detachRemoved, assembliesOK } from "./design.mjs";
test("cutting a tree retains both subassemblies and rejects cycles", () => {
  const p = Array.from({ length: 5 }, () => part("Box"));
  for (let i = 1; i < p.length; i++) mate(p, i, i - 1, "Stack", 1);
  const next = p.filter((_, i) => i !== 2);
  detachRemoved(next, p);
  rebuild(next);
  assert.notEqual(next[0].group, next[2].group);
  assert.equal(next[3].group, next[2].group);
  next[0].links[0].a = next[0].uid;
  assert.equal(assembliesOK(next), false);
});
test("locked sketch vertices reject conflicting dimensions", () => {
  const s = defaults("Sketch");
  s.locks = s.points.map((_, i) => i < 2);
  s.lengths[0] = 70;
  assert.throws(() => solve(s), /Conflicting/);
  delete s.locks;
  assert.ok(Math.abs(solve(s)[1][0] - 70) < 1e-5);
});

test("directed 45 degree diagonal moves a free point", () => {
  const sketch = {
    type: "Sketch",
    points: [
      [0, 0],
      [5, 4],
      [0, 10],
    ],
    rules: ["Angle:45", "", "V"],
    lengths: [Math.sqrt(50), 0, 10],
  };
  const [, b] = solve(sketch);
  assert.ok(Math.abs(b[0] - 5) < 1e-6 && Math.abs(b[1] - 5) < 1e-6);
});
test("mirrored flatten and crease strokes preserve a closed sphere", () => {
  const sphere = { ...part("Sphere"), w: 40, d: 40, h: 40, x: 0, y: 0, z: 0 };
  for (const action of ["Flatten", "Crease"]) {
    const result = changeShape(k, sphere, action, {
      samples: [
        { point: [12, 0, 36], normal: [0.6, 0, 0.8] },
        { point: [12, 1, 36], normal: [0.6, 0, 0.8] },
      ],
      mirror: true,
      strength: 0.25,
      radius: 7,
    });
    const report = inspectMesh(mesh(result).geometry);
    assert.equal(report.boundary + report.nonmanifold + report.degenerate, 0);
    assert.ok(Math.abs(result.x) < 1e-4);
  }
});
test("side clearance survives a rotated mesh operation", () => {
  const p = [part("Box"), part("Box")];
  mate(p, 1, 0, "Side", 3);
  moveGroup(p, 0, "angle", 45);
  const changed = changeShape(k, p[0], "Hull");
  assert.equal(changed.angle, 45);
  assert.ok(Math.abs(changed.w - p[0].w) < 0.001);
});
import { BoxGeometry } from "three";
import { syncInstances } from "./design.mjs";
import { processProfile } from "./driver.mjs";
test("fillet a selected edge on a 768 triangle mesh", () => {
  const points = new BoxGeometry(30, 30, 30, 8, 8, 8).toNonIndexed().attributes
    .position.array;
  assert.equal(points.length / 9, 768);
  const { lines } = edgeJob({ points });
  assert.equal(lines.length, 12);
  const rounded = edgeJob({ points, chosen: [0], radius: 2 });
  assert.ok(fromTriangles(k, rounded.points).faces.length > 36);
});
test("associative family drives opposed faces through rotation and resize", () => {
  const p = [
    { ...part("Box"), family: 1 },
    { ...part("Box"), family: 1, color: "#abcdef" },
    part("Box"),
  ];
  mate(p, 1, 0, "Back", 2);
  mate(p, 2, 1, "Below", 1);
  p[0].links[0].turn = 90;
  p[0].w = 60;
  p[0].d = 20;
  syncInstances(p, p[0]);
  rebuild(p);
  assert.equal(p[1].w, 60);
  assert.equal(p[1].color, "#abcdef");
  assert.equal(p[1].y - p[0].y, 42);
  assert.equal(p[2].angle, 90);
  assert.equal(p[2].z, p[1].z - p[2].h - 1);
});
test("arbitrary sketch references, signed relative turns and invalid references", () => {
  const f = {
    points: [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ],
    rules: ["Turn:3:90", "Perpendicular:2", "Parallel:0", "Equal:1"],
    lengths: [10, 10, 10, 0],
  };
  assert.deepEqual(
    solve(f).map((p) => p.map((v) => Math.round(v) || 0)),
    f.points,
  );
  for (const r of ["Parallel:4", "Turn:0:90", "Equal:0"]) {
    f.rules[0] = r;
    assert.throws(() => solve(f));
  }
});
test("profile override bounds and allowlist", () => {
  const conf = { nozzle_diameter: "0.4,0.25" };
  for (const settings of [
    { layer_height: 0.24 },
    { perimeters: 2.5 },
    { post_process: "x" },
    { fill_pattern: "grid\npost_process=x" },
  ])
    assert.throws(() => processProfile("", conf, settings));
  assert.equal(
    processProfile("layer_height = 0.15\r\n", conf, { layer_height: 0.2 }),
    "layer_height = 0.2\r\n",
  );
});
import { refineLocal } from "./topology.mjs";
import { Vector3 } from "three";
test("fully marked faces split into four similar children without extra passes", () => {
  const box = new BoxGeometry(2, 2, 2);
  const result = refineLocal(box, [new Vector3()], 5, 1.5);
  assert.equal(result.triVerts.length / 3, 48);
  assert.equal(result.vertProperties.length / 3, 26);
});
import { center, orientation } from "./pose.mjs";
test("3D stack follows reference rotation, dimensions and reverse traversal", () => {
  const p = [part("Box"), part("Box"), part("Box")];
  mate(p, 1, 0, "Stack", 3);
  moveGroup(p, 0, "roll", 90);
  rebuild(p);
  assert.equal(p[1].y, -39);
  p[0].h = 60;
  rebuild(p);
  assert.equal(p[1].y, -51);
  p[0].links[0].pitch = 25;
  rebuild(p);
  mate(p, 1, 2, "Keep", 0);
  const before = p.map(center);
  moveGroup(p, 2, "pitch", 43);
  rebuild(p);
  for (const i of [1, 2])
    assert.ok(
      Math.abs(
        center(p[i]).distanceTo(center(p[0])) - before[i].distanceTo(before[0]),
      ) < 1e-6,
    );
  const saved = JSON.parse(JSON.stringify(p));
  rebuild(saved);
  assert.ok(center(saved[1]).distanceTo(center(p[1])) < 1e-7);
  assert.ok(orientation(saved[0]).angleTo(orientation(p[0])) < 1e-6);
});
test("tilted body slices to actual world height", () => {
  const o = { ...part("Box"), w: 30, h: 10, d: 20, roll: 90, z: 5 };
  const job = prepare(project([o]), 0.2);
  assert.equal(job.count, 100);
  assert.ok(layer(job, 99).length);
});
test("signed offsets, distance and conflicting fixed dimensions", () => {
  const f = {
    ...defaults("Sketch"),
    rules: ["H", "V", "", "H", "V"],
    lengths: [0, 0, 0, 0, 0],
    dimensions: [
      { a: 0, b: 2, kind: "ΔX", value: 60 },
      { a: 2, b: 0, kind: "ΔY", value: -25 },
      { a: 0, b: 2, kind: "Distance", value: 65 },
    ],
  };
  const p = solve(f);
  assert.ok(Math.abs(p[2][0] - 60) < 1e-6 && Math.abs(p[2][1] - 25) < 1e-6);
  f.dimensions[2].value = 70;
  assert.throws(() => solve(f), /Conflicting/);
});
test("selected mesh edge accepts variable radii", () => {
  const points = new BoxGeometry(36, 36, 36).toNonIndexed().attributes.position
    .array;
  const out = edgeJob({ points, chosen: [0], radii: { 0: [1, 3] } });
  assert.ok(fromTriangles(k, out.points).faces.length > 36);
  assert.throws(() => edgeJob({ points, chosen: [0], radii: { 0: [1, -1] } }));
});
import { addLoop } from "./design.mjs";
import { surfaceAnchor } from "./pose.mjs";
import { meshRoundSession } from "./mesh-round.mjs";
test("distance loop drives a gap after resizing and round trip", () => {
  const parts = [part("Box"), part("Box"), part("Box")];
  mate(parts, 1, 0, "Side", 3);
  mate(parts, 2, 1, "Side", 4);
  addLoop(parts, 0, 2, 0, 85);
  const saved = JSON.parse(JSON.stringify(parts));
  saved[1].w = 40;
  rebuild(saved);
  assert.equal(saved[2].x, 85);
  assert.equal(saved[0].links[0].gap, 5);
  assert.ok(valid(project(saved)));
  assert.throws(() => addLoop(saved, 1, 2, 0, 65), /path/);
});
test("surface picks align opposite tangent planes after tilt and resize", () => {
  const a = part("Box"),
    b = { ...part("Cylinder"), pitch: 24 };
  const pickA = surfaceAnchor(a, new Vector3(0, 0, -18), new Vector3(0, 0, -1));
  const pickB = surfaceAnchor(b, new Vector3(18, 0, 3), new Vector3(1, 0, 0));
  mate([a, b], 0, 1, "Surface", 2, [pickA, pickB]);
  a.h = 50;
  b.w = 42;
  rebuild([a, b]);
  const pa = center(a).add(
    new Vector3(0, 0, -25).applyQuaternion(orientation(a)),
  );
  const pb = center(b).add(
    new Vector3(23, 0, 3).applyQuaternion(orientation(b)),
  );
  assert.ok(pa.distanceTo(pb) < 1e-6);
  assert.ok(
    new Vector3(0, 0, -1)
      .applyQuaternion(orientation(a))
      .dot(new Vector3(1, 0, 0).applyQuaternion(orientation(b))) < -0.999999,
  );
});
test("direct variable mesh rounding merges split creases and removes volume", () => {
  const g = new BoxGeometry(30, 30, 30, 16, 16, 16).toNonIndexed();
  const round = meshRoundSession(k, g.attributes.position.array);
  assert.equal(round({}).lines.length, 12);
  const solid = fromTriangles(
    k,
    round({ chosen: [0], radii: { 0: [1, 3] } }).points,
  );
  const v = measures(mesh(solid).geometry).volume;
  assert.ok(v < 26999 && v > 26900);
});

test("loop checks reject an unreachable distance and a contradictory second loop", () => {
  const p = [part("Box"), part("Box"), part("Box")];
  mate(p, 1, 0, "Side", 1);
  mate(p, 2, 1, "Stack", 1);
  assert.throws(() => addLoop(structuredClone(p), 0, 2, 0, 1), /unreachable/);
  addLoop(p, 0, 2, 0, 60);
  assert.throws(() => addLoop(structuredClone(p), 0, 2, 0, 70), /Conflicting/);
  const remaining = p.slice(0, 2);
  detachRemoved(remaining, p);
  rebuild(remaining);
  assert.equal(remaining[0].links.length, 1);
});
test("surface normals are validated when a saved assembly is loaded", () => {
  const p = [part("Box"), part("Box")];
  const anchor = surfaceAnchor(
    p[0],
    new Vector3(18, 0, 0),
    new Vector3(1, 0, 0),
  );
  mate(p, 1, 0, "Surface", 0, [anchor, anchor]);
  assert.ok(valid(project(p)));
  p[0].links[0].pickA.n = [0, 0, 0];
  assert.equal(valid(project(p)), false);
});

import { measureVolume } from "replicad";
test("history rebuilds in order, supports suppression, and exports STEP", async () => {
  const f = defaults("Sketch");
  const boss = {
    kind: "Boss",
    x: 20,
    y: 20,
    diameter: 12,
    depth: 5,
    enabled: true,
  };
  const hole = { ...boss, diameter: 6, kind: "Hole" };
  const volume = () => {
    const s = buildShape(f);
    try {
      return measureVolume(s);
    } finally {
      s.delete();
    }
  };
  const initial = volume();
  f.operations = [boss, hole];
  const close = (actual, expected) =>
    assert.ok(Math.abs(actual - expected) < 0.01, actual + " vs " + expected);
  close(volume(), initial + Math.PI * (36 * 5 - 9 * 17));
  f.operations.reverse();
  close(volume(), initial + Math.PI * (36 * 5 - 9 * 12));
  boss.enabled = false;
  close(volume(), initial - Math.PI * 9 * 12);
  hole.kind = "Pocket";
  close(volume(), initial - Math.PI * 9 * 5);
  const restored = JSON.parse(JSON.stringify(f));
  const solid = fromTriangles(k, tessellate(restored));
  solid.feature = restored;
  assert.ok(valid(project([solid])));
  const body = buildShape(restored);
  const file = body.blobSTEP();
  assert.match(await file.text(), /CYLINDRICAL_SURFACE/);
  const reader = await occt();
  const imported = reader.ReadStepFile(
    new Uint8Array(await file.arrayBuffer()),
    null,
  );
  assert.ok(imported.success);
  assert.equal(imported.meshes.length, 1);
  const { attributes, index } = imported.meshes[0];
  const points = new Float32Array(index.array.length * 3);
  index.array.forEach((v, i) =>
    points.set(attributes.position.array.slice(v * 3, v * 3 + 3), i * 3),
  );
  const rebuilt = fromTriangles(k, points);
  const measured = measures(mesh(rebuilt).geometry);
  assert.ok(Math.abs(measured.volume - volume()) < 2);
  body.delete();
  restored.operations[0].diameter = -5;
  assert.ok(!valid(project([solid])));
});
test("operation errors identify misses and detached bosses", () => {
  const f = defaults("Fillet");
  const op = {
    kind: "Hole",
    x: -100,
    y: 20,
    diameter: 5,
    depth: 4,
    enabled: true,
  };
  f.operations = [op];
  assert.throws(() => buildShape(f), /Operation 1/);
  op.kind = "Boss";
  assert.throws(() => buildShape(f), /connected/);
  f.operations = Array(25).fill(op);
  assert.throws(() => validateFeature(f), /24/);
});

test("linked history drives stack height and slices the new boss", () => {
  const f = defaults("Fillet");
  const boss = {
    kind: "Boss",
    x: 15,
    y: 22,
    diameter: 18,
    depth: 5,
    enabled: true,
  };
  f.operations = [
    boss,
    { ...boss, kind: "Hole", diameter: 9 },
    { ...boss, kind: "Pocket", x: 43, depth: 10, diameter: 14 },
  ];
  const make = () => ({
    ...fromTriangles(k, tessellate(f)),
    feature: structuredClone(f),
    family: 1,
  });
  const a = make();
  const b = { ...make(), x: 70 };
  const cap = { ...part("Box"), w: 10, d: 10, h: 5 };
  const parts = [a, b, cap];
  mate(parts, 2, 1, "Stack", 0);
  const original = cap.z;
  boss.depth = 8;
  parts[0] = make();
  syncInstances(parts, parts[0]);
  rebuild(parts);
  assert.ok(Math.abs(cap.z - original - 3) < 0.01);
  assert.equal(parts[1].feature.operations[0].depth, 8);
  const job = prepare(project([parts[0]]), 0.2);
  assert.equal(job.count, 165);
  for (const i of [0, 112, 135, 164]) assert.ok(layer(job, i).length > 0);
});

import { bracketFixture } from "./bracket-fixture.mjs";
test("inside mesh fillets fill the tangent wedge with constant and tapered radii", () => {
  const round = bracketFixture(k);
  const { lines, inside } = round({});
  assert.equal(lines.length, 18);
  assert.equal(inside.filter(Boolean).length, 1);
  const i = inside.indexOf(true);
  assert.deepEqual(lines[i], [
    [10, 10, 0],
    [10, 10, 20],
  ]);
  for (const [r, s] of [
    [2, 2],
    [1, 4],
    [4, 1],
  ]) {
    const result = round({ chosen: [i], radii: { [i]: [r, s] } });
    const v = measures(mesh(fromTriangles(k, result.points)).geometry).volume;
    const expected = (20 * (1 - Math.PI / 4) * (r * r + r * s + s * s)) / 3;
    assert.ok(Math.abs(v - 10000 - expected) < expected * 0.005, String(v));
  }
  assert.throws(() => round({ chosen: [i], radius: 40 }), /clearance/);
});
test("separate inside and outside fillets may cancel in net volume", () => {
  const round = bracketFixture(k);
  const { inside, lines } = round({});
  const outer = lines.findIndex(
    ([a, b]) => a[0] === 0 && a[1] === 0 && b[0] === 0 && b[1] === 0,
  );
  assert.ok(outer >= 0);
  const inner = inside.indexOf(true);
  for (const chosen of [
    [outer, inner],
    [inner, outer],
  ]) {
    const result = round({ chosen, radius: 2 });
    const solid = fromTriangles(k, result.points);
    assert.ok(Math.abs(measures(mesh(solid).geometry).volume - 10000) < 0.001);
    assert.ok(solid.faces.length > 100);
  }
});
test("sloping bracket walls follow the actual included angle", () => {
  for (const tip of [5, 10, 15, 20]) {
    for (const [r, s] of [
      [2, 2],
      [1, 4],
    ]) {
      const round = bracketFixture(k, tip);
      const i = round({}).inside.indexOf(true);
      const result = round({ chosen: [i], radii: { [i]: [r, s] } });
      const solid = fromTriangles(k, result.points);
      const half = (Math.PI / 2 + Math.atan((tip - 10) / 20)) / 2;
      const target =
        ((20 * (r * r + r * s + s * s)) / 3) * (Math.tan(half) - half);
      const gain =
        measures(mesh(solid).geometry).volume - 20 * (500 + 10 * (tip - 10));
      assert.ok(
        Math.abs(gain - target) < target * 0.0065,
        String(gain) + " vs " + target,
      );
      const job = prepare(project([solid]), 0.2);
      assert.ok(layer(job, Math.floor(job.count / 2)).length > 0);
    }
  }
});

function rimFixture(body, rotate = false) {
  const geo = mesh(body).geometry;
  if (rotate) geo.rotateY(Math.PI / 2);
  const points = (geo.index ? geo.toNonIndexed() : geo).attributes.position
    .array;
  return meshRoundSession(k, points);
}
test("right-angle rim detection separates closed circular loops from elliptical and partial paths", () => {
  for (const [kind, total, bores] of [
    ["Cylinder", 2, 0],
    ["Bushing", 4, 2],
    ["Plate", 8, 8],
    ["Flange", 16, 14],
  ]) {
    const { rims } = rimFixture(part(kind))({});
    assert.equal(rims.length, total);
    assert.equal(rims.filter((r) => r.bore).length, bores);
    assert.equal(
      new Set(rims.flatMap((r) => r.members)).size,
      rims.reduce((n, r) => n + r.members.length, 0),
    );
  }
  assert.equal(rimFixture({ ...part("Cylinder"), d: 25 })({}).rims.length, 0);
  assert.equal(rimFixture(part("Bushing"), true)({}).rims.length, 4);
});
test("bushing sweeps match analytic volume, preserve bore and reject conflicting selections", () => {
  const f = rimFixture(part("Bushing"));
  const { rims, lines } = f({});
  const chosen = rims.map((_, i) => lines.length + i);
  const radius = 1.5;
  const solid = fromTriangles(k, f({ chosen, radius }).points);
  const n = 64;
  const factor = n * Math.sin((2 * Math.PI) / n);
  const initial = factor * (18 ** 2 - 7 ** 2) * 10;
  const expected = 2 * factor * radius ** 2 * 25 * (1 - Math.PI / 4);
  const removed = initial - measures(mesh(solid).geometry).volume;
  assert.ok(Math.abs(removed - expected) < 0.004 * expected);
  const distances = [];
  for (let i = 0; i < solid.vertices.length; i += 3)
    distances.push(Math.hypot(solid.vertices[i], solid.vertices[i + 1]));
  assert.ok(Math.abs(Math.min(...distances) - 7) < 0.001);
  assert.ok(Math.abs(Math.max(...distances) - 18) < 0.001);
  assert.throws(
    () => f({ chosen: [chosen[0], rims[0].members[0]], radius }),
    /separately/,
  );
  const varied = f({ chosen, radii: { [chosen[0]]: [1, 2] }, radius });
  assert.ok(valid(project([fromTriangles(k, varied.points)])));
  assert.throws(() => f({ chosen, radius: 20 }), /smaller/);
  const shallow = rimFixture({ ...part("Cylinder"), h: 1 });
  assert.throws(
    () => shallow({ chosen: [shallow({}).lines.length], radius: 4 }),
    /clearance/,
  );
});
test("an incomplete polygon cannot offer a circular fillet", async () => {
  const { findRims } = await import("./mesh-rims.mjs");
  const axis = new Vector3(0, 0, 1);
  const vertices = Array.from(
    { length: 32 },
    (_, i) =>
      new Vector3(
        Math.cos((i * Math.PI) / 16),
        Math.sin((i * Math.PI) / 16),
        0,
      ),
  );
  const loop = vertices.map((a, i) => ({
    a,
    b: vertices[(i + 1) % 32],
    normals: [axis],
    x: a,
  }));
  assert.equal(findRims(loop).length, 1);
  assert.equal(findRims(loop.slice(1)).length, 0);
});
test("offset bolt hole blend changes only the selected opening", () => {
  const f = rimFixture(part("Flange"));
  const { lines, rims } = f({});
  const id = rims.findIndex((r) => r.bore && r.radius < 3);
  const {
    center: [x, y, z],
  } = rims[id];
  const result = fromTriangles(
    k,
    f({ chosen: [lines.length + id], radius: 0.75 }).points,
  );
  let added = 0;
  for (let i = 0; i < result.vertices.length; i += 3) {
    const [a, b, c] = result.vertices.slice(i, i + 3);
    if (Math.abs(c) < 2.999) {
      assert.ok(Math.abs(c - z) <= 0.751);
      assert.ok(Math.hypot(a - x, b - y) < 2.751);
      added++;
    }
  }
  assert.ok(added > 200);
});
test("three incident edges share a spherical patch and leave other corners unchanged", () => {
  const g = new BoxGeometry(30, 30, 30).toNonIndexed();
  const round = meshRoundSession(k, g.attributes.position.array);
  const { lines, corners } = round({});
  assert.equal(corners.length, 8);
  const chosen = corners.find((ids) =>
    ids.every((id) => lines[id].some((p) => p.every((x) => x === 15))),
  );
  assert.throws(
    () => round({ chosen, radius: 3, radii: { [chosen[0]]: [2, 3] } }),
    /same constant/,
  );
  const solid = fromTriangles(k, round({ chosen, radius: 3 }).points);
  let count = 0,
    untouched = false;
  for (let i = 0; i < solid.vertices.length; i += 3) {
    const point = solid.vertices.slice(i, i + 3);
    if (point.every((x) => x === -15)) untouched = true;
    if (point.every((x) => x >= 12)) {
      count++;
      const distance = Math.hypot(...point.map((x) => x - 12));
      assert.ok(Math.abs(distance - 3) < 0.004, String(distance));
    }
  }
  assert.ok(untouched && count > 100);
});
test("all eight blends form a closed rounded cuboid in either selection order", () => {
  const g = new BoxGeometry(30, 24, 20).toNonIndexed();
  const round = meshRoundSession(k, g.attributes.position.array);
  const chosen = round({}).lines.map((_, i) => i);
  assert.throws(() => round({ chosen, radius: 10 }), /available edge length/);
  const r = 3,
    a = 30 - 2 * r,
    b = 24 - 2 * r,
    c = 20 - 2 * r;
  const ideal =
    a * b * c +
    2 * r * (a * b + b * c + c * a) +
    Math.PI * r * r * (a + b + c) +
    (4 * Math.PI * r ** 3) / 3;
  for (const order of [chosen, [...chosen].reverse()]) {
    const solid = fromTriangles(k, round({ chosen: order, radius: r }).points);
    const v = measures(mesh(solid).geometry).volume;
    assert.ok(Math.abs(v - ideal) < ideal * 0.0003, String(v));
    assertClosedBox(solid);
  }
});
test("rotated mesh corners keep the same volume", () => {
  const geometry = new BoxGeometry(30, 30, 30)
    .toNonIndexed()
    .rotateX(0.47)
    .rotateY(0.28);
  const round = meshRoundSession(k, geometry.attributes.position.array);
  const { lines, corners } = round({});
  assert.equal(corners.length, 8);
  const solid = fromTriangles(
    k,
    round({ chosen: lines.map((_, i) => i), radius: 3 }).points,
  );
  const v = measures(mesh(solid).geometry).volume;
  const ideal = 24 ** 3 + 6 * 24 ** 2 * 3 + 3 * Math.PI * 24 * 9 + 36 * Math.PI;
  assert.ok(Math.abs(v - ideal) / ideal < 0.0003);
});

test("corner patches remain within 0.25% of the ideal volume up to near tangency", () => {
  const f = meshRoundSession(
    k,
    new BoxGeometry(30, 24, 20).toNonIndexed().attributes.position.array,
  );
  const chosen = f({}).lines.map((_, i) => i);
  for (const r of [0.1, 0.25, 1, 5, 9.5, 9.99]) {
    const body = fromTriangles(k, f({ chosen, radius: r }).points);
    const a = 30 - 2 * r,
      b = 24 - 2 * r,
      c = 20 - 2 * r;
    const ideal =
      a * b * c +
      2 * r * (a * b + b * c + c * a) +
      Math.PI * r * r * (a + b + c) +
      (4 * Math.PI * r ** 3) / 3;
    assert.ok(
      Math.abs(measures(mesh(body).geometry).volume / ideal - 1) < 0.0025,
      "Radius " + r,
    );
  }
});

function assertClosedBox(solid) {
  const pairs = new Map();
  const faces = solid.faces;
  for (let i = 0; i < faces.length; i += 3)
    for (let j = 0; j < 3; j++) {
      const u = faces[i + j],
        v = faces[i + ((j + 1) % 3)];
      assert.notEqual(u, v);
      const key = u + "," + v;
      assert.ok(!pairs.has(key));
      pairs.set(key, [u, v]);
    }
  for (const [u, v] of pairs.values()) assert.ok(pairs.has(v + "," + u));
  assert.equal(
    solid.vertices.length / 3 - pairs.size / 2 + faces.length / 3,
    2,
  );
}

test("unequal edges meet a common corner, preserve volume and close in either order", () => {
  const f = meshRoundSession(
    k,
    new BoxGeometry(30, 30, 30).toNonIndexed().attributes.position.array,
  );
  const { lines } = f({});
  const chosen = lines.map((_, i) => i);
  const radii = Object.fromEntries(
    lines.map(([a, b], id) => {
      const r = a.findIndex((x, i) => x !== b[i]) + 1;
      return [id, [r, r]];
    }),
  );
  // Each corner takes 3 mm of each edge. Smaller radii transition
  // over another 3 mm at either end using h(t) = 3t² - 2t³.
  const integral = [1, 2, 3].reduce(
    (sum, r) => sum + 18 * r * r + 6 * (3 * r + (13 / 35) * (3 - r) ** 2),
    0,
  );
  const expected =
    8 * 27 * (1 - Math.PI / 6) + 4 * (1 - Math.PI / 4) * integral;
  for (const order of [chosen, [...chosen].reverse()]) {
    const solid = fromTriangles(
      k,
      f({ chosen: order, radii, transition: true }).points,
    );
    assertClosedBox(solid);
    const removed = 27000 - measures(mesh(solid).geometry).volume;
    assert.ok(
      Math.abs(removed / expected - 1) < 0.007,
      String(removed) + " vs " + expected,
    );
  }
  assert.throws(
    () => f({ chosen, radii: { 0: [1, 1] }, radius: 8, transition: true }),
    /available edge length/,
  );
});
test("tapered ends use local radii, leaving unselected junctions sharp", () => {
  const f = meshRoundSession(
    k,
    new BoxGeometry(30, 30, 30).toNonIndexed().attributes.position.array,
  );
  const { lines, corners } = f({});
  for (const sign of [-1, 1]) {
    const chosen = corners.find((ids) =>
      ids.every((id) => lines[id].some((p) => p.every((n) => n === 15 * sign))),
    );
    const radii = Object.fromEntries(
      chosen.map((id, i) => [id, [1 + i, 4 - i]]),
    );
    const solid = fromTriangles(
      k,
      f({ chosen, radii, transition: true }).points,
    );
    assertClosedBox(solid);
    const r = sign === 1 ? 4 : 3;
    const points = solid.vertices;
    let count = 0;
    for (let i = 0; i < points.length; i += 3) {
      const q = points.slice(i, i + 3).map((x) => x * sign - (15 - r));
      if (q.every((x) => x >= 0)) {
        count++;
        assert.ok(Math.abs(Math.hypot(...q) - r) < 0.005);
      }
    }
    assert.ok(count > 100);
  }
});

test("transition mode leaves isolated edges and uniform corners unchanged", () => {
  const f = meshRoundSession(
    k,
    new BoxGeometry(20, 20, 20).toNonIndexed().attributes.position.array,
  );
  const ids = f({}).corners[0];
  for (const request of [
    { chosen: ids, radius: 2 },
    { chosen: [ids[0]], radii: { [ids[0]]: [1, 3] } },
  ]) {
    assert.deepEqual(
      f({ ...request, transition: true }).points,
      f(request).points,
    );
  }
});
test("a tapered edge between two 3 mm corners has the requested interior stations", async () => {
  const { planCorners } = await import("./mesh-corners.mjs");
  const a = new Vector3(0, 0, 0),
    b = new Vector3(18, 0, 0);
  const edges = [
    { a, b },
    { a, b: new Vector3(0, 18, 0) },
    { a, b: new Vector3(0, 0, 18) },
    { a: b, b: new Vector3(18, 18, 0) },
    { a: b, b: new Vector3(18, 0, 18) },
  ];
  const corners = [
    { p: a, ids: [0, 1, 2] },
    { p: b, ids: [0, 3, 4] },
  ];
  const { profiles } = planCorners(
    edges,
    corners,
    [0, 1, 2, 3, 4],
    3,
    { 0: [1, 2] },
    true,
  );
  assert.equal(profiles.size, 1);
  const stations = profiles.get(0);
  assert.deepEqual(
    stations.filter(([z]) => z % 3 === 0),
    [
      [0, 3],
      [3, 3],
      [6, 1],
      [9, 1.5],
      [12, 2],
      [15, 3],
      [18, 3],
    ],
  );
  assert.ok(
    stations.every(
      ([z, r], i) => r >= 1 && r <= 3 && (!i || z > stations[i - 1][0]),
    ),
  );
});
import { stageFillet, replaceShape } from "./fillet-assembly.mjs";
test("preview stages linked replacements and stack movement without mutating the plate", () => {
  const parts = [
    { ...part("Box"), family: 1 },
    part("Cylinder"),
    { ...part("Box"), family: 1, x: 60, color: "#334455", angle: 30 },
  ];
  mate(parts, 1, 0, "Stack", 2);
  const before = structuredClone(parts);
  const candidate = { ...part("Box"), h: 25 };
  const stage = stageFillet(project(parts), 0, candidate);
  assert.deepEqual(parts, before);
  assert.equal(candidate.links, undefined);
  assert.deepEqual(stage.changed, [true, false, true]);
  assert.deepEqual(stage.moved, [true, true, true]);
  assert.equal(stage.parts[1].z, 27);
  assert.equal(stage.parts[2].color, "#334455");
  assert.equal(stage.parts[2].angle, 30);
  replaceShape(parts, 0, candidate);
  rebuild(parts);
  assert.equal(JSON.stringify(stage.parts), JSON.stringify(parts));
});
test("preview isolates loop-driver edits and rejects unreachable constraints", () => {
  const parts = [part("Box"), part("Box"), part("Box")];
  mate(parts, 1, 0, "Side", 3);
  mate(parts, 2, 1, "Side", 4);
  addLoop(parts, 0, 2, 0, 85);
  const before = structuredClone(parts);
  const candidate = { ...parts[1], w: 40 };
  const stage = stageFillet(project(parts), 1, candidate);
  assert.equal(stage.parts[0].links[0].gap, 5);
  assert.equal(stage.parts[2].x, 85);
  assert.deepEqual(parts, before);
  const tall = { ...parts[0], h: 300 };
  assert.throws(() => stageFillet(project(parts), 0, tall), /unreachable/);
  assert.deepEqual(parts, before);
});
test("filleting a prism tip moves its side mate by half the width change", () => {
  const prism = k.Manifold.extrude(
    [
      [
        [0, 0],
        [30, 15],
        [0, 30],
      ],
    ],
    20,
  );
  const data = prism.getMesh();
  const points = Float32Array.from(
    Array.from(data.triVerts).flatMap((i) => [
      data.vertProperties[3 * i],
      data.vertProperties[3 * i + 1],
      data.vertProperties[3 * i + 2],
    ]),
  );
  prism.delete();
  const base = fromTriangles(k, points);
  const round = meshRoundSession(
    k,
    mesh(base).geometry.attributes.position.array,
  );
  const edge = round({}).lines.findIndex((line) =>
    line.every(([x]) => x === 15),
  );
  assert.ok(edge >= 0);
  const parts = [base, part("Box")];
  mate(parts, 1, 0, "Side", 2);
  const before = structuredClone(parts);
  const candidate = fromTriangles(
    k,
    round({ chosen: [edge], radius: 2 }).points,
  );
  const staged = stageFillet(project(parts), 0, candidate);
  assert.ok(candidate.w < 29);
  assert.deepEqual(staged.moved, [false, true]);
  assert.ok(
    Math.abs(staged.parts[1].x - before[1].x - (candidate.w - base.w) / 2) <
      1e-6,
  );
  assert.deepEqual(parts, before);
  replaceShape(parts, 0, candidate);
  rebuild(parts);
  assert.equal(parts[1].x, staged.parts[1].x);
});

function coupledAssembly() {
  const p = Array.from({ length: 4 }, () => part("Box"));
  mate(p, 1, 0, "Side", 6);
  mate(p, 2, 1, "Stack", 6);
  mate(p, 3, 2, "Side", 6);
  addLoop(p, 0, 2, 0, Math.hypot(42, 42));
  addLoop(p, 0, 3, 1, Math.hypot(84, 42));
  return p;
}
test("coupled clearances follow the analytic two-circle solution after resize in either order", () => {
  for (const reverse of [false, true])
    for (const delta of [-12, -6, -2, 2, 6, 12]) {
      const p = JSON.parse(JSON.stringify(coupledAssembly()));
      if (reverse) p[0].links.push(...p[0].links.splice(3).reverse());
      p[3].w += delta;
      rebuild(p);
      const span = 42 + delta / 2;
      const x = (84 ** 2 - 42 ** 2 - span ** 2) / (2 * span);
      const z = Math.sqrt(2 * 42 ** 2 - x ** 2);
      assert.ok(Math.abs(p[2].x - x) < 1e-6);
      assert.ok(Math.abs(p[2].z - z) < 1e-6);
      assert.ok(Math.abs(p[3].x - x - span) < 1e-6);
      assert.ok(valid(project(p)));
      const stable = JSON.stringify(p);
      rebuild(p);
      assert.equal(JSON.stringify(p), stable);
    }
});
test("failed closure insertion leaves the assembly and drivers intact", () => {
  const p = coupledAssembly();
  const stable = structuredClone(p);
  assert.throws(() => addLoop(p, 0, 2, 0, 1), /unreachable/);
  assert.deepEqual(p, stable);
  assert.throws(() => addLoop(p, 0, 2, 0, 65), /Conflicting/);
  assert.deepEqual(p, stable);
});
test("saved loop may not drive an unrelated branch", () => {
  const p = coupledAssembly();
  const links = p[0].links;
  links[3].driverA = links[2].a;
  links[3].driverB = links[2].b;
  assert.equal(valid(project(p)), false);
  assert.throws(() => rebuild(p), /path/);
});

test("minimum gap selects the second sphere intersection when the nearest violates the limit", () => {
  const p = [part("Box"), part("Box"), part("Box")];
  mate(p, 1, 0, "Side", 1);
  mate(p, 2, 1, "Left", 6);
  const old = structuredClone(p);
  addLoop(old, 0, 2, 0, 10);
  assert.equal(old[0].links[0].gap, -4);
  p[0].links[0].minGap = 0;
  addLoop(p, 0, 2, 0, 10);
  assert.equal(p[0].links[0].gap, 16);
  assert.equal(p[2].x, 10);
  assert.ok(valid(project(p)));
});
test("minimum limits survive project reload, reject invalid input and preserve both coupled drivers", () => {
  const p = coupledAssembly();
  p[0].links[0].minGap = 0.5;
  const saved = JSON.parse(JSON.stringify(p));
  const beforeResize = structuredClone(saved[0].links);
  saved[3].w = 42;
  assert.throws(() => rebuild(saved), /at least 0.5 mm/);
  assert.deepEqual(saved[0].links, beforeResize);
  saved[0].links[0].minGap = 0.3;
  rebuild(saved);
  assert.ok(Math.abs(saved[0].links[0].gap - 0.3) < 1e-8);
  assert.ok(valid(project(saved)));
  for (const invalid of [null, NaN, Infinity, -1, 1001, "1", 1]) {
    saved[0].links[0].minGap = invalid;
    assert.equal(valid(project(saved)), false);
  }
});
test("manual mates enforce their minimum and loop records cannot carry a gap limit", () => {
  const p = coupledAssembly();
  p[0].links[2].minGap = 7;
  assert.throws(() => rebuild(p), /at least 7 mm/);
  delete p[0].links[2].minGap;
  p[0].links[3].minGap = 1;
  assert.equal(valid(project(p)), false);
});
test("coupled assembly respects 0.5 mm on both driving mates across six resizes", () => {
  for (const delta of [-12, -6, -2, 2, 6, 12]) {
    const p = coupledAssembly();
    const links = p[0].links;
    links[0].minGap = links[1].minGap = 0.5;
    p[3].w += delta;
    if (Math.abs(delta) === 2) {
      rebuild(p);
      assert.ok(links[0].gap >= 0.5 && links[1].gap >= 0.5);
    } else {
      assert.throws(() => rebuild(p), /at least 0.5 mm/);
      assert.deepEqual([links[0].gap, links[1].gap], [6, 6]);
    }
  }
});

import { BufferGeometry, BufferAttribute } from "three";
test("dynamic subdivision includes a tangent brush inside a large face and excludes a lifted brush", () => {
  const g = new BoxGeometry(20, 20, 20);
  const target = new Vector3(3, 1, 11);
  const far = Array.from(
    { length: 127 },
    (_, i) => new Vector3(i - 63, 40, 60),
  );
  const samples = [...far, target];
  const snapshot = samples.map((p) => p.clone());
  const cut = refineLocal(g, samples, 1, 1);
  assert.deepEqual(samples, snapshot);
  assert.ok(cut.triVerts.length > 36);
  assert.deepEqual(cut, refineLocal(g, [target], 1, 1));
  assert.deepEqual(cut, refineLocal(g, samples.slice().reverse(), 1, 1));
  assert.equal(
    refineLocal(g, [...far, new Vector3(3, 1, 11.0001)], 1, 1).triVerts.length,
    36,
  );
  const refined = new BufferGeometry();
  refined.setAttribute("position", new BufferAttribute(cut.vertProperties, 3));
  refined.setIndex(new BufferAttribute(cut.triVerts, 1));
  const result = inspectMesh(refined);
  assert.equal(result.boundary, 0);
  assert.equal(result.nonmanifold, 0);
  assert.equal(result.degenerate, 0);
  assert.ok(Math.abs(result.area - 2400) < 1e-6);
});
test("mirrored multi-point subdivision preserves closed edges across cube corners", () => {
  const g = new BoxGeometry(10, 10, 10, 5, 5, 5);
  const samples = [];
  for (let i = 0; i < 128; i++) {
    const p = new Vector3(5, -5 + (10 * i) / 127, 5);
    samples.push(p, p.clone().setX(-5));
  }
  const cut = refineLocal(g, samples, 1.25, 0.6);
  const refined = new BufferGeometry();
  refined.setAttribute("position", new BufferAttribute(cut.vertProperties, 3));
  refined.setIndex(new BufferAttribute(cut.triVerts, 1));
  const result = inspectMesh(refined);
  assert.equal(result.boundary + result.nonmanifold + result.degenerate, 0);
  assert.ok(result.faces > 300);
  assert.ok(Math.abs(result.area - 600) < 1e-6);
});
test("local subdivision still rejects oversized outputs", () => {
  assert.throws(
    () => refineLocal(new BoxGeometry(40, 40, 40), [new Vector3()], 100, 0.2),
    /100,000 triangles/,
  );
});

import { sketchReview } from "./sketch-review.mjs";
const reviewSketch = (f) => sketchReview(f, solve(f));
test("sketch freedom counts coupled coordinates once and respects anchors", () => {
  const f = defaults("Sketch");
  assert.deepEqual(reviewSketch(f), {
    freedom: 0,
    axes: ["", "", "", "", ""],
    dependent: [],
  });
  f.lengths[0] = 0;
  assert.deepEqual(reviewSketch(f), {
    freedom: 1,
    axes: ["", "X", "X", "", ""],
    dependent: [],
  });
  f.locks = [true, false, true, false, false];
  assert.equal(reviewSketch(f).freedom, 0);
  f.locks.fill(true);
  assert.equal(reviewSketch(f).freedom, 0);
  f.locks.fill(false);
  f.rules.fill("");
  f.lengths.fill(0);
  assert.equal(reviewSketch(f).freedom, 8);
});
test("dependent offsets and distances do not hide movable coordinates", () => {
  const f = defaults("Sketch");
  f.lengths.fill(0);
  f.dimensions = [
    { kind: "ΔX", a: 0, b: 2, value: 64 },
    { kind: "ΔY", a: 2, b: 0, value: -24 },
    { kind: "Distance", a: 0, b: 2, value: Math.hypot(64, 24) },
  ];
  const r = reviewSketch(f);
  assert.equal(r.freedom, 2);
  assert.deepEqual(r.dependent, ["Dimension 3"]);
  assert.deepEqual(r.axes, ["", "", "", "XY", "Y"]);
});
test("relative turns, parallel and equal constraints leave rigid rotation until an absolute direction is set", () => {
  const f = {
    points: [
      [0, 0],
      [20, 0],
      [20, 20],
      [0, 20],
    ],
    rules: ["Turn:3:90", "Perpendicular:0", "Parallel:0", "Equal:1"],
    lengths: [20, 20, 20, 12],
  };
  assert.equal(reviewSketch(f).freedom, 1);
  f.rules[0] = "Angle:0";
  assert.equal(reviewSketch(f).freedom, 0);
});
test("conflicts identify unsettled edge and point dimension without changing the draft", () => {
  const f = defaults("Sketch");
  f.dimensions = [{ kind: "ΔX", a: 0, b: 2, value: 70 }];
  const original = structuredClone(f);
  assert.throws(() => solve(f), /Conflicting.*edge AB.*Dimension 1 \(AC\)/);
  assert.deepEqual(f, original);
});
test("a twenty-sided triangulated sketch retains just rotation with forty distance dimensions", () => {
  const n = 20;
  const points = Array.from({ length: n }, (_, i) => [
    50 * Math.cos((2 * Math.PI * i) / n),
    50 * Math.sin((2 * Math.PI * i) / n),
  ]);
  const dim = (a, b) => ({
    kind: "Distance",
    a,
    b,
    value: Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]),
  });
  const f = {
    points,
    rules: Array(n).fill(""),
    lengths: points.map((_, i) => dim(i, (i + 1) % n).value),
    dimensions: Array.from({ length: 40 }, (_, i) =>
      dim(i % n, (i + (i < n ? 2 : 3)) % n),
    ),
  };
  const free = reviewSketch(f);
  assert.equal(free.freedom, 1);
  assert.equal(free.dependent.length, 23);
  f.locks = points.map((_, i) => i < 2);
  assert.equal(reviewSketch(f).freedom, 0);
});

function shallow(height, sign = 1) {
  const d = Math.hypot(50, height);
  return {
    ...defaults("Sketch"),
    points: [
      [0, 0],
      [100, 0],
      [50, sign * 10],
    ],
    locks: [true, true, false],
    rules: ["", "", ""],
    lengths: [0, d, d],
  };
}
test("coupled fallback solves shallow sides above and below a fixed base", () => {
  for (const sign of [-1, 1])
    for (const h of [0.1, 0.2, 0.5, 1, 2, 3]) {
      const f = shallow(h, sign),
        copy = structuredClone(f);
      const solved = solve(f);
      assert.deepEqual(solved.slice(0, 2), f.points.slice(0, 2));
      assert.ok(Math.abs(solved[2][0] - 50) < 1e-7);
      assert.ok(Math.abs(solved[2][1] - sign * h) < 1e-7);
      assert.deepEqual(f, copy);
      assert.equal(sketchReview(f, solved).freedom, 0);
    }
});
test("distance-driven shallow triangle extrudes with expected volume and topology", () => {
  const f = shallow(2);
  f.dimensions = [{ a: 0, b: 2, kind: "Distance", value: f.lengths[2] }];
  f.lengths[2] = 0;
  const body = fromTriangles(k, tessellate(f)),
    g = mesh(body).geometry;
  assert.ok(Math.abs(measures(g).volume - 1200) < 0.01);
  assert.equal(inspectMesh(g).boundary, 0);
});
test("coupled fallback rejects flat and impossible triangles and contradictory distances", () => {
  for (const d of [50, 49.99, 45]) {
    const f = shallow(1);
    f.lengths = [0, d, d];
    assert.throws(() => solve(f), /flat|Conflicting/);
  }
  const f = shallow(1);
  f.dimensions = [{ kind: "ΔY", a: 0, b: 2, value: 2 }];
  assert.throws(() => solve(f), /Conflicting/);
});

import { startDirection } from "./design.mjs";
test("coincident point distance and signed offsets resolve in all six dimension orders", () => {
  for (const [x, y] of [
    [3, 4],
    [-3, 4],
    [-3, -4],
    [3, -4],
    [4, 3],
    [-4, 3],
    [-4, -3],
    [4, -3],
  ]) {
    const dims = [
      ["Distance", 5],
      ["ΔX", x],
      ["ΔY", y],
    ].map(([kind, value]) => ({ a: 0, b: 1, kind, value }));
    for (const order of ["012", "021", "102", "120", "201", "210"]) {
      const f = {
        points: [
          [0, 0],
          [0, 0],
          [-y, x],
        ],
        rules: ["", "", ""],
        lengths: [0, 0, 0],
        dimensions: [...order].map((i) => dims[i]),
      };
      const p = solve(f);
      assert.ok(Math.hypot(p[1][0] - x, p[1][1] - y) < 1e-6);
      assert.deepEqual(p[0], [0, 0]);
      assert.deepEqual(f.points[1], [0, 0]);
    }
  }
});
test("initial direction preserves pins and midpoint without adding a persistent angular rule", () => {
  const f = {
    points: [
      [0, 0],
      [10, 10],
      [10, 10],
    ],
    rules: ["", "", ""],
    lengths: [0, 0, 0],
    dimensions: [{ kind: "Distance", a: 1, b: 2, value: 8 }],
  };
  assert.throws(() => solve(f), /Dimension 1 .*needs a direction/);
  const before = structuredClone(f);
  assert.deepEqual(startDirection(f, 0, -90), [
    [0, 0],
    [10, 14],
    [10, 6],
  ]);
  assert.deepEqual(f, before);
  f.locks = [true, false, true];
  assert.deepEqual(startDirection(f, 0, 180), [
    [0, 0],
    [18, 10],
    [10, 10],
  ]);
  f.locks = [true, true, false];
  f.points = startDirection(f, 0, 90);
  assert.deepEqual(solve(f), [
    [0, 0],
    [10, 10],
    [10, 18],
  ]);
  assert.equal(reviewSketch(f).freedom, 1);
});
test("coincident pins, invalid angles, range violations and incompatible offsets are rejected", () => {
  const f = {
    points: [
      [0, 0],
      [0, 0],
      [0, 10],
    ],
    rules: ["", "", ""],
    lengths: [0, 0, 0],
    locks: [true, true, false],
    dimensions: [{ kind: "Distance", a: 0, b: 1, value: 8 }],
  };
  assert.throws(() => solve(f), /coincident pinned/);
  assert.throws(() => startDirection(f, 0, 0), /Both points/);
  f.locks[1] = false;
  for (const degrees of [361, -361, NaN, Infinity])
    assert.throws(() => startDirection(f, 0, degrees), /angle/);
  f.dimensions[0].value = 1500;
  assert.throws(() => startDirection(f, 0, 0), /coordinate range/);
  f.dimensions[0].value = 8;
  f.dimensions.push({ kind: "ΔX", a: 0, b: 1, value: 9 });
  assert.throws(() => solve(f), /Conflicting/);
});

import { editVertex, sketchSnapshot } from "./sketch-edit.mjs";
test("vertex deletion clears both lost edges and redirects only surviving references", () => {
  const f = {
    ...defaults("Sketch"),
    rules: ["H", "V", "Turn:0:90", "Parallel:0", "Equal:1"],
    lengths: [64, 24, 0, 38, 13],
    dimensions: [
      { a: 0, b: 3, kind: "ΔY", value: 42 },
      { a: 1, b: 3, kind: "Distance", value: 10 },
    ],
  };
  const copy = structuredClone(f);
  const { profile, cleared } = editVertex(f, "remove", 1);
  assert.deepEqual(profile.rules, ["", "", "", ""]);
  assert.deepEqual(profile.lengths, [0, 0, 38, 0]);
  assert.deepEqual(profile.dimensions, [{ a: 0, b: 2, kind: "ΔY", value: 42 }]);
  assert.ok(
    cleared.includes("AB H") &&
      cleared.includes("EA Equal") &&
      cleared.includes("Dimension 2"),
  );
  assert.deepEqual(f, copy);
});
test("insertions and removals preserve the physical endpoints across all edges and references", () => {
  for (const action of ["insert", "remove"])
    for (let i = 0; i < 5; i++)
      for (let ref = 0; ref < 5; ref++) {
        const f = defaults("Sketch"),
          j = (ref + 2) % 5;
        f.rules[j] = "Turn:" + ref + ":-35";
        // Pinned vertices deliberately keep the conflicting draft coordinates.
        f.locks = f.points.map(() => true);
        const { profile } = editVertex(f, action, i);
        const id = (k) =>
          profile.points.findIndex(
            (q) => q[0] === f.points[k][0] && q[1] === f.points[k][1],
          );
        const exists = (k) =>
          id(k) >= 0 && (id(k) + 1) % profile.points.length === id((k + 1) % 5);
        if (id(j) >= 0)
          assert.equal(
            profile.rules[id(j)],
            exists(j) && exists(ref) ? "Turn:" + id(ref) + ":-35" : "",
          );
        assert.equal(profile.locks[0], true);
      }
});
test("editing solved vertices preserves partial dimensional edits and builds a closed solid", () => {
  const f = defaults("Sketch");
  f.lengths[0] = 70;
  const saved = sketchSnapshot(f);
  const { profile } = editVertex(f, "insert", 0);
  assert.ok(Math.abs(profile.points[2][0] - 70) < 1e-6);
  assert.equal(profile.lengths[0], 0);
  const body = fromTriangles(k, tessellate({ ...f, ...profile }));
  assert.equal(inspectMesh(mesh(body).geometry).boundary, 0);
  profile.points[0][0] = 12;
  assert.deepEqual(sketchSnapshot(f), saved);
  assert.throws(
    () => editVertex({ ...f, points: f.points.slice(0, 3) }, "remove", 0),
    /3–20/,
  );
  assert.throws(() => editVertex(f, "insert", -1), /Choose/);
});
test("each single deletion on the default profile keeps all surviving coordinates and extrudes to the expected volume", () => {
  const f = defaults("Sketch");
  for (let i = 0; i < 5; i++) {
    const { profile } = editVertex(f, "remove", i);
    const p = f.points.filter((_, j) => i !== j);
    assert.deepEqual(solve(profile), p);
    const twiceArea = p.reduce((sum, [x, y], j) => {
      const [u, v] = p[(j + 1) % p.length];
      return sum + x * v - y * u;
    }, 0);
    const body = fromTriangles(k, tessellate({ ...f, ...profile }));
    const geometry = mesh(body).geometry;
    assert.equal(inspectMesh(geometry).boundary, 0);
    assert.ok(
      Math.abs(
        measures(geometry).volume - (Math.abs(twiceArea) * f.height) / 2,
      ) < 0.01,
    );
  }
});

for (const [kind, index] of [
  ["EqualParallel", 2],
  ["EqualPerpendicular", 1],
]) {
  test(kind + " follows a resized reference and consumes two freedoms", () => {
    const f = {
      points: [
        [0, 0],
        [13, 0],
        [13, 10],
        [1, 11],
      ],
      rules: ["", "", "", ""],
      lengths: [0, 0, 0, 0],
      locks: [true, true, false, false],
    };
    f.rules[index] = kind + ":0";
    const p = solve(f),
      a = p[index],
      b = p[index + 1];
    assert.ok(Math.abs(Math.hypot(b[0] - a[0], b[1] - a[1]) - 13) < 1e-5);
    assert.ok(Math.abs(b[index === 2 ? 1 : 0] - a[index === 2 ? 1 : 0]) < 1e-5);
    assert.equal(reviewSketch(f).freedom, 2);
    f.rules[index] = kind + ":" + index;
    assert.throws(() => solve(f), /another reference/);
  });
}
test("support tool overrides participate in nozzle checks", () => {
  const conf = { nozzle_diameter: "0.4,0.25" };
  const settings = {
    support_material: "1",
    support_material_style: "organic",
    support_material_threshold: 45,
    support_material_interface_extruder: 2,
  };
  assert.throws(
    () => processProfile("", conf, { ...settings, layer_height: 0.3 }, [1]),
    /layer_height/,
  );
  for (const bad of [
    { support_material_extruder: 3 },
    { support_material_threshold: 91 },
    { support_material_interface_layers: 1.5 },
    { support_material_style: "unknown" },
  ])
    assert.throws(() => processProfile("", conf, bad, [1]));
  assert.match(
    processProfile("", conf, settings, [1]),
    /support_material_interface_extruder = 2/,
  );
});

const drill = {
  kind: "Hole",
  x: 20,
  y: 15,
  diameter: 4,
  depth: 3,
  enabled: true,
};
function deltaVolume(operation) {
  const feature = defaults("Sketch");
  function volume() {
    const body = buildShape(feature);
    try {
      return measureVolume(body);
    } finally {
      body.delete();
    }
  }
  const before = volume();
  feature.operations = [operation];
  return volume() - before;
}
for (const [name, change, volume] of [
  ["side drill", { z: 6, tilt: 90, azimuth: 0 }, -64 * 4 * Math.PI],
  [
    "inclined through cut",
    { z: 6, tilt: 30, azimuth: 25 },
    (-12 * 4 * Math.PI) / Math.cos(Math.PI / 6),
  ],
  [
    "rotated slot",
    { section: "Slot", span: 12, spin: 30 },
    -12 * (32 + 4 * Math.PI),
  ],
  [
    "rectangular pocket",
    { kind: "Pocket", section: "Rectangle", span: 10, spin: 17 },
    -120,
  ],
  [
    "side boss",
    { kind: "Boss", x: 0, z: 6, tilt: -90, azimuth: 0 },
    12 * Math.PI,
  ],
  [
    "repeated bosses",
    { kind: "Boss", pattern: "Linear", count: 4, du: 8, dv: 0 },
    48 * Math.PI,
  ],
  [
    "bolt circle",
    { pattern: "Polar", count: 6, radius: 10, sweep: 360 },
    -288 * Math.PI,
  ],
  [
    "partial arc",
    { pattern: "Polar", count: 3, radius: 8, sweep: -90 },
    -144 * Math.PI,
  ],
])
  test(name + " matches analytic volume", () =>
    assert.ok(Math.abs(deltaVolume({ ...drill, ...change }) - volume) < 0.001),
  );
test("invalid patterns and missed members identify the failing operation", () => {
  for (const change of [
    { pattern: "Linear", count: 2, du: 0, dv: 0 },
    { tilt: 90 },
    { section: "Slot", span: 2 },
    { pattern: "Polar", radius: 4, sweep: 360, count: 65 },
    { spin: NaN },
  ])
    assert.throws(() => deltaVolume({ ...drill, ...change }), /Operation 1/);
  assert.throws(
    () => deltaVolume({ ...drill, pattern: "Linear", count: 3, du: 25, dv: 0 }),
    /member 3/,
  );
});
test("batch drilling matches individual holes through save and slice", () => {
  const f = defaults("Sketch");
  f.operations = [{ ...drill, pattern: "Linear", du: 8, dv: 0, count: 4 }];
  const solid = fromTriangles(k, tessellate(f));
  solid.feature = f;
  const reopened = JSON.parse(JSON.stringify(project([solid])));
  assert.ok(valid(reopened));
  const job = prepare(reopened, 0.2);
  assert.ok(layer(job, 1).length >= 5);
  const missed = structuredClone(f);
  missed.operations[0].du = 30;
  assert.throws(() => buildShape(missed), /member 3/);
});
test("variable bore and outside fillets are periodic, orientation independent and guarded", () => {
  for (const rotated of [false, true]) {
    const cut = rimFixture(part("Bushing"), rotated);
    const { lines, rims } = cut({});
    for (const bore of [false, true]) {
      const id = lines.length + rims.findIndex((r) => r.bore === bore);
      const run = (a, b) =>
        fromTriangles(
          k,
          cut({ chosen: [id], radius: a, radii: { [id]: [a, b] } }).points,
        );
      const volume = (a, b) => measures(mesh(run(a, b)).geometry).volume;
      const v = volume(1, 2);
      assert.ok(v < volume(1, 1) && v > volume(2, 2));
      assert.ok(Math.abs(v - volume(2, 1)) < 0.01);
      assert.throws(() => run(1, 40), /smaller/);
    }
  }
});
test("oblique pocket stops at its explicit plane and keeps a closed shell", () => {
  const change = deltaVolume({
    ...drill,
    kind: "Pocket",
    z: 7,
    tilt: 25,
    azimuth: 70,
  });
  assert.ok(Math.abs(change + 12 * Math.PI) < 0.001);
});
test("history cost limit includes suppressed and repeated members", () => {
  const f = defaults("Sketch");
  f.operations = Array(3).fill({
    ...drill,
    enabled: false,
    pattern: "Linear",
    du: 1,
    dv: 0,
    count: 50,
  });
  assert.throws(() => validateFeature(f), /128/);
});
