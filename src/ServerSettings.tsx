import { useState } from "react";
import { android, connect, defaultHostedUrl, localServer, type Connection } from "./connection";

export function ServerSettings({ current, busy, onSave }: {
  current: Connection;
  busy: boolean;
  onSave: (value: Connection) => void;
}) {
  const [url, setUrl] = useState(current.url === localServer ? defaultHostedUrl : current.url);
  const [token, setToken] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const local = current.url === localServer;
  const connected = !local && !!current.token;

  const submit = async () => {
    setError("");
    setPending(true);
    try {
      const next = await connect(url, token);
      onSave(next);
      setToken("");
    } catch (cause) {
      setError(cause instanceof TypeError ? "Could not reach this server. Check its address and your network."
        : cause instanceof Error ? cause.message : "Connection failed. Try again.");
    } finally { setPending(false); }
  };

  return <div className="setting-card mobile-server">
    <div>
      <strong>HetAI server</strong>
      <small role="status">{local ? "Using this PC" : connected ? "Saved server · " + current.url : "Connect a server to ask questions and transcribe audio."}</small>
      <label>Server address
        <input type="url" value={url} placeholder="https://your-service.onrender.com"
          autoCapitalize="none" autoCorrect="off" spellCheck={false}
          onChange={event => { setUrl(event.target.value); setToken(""); setError(""); }} disabled={busy || pending} />
      </label>
      <label>Access code (HETAI_ACCESS_TOKEN)
        <input type="password" value={token} placeholder="HETAI_ACCESS_TOKEN" autoComplete="off"
          onChange={event => setToken(event.target.value)} disabled={busy || pending} />
      </label>
      <small>Enter the exact HETAI_ACCESS_TOKEN from Render. Never enter OPENROUTER_API_KEY or another provider key. Render keeps environment variables on the server; this code is saved only in this browser after connecting.</small>
      <small>Only connect a server you trust. It receives your access code, questions, recent context and approved playback audio. Changing servers clears this conversation.</small>
      {busy && <small>Pause listening and wait for any answer to finish before switching servers.</small>}
      {error && <small role="alert">{error}</small>}
      <button disabled={busy || pending} onClick={() => void submit()}>{pending ? "Checking server…" : "Connect and save"}</button>
      {connected && <button disabled={busy || pending} onClick={() => {
        onSave({ url: android ? "" : localServer, token: "" });
        setError("");
        setToken("");
      }}>{android ? "Disconnect" : "Use this PC"}</button>}
    </div>
  </div>;
}
