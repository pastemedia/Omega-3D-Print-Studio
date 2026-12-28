const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("production", {
  slice: (job) => ipcRenderer.invoke("job:slice", job),
  network: (request) => ipcRenderer.invoke("job:network", request),
  save: () => ipcRenderer.invoke("job:save"),
});
