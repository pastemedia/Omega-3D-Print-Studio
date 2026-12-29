import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  rm,
  writeFile,
  cp,
  unlink,
  symlink,
  readFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { payload } from "./payload.mjs";
const app = JSON.parse(await readFile("package.json")).productName + ".exe";
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "omega payload "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const release = join(dir, "candidate");
  const root = join(release, "win-unpacked");
  const installed = join(dir, "installation");
  await mkdir(join(root, "resources/PrusaSlicer"), { recursive: true });
  for (const name of [
    app,
    "resources/app.asar",
    "resources/PrusaSlicer/prusa-slicer-console.exe",
    "ffmpeg.dll",
    "resources/PrusaSlicer/printer.ini",
    ".hidden",
  ])
    await writeFile(join(root, name), "fixture");
  await cp(root, installed, { recursive: true });
  const uninstall = join(installed, "Uninstall " + app);
  await writeFile(uninstall, "test");
  assert.equal(await payload("create", release), 6);
  return {
    root,
    release,
    installed,
    uninstall,
    verify: () => payload("verify", release, installed),
  };
}
test("verify unpacked and installed files without overwriting inventory", async (t) => {
  const { release, verify } = await fixture(t);
  assert.equal(await payload("verify", release), 6);
  assert.equal(await verify(), 6);
  await assert.rejects(payload("create", release), { code: "EEXIST" });
});
for (const [label, edit, pattern] of [
  [
    "missing library",
    (f) => unlink(join(f.installed, "ffmpeg.dll")),
    /Missing payload/,
  ],
  [
    "changed printer resource",
    (f) =>
      writeFile(
        join(f.installed, "resources/PrusaSlicer/printer.ini"),
        "altered",
      ),
    /Changed payload/,
  ],
  [
    "unexpected library",
    (f) => writeFile(join(f.installed, "other.dll"), "fixture"),
    /Unexpected payload/,
  ],
  [
    "hidden file",
    (f) => unlink(join(f.installed, ".hidden")),
    /Missing payload/,
  ],
  ["missing uninstaller", (f) => unlink(f.uninstall), /Missing uninstaller/],
  ["empty uninstaller", (f) => writeFile(f.uninstall, ""), /Empty uninstaller/],
  [
    "changed source",
    (f) => writeFile(join(f.root, "ffmpeg.dll"), "altered"),
    /Changed payload/,
  ],
  [
    "invalid inventory",
    (f) => writeFile(join(f.release, "payload.json"), "{}"),
    /Wrong payload/,
  ],
  [
    "linked directory",
    (f) => symlink(f.root, join(f.installed, "link"), "junction"),
    /Linked payload/,
  ],
])
  test("reject " + label, async (t) => {
    const f = await fixture(t);
    await edit(f);
    await assert.rejects(f.verify(), pattern);
  });
test("unpacked source cannot masquerade as an installation", async (t) => {
  const { release, root } = await fixture(t);
  await assert.rejects(payload("verify", release, root), /separate/);
});

test("workspace footer matches the application version before packaging", async () => {
  const { readFile } = await import("node:fs/promises");
  const version = JSON.parse(await readFile("package.json", "utf8")).version;
  const html = await readFile("index.html", "utf8");
  assert.ok(html.replaceAll("\r\n", "\n").includes("v" + version + "\n"));
});
