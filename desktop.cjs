const { dialog, ipcMain } = require("electron");
const { join } = require("node:path");
const fs = require("node:fs/promises");
const { sliceNative, sliceResin } = require("./engine.cjs");
module.exports = function install(win) {
  let executable,
    output,
    busy = false;
  async function pick(title, ext) {
    const { filePaths } = await dialog.showOpenDialog(win, {
      title,
      properties: ["openFile"],
      filters: [{ name: title, extensions: [ext] }],
    });
    if (!filePaths.length) throw Error("Cancelled.");
    return filePaths[0];
  }
  ipcMain.handle("job:slice", async (e, job) => {
    if (e.sender !== win.webContents || busy) return { error: "Slicer busy." };
    busy = true;
    output = null;
    try {
      executable = join(
        require("electron").app.isPackaged
          ? join(process.resourcesPath, "PrusaSlicer")
          : join(__dirname, "vendor", "PrusaSlicer-2.9.8"),
        "prusa-slicer-console.exe",
      );
      await fs.access(executable);
      if (job?.format === "resin") {
        const { bytes, report } = await sliceResin(executable, job);
        output = { bytes, ext: report.ext };
        return { report };
      }
      const config = await pick(
        "Select trusted PrusaSlicer exported config",
        "ini",
      );
      if ((await fs.stat(config)).size > 2000000)
        throw Error("Configuration too large.");
      const { bytes, report } = await sliceNative(
        executable,
        await fs.readFile(config, "utf8"),
        job,
      );
      output = { bytes, ext: "gcode" };
      return { report };
    } catch (err) {
      return { error: String(err.stderr || err.message).slice(0, 650) };
    } finally {
      busy = false;
    }
  });
  ipcMain.handle("job:save", async (e) => {
    if (e.sender !== win.webContents || busy || !output) return false;
    const { bytes, ext } = output;
    const { filePath } = await dialog.showSaveDialog(win, {
      title: "Save for independent review",
      defaultPath: "plate." + ext,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (!filePath || !filePath.toLowerCase().endsWith("." + ext)) return false;
    await fs.writeFile(filePath, bytes);
    return true;
  });
};
