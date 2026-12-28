import { to3MF } from "./formats.mjs";
import { unzipSync, zipSync, strToU8 } from "fflate";
import { beds, mesh, check, valid } from "./model.mjs";
import { Box3 } from "three";
export const machines = {
  "Prusa MK4S": { models: ["MK4S"], tools: 1 },
  "Prusa MK4S MMU3": { models: ["MK4SMMU3"], tools: 5, mmu: true },
  "Prusa XL 2T": { models: ["XL2", "XL2IS"], tools: 2 },
  "Prusa XL 5T": { models: ["XL5", "XL5IS"], tools: 5 },
};
export function assignedPlate(project, slots, tower) {
  const files = unzipSync(to3MF(project));
  const xml = project.parts
    .map((p, i) => {
      const tool = slots[p.color];
      if (
        !Number.isInteger(tool) ||
        tool < 1 ||
        tool > machines[project.bed].tools
      )
        throw Error("Invalid tool assignment.");
      const g = mesh(p).geometry;
      const last = (g.index?.count ?? g.attributes.position.count) / 3 - 1;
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
export function profileFor(name, ini) {
  const spec = machines[name];
  if (!spec || ini.length > 2000000 || /[\0]/.test(ini))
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
    .map((p) => p.split("x").map(Number).join("x"));
  if (
    !spec.models.includes(conf.printer_model) ||
    +conf.max_print_height !== h ||
    points?.join() !== ["0x0", w + "x0", w + "x" + d, "0x" + d].join()
  )
    throw Error("Printer ID or build volume differs from " + name + ".");
  const nozzles = conf.nozzle_diameter?.split(",").map(Number);
  if (
    nozzles?.length !== spec.tools ||
    nozzles.some((n) => !(n > 0 && n <= 2)) ||
    !!spec.mmu !== (conf.single_extruder_multi_material === "1")
  )
    throw Error("Extruder configuration does not match " + name + ".");
  if (
    !conf.start_gcode ||
    !conf.end_gcode ||
    !(+conf.layer_height > 0) ||
    (conf.printer_technology && conf.printer_technology !== "FFF")
  )
    throw Error("Missing FFF start, end or layer settings.");
  return conf;
}
export function planPlate(project, slots, width = 45) {
  if (!valid(project) || !Object.hasOwn(machines, project.bed))
    throw Error("Select a supported production printer.");
  const bed = beds[project.bed],
    objects = project.parts.map(mesh);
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
  const tools = [...new Set(project.parts.map((o) => slots[o.color]))];
  if (
    tools.some(
      (n) => !Number.isInteger(n) || n < 1 || n > machines[project.bed].tools,
    )
  )
    throw Error("Tool outside printer range.");
  if (tools.length === 1) return { tools, tower: null };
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
        return { tools, tower: { x, y, width } };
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
export function calibration(readings) {
  if (
    readings.length !== 3 ||
    readings.some((n) => !Number.isFinite(n) || n < 19 || n > 21)
  )
    throw Error(
      "Enter three readings from 19 to 21 mm. Investigate larger errors before compensation.",
    );
  return readings.map((n) => 20 / n);
}

// Conservative check for PrusaSlicer's annotated linear tower paths, not a firmware simulator.
export function checkTower(text, tower) {
  if (!tower) return;
  let active = false,
    x,
    y,
    seen = false;
  for (const match of text.matchAll(/^(?:;TYPE:[^\r\n]*|G[01] [^;\r\n]*)/gm)) {
    const line = match[0];
    if (line.startsWith(";TYPE:")) {
      active = line.trim() === ";TYPE:Wipe tower";
      continue;
    }
    const xy = line.match(/ X(-?[\d.]+)/),
      yy = line.match(/ Y(-?[\d.]+)/);
    if (xy) x = Number(xy[1]);
    if (yy) y = Number(yy[1]);
    if (
      !active ||
      (!xy && !yy) ||
      !(Number(line.match(/ E(-?[\d.]+)/)?.[1]) > 0)
    )
      continue;
    seen = true;
    if (
      !(
        x >= tower.x - 8 &&
        x <= tower.x + tower.width + 8 &&
        y >= tower.y - 8 &&
        y <= tower.y + 78
      )
    )
      throw Error(
        "Tower extrusion outside reserved space. Adjust wipe settings or placement.",
      );
  }
  if (!seen) throw Error("No annotated tower extrusion found.");
}

// No user-supplied option names or free-form CLI arguments.
export function processProfile(ini, conf, settings = {}) {
  const limits = {
    layer_height: [
      0.05,
      Math.min(...conf.nozzle_diameter.split(",").map(Number)) * 0.8,
    ],
    perimeters: [1, 12],
    top_solid_layers: [1, 20],
    bottom_solid_layers: [1, 20],
    fill_density: [0, 99],
  };
  const choices = {
    fill_pattern: ["grid", "gyroid", "cubic", "rectilinear", "honeycomb"],
    support_material: ["0", "1"],
  };
  for (const [key, value] of Object.entries(settings)) {
    if (value === "") continue;
    if (Object.hasOwn(limits, key)) {
      const [lo, hi] = limits[key];
      if (
        !Number.isFinite(value) ||
        value < lo ||
        value > hi ||
        (key !== "layer_height" && !Number.isInteger(value))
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
