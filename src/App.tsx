import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, Brain, ChevronRight, Copy, History, Minimize2, MoreHorizontal,
  Pause, Play, Pin, Settings, ShieldCheck, Sparkles, Trash2, UserRound,
  Volume2,
} from "lucide-react";
import { floatToPcm16, resampleToMono } from "./audio-resample";
import { android, authHeaders, loadConnection, localServer, saveConnection, type Connection } from "./connection";
import { ServerSettings } from "./ServerSettings";

type Message = { id: string; role: "user" | "assistant"; content: string; time: string };
type Page = "Home" | "Live Assistant" | "History" | "AI Settings" | "Audio Settings" | "Privacy Settings" | "Account";
type CapturePrivacy = {
  captureExclusionSupported: boolean;
  captureExclusionEnabled: boolean | null;
  captureExclusionError: string | null;
};

declare global {
  interface Window {
    girgit?: {
      minimize: () => Promise<void>;
      setAlwaysOnTop: (enabled: boolean) => Promise<boolean>;
      setCapturePrivacy: (enabled: boolean) => Promise<CapturePrivacy>;
      getDesktopInfo: () => Promise<CapturePrivacy & {
        platform: string;
        version: string;
        windowsBuild: number | null;
        alwaysOnTop: boolean;
      }>;
      onCaptureStopped: (callback: () => void) => () => void;
    };
  }
}

const nav: Array<{ name: Page; icon: typeof Activity }> = [
  { name: "Home", icon: Activity },
  { name: "Live Assistant", icon: Sparkles },
  { name: "History", icon: History },
  { name: "AI Settings", icon: Brain },
  { name: "Audio Settings", icon: Volume2 },
  { name: "Privacy Settings", icon: ShieldCheck },
  { name: "Account", icon: UserRound },
];

const hostedDefaultModel = "openrouter/free";

export default function App() {
  const [connection, setConnection] = useState(loadConnection);
  const hosted = connection.url !== localServer;
  const needsServer = hosted && !connection.token;
  const [page, setPage] = useState<Page>(needsServer ? "AI Settings" : "Live Assistant");
  const [starting, setStarting] = useState(false);
  const [live, setLive] = useState(false);
  const [partial, setPartial] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [isAnswering, setIsAnswering] = useState(false);
  const [requestError, setRequestError] = useState("");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [sessionName] = useState("Technical interview");
  const [provider, setProvider] = useState(hosted ? "OpenRouter" : "Local Qwen 3");
  const [model, setModel] = useState(hosted ? hostedDefaultModel : "qwen3:1.7b");
  const [desktopInfo, setDesktopInfo] = useState<Awaited<ReturnType<NonNullable<Window["girgit"]>["getDesktopInfo"]>> | null>(null);
  const [changingPrivacy, setChangingPrivacy] = useState(false);
  const [privacyError, setPrivacyError] = useState("");
  const liveRef = useRef(false);
  const startRequestRef = useRef(0);
  const systemAudioStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const transcriptionSocketRef = useRef<WebSocket | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const questionManuallyEditedRef = useRef(false);
  const answeringRef = useRef(false);
  const messagesRef = useRef<Message[]>(messages);
  const providerRef = useRef(provider);
  const modelRef = useRef(model);
  messagesRef.current = messages;
  providerRef.current = provider;
  modelRef.current = model;

  const setRecording = (enabled: boolean) => {
    if (!enabled) startRequestRef.current++;
    liveRef.current = enabled;
    setLive(enabled);
  };

  const configureServer = (next: Connection) => {
    saveConnection(next);
    startRequestRef.current++;
    setConnection(next);
    setProvider(next.url === localServer ? "Local Qwen 3" : "OpenRouter");
    setModel(next.url === localServer ? "qwen3:1.7b" : hostedDefaultModel);
    setRequestError("");
    setPartial("");
    // Don't forward previous conversation context to a different service.
    if (next.url !== connection.url) {
      setMessages([]);
      setQuestion("");
      questionManuallyEditedRef.current = false;
    }
    if (next.token || next.url === localServer) setPage("Live Assistant");
  };

  useEffect(() => {
    if (android) {
      setDesktopInfo({ platform: "android", version: "", windowsBuild: null, alwaysOnTop: false,
        captureExclusionSupported: true, captureExclusionEnabled: android.privacyEnabled(), captureExclusionError: null });
      const started = () => { setStarting(false); setRecording(true); };
      const stopped = (event: Event) => {
        const wasLive = liveRef.current;
        setStarting(false);
        setRecording(false);
        const reason = (event as CustomEvent<string>).detail;
        if (reason || wasLive) setPartial(reason || "Playback capture stopped.");
      };
      window.addEventListener("hetai-started", started);
      window.addEventListener("hetai-stopped", stopped);
      return () => {
        window.removeEventListener("hetai-started", started);
        window.removeEventListener("hetai-stopped", stopped);
      };
    }
    void window.girgit?.getDesktopInfo().then(setDesktopInfo).catch(() => {
      setPrivacyError("Could not check screen capture privacy. Reopen HetAI to retry.");
    });
    return window.girgit?.onCaptureStopped(() => setRecording(false));
  }, []);

  const changePrivacy = async (enabled: boolean) => {
    if (android || !desktopInfo?.captureExclusionSupported || changingPrivacy) return;
    setChangingPrivacy(true);
    setPrivacyError("");
    try {
      const result = await window.girgit!.setCapturePrivacy(enabled);
      setDesktopInfo(info => info && { ...info, ...result });
    } catch {
      setPrivacyError("Could not confirm the change. Check your capture before sharing.");
    } finally {
      setChangingPrivacy(false);
    }
  };

  const askBackend = async (question: string) => {
    const text = question.trim();
    if (!text || answeringRef.current) return;
    if (needsServer) { setRequestError("Connect your HetAI server in AI Settings first."); return; }
    const userMessage: Message = { id: crypto.randomUUID(), role: "user", content: text, time: "Now" };
    const assistantId = crypto.randomUUID();
    const context = messagesRef.current.slice(-8).map(({ role, content }) => ({ role, content }));
    setMessages((prev: Message[]) => [...prev, userMessage]);
    setQuestion("");
    answeringRef.current = true;
    setIsAnswering(true);
    setRequestError("");
    try {
      const response = await fetch(connection.url + "/api/answer", {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json", ...authHeaders(connection) },
        body: JSON.stringify({ question: text, context, provider: providerRef.current, model: modelRef.current }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || `AI request failed (${response.status}).`);
      }
      if (!response.body) throw new Error("The AI provider returned no response stream.");
      const assistantMessage: Message = { id: assistantId, role: "assistant", content: "", time: "Now" };
      setMessages((prev: Message[]) => [...prev, assistantMessage]);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let answer = "";
      while (true) {
        const { value, done } = await reader.read();
        answer += decoder.decode(value, { stream: !done });
        if (answer) {
          const currentAnswer = answer;
          setMessages((prev: Message[]) => prev.map(message =>
            message.id === assistantId ? { ...message, content: currentAnswer } : message));
        }
        if (done) break;
      }
      if (!answer.trim()) throw new Error("The AI provider returned an empty answer.");
    } catch (error) {
      setMessages((prev: Message[]) => prev.filter(message => message.id !== assistantId));
      setRequestError(error instanceof Error ? error.message : "The AI request failed.");
    } finally {
      answeringRef.current = false;
      setIsAnswering(false);
    }
  };

  useEffect(() => {
    if (!live) {
      transcriptionSocketRef.current?.close();
      transcriptionSocketRef.current = null;
      workletNodeRef.current?.disconnect();
      workletNodeRef.current = null;
      const audioContext = audioContextRef.current;
      audioContextRef.current = null;
      if (audioContext && audioContext.state !== "closed") void audioContext.close();
      systemAudioStreamRef.current?.getTracks().forEach(track => track.stop());
      systemAudioStreamRef.current = null;
      return;
    }

    const stream = systemAudioStreamRef.current;
    if (!android && (!stream || typeof AudioWorkletNode === "undefined")) {
      setPartial("System audio streaming is not supported in this runtime.");
      setRecording(false);
      return;
    }

    let disposed = false;
    let audioStarted = false;
    let socket: WebSocket;
    try {
      const wsUrl = connection.url.replace(/^http/, "ws") + "/api/transcribe/stream";
      socket = hosted ? new WebSocket(wsUrl, ["hetai", "auth." + connection.token]) : new WebSocket(wsUrl);
      socket.binaryType = "arraybuffer";
      transcriptionSocketRef.current = socket;
    } catch (error) {
      android?.stopPlayback();
      setPartial(error instanceof Error ? error.message : "Could not connect to NVIDIA transcription.");
      setRecording(false);
      return;
    }

    const sendPlayback = (event: Event) => {
      if (!audioStarted || disposed || socket.readyState !== WebSocket.OPEN) return;
      if (socket.bufferedAmount > 256 * 1024) {
        setPartial("Network is falling behind. Playback stopped.");
        setRecording(false);
        return;
      }
      const data = atob((event as CustomEvent<string>).detail);
      socket.send(Uint8Array.from(data, c => c.charCodeAt(0)));
    };
    const startAudioWorklet = async () => {
      if (audioStarted || disposed || !liveRef.current) return;
      audioStarted = true;
      if (android) {
        window.addEventListener("hetai-audio", sendPlayback);
        setPartial("Listening to eligible media and game audio.");
        return;
      }
      const context = new AudioContext();
      audioContextRef.current = context;
      const workletSource = `
        class GirgitCapture extends AudioWorkletProcessor {
          constructor() {
            super();
            this.buffer = new Float32Array(2048);
            this.offset = 0;
          }
          process(inputs) {
            const channels = inputs[0];
            if (!channels || channels.length === 0) return true;
            const frames = channels[0].length;
            for (let frame = 0; frame < frames; frame++) {
              let sample = 0;
              for (let channel = 0; channel < channels.length; channel++) {
                sample += channels[channel][frame] / channels.length;
              }
              this.buffer[this.offset++] = sample;
              if (this.offset === this.buffer.length) {
                this.port.postMessage(this.buffer.buffer, [this.buffer.buffer]);
                this.buffer = new Float32Array(2048);
                this.offset = 0;
              }
            }
            return true;
          }
        }
        registerProcessor("girgit-audio-capture", GirgitCapture);
      `;
      const moduleUrl = URL.createObjectURL(new Blob([workletSource], { type: "text/javascript" }));
      try {
        await context.audioWorklet.addModule(moduleUrl);
      } finally {
        URL.revokeObjectURL(moduleUrl);
      }
      if (disposed || !liveRef.current) {
        await context.close();
        return;
      }
      await context.resume();
      const source = context.createMediaStreamSource(stream!);
      const processor = new AudioWorkletNode(context, "girgit-audio-capture");
      const mutedOutput = context.createGain();
      mutedOutput.gain.value = 0;
      processor.port.onmessage = event => {
        if (disposed || socket.readyState !== WebSocket.OPEN) return;
        if (socket.bufferedAmount > 512 * 1024) {
          setPartial("Network is falling behind; transcription stopped to avoid dropping audio.");
          setRecording(false);
          return;
        }
        const samples = resampleToMono([new Float32Array(event.data)], context.sampleRate);
        socket.send(floatToPcm16(samples));
      };
      source.connect(processor);
      processor.connect(mutedOutput);
      mutedOutput.connect(context.destination);
      workletNodeRef.current = processor;
      setPartial("System audio active; streaming to NVIDIA Nemotron 3.5 ASR.");
    };

    socket.onopen = () => setPartial(hosted ? "Connecting to NVIDIA transcription…" : "Connected locally; establishing NVIDIA transcription stream...");
    socket.onmessage = event => {
      let payload: { type?: string; text?: string; error?: string };
      try {
        payload = JSON.parse(String(event.data));
      } catch {
        setPartial("NVIDIA returned an invalid transcription event.");
        setRecording(false);
        return;
      }
      if (payload.type === "ready") {
        void startAudioWorklet().catch(error => {
          setPartial(error instanceof Error ? error.message : "Could not start live audio processing.");
          setRecording(false);
        });
      } else if (payload.type === "partial" && payload.text) {
        setPartial(payload.text);
      } else if (payload.type === "transcript" && payload.text) {
        const transcript = payload.text.trim();
        if (!transcript) return;
        setPartial(transcript);
        setMessages((prev: Message[]) => [
          ...prev,
          { id: crypto.randomUUID(), role: "user", content: transcript, time: "Now" },
        ]);
        if (!questionManuallyEditedRef.current) setQuestion(transcript);
      } else if (payload.type === "error") {
        setPartial(payload.error || "NVIDIA transcription failed.");
        setRecording(false);
      }
    };
    socket.onerror = () => {
      if (liveRef.current) {
        setPartial("Could not connect to NVIDIA transcription. Check the server and internet connection.");
        setRecording(false);
      }
    };
    socket.onclose = event => {
      if (liveRef.current) {
        setPartial(event.reason || "NVIDIA transcription stream closed.");
        setRecording(false);
      }
    };

    return () => {
      disposed = true;
      window.removeEventListener("hetai-audio", sendPlayback);
      android?.stopPlayback();
      socket.close();
      if (transcriptionSocketRef.current === socket) transcriptionSocketRef.current = null;
      workletNodeRef.current?.disconnect();
      workletNodeRef.current = null;
      const audioContext = audioContextRef.current;
      audioContextRef.current = null;
      if (audioContext && audioContext.state !== "closed") void audioContext.close();
      stream?.getTracks().forEach(track => track.stop());
      if (systemAudioStreamRef.current === stream) systemAudioStreamRef.current = null;
    };
  }, [live, connection]);

  useEffect(() => {
    if (!live) return;
    const interval = setInterval(() => setElapsedSeconds(seconds => seconds + 1), 1000);
    return () => clearInterval(interval);
  }, [live]);

  const startRecording = async () => {
    if (needsServer) { setRequestError("Connect your HetAI server in AI Settings first."); return; }
    if (starting) return;
    const requestId = ++startRequestRef.current;
    setRequestError("");
    setPartial("Checking NVIDIA transcription service...");
    if (!android && !navigator.mediaDevices?.getDisplayMedia) {
      setRequestError("This runtime cannot request system audio capture.");
      return;
    }
    try {
      if (android || hosted) setStarting(true);
      const warmup = await fetch(connection.url + "/api/transcribe/warmup", {
        method: "POST", headers: authHeaders(connection), redirect: "error",
      });
      if (!warmup.ok) {
        const data = await warmup.json().catch(() => null);
        throw new Error(data?.error || "Could not reach the NVIDIA transcription service.");
      }
      if (requestId !== startRequestRef.current) return;
      setPartial("Requesting system audio permission...");
      if (android) {
        android.startPlayback();
        return;
      }
      const stream = await navigator.mediaDevices.getDisplayMedia({
        audio: true,
        video: { displaySurface: "monitor" },
        systemAudio: "include",
      } as DisplayMediaStreamOptions & { systemAudio: "include" });
      if (requestId !== startRequestRef.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0 || audioTracks.some(track => track.readyState !== "live")) {
        stream.getTracks().forEach(track => track.stop());
        throw new Error(window.girgit
          ? "Windows did not provide a live system-audio track. Make sure audio is playing, then click Resume listening to retry."
          : "No system-audio track was shared. Click Resume listening, choose Entire screen, and turn on Share system audio in the screen-share dialog.");
      }
      stream.getVideoTracks().forEach(track => track.stop());
      for (const track of audioTracks) {
        track.addEventListener("ended", () => {
          if (liveRef.current) {
            setPartial("System audio capture ended.");
            setRecording(false);
          }
        }, { once: true });
      }
      systemAudioStreamRef.current = stream;
      setPartial("");
      setRecording(true);
    } catch (error) {
      setStarting(false);
      if (requestId === startRequestRef.current) {
        setPartial(error instanceof Error ? error.message : "Could not start NVIDIA system audio transcription.");
      }
    } finally {
      if (!android) setStarting(false);
    }
  };

  useEffect(() => {
    if (!android && !hosted) void startRecording();
  }, []);

  const copyAnswer = async () => {
    const answer = [...messages].reverse().find(m => m.role === "assistant")?.content;
    if (answer) await navigator.clipboard.writeText(answer);
  };

  const clearSession = () => setMessages([]);
  const content = useMemo(() => {
    const privacyWarning = privacyError || desktopInfo?.captureExclusionError;
    const supported = desktopInfo?.captureExclusionSupported;
    const privacyState = privacyError ? "Unknown" : !window.girgit && !android ? "Unavailable"
      : !desktopInfo ? "Checking…" : !supported ? "Unavailable"
      : changingPrivacy ? "Updating…" : desktopInfo.captureExclusionEnabled === null ? "Unknown"
      : desktopInfo.captureExclusionEnabled ? "On" : "Off";
    const privacyDetail = android ? "Always on. Android blocks the HetAI window in supported captures. The separate audio-capture consent prompt is required by Android."
      : supported
      ? "Ask Windows to exclude HetAI from screenshots and screen shares. Some capture tools may still show it."
      : "Requires the Windows desktop app on Windows 10 version 2004 or later.";
    if (page === "Live Assistant") return (
      <main className="assistant">
        <div className="assistant-head">
          <div>
            <div className="eyebrow"><span className={`status-dot ${live ? "" : "paused"}`} /> {live ? "SYSTEM AUDIO ACTIVE" : "SYSTEM AUDIO OFF"}</div>
            <h1>{sessionName}</h1>
          </div>
          <div className="head-actions">
            <button className="icon-button" title="Copy answer" onClick={copyAnswer}><Copy size={17} /></button>
            {!android && <><button className="icon-button" title="Keep window above other windows" onClick={() => {
              const next = !desktopInfo?.alwaysOnTop;
              void window.girgit?.setAlwaysOnTop(next).then(alwaysOnTop => setDesktopInfo(info => info ? { ...info, alwaysOnTop } : info));
            }} aria-label="Toggle always on top" aria-pressed={desktopInfo?.alwaysOnTop ?? false}><Pin size={17} fill={desktopInfo?.alwaysOnTop ? "currentColor" : "none"} /></button>
            <button className="icon-button" title="Minimize HetAI (stops system audio transcription)" onClick={() => void window.girgit?.minimize()}><Minimize2 size={17} /></button>
            <button className="icon-button" title="More options"><MoreHorizontal size={18} /></button></>}
          </div>
        </div>
        <section className="live-card">
          <div className="live-card-head">
            <span>{live ? "Live transcription" : "Transcription paused"}</span>
            <span className="latency">{live ? `${String(Math.floor(elapsedSeconds / 60)).padStart(2, "0")}:${String(elapsedSeconds % 60).padStart(2, "0")} elapsed` : "Ready"}</span>
          </div>
          <div className="transcript"><span className={`pulse ${live ? "" : "paused"}`} />{partial || (live ? "Listening for system audio..." : hosted ? "Start listening or type a question below." : "System audio is off. Listening starts automatically when ready.")}</div>
          <small className="audio-disclosure">{android ? "Android may show a screen-capture prompt for playback audio. HetAI reads eligible audio only and never reads or sends screen video. Calls and microphone audio are excluded." : "System audio is sent to NVIDIA for transcription; your microphone is not captured. Answers are generated only when you press Enter."}</small>
        </section>
        <section className="conversation">
          {messages.length === 0 && <div className="empty">Questions and answers will appear here.</div>}
          {messages.map((message) => (
            <article className={`message ${message.role}`} key={message.id}>
              <div className="avatar">{message.role === "assistant" ? <Sparkles size={14} /> : "YOU"}</div>
              <div className="message-body">
                <div className="message-meta"><strong>{message.role === "assistant" ? "HetAI" : "You"}</strong><span>{message.time}</span></div>
                <p>{message.content || (isAnswering ? "Thinking..." : "")}</p>
              </div>
            </article>
          ))}
        </section>
        <div className="question-form">
          <textarea
            aria-label="Ask HetAI a question"
            placeholder={android ? "Type a question or edit the transcript…" : "Latest transcript appears here. Edit if needed, then press Enter..."}
            value={question}
            maxLength={8000}
            onChange={event => {
              questionManuallyEditedRef.current = true;
              setQuestion(event.target.value);
            }}
            onKeyDown={event => {
              if (!android && event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                questionManuallyEditedRef.current = false;
                void askBackend(question);
              }
            }}
            rows={2}
          />
          {android ? <button disabled={isAnswering || !question.trim()} onClick={() => {
            questionManuallyEditedRef.current = false;
            void askBackend(question);
          }}>Send</button> : <span className="send-hint">Enter to ask | Shift+Enter for newline</span>}
        </div>
        {requestError && <div className="request-error" role="alert">{requestError}</div>}
        <footer className="session-footer">
          <button className="primary-control" disabled={starting} onClick={() => {
            if (!live) return void startRecording();
            if (android) setPartial("Playback capture paused.");
            setRecording(false);
          }}>
            {live ? <Pause size={16} /> : <Play size={16} />}
            {live ? "Pause" : starting ? "Connecting…" : hosted ? "Start listening" : "Resume listening"}
          </button>
          <button className="text-control" onClick={clearSession}><Trash2 size={15} /> Clear</button>
          <span className="footer-spacer" />
          <button className="privacy" title={privacyWarning || privacyDetail} onClick={() => setPage("Privacy Settings")}>
            <ShieldCheck size={15} />
            <span className="capture-status">
              <strong>Screen Capture Privacy · {privacyState}</strong>
              <small>{privacyWarning ? "Check Privacy Settings" : android ? "Android · Results vary by device" : supported ? `Windows ${desktopInfo.version} · Results vary by capture tool` : "Requires Windows 10 version 2004 or later"}</small>
            </span>
          </button>
        </footer>
      </main>
    );
    if (page === "Home") return (
      <main className="dashboard"><div className="page-title"><div><div className="eyebrow">GOOD EVENING</div><h1>Ready for your next conversation</h1></div></div>
        <button className="start-card" onClick={() => setPage("Live Assistant")}><span className="start-icon"><Volume2 /></span><span><strong>Open live assistant</strong><small>{hosted ? "Type a question or start listening" : "System audio transcription starts automatically"}</small></span><ChevronRight /></button>
      </main>
    );
    if (page === "History") return <main className="dashboard"><h1>Session history</h1><div className="setting-card">Technical interview · 12 messages · Today</div></main>;
    if (page === "AI Settings") return <main className="dashboard"><h1>AI settings</h1><div className="settings-grid">
      <label>Provider<select value={provider} onChange={e => {
        const nextProvider = e.target.value;
        setProvider(nextProvider);
        setModel(nextProvider === "Local Qwen 3"
          ? "qwen3:1.7b"
          : nextProvider === "OpenAI"
            ? "gpt-4o-mini"
            : nextProvider === "Amazon Ergo"
              ? "global.amazon.ergo-1.0"
              : hosted ? hostedDefaultModel : "openai/gpt-4o-mini");
      }}>{!hosted && <option>Local Qwen 3</option>}<option>OpenRouter</option>{!hosted && <><option>OpenAI</option><option>Amazon Ergo</option></>}</select></label>
      <label>Model<select value={model} onChange={e => setModel(e.target.value)}>
        {provider === "Local Qwen 3"
          ? <option>qwen3:1.7b</option>
          : provider === "OpenAI"
            ? <><option>gpt-4o-mini</option><option>gpt-4o</option></>
            : provider === "Amazon Ergo"
              ? <><option>global.amazon.ergo-1.0</option><option>us.amazon.ergo-1.0</option></>
              : <>{hosted && <option>{hostedDefaultModel}</option>}<option>openai/gpt-4o-mini</option><option>anthropic/claude-3.5-sonnet</option></>}
      </select></label>
    </div>
      {(android || window.girgit || hosted) && <ServerSettings current={connection} onSave={configureServer} busy={live || starting || isAnswering} />}
    </main>;
    if (page === "Privacy Settings") return (
      <main className="dashboard">
        <h1>Privacy settings</h1>
        <div className="setting-card privacy-setting">
          <ShieldCheck size={18} />
          <div>
            <strong id="capture-label">Screen Capture Privacy</strong>
            <small id="capture-detail">{privacyDetail}</small>
            {privacyWarning && <small role="alert">{privacyWarning}</small>}
          </div>
          <span role="status">{privacyState}</span>
          {!android && <button className="privacy-switch" role="switch" aria-labelledby="capture-label"
            aria-describedby="capture-detail" aria-checked={desktopInfo?.captureExclusionEnabled ?? false}
            disabled={!supported || changingPrivacy}
            onClick={() => void changePrivacy(!desktopInfo?.captureExclusionEnabled)} />}
        </div>
      </main>
    );
    if (page === "Audio Settings") return <main className="dashboard"><h1>Audio settings</h1><div className="setting-card"><Volume2 size={18}/><div><strong>System audio</strong><small>{android ? "Tap Start listening in Live Assistant. Android requires a system screen-capture consent for playback audio. HetAI captures audio only; it does not read or send screen video. Only eligible media and game audio is streamed. Tap Pause or use the notification to stop." : "Windows playback loopback; microphone is not captured"}</small></div></div></main>;
    return <main className="dashboard"><h1>Account</h1><div className="setting-card"><UserRound size={18}/><div><strong>Local workspace</strong><small>No cloud account connected</small></div></div></main>;
  }, [page, live, partial, messages, sessionName, provider, model, desktopInfo, changingPrivacy, privacyError, question, isAnswering, requestError, elapsedSeconds, connection, starting]);

  return (
    <div className={android ? "app-shell mobile" : "app-shell"}>
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">H</div><span>HetAI</span></div>
        <nav>{nav.map(item => <button key={item.name} className={page === item.name ? "active" : ""} onClick={() => setPage(item.name)}><item.icon size={17}/><span>{item.name}</span></button>)}</nav>
        <button className="profile"><div className="profile-avatar">H</div><span><strong>My workspace</strong><small>Personal</small></span><Settings size={15}/></button>
      </aside>
      {content}
    </div>
  );
}
