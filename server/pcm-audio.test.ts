import { describe, expect, it } from "vitest";
import { validatePcm16 } from "./pcm-audio";

describe("NVIDIA ASR PCM input", () => {
  it("accepts non-empty 16-bit PCM audio", () => {
    const buffer = Buffer.alloc(8);
    expect(() => validatePcm16(buffer)).not.toThrow();
  });

  it("rejects malformed or out-of-range audio", () => {
    expect(() => validatePcm16(Buffer.alloc(0))).toThrow("non-empty");
    expect(() => validatePcm16(Buffer.alloc(3))).toThrow("16-bit PCM");
  });
});
