const { dialog, ipcMain } = require("electron");
const { join } = require("node:path");
const fs = require("node:fs/promises");
const { randomUUID } = require("node:crypto");
const {
  sliceNative,
  sliceResin,
  destination,
  printerStatus,
  uploadJob,
  requireHeaterReview,
} = require("./engine.cjs");
module.exports = function install(win) {
  let executable,
    output,
    checked,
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
    checked = null;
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
      const { bytes, report, layer } = await sliceNative(
        executable,
        await fs.readFile(config, "utf8"),
        job,
      );
      output = {
        bytes,
        layer,
        warnings: report.warnings,
        path: report.path,
        trial: report.flowTrial,
        ext: "gcode",
        printer: job.project.bed,
      };
      return { report };
    } catch (err) {
      return { error: String(err.stderr || err.message).slice(0, 650) };
    } finally {
      busy = false;
    }
  });
  ipcMain.handle("job:layer", (e, number) => {
    if (e.sender !== win.webContents || busy || output?.ext !== "gcode")
      return { error: "Slice a native FDM job first." };
    try {
      return output.layer(number);
    } catch (error) {
      return { error: error.message };
    }
  });
  ipcMain.handle("job:network", async (e, { target, token }) => {
    if (e.sender !== win.webContents || busy || output?.ext !== "gcode")
      return { error: "Slice a native FDM job first." };
    busy = true;
    const prior = checked;
    checked = null;
    try {
      requireHeaterReview(output);
      const origin = destination(target);
      if (token === undefined) {
        const status = await printerStatus(target);
        checked = {
          origin,
          service: target.service,
          token: randomUUID(),
          expires: Date.now() + 120000,
        };
        return { ...status, token: checked.token };
      }
      if (
        !prior ||
        prior.token !== token ||
        prior.origin !== origin ||
        prior.service !== target.service ||
        Date.now() > prior.expires
      )
        throw Error("Check the destination again before uploading.");
      const { response } = await dialog.showMessageBox(win, {
        type: "question",
        title: "Upload G-code for review",
        message:
          "Upload the current " +
          output.printer +
          (output.trial?.tile
            ? output.trial.kind === "pressure"
              ? " pressure tower"
              : output.trial.kind === "temperature"
                ? " temperature tower"
                : output.trial.kind === "retract"
                  ? " retraction towers"
                  : " flow test tile"
            : " slice") +
          " to " +
          origin +
          "?",
        detail:
          target.service +
          " · " +
          output.bytes.length +
          " bytes. Confirm the server and printer match. This saves a file without requesting a print." +
          (output.warnings.length
            ? "\n\n" + output.warnings.join("\n").slice(0, 650)
            : ""),
        buttons: ["Cancel", "Upload file"],
        defaultId: 0,
        cancelId: 0,
      });
      if (response !== 1) return { error: "Upload cancelled." };
      return await uploadJob(target, output);
    } catch (error) {
      return { error: error.message };
    } finally {
      busy = false;
    }
  });
  ipcMain.handle("job:save", async (e) => {
    if (e.sender !== win.webContents || busy || !output) return false;
    const { bytes, ext } = output;
    const held = ext === "gcode" && output.path?.uploadBlocks?.length;
    const { filePath } = await dialog.showSaveDialog(win, {
      title: held
        ? "G-code review required · Do not print"
        : "Save for independent review",
      defaultPath: held
        ? "review-only.gcode"
        : output.trial?.kind === "pressure"
          ? "MK4S-pressure-tower.gcode"
          : output.trial?.kind === "temperature"
            ? "temperature-tool-" +
              output.trial.tool +
              "-" +
              output.trial.high +
              "-" +
              output.trial.low +
              ".gcode"
            : output.trial?.tile
              ? (output.trial.kind === "retract"
                  ? "retraction-tool-"
                  : "flow-tool-") +
                output.trial.tool +
                "-" +
                output.trial.adjusted +
                ".gcode"
              : "plate." + ext,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (!filePath || !filePath.toLowerCase().endsWith("." + ext)) return false;
    await fs.writeFile(filePath, bytes);
    return true;
  });
};
