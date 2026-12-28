import { Shape, Path, ExtrudeGeometry } from "three";
import { part } from "./model.mjs";

export const minimumPrintTarget = 170;

export function temperatureBands({ low, high }) {
  if (
    !Number.isInteger(low) ||
    !Number.isInteger(high) ||
    low < minimumPrintTarget ||
    high > 280 ||
    high - low < 10 ||
    high - low > 30 ||
    (high - low) % 2
  )
    throw Error(
      "Enter approved low and high targets within 170–280 °C, separated by an even 10–30 °C.",
    );
  return [high, (low + high) / 2, low].map((target, i) => ({
    target,
    first: 11 + i * 50,
    last: 60 + i * 50,
  }));
}

export function temperatureJob(project, trial, tools) {
  temperatureBands(trial);
  if (
    !trial.tile ||
    !Number.isInteger(tools) ||
    !Number.isInteger(trial.tool) ||
    trial.tool < 1 ||
    trial.tool > tools
  )
    throw Error("Choose one available tool for the temperature tower.");
  // A 2 mm foot and three 10 mm sections with identical unsupported spans.
  const outline = new Shape();
  outline.moveTo(0, 0);
  outline.lineTo(0, 32);
  outline.lineTo(32, 32);
  outline.lineTo(32, 0);
  outline.closePath();
  for (const z of [2, 12, 22]) {
    const hole = new Path();
    hole.moveTo(7, z);
    hole.lineTo(25, z);
    hole.lineTo(25, z + 8);
    hole.lineTo(7, z + 8);
    hole.closePath();
    outline.holes.push(hole);
  }
  const g = new ExtrudeGeometry(outline, { depth: 10, bevelEnabled: false })
    .rotateX(Math.PI / 2)
    .center();
  const vertices = Array.from(g.attributes.position.array);
  const tower = {
    ...part("Solid"),
    vertices,
    faces: Array.from({ length: vertices.length / 3 }, (_, i) => i),
    w: 32,
    d: 10,
    h: 32,
  };
  g.dispose();
  return {
    project: { version: 1, bed: project.bed, parts: [tower] },
    slots: { [tower.color]: trial.tool },
  };
}

export function temperatureProfile(ini, conf, trial) {
  const bands = temperatureBands(trial);
  if (
    conf.spiral_vase === "1" ||
    conf.complete_objects === "1" ||
    Number(conf.raft_layers) > 0 ||
    Number(conf.z_offset ?? 0) !== 0
  )
    throw Error(
      "Use a normal layer sequence without a raft or Z offset for the tower.",
    );
  const commands = bands
    .map(
      (b) =>
        "{if layer_num == " + (b.first - 1) + "}M104 S" + b.target + "{endif}",
    )
    .join("\\n");
  for (const [key, value] of [
    ["first_layer_height", "0.2"],
    ["layer_gcode", [conf.layer_gcode, commands].filter(Boolean).join("\\n")],
  ]) {
    const pattern = new RegExp("^[ \\t]*" + key + "[ \\t]*=.*$", "m");
    const line = key + " = " + value;
    ini = ini.replace(/^\uFEFF/, "");
    ini = pattern.test(ini)
      ? ini.replace(pattern, () => line)
      : ini + "\n" + line + "\n";
  }
  return { ini, report: { ...trial, bands } };
}

export function temperatureTrace(trial, shared = false) {
  const seen = new Set();
  let target = 0;
  return {
    heat(bed, tool, value, line, command, layer) {
      if (bed || (!shared && tool !== trial.tool - 1)) return;
      if (value > trial.high)
        throw Error(
          "Nozzle target exceeds tower maximum at line " + line + ".",
        );
      target = value;
      const b = trial.bands.find((b) => b.first === layer);
      if (b && command === "M104" && b.target === value) b.line = line;
    },
    deposit(s) {
      const b = trial.bands.find(
        (b) => b.first <= s.layer && s.layer <= b.last,
      );
      if (
        s.tool !== trial.tool - 1 ||
        Math.abs(s.Z - s.layer * 0.2) > 0.001 ||
        target < trial.low ||
        target > trial.high ||
        (b && b.target !== target)
      )
        throw Error(
          "Tower tool, height or temperature mismatch at layer " +
            s.layer +
            ". Check the profile and material limits.",
        );
      seen.add(s.layer);
    },
    verify(summary) {
      if (
        summary.layers !== 160 ||
        seen.size !== 160 ||
        trial.bands.some((b) => !b.line) ||
        target !== 0
      )
        throw Error(
          "Tower requires 160 printed layers, three confirmed changes and explicit nozzle shutdown.",
        );
    },
  };
}
