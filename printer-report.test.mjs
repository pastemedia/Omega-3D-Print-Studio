import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { printerReport, reportOptions, saveReport } from "./printer-report.mjs";
const fixture = JSON.parse(
  readFileSync(new URL("./docs/printer-checks-1.50.0.json", import.meta.url)),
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
