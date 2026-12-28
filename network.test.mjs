import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { createRequire } from "node:module";
import {
  destination,
  printerStatus,
  uploadJob,
  requireHeaterReview,
} from "./network.mjs";

const key = "example-api-key";
const file = {
  path: { uploadBlocks: [] },
  bytes: Buffer.from("; TEST ONLY\n"),
  ext: "gcode",
};
async function fixture(t, service, handler) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const data =
      req.method === "POST"
        ? await new Response(Buffer.concat(chunks), {
            headers: { "content-type": req.headers["content-type"] },
          }).formData()
        : null;
    requests.push({
      method: req.method,
      url: req.url,
      key: req.headers["x-api-key"],
      data,
    });
    handler(req, res, data);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return {
    requests,
    target: {
      host: "http://127.0.0.1:" + server.address().port,
      allowHttp: true,
      service,
      key,
    },
  };
}
for (const service of ["OctoPrint", "Moonraker"])
  test(
    service +
      " checks status and uploads original bytes without selecting or starting",
    async (t) => {
      const octo = service === "OctoPrint";
      const { target, requests } = await fixture(t, service, (_, res, data) => {
        if (!data)
          return res.end(
            JSON.stringify(
              octo
                ? { state: "Printing", progress: { completion: 42 } }
                : {
                    result: {
                      status: {
                        print_stats: { state: "Printing" },
                        display_status: { progress: 0.42 },
                      },
                    },
                  },
            ),
          );
        const name = data.get("file").name;
        res.writeHead(201);
        res.end(
          JSON.stringify(
            octo
              ? { done: true, files: { local: { name } } }
              : {
                  item: { path: name },
                  print_started: false,
                  print_queued: false,
                },
          ),
        );
      });
      assert.deepEqual(await printerStatus(target), {
        state: "Printing",
        percent: 42,
      });
      const result = await uploadJob(target, file);
      assert.match(result.file, /^Omega-[a-f0-9-]+\.gcode$/);
      assert.equal(requests.length, 2);
      assert.equal(
        requests[0].url,
        octo ? "/api/job" : "/printer/objects/query?print_stats&display_status",
      );
      assert.equal(
        requests[1].url,
        octo ? "/api/files/local" : "/server/files/upload",
      );
      assert.ok(requests.every((r) => r.key === key));
      const { data } = requests[1];
      assert.equal(data.get("print"), "false");
      assert.equal(
        data.get(octo ? "select" : "root"),
        octo ? "false" : "gcodes",
      );
      assert.deepEqual(
        Buffer.from(await data.get("file").arrayBuffer()),
        file.bytes,
      );
    },
  );
test("rejects embedded credentials, URL paths, unapproved HTTP and non-G-code", async () => {
  const target = {
    host: "https://printer.local:8443",
    service: "OctoPrint",
    key,
  };
  assert.equal(destination(target), target.host);
  for (const host of [
    "https://u:p@printer",
    "https://host/sub",
    "http://192.168.1.9",
    "file:///tmp",
    "https://host?bad",
    "https://host#frag",
  ])
    assert.throws(() => destination({ ...target, host }));
  assert.throws(() =>
    destination({ ...target, host: "http://example.org", allowHttp: true }),
  );
  await assert.rejects(
    uploadJob(target, { ...file, ext: "sl1" }),
    /native FDM/,
  );
});
test("redirects cannot forward API keys and failure messages omit response bodies", async (t) => {
  const { requests, target } = await fixture(t, "OctoPrint", (_, res) => {
    if (requests.length === 1) res.writeHead(302, { Location: "/bad" });
    else res.writeHead(403);
    res.end(key);
  });
  await assert.rejects(printerStatus(target), /Redirects/);
  assert.equal(requests.length, 1);
  await assert.rejects(
    printerStatus(target),
    (e) => e.message.includes("403") && !e.message.includes(key),
  );
});
test("invalid upload receipt never reports success", async (t) => {
  const { target } = await fixture(t, "Moonraker", (_, res) =>
    res.end('{"item":{"path":"wrong.gcode"}}'),
  );
  await assert.rejects(uploadJob(target, file), /receipt/);
});
test("desktop ties each transfer to a recent check, consent, destination and native slice", async () => {
  const handlers = {},
    event = { sender: {} },
    module = {};
  const require = createRequire(import.meta.url);
  let currentTrial;
  let response = 0,
    sends = 0;
  const mocks = {
    electron: {
      app: { isPackaged: false },
      ipcMain: { handle: (k, v) => (handlers[k] = v) },
      dialog: {
        showOpenDialog: async () => ({ filePaths: ["fixture.ini"] }),
        showMessageBox: async (_, options) => {
          assert.match(options.detail, /verify shutdown/);
          return { response };
        },
      },
    },
    "node:fs/promises": {
      access: async () => {},
      stat: async () => ({ size: 1 }),
      readFile: async () => "",
    },
    "./engine.cjs": {
      destination,
      requireHeaterReview,
      printerStatus: async () => ({ state: "Ready" }),
      uploadJob: async (_, out) => {
        sends++;
        assert.equal(out.bytes, file.bytes);
        return { file: "test.gcode" };
      },
      sliceNative: async () => ({
        ...file,
        report: {
          path: file.path,
          flowTrial: currentTrial,
          warnings: ["verify shutdown"],
        },
      }),
      sliceResin: async () => ({ bytes: "resin", report: { ext: "sl1" } }),
    },
  };
  runInNewContext(
    await readFile(new URL("./desktop.cjs", import.meta.url), "utf8"),
    { module, __dirname: ".", require: (n) => mocks[n] || require(n) },
  );
  module.exports({ webContents: event.sender });
  const target = { host: "https://printer.local", service: "Moonraker", key };
  const send = (token, host = target.host) =>
    handlers["job:network"](event, { target: { ...target, host }, token });
  const check = async () => (await send()).token;
  const slice = () =>
    handlers["job:slice"](event, { project: { bed: "Prusa MK4S" } });
  assert.ok((await send()).error);
  await slice();
  assert.match((await send(await check())).error, /cancelled/);
  response = 1;
  assert.ok((await send(await check(), "https://elsewhere.local")).error);
  const stale = await check();
  await slice();
  assert.ok((await send(stale)).error);
  const token = await check();
  assert.equal((await send(token)).file, "test.gcode");
  assert.ok((await send(token)).error);
  const previous = await check();
  const tile = { tile: true, tool: 1, percent: -2, adjusted: 0.98 };
  // Keep the installed function reference and vary the in-memory fixture.
  currentTrial = tile;
  await slice();
  assert.ok((await send(previous)).error);
  mocks.electron.dialog.showSaveDialog = async (_, options) => {
    assert.equal(options.defaultPath, "flow-tool-1-0.98.gcode");
    return {};
  };
  assert.equal(await handlers["job:save"](event), false);
  mocks.electron.dialog.showMessageBox = async (_, options) => {
    assert.match(options.message, /flow test tile/);
    return { response: 0 };
  };
  assert.match((await send(await check())).error, /cancelled/);
  await handlers["job:slice"](event, { format: "resin" });
  assert.ok((await send()).error);
  assert.equal(sends, 1);
});
test("missing or unresolved heater checks stop both services before HTTP", async (t) => {
  for (const service of ["OctoPrint", "Moonraker"]) {
    const { target, requests } = await fixture(t, service, (_, res) =>
      res.end(),
    );
    for (const path of [
      undefined,
      { uploadBlocks: ["T0 · 200 °C at line 50"] },
    ]) {
      await assert.rejects(
        uploadJob(target, { ...file, path }),
        /Heater review missing|Upload held.*T0.*50/,
      );
    }
    assert.equal(requests.length, 0);
  }
});
