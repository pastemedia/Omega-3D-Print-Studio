import { BoxGeometry, Mesh } from "three";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { importSTL, measures } from "./stl.mjs";
import { mesh, valid } from "./model.mjs";
import assert from "node:assert/strict";
const source = new Mesh(new BoxGeometry(40, 40, 40, 408, 408, 408));
const buffer = new STLExporter().parse(source, { binary: true }).buffer;
const start = performance.now();
const part = importSTL(null, buffer);
const imported = performance.now();
const text = JSON.stringify({ version: 1, bed: "Prusa MK4S", parts: [part] });
const restored = JSON.parse(text);
assert.ok(valid(restored));
const body = mesh(restored.parts[0]);
const m = measures(body.geometry);
assert.equal(m.triangles, 12 * 408 ** 2);
assert.ok(Math.abs(m.volume - 64000) < 0.01);
const output = new STLExporter().parse(body, { binary: true });
assert.equal(output.byteLength, buffer.byteLength);
console.log({
  triangles: m.triangles,
  volume: m.volume,
  importMs: Math.round(imported - start),
  roundTripMs: Math.round(performance.now() - start),
  projectBytes: text.length,
  peakMiB: Math.round(process.resourceUsage().maxRSS / 1024),
});
if (process.argv[2]) {
  const { sliceNative } = await import("./production.mjs");
  const { readFile } = await import("node:fs/promises");
  const ini = await readFile(new URL("./fixture.ini", import.meta.url), "utf8");
  const t = performance.now();
  const { report } = await sliceNative(process.argv[2], ini, {
    project: { ...restored, bed: "Prusa XL 2T" },
    slots: { [part.color]: 1 },
    width: 45,
    rates: [1200, 1600],
  });
  assert.ok(report.grams[0] > 0 && report.layers > 0);
  console.log({
    nativeMs: Math.round(performance.now() - t),
    layers: report.layers,
    grams: report.grams,
    nodePeakMiB: Math.round(process.resourceUsage().maxRSS / 1024),
  });
}
