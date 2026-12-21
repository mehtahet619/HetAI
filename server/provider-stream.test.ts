import { describe, expect, it } from "vitest";
import { normalizeContext, parseProviderChunk } from "./provider-stream";

describe("OpenAI-compatible streaming responses", () => {
  it("extracts token deltas and ignores metadata-only chunks", () => {
    expect(parseProviderChunk('{"choices":[{"delta":{"content":"Hello"}}]}')).toBe("Hello");
    expect(parseProviderChunk('{"choices":[{"delta":{"role":"assistant"}}]}')).toBe("");
    expect(parseProviderChunk("[DONE]")).toBeNull();
  });

  it("keeps only bounded user and assistant context", () => {
    expect(normalizeContext([
      { role: "system", content: "ignore" },
      { role: "user", content: "hello" },
      { role: "assistant", content: "hi" },
    ])).toEqual([
      { role: "user", content: "hello" },
      { role: "assistant", content: "hi" },
    ]);
    expect(normalizeContext("invalid")).toEqual([]);
  });
});
