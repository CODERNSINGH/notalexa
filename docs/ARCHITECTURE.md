# Architecture

## Processes

```
┌──────────────────────────── Electron main (Node) ────────────────────────────┐
│ AssistantController  ← state machine (shared/stateMachine.ts)                │
│   KeyboardService ── NativeHelper (Swift, stdin/stdout JSON) ── Fn/keys, notch, haptics
│   NotchWindowService      SettingsService      DiagnosticsService            │
│   AudioService ─► SpeechRecognitionService ─► whisper-server / whisper-cli   │
│   LLMService ─► Ollama HTTP (127.0.0.1:11434, streamed NDJSON)               │
│   TTSService ─► Piper worker (python, persistent) │ macOS `say` fallback     │
│   PlaybackService ─► afplay                                                   │
└───────────────▲───────────────────────────────────────────▲──────────────────┘
                │ IPC (preload, contextIsolation, validated) │
      ┌─────────┴─────────┐                       ┌─────────┴─────────┐
      │ Notch renderer    │                       │ Settings renderer │
      │ mic capture (Web  │                       │ React             │
      │ Audio + worklet), │                       └───────────────────┘
      │ visualizer, UI    │
      └───────────────────┘
```

- **Main process** owns all state and every side effect. AI work runs in child processes (whisper, Piper, Ollama) or over async HTTP, so the main thread is never blocked.
- **Notch renderer** records the microphone (it's the only place Web Audio is available), draws the visualizer from a real `AnalyserNode`, and renders whatever state the main process sends.
- **Native helper** (`electron/native/macOSHelper/main.swift`, ~350 lines) does only what Electron can't:
  - a **listen-only `CGEventTap`** for Fn/Globe down **and up** (`flagsChanged`, keycode 63/179, `maskSecondaryFn`), right-hand modifiers (device-dependent flag bits), and key-combo holds; Escape while active; an anonymous “chord” signal when another key is pressed while fn is held (Fn+Delete etc. → recording is abandoned silently);
  - **notch geometry** from `NSScreen.safeAreaInsets` + `auxiliaryTopLeftArea/RightArea`, re-sent on `didChangeScreenParametersNotification`;
  - **haptics** via `NSHapticFeedbackManager`.
  It never reports which keys you type, never injects or swallows events, and exits when its stdin closes.

## Pipeline

1. **Key down** → `PTT_DOWN`. Window `showInactive()` (never steals focus), haptic, `capture:start` to the renderer. In parallel: whisper-server, the Ollama model (`keep_alive`) and the Piper voice are warmed up while you talk.
2. Renderer: `getUserMedia` → `AudioContext({sampleRate: 16000})` → `AudioWorklet` collects PCM; `AnalyserNode` feeds the visualizer.
3. **Key up** → `PTT_UP` → `capture:stop` → renderer encodes 16 kHz mono 16-bit WAV → `capture:audio` (validated) → `AudioService` writes it `0600` to a private temp dir.
4. `SpeechRecognitionService` → `whisper-server` on a random loopback port (model stays loaded; ~0.1–0.3 s per utterance), falling back to `whisper-cli`. Non-speech tags and silence hallucinations (“Thank you.”) are filtered.
5. `LLMService` → `POST /api/chat` (stream). Thinking-capable models get `think: true`, so Ollama returns reasoning in a separate `thinking` field that is **never displayed or spoken**. `ThinkFilter` additionally strips `<think>` blocks, and holds output back when capabilities are unknown.
6. Tokens update the notch immediately; `SentenceChunker` cuts speakable sentences → `TTSService` (persistent Piper worker, ~0.1–0.3 s per sentence) → `PlaybackService` queue (`afplay`). Each clip's amplitude envelope is sent to the renderer so the speaking indicator moves with the real voice.
7. LLM done + speech drained → `done` → auto-collapse timer → `closing` → renderer animation → `CLOSED` → window hidden.

## State machine

`shared/stateMachine.ts` is pure and unit-tested:

```
idle ─PTT_DOWN→ listening ─PTT_UP→ transcribing ─TRANSCRIPT→ thinking ─LLM_TOKEN→ answering ─(LLM_DONE ∧ ¬speaking)→ done
  ▲                │CANCEL                         any active ─ERROR→ error                            │
  └── CLOSED ── closing ◄──────────── CANCEL / COLLAPSE (Esc, timeout, auto-collapse) ◄──────────────────┘
```

Guarantees against getting stuck:
- every session has an `AbortController`; a new press, Esc or timeout aborts fetches and kills child processes; results tagged with an old session id are ignored;
- recording auto-submits after the timeout; transcribing/thinking have stage timeouts; `closing` is force-completed after 1.2 s even if the renderer never answers; errors auto-collapse.

## Security model

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP, navigation and `window.open` blocked.
- The preload exposes a fixed typed API (`shared/ipc.ts`); there is no generic `ipcRenderer`.
- Every IPC handler checks the sender frame URL is our own page; notch-only channels (audio, capture events, mouse capture) also require the notch window's `webContents`. Payloads are shape-checked; settings go through `sanitizeSettings` (clamped numbers, enum checks, model ids without paths, absolute binary paths only, loopback-only Ollama host in local-only mode, prototype-pollution-safe merge).
- Child processes are spawned with argument arrays (no shell). LLM output is only rendered as text and passed to TTS over stdin/JSON — never executed or used as a path.
- Permissions: only `media` (audio) is granted to renderers.
- Downloads are restricted to Hugging Face hosts over HTTPS and written atomically (`.part` → rename).

## Files

```
electron/
  main.ts                    app lifecycle, wiring, permission handlers, self-test hook
  preload.ts                 the only renderer bridge
  assistantController.ts     pipeline orchestration
  tray.ts                    menu bar icon/menu
  ipc/handlers.ts            validated IPC handlers
  windows/notchWindow.ts     NotchWindowService (geometry, panel window, click-through)
  windows/settingsWindow.ts
  services/                  keyboard, audio, speechRecognition, llm, tts, playback, haptic,
                             settings, diagnostics, nativeHelper, util
  native/macOSHelper/main.swift   Fn/keys, notch geometry, haptics
  native/piper_bridge.py          persistent Piper worker
shared/                      types, state machine, settings schema, text/WAV/geometry utils, IPC contract
src/                         React renderers (notch + settings), hooks, audio capture, styles
tests/                       vitest unit tests
scripts/                     dev runner, builds, icons, model setup
```
