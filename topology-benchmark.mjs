import { BoxGeometry, Vector3 } from "three";
import { refineLocal } from "./topology.mjs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const before = (await import(pathToFileURL(process.argv[2]))).refineLocal;
const g = new BoxGeometry(40, 40, 40, 24, 24, 24);
for (const count of [1, 128]) {
  const samples = Array.from(
    { length: count },
    (_, i) =>
      new Vector3(12 * Math.sin(i * 0.049), 12 * Math.cos(i * 0.049), 20),
  );
  const times = [[], []];
  for (let run = 0; run < 6; run++) {
    const results = [];
    for (const i of run % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      results[i] = [before, refineLocal][i](g, samples, 2, 0.8);
      if (run) times[i].push(performance.now() - start);
    }
    assert.deepEqual(results[0], results[1]);
    if (!run)
      console.log(count, "samples", results[1].triVerts.length / 3, "faces");
  }
  console.log(
    "median ms",
    times.map((t) => t.sort((a, b) => a - b)[2].toFixed(2)),
  );
}

// Exercise both split and indexed geometry, varying stroke distributions,
// negative coordinates and targets that fall just outside the surface.
import { SphereGeometry, TorusGeometry } from "three";
let seed = 1234;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
for (const surface of [
  new BoxGeometry(20, 20, 20, 6, 6, 6),
  new SphereGeometry(10, 24, 12),
  new TorusGeometry(9, 3, 12, 30),
]) {
  for (let j = 0; j < 8; j++) {
    const geom = j % 2 ? surface.toNonIndexed() : surface;
    const pos = geom.attributes.position;
    const samples = Array.from(
      { length: [1, 6, 7, 15, 24, 48, 64, 128][j] },
      () =>
        new Vector3()
          .fromBufferAttribute(pos, Math.floor(random() * pos.count))
          .multiplyScalar(0.95 + 0.1 * random()),
    );
    const radius = 0.5 + random() * 2,
      detail = 0.9 + random();
    assert.deepEqual(
      refineLocal(geom, samples, radius, detail),
      before(geom, samples, radius, detail),
    );
  }
}
console.log("24 additional mesh and stroke comparisons matched");
