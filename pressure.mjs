import { part } from "./model.mjs";

export function pressureJob(project, trial) {
  if (
    project.bed !== "Prusa MK4S" ||
    trial.tool !== 1 ||
    trial.tile !== true ||
    ![0.002, 0.005, 0.01].includes(trial.step)
  )
    throw Error(
      "Pressure advance requires a single-tool MK4S and an available step.",
    );
  const sample = { ...part("Box"), w: 36, d: 36, h: 22 };
  return {
    project: { version: 1, bed: project.bed, parts: [sample] },
    slots: { [sample.color]: 1 },
  };
}

export function pressureProfile(ini, conf, trial) {
  if (
    conf.printer_model !== "MK4S" ||
    conf.spiral_vase === "1" ||
    Number(conf.raft_layers) > 0 ||
    Number(conf.z_offset ?? 0) !== 0 ||
    conf.ironing === "1"
  )
    throw Error(
      "Use a standard MK4S profile without a raft, Z offset, ironing or vase mode.",
    );
  const pattern = /^[ \t]*first_layer_height[ \t]*=.*$/m;
  const text = ini.replace(/^\uFEFF/, "");
  const line = "first_layer_height = 0.2";
  return {
    ini: pattern.test(text)
      ? text.replace(pattern, line)
      : text + "\n" + line + "\n",
    report: { kind: "pressure", step: trial.step, tool: 1, tile: true },
  };
}

function setting(code) {
  const match = code.match(/^M572\s+S((?:\d+\.?\d*|\.\d+))$/i);
  if (!match)
    throw Error("Only a simple M572 S value is supported for this test.");
  const value = Number(match[1]);
  if (value > 0.1 || Number(value.toFixed(6)) !== value)
    throw Error("M572 requires 0–0.1 s with up to six decimal places.");
  return value;
}

// Work on the slicer's temporary output. Never infer a baseline from a
// printer model or send a persistent firmware configuration command.
export function pressureProgram(text, trial) {
  if (
    ![0.002, 0.005, 0.01].includes(trial.step) ||
    text.includes("\uFFFD") ||
    /\r(?!\n)/.test(text)
  )
    throw Error("Unsupported pressure step or G-code encoding.");
  let base,
    layer = 0;
  for (const row of text.matchAll(/[^\n]*\n|[^\n]+$/g)) {
    const raw = row[0].trim(),
      code = raw.split(";", 1)[0].trim().toUpperCase();
    if (raw === ";LAYER_CHANGE") layer++;
    if (!code) continue;
    if (
      /^(?:M[ \t]+0*(?:50[012]|900|572))/.test(code) ||
      /(?:M\s*0*(?:50[012]|900|572)|SET_PRESSURE_ADVANCE)/.test(code.slice(1))
    )
      throw Error(
        "Ambiguous pressure configuration at or before layer " + layer + ".",
      );
    if (/^(?:M0*50[012]|SET_PRESSURE_ADVANCE|M0*900|M0*572)/.test(code)) {
      if (!layer && /^M0*900/.test(code)) {
        base = undefined;
        continue;
      }
      if (!layer && code.startsWith("M572")) {
        base = setting(code);
        continue;
      }
      if (
        layer === 110 &&
        code.startsWith("M572") &&
        [0, base].includes(setting(code))
      )
        continue;
      throw Error(
        "Conflicting or persistent pressure configuration. Check the profile.",
      );
    }
  }
  if (
    layer !== 110 ||
    !Number.isFinite(base) ||
    base < trial.step ||
    base + trial.step > 0.1 + 1e-9
  )
    throw Error(
      "Expected 110 layers and a startup M572 S value with all trials within 0–0.1 s.",
    );
  trial.base = base;
  trial.bands = [-1, 0, 1].map((delta, i) => ({
    first: 11 + 30 * i,
    last: 40 + 30 * i,
    value: Number((base + delta * trial.step).toFixed(6)),
  }));
  layer = 0;
  const commands = new Map(trial.bands.map((b) => [b.first, b.value]));
  commands.set(101, base);
  return text.replace(/^[ \t]*;LAYER_CHANGE[ \t]*(\r?\n)/gm, (marker, nl) => {
    const value = commands.get(++layer);
    return value === undefined
      ? marker
      : marker + "M572 S" + value + " ; Omega pressure trial" + nl;
  });
}

export function pressureTrace(trial) {
  let current;
  const seen = new Set();
  return {
    command(code, s) {
      if (!code.startsWith("M572")) return;
      current = setting(code);
      const band = trial.bands.find((b) => s.layer === b.first);
      if (band && current === band.value) band.line = s.line;
      if (s.layer === 101 && current === trial.base) trial.restoreLine = s.line;
    },
    deposit(s) {
      const band = trial.bands.find(
        (b) => s.layer >= b.first && s.layer <= b.last,
      );
      if (
        current !== (band?.value ?? trial.base) ||
        s.tool !== 0 ||
        Math.abs(s.Z - s.layer * 0.2) > 0.001
      )
        throw Error(
          "Pressure setting, tool or height mismatch at layer " + s.layer + ".",
        );
      seen.add(s.layer);
    },
    verify(summary) {
      if (
        summary.layers !== 110 ||
        seen.size !== 110 ||
        !trial.restoreLine ||
        trial.bands.some((b) => !b.line) ||
        ![0, trial.base].includes(current)
      )
        throw Error("Cannot verify pressure changes and baseline restoration.");
    },
  };
}
