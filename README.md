# HetAI

HetAI is a conversation assistant with a browser interface, an Electron desktop app and a native Android shell. The hosted Render service serves the web interface and API together at `https://hetai-api.onrender.com/`. Download the Windows installer and Android APK from the [latest GitHub release](https://github.com/mehtahet619/HetAI/releases/latest).

## Install and connect

1. On 64-bit Windows, run `HetAI-1.0.1-Setup.exe`. The installer is unsigned. For the original local mode, start the server with `npm run server` from a configured checkout. To use the hosted service instead, open **AI Settings** and pause listening first if necessary.
2. On Android 10 or later, use a current Android System WebView and install `HetAI-1.0.1.apk`. This is a development-signed sideload build. Android opens **AI Settings** on first launch. An APK cannot run on iOS.
3. For hosted mode, verify the prefilled address `https://hetai-api.onrender.com`, enter the private HetAI access code and choose **Connect and save**. The code is the server's `HETAI_ACCESS_TOKEN`, separate from the provider keys. Keep it private. The app saves the address and code in local app storage. Use **Disconnect** on Android or **Use this PC** on Windows to remove the saved code. Switching servers clears the current conversation.
4. Type a question and press **Send** on Android or Enter on Windows. Hosted mode uses OpenRouter's `openrouter/free` by default. Model availability and limits vary. Other OpenRouter choices may require paid credits. The free Render service can take time to wake up.

Hosted requests send the question and up to eight recent messages through the selected server to OpenRouter. Listening is a separate action in hosted mode. Only start it with permission to share that playback with the server and NVIDIA. You can use text questions without enabling audio.

### Android permissions and privacy

**Start listening** requests Android audio permission and system capture consent. Android may describe its MediaProjection consent dialog as screen capture; Android requires this grant for playback-audio capture. HetAI reads eligible media and game audio only: it does not create a virtual display, read video frames, open the microphone or send screen video. Source apps can block playback capture. Calls are excluded. Use **Pause** or the notification's **Stop** action to end playback capture.

Android keeps [FLAG_SECURE](https://developer.android.com/security/fraud-prevention/activities) enabled on the HetAI activity at all times. This blocks the HetAI window from supported screenshots and screen captures; results still depend on Android, the device and the capture path. This protection does not suppress the separate system consent prompt required for playback-audio capture.

On the browser version, **Start listening** uses the browser's screen-sharing permission dialog because browser system-audio capture is provided through `getDisplayMedia`. Choose a screen and enable system audio if the browser offers that option. HetAI stops the video tracks and sends audio only. The browser build cannot apply the native screen-capture privacy setting; use the Android or Windows app for its platform privacy controls. On Windows, the app asks separately for system-audio permission and uses Windows content protection for supported screen-capture paths.

These permission prompts are required by the operating system or browser and cannot be suppressed by HetAI. Screen Capture Privacy hides the HetAI app window from supported capture paths; it does not hide system dialogs, guarantee invisibility in every sharing app, or stop audio capture. Verify the result in the specific screen-sharing app before relying on it.

### Hosted web app and server

Open [HetAI on Render](https://hetai-api.onrender.com/) in a browser to use the web interface. Choose **AI Settings**, enter the private HetAI access code and connect. The Render web service installs with `npm ci --include=dev --ignore-scripts`; `npm run server` builds the interface before starting the API and static web server. The public health check is at `/api/health`. Hosted mode activates on Render or with `HETAI_HOSTED=1` and listens on `0.0.0.0:$PORT`. Local mode binds to loopback. Configure `OPENROUTER_API_KEY`, `NVIDIA_API_KEY` and a randomly generated `HETAI_ACCESS_TOKEN` of 32 to 128 URL-safe characters in the service's private environment. Never commit these values. Rotate the access code on Render if it is disclosed, then reconnect each device.

The health check is public. Hosted API requests require a bearer token and the transcription WebSocket authenticates through the subprotocol header. Hosted session routes are disabled. A successful status check confirms configuration only. Test an answer and a final transcript separately to verify both providers.

## Run in development

1. Install Node.js 20+ and [Ollama for Windows](https://ollama.com/download/windows).
2. Run `npm install`.
3. Copy `.env.example` to `.env`.
4. Set `NVIDIA_API_KEY` from the [NVIDIA Nemotron ASR Streaming API page](https://build.nvidia.com/nvidia/nemotron-asr-streaming) for live transcription. Set `OPENAI_API_KEY` for AI answers (or `OPENROUTER_API_KEY` if you select OpenRouter). For Amazon Ergo, create an Amazon Bedrock API key and set `AWS_BEARER_TOKEN_BEDROCK`; `AWS_REGION` defaults to `us-west-2`. Keep all keys in the server-side `.env`; do not put them in the renderer.
5. Run `npm run dev`.

HetAI uses the local Ollama model `qwen3:1.7b` by default for answers. It runs on this PC and does not send question text to a cloud answer provider. The model must be present in Ollama (`ollama pull qwen3:1.7b`); the app reports an error if Ollama is unavailable. System-audio transcription remains a separate NVIDIA-hosted service and still requires `NVIDIA_API_KEY`.

The desktop window is frameless, draggable from its header, and resizable. Use the pin button to toggle always-on-top and `Ctrl+Shift+G` to hide/show it. System audio capture starts automatically after the system-audio permission prompt is approved. HetAI does not request microphone access. Pause stops capture; minimizing or hiding the window also stops capture. Final transcripts fill the question box, but do not generate answers. Press Enter to submit; Shift+Enter inserts a newline. AI output streams into the conversation.

HetAI captures Windows system playback using Electron's documented desktop-capture loopback API, then streams mono 16 kHz PCM to NVIDIA's hosted `nvidia/nemotron-3.5-asr-streaming-0.6b` model over NVIDIA's gRPC API. It does not capture the microphone, but other desktop sounds may be included. This real-time streaming model is distinct from the 30B Nemotron 3.5 Transcribe model, which processes recorded audio offline and is not designed for live streaming. See NVIDIA's [ASR model guidance](https://docs.nvidia.com/nim/speech/latest/asr/index.html) and Electron's [desktop capture docs](https://www.electronjs.org/docs/latest/api/desktop-capturer). Audio leaves the PC and is handled under NVIDIA's API trial terms and privacy policy. The API key remains in the local server process and is never sent to the renderer. The model endpoint/function ID and language can be configured with `NVIDIA_ASR_FUNCTION_ID`, `NVIDIA_ASR_GRPC_SERVER`, and `NVIDIA_ASR_LANGUAGE` in `.env`; use `auto` only with a multilingual endpoint profile. A one-hour uninterrupted session has not been certified.

## Screen Capture Privacy

On Android, FLAG_SECURE is always enabled. On Windows, open **Privacy Settings → Screen Capture Privacy**, or click the privacy status in the Live Assistant footer. On Windows 10 version 2004 (build 19041) and later, the switch starts **on** to preserve the previous desktop default. Turn it **off** to allow normal capture again. The choice takes effect on open HetAI windows and is saved locally in `screen-capture-privacy.json` in Electron's user data folder. The desktop control is disabled in a browser, on other desktop operating systems, and on older or unrecognized Windows builds.

HetAI stays visible and interactive on your display. Only HetAI's Electron windows are included. Native system dialogs, notifications, and content behind the window can still appear in a capture. This setting does not control audio, minimize the window, or change other applications. The existing `Ctrl+Shift+G` shortcut hides or shows the window locally.

Electron's [BrowserWindow.setContentProtection](https://www.electronjs.org/docs/latest/api/browser-window#winsetcontentprotectionenable-macos-windows) uses [SetWindowDisplayAffinity](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity) with `WDA_EXCLUDEFROMCAPTURE` (0x11) on Windows. Disabling protection restores `WDA_NONE` (0). The main process applies the preference at window creation and on changes. The footer shows Electron's reported state. A warning appears if a change cannot be confirmed or saved.

Windows applies the change at the next desktop composition. A frame captured immediately after switching can still contain the prior content. The feature depends on Desktop Window Manager and the capture method. Check your intended capture before showing sensitive content. A camera pointed at the physical display can still see the window.

### Local checks on December 21, 2026

Windows build 26300.10251, Electron 45.4.1, built renderer, isolated profile and sample content. The following results apply to these capture paths and versions only.

| Check | Privacy off | Privacy on | Off again |
| --- | --- | --- | --- |
| Windows `GetWindowDisplayAffinity` | 0 | 0x11 | 0 |
| Snipping Tool, full screen | HetAI visible | Only the teal test background appeared in its place | HetAI visible |
| OBS Studio 33.0.3 Windows Graphics Capture backend (`libobs-winrt`), window source | 1181 × 761 frame | No frame at the 1.25 s sample (0 × 0) | 1181 × 761 frame |

The desktop test verified a second window, hide/show, unchanged window bounds and a restart with privacy off. A hidden secondary window reported affinity 0 before it was first shown and 0x11 once visible. Without the desktop bridge the switch was disabled and labeled **Unavailable**. The renderer continued processing synthetic audio through a privacy change and released the track on pause.

OBS was tested directly through its capture library. The OBS recording pipeline, Display Capture, other capture methods and ongoing streams were not tested. The local tests did not cover Zoom, Google Meet or Microsoft Teams. No remote participant results are available. The Windows 10 build 19041 boundary was covered by automated version checks. All native tests ran on build 26300.

To repeat, run `npm test` and `npm run build`. Open the desktop app with non-sensitive content over a plain background. Capture the same area with the switch off, on and off again, waiting for the desktop to redraw after each change. Check the captured output and confirm the local window remains usable. Restart once with privacy off to check persistence. For conferencing tools, check window sharing and entire-display sharing separately from a second participant's view.

## Production build

Run `npm ci` from a checkout on a machine with Node.js 24. Use `npm run build:win` on Windows to create `release/HetAI-1.0.1-Setup.exe`. With an existing matching x64 Electron runtime in `release/win-unpacked` and NSIS 3 available, `npm run build` followed by `node scripts/build-windows-installer.mjs` reuses the runtime and verifies the app archive before packaging.

Use `npm run build:android` with a JDK, Android SDK platform 36 and Build Tools 36.0.0 to create `release/HetAI-1.0.1.apk`. The script uses the existing Android debug keystore for sideloading, then verifies alignment and signing. For your own signing key, set `HETAI_KEYSTORE`, `HETAI_KEY_ALIAS`, `HETAI_STORE_PASSWORD` and optionally `HETAI_KEY_PASSWORD` outside the repository. Keep the same signing key to update an installed app. Only the public server URL can be set at build time via `VITE_HETAI_SERVER`.

## Answer provider fallback

The default Local Qwen 3 option uses only `http://127.0.0.1:11434` and does not fall back to cloud. If OpenAI or OpenRouter is selected in AI Settings, HetAI tries that provider first, then configured providers in this order: Groq, Cerebras, Google AI Studio, Mistral, DeepSeek, and OpenRouter. It uses `OPENAI_API_KEY`, `GROQ_API_KEY`, `CEREBRAS_API_KEY`, `GOOGLE_API_KEY` (or `GEMINI_API_KEY`), `MISTRAL_API_KEY`, `DEEPSEEK_API_KEY`, and `OPENROUTER_API_KEY`. Providers without a key are skipped; HTTP errors and timeouts fall through to the next provider. A provider returning HTTP 429 is skipped for 60 seconds. Each cloud attempt has an 8-second timeout; total response time can exceed one second.

Amazon Ergo is an explicit Bedrock option in AI Settings and does not fall back to another provider. Set `AWS_BEARER_TOKEN_BEDROCK` to an Amazon Bedrock API key and `AWS_REGION` to a Bedrock region where Ergo is available. The model selector offers the global and US inference profiles. HetAI uses Bedrock's OpenAI-compatible streaming Chat Completions API and sends `max_completion_tokens: 8192`, as required for Ergo reasoning. AWS credentials remain in the local server process; question text is sent to Amazon Bedrock when Amazon Ergo is selected. See AWS's [Ergo model documentation](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html) and [Bedrock Chat Completions API guide](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-chat-completions.html).

`fast_fallback_router.py` is a separate command-line utility using the OpenAI SDK; it is not called by the desktop app. Install its dependencies with `python -m pip install -r requirements-fast-router.txt`. It uses a 0.8-second HTTP timeout per attempt, which cannot guarantee sub-second end-to-end TTFT.

## Windows local mode privacy

- The app requests system-audio permission before capture and shows a persistent active status. Pause, minimize, and hide stop capture. Microphone permission is denied.
- System playback audio is streamed to NVIDIA for transcription and is not saved by HetAI. Review NVIDIA's [API trial terms](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf) and [privacy policy](https://www.nvidia.com/en-us/about-nvidia/privacy-policy/).
- Recognized question text is sent to the configured AI answer provider when requesting an answer.
- Conversation history is currently held in the running app session; persistent transcript history is not yet connected to the database.
- API keys never enter the renderer or desktop bundle. Local Ollama answer requests remain on this PC.
- Closing the window hides it and keeps recording stopped.
- [Screen Capture Privacy](#screen-capture-privacy) requests Windows capture exclusion for HetAI windows. Capture results vary by tool and mode.
