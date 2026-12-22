import { timingSafeEqual } from "node:crypto";

export const hosted = process.env.RENDER === "true" || process.env.HETAI_HOSTED === "1";
// Android packages the app under a virtual HTTPS origin. Electron's file
// renderer uses "null" for fetch and "file://" for WebSocket upgrades.
export const hostedOrigins = new Set(["https://appassets.androidplatform.net", "null", "file://"]);

export function isHostedOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return false;
  if (hostedOrigins.has(origin)) return true;
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === "https:" && parsed.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

// A URL-safe token can be carried in a WebSocket protocol header without
// putting credentials into request URLs or returning them as the protocol.
export function validAccessToken(candidate: string | undefined, secret: string | undefined): boolean {
  if (!secret || !/^[A-Za-z0-9_-]{32,128}$/.test(secret) || !candidate) return false;
  const provided = Buffer.from(candidate);
  const expected = Buffer.from(secret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export function validSocketProtocols(header: string | undefined, secret: string | undefined): boolean {
  const protocols = header?.split(",").map(value => value.trim());
  return protocols?.length === 2 && protocols[0] === "hetai" && protocols[1].startsWith("auth.")
    && validAccessToken(protocols[1].slice(5), secret);
}
