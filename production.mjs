import { temperatureProfile, temperatureTrace } from "./temperature.mjs";
import {
  pressureProfile,
  pressureProgram,
  pressureTrace,
} from "./pressure.mjs";
import { retractProfile, retractionTrace } from "./retraction.mjs";
import { flowJob, trialProfile, confirmFlow } from "./flow-calibration.mjs";
import { headEnvelope } from "./nozzle-review.mjs";
import { reviewPaths } from "./path-review.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  machines,
  planPlate,
  calibration,
  assignedPlate,
  profileFor,
  processProfile,
  checkLayerHeights,
  layerTools,
  completeOffsets,
  parseStats,
} from "./driver.mjs";
export async function sliceNative(
  exe,
  ini,
  { project, slots, width, rates, settings, cubeReadings, flowTrial, head },
) {
  head = headEnvelope(head);
  let trial;
  if (flowTrial) {
    const tools = machines[project.bed]?.tools;
    ({ project, slots } = flowJob(project, slots, flowTrial, tools));
    if (flowTrial.tile) {
      cubeReadings = undefined;
      settings = {
        ...settings,
        ...(flowTrial.kind === "temperature" ? { layer_height: 0.2 } : {}),
        top_solid_layers: 4,
        bottom_solid_layers: 3,
        fill_density: 20,
        fill_pattern: "rectilinear",
        support_material: "0",
        ...(flowTrial.kind === "pressure"
          ? { layer_height: 0.2, perimeters: 2, fill_density: 0 }
          : {}),
      };
    }
    const changed = (
      flowTrial.kind === "pressure"
        ? pressureProfile
        : flowTrial.kind === "temperature"
          ? temperatureProfile
          : flowTrial.kind === "retract"
            ? retractProfile
            : trialProfile
    )(ini, profileFor(project.bed, ini), flowTrial, tools);
    ini = changed.ini;
    trial = changed.report;
  }
  let plan = planPlate(project, slots, width, cubeReadings);
  ini = processProfile(ini, profileFor(project.bed, ini), settings, plan.tools);
  if (trial?.kind === "pressure")
    ini = ini.replace(
      /^[ \t]*top_solid_layers[ \t]*=.*$/m,
      "top_solid_layers = 0",
    );
  ini = completeOffsets(ini, profileFor(project.bed, ini));
  const conf = profileFor(project.bed, ini);
  const activeTools = layerTools(conf, plan.tools);
  if (activeTools.length > plan.tools.length)
    plan = planPlate(project, slots, width, cubeReadings, activeTools);
  checkLayerHeights(conf, plan.tools);
  if (
    plan.tower &&
    conf.support_material === "1" &&
    [
      +conf.support_material_extruder,
      +conf.support_material_interface_extruder,
    ].some((tool) => tool > 0) &&
    !(
      Number(conf.support_material_contact_distance) === 0 &&
      conf.support_material_synchronize_layers === "1"
    )
  )
    throw Error(
      "With a wipe tower, set both support tools to 0 (current tool) or load a compatible soluble-support profile with zero contact distance and synchronized layers.",
    );
  const factors =
    cubeReadings === undefined ? undefined : calibration(cubeReadings);
  if (
    factors &&
    Object.entries(conf).some(
      ([key, value]) =>
        /^filament_shrinkage_compensation(_xy|_z)?$/i.test(key) &&
        value.split(",").some((x) => Number(x.trim().replace(/%$/, "")) !== 0),
    )
  )
    throw Error(
      "The profile already adjusts filament shrinkage. Use only one compensation method.",
    );
  const dir = await mkdtemp(join(tmpdir(), "omega3d-"));
  try {
    const tower = plan.tower;
    const options = tower
      ? ["--wipe-tower", "--wipe-tower-width", String(tower.width)]
      : ["--no-wipe-tower"];
    // 2.8 reads INI coordinates. 2.9 stores them in the plate metadata.
    if (tower)
      ini =
        ini.replace(/^[ \t]*wipe_tower_(x|y|rotation_angle)[ \t]*=.*$/gm, "") +
        `\nwipe_tower_x = ${tower.x}\nwipe_tower_y = ${tower.y}\nwipe_tower_rotation_angle = 0\n`;
    await writeFile(join(dir, "profile.ini"), ini);
    await writeFile(
      join(dir, "plate.3mf"),
      assignedPlate(project, slots, tower, cubeReadings),
    );
    const args = [
      "--load",
      "profile.ini",
      "--dont-arrange",
      "--no-binary-gcode",
      ...options,
      "--export-gcode",
      "--output",
      "plate.gcode",
      "plate.3mf",
    ];
    const { stdout, stderr } = await promisify(execFile)(exe, args, {
      cwd: dir,
      windowsHide: true,
      timeout: 300000,
      maxBuffer: 4000000,
    });
    const warnings = (stdout + "\n" + stderr)
      .split(/\r?\n/)
      .filter((line) => /warning|collision|outside|invalid|error/i.test(line));
    if (warnings.some((line) => /collision|outside|invalid|error/i.test(line)))
      throw Error(warnings.join("\n").slice(0, 600));
    const path = join(dir, "plate.gcode");
    const output = await stat(path).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      const message = (stderr.trim() || stdout.trim()).slice(-500);
      throw Error(
        "PrusaSlicer did not create G-code. " +
          (message || "Review printer and support settings."),
      );
    });
    if (output.size > 192e6) throw Error("Output exceeds 192 MB.");
    let bytes = await readFile(path);
    let text = bytes.toString();
    if (trial?.kind === "pressure") {
      text = pressureProgram(text, trial);
      bytes = Buffer.from(text);
    }
    const trace =
      trial?.kind === "pressure"
        ? pressureTrace(trial)
        : trial?.kind === "temperature"
          ? temperatureTrace(trial, machines[project.bed].mmu)
          : trial?.kind === "retract"
            ? retractionTrace(trial)
            : undefined;
    if (trial && !trace) confirmFlow(text, conf);
    const paths = reviewPaths(text, project.bed, tower, conf, trace, head);
    if (trial?.kind === "temperature" || trial?.kind === "pressure")
      trace.verify(paths.summary);
    else if (trace) trial.retractions = trace.verify(text);
    const stats = parseStats(text, plan, rates);
    return {
      bytes,
      layer: paths.layer,
      report: {
        ...stats,
        flowTrial: trial,
        compensation: factors ? { readings: cubeReadings, factors } : undefined,
        path: paths.summary,
        tower,
        printer: conf.printer_model,
        layer: conf.layer_height,
        layers: (text.match(/^;LAYER_CHANGE/gm) || []).length,
        process: [
          conf.perimeters && conf.perimeters + " walls",
          conf.fill_density,
          conf.support_material === "1" &&
            (conf.support_material_style || "Profile") + " supports",
          conf.fill_pattern,
          conf.arc_fitting === "emit_center" && "XY arc fitting",
        ]
          .filter(Boolean)
          .join(" · "),
        warnings: [...paths.warnings, ...warnings.slice(0, 10)],
      },
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
export { sliceResin } from "./resin.mjs";
export {
  destination,
  printerStatus,
  uploadJob,
  requireHeaterReview,
} from "./network.mjs";
