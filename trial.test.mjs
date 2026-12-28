import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { evaluate, trial } from "./trial.mjs";

const plan = {
  printer: "Prusa SL1",
  machineId: "test",
  firmware: "simulated",
  material: "test",
  instrument: "synthetic",
  repeats: 2,
  nominalMm: [20, 20, 20],
  toleranceMm: 0.2,
  maxSpreadMm: 0.1,
};
const run = {
  operator: "test",
  notes: "simulated",
  exposureStopped: true,
  completed: true,
  measuredMm: [20, 20, 20],
};
const runs = [
  { ...run, id: "a" },
  { ...run, id: "b", measuredMm: [20.1, 20, 20] },
];
const check = (r) => evaluate({ ...plan, technology: "Resin" }, r);
test("equality at decimal spread limit passes", () =>
  assert.equal(check(runs).outcome, "within-criteria"));
test("spread is checked independently of absolute error", () =>
  assert.deepEqual(
    check([runs[0], { ...runs[1], measuredMm: [20.2, 20, 20] }]).issues,
    ["X exceeds repeatability limit"],
  ));
test("consistent bias fails accuracy", () =>
  assert.deepEqual(
    check(runs.map((r) => ({ ...r, measuredMm: [19, 20, 20] }))).issues,
    ["X exceeds tolerance"],
  ));
test("aborted print preserves shutdown failure without fabricated dimensions", () => {
  const r = check([
    { ...runs[0], completed: false, exposureStopped: false, measuredMm: null },
  ]);
  assert.equal(r.issues.length, 3);
  assert.equal(r.axes[0].maxErrorMm, null);
});
for (const [key, value] of [
  ["id", " A "],
  ["completed", "yes"],
  ["exposureStopped", null],
  ["measuredMm", [20, 20]],
  ["measuredMm", [20, Infinity, 20]],
  ["operator", " "],
])
  test("invalid observation " + key + " " + value, () =>
    assert.throws(() => check([runs[0], { ...runs[1], [key]: value }])),
  );
test("FDM requires separate heater observation", () => {
  assert.throws(
    () => evaluate({ ...plan, technology: "FDM" }, runs),
    /heatersOff/,
  );
  assert.equal(
    evaluate(
      { ...plan, technology: "FDM" },
      runs.map((r) => ({ ...r, heatersOff: true })),
    ).outcome,
    "within-criteria",
  );
});
import { crc32, deflateSync } from "node:zlib";
import { zipSync, strToU8 } from "fflate";
import { resinPlan } from "./resin.mjs";
import { part } from "./model.mjs";
import { inspectFilament } from "./trial-job.mjs";
import { profileFor } from "./driver.mjs";
const settings = {
  printer: plan.printer,
  normal: 2,
  bottom: 25,
  step: 0.1,
  fade: 0,
  trees: false,
  modelHeightMm: 1,
};
function chunk(tag, data) {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length);
  b.write(tag, 4);
  data.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4);
  return b;
}
function sampleArchive() {
  const { ini } = resinPlan({
    project: {
      version: 1,
      bed: plan.printer,
      parts: [{ ...part("Box"), w: 10, d: 10, h: 1 }],
    },
    settings,
  });
  const meta = {
    printerModel: "SL1",
    jobDir: "plate",
    expTime: 2,
    expTimeFirst: 25,
    numFade: 0,
    layerHeight: 0.1,
    numFast: 10,
    numSlow: 0,
    usedMaterial: 0.1,
    printTime: 40,
  };
  const files = {
    "config.ini": strToU8(
      Object.entries(meta)
        .map(([k, v]) => k + " = " + v)
        .join("\n"),
    ),
    "config.json": strToU8(JSON.stringify(meta)),
    "prusaslicer.ini": strToU8(ini),
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1440);
  header.writeUInt32BE(2560, 4);
  header[8] = 8;
  const pixels = Buffer.alloc(1441 * 2560);
  for (let i = 1000; i < 1423; i++)
    pixels.fill(255, i * 1441 + 450, i * 1441 + 873);
  const png = Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  for (let i = 0; i < 10; i++) files["plate0000" + i + ".png"] = png;
  return zipSync(files);
}
const archive = sampleArchive();
const ini = [
  "printer_model = XL2",
  "max_print_height = 360",
  "bed_shape = 0x0,360x0,360x360,0x360",
  "layer_height = 0.2",
  "nozzle_diameter = 0.4,0.4",
  "start_gcode = ; simulated",
  "end_gcode = ; simulated",
].join("\n");
const program = [
  "; synthetic test only",
  "M104 S215",
  "G90",
  "M83",
  ";LAYER_CHANGE",
  "G1 X10 Y10 Z0.2 F600",
  ";TYPE:External perimeter",
  "G1 X12 E1",
  "M104 S0",
  "; prusaslicer_config = begin",
  ...ini.split("\n").map((l) => "; " + l),
  "; prusaslicer_config = end",
].join("\n");

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "omega-evidence-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = (n) => join(dir, n);
  const save = (n, v) => writeFile(path(n), JSON.stringify(v));
  const version = JSON.parse(await readFile("package.json")).version;
  const report = {
    ...JSON.parse(await readFile("docs/printer-checks-1.56.0.json")),
    host: "win32",
    version,
  };
  await save("printer-checks.json", report);
  await save("payload.json", { version });
  await save("acceptance.json", {
    version,
    schema: 3,
    payloadSha256: createHash("sha256")
      .update(JSON.stringify({ version }))
      .digest("hex")
      .toUpperCase(),
    files: { installer: { sha256: "A".repeat(64) } },
    printerReportSha256: createHash("sha256")
      .update(JSON.stringify(report))
      .digest("hex")
      .toUpperCase(),
  });
  await save("plan.json", plan);
  await save("settings.json", settings);
  await writeFile(path("job.sl1"), archive);
  await save("runs.json", runs);
  return { path, save, perform: (action) => trial(action, dir, dir) };
}
test("preserves baseline and review, rejects overwrite", async (t) => {
  const { perform } = await setup(t);
  await perform("prepare");
  await assert.rejects(perform("prepare"), { code: "EEXIST" });
  assert.equal(await perform("review"), "within-criteria");
  await assert.rejects(perform("review"), { code: "EEXIST" });
});
for (const name of [
  "job.sl1",
  "settings.json",
  "acceptance.json",
  "payload.json",
  "plan.json",
  "printer-checks.json",
])
  test("detect change to " + name, async (t) => {
    const { perform, path } = await setup(t);
    await perform("prepare");
    await appendFile(path(name), " ");
    await assert.rejects(perform("review"), /changed/);
  });
test("incomplete run is saved outside criteria", async (t) => {
  const { perform, path, save } = await setup(t);
  await perform("prepare");
  await save("runs.json", [runs[0]]);
  assert.equal(await perform("review"), "outside-criteria");
  assert.equal(JSON.parse(await readFile(path("review.json"))).runs.length, 1);
});
test("simulation and contour presets cannot be promoted", async (t) => {
  const { perform, save } = await setup(t);
  for (const printer of ["Mars 5 Ultra", "Kobra S1"]) {
    await save("plan.json", { ...plan, printer });
    await assert.rejects(perform("prepare"), /native printer/);
  }
});
test("do not accept repository test config as physical FDM evidence", async (t) => {
  const { perform, path, save } = await setup(t);
  await save("plan.json", { ...plan, printer: "Prusa XL 2T" });
  await writeFile(path("profile.ini"), await readFile("fixture.ini"));
  await assert.rejects(perform("prepare"), /Synthetic/);
});

test("FDM record links the job and reports a failed shutdown", async (t) => {
  const { perform, path, save } = await setup(t);
  await save("plan.json", {
    ...plan,
    printer: "Prusa XL 2T",
    expectedPathMm: [2.4, 0.4, 0.2],
  });
  await writeFile(path("profile.ini"), ini);
  await writeFile(path("job.gcode"), program);
  await perform("prepare");
  await save(
    "runs.json",
    runs.map((r, i) => ({ ...r, heatersOff: i === 0 })),
  );
  assert.equal(await perform("review"), "outside-criteria");
  const review = JSON.parse(await readFile(path("review.json")));
  assert.deepEqual(review.issues, ["b failed heatersOff"]);
  assert.equal(review.technology, "FDM");
});
for (const [name, text, reason] of [
  ["placeholder", "; only a comment", /configuration/],
  ["wrong model", program.replace("XL2", "XL5"), /Printer ID/],
  [
    "wrong tool diameter",
    program.replace("0.4,0.4", "0.4,0.6"),
    /nozzle_diameter/,
  ],
  ["heater left on", program.replace("M104 S0", "M104 S180"), /Job held/],
  ["empty motion", program.replace("G1 X12 E1", "G1 X12"), /extrusion/],
  [
    "duplicate footer",
    program + "\n; prusaslicer_config = end",
    /configuration/,
  ],
])
  test("FDM trial refuses " + name, () =>
    assert.throws(
      () =>
        inspectFilament(
          Buffer.from(text),
          "Prusa XL 2T",
          profileFor("Prusa XL 2T", ini),
        ),
      reason,
    ),
  );
for (const [name, patch] of [
  ["exposure", { normal: 3 }],
  ["height", { modelHeightMm: 2 }],
  ["supports", { trees: true }],
  ["fade", { fade: 3 }],
])
  test("resin trial refuses mismatched " + name, async (t) => {
    const { perform, save } = await setup(t);
    await save("settings.json", { ...settings, ...patch });
    await assert.rejects(perform("prepare"), /mismatch|layer count/);
  });
test("resin placeholder cannot create a baseline", async (t) => {
  const { perform, path } = await setup(t);
  await writeFile(path("job.sl1"), "placeholder");
  await assert.rejects(perform("prepare"));
  await assert.rejects(readFile(path("baseline.json")), { code: "ENOENT" });
});
test("first layer percentages compare as effective millimetres", () => {
  const conf = profileFor("Prusa XL 2T", ini + "\nfirst_layer_height = 100%");
  const text = program.replace(
    "; layer_height = 0.2",
    "; layer_height = 0.2\n; first_layer_height = 0.2",
  );
  assert.equal(
    inspectFilament(Buffer.from(text), "Prusa XL 2T", conf).layers,
    1,
  );
  assert.throws(
    () =>
      inspectFilament(Buffer.from(text), "Prusa XL 2T", {
        ...conf,
        first_layer_height: "110%",
      }),
    /First layer height mismatch/,
  );
});

const measure = (s, expected) =>
  inspectFilament(
    Buffer.from(s),
    "Prusa XL 2T",
    profileFor("Prusa XL 2T", ini),
    expected,
  );
for (const [axis, expected] of [
  ["X", [20, 0.4, 0.2]],
  ["Y", [2.4, 20, 0.2]],
  ["Z", [2.4, 0.4, 20]],
])
  test("reject wrong model extent on " + axis, () => {
    assert.throws(
      () => measure(program, expected),
      new RegExp("Model path " + axis + " mismatch"),
    );
  });
test("exclude supports, skirts, travel, purge and end lift from size", () => {
  const varied = program.replace(
    "M104 S0",
    [
      ";TYPE:Skirt/Brim",
      "G1 X30 E1",
      ";TYPE:Support material",
      "G1 X40 E1",
      ";TYPE:Wipe tower",
      "G1 X60 E1",
      "G1 Z40",
      "M104 S0",
    ].join("\n"),
  );
  const size = measure(varied, [2.4, 0.4, 0.2]).modelBounds.sizeMm;
  assert.deepEqual(
    size.map((n) => +n.toFixed(3)),
    [2.4, 0.4, 0.2],
  );
});
test("include circular extrema and declared width", () => {
  const circle = program.replace(
    "G1 X12 E1",
    ";WIDTH:0.6\nG2 X10 Y10 I5 J0 E1",
  );
  const result = measure(circle, [10.6, 10.6, 0.2]);
  assert.deepEqual(
    result.modelBounds.sizeMm.map((n) => +n.toFixed(3)),
    [10.6, 10.6, 0.2],
  );
});
test("reject missing model roles when a size is required", () => {
  assert.throws(
    () =>
      measure(
        program.replace(";TYPE:External perimeter", ";TYPE:Support material"),
        [2.4, 0.4, 0.2],
      ),
    /Missing model/,
  );
});
test("a trial cannot silently accept a different size with the same profile", async (t) => {
  const { perform, path, save } = await setup(t);
  await save("plan.json", { ...plan, printer: "Prusa XL 2T" });
  await writeFile(path("profile.ini"), ini);
  await writeFile(path("job.gcode"), program);
  await assert.rejects(perform("prepare"), /Model path X mismatch/);
  await assert.rejects(readFile(path("baseline.json")), { code: "ENOENT" });
});
for (const [axis, nominalMm] of [
  ["X", [15, 20, 20]],
  ["Y", [20, 15, 20]],
])
  test("wrong resin " + axis + " fails before baseline creation", async (t) => {
    const { perform, path, save } = await setup(t);
    await save("plan.json", { ...plan, nominalMm });
    await assert.rejects(
      perform("prepare"),
      new RegExp("Resin mask " + axis + " mismatch"),
    );
    await assert.rejects(readFile(path("baseline.json")), { code: "ENOENT" });
  });
test("resin trial stores actual mask span separately from measurement dimensions", async (t) => {
  const { perform, path, save } = await setup(t);
  await save("plan.json", {
    ...plan,
    nominalMm: [10, 12, 20],
    expectedPathMm: [20, 20, 1],
  });
  await perform("prepare");
  const baseline = JSON.parse(await readFile(path("baseline.json")));
  assert.equal(baseline.inspection.maskSizeMm.length, 2);
  for (const span of baseline.inspection.maskSizeMm)
    assert.ok(Math.abs(span - 19.98675) < 1e-9);
});

async function paired(t, settings = {}) {
  const context = await setup(t);
  await context.save("plan.json", {
    ...plan,
    ...settings,
    reference: {
      slicer: "Synthetic",
      version: "1",
      conditions: "matched simulation",
      specimen: "cube",
    },
  });
  await writeFile(context.path("reference.job"), "synthetic job");
  await context.perform("prepare");
  return context;
}
const otherRuns = runs.map((r, i) => ({
  ...r,
  id: "ref" + i,
  measuredMm: [20, 20, 20],
}));
test("compares max error and spread in Omega minus reference order", async (t) => {
  const { save, path, perform } = await paired(t);
  await save("reference-runs.json", otherRuns);
  assert.equal(await perform("review"), "within-criteria");
  const { comparison } = JSON.parse(await readFile(path("review.json")));
  assert.ok(Math.abs(comparison.deltaMm[0].maxError - 0.1) < 1e-9);
  assert.ok(Math.abs(comparison.deltaMm[0].spread - 0.1) < 1e-9);
  assert.equal(comparison.deltaMm[2].maxError, 0);
});
test("reject changed reference job and reused attempts", async (t) => {
  const { path, save, perform } = await paired(t);
  await save("reference-runs.json", runs);
  await assert.rejects(perform("review"), /Reused/);
  await appendFile(path("reference.job"), "changed");
  await assert.rejects(perform("review"), /changed/);
});
for (const [label, group] of [
  ["unstarted", []],
  ["partial", otherRuns.slice(1)],
  ["unsafe", otherRuns.map((r) => ({ ...r, exposureStopped: false }))],
  ["aborted", otherRuns.map((r) => ({ ...r, completed: false }))],
]) {
  test("withhold comparison for " + label + " reference", async (t) => {
    const { path, save, perform } = await paired(t);
    await save("reference-runs.json", group);
    assert.equal(await perform("review"), "outside-criteria");
    const review = JSON.parse(await readFile(path("review.json")));
    assert.equal(review.omegaOutcome, "within-criteria");
    assert.equal(review.comparison.deltaMm, null);
    assert.match(review.issues[0], /^Reference/);
  });
}
test("FDM retains dimensional differences outside tolerance and checks both shutdowns", async (t) => {
  const { path, save, perform } = await setup(t);
  await save("plan.json", {
    ...plan,
    printer: "Prusa XL 2T",
    expectedPathMm: [2.4, 0.4, 0.2],
    reference: {
      slicer: "Synthetic",
      version: "1",
      conditions: "matched simulation",
      specimen: "cube",
    },
  });
  await writeFile(path("profile.ini"), ini);
  await writeFile(path("job.gcode"), program);
  await writeFile(path("reference.job"), program);
  await assert.rejects(perform("prepare"), /Identical/);
  await writeFile(path("reference.job"), "synthetic reference");
  await perform("prepare");
  await save(
    "runs.json",
    runs.map((r) => ({ ...r, heatersOff: true })),
  );
  await save("reference-runs.json", otherRuns);
  await assert.rejects(perform("review"), /heatersOff/);
  await save(
    "reference-runs.json",
    otherRuns.map((r) => ({
      ...r,
      heatersOff: true,
      measuredMm: [21, 20, 20],
    })),
  );
  assert.equal(await perform("review"), "outside-criteria");
  const review = JSON.parse(await readFile(path("review.json")));
  assert.deepEqual(review.issues, ["Reference X exceeds tolerance"]);
  assert.ok(Math.abs(review.comparison.deltaMm[0].maxError + 0.9) < 1e-9);
});
test("guard both ends of the observed spread without changing raw measurements", () => {
  const guarded = (bound) =>
    evaluate(
      {
        ...plan,
        technology: "Resin",
        measurementBoundMm: bound,
        maxSpreadMm: 0.15,
      },
      runs,
    );
  assert.equal(guarded(0.025).outcome, "within-criteria");
  const result = guarded(0.03);
  assert.deepEqual(result.issues, ["X inconclusive at repeatability limit"]);
  assert.ok(Math.abs(result.axes[0].spreadRangeMm[1] - 0.16) < 1e-9);
  assert.deepEqual(result.axes[1].errorRangeMm, [0, 0.03]);
});
test("distinguish uncertain error from definite failure", () => {
  const inspect = (x) =>
    evaluate(
      { ...plan, technology: "Resin", measurementBoundMm: 0.02 },
      runs.map((r) => ({ ...r, measuredMm: [x, 20, 20] })),
    );
  assert.equal(inspect(20.18).outcome, "within-criteria");
  assert.deepEqual(inspect(20.21).issues, ["X inconclusive at tolerance"]);
  assert.deepEqual(inspect(20.23).issues, ["X exceeds tolerance"]);
});
test("reject invalid bounds before recording the baseline", async (t) => {
  const { save, perform } = await setup(t);
  for (const measurementBoundMm of [null, 0, -1, "0.02", 20]) {
    await save("plan.json", { ...plan, measurementBoundMm });
    await assert.rejects(perform("prepare"), /measurementBoundMm/);
  }
});
test("paired deltas include bounds for both measurements", async (t) => {
  const { save, path, perform } = await paired(t, {
    measurementBoundMm: 0.02,
    maxSpreadMm: 0.2,
  });
  await save("reference-runs.json", otherRuns);
  assert.equal(await perform("review"), "within-criteria");
  const { comparison } = JSON.parse(await readFile(path("review.json")));
  const [x, y] = comparison.deltaMm;
  assert.ok(Math.abs(x.maxErrorRange[0] - 0.06) < 1e-9);
  assert.ok(Math.abs(x.spreadRange[0] - 0.02) < 1e-9);
  assert.deepEqual(y.spreadRange, [-0.04, 0.04]);
});
