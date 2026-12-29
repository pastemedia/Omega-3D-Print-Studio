import { islandScan } from "./islands.mjs";
import { crc32 } from "node:zlib";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, stat, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Group } from "three";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { unzipSync, strFromU8 } from "fflate";
import { check, mesh, valid } from "./model.mjs";
import { slaMachines } from "./sla.mjs";

export function resinPlan({ project, settings }) {
  if (!valid(project) || !Object.hasOwn(slaMachines, project.bed))
    throw Error("Choose a supported Prusa resin printer.");
  const spec = slaMachines[project.bed];
  const { step, normal, bottom, fade, trees, supportDensity } = settings;
  if (
    supportDensity !== undefined &&
    (!trees ||
      !Number.isInteger(supportDensity) ||
      supportDensity < 50 ||
      supportDensity > 200)
  )
    throw Error(
      "Choose branching supports and a whole point density from 50 to 200%.",
    );
  if (
    ![0.025, 0.05, 0.1].includes(step) ||
    !Number.isFinite(normal) ||
    normal < 1 ||
    normal > 60 ||
    !Number.isFinite(bottom) ||
    bottom < normal ||
    bottom > 180 ||
    !Number.isInteger(fade) ||
    fade < 0 ||
    fade > 100 ||
    typeof trees !== "boolean"
  )
    throw Error("Check exposure, layer height and fade count.");
  const group = new Group();
  const [w, d, h] = spec.bed;
  const margin = trees ? 10 : 0;
  let top = 0,
    total = 0;
  for (const part of project.parts) {
    const body = mesh(part);
    total +=
      (body.geometry.index?.count ?? body.geometry.attributes.position.count) /
      3;
    if (total > 2000000)
      throw Error("Resin plate exceeds two million triangles.");
    group.add(body);
  }
  const status = check(group.children, [
    w - margin * 2,
    d - margin * 2,
    h - (trees ? 7 : 0),
  ]);
  if (status !== "Within build volume")
    throw Error(
      status +
        (trees
          ? " · Allow 10 mm around the plate and 7 mm above for supports."
          : ""),
    );
  // The visible bed is inset from the LCD. Translate to screen coordinates
  // once and preserve the entire plate as a single STL in the CLI.
  group.position.set(spec.width / 2, spec.depth / 2, 0);
  group.updateMatrixWorld(true);
  const stl = new STLExporter().parse(group, { binary: true });
  for (let i = 0; i < total; i++)
    for (let j = 0; j < 3; j++)
      top = Math.max(top, stl.getFloat32(104 + i * 50 + 12 * j, true));
  const x = +((spec.width - w) / 2).toFixed(3),
    y = +((spec.depth - d) / 2).toFixed(3);
  const config = {
    printer_technology: "SLA",
    printer_model: spec.model,
    printer_variant: "default",
    sla_archive_format: "SL1",
    bed_shape: `${x}x${y},${x + w}x${y},${x + w}x${y + d},${x}x${y + d}`,
    max_print_height: h,
    display_width: spec.width,
    display_height: spec.depth,
    display_orientation: "portrait",
    display_pixels_x: 2560,
    display_pixels_y: spec.pixels,
    display_mirror_x: 1,
    display_mirror_y: 0,
    layer_height: step,
    initial_layer_height: step,
    exposure_time: normal,
    initial_exposure_time: bottom,
    faded_layers: fade,
    material_ow_faded_layers: fade,
    min_exposure_time: 1,
    max_exposure_time: 120,
    min_initial_exposure_time: 1,
    max_initial_exposure_time: 300,
    supports_enable: +trees,
    ...(supportDensity === undefined
      ? {}
      : {
          support_points_density_relative: supportDensity,
          material_ow_support_points_density_relative: supportDensity,
        }),
    pad_enable: +trees,
    support_tree_type: "branching",
    branchingsupport_object_elevation: 5,
    pad_wall_thickness: 2,
    pad_wall_height: 0,
    pad_around_object: 0,
    hollowing_enable: 0,
  };
  const ini =
    Object.entries(config)
      .map(([k, v]) => k + " = " + v)
      .join("\n") + "\n";
  return {
    spec,
    config,
    ini,
    stl: new Uint8Array(stl.buffer),
    top,
    ext: spec.model.toLowerCase(),
  };
}

function* verifyLayers(bytes, { spec, config, top, ext }) {
  const elevation = config.supports_enable ? 7 : 0;
  const scan = islandScan(spec, config.layer_height, elevation);
  const names = new Set();
  const batches = [],
    sizes = new Map();
  let batchBytes = 0,
    count = 0;
  const metadata = unzipSync(bytes, {
    filter: (f) => {
      if (names.has(f.name)) throw Error("Duplicate archive member.");
      names.add(f.name);
      if (/^plate\d{5}\.png$/.test(f.name)) {
        count++;
        if (f.originalSize < 50 || f.originalSize > 8000000)
          throw Error("Invalid layer file size.");
        sizes.set(f.name, f.originalSize);
        return false;
      }
      if (
        ["config.json", "config.ini", "prusaslicer.ini"].includes(f.name) &&
        f.originalSize < 1000000
      )
        return true;
      throw Error("Unexpected archive member: " + f.name);
    },
  });
  const info = JSON.parse(strFromU8(metadata["config.json"]));
  const parse = (name) =>
    Object.fromEntries(
      strFromU8(metadata[name])
        .split(/\r?\n/)
        .filter((l) => l.includes(" = "))
        .map((l) => l.split(" = ")),
    );
  const saved = parse("prusaslicer.ini"),
    legacy = parse("config.ini");
  for (const key of [
    "printer_model",
    "display_orientation",
    "display_pixels_x",
    "display_pixels_y",
    "display_mirror_x",
    "display_mirror_y",
    "supports_enable",
    "pad_enable",
    "layer_height",
    "initial_layer_height",
    "display_width",
    "display_height",
    "support_tree_type",
    ...(config.support_points_density_relative === undefined
      ? []
      : ["support_points_density_relative"]),
  ]) {
    if (String(config[key]) !== saved[key])
      throw Error("Archive mismatch for " + key);
  }
  const expected = {
    printerModel: spec.model,
    jobDir: "plate",
    expTime: config.exposure_time,
    expTimeFirst: config.initial_exposure_time,
    numFade: config.faded_layers,
    layerHeight: config.layer_height,
  };
  for (const [k, v] of Object.entries(expected))
    if (info[k] !== v || String(v) !== legacy[k])
      throw Error("Archive mismatch for " + k);
  if (
    !count ||
    count !== info.numFast + info.numSlow ||
    Math.abs(count * config.layer_height - top - elevation) >
      config.layer_height + 0.001 ||
    count * config.layer_height > spec.bed[2] + 0.001 ||
    !(info.usedMaterial > 0) ||
    !(info.printTime > 0)
  )
    throw Error("Unexpected layer count, Z range or material usage.");
  const mask = (i) => "plate" + String(i).padStart(5, "0") + ".png";
  for (let i = 0; i < count; i++)
    if (!names.has(mask(i))) throw Error("Missing resin layer.");
  // ZIP directory order need not match actual print order.
  for (let i = 0; i < count; i++) {
    const name = mask(i),
      size = sizes.get(name);
    if (!batches.length || batchBytes + size > 32000000) {
      batches.push(new Set());
      batchBytes = 0;
    }
    batches.at(-1).add(name);
    batchBytes += size;
  }
  // Cap expanded archive data while checking every PNG, including
  // intermediate layers where a damaged chunk may otherwise go unnoticed.
  for (const batch of batches) {
    const masks = unzipSync(bytes, { filter: (f) => batch.has(f.name) });
    for (const name of batch) {
      const png = Buffer.from(masks[name]);
      if (
        png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
        png.toString("ascii", 12, 16) !== "IHDR" ||
        png.readUInt32BE(8) !== 13 ||
        png.readUInt32BE(16) !== spec.pixels ||
        png.readUInt32BE(20) !== 2560 ||
        png[24] !== 8 ||
        png[25] !== 0
      )
        throw Error("Layer resolution or colour mismatch.");
      let offset = 8,
        hasData = false,
        end = false;
      while (offset + 12 <= png.length) {
        const length = png.readUInt32BE(offset);
        const next = offset + 12 + length;
        const tag = png.toString("ascii", offset + 4, offset + 8);
        if (
          next > png.length ||
          crc32(png.subarray(offset + 4, next - 4)) !==
            png.readUInt32BE(next - 4)
        )
          throw Error("Damaged PNG chunk in " + name);
        offset = next;
        if (tag === "IDAT" && length) hasData = true;
        if (tag === "IEND") {
          end = length === 0;
          break;
        }
      }
      if (!hasData || !end || offset !== png.length)
        throw Error("Incomplete mask " + name);
      scan.add(png);
      yield;
    }
  }
  return {
    ext,
    layers: count,
    ml: info.usedMaterial,
    seconds: info.printTime,
    pixels: spec.pixels,
    islands: scan.result,
  };
}

export function verifyResin(bytes, plan) {
  const layers = verifyLayers(bytes, plan);
  for (;;) {
    const item = layers.next();
    if (item.done) return item.value;
  }
}
export async function reviewResin(bytes, plan) {
  const layers = verifyLayers(bytes, plan);
  let next = Date.now() + 25;
  for (;;) {
    const item = layers.next();
    if (item.done) return item.value;
    if (Date.now() >= next) {
      await new Promise((resolve) => setImmediate(resolve));
      next = Date.now() + 25;
    }
  }
}
export async function sliceResin(exe, job) {
  const plan = resinPlan(job);
  const cwd = await mkdtemp(join(tmpdir(), "omega-sla-"));
  try {
    const name = "plate." + plan.ext;
    await writeFile(join(cwd, "plate.stl"), plan.stl);
    await writeFile(join(cwd, "resin.ini"), plan.ini);
    await promisify(execFile)(
      exe,
      [
        "--load",
        "resin.ini",
        "--dont-arrange",
        "--export-sla",
        "-o",
        name,
        "plate.stl",
      ],
      { cwd, timeout: 300000, maxBuffer: 4000000, windowsHide: true },
    );
    const path = join(cwd, name);
    if ((await stat(path)).size > 256000000)
      throw Error("Archive exceeds 256 MB.");
    const bytes = await readFile(path);
    return { bytes, report: await reviewResin(bytes, plan) };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
