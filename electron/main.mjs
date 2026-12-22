import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, safeStorage, session, Tray } from "electron";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getWindowsBuild, isCaptureExclusionApiSupported } from "./windows-capabilities.mjs";
import { createCapturePrivacy } from "./capture-privacy.mjs";


const __dirname = path.dirname(fileURLToPath(import.meta.url));
const version = process.getSystemVersion();
const capturePrivacy = createCapturePrivacy({
  supported: isCaptureExclusionApiSupported(process.platform, version),
  preferenceFile: path.join(app.getPath("userData"), "screen-capture-privacy.json"),
  getWindows: () => BrowserWindow.getAllWindows(),
});
app.on("browser-window-created", (_event, window) => capturePrivacy.initializeWindow(window));

let mainWindow;
let tray;

function hideWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("capture:stop");
  mainWindow.hide();
}

function secretDir() { return path.join(app.getPath("userData"), "secure"); }
function secretPath(name) { return path.join(secretDir(), `${name}.enc`); }

function getSecret(name) {
  const file = secretPath(name);
  if (!existsSync(file)) return null;
  try {
    const encrypted = readFileSync(file);
    if (!safeStorage.isEncryptionAvailable()) return encrypted.toString();
    return safeStorage.decryptString(encrypted);
  } catch { return null; }
}

function setSecret(name, value) {
  mkdirSync(secretDir(), { recursive: true });
  const payload = Buffer.from(safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(value) : value);
  writeFileSync(secretPath(name), payload);
  return true;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 900,
    minHeight: 600,
    resizable: true,
    show: false,
    title: "HetAI",
    frame: false,
    titleBarStyle: "hidden",
    backgroundColor: "#090b0f",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (process.env.VITE_DEV_SERVER_URL) mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  else mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("close", (event) => {
    if (!app.isQuiting) {
      event.preventDefault();
      hideWindow();
    }
  });
  mainWindow.on("minimize", () => mainWindow.webContents.send("capture:stop"));
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const mediaTypes = "mediaTypes" in details ? details.mediaTypes : undefined;
    callback(permission === "display-capture" && mediaTypes?.includes("audio") && mediaTypes.includes("video"));
  });
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    if (!request.audioRequested || !mainWindow || mainWindow.isDestroyed()) {
      callback(null);
      return;
    }
    void (async () => {
      try {
        const { response } = await dialog.showMessageBox(mainWindow, {
          type: "question",
          title: "System audio permission",
          message: "Allow HetAI to capture system audio?",
          detail: "HetAI captures audio playing from this PC, not the microphone, and streams it to NVIDIA for transcription. Other desktop sounds may also be included. Screen Capture Privacy does not affect audio.",
          buttons: ["Deny", "Allow system audio"],
          defaultId: 0,
          cancelId: 0,
        });
        if (response !== 1) {
          callback(null);
          return;
        }
        const sources = await desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: { width: 0, height: 0 },
        });
        if (sources.length === 0) {
          console.error("System audio capture was requested but no screen source is available.");
          callback(null);
          return;
        }
        callback({ video: sources[0], audio: "loopback" });
      } catch (error) {
        console.error("Could not start system audio capture:", error);
        callback(null);
      }
    })();
  });
  createWindow();
  const icon = await app.getFileIcon(process.execPath, { size: "small" });
  tray = new Tray(icon);
  const menu = Menu.buildFromTemplate([
    { label: "Show HetAI", click: () => mainWindow.show() },
    { label: "Quit", click: () => { app.isQuiting = true; app.quit(); } },
  ]);
  tray.setToolTip("HetAI");
  tray.setContextMenu(menu);
  tray.on("click", () => mainWindow.show());
  globalShortcut.register("CommandOrControl+Shift+G", () => mainWindow.isVisible() ? hideWindow() : mainWindow.show());
}).catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("HetAI startup failed:", error);
  dialog.showErrorBox("HetAI could not start", message);
  app.exit(1);
});

ipcMain.handle("secret:get", (_event, name) => getSecret(name));
ipcMain.handle("secret:set", (_event, name, value) => setSecret(name, value));
ipcMain.handle("overlay:toggle", () => { mainWindow.isVisible() ? hideWindow() : mainWindow.show(); });
ipcMain.handle("window:minimize", () => mainWindow.minimize());
ipcMain.handle("window:set-always-on-top", (_event, enabled) => {
  mainWindow.setAlwaysOnTop(Boolean(enabled), "floating");
  return mainWindow.isAlwaysOnTop();
});
ipcMain.handle("desktop:set-capture-privacy", (event, enabled) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents ||
      event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error("Only the main HetAI window can change screen capture privacy.");
  }
  return capturePrivacy.setEnabled(enabled);
});
ipcMain.handle("desktop:get-info", () => {
  return {
    platform: process.platform,
    version,
    windowsBuild: getWindowsBuild(process.platform, version),
    ...capturePrivacy.status(),
    alwaysOnTop: mainWindow.isAlwaysOnTop(),
  };
});

app.on("will-quit", () => globalShortcut.unregisterAll());
