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
