import { existsSync } from "node:fs";
import { spawn } from "node:child_process";

export function createWasapiLoopback({
  executablePath,
  spawnProcess = spawn,
  isExecutableAvailable = existsSync,
  onAudio,
  onStopped,
  onError,
}) {
  let session = null;

  function reportError(error) {
    onError?.(error instanceof Error ? error.message : String(error));
  }

  return {
    start() {
      if (session) return Promise.resolve();
      if (!isExecutableAvailable(executablePath)) {
        throw new Error("The Windows WASAPI capture worker is missing. Rebuild HetAI and try again.");
      }

      return new Promise((resolve, reject) => {
        const process = spawnProcess(executablePath, [], {
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
        const current = { process, carry: Buffer.alloc(0), started: false, stopping: false };
        session = current;

        process.stdout.on("data", chunk => {
          if (session !== current) return;
          const bytes = current.carry.length ? Buffer.concat([current.carry, chunk]) : chunk;
          const completeBytes = bytes.length - (bytes.length % 2);
          if (completeBytes) onAudio(bytes.subarray(0, completeBytes));
          current.carry = completeBytes < bytes.length ? Buffer.from([bytes[completeBytes]]) : Buffer.alloc(0);
        });
        process.stderr.on("data", chunk => reportError(chunk.toString("utf8").trim()));
        process.once("spawn", () => {
          current.started = true;
          resolve();
        });
        process.once("error", error => {
          if (session === current) session = null;
          const failure = new Error(`Could not launch WASAPI capture: ${error.message}`);
          if (!current.started) reject(failure);
          else {
            reportError(failure);
            if (!current.stopping) onStopped("Windows system-audio capture stopped unexpectedly.");
          }
        });
        process.once("close", code => {
          if (!current.started) {
            if (session === current) session = null;
            reject(new Error("WASAPI capture exited before it could start."));
            return;
          }
          if (session !== current) return;
          session = null;
          if (!current.stopping) {
            onStopped(code === 0
              ? "Windows system-audio capture ended."
              : "WASAPI capture failed. Check the Windows audio device and restart listening.");
          }
        });
      });
    },
    stop() {
      const current = session;
      if (!current) return;
      current.stopping = true;
      session = null;
      current.process.kill();
    },
  };
}
