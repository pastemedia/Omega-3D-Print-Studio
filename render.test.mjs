import test from "node:test";
import assert from "node:assert/strict";
import { part, valid, mesh, shapes } from "./model.mjs";
import { finishes, preset } from "./finish.mjs";
import { plateFiles } from "./formats.mjs";
import { viewportCache } from "./viewport.mjs";
import { syncInstances } from "./design.mjs";
import { measures } from "./stl.mjs";

test("finish roundtrip, validation and unchanged 3MF contents", () => {
  const body = part("Box"),
    project = { version: 1, bed: "Prusa MK4S", parts: [body] };
  const original = plateFiles(project);
  for (const name of Object.keys(finishes)) {
    body.finish = { ...preset(name), layer: 0.2 };
    assert.ok(valid(JSON.parse(JSON.stringify(project))));
    assert.deepEqual(plateFiles(project), original);
  }
  for (const bad of [
    { name: "constructor" },
    { roughness: 2 },
    { coat: NaN },
    { metalness: -1 },
    { layer: 4 },
  ]) {
    body.finish = { ...preset(), ...bad };
    assert.equal(valid(project), false);
  }
});
test("family resize retains separate finishes", () => {
  const a = { ...part("Box"), family: "a", finish: preset("Rubber") };
  const parts = [a, { ...a, finish: preset("Silk PLA") }];
  a.w = 60;
  syncInstances(parts, a);
  assert.equal(parts[1].w, 60);
  assert.deepEqual(parts[1].finish, preset("Silk PLA"));
});
test("pose refresh matches fresh geometry for every primitive and releases replaced buffers", () => {
  for (const shape of shapes) {
    const p = part(shape),
      cache = viewportCache();
    const [a] = cache.update([p]);
    let releases = 0;
    a.geometry.addEventListener("dispose", () => releases++);
    Object.assign(p, {
      x: 2,
      y: -8,
      z: 4,
      roll: 20,
      pitch: 8,
      angle: 30,
      color: "#ff9900",
    });
    const [b] = cache.update([p]),
      fresh = mesh(p);
    assert.equal(a, b);
    assert.deepEqual(b.matrixWorld, fresh.matrixWorld);
    assert.deepEqual(b.material.color, fresh.material.color);
    assert.deepEqual(cache.metrics(b.geometry), measures(fresh.geometry));
    p.h += 5;
    const [c] = cache.update([p]);
    assert.notEqual(c, a);
    assert.equal(releases, 1);
    c.material.addEventListener("dispose", () => releases++);
    cache.update([]);
    assert.equal(releases, 2);
  }
});

import { brushSurface } from "./brush-surface.mjs";
import { BufferGeometry, Float32BufferAttribute, Vector3 } from "three";
test("split and indexed octahedra have equal radial inflation and inward smoothing", () => {
  const indexed = new BufferGeometry();
  indexed.setAttribute(
    "position",
    new Float32BufferAttribute(
      [1, 0, 0, 0, 1, 0, -1, 0, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1],
      3,
    ),
  );
  indexed.setIndex([
    0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4, 1, 0, 5, 2, 1, 5, 3, 2, 5, 0, 3, 5,
  ]);
  const split = indexed.toNonIndexed();
  for (const g of [indexed, split]) {
    const original = g.attributes.position.array.slice();
    brushSurface(g);
    const { position, omegaNormal, omegaMeanDelta } = g.attributes;
    for (let i = 0; i < position.count; i++) {
      const p = new Vector3().fromBufferAttribute(position, i);
      assert.equal(
        new Vector3().fromBufferAttribute(omegaNormal, i).distanceTo(p),
        0,
      );
      assert.equal(
        new Vector3().fromBufferAttribute(omegaMeanDelta, i).add(p).length(),
        0,
      );
    }
    assert.deepEqual(position.array, original);
  }
});
test("preview neighborhoods survive rigid motion and are rebuilt after resizing", () => {
  const cache = viewportCache(),
    part1 = part("Sphere");
  const [obj] = cache.update([part1]);
  brushSurface(obj.geometry);
  const fields = obj.geometry.attributes;
  const normals = fields.omegaNormal,
    delta = fields.omegaMeanDelta;
  for (let i = 0; i < normals.count; i++) {
    assert.ok(
      Math.abs(new Vector3().fromBufferAttribute(normals, i).length() - 1) <
        1e-6,
    );
    assert.ok(
      Number.isFinite(new Vector3().fromBufferAttribute(delta, i).length()),
    );
  }
  Object.assign(part1, { roll: 30, pitch: 12, x: 8, z: 4 });
  const [moved] = cache.update([part1]);
  brushSurface(moved.geometry);
  assert.equal(moved.geometry.attributes.omegaNormal, normals);
  assert.equal(moved.geometry.attributes.omegaMeanDelta, delta);
  part1.h += 3;
  const [scaled] = cache.update([part1]);
  assert.equal(scaled.geometry.attributes.omegaNormal, undefined);
  brushSurface(scaled.geometry);
  assert.notEqual(scaled.geometry.attributes.omegaMeanDelta, delta);
});
