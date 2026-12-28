import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { printerReport, reportOptions, saveReport } from "./printer-report.mjs";
const fixture = JSON.parse(
  readFileSync(new URL("./docs/printer-checks-1.56.0.json", import.meta.url)),
);
const check = (rows) => printerReport(fixture.version, true, rows);
test("native matrix keeps controls separate from positive results", () => {
  const report = check(fixture.printers);
  assert.equal(report.nativeProfiles, 6);
  assert.equal(report.printers.flatMap((p) => p.native).length, 12);
  assert.equal(report.printers.filter((p) => p.negativeControl).length, 2);
  assert.ok(
    report.printers.every((p) => p.physicalTesting === "not-performed"),
  );
});
for (const [label, mutate, reason] of [
  ["missing printer", (r) => r.pop(), /matrix/],
  ["duplicate printer", (r) => (r[1] = r[0]), /matrix/],
  ["missing slice", (r) => r[0].native.pop(), /native evidence/],
  ["wrong job", (r) => (r[0].native[1].kind = "multi"), /native evidence/],
  [
    "upload hold",
    (r) => r[0].native[0].uploadHolds.push("hold"),
    /upload hold/,
  ],
  [
    "active tool",
    (r) => (r[2].native[1].heaters[0].target = 200),
    /tool shutdown/,
  ],
  ["missing tool", (r) => (r[3].native[1].heaters = []), /tool shutdown/],
  ["missing control", (r) => delete r[2].negativeControl, /shutdown control/],
  ["blank mask", (r) => r[8].native[0].blankLayers++, /mask issues/],
  ["island", (r) => r[9].native[1].islandCandidates++, /mask issues/],
])
  test("reject " + label, () => {
    const rows = structuredClone(fixture.printers);
    mutate(rows);
    assert.throws(() => check(rows), reason);
  });
test("preview report cannot overwrite records or claim native qualification", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "omega-test-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, "preview.json");
  for (const args of [["--report"], ["--report", "x.txt"], ["--unknown"]])
    assert.throws(() => reportOptions(args), /Usage/);
  execFileSync(process.execPath, ["compatibility.mjs", "--report", path]);
  await assert.rejects(saveReport(path, fixture), { code: "EEXIST" });
  const result = JSON.parse(readFileSync(path));
  assert.equal(result.nativeProfiles, 0);
  assert.deepEqual(
    ["profile-only", "simulation-only", "contours-only"].map(
      (level) => result.printers.filter((p) => p.level === level).length,
    ),
    [4, 2, 4],
  );
});

import { verifyFixtures } from "./fixture-policy.mjs";
for (const [label, alter] of [
  ["missing profile checks", (r) => delete r[1].profileChecks],
  ["swapped mask axes", (r) => r[8].native[0].maskSizeMm.reverse()],
  ["missing mask size", (r) => delete r[9].native[1].maskSizeMm],
  ["wrong tool count", (r) => (r[2].profile.tools = 1)],
  ["lost pressure restore", (r) => (r[0].native[1].pressureRestored = false)],
  ["missed tool change", (r) => r[1].native[1].changes--],
  ["substituted machine", (r) => (r[4].printer = "Other")],
  ["missing axis", (r) => r[1].boundsChecked.pop()],
  ["wrong build volume", (r) => r[1].buildVolumeMm[1]++],
  [
    "duplicate heater",
    (r) => (r[3].native[1].heaters[0] = r[3].native[1].heaters[1]),
  ],
  ["inactive nozzle", (r) => (r[0].native[0].heaters[0].peak = 0)],
  ["incomplete shutdown", (r) => (r[0].native[0].heaters[0].target = 200)],
  [
    "wrong control reason",
    (r) => (r[2].negativeControl.uploadHolds = ["other"]),
  ],
  ["no purge", (r) => (r[1].native[1].purgeGrams = 0)],
  ["missing mask check", (r) => delete r[8].native[1].islandCandidates],
  ["truncated layers", (r) => r[9].native[1].layers--],
  ["wrong archive", (r) => (r[8].native[0].format = "sl1s")],
  ["wrong exposure", (r) => r[6].exposureSeconds++],
])
  test("release rejects " + label, () => {
    const rows = structuredClone(fixture.printers);
    alter(rows);
    assert.throws(() => verifyFixtures(rows), { code: "ERR_ASSERTION" });
  });
