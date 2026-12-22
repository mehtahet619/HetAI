declare global {
  interface Window {
    HetAIAndroid?: {
      privacyEnabled(): boolean;
      setPrivacy(enabled: boolean): void;
      startPlayback(): void;
      stopPlayback(): void;
    };
  }
}

export const android = window.HetAIAndroid;
export const localServer = "http://127.0.0.1:8787";
export type Connection = { url: string; token: string };
export const defaultHostedUrl = import.meta.env.VITE_HETAI_SERVER || "https://hetai-api.onrender.com";

export function loadConnection(): Connection {
  const isLocalOrigin = window.location.protocol === "file:" ||
    window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
  const defaultUrl = android ? defaultHostedUrl : isLocalOrigin ? localServer : window.location.origin;
  const url = localStorage.getItem("hetai.server") || defaultUrl;
  return { url, token: localStorage.getItem("hetai.access") ?? "" };
}

export function authHeaders(connection: Connection): Record<string, string> {
  return connection.token ? { Authorization: "Bearer " + connection.token } : {};
}

export async function connect(url: string, token: string): Promise<Connection> {
  let endpoint: URL;
  try { endpoint = new URL(url.trim()); } catch { throw new Error("Enter the HTTPS address of your HetAI server."); }
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash || endpoint.pathname !== "/") {
    throw new Error("Use just the HTTPS server address, without a path or credentials.");
  }
  const connection = { url: endpoint.origin, token: token.trim() };
  if (!/^[a-zA-Z0-9_-]{32,128}$/.test(connection.token)) {
    throw new Error("Enter the access code from your HetAI server.");
  }
  if (/^sk-or-v1-/i.test(connection.token)) {
    throw new Error("That looks like an OpenRouter API key. Enter HETAI_ACCESS_TOKEN from Render instead.");
  }
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 90000);
  try {
    const options = { signal: timeout.signal, redirect: "error" as const };
    const health = await fetch(connection.url + "/api/health", options);
    if (!health.ok || (await health.json()).service !== "HetAI") throw new Error("Could not identify a HetAI server here.");
    const check = await fetch(connection.url + "/api/transcribe/status", {
      ...options, headers: authHeaders(connection),
    });
    if (check.status === 401 || check.status === 403) {
      throw new Error("The server rejected the access code. It must exactly match HETAI_ACCESS_TOKEN in Render, not OPENROUTER_API_KEY.");
    }
    if (!check.ok) throw new Error("The server isn't ready. Check its configuration.");
    return connection;
  } finally { clearTimeout(timer); }
}

export function saveConnection(connection: Connection) {
  localStorage.setItem("hetai.server", connection.url);
  if (connection.token) localStorage.setItem("hetai.access", connection.token);
  else localStorage.removeItem("hetai.access");
}

export function changeAndroidPrivacy(enabled: boolean): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const finish = (event: Event) => {
      clearTimeout(timer);
      const value = (event as CustomEvent<string>).detail === "true";
      if (value === enabled) resolve(value);
      else reject(new Error("Android did not confirm the change."));
    };
    const timer = setTimeout(() => {
      window.removeEventListener("hetai-privacy", finish);
      reject(new Error("No response from Android."));
    }, 3000);
    window.addEventListener("hetai-privacy", finish, { once: true });
    android!.setPrivacy(enabled);
  });
}
