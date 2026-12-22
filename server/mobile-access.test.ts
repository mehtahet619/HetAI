import { describe, expect, it } from "vitest";
import { hostedOrigins, isHostedOrigin, validAccessToken, validSocketProtocols } from "./mobile-access";

const token = "aB3_-f4K".repeat(5);

describe("Hosted mobile access", () => {
  it("allows the Android and packaged Electron origins only", () => {
    expect(hostedOrigins.has("https://appassets.androidplatform.net")).toBe(true);
    expect(hostedOrigins.has("null")).toBe(true);
    expect(hostedOrigins.has("file://")).toBe(true);
    expect(hostedOrigins.has("https://example.com")).toBe(false);
  });

  it("allows the hosted web app to connect to its same-origin transcription socket", () => {
    expect(isHostedOrigin("https://hetai-api.onrender.com", "hetai-api.onrender.com")).toBe(true);
    expect(isHostedOrigin("https://example.com", "hetai-api.onrender.com")).toBe(false);
    expect(isHostedOrigin("http://hetai-api.onrender.com", "hetai-api.onrender.com")).toBe(false);
    expect(isHostedOrigin(undefined, "hetai-api.onrender.com")).toBe(false);
  });

  it("accepts a matching URL-safe token and fails closed when misconfigured", () => {
    expect(validAccessToken(token, token)).toBe(true);
    expect(validAccessToken(undefined, token)).toBe(false);
    expect(validAccessToken(token, undefined)).toBe(false);
    expect(validAccessToken("short", "short")).toBe(false);
    expect(validAccessToken(token + "=", token + "=")).toBe(false);
    expect(validAccessToken(token.toLowerCase(), token)).toBe(false);
  });

  it("requires the application protocol followed by the correct credential", () => {
    expect(validSocketProtocols(`hetai, auth.${token}`, token)).toBe(true);
    expect(validSocketProtocols(`hetai,auth.${token}`, token)).toBe(true);
    expect(validSocketProtocols(`auth.${token}, hetai`, token)).toBe(false);
    expect(validSocketProtocols(`hetai, auth.${token}, other`, token)).toBe(false);
    expect(validSocketProtocols(`hetai, auth.${token}`, undefined)).toBe(false);
    expect(validSocketProtocols("hetai", token)).toBe(false);
    expect(validSocketProtocols(undefined, token)).toBe(false);
  });
});
