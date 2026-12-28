// Offline bookkeeping only. No printer connection or execution of job files.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, writeFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { verifyFixtures } from "./fixture-policy.mjs";
import { inspectFilament, inspectResin } from "./trial-job.mjs";
import { profileFor } from "./driver.mjs";

async function hash(path) {
  const meta = await stat(path);
  assert(meta.isFile() && meta.size > 0, "Expected a nonempty file: " + path);
  const h = createHash("sha256");
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest("hex").toUpperCase();
}
const json = async (path) =>
  JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
const save = (path, obj) =>
  writeFile(path, JSON.stringify(obj, null, 2) + "\n", { flag: "wx" });
function labels(obj, keys) {
  for (const key of keys)
    assert(typeof obj[key] === "string" && obj[key].trim(), "Missing " + key);
}
function xyz(values, key) {
  assert(
    Array.isArray(values) &&
      values.length === 3 &&
      values.every((n) => Number.isFinite(n) && n > 0),
    "Invalid " + key + " XYZ measurements",
  );
}
function measurementBound(plan) {
  if (!Object.hasOwn(plan, "measurementBoundMm")) return 0;
  const bound = plan.measurementBoundMm;
  assert(
    Number.isFinite(bound) && bound > 0 && bound < Math.min(...plan.nominalMm),
    "Invalid measurementBoundMm",
  );
  return bound;
}
function interval(value, margin) {
  return value === null ? null : [Math.max(0, value - margin), value + margin];
}
function difference([low, high], [refLow, refHigh]) {
  return [low - refHigh, high - refLow];
}
export function evaluate(plan, runs, allowEmpty = false) {
  const bound = measurementBound(plan);
  assert(
    Array.isArray(runs) &&
      (allowEmpty || runs.length > 0) &&
      runs.length <= plan.repeats,
    "Record each planned attempt",
  );
  const ids = new Set();
  const measured = [];
  const issues = runs.length < plan.repeats ? ["Trial stopped early"] : [];
  const observed = plan.technology === "FDM" ? "heatersOff" : "exposureStopped";
  for (const run of runs) {
    labels(run, ["id", "operator", "notes"]);
    const id = run.id.trim().toLowerCase();
    assert(!ids.has(id), "Duplicate trial ID");
    ids.add(id);
    for (const field of ["completed", observed]) {
      assert(typeof run[field] === "boolean", "Missing observation: " + field);
      if (!run[field]) issues.push(run.id + " failed " + field);
    }
    if (!run.completed) continue;
    xyz(run.measuredMm, "actual");
    measured.push(run.measuredMm);
  }
  const axes = plan.nominalMm.map((nominal, i) => {
    const values = measured.map((v) => v[i]);
    const errors = values.map((v) => Math.abs(v - nominal));
    const maxErrorMm = values.length ? Math.max(...errors) : null;
    const spreadMm =
      values.length > 1 ? Math.max(...values) - Math.min(...values) : null;
    const axis = "XYZ"[i];
    const errorRangeMm = interval(maxErrorMm, bound);
    const spreadRangeMm = interval(spreadMm, 2 * bound);
    for (const [range, limit, label] of [
      [errorRangeMm, plan.toleranceMm, "tolerance"],
      [spreadRangeMm, plan.maxSpreadMm, "repeatability limit"],
    ]) {
      if (!range) continue;
      if (range[0] > limit + 1e-9) issues.push(axis + " exceeds " + label);
      else if (range[1] > limit + 1e-9)
        issues.push(axis + " inconclusive at " + label);
    }
    return {
      axis,
      maxErrorMm,
      spreadMm,
      ...(bound ? { errorRangeMm, spreadRangeMm } : {}),
    };
  });
  return {
    outcome: issues.length ? "outside-criteria" : "within-criteria",
    axes,
    issues,
  };
}
export async function trial(action, candidate, folder) {
  assert(["prepare", "review"].includes(action), "Use prepare or review");
  const file = (name) => join(folder, name);
  const release = (name) => join(candidate, name);
  const acceptance = await json(release("acceptance.json"));
  const version = (await json(new URL("./package.json", import.meta.url)))
    .version;
  assert(
    acceptance.schema === 3 && acceptance.version === version,
    "Wrong candidate version",
  );
  assert.equal(
    await hash(release("payload.json")),
    acceptance.payloadSha256,
    "Payload inventory changed",
  );
  const report = await json(release("printer-checks.json"));
  assert(
    report.host === "win32" &&
      report.version === version &&
      report.schema === 1 &&
      report.nativeProfiles === 6,
    "Expected Windows printer checks",
  );
  assert.equal(
    await hash(release("printer-checks.json")),
    acceptance.printerReportSha256,
    "Printer checks changed",
  );
  verifyFixtures(report.printers);
  const planSha256 = await hash(file("plan.json"));
  const plan = await json(file("plan.json"));
  labels(plan, ["printer", "machineId", "firmware", "material", "instrument"]);
  const row = report.printers.find(
    (p) => p.printer === plan.printer && p.level === "native-slice",
  );
  assert(row, "Choose a native printer configuration");
  xyz(plan.nominalMm, "nominal");
  assert(
    plan.nominalMm.every((v, i) => v <= row.buildVolumeMm[i]),
    "Nominal dimensions exceed build volume",
  );
  assert(
    Number.isInteger(plan.repeats) && plan.repeats >= 2 && plan.repeats <= 1000,
    "Plan 2 to 1000 repeats",
  );
  for (const key of ["toleranceMm", "maxSpreadMm"])
    assert(
      Number.isFinite(plan[key]) &&
        plan[key] > 0 &&
        plan[key] < Math.min(...plan.nominalMm),
      "Invalid " + key,
    );
  measurementBound(plan);
  const fdm = row.technology === "FDM";
  const profile = file(fdm ? "profile.ini" : "settings.json");
  const job = file("job." + (fdm ? "gcode" : row.native[0].format));
  assert((await stat(profile)).size <= 2000000, "Profile too large");
  const profileSha256 = await hash(profile);
  let config;
  if (fdm) {
    const ini = await readFile(profile, "utf8");
    assert(
      !/Incomplete synthetic configuration/i.test(ini),
      "Synthetic fixture",
    );
    config = profileFor(plan.printer, ini);
    assert.notEqual(
      profileSha256,
      await hash(new URL("./fixture.ini", import.meta.url)),
      "Synthetic fixture",
    );
  } else {
    const settings = await json(profile);
    config = settings;
    assert.equal(settings.printer, plan.printer, "Resin settings mismatch");
    for (const key of ["normal", "bottom", "step"])
      assert(
        Number.isFinite(settings[key]) && settings[key] > 0,
        "Missing resin " + key,
      );
  }
  assert(
    (await stat(job)).size <= (fdm ? 192e6 : 256e6),
    "Job exceeds review size limit",
  );
  const bytes = await readFile(job);
  const jobSha256 = createHash("sha256")
    .update(bytes)
    .digest("hex")
    .toUpperCase();
  const baseline =
    action === "review" ? await json(file("baseline.json")) : null;
  if (baseline)
    assert(
      baseline.jobSha256 === jobSha256 &&
        baseline.profileSha256 === profileSha256,
      "Settings or job changed",
    );
  const inspection = fdm
    ? inspectFilament(
        bytes,
        plan.printer,
        config,
        plan.expectedPathMm ?? plan.nominalMm,
      )
    : await inspectResin(bytes, plan, config);
  assert.equal(
    await hash(profile),
    profileSha256,
    "Settings changed during inspection",
  );
  let referenceJobSha256;
  if (Object.hasOwn(plan, "reference")) {
    labels(plan.reference, ["slicer", "version", "conditions", "specimen"]);
    referenceJobSha256 = await hash(file("reference.job"));
    assert.notEqual(referenceJobSha256, jobSha256, "Identical print files");
  }
  const evidence = {
    ...(referenceJobSha256 ? { referenceJobSha256 } : {}),
    schema: 4,
    inspection,
    version,
    printer: plan.printer,
    technology: row.technology,
    acceptanceSha256: await hash(release("acceptance.json")),
    installerSha256: acceptance.files.installer.sha256,
    planSha256,
    profileSha256,
    jobSha256,
  };
  assert.match(evidence.installerSha256, /^[A-F0-9]{64}$/);
  assert.equal(
    await hash(file("plan.json")),
    planSha256,
    "Plan changed during review",
  );
  if (action === "prepare") {
    await save(file("baseline.json"), evidence);
    return "Trial baseline recorded. No job was sent or certified.";
  }
  assert(
    isDeepStrictEqual(evidence, baseline),
    "Candidate, plan, settings or print file changed",
  );
  const runsSha256 = await hash(file("runs.json"));
  const runs = await json(file("runs.json"));
  const result = evaluate(
    { ...plan, technology: row.technology },
    runs,
    Boolean(referenceJobSha256),
  );
  assert.equal(
    await hash(file("runs.json")),
    runsSha256,
    "Observations changed during review",
  );
  let comparison;
  if (referenceJobSha256) {
    const observations = file("reference-runs.json");
    const runsHash = await hash(observations);
    const other = await json(observations);
    assert(runs.length || other?.length, "Record at least one attempt");
    const reference = evaluate(
      { ...plan, technology: row.technology },
      other,
      true,
    );
    assert.equal(
      await hash(observations),
      runsHash,
      "Reference observations changed",
    );
    const ids = new Set(runs.map((run) => run.id.trim().toLowerCase()));
    assert(
      other.every((run) => !ids.has(run.id.trim().toLowerCase())),
      "Reused attempt ID",
    );
    const complete = [runs, other].every(
      (group) =>
        group.length === plan.repeats &&
        group.every(
          (run) =>
            run.completed && (fdm ? run.heatersOff : run.exposureStopped),
        ),
    );
    comparison = {
      scope:
        "Operator-reported conditions. Reference file hashed only. Positive deltas mean larger Omega errors or spread.",
      reference: { ...reference, runs: other, runsSha256: runsHash },
      deltaMm: complete
        ? result.axes.map(
            (
              { axis, maxErrorMm, spreadMm, errorRangeMm, spreadRangeMm },
              i,
            ) => ({
              axis,
              maxError: maxErrorMm - reference.axes[i].maxErrorMm,
              spread: spreadMm - reference.axes[i].spreadMm,
              ...(errorRangeMm
                ? {
                    maxErrorRange: difference(
                      errorRangeMm,
                      reference.axes[i].errorRangeMm,
                    ),
                    spreadRange: difference(
                      spreadRangeMm,
                      reference.axes[i].spreadRangeMm,
                    ),
                  }
                : {}),
            }),
          )
        : null,
    };
  }
  const outcome =
    comparison?.reference.outcome === "outside-criteria"
      ? "outside-criteria"
      : result.outcome;
  await save(file("review.json"), {
    ...(comparison ? { comparison, omegaOutcome: result.outcome } : {}),
    ...evidence,
    scope: "Operator observations only. No automatic hardware qualification.",
    reviewedUtc: new Date().toISOString(),
    runsSha256,
    plan,
    runs,
    ...result,
    outcome,
    issues: comparison
      ? [
          ...result.issues,
          ...comparison.reference.issues.map((issue) => "Reference " + issue),
        ]
      : result.issues,
  });
  return outcome;
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const status = await trial(...process.argv.slice(2));
    console.log(status);
    if (status === "outside-criteria") process.exitCode = 2;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
