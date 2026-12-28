import { readFile } from "node:fs/promises";
import { part } from "./model.mjs";
import { sliceNative } from "./production.mjs";
import assert from "node:assert/strict";
// Software fixtures only. Never send the resulting paths to a printer.
const executable = process.argv[2];
assert(executable, "Pass the path to the PrusaSlicer console executable");
const list = (v) => Array(5).fill(v).join(",");
const parts = Array.from({ length: 5 }, (_, i) => ({
  ...part("Box"),
  w: 12,
  d: 12,
  h: 1,
  x: (i - 2) * 22,
  color: "#11000" + i,
}));
const job = {
  project: { version: 1, bed: "Prusa XL 5T", parts },
  slots: Object.fromEntries(parts.map((p, i) => [p.color, i + 1])),
  width: 90,
  rates: Array(5).fill(1200),
};
const settings = {
  printer_model: "XL5",
  nozzle_diameter: list(0.4),
  filament_diameter: list(1.75),
  filament_density: list(1.24),
};
const ini = (
  await readFile(new URL("./fixture.ini", import.meta.url), "utf8")
).replace(/^(\w+) = (.*)$/gm, (l, k) =>
  k in settings ? k + " = " + settings[k] : l,
);
for (let i = 0; i < 20; i++) {
  const held = i % 2 === 0;
  const config = held
    ? ini
    : ini.replace(
        "end_gcode = M104 S0",
        "end_gcode = " +
          Array.from({ length: 5 }, (_, i) => "M104 T" + i + " S0").join(
            "\\n",
          ) +
          "\\nM140 S0",
      );
  const { report, bytes } = await sliceNative(executable, config, job);
  assert.equal(report.changes, 20);
  assert.equal(report.path.uploadBlocks.length, held ? 4 : 0);
  assert.equal(
    bytes.toString().match(/^; extruder_offset = (.*)$/m)[1],
    list("0x0"),
  );
  console.log("XL 5T", i + 1, report.changes, report.path.uploadBlocks.length);
}
