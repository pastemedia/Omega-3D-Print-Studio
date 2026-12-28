import M from "manifold-3d";
import { part } from "./model.mjs";
// Compare against a local copy of the earlier brush engine. See BENCHMARK.md.
import { pathToFileURL } from "node:url";
const { changeShape: before } = process.argv[2]
  ? await import(pathToFileURL(process.argv[2]).href)
  : { changeShape: after };
import { changeShape as after } from "./tools.mjs";
import assert from "node:assert/strict";
const k = await M();
k.setup();
const base = after(k, part("Sphere"), "refine");
const o = process.argv[5] === "dense" ? after(k, base, "refine") : base;
const action = process.argv[3] ?? "Raise";
const samples = Array.from({ length: 128 }, (_, i) => {
  const t = (i * 2 * Math.PI) / 128,
    x = Math.cos(t),
    y = Math.sin(t);
  return { point: [18 * x, 18 * y, 18], normal: [x, y, 0] };
});
const opts = {
  frontOnly: process.argv[4] === "front",
  samples,
  radius: 3,
  strength: 0.25,
};
const times = [[], []];
for (let j = 0; j < 6; j++) {
  let results = [];
  for (const i of j % 2 ? [1, 0] : [0, 1]) {
    const t = performance.now();
    results[i] = [before, after][i](k, o, action, opts);
    if (j) times[i].push(Math.round(performance.now() - t));
  }
  // Normalize starting corners and face order but preserve winding.
  for (const r of results) {
    const coords = [];
    for (let j = 0; j < r.faces.length; j += 3) {
      const corners = r.faces
        .slice(j, j + 3)
        .map((i) => r.vertices.slice(3 * i, 3 * i + 3).join(","));
      const start = corners.indexOf([...corners].sort()[0]);
      coords.push(
        corners.slice(start).concat(corners.slice(0, start)).join(";"),
      );
    }
    r.coords = coords.sort();
  }
  assert.deepEqual(results[0].coords, results[1].coords);
}
const [baseline, current] = times.map(
  (series) => series.slice().sort((a, b) => a - b)[2],
);
console.log({
  action,
  triangles: o.faces.length / 3,
  times,
  baseline,
  current,
});
