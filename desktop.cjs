const { dialog, ipcMain } = require("electron");
const { basename } = require("node:path");
const fs = require("node:fs/promises");
const { sliceNative } = require("./engine.cjs");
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
      if (!executable) {
        const file = await pick(
          "Select trusted PrusaSlicer console executable",
          "exe",
        );
        if (basename(file).toLowerCase() !== "prusa-slicer-console.exe")
          throw Error(
            "Select prusa-slicer-console.exe in your PrusaSlicer installation.",
          );
        executable = file;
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
      output = bytes;
      return { report };
    } catch (err) {
      return { error: String(err.stderr || err.message).slice(0, 650) };
    } finally {
      busy = false;
    }
  });
  ipcMain.handle("job:save", async (e) => {
    if (e.sender !== win.webContents || busy || !output) return false;
    const bytes = output;
    const { filePath } = await dialog.showSaveDialog(win, {
      title: "Save for independent toolpath review",
      defaultPath: "Omega-plate.gcode",
      filters: [{ name: "G-code", extensions: ["gcode"] }],
    });
    if (!filePath || !filePath.toLowerCase().endsWith(".gcode")) return false;
    await fs.writeFile(filePath, bytes);
    return true;
  });
};
