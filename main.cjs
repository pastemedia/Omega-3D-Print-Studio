const path = require("node:path");
const { app, BrowserWindow, session } = require("electron");

app.enableSandbox();

function createWindow() {
  const win = new BrowserWindow({
    title: "Omega 3D Print Studio Pro",
    width: 1460,
    height: 940,
    minWidth: 1040,
    minHeight: 720,
    show: false,
    backgroundColor: "#14181d",
    icon: path.join(
      __dirname,
      process.platform === "win32" ? "studio.ico" : "studio.png",
    ),
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
    },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.once("ready-to-show", () => win.show());
  win.loadFile("index.html");
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_, __, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
    cb({ cancel: /^(https?|wss?):/i.test(details.url) });
  });
  session.defaultSession.on("will-download", (_, item) =>
    item.setSaveDialogOptions({ defaultPath: item.getFilename() }),
  );
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
