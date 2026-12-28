// Pin the synthetic jobs independently of the active machine catalog.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const reference = JSON.parse(
  readFileSync(
    new URL("./docs/printer-checks-1.56.0.json", import.meta.url),
    "utf8",
  ),
);

function checkHeat(job, sample) {
  const expected = new Map(sample.heaters.map((h) => [h.heater, h.target]));
  assert.equal(job.heaters.length, expected.size);
  for (const h of job.heaters) {
    assert.ok(expected.has(h.heater), "Unexpected or duplicate heater");
    assert.equal(
      h.target,
      expected.get(h.heater),
      "Unexpected final heater target",
    );
    if (h.heater.startsWith("T"))
      assert.ok(Number.isFinite(h.peak) && h.peak > 0, "Tool never heated");
    expected.delete(h.heater);
  }
  assert.equal(expected.size, 0);
  assert.deepEqual(
    job.uploadHolds,
    sample.uploadHolds,
    "Unexpected shutdown evidence",
  );
}
export function verifyFixtures(rows) {
  assert.equal(rows.length, reference.printers.length);
  for (const [i, sample] of reference.printers.entries()) {
    const row = rows[i];
    for (const key of [
      "printer",
      "technology",
      "profile",
      "profileChecks",
      "level",
      "physicalTesting",
      "buildVolumeMm",
      "boundsChecked",
      "previewLayers",
      "exposureSeconds",
    ])
      assert.deepEqual(
        row[key],
        sample[key],
        "Mismatch in " + sample.printer + " " + key,
      );
    assert.ok(Array.isArray(row.native));
    assert.equal(row.native.length, sample.native.length);
    for (const [index, expected] of sample.native.entries()) {
      const job = row.native[index];
      for (const key of [
        "kind",
        "layers",
        "format",
        "toolsChecked",
        "pressureRestored",
        "changes",
      ])
        assert.equal(job[key], expected[key], "Unexpected fixture " + key);
      if (sample.technology === "Resin") {
        assert.equal(job.blankLayers, 0);
        assert.ok(Array.isArray(job.maskSizeMm) && job.maskSizeMm.length === 2);
        const pitch = job.format === "sl1" ? 120.96 / 2560 : 128 / 2560;
        for (const [axis, target] of [12, 8].entries()) {
          const span = job.maskSizeMm[axis];
          assert.ok(
            Number.isFinite(span) &&
              Math.abs(span - target) <= 2 * pitch + 1e-9,
            "Unexpected resin mask size",
          );
        }
        assert.equal(job.islandCandidates, 0);
      } else {
        checkHeat(job, expected);
        if (job.kind === "multi") {
          assert.ok(Number.isSafeInteger(job.changes) && job.changes > 0);
          assert.ok(Number.isFinite(job.purgeGrams) && job.purgeGrams > 0);
        }
      }
    }
    if (sample.negativeControl) {
      const control = row.negativeControl;
      assert.equal(control.expected, "upload-held");
      assert.equal(control.kind, "incomplete-shutdown");
      assert.equal(control.layers, sample.negativeControl.layers);
      checkHeat(control, sample.negativeControl);
    } else assert.equal(row.negativeControl, undefined);
  }
}
