// Test only the freshly installed, hash-checked preview on the disposable runner.
import { _electron as electron } from "playwright-core";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const [executablePath, project] = process.argv.slice(2);
assert(
  process.platform === "win32" &&
    process.env.RUNNER_ENVIRONMENT === "github-hosted" &&
    executablePath &&
    project,
  "Use the Windows preview workflow",
);
const metadata = JSON.parse(
  await readFile(new URL("./package.json", import.meta.url)),
);
const profile = await mkdtemp(join(tmpdir(), "omega-ui-"));
let app;
try {
  app = await electron.launch({
    executablePath,
    args: [
      "--user-data-dir=" + profile,
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
    timeout: 60000,
  });
  const page = await app.firstWindow({ timeout: 60000 });
  page.setDefaultTimeout(45000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => dialog.dismiss());
  await page.waitForLoadState("domcontentloaded");
  await app.context().setOffline(true);
  assert.equal(await page.title(), metadata.productName);
  assert.equal(
    await app.evaluate(({ app }) => app.getVersion()),
    metadata.version,
  );
  assert.equal(
    await page.evaluate(() => typeof window.production?.slice),
    "function",
  );
  await page.locator("#scanOpen").click();
  await page.locator("#scanPick:enabled").waitFor();
  await page.locator("#scanCancel").click();
  await page.locator("#copy").waitFor();
  await page.locator("#file").setInputFiles(project);
  await page.locator("#parts button:nth-child(2)").waitFor();
  assert.equal(await page.locator("#count").innerText(), "2");
  assert.equal(await page.locator("#printer").inputValue(), "Prusa MK4S");
  console.log("Installed preview loaded both sample parts offline");
  const output = join(profile, "trial.stl");
  await app.evaluate(({ session }, path) => {
    globalThis.omegaTestSave = new Promise((resolve) => {
      const timer = setTimeout(() => resolve("timeout"), 30000);
      session.defaultSession.once("will-download", (_, item) => {
        item.setSavePath(path);
        item.once("done", (_, state) => {
          clearTimeout(timer);
          resolve(state);
        });
      });
    });
  }, output);
  await page.locator("#exportBtn").click();
  assert.equal(await app.evaluate(() => globalThis.omegaTestSave), "completed");
  const bytes = await readFile(output);
  const triangles = bytes.readUInt32LE(80);
  assert(
    triangles > 0 && bytes.length === 84 + 50 * triangles,
    "Unexpected binary STL",
  );
  console.log("Installed STL export verified", triangles, "triangles");
  await page.locator("#slice").click();
  await page.waitForSelector("#generate:enabled");
  await page.locator("#closeSlice").click();
  await page.locator("#fresh").click();
  await page.locator("#photoOpen").click();
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 64, 64);
    return canvas.toDataURL().split(",")[1];
  });
  await page.locator("#photoFile").setInputFiles({
    name: "panel.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  await page.locator("#photoApply:enabled").waitFor();
  assert.match(
    await page.locator("#photoStatus").innerText(),
    /100\.00 × 50\.00/,
  );
  await page.locator("#photoApply").click();
  assert.equal(await page.locator("#count").innerText(), "1");
  await page.locator('#versions:has-text("History · Saved")').waitFor();
  console.log(
    "Installed app converted PNG to a solid offline and autosaved it",
  );
  await page.locator("#fresh").click();
  await page.locator("#photoOpen").click();
  const profilePng = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 100;
    const ctx = canvas.getContext("2d");
    ctx.fillRect(30, 10, 60, 80);
    return canvas.toDataURL().split(",")[1];
  });
  await page.locator("#photoMode").selectOption("turntable");
  await page.locator("#photoShape").selectOption("carve");
  await page.locator("#photoAlignment").selectOption("auto");
  await page.locator("#photoFile").setInputFiles(
    Array.from({ length: 8 }, (_, i) => ({
      name: "view" + i + ".png",
      mimeType: "image/png",
      buffer: Buffer.from(profilePng, "base64"),
    })),
  );
  await page.locator('#photoStatus:has-text("8 views")').waitFor();
  await page.locator("#photoApply").click();
  assert.equal(await page.locator("#count").innerText(), "1");
  await page.locator('#versions:has-text("History · Saved")').waitFor();
  console.log("Installed app constructed a solid from eight views offline");
  assert.deepEqual(errors, []);
  console.log("Installed preview generated an offline layer preview");
} finally {
  if (app) {
    // A modal dialog must not hang the disposable test profile on a failed save.
    const watchdog = setTimeout(() => app.process().kill(), 30000);
    try {
      await app.close();
    } finally {
      clearTimeout(watchdog);
    }
  }
  await rm(profile, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 300,
  });
}
