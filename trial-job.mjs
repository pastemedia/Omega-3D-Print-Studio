import assert from "node:assert/strict";
import { profileFor, checkLayerHeights, toolOffsets } from "./driver.mjs";
import { reviewPaths } from "./path-review.mjs";
import { reviewResin, resinPlan } from "./resin.mjs";
import { part } from "./model.mjs";

export function inspectFilament(bytes, printer, conf, expectedMm) {
  assert(!bytes.includes(0), "Expected text G-code");
  const text = new TextDecoder("utf8", { fatal: true })
    .decode(bytes)
    .replace(/\r\n?/g, "\n");
  const marker = "; prusaslicer_config = ";
  const begin = text.indexOf(marker + "begin\n");
  const end = text.indexOf(marker + "end");
  assert(
    begin > 0 &&
      end > begin &&
      begin === text.lastIndexOf(marker + "begin") &&
      end === text.lastIndexOf(marker + "end") &&
      text.slice(end).trim() === marker + "end",
    "Missing or ambiguous PrusaSlicer configuration",
  );
  const block = text.slice(begin + (marker + "begin\n").length, end);
  assert(
    block.length <= 3000000 &&
      block.split("\n").every((line) => !line.trim() || line.startsWith("; ")),
    "Invalid configuration comments",
  );
  const embedded = profileFor(printer, block.replace(/^; /gm, ""));
  assert.deepEqual(
    toolOffsets(embedded),
    toolOffsets(conf),
    "Extruder offsets mismatch",
  );
  for (const key of ["printer_model", "start_gcode", "end_gcode"])
    assert.equal(
      embedded[key] === conf[key],
      true,
      "Profile mismatch for " + key,
    );
  assert.equal(
    Number(embedded.layer_height),
    Number(conf.layer_height),
    "Layer height mismatch",
  );
  if (conf.first_layer_height !== undefined) {
    const first = (c) =>
      c.first_layer_height?.endsWith("%")
        ? (Number(c.first_layer_height.slice(0, -1)) * Number(c.layer_height)) /
          100
        : Number(c.first_layer_height);
    assert(
      Math.abs(first(embedded) - first(conf)) < 1e-9,
      "First layer height mismatch",
    );
  }
  for (const key of ["nozzle_diameter", "filament_diameter"]) {
    if (conf[key] === undefined) continue;
    const a = conf[key].split(",").map(Number);
    const b = embedded[key]?.split(",").map(Number);
    assert(
      b &&
        b.every((n, i) => n === (a[i] ?? a[0])) &&
        a.every((n, i) => n === (b[i] ?? b[0])),
      "Profile mismatch for " + key,
    );
  }
  const tools = new Set();
  const { summary, warnings } = reviewPaths(text, printer, null, embedded, {
    deposit(s) {
      tools.add(s.tool + 1);
    },
  });
  assert(
    !summary.uploadBlocks.length,
    "Job held: " + summary.uploadBlocks.join(" · "),
  );
  checkLayerHeights(embedded, [...tools]);
  checkLayerHeights(conf, [...tools]);
  const modelBounds = summary.modelBounds;
  if (expectedMm !== undefined) {
    assert(
      Array.isArray(expectedMm) &&
        expectedMm.length === 3 &&
        expectedMm.every((n) => Number.isFinite(n) && n > 0),
      "Invalid expected path dimensions",
    );
    assert(modelBounds, "Missing model feature annotations or extrusion width");
    const allowance = [
      modelBounds.widestMm,
      modelBounds.widestMm,
      Number(conf.layer_height),
    ];
    for (const [i, actual] of modelBounds.sizeMm.entries()) {
      assert(
        Math.abs(actual - expectedMm[i]) <= allowance[i] + 0.001,
        "Model path " +
          "XYZ"[i] +
          " mismatch. Expected " +
          expectedMm[i] +
          " mm, found " +
          actual.toFixed(3) +
          " mm.",
      );
    }
  }
  return { layers: summary.layers, tools: [...tools], warnings, modelBounds };
}
export async function inspectResin(bytes, plan, settings) {
  // The reference box supplies only the expected Z extent and screen settings.
  // The real archive masks are read from bytes, never generated from this box.
  const size = plan.expectedPathMm ?? plan.nominalMm;
  assert(
    Array.isArray(size) &&
      size.length === 3 &&
      size.every((n) => Number.isFinite(n) && n > 0),
    "Invalid expected mask dimensions",
  );
  const height = settings.modelHeightMm ?? size[2];
  assert(Number.isFinite(height) && height > 0, "Invalid model height");
  const expected = resinPlan({
    project: {
      version: 1,
      bed: plan.printer,
      parts: [{ ...part("Box"), w: 10, d: 10, h: height }],
    },
    settings,
  });
  const result = await reviewResin(bytes, expected);
  assert(!result.islands.blank, "Blank resin layers");
  assert(!result.islands.count, "Unresolved resin island candidates");
  const { maskSizeMm } = result.islands;
  assert(maskSizeMm, "Missing exposed model masks");
  const pitch = expected.spec.width / 2560;
  for (const [axis, observed] of maskSizeMm.entries()) {
    assert(
      Math.abs(observed - size[axis]) <= 2 * pitch + 1e-9,
      "Resin mask " +
        "XY"[axis] +
        " mismatch. Expected " +
        size[axis] +
        " mm, found " +
        observed.toFixed(3) +
        " mm.",
    );
  }
  return {
    layers: result.layers,
    pixels: result.pixels,
    format: result.ext,
    maskSizeMm,
  };
}
