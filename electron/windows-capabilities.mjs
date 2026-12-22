function parseWindowsVersion(platform, version) {
  if (platform !== "win32" || typeof version !== "string") return null;
  // Windows reports major.minor.build, sometimes followed by a revision.
  if (!/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(version)) return null;
  const parts = version.split(".").map(Number);
  if (!parts.every(Number.isSafeInteger)) return null;
  return { major: parts[0], build: parts[2] };
}

export function getWindowsBuild(platform, version) {
  return parseWindowsVersion(platform, version)?.build ?? null;
}

export function isCaptureExclusionApiSupported(platform, version) {
  const windows = parseWindowsVersion(platform, version);
  return windows !== null && windows.major >= 10 && windows.build >= 19041;
}
