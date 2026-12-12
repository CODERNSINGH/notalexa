# 15. Viva / interview questions with answers

## Product

**Q: What problem does notalexa solve?**
Asking an AI on a laptop takes several steps and usually sends your data to the cloud. notalexa is one key press, works offline, and keeps everything on the device. It also uses the otherwise wasted notch area.

**Q: Why local instead of the OpenAI API?**
Privacy (voice never leaves the Mac), zero cost, works offline, no API keys. Apple Silicon is fast enough for a 4B-parameter model and Whisper.

## Architecture

**Q: Explain the architecture in one minute.**
Electron main process = the brain, holding a state machine and services. Two React renderers: the notch (also records the mic) and Settings. A Swift helper handles the fn key, notch geometry and haptics. AI runs in separate processes: whisper-server, Ollama, and a Piper worker. Communication uses IPC, JSON lines over stdin/stdout, and local HTTP.

**Q: Why a Swift helper if the brief says Electron?**
Electron's `globalShortcut` can't detect fn and never reports key-up, and push-to-talk needs key-up. It also has no notch or haptic APIs. The helper is ~350 lines and only does those three things. Everything else stays in TypeScript.

**Q: Why separate processes for AI?**
Inference is CPU/GPU heavy. In the main process it would freeze the UI. Separate processes give parallelism and fault isolation: a crash shows an error instead of killing the app.

**Q: Why a state machine?**
Many async events overlap (key, mic, stream, voice, Esc). A pure `reduce(state, event)` makes impossible states impossible, ignores stale events, and is easy to unit-test. Plus timeouts on every stage mean it can never get stuck.

**Q: How do you cancel work when the user presses Esc?**
Each question gets a `Session` with an `AbortController`. Its signal is passed to the whisper fetch, the Ollama stream, Piper requests and child processes. `abort()` cancels them all. Results carry a session id, so late results are ignored.

## AI

**Q: How is the latency so low?**
(1) Warm-up: all three models start loading at key-down, while you're still talking. (2) Warm whisper server: the model stays in memory (0.12 s vs 1.3 s). (3) Streaming: tokens appear as they're generated. (4) Sentence-level TTS: the voice starts after the first sentence. (5) A persistent Piper worker. (6) `keep_alive` keeps the LLM loaded for 30 min.

**Q: How does streaming work?**
Ollama returns NDJSON, one JSON object per token. We read the HTTP body as a stream; `NDJSONParser` handles lines split across chunks; each token updates the UI and feeds `SentenceChunker`, which emits full sentences for TTS.

**Q: What was the "thinking" bug?**
Qwen3 is a reasoning model. It ignored `think:false` and streamed its reasoning into the answer, so it was spoken aloud. Fixed by querying `/api/show` for capabilities and sending `think:true` so reasoning arrives in a separate field we never read, plus a filter for bare `</think>` and a guard mode. Default switched to the instruct model.

**Q: How does conversation memory work, and how are conversations split?**
Ollama is stateless, so notalexa sends the context itself: system prompt + the last 6 turns of the *active* conversation + the new question. Conversations are sessions: if the gap since the last answer is longer than N minutes (default 10), the next question starts a new conversation with no context. Each conversation is saved as a JSON file (0600) and can be searched, read, deleted one by one or all at once. The split rule is a pure function (`isSessionExpired`) with unit tests.

**Q: Why whisper `base.en`?**
Best speed/accuracy trade-off for English on a laptop: 142 MB, ~0.1 s warm. Users can switch to `small.en` or `large-v3-turbo` for accuracy, or multilingual models.

**Q: Why Piper and not the macOS voice?**
Piper's neural voices sound much more natural and still run fast on CPU. The macOS voice remains an automatic fallback through the `TTSEngine` interface (strategy pattern).

**Q: How does the app free the model's RAM? Does it own Ollama?**
No. Ollama is a separate local server, and notalexa is an HTTP client. `GET /api/ps` shows what's loaded; `keep_alive: 0` unloads it. Because there is one server, this works even if Ollama was started from a terminal. Unloading is asynchronous, so the app polls `/api/ps` until the model is gone (≈0.3 s for 3.5 GB). A *Keep model in memory* setting maps to `keep_alive` (0 / 5m / 30m / -1).

## Audio and UI

**Q: How does the visualizer use real input?**
Web Audio: mic → `AnalyserNode`. Each frame reads FFT magnitudes in the voice band (90 Hz–4 kHz), splits them into log-spaced bands, and applies attack/release smoothing. It draws 48 thin white lines on a canvas. With no input it stays flat; the self-test proves that.

**Q: Why record at 16 kHz?**
Whisper's native rate. `AudioContext({sampleRate:16000})` makes Chromium resample in C++, so we skip a JS resampling step and send small files.

**Q: How does the island align with the notch?**
The Swift helper reads `safeAreaInsets.top` (height) and `auxiliaryTopLeftArea`/`RightArea` (the menu bar either side) to get the exact notch rectangle, converts coordinates to top-left origin, and `computeNotchGeometry` centres a transparent panel window on it. On external displays it creates a virtual notch.

**Q: How do you avoid stealing focus or blocking clicks?**
Panel window, `focusable:false`, `showInactive()`. `setIgnoreMouseEvents(true, {forward:true})` lets clicks pass through except when the pointer is over the island.

## Security

**Q: How is the Electron app secured?**
contextIsolation, sandbox, no nodeIntegration, strict CSP, blocked navigation, typed preload API only, sender and payload validation on every IPC call, only the audio permission granted, and validated settings.

**Q: Could a malicious answer from the LLM do harm?**
No. Output is only rendered as text and spoken. No shell is ever used (`spawn` with argument arrays), output is never used as a path or command, and the model has no tools.

**Q: What data leaves the computer?**
None during use. Traffic goes only to 127.0.0.1. The only internet access is model downloads the user starts, restricted to Hugging Face hosts over HTTPS.

## Testing and engineering

**Q: How did you test it?**
48 unit tests on the pure logic (state machine, streaming text, WAV, settings, geometry), an end-to-end self-test that runs the real pipeline on a WAV file, a real-mic test mode, screenshots of every UI state, and a 20-point acceptance checklist.

**Q: Hardest bug?**
Pick one from [13-problems-and-solutions.md](13-problems-and-solutions.md). The 31 s → 0.12 s whisper readiness bug or the thinking leak are good stories.

**Q: What would you improve next?**
See [16-future-work.md](16-future-work.md): wake word, tools with confirmation, voice activity detection to auto-stop, history UI, and Developer ID signing with auto-update.
