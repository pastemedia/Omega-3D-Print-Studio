// Verify only locally built release candidates. Never execute an untrusted archive.
import { extractFile } from "@electron/asar";
import assert from "node:assert/strict";
import { readFile, readdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const resources = resolve(process.argv[2] || "dist/win-unpacked/resources");
const archive = join(resources, "app.asar");
const slicer =
  process.argv[3] || join(resources, "PrusaSlicer", "prusa-slicer-console.exe");
const meta = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const packaged = JSON.parse(extractFile(archive, "package.json").toString());
for (const key of ["version", "main", "name"])
  assert.equal(packaged[key], meta[key], key);
for (const name of ["scan.py", "requirements.txt"]) {
  const rel = join("photogrammetry", name);
  assert.deepEqual(
    await readFile(join(resources, rel)),
    await readFile(join(root, rel)),
  );
}
const files = meta.build.files.filter((f) => !f.includes("*"));
files.push(...(await readdir(root)).filter((f) => /^license.*\.txt$/.test(f)));
for (const file of files) {
  const built = await readFile(join(root, file));
  assert.ok(
    extractFile(archive, file).equals(built),
    "Stale packaged file " + file,
  );
}
assert.ok(
  extractFile(archive, "index.html")
    .toString()
    .replaceAll("\r\n", "\n")
    .includes("v" + meta.version + "\n"),
  "UI version mismatch",
);
console.log(
  "Verified",
  files.length,
  "application resources for",
  meta.version,
);
const temp = await mkdtemp(join(tmpdir(), "omega-verify-"));
try {
  const engine = join(temp, "engine.cjs");
  await writeFile(engine, extractFile(archive, "engine.cjs"), { flag: "wx" });
  const run = spawnSync(
    process.execPath,
    [join(root, "native-test.mjs"), slicer, join(root, "fixture.ini"), engine],
    { cwd: root, stdio: "inherit" },
  );
  if (run.error) throw run.error;
  assert.equal(run.status, 0, "Packaged slicing regression failed");
} finally {
  await rm(temp, { recursive: true, force: true });
}
