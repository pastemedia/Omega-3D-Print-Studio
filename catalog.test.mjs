import test from "node:test";
import assert from "node:assert/strict";
import { catalog, matching } from "./catalog.mjs";
import { part, valid, beds, builtInBeds } from "./model.mjs";
import { prepare, layer } from "./slice.mjs";
import { header } from "./process.mjs";
import { planPlate } from "./driver.mjs";
import { plateFiles } from "./formats.mjs";

test("all catalog profiles accept a centered box, enforce XYZ limits and refuse machine output", () => {
  assert.equal(catalog.size, 1012);
  assert.equal(
    Object.keys(beds).length,
    catalog.size + Object.keys(builtInBeds).length,
  );
  for (const [bed, p] of catalog) {
    const [w, d, h] = p.bed;
    const box = { ...part("Box"), w: 10, d: 10, h: 1 };
    const project = { version: 1, bed, parts: [box] };
    assert.ok(valid(project), bed);
    const job = prepare(project, 0.2);
    assert.equal(job.count, 5);
    assert.ok(layer(job, 0).length > 0);
    for (const outside of [{ x: w / 2 }, { y: -d / 2 }, { z: h }]) {
      assert.throws(
        () => prepare({ ...project, parts: [{ ...box, ...outside }] }, 0.2),
        /Outside/,
        bed,
      );
    }
    assert.throws(() => header(bed), /No validated/);
    assert.throws(() => planPlate(project, {}), /supported production/);
    const xml = new TextDecoder().decode(
      plateFiles(project)["3D/3dmodel.model"],
    );
    const points = [...xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)"/g)];
    assert.ok(points.length);
    for (const [axis, center] of [
      [1, p.x + w / 2],
      [2, p.y + d / 2],
    ]) {
      const values = points.map((m) => Number(m[axis]));
      assert.ok(
        Math.abs(Math.min(...values) - center + 5) < 1e-5 &&
          Math.abs(Math.max(...values) - center - 5) < 1e-5,
        bed,
      );
    }
  }
});
test("vendor, nozzle, non-centered placement and height filters", () => {
  const bounds = {
    min: { x: -112.5, y: 0, z: 0 },
    max: { x: 0, y: 10, z: 250 },
  };
  const fits = () =>
    matching("ENDER-3 0.4", "Creality", bounds).some(
      (p) => p.name === "Creality Ender-3 (0.4 mm nozzle)",
    );
  assert.ok(fits());
  bounds.min.x -= 1;
  assert.ok(!fits());
  bounds.min.x = 0;
  bounds.max.z++;
  assert.ok(!fits());
  assert.deepEqual(matching("Ender-3", "AnkerMake"), []);
});
