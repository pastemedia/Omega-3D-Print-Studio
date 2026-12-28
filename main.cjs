const { app, BrowserWindow, session } = require("electron");
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_, __, cb) => cb(false));
  session.defaultSession.on("will-download", (_, item) =>
    item.setSaveDialogOptions({ defaultPath: item.getFilename() }),
  );
  const win = new BrowserWindow({
    width: 1460,
    height: 940,
    minWidth: 1040,
    minHeight: 720,
    backgroundColor: "#14181d",
    webPreferences: {
      preload: require("node:path").join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  require("./desktop.cjs")(win);
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile("index.html");
});
app.on("window-all-closed", () => app.quit());
