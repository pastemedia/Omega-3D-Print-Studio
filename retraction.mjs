// Resolve the filament override before changing one tool in the temporary INI.
function vector(value, count, optional = false) {
  const list = value.split(",").map((s) => s.trim());
  if (list.length === 1) while (list.length < count) list.push(list[0]);
  if (
    list.length !== count ||
    list.some(
      (s) =>
        !(optional && s === "nil") &&
        (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s) || !Number.isFinite(Number(s))),
    )
  )
    throw Error("Check retraction lengths for every tool.");
  return list;
}
export function retractProfile(ini, conf, trial, count) {
  if (
    [conf.use_firmware_retraction, conf.use_volumetric_e].some(
      (v) => v !== undefined && v !== "0",
    )
  )
    throw Error(
      "Retraction trials require slicer-controlled retraction and E in millimetres.",
    );
  const i = trial.tool - 1;
  const overrides = vector(conf.filament_retract_length ?? "nil", count, true);
  const source = overrides[i] === "nil" ? "printer" : "filament";
  if (source === "printer" && conf.retract_length === undefined)
    throw Error(
      "Export a profile with an explicit retraction length for this tool.",
    );
  const base = Number(
    source === "printer" ? vector(conf.retract_length, count)[i] : overrides[i],
  );
  if (trial.expectedBase !== undefined && trial.expectedBase !== base)
    throw Error("The profile retraction distance changed. Repeat the test.");
  const adjusted = Number((base + trial.delta).toFixed(5));
  if (!(adjusted >= 0.05 && adjusted <= 2.5))
    throw Error(
      "Choose a retraction length between 0.05 and 2.5 mm after adjustment.",
    );
  overrides[i] = String(adjusted);
  const line = "filament_retract_length = " + overrides.join(",");
  const pattern = /^[ \t]*filament_retract_length[ \t]*=.*$/m;
  const text = ini.replace(/^\uFEFF/, "");
  return {
    ini: pattern.test(text)
      ? text.replace(pattern, line)
      : text + "\n" + line + "\n",
    report: { ...trial, base, adjusted, source },
  };
}

export function retractionTrace(trial) {
  let distance = 0,
    matched = 0,
    other = 0;
  function finish() {
    if (!distance) return;
    if (Math.abs(distance - trial.adjusted) <= 0.001) matched++;
    else other++;
    distance = 0;
  }
  return {
    move(delta, state) {
      if (state.flowModeUnknown)
        throw Error("Cannot measure retraction after M200.");
      if (
        state.tool !== trial.tool - 1 ||
        delta > 0 ||
        state.custom ||
        state.wipe
      )
        finish();
      else if (delta < 0 && state.layer) distance -= delta;
    },
    verify(text) {
      finish();
      const config = [
        ...text.matchAll(/^; filament_retract_length = ([^\r\n]+)$/gm),
      ].at(-1)?.[1];
      const length = Number(config?.split(",")[trial.tool - 1]);
      if (
        !Number.isFinite(length) ||
        Math.abs(length - trial.adjusted) > 0.00001
      )
        throw Error("Slicer did not confirm the requested retraction length.");
      if (trial.tile && matched < 2)
        throw Error(
          "Too few matching retract moves. Check travel limits, wiping and profile settings.",
        );
      return { matched, other };
    },
  };
}
