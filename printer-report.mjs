import { verifyFixtures } from "./fixture-policy.mjs";
import { writeFile } from "node:fs/promises";
import { builtInBeds } from "./model.mjs";
import { machines } from "./driver.mjs";
import { slaMachines } from "./sla.mjs";

export function reportOptions(args) {
  const [engine, ...rest] = args[0]?.startsWith("--")
    ? [undefined, ...args]
    : args;
  if (
    engine?.startsWith("-") ||
    (rest.length &&
      (rest.length !== 2 ||
        rest[0] !== "--report" ||
        !rest[1].endsWith(".json")))
  )
    throw Error(
      "Usage: node compatibility.mjs [slicer] [--report new-file.json]",
    );
  return { engine, path: rest[1] };
}
export function fdmEvidence(kind, report) {
  return {
    kind,
    layers: report.layers,
    grams: report.grams,
    changes: report.changes,
    purgeGrams: report.purge,
    heaters: report.path.heaters,
    warnings: report.warnings,
    uploadHolds: report.path.uploadBlocks,
  };
}
export function printerReport(version, engine, rows) {
  const beds = Object.keys(builtInBeds);
  if (
    rows.length !== beds.length ||
    beds.some((bed, i) => rows[i].printer !== bed)
  )
    throw Error("Incomplete printer matrix.");
  const printers = rows.map((row) => {
    const spec = machines[row.printer],
      resin = slaMachines[row.printer];
    const expected = !engine
      ? []
      : spec
        ? ["single", spec.tools > 1 ? "multi" : "pressure"]
        : resin
          ? ["plain", "supports"]
          : [];
    if (
      row.native.length !== expected.length ||
      expected.some(
        (kind, i) => row.native[i].kind !== kind || !(row.native[i].layers > 0),
      )
    )
      throw Error("Missing or unexpected native evidence for " + row.printer);
    for (const job of row.native) {
      if (spec && job.kind === "multi" && !spec.mmu) {
        for (let i = 0; i < spec.tools; i++)
          if (
            !job.heaters.some(
              (h) => h.heater === "T" + i && h.peak > 0 && h.target === 0,
            )
          )
            throw Error("Missing tool shutdown on " + row.printer + " T" + i);
      }
      if (spec && job.uploadHolds.length)
        throw Error(
          "Unexpected upload hold on " +
            row.printer +
            " " +
            job.kind +
            ": " +
            job.uploadHolds.join(", "),
        );
      if (resin && (job.islandCandidates !== 0 || job.blankLayers !== 0))
        throw Error("Unexpected mask issues on " + row.printer);
    }
    if (
      engine &&
      spec?.tools > 1 &&
      !spec.mmu &&
      !row.negativeControl?.uploadHolds?.length
    )
      throw Error("Missing shutdown control on " + row.printer);
    const level = row.native.length
      ? "native-slice"
      : spec
        ? "profile-only"
        : row.technology === "Resin"
          ? "contours-only"
          : "simulation-only";
    return { ...row, level, physicalTesting: "not-performed" };
  });
  if (engine) verifyFixtures(printers);
  return {
    schema: 1,
    version,
    completedUtc: new Date().toISOString(),
    host: process.platform,
    scope: "Synthetic software fixtures only. Never print fixture output.",
    nativeProfiles: printers.filter((p) => p.native.length).length,
    printers,
  };
}
export async function saveReport(path, report) {
  await writeFile(path, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
}
