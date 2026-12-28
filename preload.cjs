const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("production", {
  slice: (job) => ipcRenderer.invoke("job:slice", job),
  save: () => ipcRenderer.invoke("job:save"),
});
