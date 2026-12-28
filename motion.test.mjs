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

import { fitRequest, compareFits } from "./fit-check.mjs";
import { Box3 } from "three";
import { mesh } from "./model.mjs";
function compare(before, after, clearance = 0) {
  const boxes = [before, after].map((list) =>
    list.map((p) => new Box3().setFromObject(mesh(p), true)),
  );
  const data = fitRequest(
    before,
    {
      parts: after,
      changed: before.map(() => false),
      moved: before.map((p, i) => p !== after[i]),
    },
    boxes,
    clearance,
  );
  return compareFits(k, structuredClone(data));
}
test("fit checks include candidates from either state and quantify changed intersections", () => {
  const base = box(0);
  const run = (a, b) => compare([base, box(a)], [base, box(b)])[0];
  assert.equal(run(20, 8).change, "New overlap");
  assert.equal(run(8, 20).change, "Overlap removed");
  assert.equal(run(7, 8).change, "Reduced overlap");
  assert.equal(run(8, 7).change, "Increased overlap");
  assert.equal(run(8, 8).change, "Existing overlap");
  assert.equal(run(10, 10).change, "Contact");
  assert.equal(run(20, 10).change, "New contact");
  assert.equal(run(10, 20).change, "Cleared");
  assert.ok(Math.abs(run(7, 8).before.volume - 300) < 1e-6);
  assert.ok(Math.abs(run(7, 8).after.volume - 200) < 1e-6);
});
test("nested bounds remain clear until the shaft approaches the bore", () => {
  const sleeve = part("Bushing");
  const shaft = { ...part("Cylinder"), w: 10, d: 10, h: 20 };
  const before = [sleeve, shaft];
  assert.deepEqual(compare(before, before), []);
  const close = compare(before, [sleeve, { ...shaft, x: 1.8 }], 0.5);
  assert.equal(close[0].change, "Below clearance");
  assert.ok(Math.abs(close[0].after.gap - 0.2) < 0.01);
  assert.equal(
    compare(before, [sleeve, { ...shaft, x: 3 }])[0].change,
    "New overlap",
  );
  assert.throws(() => compare(before, before, 21), /clearance/);
});
test("fit reports include unchanged contacts and omit separated pairs", () => {
  const bodies = [box(0), box(10), box(50), box(55)];
  const rows = compare(bodies, bodies);
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((r) => r.change),
    ["Existing overlap", "Contact"],
  );
  assert.ok(Math.abs(rows[0].after.volume - 500) < 1e-6);
});
test("isolated overlap uses world coordinates and disappears on contact", () => {
  const parts = [
    [box(40), box(40)],
    [box(48), box(50)],
  ];
  const request = { parts, pairs: [[0, 1]], clearance: 0 };
  assert.equal(compareFits(k, request)[0].before.region, undefined);
  const [pair] = compareFits(k, { ...request, isolate: true });
  const xs = pair.before.region.filter((_, i) => i % 3 === 0);
  assert.equal(Math.min(...xs), 43);
  assert.equal(Math.max(...xs), 45);
  assert.equal(pair.after.kind, "Contact");
  assert.equal(pair.after.region, undefined);
});
import { BufferGeometry, BufferAttribute } from "three";
import { measures } from "./stl.mjs";
test("rotated intersection triangles reproduce the reported volumes in both poses", () => {
  const a = box(-16);
  const b = { ...box(-13), pitch: 25, angle: 35 };
  const [pair] = compareFits(k, {
    parts: [
      [a, a],
      [b, { ...b, roll: 60, x: -9 }],
    ],
    pairs: [[0, 1]],
    clearance: 0,
    isolate: true,
  });
  for (const hit of [pair.before, pair.after]) {
    const geometry = new BufferGeometry().setAttribute(
      "position",
      new BufferAttribute(hit.region, 3),
    );
    assert.ok(Math.abs(measures(geometry).volume - hit.volume) < 0.001);
  }
});
const sweep = { ...opts, mode: "Slide", adaptive: true, travel: 40, steps: 1 };
test("adaptive search finds an off-centre crossing in either direction", () => {
  for (const sign of [-1, 1]) {
    const r = study(
      k,
      plate({ ...box(-20 * sign), w: 1 }, { ...box(-7 * sign), w: 1 }),
      { ...sweep, travel: 40 * sign },
    );
    assert.equal(r.intervals[0].state, "Detected");
    assert.equal(r.samples.length, 3);
    assert.equal(r.samples[1].issues[0].kind, "Overlap");
    assert.ok(Math.abs(r.samples[1].value - 13 * sign) < 1);
    assert.match(csvReport(r, sweep), /Detected/);
  }
});
test("full hinge turn with a late crossing uses the moving group radius", () => {
  const base = { ...box(0) },
    arm = { ...box(60) };
  const obstacle = { ...box(0), y: -60 };
  mate([base, arm], 1, 0, "Keep", 0);
  const r = study(k, plate(obstacle, base, arm), {
    ...sweep,
    index: 1,
    group: true,
    mode: "Hinge",
    axis: "Z",
    travel: 360,
  });
  assert.equal(r.samples[1].value, 270);
  assert.equal(r.samples[1].issues[0].b, 2);
});
test("intervals outside the sweep are separated and tangent thresholds are unresolved", () => {
  const run = (y) =>
    study(k, plate(box(-20), { ...box(0), y }), { ...sweep, clearance: 1 });
  assert.equal(run(50).intervals[0].state, "Separated");
  assert.equal(run(10.2).samples[1].issues[0].kind, "Clearance");
  const r = run(11);
  assert.equal(r.intervals[0].state, "Unresolved");
  assert.ok(r.probes <= 1024);
  assert.match(csvReport(r, sweep), /Unresolved/);
});
test("adaptive search agrees with 96 constructed slide and hinge cases", () => {
  const cube = (x, y) => ({ ...box(x), w: 2, d: 2, h: 2, y });
  for (let i = 0; i < 24; i++) {
    const sign = i % 2 ? -1 : 1;
    const t = (i + 1) / 25;
    const arm = cube(50, 0);
    const angle = sign * 2 * Math.PI * t;
    for (const radius of [50, 60]) {
      const obstacle = cube(radius * Math.cos(angle), radius * Math.sin(angle));
      const r = study(k, plate(arm, obstacle), {
        ...sweep,
        mode: "Hinge",
        axis: "Z",
        travel: 360 * sign,
        offset: [-50, 0, 0],
      });
      // At radius 50 the centres coincide at the chosen angle. At 60
      // the radial difference exceeds the sum of both circumscribed radii.
      assert.equal(
        r.intervals[0].state,
        radius === 50 ? "Detected" : "Separated",
      );
    }
    for (const offset of [0, 5]) {
      const moving = { ...cube(0, 0), angle: 90 };
      const stop = cube(offset, sign * 100 * t);
      const r = study(k, plate(moving, stop), {
        ...sweep,
        local: true,
        travel: sign * 100,
      });
      assert.equal(r.intervals[0].state, offset ? "Separated" : "Detected");
    }
  }
});
test("adaptive motion finds penetration after starting on a face or in a clearance warning", () => {
  for (const x of [-10, -10.2]) {
    const r = study(k, plate(box(x), box(0)), { ...sweep, travel: 20 });
    assert.equal(
      r.samples[0].issues[0].kind,
      x === -10 ? "Contact" : "Clearance",
    );
    assert.equal(r.samples[1].issues[0].kind, "Overlap");
    const { inside, outside } = r.samples[1].entry;
    assert.ok(inside - outside <= 0.001);
    assert.ok(Math.abs(inside - (-10 - x)) <= 0.001);
  }
});
test("a midpoint contact no longer masks a later crossing in either direction", () => {
  for (const sign of [1, -1]) {
    const r = study(k, plate(box(-30 * sign), box(0)), {
      ...sweep,
      travel: 40 * sign,
    });
    const hit = r.samples.find((s) => s.entry);
    assert.equal(hit.value, 30 * sign);
    assert.equal(hit.entry.outside, 20 * sign);
    assert.ok(
      hit.entry.inside * sign > 20 && hit.entry.inside * sign <= 20.001,
    );
    const csv = csvReport(r, sweep)
      .trim()
      .split("\r\n")
      .map((row) => row.split(","));
    assert.ok(csv.every((row) => row.length === csv[0].length));
    assert.equal(+csv[2].at(-1), hit.entry.inside);
  }
});
test("a continuing face contact is unresolved and an initial overlap has no entry estimate", () => {
  const r = study(k, plate(box(0), { ...box(0), y: 10 }), {
    ...sweep,
    travel: 5,
  });
  assert.equal(r.intervals[0].state, "Unresolved");
  const overlap = study(k, plate(box(0), box(1)), sweep);
  assert.equal(overlap.intervals[0].state, "Endpoint overlap");
  assert.ok(overlap.samples.every((s) => !s.entry));
});
test("hinge entry brackets the volume threshold just past 45 degree corner contact", () => {
  // The highest corner follows y=25 sin(theta)+5 cos(theta).
  const wall = { ...box(0), w: 80, y: 5 + 30 / Math.sqrt(2) };
  const r = study(k, plate(box(20), wall), {
    ...sweep,
    mode: "Hinge",
    axis: "Z",
    offset: [-20, 0, 0],
    travel: 90,
  });
  const { outside, inside } = r.samples.at(-1).entry;

  // Above the wall, the triangular cap has legs rise/sin and rise/cos.
  // Contact alone does not exceed the kernel’s 1e-6 mm³ overlap cutoff.
  const capVolume = (degrees) => {
    const angle = (degrees * Math.PI) / 180;
    const rise = Math.max(
      0,
      25 * Math.sin(angle) + 5 * Math.cos(angle) - 30 / Math.sqrt(2),
    );
    return (10 * rise * rise) / (2 * Math.sin(angle) * Math.cos(angle));
  };
  assert.ok(outside >= 45 && capVolume(outside) <= 1e-6);
  assert.ok(capVolume(inside) > 1e-6);
  assert.ok(inside > outside && inside - outside <= 0.001);
});
test("all 24 signed crossings past a contact or near miss report penetration", () => {
  for (const sign of [-1, 1])
    for (const distance of [10, 10.2, 30, 30.2])
      for (const travel of [40, 60, 80]) {
        const result = study(k, plate(box(-sign * distance), box(0)), {
          ...sweep,
          travel: sign * travel,
        });
        const entry = result.samples.find((s) => s.entry)?.entry;
        assert.ok(entry);
        const contact = distance - 10;
        assert.ok(sign * entry.outside <= contact + 1e-6);
        assert.ok(sign * entry.inside > contact);
        assert.ok(Math.abs(entry.inside - entry.outside) <= 0.001);
      }
});

import { fitCsv } from "./fit-check.mjs";
test("static review includes unmated pairs, reports true intersection and leaves unmeasured gaps blank", () => {
  const parts = [-53, 17, -19, 55].map((x) => ({ ...part("Box"), x }));
  const rows = compare(parts, parts, 3);
  const csv = fitCsv(4, rows, 3).trim().split("\r\n");
  assert.equal(csv.length, 7);
  assert.equal(csv[1], "1,2,3,Clear,,0");
  assert.equal(csv[2], "1,3,3,Overlap,0,2592");
  assert.equal(csv[4], "2,3,3,Contact,0,0");
  assert.equal(csv[5], "2,4,3,Clearance,2,0");
  assert.equal(compare(parts, parts, 2).length, 2);
});
test("all 1225 clear pairs at the project limit have distinct CSV records", () => {
  const lines = fitCsv(50, [], 0).trim().split("\r\n");
  assert.equal(new Set(lines).size, 1226);
  assert.equal(lines.at(-1), "49,50,0,Clear,,0");
});

test("50 independent boxes prune 1,224 pairs while retaining a single nonadjacent overlap", () => {
  const parts = Array.from({ length: 50 }, (_, i) => ({
    ...part("Box"),
    w: 10,
    d: 10,
    h: 10,
    x: (i % 10) * 22 - 99,
    y: Math.floor(i / 10) * 22 - 44,
  }));
  parts[49] = { ...parts[0], x: parts[0].x + 9 };
  const boxes = parts.map((p) => new Box3().setFromObject(mesh(p), true));
  const request = fitRequest(
    parts,
    { parts, changed: [], moved: [] },
    [boxes],
    1,
  );
  assert.deepEqual(request.pairs, [[0, 49]]);
  assert.deepEqual(Object.keys(request.parts), ["0", "49"]);
  const rows = compareFits(k, structuredClone(request));
  assert.ok(Math.abs(rows[0].after.volume - 100) < 1e-9);
  assert.equal(
    fitCsv(50, rows, 1).trim().split("\r\n")[49],
    "1,50,1,Overlap,0," + rows[0].after.volume,
  );
});

import { guardOverlaps } from "./overlap-guard.mjs";
test("guard detects each new or increased pair and allows contact, separation, reduction and unchanged overlap", () => {
  const run = (a, b) => guardOverlaps(k, [box(0), box(a)], [box(0), box(b)]);
  for (const [a, b] of [
    [11, 10],
    [10, 11],
    [8, 9],
    [8, 8],
    [8, 11],
  ])
    assert.deepEqual(run(a, b), []);
  assert.equal(run(10, 9)[0].change, "New overlap");
  assert.equal(run(9, 8)[0].change, "Increased overlap");
  const before = [box(0), box(6), box(20)];
  const after = [box(0), box(11), box(20)];
  const snapshot = structuredClone(after);
  const [hit] = guardOverlaps(k, before, after);
  assert.deepEqual([hit.a, hit.b], [1, 2]);
  assert.ok(Math.abs(hit.after.volume - 100) < 1e-9);
  assert.deepEqual(after, snapshot);
  assert.throws(() => guardOverlaps(k, before, after.slice(1)), /same parts/);
});
test("guard distinguishes nested bore clearance from penetration after tilt", () => {
  const sleeve = { ...part("Bushing"), angle: 32 };
  const pin = { ...part("Cylinder"), w: 10, d: 10, h: 20 };
  const before = [sleeve, pin];
  assert.deepEqual(guardOverlaps(k, before, [sleeve, { ...pin, x: 0.5 }]), []);
  const hits = guardOverlaps(k, before, [sleeve, { ...pin, pitch: 40 }]);
  assert.equal(hits[0].change, "New overlap");
});

import { translationHits } from "./translation-guard.mjs";
test("straight travel catches thin obstacles on all axes and both signs between clear endpoints", () => {
  for (const axis of ["x", "y", "z"])
    for (const sign of [-1, 1])
      for (const position of [-63, -11, 7, 49]) {
        const slab = { ...box(0), w: 1, d: 1, h: 1, [axis]: position };
        const mover = { ...box(0), w: 1, d: 1, h: 1, [axis]: -95 * sign };
        const end = { ...mover, [axis]: 95 * sign };
        const before = [slab, mover],
          after = [slab, end];
        assert.deepEqual(guardOverlaps(k, before, after), []);
        assert.equal(
          translationHits(k, before, after)[0].path,
          "Path crosses material",
        );
        const lateral = axis === "x" ? "y" : "x";
        for (const offset of [1, 1.1]) {
          const next = { ...slab, [lateral]: offset };
          assert.deepEqual(guardOverlaps(k, [next, mover], [next, end]), []);
          assert.deepEqual(translationHits(k, [next, mover], [next, end]), []);
        }
      }
});
test("relative sweeps skip equal motion and report crossings, starting overlap and unsupported rotations", () => {
  const a = box(0),
    b = box(9);
  assert.deepEqual(translationHits(k, [a, b], [box(18), box(27)]), []);
  assert.equal(
    translationHits(k, [a, b], [a, box(35)])[0].path,
    "Already overlapping at start",
  );
  assert.equal(
    translationHits(k, [box(-25), box(25)], [box(25), box(-25)])[0].path,
    "Path crosses material",
  );
  assert.throws(
    () => translationHits(k, [a, b], [{ ...a, angle: 10 }, b]),
    /orientation/,
  );
});
test("shaft and hollow tube travel through a bore in either pair order, while offset paths collide", () => {
  const bore = part("Bushing");
  for (const kind of ["Cylinder", "Bushing"])
    for (const x of [0, 3]) {
      const pipe = { ...part(kind), w: 10, d: 10, h: 20, bore: 4, x, z: -40 };
      const end = { ...pipe, z: 50 };
      for (const order of [false, true]) {
        const pair = (o) => (order ? [bore, o] : [o, bore]);
        const hits = translationHits(k, pair(pipe), pair(end));
        if (x === 0) assert.deepEqual(hits, []);
        else assert.equal(hits[0].path, "Path crosses material");
      }
    }
});
test("a translating assembly checks each member against an outside obstacle", () => {
  const before = [box(-40), { ...box(-40), y: 14 }, { ...box(0), y: 14 }];
  const after = [box(40), { ...box(40), y: 14 }, before[2]];
  assert.deepEqual(translationHits(k, before, after), [
    { a: 1, b: 2, path: "Path crosses material" },
  ]);
});
import { rotationHits } from "./rotation-guard.mjs";
import { moveGroup } from "./design.mjs";
function spin(parts, field, value) {
  const after = structuredClone(parts);
  moveGroup(after, 0, field, value);
  return rotationHits(k, parts, after, { index: 0, field, value });
}
test("rotation guard catches signed intermediate crossings on three axes and clears reverse arcs", () => {
  for (const field of ["angle", "pitch", "roll"])
    for (const sign of [-1, 1])
      for (const degree of [8, 26, 57, 83]) {
        const arm = {
          ...box(0),
          w: field === "roll" ? 1 : 100,
          d: field === "roll" ? 100 : 1,
          h: 1,
          z: 40,
        };
        const theta = (sign * degree * Math.PI) / 180;
        const c = 42 * Math.cos(theta),
          s = 42 * Math.sin(theta);
        const obstacle = {
          ...box(0),
          w: 1,
          d: 1,
          h: 1,
          x: field === "roll" ? 0 : c,
          y: field === "roll" ? c : field === "angle" ? s : 0,
          z: 40 + (field === "angle" ? 0 : field === "pitch" ? -s : s),
        };
        const parts = [arm, obstacle];
        const after = structuredClone(parts);
        moveGroup(after, 0, field, sign * 90);
        assert.deepEqual(guardOverlaps(k, parts, after), []);
        assert.match(
          spin(parts, field, sign * 90)[0].path,
          /Rotation overlaps/,
        );
        assert.deepEqual(spin(parts, field, -sign * 90), []);
      }
});
test("full turns retain the entered path and an off-centre group member can cause a collision", () => {
  const parts = [
    { ...box(0), group: 1 },
    { ...box(40), group: 1 },
    { ...box(0), y: 40 },
  ];
  for (const degrees of [180, 360, -360, 720]) {
    const hits = spin(parts, "angle", degrees);
    assert.deepEqual(
      hits.map((h) => [h.a, h.b]),
      [[1, 2]],
    );
    assert.match(hits[0].path, /Rotation overlaps/);
  }
  assert.deepEqual(spin(parts, "angle", -90), []);
  assert.throws(
    () =>
      rotationHits(k, parts, parts, { field: "angle", index: 0, value: 90 }),
    /rigid rotation/,
  );
});
test("rotation distinguishes starting overlap, unresolved face contact and a separated tilted group", () => {
  assert.match(
    spin([box(0), box(8)], "angle", 90)[0].path,
    /Already overlapping/,
  );
  assert.match(
    spin([box(0), { ...box(0), z: 10 }], "angle", 10)[0].path,
    /unresolved/,
  );
  const p = [
    { ...box(0), group: 1, angle: 32, pitch: 24, roll: 16 },
    { ...box(25), group: 1 },
    box(200),
  ];
  for (const field of ["angle", "pitch", "roll"])
    assert.deepEqual(spin(p, field, 73), []);
});
