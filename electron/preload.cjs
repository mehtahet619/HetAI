const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("girgit", {
  getSecret: (name) => ipcRenderer.invoke("secret:get", name),
  setSecret: (name, value) => ipcRenderer.invoke("secret:set", name, value),
  toggleOverlay: () => ipcRenderer.invoke("overlay:toggle"),
  minimize: () => ipcRenderer.invoke("window:minimize"),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke("window:set-always-on-top", enabled),
  getDesktopInfo: () => ipcRenderer.invoke("desktop:get-info"),
  setCapturePrivacy: (enabled) => ipcRenderer.invoke("desktop:set-capture-privacy", enabled),
  onCaptureStopped: (callback) => {
    const handler = () => callback();
    ipcRenderer.on("capture:stop", handler);
    return () => ipcRenderer.removeListener("capture:stop", handler);
  },
});
