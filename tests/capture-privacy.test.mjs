import { existsSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { createCapturePrivacy } from "../electron/capture-privacy.mjs";

let preferenceFile;
beforeEach(() => {
  const directory = mkdtempSync(join(tmpdir(), "hetai-privacy-"));
  preferenceFile = join(directory, "privacy.json");
  return () => {
    if (existsSync(preferenceFile)) unlinkSync(preferenceFile);
    rmdirSync(directory);
  };
});

function fakeWindow() {
  let active = false;
  return {
    isDestroyed: () => false,
    setContentProtection: vi.fn(value => { active = value; }),
    isContentProtected: vi.fn(() => active),
  };
}

function start(windows, options = {}) {
  const privacy = createCapturePrivacy({ supported: true, preferenceFile, getWindows: () => windows, ...options });
  windows.forEach(privacy.initializeWindow);
  return privacy;
}

it("starts protected and toggles all live windows, skipping closed ones", () => {
  const windows = [fakeWindow(), fakeWindow()];
  const privacy = start(windows);
  expect(privacy.status().captureExclusionEnabled).toBe(true);
  const closed = { ...fakeWindow(), isDestroyed: () => true };
  windows.push(closed);
  expect(privacy.setEnabled(false).captureExclusionEnabled).toBe(false);
  expect(privacy.setEnabled(true).captureExclusionEnabled).toBe(true);
  for (const win of windows.slice(0, 2)) {
    expect(win.setContentProtection.mock.calls).toEqual([[true], [false], [true]]);
  }
  expect(closed.setContentProtection).not.toHaveBeenCalled();
  expect(closed.isContentProtected).not.toHaveBeenCalled();
});

it("applies a disabled preference to new windows and after restart", () => {
  const privacy = start([fakeWindow()]);
  privacy.setEnabled(false);
  const next = fakeWindow();
  privacy.initializeWindow(next);
  expect(next.setContentProtection).toHaveBeenCalledWith(false);
  expect(start([fakeWindow()]).status().captureExclusionEnabled).toBe(false);
});

it("makes no native calls or preference writes on unsupported platforms", () => {
  const win = fakeWindow();
  const privacy = start([win], { supported: false });
  expect(privacy.setEnabled(true)).toMatchObject({ captureExclusionSupported: false, captureExclusionEnabled: false });
  expect(win.setContentProtection).not.toHaveBeenCalled();
  expect(win.isContentProtected).not.toHaveBeenCalled();
  expect(existsSync(preferenceFile)).toBe(false);
});

it("rejects non-boolean input before modifying windows", () => {
  const win = fakeWindow();
  const privacy = start([win]);
  expect(() => privacy.setEnabled("false")).toThrow(TypeError);
  expect(win.setContentProtection).toHaveBeenCalledTimes(1);
  expect(existsSync(preferenceFile)).toBe(false);
});

it.each(["exception", "readback mismatch"])("rolls back all windows after a native %s", failure => {
  const first = fakeWindow(), second = fakeWindow();
  const privacy = start([first, second]);
  if (failure === "exception") second.setContentProtection.mockImplementationOnce(() => { throw new Error(); });
  else second.isContentProtected.mockReturnValueOnce(true);
  const result = privacy.setEnabled(false);
  expect(result.captureExclusionEnabled).toBe(true);
  expect(result.captureExclusionError).toMatch(/restored/i);
  expect(first.isContentProtected()).toBe(true);
  expect(second.isContentProtected()).toBe(true);
  expect(existsSync(preferenceFile)).toBe(false);
});

it("reports an unknown state if rollback leaves windows with different protection", () => {
  const first = fakeWindow(), second = fakeWindow();
  const privacy = start([first, second]);
  first.setContentProtection.mockImplementationOnce(first.setContentProtection.getMockImplementation())
    .mockImplementationOnce(() => {});
  second.setContentProtection.mockImplementationOnce(() => {});
  expect(privacy.setEnabled(false)).toMatchObject({
    captureExclusionEnabled: null, captureExclusionError: expect.any(String),
  });
});

it("falls back to the protected default on an invalid saved preference", () => {
  writeFileSync(preferenceFile, JSON.stringify("false"));
  expect(start([fakeWindow()]).status()).toMatchObject({
    captureExclusionEnabled: true, captureExclusionError: expect.any(String),
  });
});

it("keeps the live setting and warns if the preference cannot be written", () => {
  const privacy = start([fakeWindow()], { preferenceFile: join(preferenceFile, "missing", "privacy.json") });
  expect(privacy.setEnabled(false)).toMatchObject({
    captureExclusionEnabled: false, captureExclusionError: expect.stringMatching(/session only/i),
  });
  const next = fakeWindow();
  privacy.initializeWindow(next);
  expect(next.setContentProtection).toHaveBeenCalledWith(false);
});
