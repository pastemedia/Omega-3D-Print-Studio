import { plateFiles } from "./formats.mjs";
import { zipSync, strToU8 } from "fflate";
import { beds, mesh, check, valid } from "./model.mjs";
import { Box3, Matrix4 } from "three";
export const machines = {
  "Prusa MK4S": { models: ["MK4S"], tools: 1 },
  "Prusa MK4S MMU3": { models: ["MK4SMMU3"], tools: 5, mmu: true },
  "Prusa XL 2T": { models: ["XL2", "XL2IS"], tools: 2 },
  "Prusa XL 5T": { models: ["XL5", "XL5IS"], tools: 5 },
};
// Scale in printer coordinates after placement. A shared bed-centre
// origin preserves seams between touching parts and the Z=0 plane.
function plateMesh(readings) {
  if (readings === undefined) return mesh;
  const matrix = new Matrix4().makeScale(...calibration(readings));
  return (part) => {
    const object = mesh(part);
    object.matrixAutoUpdate = false;
    object.matrix.premultiply(matrix);
    object.updateMatrixWorld(true);
    return object;
  };
}
export function assignedPlate(project, slots, tower, readings) {
  const counts = [];
  const build = plateMesh(readings);
  const files = plateFiles(project, (part) => {
    const object = build(part);
    const g = object.geometry;
    counts.push((g.index?.count ?? g.attributes.position.count) / 3);
    return object;
  });
  const xml = project.parts
    .map((p, i) => {
      const tool = slots[p.color];
      if (
        !Number.isInteger(tool) ||
        tool < 1 ||
        tool > machines[project.bed].tools
      )
        throw Error("Invalid tool assignment.");
      const last = counts[i] - 1;
      return (
        '<object id="' +
        (i + 2) +
        '" instances_count="1"><metadata type="object" key="extruder" value="' +
        tool +
        '"/><volume firstid="0" lastid="' +
        last +
        '"></volume></object>'
      );
    })
    .join("");
  files["Metadata/Slic3r_PE_model.config"] = strToU8(
    '<?xml version="1.0" encoding="UTF-8"?><config>' + xml + "</config>",
  );
  if (tower)
    files["Metadata/Prusa_Slicer_wipe_tower_information.xml"] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><wipe_tower_information bed_idx="0" position_x="${tower.x}" position_y="${tower.y}" rotation_deg="0"/>`,
    );
  return zipSync(files);
}
// Do not let JavaScript coerce missing coordinates to zero or interpret
// hexadecimal and non-finite values differently from the INI reader.
function profileDecimal(raw) {
  const text = raw?.trim();
  if (!text || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return NaN;
  const value = Number(text);
  return Number.isFinite(value) ? value : NaN;
}
// PrusaSlicer 2.9.8 indexes the wipe-tower offset array by physical tool
// and by MMU slot. Its default is one zero offset, regardless of tool count.
export function toolOffsets(conf) {
  const count = conf.nozzle_diameter.split(",").length;
  const values = (conf.extruder_offset ?? "0x0").split(",").map((pair) => {
    const xy = pair.split("x").map(profileDecimal);
    if (xy.length !== 2 || !xy.every(Number.isFinite))
      throw Error("Invalid extruder offset. Use XxY millimetres per tool.");
    return xy.join("x");
  });
  if (values.length === 1 && values[0] === "0x0")
    return Array(count).fill("0x0");
  if (values.length !== count)
    throw Error("Specify one extruder offset for every tool.");
  return values;
}
export function completeOffsets(ini, conf) {
  const line = "extruder_offset = " + toolOffsets(conf).join(",");
  if (conf.extruder_offset === undefined) return ini + "\n" + line + "\n";
  if (
    conf.extruder_offset.split(",").length ===
    conf.nozzle_diameter.split(",").length
  )
    return ini;
  return ini.replace(/^([\uFEFF \t]*)extruder_offset[ \t]*=.*$/m, "$1" + line);
}
export function profileFor(name, ini) {
  const spec = machines[name];
  if (
    !Object.hasOwn(machines, name) ||
    typeof ini !== "string" ||
    ini.length > 2000000 ||
    /[\0]/.test(ini)
  )
    throw Error("Invalid profile.");
  const conf = Object.create(null);
  for (const line of ini.replace(/^\uFEFF/, "").split(/[\r\n]+/)) {
    if (!line.trim() || /^\s*[#;]/.test(line)) continue;
    const m = line.match(/^\s*(\w+)\s*=\s*(.*)$/);
    if (!m || m[1] in conf)
      throw Error(
        "Choose a single exported PrusaSlicer configuration, not a bundle.",
      );
    const [, key, val] = m;
    if (
      /^(post_process|substitutions|gcode_substitutions)$/i.test(key) &&
      val.trim()
    )
      throw Error("External scripts and substitutions are disabled.");
    conf[key] = val.trim();
  }
  const [w, d, h] = beds[name];
  const points = conf.bed_shape
    ?.split(",")
    .map((p) => p.split("x").map(profileDecimal).join("x"));
  if (
    !spec.models.includes(conf.printer_model) ||
    profileDecimal(conf.max_print_height) !== h ||
    points?.join() !== ["0x0", w + "x0", w + "x" + d, "0x" + d].join()
  )
    throw Error("Printer ID or build volume differs from " + name + ".");
  const nozzles = conf.nozzle_diameter?.split(",").map(profileDecimal);
  const mode = conf.single_extruder_multi_material ?? "0";
  if (
    nozzles?.length !== spec.tools ||
    nozzles.some((n) => !(n > 0 && n <= 2)) ||
    mode !== (spec.mmu ? "1" : "0") ||
    (spec.mmu && nozzles.some((n) => n !== nozzles[0]))
  )
    throw Error("Extruder configuration does not match " + name + ".");
  toolOffsets(conf);
  if (conf.filament_diameter !== undefined) {
    const values = conf.filament_diameter.split(",").map(profileDecimal);
    if (
      (values.length !== 1 && values.length !== spec.tools) ||
      values.some((v) => !(v > 0))
    )
      throw Error("Expected one positive filament diameter or one per tool.");
  }
  const layer = profileDecimal(conf.layer_height);
  if (!(layer > 0 && layer <= Math.max(...nozzles)))
    throw Error(
      "Choose a positive layer height no larger than the largest nozzle.",
    );
  if (
    !conf.start_gcode ||
    !conf.end_gcode ||
    (conf.printer_technology !== undefined && conf.printer_technology !== "FFF")
  )
    throw Error("Missing FFF start, end or layer settings.");
  return conf;
}
export function planPlate(
  project,
  slots,
  width = 45,
  readings,
  supportTools = [],
) {
  if (!valid(project) || !Object.hasOwn(machines, project.bed))
    throw Error("Select a supported production printer.");
  const bed = beds[project.bed],
    objects = project.parts.map(plateMesh(readings));
  const status = check(objects, bed);
  const boxes = objects.map((obj) => new Box3().setFromObject(obj, true));
  if (status === "Check possible overlap") {
    if (
      boxes.some(
        (b, i) =>
          b.min.z > 0.001 ||
          boxes
            .slice(i + 1)
            .some((c) => b.clone().expandByScalar(-0.0001).intersectsBox(c)),
      )
    )
      throw Error(
        "Resolve intersecting bounds or floating bodies before slicing.",
      );
  } else if (status !== "Within build volume") throw Error(status);
  const tools = [
    ...new Set([...project.parts.map((o) => slots[o.color]), ...supportTools]),
  ];
  if (
    tools.some(
      (n) => !Number.isInteger(n) || n < 1 || n > machines[project.bed].tools,
    )
  )
    throw Error("Tool outside printer range.");
  if (tools.length === 1) return { tools, boxes, tower: null };
  if (!Number.isInteger(width) || width < 30 || width > 90)
    throw Error("Tower width must be 30–90 mm.");
  const [w, d] = bed;

  // Reserve extra space for brim and a conservative initial depth. The engine determines actual depth.
  for (let y = d - 85; y >= 12; y -= 5)
    for (let x = 15; x <= w - width - 15; x += 5) {
      if (
        boxes.every(
          ({ min, max }) =>
            max.x + w / 2 < x - 10 ||
            min.x + w / 2 > x + width + 10 ||
            max.y + d / 2 < y - 10 ||
            min.y + d / 2 > y + 80,
        )
      )
        return { tools, boxes, tower: { x, y, width } };
    }
  throw Error("No clear tower region. Move parts or reduce tower width.");
}
export function parseStats(text, plan, rates) {
  const list = text
    .match(/^; filament used \[g\] = (.+)$/m)?.[1]
    .split(",")
    .map(Number);
  const changes = Number(text.match(/^; total toolchanges = (\d+)/m)?.[1] || 0);
  const purge = Number(
    text.match(
      /^; total filament used for wipe tower \[g\] = ([\d.]+)/m,
    )?.[1] || 0,
  );
  if (
    !list ||
    list.some((g) => !Number.isFinite(g) || g < 0) ||
    plan.tools.some((t) => !(list[t - 1] > 0))
  )
    throw Error(
      "Missing filament mass for an assigned tool. Check density and profile.",
    );
  if (
    plan.tower &&
    (!changes || !(purge > 0) || !/^;TYPE:Wipe tower/m.test(text))
  )
    throw Error("Slicer did not confirm changes and purge tower.");
  const costs = list.map((g, i) => (g === 0 ? 0 : (g * rates[i]) / 1000));
  if (costs.some((c) => !Number.isFinite(c) || c < 0))
    throw Error("Invalid filament prices.");
  return {
    grams: list,
    costs,
    total: costs.reduce((a, b) => a + b, 0),
    changes,
    purge,
    time:
      text.match(/^; estimated printing time \(normal mode\) = (.+)$/m)?.[1] ||
      "Unavailable",
  };
}
export function repeatedCube(samples) {
  if (!Array.isArray(samples) || samples.length !== 3)
    throw Error("Measure three cubes.");
  for (const sample of samples) calibration(sample);
  const axes = [0, 1, 2].map((i) =>
    samples.map((row) => row[i]).sort((a, b) => a - b),
  );
  return {
    median: axes.map((axis) => axis[1]),
    spread: axes.map((axis) => axis[2] - axis[0]),
  };
}
export function calibration(readings) {
  if (
    !Array.isArray(readings) ||
    readings.length !== 3 ||
    Array.from(readings).some((n) => !Number.isFinite(n) || n < 19 || n > 21)
  )
    throw Error(
      "Enter three readings from 19 to 21 mm. Investigate larger errors before compensation.",
    );
  return readings.map((n) => 20 / n);
}

// Plan tool numbers and PrusaSlicer support selectors are one-based.
// Selector zero uses the current extruder.
export function layerTools(conf, assigned, support = conf.support_material) {
  const tools = new Set(assigned);
  if (
    support === "1" ||
    +conf.raft_layers > 0 ||
    +conf.support_material_enforce_layers > 0
  ) {
    for (const key of [
      "support_material_extruder",
      "support_material_interface_extruder",
    ]) {
      if (conf[key] === undefined) continue;
      const n = profileDecimal(conf[key]);
      if (n !== 0) tools.add(n);
    }
  }
  const count = conf.nozzle_diameter.split(",").length;
  if (
    !tools.size ||
    [...tools].some((t) => !Number.isInteger(t) || t < 1 || t > count)
  )
    throw Error("Invalid tool for layer height review.");
  return [...tools];
}

export function checkLayerHeights(conf, assigned) {
  const nozzles = conf.nozzle_diameter.split(",").map(profileDecimal);
  const nominal = profileDecimal(conf.layer_height);
  const raw = conf.first_layer_height;
  const first =
    raw === undefined
      ? undefined
      : raw.endsWith("%")
        ? (nominal * profileDecimal(raw.slice(0, -1))) / 100
        : profileDecimal(raw);
  if (first !== undefined && !(Number.isFinite(first) && first > 0))
    throw Error(
      "First layer height must be positive in millimetres or percent.",
    );
  function limits(key) {
    const values = (conf[key] ?? "0").split(",").map(profileDecimal);
    if (
      (values.length !== 1 && values.length !== nozzles.length) ||
      values.some((v) => !(v >= 0))
    )
      throw Error("Invalid layer height limits in " + key + ".");
    return values;
  }
  const min = limits("min_layer_height"),
    max = limits("max_layer_height");
  for (const tool of layerTools(conf, assigned)) {
    const i = tool - 1,
      d = nozzles[i];
    const low = min[i] ?? min[0],
      high = Math.min(d, (max[i] ?? max[0]) || d);
    if (nominal < low - 1e-9 || nominal > high + 1e-9)
      throw Error(
        "Tool " +
          tool +
          " layer height " +
          nominal +
          " mm outside " +
          low +
          "–" +
          high +
          " mm. Check the profile and tool assignment.",
      );
    if (first !== undefined && first > d + 1e-9)
      throw Error(
        "Tool " +
          tool +
          " first layer height " +
          first +
          " mm exceeds its " +
          d +
          " mm nozzle.",
      );
  }
}

// No user-supplied option names or free-form CLI arguments.
export function processProfile(ini, conf, settings = {}, assigned) {
  const diameters = conf.nozzle_diameter.split(",").map(Number);
  const supportConfig = { ...conf };
  for (const key of [
    "support_material_extruder",
    "support_material_interface_extruder",
  ]) {
    if (settings[key] !== undefined && settings[key] !== "")
      supportConfig[key] = String(settings[key]);
  }
  const active = assigned
    ? layerTools(
        supportConfig,
        assigned,
        settings.support_material || conf.support_material,
      ).map((t) => diameters[t - 1])
    : diameters;
  const limits = {
    layer_height: [0.05, Math.min(...active) * 0.8],
    perimeters: [1, 12],
    top_solid_layers: [1, 20],
    bottom_solid_layers: [1, 20],
    fill_density: [0, 99],
    support_material_threshold: [0, 90],
    support_material_interface_layers: [0, 10],
    support_material_extruder: [0, diameters.length],
    support_material_interface_extruder: [0, diameters.length],
    max_volumetric_speed: [0.1, 200],
  };
  const choices = {
    arc_fitting: ["disabled", "emit_center"],
    fill_pattern: ["grid", "gyroid", "cubic", "rectilinear", "honeycomb"],
    support_material: ["0", "1"],
    support_material_style: ["grid", "snug", "organic"],
    support_material_buildplate_only: ["0", "1"],
    support_material_auto: ["0", "1"],
  };
  for (const [key, value] of Object.entries(settings)) {
    if (value === "") continue;
    if (Object.hasOwn(limits, key)) {
      const [lo, hi] = limits[key];
      if (
        !Number.isFinite(value) ||
        value < lo ||
        value > hi ||
        (!["layer_height", "max_volumetric_speed"].includes(key) &&
          !Number.isInteger(value))
      )
        throw Error("Check " + key + " (" + lo + "–" + hi + ").");
    } else if (!Object.hasOwn(choices, key) || !choices[key].includes(value))
      throw Error("Invalid slicing option.");
    const line = key + " = " + value + (key === "fill_density" ? "%" : "");
    const pattern = new RegExp("^[ \\t]*" + key + "[ \\t]*=.*$", "m");
    ini = pattern.test(ini)
      ? ini.replace(pattern, line)
      : ini + "\n" + line + "\n";
  }
  return ini;
}
