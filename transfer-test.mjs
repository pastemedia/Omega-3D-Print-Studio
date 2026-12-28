// Exercise the desktop IPC handlers and built engine on loopback only.
// Dialogs are simulated, the slicer and HTTP multipart exchange are real.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { part } from "./model.mjs";
const require = createRequire(import.meta.url);
const engine = require("./engine.cjs");
const executable = process.argv[2];
assert.ok(executable, "Pass an absolute path to the slicer executable.");
const handlers = {},
  window = { webContents: {} },
  event = { sender: window.webContents },
  module = {};
let source, received, confirmation;
const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/api/job")
    return res.end(
      JSON.stringify({ state: "Operational", progress: { completion: null } }),
    );
  if (req.method !== "POST" || req.url !== "/api/files/local") {
    res.writeHead(404);
    return res.end();
  }
  const chunks = [];
  for await (const bytes of req) chunks.push(bytes);
  const form = await new Response(Buffer.concat(chunks), {
    headers: { "Content-Type": req.headers["content-type"] },
  }).formData();
  const file = form.get("file");
  received = {
    print: form.get("print"),
    select: form.get("select"),
    bytes: Buffer.from(await file.arrayBuffer()),
  };
  res.writeHead(201);
  res.end(
    JSON.stringify({ done: true, files: { local: { name: file.name } } }),
  );
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const target = {
    service: "OctoPrint",
    host: "http://127.0.0.1:" + server.address().port,
    allowHttp: true,
    key: "test-only",
  };
  let crossing = false,
    cold = false,
    badProfile = false,
    hold = false;
  const mocks = {
    electron: {
      app: { isPackaged: false },
      ipcMain: { handle: (name, fn) => (handlers[name] = fn) },
      dialog: {
        showOpenDialog: async () => ({ filePaths: ["fixture.ini"] }),
        showMessageBox: async (_, opts) => {
          confirmation = opts;
          return { response: 1 };
        },
      },
    },
    "node:path": { join: () => executable },
    "./engine.cjs": {
      ...engine,
      sliceNative: async (...args) => {
        // Deliberately unsafe synthetic paths, only ever checked on loopback.
        if (crossing)
          args[1] +=
            "\nlayer_gcode = ;TYPE:Perimeter\\nG1 X20 Y20 Z2 F600\\nG1 X40 E1\\nG1 Y10\\nG1 X30 Z1\\nG1 Y30\\nG1 Z[layer_z]\n";
        if (crossing === "extrude")
          args[1] = args[1].replace("G1 Y30", "G1 Y30 E2");
        if (crossing === "housing")
          args[1] = args[1].replace("G1 X30 Z1", "G1 X44 Z1");
        if (crossing === "offset")
          args[1] = args[1].replace("G1 X30 Z1", "G1 X40.25 Z1");
        if (cold)
          args[1] +=
            "\nlayer_gcode = M104 T0 S" + (cold === "standby" ? 145 : 0) + "\n";
        if (hold)
          args[1] = args[1].replace(
            "end_gcode = M104 S0",
            hold === "preset"
              ? "end_gcode = M104 I1 S0"
              : "end_gcode = M104 T0 S201",
          );
        if (badProfile === "first")
          args[1] = args[1].replace(
            "first_layer_height = 0.2",
            "first_layer_height = 250%",
          );
        else if (badProfile === "bed")
          args[1] = args[1].replace("bed_shape = 0x0", "bed_shape = x0");
        else if (badProfile)
          args[1] = args[1].replace(
            "end_gcode = M104 S0",
            "end_gcode = M104 S321",
          );
        const result = await engine.sliceNative(...args);
        source = result.bytes;
        return result;
      },
    },
  };
  runInNewContext(await readFile("./desktop.cjs", "utf8"), {
    module,
    __dirname: ".",
    require: (n) => mocks[n] || require(n),
  });
  module.exports(window);
  const p = { ...part("Box"), w: 12, d: 12, h: 1 };
  const job = {
    project: { bed: "Prusa XL 2T", version: 1, parts: [p] },
    slots: { [p.color]: 1 },
    width: 45,
    rates: [1200, 1200],
  };
  assert.ok((await handlers["job:layer"](event, 1)).error);
  const result = await handlers["job:slice"](event, job);
  assert.ok(!result.error, result.error);
  const first = await handlers["job:layer"](event, 1);
  assert.ok(first.segments.length > 0);
  assert.ok((await handlers["job:layer"]({ sender: {} }, 1)).error);
  assert.ok((await handlers["job:layer"](event, 0)).error);
  const status = await handlers["job:network"](event, { target });
  assert.ok(status.token, status.error);
  const receipt = await handlers["job:network"](event, {
    target,
    token: status.token,
  });
  assert.ok(receipt.file, receipt.error);
  assert.ok(
    confirmation.message.includes(target.host) &&
      confirmation.message.includes(job.project.bed),
  );
  assert.equal(confirmation.defaultId, 0);
  assert.equal(received.print, "false");
  assert.equal(received.select, "false");
  assert.deepEqual(received.bytes, Buffer.from(source));
  hold = true;
  received = confirmation = undefined;
  const held = await handlers["job:slice"](event, job);
  assert.match(held.report.path.uploadBlocks.join(" "), /T0.*201.*line/);
  assert.match(
    (await handlers["job:network"](event, { target })).error,
    /Upload held/,
  );
  assert.match(
    (await handlers["job:network"](event, { target, token: status.token }))
      .error,
    /Upload held/,
  );
  assert.equal(confirmation, undefined);
  assert.equal(received, undefined);
  assert.ok((await handlers["job:layer"](event, 1)).segments.length);
  hold = "preset";
  const preset = await handlers["job:slice"](event, job);
  assert.ok(!preset.error, preset.error);
  assert.match(
    preset.report.path.uploadBlocks.join(" "),
    /Unverified heater command M104/,
  );
  assert.match(
    (await handlers["job:network"](event, { target, token: status.token }))
      .error,
    /Upload held/,
  );
  assert.equal(confirmation, undefined);
  assert.equal(received, undefined);
  assert.ok((await handlers["job:layer"](event, 1)).segments.length);
  hold = false;
  cold = true;
  const interrupted = await handlers["job:slice"](event, job);
  assert.ok(!interrupted.error, interrupted.error);
  // The slicer inserts layer_gcode after the first layer in this profile.
  const lines = source.toString().split(/\r?\n/);
  const shutdown = lines.findIndex((line) => line.startsWith("M104 T0 S0"));
  assert.ok(shutdown > 0);
  const move = lines.findIndex(
    (line, i) => i > shutdown && /^G1 .*?[XY].* E[.0-9]/.test(line),
  );
  assert.ok(move > shutdown);
  const layer = lines
    .slice(0, move)
    .filter((l) => l === ";LAYER_CHANGE").length;
  assert.equal(layer, 2);
  assert.deepEqual(interrupted.report.path.uploadBlocks, [
    "T0 extrusion without a positive explicit heater target at layer " +
      layer +
      " · line " +
      (move + 1),
  ]);
  assert.match(
    (await handlers["job:network"](event, { target })).error,
    /Upload held/,
  );
  assert.equal(confirmation, undefined);
  assert.equal(received, undefined);
  assert.ok((await handlers["job:layer"](event, 1)).segments.length);
  cold = "standby";
  const standby = await handlers["job:slice"](event, job);
  assert.ok(!standby.error, standby.error);
  assert.match(
    standby.report.path.uploadBlocks.join(" "),
    /T0 extrusion target 145 °C below 170 °C at layer 2/,
  );
  assert.match(
    (await handlers["job:network"](event, { target, token: status.token }))
      .error,
    /Upload held/,
  );
  assert.equal(confirmation, undefined);
  assert.equal(received, undefined);
  assert.ok((await handlers["job:layer"](event, 2)).segments.length);
  cold = false;
  crossing = true;
  const low = await handlers["job:slice"](event, job);
  assert.ok(!low.error, low.error);
  const hit = low.report.path.nozzleReview.hits[0];
  assert.ok(hit, "Expected a crossing in the generated profile");
  const raw = source.toString().split(/\r?\n/);
  assert.match(raw[hit.source - 1], /^G1 X40 E1/);
  assert.match(raw[hit.line - 1], /^G1 Y30/);
  assert.match(
    (await handlers["job:network"](event, { target })).error,
    /Upload held.*Low nozzle travel/,
  );
  assert.equal(confirmation, undefined);
  assert.equal(received, undefined);
  crossing = "offset";
  const offset = await handlers["job:slice"](event, job);
  assert.ok(!offset.error, offset.error);
  const near = offset.report.path.nozzleReview.hits[0];
  assert.ok(Math.abs(near.separation - 0.25) < 1e-8);
  assert.equal(near.diameter, 0.4);
  assert.match(
    (await handlers["job:network"](event, { target })).error,
    /Upload held.*near extrusion line/,
  );
  assert.equal(received, undefined);
  assert.equal(confirmation, undefined);
  crossing = "housing";
  const head = { radius: 5, height: 0.5 };
  const housing = await handlers["job:slice"](event, { ...job, head });
  assert.ok(!housing.error, housing.error);
  assert.deepEqual(housing.report.path.nozzleReview.hits[0].head, head);
  assert.match(
    (await handlers["job:network"](event, { target })).error,
    /Upload held.*Head envelope conflict/,
  );
  assert.equal(received, undefined);
  assert.equal(confirmation, undefined);
  crossing = "extrude";
  const extrude = await handlers["job:slice"](event, job);
  assert.ok(!extrude.error, extrude.error);
  assert.ok(extrude.report.path.nozzleReview.hits[0].deposit);
  assert.match(
    (await handlers["job:network"](event, { target })).error,
    /Upload held.*Low extrusion/,
  );
  assert.equal(received, undefined);
  assert.equal(confirmation, undefined);
  crossing = false;
  badProfile = "first";
  const oversized = await handlers["job:slice"](event, job);
  assert.match(oversized.error, /Tool 1 first layer height 0.5 mm exceeds/);
  assert.ok((await handlers["job:layer"](event, 1)).error);
  assert.equal(await handlers["job:save"](event), false);
  assert.ok((await handlers["job:network"](event, { target })).error);
  assert.equal(confirmation, undefined);
  assert.equal(received, undefined);
  badProfile = "bed";
  const invalid = await handlers["job:slice"](event, job);
  assert.match(invalid.error, /build volume differs/);
  assert.ok((await handlers["job:layer"](event, 1)).error);
  assert.equal(await handlers["job:save"](event), false);
  assert.ok((await handlers["job:network"](event, { target })).error);
  assert.equal(confirmation, undefined);
  assert.equal(received, undefined);
  badProfile = true;
  const failed = await handlers["job:slice"](event, job);
  assert.match(failed.error, /Nozzle target outside/);
  assert.ok((await handlers["job:layer"](event, 1)).error);
  assert.equal(await handlers["job:save"](event), false);
  assert.ok((await handlers["job:network"](event, { target })).error);
  console.log(
    "Loopback G-code verified",
    result.report.path.heaters.length + " heaters checked",
    "·",
    result.report.layers,
    "layers",
  );
} finally {
  server.close();
}
