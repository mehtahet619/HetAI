import { describe, expect, it } from "vitest";
import { getWindowsBuild, isCaptureExclusionApiSupported } from "./windows-capabilities.mjs";

describe("Windows capture API capability detection", () => {
  it("recognizes Windows 10 build 19041 and newer", () => {
    expect(isCaptureExclusionApiSupported("win32", "10.0.19041")).toBe(true);
    expect(isCaptureExclusionApiSupported("win32", "10.0.26100")).toBe(true);
  });

  it("uses the build, not the optional revision, at the Windows 10 2004 cutoff", () => {
    expect(getWindowsBuild("win32", "10.0.19041.1")).toBe(19041);
    expect(isCaptureExclusionApiSupported("win32", "10.0.19041.1")).toBe(true);
    expect(isCaptureExclusionApiSupported("win32", "10.0.19040.26100")).toBe(false);
  });

  it("rejects earlier versions of Windows", () => {
    expect(getWindowsBuild("win32", "6.3.9600")).toBe(9600);
    expect(isCaptureExclusionApiSupported("win32", "6.3.26100")).toBe(false);
    expect(isCaptureExclusionApiSupported("win32", "10.0.18363")).toBe(false);
  });

  it.each(["darwin", "linux"])("reports no Windows build on %s", platform => {
    expect(getWindowsBuild(platform, "10.0.26100")).toBeNull();
    expect(isCaptureExclusionApiSupported(platform, "10.0.26100")).toBe(false);
  });

  it.each([null, undefined, 26100, "", "26100", "10..26100", "10.0.26100.beta",
    "10.0.19041.2.3", "10.0.2e4", "10.0.9007199254740992"])("rejects malformed version %j", version => {
    expect(getWindowsBuild("win32", version)).toBeNull();
    expect(isCaptureExclusionApiSupported("win32", version)).toBe(false);
  });
});
