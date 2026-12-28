import { part } from "./model.mjs";

export function flowJob(project, slots, trial, tools) {
  if (!trial) return { project, slots };
  const { tool, percent, tile } = trial;
  if (
    !Number.isInteger(tools) ||
    !Number.isInteger(tool) ||
    tool < 1 ||
    tool > tools ||
    typeof tile !== "boolean" ||
    !Number.isFinite(percent) ||
    Math.abs(percent) > 5 ||
    !Number.isInteger(percent * 2)
  )
    throw Error(
      "Choose an available tool and a change from −5 to +5% in 0.5% steps.",
    );
  if (!tile) {
    if (!project.parts.some((p) => slots[p.color] === tool))
      throw Error("Choose a tool assigned to this plate.");
    return { project, slots };
  }
  const sample = { ...part("Box"), w: 30, d: 30, h: 2 };
  return {
    project: { version: 1, bed: project.bed, parts: [sample] },
    slots: { [sample.color]: tool },
  };
}

export function trialProfile(ini, conf, trial, tools) {
  const values = (conf.extrusion_multiplier ?? "1")
    .split(",")
    .map((v) => (/^\s*(?:\d+(?:\.\d*)?|\.\d+)\s*$/.test(v) ? Number(v) : NaN));
  if (values.length === 1) while (values.length < tools) values.push(values[0]);
  if (
    values.length !== tools ||
    values.some((n) => !(n > 0 && Number.isFinite(n)))
  )
    throw Error("Check the profile’s extrusion multipliers for every tool.");
  const i = trial.tool - 1;
  const base = values[i];
  if (trial.expectedBase !== undefined && trial.expectedBase !== base)
    throw Error(
      "The selected profile uses a different starting multiplier. Repeat the tile with this profile.",
    );
  const adjusted = Number((base * (1 + trial.percent / 100)).toFixed(6));
  if (!(adjusted >= 0.8 && adjusted <= 1.2))
    throw Error(
      "Adjusted multiplier must be between 0.8 and 1.2. Check the profile.",
    );
  values[i] = adjusted;
  const line = "extrusion_multiplier = " + values.join(",");
  const pattern = /^[ \t]*extrusion_multiplier[ \t]*=.*$/m;
  const text = ini.replace(/^\uFEFF/, "");
  return {
    ini: pattern.test(text)
      ? text.replace(pattern, line)
      : text + "\n" + line + "\n",
    report: { ...trial, base, adjusted },
  };
}

export function confirmFlow(text, conf) {
  const rows = [...text.matchAll(/^; extrusion_multiplier = ([^\r\n]+)$/gm)];
  const expected = conf.extrusion_multiplier.split(",").map(Number);
  const actual = rows.at(-1)?.[1].split(",").map(Number);
  if (
    !actual ||
    actual.length !== expected.length ||
    expected.some(
      (n, i) =>
        !Number.isFinite(actual[i]) || Math.abs(n - actual[i]) > 0.00001,
    )
  )
    throw Error("Slicer did not confirm the requested extrusion multipliers.");
}
