// Synthetic jobs for software compatibility checks only. Never send to a printer.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { builtInBeds as beds, part } from "./model.mjs";
import { prepare, layer, gcode } from "./slice.mjs";
import { exposure, header, footer } from "./process.mjs";
import { machines, profileFor } from "./driver.mjs";
import { slaMachines } from "./sla.mjs";
import { sliceNative, sliceResin } from "./production.mjs";
const template = await readFile(
  new URL("./fixture.ini", import.meta.url),
  "utf8",
);
const engine = process.argv[2];
for (const [bed, [w, d, h, tech]] of Object.entries(beds)) {
  const spec = machines[bed];
  const o = { ...part("Box"), w: 12, d: 12, h: 1 };
  const project = { version: 1, bed, parts: [o] };
  const job = prepare(project, tech === "Resin" ? 0.05 : 0.2);
  const paths = Array.from({ length: job.count }, (_, i) => layer(job, i));
  assert.ok(paths.every((p) => p.length > 0));
  for (const outside of [{ x: w / 2 }, { y: d / 2 }, { h: h + 1 }])
    assert.throws(
      () => prepare({ ...project, parts: [{ ...o, ...outside }] }, job.step),
      /Outside/,
    );
  let result = job.count + " layers · XYZ bounds checked";
  if (spec) {
    const list = (value) => Array(spec.tools).fill(value).join(",");
    const settings = {
      bed_shape: "0x0," + w + "x0," + w + "x" + d + ",0x" + d,
      max_print_height: h,
      printer_model: spec.models[0],
      nozzle_diameter: list(0.4),
      filament_diameter: list(1.75),
      filament_density: list(1.24),
      single_extruder_multi_material: spec.mmu ? 1 : 0,
    };
    const ini = template.replace(/^(\w+) = (.*)$/gm, (line, key) =>
      key in settings ? key + " = " + settings[key] : line,
    );
    profileFor(bed, ini);
    assert.throws(() =>
      profileFor(
        bed,
        ini.replace(/^printer_model = .*$/m, "printer_model = WRONG"),
      ),
    );
    if (engine) {
      const { report, bytes } = await sliceNative(engine, ini, {
        project,
        slots: { [o.color]: 1 },
        rates: Array(spec.tools).fill(1200),
      });
      assert.ok(report.grams[0] > 0 && bytes.toString().includes("G1 X"));
      result += " · native T0 · " + report.grams[0] + " g";
      if (bed === "Prusa MK4S") {
        const out = await sliceNative(
          engine,
          ini.replace("G28", "G28\\nM572 S0.035"),
          {
            project,
            rates: [1200],
            flowTrial: { tile: true, tool: 1, kind: "pressure", step: 0.005 },
          },
        );
        const trial = out.report.flowTrial;
        assert.equal(out.report.layers, 110);
        const rows = out.bytes.toString().split("\n");
        assert.deepEqual(
          [...trial.bands.map((b) => b.line), trial.restoreLine].map(
            (n) => rows[n - 1].split(" ;")[0],
          ),
          ["M572 S0.03", "M572 S0.035", "M572 S0.04", "M572 S0.035"],
        );
        result += " · pressure restore";
      }
      if (spec.tools > 1) {
        const parts = Array.from({ length: spec.tools }, (_, i) => ({
          ...o,
          x: (i - (spec.tools - 1) / 2) * 22,
          color: "#11000" + i,
        }));
        const multi = await sliceNative(engine, ini, {
          project: { ...project, parts },
          slots: Object.fromEntries(parts.map((p, i) => [p.color, i + 1])),
          width: 90,
          rates: Array(spec.tools).fill(1200),
        });
        const text = multi.bytes.toString();
        for (let i = 0; i < spec.tools; i++)
          assert.match(text, new RegExp("^T" + i + "\\b", "m"));
        assert.ok(multi.report.purge > 0);
        result +=
          " · " + spec.tools + " tools · " + multi.report.changes + " changes";
      }
    } else result += " · profile validation only";
  } else if (tech === "Resin") {
    assert.equal(
      exposure({ bottom: 20, normal: 2, base: 4 }, job.count).totalSeconds,
      112,
    );
    result += " · resin contours and timing";
    if (engine && slaMachines[bed]) {
      for (const trees of [false, true]) {
        const { report } = await sliceResin(engine, {
          project,
          settings: { normal: 2.5, bottom: 30, step: 0.05, fade: 5, trees },
        });
        assert.equal(report.layers, trees ? 160 : 20);
        result +=
          " · " +
          report.layers +
          " native ." +
          report.ext +
          " layers" +
          (trees ? " with branching supports and pad" : "");
      }
    }
  } else {
    const text =
      header(bed) +
      paths.map((p, i) => gcode(job, i, p)).join("") +
      footer(job);
    assert.ok(text.includes("G1 X") && !/NaN|Infinity/.test(text));
    result += " · simulation only";
  }
  console.log(bed + " · " + result);
}
