import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = new URL("../", import.meta.url);
const read = path => readFileSync(fileURLToPath(new URL(path, root)), "utf8");

it("uses Android microphone capture without MediaProjection", () => {
  const manifest = read("android/AndroidManifest.xml");
  const activity = read("android/src/com/girgit/ai/MainActivity.java");
  const service = read("android/src/com/girgit/ai/MicrophoneService.java");
  expect(manifest).toContain('android.permission.RECORD_AUDIO');
  expect(manifest).toContain('android.permission.FOREGROUND_SERVICE_MICROPHONE');
  expect(manifest).toContain('android:foregroundServiceType="microphone"');
  expect(manifest).toContain('android:versionCode="4"');
  expect(manifest).not.toContain("MEDIA_PROJECTION");
  expect(activity).toContain("FLAG_SECURE");
  expect(activity).not.toContain("MediaProjection");
  expect(activity).not.toContain("createScreenCaptureIntent");
  expect(service).toContain("setAudioSource(MediaRecorder.AudioSource.MIC)");
  expect(service).not.toContain("AudioPlaybackCaptureConfiguration");
});

it("uses audio-only inputs and does not request screen capture", () => {
  const app = read("src/App.tsx");
  const electron = read("electron/main.mjs");
  expect(app).toContain('getUserMedia({ audio: true, video: false })');
  expect(app).not.toContain("getDisplayMedia");
  expect(electron).not.toContain("desktopCapturer");
  expect(electron).not.toContain("setDisplayMediaRequestHandler");
});
