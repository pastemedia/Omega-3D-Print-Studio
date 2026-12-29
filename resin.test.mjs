import test from "node:test";
import assert from "node:assert/strict";
import { resinPlan, verifyResin } from "./resin.mjs";
import { part } from "./model.mjs";
import { zipSync, strToU8 } from "fflate";
const settings = { normal: 2.5, bottom: 22, fade: 5, step: 0.05, trees: false };
const project = {
  version: 1,
  bed: "Prusa SL1S SPEED",
  parts: [{ ...part("Box"), x: 10, w: 10, d: 10, h: 1 }],
};
test("resin translates to screen centre and applies both fade settings", () => {
  const { stl, ini } = resinPlan({ project, settings });
  const xs = Array.from({ length: 12 }, (_, i) =>
    new DataView(stl.buffer).getFloat32(96 + 50 * i, true),
  );
  assert.equal(Math.min(...xs), 69);
  assert.equal(Math.max(...xs), 79);
  assert.match(ini, /^faded_layers = 5$/m);
  assert.match(ini, /^material_ow_faded_layers = 5$/m);
});
test("resin rejects unsupported machines, unsafe settings and out-of-bed supports", () => {
  for (const patch of [
    { normal: 0 },
    { normal: 23 },
    { bottom: Infinity },
    { fade: 2.4 },
    { step: 0.3 },
    { trees: "1" },
  ])
    assert.throws(() =>
      resinPlan({ project, settings: { ...settings, ...patch } }),
    );
  assert.throws(() =>
    resinPlan({ project: { ...project, bed: "Mars 5 Ultra" }, settings }),
  );
  const edge = { ...project, parts: [{ ...project.parts[0], x: 56 }] };
  resinPlan({ project: edge, settings });
  assert.throws(
    () => resinPlan({ project: edge, settings: { ...settings, trees: true } }),
    /Allow/,
  );
});
test("postflight rejects incomplete or mismatched archives", () => {
  const plan = resinPlan({ project, settings });
  const config = {
    printerModel: "SL1S",
    jobDir: "plate",
    expTime: 2.5,
    expTimeFirst: 22,
    numFade: 5,
    layerHeight: 0.05,
    numFast: 20,
    numSlow: 0,
    usedMaterial: 0.1,
    printTime: 40,
  };
  const files = {
    "config.ini": strToU8(
      Object.entries(config)
        .map(([k, v]) => k + " = " + v)
        .join("\n"),
    ),
    "config.json": strToU8(JSON.stringify(config)),
    "prusaslicer.ini": strToU8(plan.ini),
  };
  const png = Buffer.alloc(80);
  for (let i = 0; i < 20; i++)
    files["plate" + String(i).padStart(5, "0") + ".png"] = png;
  const check = () => verifyResin(zipSync(files), plan);
  assert.throws(check, /resolution/);
  files["config.json"] = strToU8(JSON.stringify({ ...config, numFade: 10 }));
  assert.throws(check, /numFade/);
  files["config.json"] = strToU8(JSON.stringify(config));
  delete files["plate00004.png"];
  assert.throws(check, /layer count/);
});

import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { createRequire } from "node:module";
test("desktop save keeps the native suffix and drops stale output after failures", async () => {
  const handlers = {},
    electron = {
      app: { isPackaged: false },
      ipcMain: { handle: (name, fn) => (handlers[name] = fn) },
      dialog: {},
    };
  const writes = [];
  const fs = {
    access: async () => {},
    writeFile: async (path, bytes) => writes.push([path, bytes]),
  };
  const module = {};
  const require = createRequire(import.meta.url);
  const engine = {
    sliceResin: async (_, job) => {
      if (job.bad) throw Error("invalid");
      return { bytes: "archive", report: { ext: "sl1s" } };
    },
  };
  runInNewContext(
    await readFile(new URL("./desktop.cjs", import.meta.url), "utf8"),
    {
      module,
      __dirname: ".",
      require: (name) =>
        ({
          electron: electron,
          "node:fs/promises": fs,
          "./engine.cjs": engine,
        })[name] || require(name),
    },
  );
  const event = { sender: {} };
  module.exports({ webContents: event.sender });
  const save = handlers["job:save"],
    slice = handlers["job:slice"];
  await slice(event, { format: "resin" });
  let filePath = "test.gcode";
  electron.dialog.showSaveDialog = async (_, opts) => {
    assert.equal(opts.defaultPath, "plate.sl1s");
    return { filePath };
  };
  assert.equal(await save(event), false);
  filePath = "test.sl1s";
  assert.equal(await save(event), true);
  assert.deepEqual(writes, [["test.sl1s", "archive"]]);
  await slice(event, { format: "resin", bad: true });
  assert.equal(await save(event), false);
});
test("branching support density is bounded and requires supports", () => {
  for (const supportDensity of [0, 49, 201, 75.5, "100"])
    assert.throws(
      () =>
        resinPlan({
          project,
          settings: { ...settings, trees: true, supportDensity },
        }),
      /density/,
    );
  assert.throws(
    () =>
      resinPlan({ project, settings: { ...settings, supportDensity: 100 } }),
    /density/,
  );
  assert.match(
    resinPlan({
      project,
      settings: { ...settings, trees: true, supportDensity: 125 },
    }).ini,
    /support_points_density_relative = 125/,
  );
});
