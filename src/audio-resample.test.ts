import { describe, expect, it } from "vitest";
import { floatToPcm16, resampleToMono } from "./audio-resample";

describe("NVIDIA ASR audio preparation", () => {
  it("mixes channels and resamples to the model rate", () => {
    const result = resampleToMono([
      new Float32Array([1, 1, 1, 1]),
      new Float32Array([-1, -1, -1, -1]),
    ], 32000);
    expect(result.length).toBe(2);
    expect([...result]).toEqual([0, 0]);
  });

  it("rejects empty or invalid input", () => {
    expect(() => resampleToMono([], 16000)).toThrow("must be valid");
  });

  it("converts float audio to little-endian PCM16 and clamps over-range samples", () => {
    const pcm = floatToPcm16(new Float32Array([-1, 0, 1, 1.5]));
    const view = new DataView(pcm);
    expect([0, 1, 2, 3].map(index => view.getInt16(index * 2, true))).toEqual([-32768, 0, 32767, 32767]);
  });
});
