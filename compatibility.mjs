// Synthetic jobs for software compatibility checks only. Never send to a printer.
import { inspectFilament, inspectResin } from "./trial-job.mjs";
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
import {
  reportOptions,
  printerReport,
  saveReport,
  fdmEvidence,
} from "./printer-report.mjs";
const { engine, path } = reportOptions(process.argv.slice(2));
const rows = [];
const { version } = JSON.parse(
  await readFile(new URL("./package.json", import.meta.url), "utf8"),
);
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
  const row = {
    printer: bed,
    technology: tech,
    buildVolumeMm: [w, d, h],
    previewLayers: job.count,
    boundsChecked: ["X", "Y", "Z"],
    native: [],
  };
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
    const wrongSettings = {
      bed_shape: settings.bed_shape.slice(1),
      max_print_height: "0x" + h.toString(16),
      nozzle_diameter: list(0.4) + ",0.4",
      single_extruder_multi_material: spec.mmu ? 0 : 1,
      filament_diameter: list(0),
      layer_height: 0.5,
    };
    if (spec.mmu)
      wrongSettings.nozzle_diameter = list(0.4).replace(/0\.4$/, "0.6");
    for (const [key, value] of Object.entries(wrongSettings)) {
      const mismatch = ini.replace(
        new RegExp("^" + key + " = .*$", "m"),
        key + " = " + value,
      );
      assert.notEqual(mismatch, ini);
      assert.throws(
        () => profileFor(bed, mismatch),
        bed + " accepted mismatched " + key,
      );
    }
    row.profileChecks = Object.keys(wrongSettings);
    row.profile = {
      model: spec.models[0],
      tools: spec.tools,
      wrongModelRejected: true,
    };
    if (engine) {
      const { report, bytes } = await sliceNative(engine, ini, {
        project,
        slots: { [o.color]: 1 },
        rates: Array(spec.tools).fill(1200),
      });
      assert.ok(report.grams[0] > 0 && bytes.toString().includes("G1 X"));
      assert.equal(
        inspectFilament(bytes, bed, profileFor(bed, ini), [12, 12, 1]).layers,
        report.layers,
      );
      row.native.push(fdmEvidence("single", report));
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
        row.native.push({
          ...fdmEvidence("pressure", out.report),
          pressureRestored: true,
        });
        result += " · pressure restore";
      }
      if (spec.tools > 1) {
        const parts = Array.from({ length: spec.tools }, (_, i) => ({
          ...o,
          x: (i - (spec.tools - 1) / 2) * 22,
          color: "#11000" + i,
        }));
        const multiJob = {
          project: { ...project, parts },
          slots: Object.fromEntries(parts.map((p, i) => [p.color, i + 1])),
          width: 90,
          rates: Array(spec.tools).fill(1200),
        };
        let positive = ini;
        if (!spec.mmu) {
          // Keep the incomplete synthetic shutdown as a negative control.
          const held = await sliceNative(engine, ini, multiJob);
          assert.throws(
            () => inspectFilament(held.bytes, bed, profileFor(bed, ini)),
            /Job held/,
          );
          row.negativeControl = {
            expected: "upload-held",
            ...fdmEvidence("incomplete-shutdown", held.report),
          };
          assert.equal(row.negativeControl.uploadHolds.length, spec.tools - 1);
          assert.ok(
            row.negativeControl.uploadHolds.every((reason) =>
              /^T\d+ · 200 °C/.test(reason),
            ),
          );
          const shutdown = Array.from(
            { length: spec.tools },
            (_, i) => "M104 T" + i + " S0",
          ).join("\\n");
          positive = ini.replace(
            /^end_gcode = .*$/m,
            "end_gcode = " + shutdown + "\\nM140 S0",
          );
        }
        const multi = await sliceNative(engine, positive, multiJob);
        assert.equal(
          inspectFilament(multi.bytes, bed, profileFor(bed, positive), [
            12 + 22 * (spec.tools - 1),
            12,
            1,
          ]).tools.length,
          spec.tools,
        );
        const text = multi.bytes.toString();
        assert.equal(
          text.match(/^; extruder_offset = (.*)$/m)?.[1],
          list("0x0"),
          "Expected one exported offset per tool",
        );
        for (let i = 0; i < spec.tools; i++)
          assert.match(text, new RegExp("^T" + i + "\\b", "m"));
        assert.ok(multi.report.purge > 0);
        row.native.push({
          ...fdmEvidence("multi", multi.report),
          toolsChecked: spec.tools,
        });
        result +=
          " · " + spec.tools + " tools · " + multi.report.changes + " changes";
      }
    } else result += " · profile validation only";
  } else if (tech === "Resin") {
    assert.equal(
      exposure({ bottom: 20, normal: 2, base: 4 }, job.count).totalSeconds,
      112,
    );
    row.exposureSeconds = 112;
    result += " · resin contours and timing";
    if (engine && slaMachines[bed]) {
      for (const trees of [false, true]) {
        const settings = {
          normal: 2.5,
          bottom: 30,
          step: 0.05,
          fade: 5,
          trees,
        };
        const { report, bytes } = await sliceResin(engine, {
          project: { ...project, parts: [{ ...o, d: 8 }] },
          settings,
        });
        assert.equal(
          (
            await inspectResin(
              bytes,
              { printer: bed, nominalMm: [12, 8, 1] },
              settings,
            )
          ).layers,
          report.layers,
        );
        assert.equal(report.layers, trees ? 160 : 20);
        row.native.push({
          kind: trees ? "supports" : "plain",
          format: report.ext,
          layers: report.layers,
          maskSizeMm: report.islands.maskSizeMm,
          islandCandidates: report.islands.count,
          blankLayers: report.islands.blank,
        });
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
  rows.push(row);
  console.log(bed + " · " + result);
}
const report = printerReport(version, engine, rows);
if (path) await saveReport(path, report);
console.log(
  report.nativeProfiles +
    " native profiles · " +
    rows.length +
    " software checks · no hardware tests",
);
