const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("production", {
  slice: (job) => ipcRenderer.invoke("job:slice", job),
  layer: (number) => ipcRenderer.invoke("job:layer", number),
  network: (request) => ipcRenderer.invoke("job:network", request),
  save: () => ipcRenderer.invoke("job:save"),
});
contextBridge.exposeInMainWorld("scanning", {
  run: (mode, detail) => ipcRenderer.invoke("scan:run", mode, detail),
  cancel: () => ipcRenderer.send("scan:cancel"),
  progress: (callback) =>
    ipcRenderer.on("scan:progress", (_, text) => callback(text)),
});
