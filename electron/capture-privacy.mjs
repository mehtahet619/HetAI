import { readFileSync, writeFileSync } from "node:fs";

// Electron maps this to SetWindowDisplayAffinity on the BrowserWindow's HWND:
// WDA_EXCLUDEFROMCAPTURE (0x11) when enabled, WDA_NONE (0) when disabled.
function applyToWindow(window, enabled) {
  try {
    window.setContentProtection(enabled);
    return window.isContentProtected() === enabled;
  } catch {
    return false;
  }
}

export function createCapturePrivacy({ supported, preferenceFile, getWindows }) {
  // Preserve HetAI's existing default on supported Windows versions.
  let enabled = supported;
  let error = null;
  if (supported) {
    try {
      const saved = JSON.parse(readFileSync(preferenceFile, "utf8"));
      if (typeof saved !== "boolean") throw new TypeError("Invalid privacy preference");
      enabled = saved;
    } catch (cause) {
      if (cause.code !== "ENOENT") error = "Could not read the saved preference. Using the default.";
    }
  }

  function liveWindows() {
    return getWindows().filter(window => !window.isDestroyed());
  }

  function status() {
    let active = false;
    if (supported) {
      try {
        const states = new Set(liveWindows().map(window => window.isContentProtected()));
        active = states.size === 1 ? states.has(true) : null;
      } catch {
        active = null;
      }
    }
    return {
      captureExclusionSupported: supported,
      captureExclusionEnabled: active,
      captureExclusionError: active === null
        ? "Cannot confirm screen capture privacy for all windows. Check your capture before sharing."
        : error,
    };
  }

  function initializeWindow(window) {
    if (supported && !applyToWindow(window, enabled)) {
      error = "Could not apply screen capture privacy to every window. Check your capture before sharing.";
    }
  }

  function setEnabled(next) {
    if (typeof next !== "boolean") throw new TypeError("Expected a boolean");
    if (!supported) return status();
    const windows = liveWindows();
    if (!windows.length || !windows.every(window => applyToWindow(window, next))) {
      const restored = windows.map(window => applyToWindow(window, enabled));
      error = restored.includes(false)
        ? "Windows could not confirm the setting on every window. Check your capture before sharing."
        : "Could not change screen capture privacy. The previous setting was restored.";
      return status();
    }

    enabled = next;
    error = null;
    try {
      writeFileSync(preferenceFile, JSON.stringify(enabled));
    } catch {
      error = "Changed for this session only. Could not save the preference.";
    }
    return status();
  }

  return { initializeWindow, setEnabled, status };
}
