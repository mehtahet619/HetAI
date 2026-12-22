import { describe, expect, it } from "vitest";
import { isLikelyQuestion } from "./question";

describe("isLikelyQuestion", () => {
  it("detects direct questions", () => {
    expect(isLikelyQuestion("Can you explain polymorphism?")).toBe(true);
  });
  it("does not classify ordinary statements", () => {
    expect(isLikelyQuestion("I have worked with distributed systems")).toBe(false);
  });
});
