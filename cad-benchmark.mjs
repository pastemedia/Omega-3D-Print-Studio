import init from "replicad-opencascadejs";
import { setOC, measureVolume } from "replicad";
import { defaults } from "./design.mjs";
import { buildShape } from "./cad.mjs";
import assert from "node:assert/strict";
setOC(await init());
const f = defaults("Sketch");
const volume = (shape) => {
  try {
    return measureVolume(shape);
  } finally {
    shape.delete();
  }
};
const initial = volume(buildShape(f));
f.operations = Array.from({ length: 18 }, (_, i) => ({
  kind: "Hole",
  enabled: true,
  x: 5 + 8 * (i % 6),
  y: 5 + 8 * Math.floor(i / 6),
  diameter: 4,
  depth: 1,
}));
const times = [];
for (let i = 0; i < 8; i++) {
  const start = performance.now();
  const v = volume(buildShape(f));
  assert.ok(Math.abs(initial - v - 18 * 12 * Math.PI * 4) < 0.001);
  if (i) times.push(performance.now() - start);
}
console.log(
  "18 holes, median of seven rebuilds in ms",
  times.sort((a, b) => a - b)[3].toFixed(1),
);
