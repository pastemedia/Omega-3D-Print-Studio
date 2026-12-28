// Inventory the complete application tree without following links or executing it.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  lstat,
  readdir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { join, relative, isAbsolute, sep } from "node:path";
import { pathToFileURL } from "node:url";

async function digest(path) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest("hex");
}
async function inventory(root, skip) {
  const info = await lstat(root);
  assert(
    info.isDirectory() && !info.isSymbolicLink(),
    "Expected a plain application directory",
  );
  const files = [];
  const seen = new Set();
  async function visit(dir) {
    for (const name of (await readdir(dir)).sort()) {
      const path = join(dir, name);
      const key = relative(root, path).split(sep).join("/");
      assert(!seen.has(key.toLowerCase()), "Duplicate Windows path: " + key);
      seen.add(key.toLowerCase());
      const entry = await lstat(path);
      assert(!entry.isSymbolicLink(), "Linked payload entry: " + key);
      if (entry.isDirectory()) {
        await visit(path);
        continue;
      }
      assert(entry.isFile(), "Unexpected payload entry: " + key);
      if (key === skip) {
        assert(entry.size > 0, "Empty uninstaller");
        continue;
      }
      files.push({ path: key, size: entry.size, sha256: await digest(path) });
    }
  }
  await visit(root);
  if (skip) assert(seen.has(skip.toLowerCase()), "Missing uninstaller");
  return files;
}
function compare(expected, actual) {
  const entries = new Map(expected.map((f) => [f.path, f]));
  for (const f of actual) {
    const ref = entries.get(f.path);
    assert(ref, "Unexpected payload file: " + f.path);
    assert(
      ref.size === f.size && ref.sha256 === f.sha256,
      "Changed payload file: " + f.path,
    );
    entries.delete(f.path);
  }
  if (entries.size)
    throw Error("Missing payload file: " + entries.keys().next().value);
  assert.equal(actual.length, expected.length, "Invalid manifest length");
}
function separate(a, b) {
  const rel = relative(a, b);
  return rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel);
}
export async function payload(action, directory, installed) {
  assert(
    ["create", "verify"].includes(action) && directory,
    "Expected create or verify and a release directory",
  );
  const { version, productName } = JSON.parse(
    await readFile(new URL("./package.json", import.meta.url), "utf8"),
  );
  const root = join(directory, "win-unpacked");
  const path = join(directory, "payload.json");
  const uninstaller = "Uninstall " + productName + ".exe";
  const files = await inventory(root);
  const paths = new Set(files.filter((f) => f.size).map((f) => f.path));
  for (const required of [
    productName + ".exe",
    "resources/app.asar",
    "resources/PrusaSlicer/prusa-slicer-console.exe",
  ])
    assert(paths.has(required), "Missing required file: " + required);
  assert(
    !files.some((f) => f.path.toLowerCase() === uninstaller.toLowerCase()),
    "Uninstaller in unpacked payload",
  );
  if (action === "create") {
    assert(
      installed === undefined,
      "Cannot create inventory from an installation",
    );
    await writeFile(
      path,
      JSON.stringify({ schema: 1, version, files }, null, 2) + "\n",
      { flag: "wx" },
    );
  } else {
    const manifest = JSON.parse(await readFile(path, "utf8"));
    assert(
      manifest.schema === 1 && manifest.version === version,
      "Wrong payload inventory version",
    );
    compare(manifest.files, files);
    if (installed !== undefined) {
      const a = await realpath(directory),
        b = await realpath(installed);
      assert(
        separate(a, b) && separate(b, a),
        "Installation must be separate from the release directory",
      );
      compare(files, await inventory(installed, uninstaller));
    }
  }
  return files.length;
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const count = await payload(...process.argv.slice(2));
    console.log("Payload files checked: " + count);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
