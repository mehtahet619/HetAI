import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { createWasapiLoopback } from "./wasapi-loopback.mjs";

function fakeProcess() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn();
  return child;
}

it("emits only complete PCM16 samples and stops only the worker process", async () => {
  const child = fakeProcess();
  const onAudio = vi.fn();
  const onStopped = vi.fn();
  const capture = createWasapiLoopback({
    executablePath: "worker.exe",
    isExecutableAvailable: () => true,
    spawnProcess: vi.fn(() => child),
    onAudio,
    onStopped,
  });

  const started = capture.start();
  child.emit("spawn");
  await started;
  child.stdout.emit("data", Buffer.from([1, 2, 3]));
  child.stdout.emit("data", Buffer.from([4, 5]));
  expect(onAudio.mock.calls.map(([buffer]) => [...buffer])).toEqual([[1, 2], [3, 4]]);
  capture.stop();
  child.emit("close", 1);
  expect(child.kill).toHaveBeenCalledOnce();
  expect(onStopped).not.toHaveBeenCalled();
});

it("surfaces worker startup failures", async () => {
  const capture = createWasapiLoopback({
    executablePath: "worker.exe",
    isExecutableAvailable: () => false,
    spawnProcess: vi.fn(),
    onAudio: vi.fn(),
    onStopped: vi.fn(),
  });
  expect(() => capture.start()).toThrow(/worker is missing/i);
});

it("rejects if the worker exits before startup completes", async () => {
  const child = fakeProcess();
  const capture = createWasapiLoopback({
    executablePath: "worker.exe",
    isExecutableAvailable: () => true,
    spawnProcess: () => child,
    onAudio: vi.fn(),
    onStopped: vi.fn(),
  });
  const started = capture.start();
  capture.stop();
  child.emit("close", 1);
  await expect(started).rejects.toThrow(/exited before it could start/i);
});

it("reports unexpected worker exits", async () => {
  const child = fakeProcess();
  const onStopped = vi.fn();
  const capture = createWasapiLoopback({
    executablePath: "worker.exe",
    isExecutableAvailable: () => true,
    spawnProcess: () => child,
    onAudio: vi.fn(),
    onStopped,
  });
  const started = capture.start();
  child.emit("spawn");
  await started;
  child.emit("close", 1);
  expect(onStopped).toHaveBeenCalledWith(expect.stringMatching(/WASAPI capture failed/i));
});
