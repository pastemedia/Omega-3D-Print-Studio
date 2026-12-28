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
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "omega-evidence-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = (n) => join(dir, n);
  const save = (n, v) => writeFile(path(n), JSON.stringify(v));
  const version = JSON.parse(await readFile("package.json")).version;
  const report = {
    ...JSON.parse(await readFile("docs/printer-checks-1.53.0.json")),
    host: "win32",
    version,
  };
  await save("printer-checks.json", report);
  await save("acceptance.json", {
    version,
    schema: 2,
    files: { installer: { sha256: "A".repeat(64) } },
    printerReportSha256: createHash("sha256")
      .update(JSON.stringify(report))
      .digest("hex")
      .toUpperCase(),
  });
  await save("plan.json", plan);
  await save("settings.json", {
    printer: plan.printer,
    normal: 2,
    bottom: 25,
    step: 0.05,
  });
  await save("job.sl1", "placeholder bytes only");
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
  await save("plan.json", { ...plan, printer: "Prusa XL 2T" });
  await writeFile(
    path("profile.ini"),
    [
      "printer_model = XL2",
      "max_print_height = 360",
      "bed_shape = 0x0,360x0,360x360,0x360",
      "layer_height = 0.2",
      "nozzle_diameter = 0.4,0.4",
      "start_gcode = ; simulated",
      "end_gcode = ; simulated",
    ].join("\n"),
  );
  await writeFile(path("job.gcode"), "; measurement recorder test only");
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
