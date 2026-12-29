// Offline dimensional comparison for a single untransformed scan. Never sends a job.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { reviewPaths } from "./path-review.mjs";
import { evaluate } from "./trial.mjs";

function xyz(v) {
  assert.ok(
    Array.isArray(v) &&
      v.length === 3 &&
      v.every((x) => Number.isFinite(x) && x > 0),
    "Expected positive XYZ dimensions in mm.",
  );
  return v;
}
function delta(a, b) {
  return a.map((v, i) => v - b[i]);
}

export function scanAccuracy(project, stl, gcode, plan, runs = []) {
  const original = xyz(plan.nominalMm);
  assert.equal(project.parts.length, 1, "Use a single exported scan.");
  const [part] = project.parts;
  assert.ok(
    part.kind === "Solid" &&
      part.faces &&
      !part.pitch &&
      !part.roll &&
      !part.angle &&
      !part.z,
    "Use the original upright scan.",
  );
  const scan = xyz([part.w, part.d, part.h]);
  const count = stl.readUInt32LE(80);
  assert.ok(
    count > 0 &&
      count * 3 === part.faces.length &&
      stl.length === 84 + 50 * count,
    "STL triangle count mismatch.",
  );
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++)
    for (let j = 0; j < 9; j++) {
      const v = stl.readFloatLE(96 + 50 * i + 4 * j),
        axis = j % 3;
      low[axis] = Math.min(low[axis], v);
      high[axis] = Math.max(high[axis], v);
    }
  const exported = xyz(delta(high, low));
  assert.ok(
    delta(exported, scan).every((d) => Math.abs(d) < 0.01),
    "STL spans differ from project.",
  );
  const paths = reviewPaths(gcode.toString(), plan.printer, null, {
    nozzle_diameter: plan.nozzleDiameter,
  });
  const toolpath = xyz(paths.summary.modelBounds?.sizeMm);
  for (let i = 1; i <= paths.summary.layers; i++) {
    const layer = paths.layer(i);
    assert.ok(layer.segments.length && layer.z !== null, "Empty slice " + i);
  }
  const digest = createHash("sha256").update(gcode).digest("hex");
  assert.ok(Array.isArray(runs), "Expected an array of physical trials.");
  let physical = null;
  if (runs.length) {
    assert.ok(
      plan.source === "measured" &&
        plan.technology === "FDM" &&
        Number.isInteger(plan.repeats) &&
        plan.repeats >= 1 &&
        [plan.toleranceMm, plan.maxSpreadMm].every(
          (x) => Number.isFinite(x) && x >= 0,
        ),
      "Provide physical references and tolerance criteria.",
    );
    assert.ok(
      runs.every((r) => r.jobSha256 === digest),
      "Physical runs must reference this G-code.",
    );
    physical = {
      assessment: evaluate(plan, runs),
      attempts: runs.map((r) => ({
        ...r,
        ...(r.completed
          ? {
              printMinusScan: delta(r.measuredMm, scan),
              printMinusPath: delta(r.measuredMm, toolpath),
              printMinusOriginal: delta(r.measuredMm, original),
            }
          : {}),
      })),
    };
  }
  return {
    units: "mm",
    axes: "XYZ",
    source: plan.source,
    printer: plan.printer,
    jobSha256: digest,
    original,
    scan,
    exported,
    toolpath,
    layers: paths.summary.layers,
    triangles: count,
    scanMinusOriginal: delta(scan, original),
    stlMinusScan: delta(exported, scan),
    pathMinusScan: delta(toolpath, scan),
    warnings: paths.warnings,
    physical,
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const load = (name) => readFile(join(process.argv[2], name));
  const [project, stl, job, plan, runs] = await Promise.all(
    ["Scan.omega3d", "Scan.stl", "Scan.gcode", "plan.json", "runs.json"].map(
      load,
    ),
  );
  console.log(
    JSON.stringify(
      scanAccuracy(
        JSON.parse(project),
        stl,
        job,
        JSON.parse(plan),
        JSON.parse(runs),
      ),
      null,
      2,
    ),
  );
}
