import { sliceNative } from "./production.mjs";
import { part } from "./model.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const exe = process.argv[2];
const ini = await readFile(
  process.argv[3] || new URL("./fixture.ini", import.meta.url),
  "utf8",
);
const parts = [-1, 1].map((n, i) => ({
  ...part("Box"),
  x: n * 18,
  w: 12,
  d: 12,
  h: 1,
  color: i ? "#ff0000" : "#44bbcc",
}));
const job = {
  project: { bed: "Prusa XL 2T", version: 1, parts },
  slots: { "#ff0000": 2, "#44bbcc": 1 },
  width: 45,
  rates: [1200, 1600],
};
const { bytes, report } = await sliceNative(exe, ini, job);
console.log(report);
assert.match(bytes.toString(), /^T1\b/m);
assert.match(bytes.toString(), /^T0\b/m);
assert.ok(report.purge > 0 && report.changes > 0);
const single = await sliceNative(exe, ini, {
  ...job,
  slots: { "#ff0000": 1, "#44bbcc": 1 },
});
assert.equal(single.report.purge, 0);
assert.equal(single.report.changes, 0);
const second = await sliceNative(exe, ini, {
  ...job,
  slots: { "#ff0000": 2, "#44bbcc": 2 },
});
console.log(second.report);
assert.ok(second.report.grams[1] > 0);
