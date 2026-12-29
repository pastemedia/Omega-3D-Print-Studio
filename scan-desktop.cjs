const { app, ipcMain, dialog } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const { join } = require("node:path");
module.exports = function installScan(win) {
  const assets = join(
    app.isPackaged ? process.resourcesPath : __dirname,
    "photogrammetry",
  );
  const env = join(app.getPath("userData"), "scan-python-1");
  const python = join(env, "Scripts", "python.exe");
  let active,
    busy = false,
    cancelled = false;
  const stop = () => {
    cancelled = true;
    active?.kill();
  };
  win.once("closed", stop);
  ipcMain.on("scan:cancel", (e) => {
    if (e.sender === win.webContents) stop();
  });
  function execute(exe, args, root) {
    return new Promise((resolve, reject) => {
      if (cancelled) return reject(Error("Cancelled."));
      const task = (active = spawn(exe, args, {
        cwd: root,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          OPENBLAS_NUM_THREADS: "1",
          OMP_NUM_THREADS: "2",
        },
      }));
      let last = "";
      task.stdout.on("data", (chunk) => {
        if (!win.isDestroyed())
          win.webContents.send(
            "scan:progress",
            String(chunk).trim().slice(-160),
          );
      });
      task.stderr.on("data", (chunk) => {
        last = (last + chunk).slice(-400);
      });
      task.once("error", reject);
      task.once("close", (code) => {
        active = undefined;
        if (cancelled) reject(Error("Cancelled."));
        else if (code !== 0)
          reject(Error(last || "Scan engine stopped. Check the installation."));
        else resolve();
      });
    });
  }
  ipcMain.handle("scan:run", async (e, mode, detail = "standard") => {
    if (e.sender !== win.webContents || busy)
      return { error: "Scan engine busy." };
    busy = true;
    cancelled = false;
    let root;
    try {
      if (
        !["standard", "fine"].includes(detail) ||
        !["reference", "auto", "alpha", "white", "black", "install"].includes(
          mode,
        )
      )
        throw Error("Invalid scan option.");
      root = await fs.mkdtemp(join(app.getPath("temp"), "omega-scan-"));
      if (mode === "install") {
        const confirm = await dialog.showMessageBox(win, {
          type: "question",
          buttons: ["Cancel", "Choose Python 3.12"],
          defaultId: 0,
          message: "Install the optional photogrammetry engine?",
          detail:
            "Choose your trusted 64-bit Python 3.12 python.exe. Omega will create a private environment and download packages from PyPI. Photos stay local.",
        });
        if (!confirm.response) return {};
        const { filePaths } = await dialog.showOpenDialog(win, {
          title: "Choose trusted Python 3.12 python.exe",
          properties: ["openFile"],
          filters: [{ name: "Python", extensions: ["exe"] }],
        });
        if (!filePaths.length) return {};
        if (!/[\\/]python\.exe$/i.test(filePaths[0]))
          throw Error("Choose python.exe.");
        await execute(
          filePaths[0],
          [
            "-I",
            "-c",
            "import sys; assert sys.version_info[:2]==(3,12) and sys.maxsize>2**32, '64-bit Python 3.12 required'",
          ],
          root,
        );
        await execute(filePaths[0], ["-I", "-m", "venv", env], root);
        await execute(
          python,
          [
            "-I",
            "-m",
            "pip",
            "--isolated",
            "install",
            "--only-binary=:all:",
            "--no-cache-dir",
            "-r",
            join(assets, "requirements.txt"),
          ],
          root,
        );
        await execute(
          python,
          [
            "-I",
            "-c",
            "import cv2, pycolmap, scipy, PIL; from skimage.measure import marching_cubes",
          ],
          root,
        );
        return { installed: true };
      }
      await fs.access(python).catch(() => {
        throw Error("Install the scan engine first.");
      });
      let reference;
      if (mode === "reference") {
        const pick = await dialog.showOpenDialog(win, {
          title: "Choose one empty background photo",
          properties: ["openFile"],
          filters: [
            { name: "Photographs", extensions: ["jpg", "jpeg", "png", "webp"] },
          ],
        });
        if (!pick.filePaths.length) return {};
        reference = pick.filePaths[0];
      }
      const { filePaths } = await dialog.showOpenDialog(win, {
        title: "Choose 8–48 overlapping views",
        properties: ["openFile", "multiSelections"],
        filters: [
          { name: "Photographs", extensions: ["jpg", "jpeg", "png", "webp"] },
        ],
      });
      if (!filePaths.length) return {};
      if (filePaths.length < 8 || filePaths.length > 48)
        throw Error("Choose 8–48 photographs.");
      if (reference && filePaths.includes(reference))
        throw Error("Exclude the empty background from the subject views.");
      await fs.writeFile(
        join(root, "input.json"),
        JSON.stringify([
          ...(reference ? [reference] : []),
          ...filePaths.sort((a, b) =>
            a.localeCompare(b, "en", { numeric: true }),
          ),
        ]),
      );
      await execute(
        python,
        ["-I", join(assets, "scan.py"), root, mode, detail],
        root,
      );
      return {
        scan: JSON.parse(await fs.readFile(join(root, "scan.json"), "utf8")),
        atlas: await fs.readFile(join(root, "atlas.jpg")),
      };
    } catch (error) {
      return {
        error: root
          ? await fs
              .readFile(join(root, "error.txt"), "utf8")
              .catch(() => error.message)
          : error.message,
      };
    } finally {
      busy = false;
      if (root)
        await fs
          .rm(root, { recursive: true, force: true, maxRetries: 3 })
          .catch(() => {});
    }
  });
};
