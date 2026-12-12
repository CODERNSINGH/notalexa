# 2. System design

## The big picture

```
┌─────────────────────────────── macOS ─────────────────────────────────────────┐
│                                                                               │
│  ┌─────────────── Electron MAIN process (Node.js) — "the brain" ────────────┐ │
│  │                                                                          │ │
│  │  INPUT                     BRAIN                       OUTPUT            │ │
│  │  KeyboardService ───────►  AssistantController  ─────► NotchWindowService │ │
│  │  NativeHelper (Swift)      (state machine +             PlaybackService   │ │
│  │                             pipeline)                   HapticService     │ │
│  │                                │                                          │ │
│  │      ┌───────────┬─────────────┼──────────────┬─────────────┐             │ │
│  │      ▼           ▼             ▼              ▼             ▼             │ │
│  │  AudioService  SpeechRecog.   LLMService    TTSService   SettingsService  │ │
│  │                Service                                   DiagnosticsSvc   │ │
│  └──────┬────────────┬──────────────┬──────────────┬─────────────────────────┘ │
│         │ IPC        │ spawn/HTTP   │ HTTP         │ spawn                     │
│  ┌──────▼──────┐ ┌───▼──────────┐ ┌─▼──────────┐ ┌─▼──────────────┐            │
│  │ Notch       │ │whisper-server│ │ Ollama     │ │ Piper worker   │            │
│  │ renderer    │ │ (C++/Metal)  │ │ :11434     │ │ (Python/ONNX)  │            │
│  │ React + mic │ └──────────────┘ └────────────┘ └────────────────┘            │
│  ├─────────────┤                                                               │
│  │ Settings    │   notalexa-helper (Swift): CGEventTap · NSScreen · haptics    │
│  │ renderer    │                                                               │
│  └─────────────┘                                                               │
└───────────────────────────────────────────────────────────────────────────────┘
```

## The 3 layers

| Layer | Lives in | Responsibility |
|---|---|---|
| **Input** | `nativeHelper.ts`, `keyboardService.ts`, notch renderer (`audioCapture.ts`) | Turn the physical world (keys, microphone, screens) into events |
| **Brain** | `assistantController.ts` + `shared/stateMachine.ts` | Decide what happens next, run the pipeline, handle every error |
| **Output** | `notchWindow.ts`, `playbackService.ts`, `hapticService.ts`, React components | Show, speak, and vibrate |

The **AI engines** (whisper, Ollama, Piper) are separate programs. Our services are thin wrappers that start them, talk to them, and translate their errors into friendly messages.

## Processes

| Process | Language | Started by | Why separate |
|---|---|---|---|
| Electron main | TypeScript (Node) | you | Owns all state and logic |
| Notch renderer | React | main | Draws the island and records the mic (Web Audio only exists in a renderer) |
| Settings renderer | React | main (on demand) | Settings UI |
| `notalexa-helper` | Swift | main, at startup | Native macOS APIs Electron doesn't have |
| `whisper-server` | C++ | main, on first fn press | Keeps the speech model in memory |
| Ollama | Go | the user / us | The LLM runtime |
| Piper worker | Python | main, on first fn press | Keeps the voice model in memory |
| `afplay` | macOS | main, per sentence | Plays audio; killed instantly on Stop |

**Why so many processes?** AI inference is heavy. If it ran in the main process, the UI would freeze. As separate processes they use other CPU/GPU cores, and if one crashes, the app just shows an error and continues. That's fault isolation.

## Design rules (these are written at the top of `electron/main.ts` too)

1. **Single source of truth.** Only the main process holds the assistant state. Renderers receive it and draw it, nothing more.
2. **One service = one job.** `LLMService` only talks to Ollama. It doesn't know a notch exists.
3. **Heavy work out of process.** The UI stays at 60 fps while the AI works.
4. **Local only.** The only network calls are model downloads the user clicks.
5. **Least privilege.** Renderers are sandboxed and can only call the functions listed in `shared/ipc.ts`.
6. **Fail soft.** Every missing dependency (no Ollama, no mic permission, no model) produces a clear message and a Fix button, never a crash.

## Communication patterns

| From → To | How | Example |
|---|---|---|
| Main → renderer | `webContents.send(channel, data)` | new state, geometry, "start recording" |
| Renderer → main | `ipcRenderer.invoke/send` through the preload API | recorded WAV, "stop speaking" |
| Main ↔ Swift helper | JSON lines over stdin/stdout | `{"type":"key","event":"pttDown"}` |
| Main ↔ Piper worker | JSON lines over stdin/stdout | `{"id":1,"text":"Hi","out":"/…/a.wav"}` |
| Main → whisper-server | HTTP POST (multipart WAV) on `127.0.0.1:<random>` | returns text |
| Main → Ollama | HTTP POST `/api/chat`, streamed NDJSON | tokens one by one |

Newline-delimited JSON (NDJSON) is used everywhere a child process talks to us. It's simple, language-independent, and easy to debug.

## Design patterns used

| Pattern | Where |
|---|---|
| **State machine** (reducer) | `shared/stateMachine.ts`: pure `reduce(state, event)` |
| **Service layer** | `electron/services/*`: each with a small public API |
| **Observer / events** | Services are `EventEmitter`s (`keyboard.on('pttDown')`, `playback.on('drained')`) |
| **Strategy** | `TTSEngine` interface with `PiperEngine` and `SystemVoiceEngine` |
| **Fallback chain** | whisper-server → whisper-cli; Piper worker → Piper CLI → macOS voice; fn key → toggle shortcut |
| **Producer/consumer queue** | sentences → TTS chain → `PlaybackService` queue |
| **Cancellation token** | one `AbortController` per question cancels everything at once |
| **Facade** | `preload.ts` exposes one clean `window.notalexa` API |
| **Dependency injection** | `main.ts` builds all services and passes them into the controller |

## Folder structure

```
notalexa/
├── electron/                 MAIN PROCESS (Node)
│   ├── main.ts               builds every service and wires them together
│   ├── assistantController.ts   the brain: pipeline + state
│   ├── preload.ts            the only bridge to the renderers
│   ├── tray.ts               menu bar icon
│   ├── ipc/handlers.ts       every IPC endpoint, validated
│   ├── windows/              notch window + settings window
│   ├── services/             one file per service
│   └── native/
│       ├── macOSHelper/main.swift   fn key, notch size, haptics
│       └── piper_bridge.py           persistent voice worker
├── shared/                   PURE CODE used by both sides (fully unit-tested)
│   ├── types.ts  stateMachine.ts  settingsSchema.ts  ipc.ts
│   └── text.ts  wav.ts  geometry.ts
├── src/                      RENDERERS (React)
│   ├── notch/  settings/     entry points
│   ├── components/           Notch, AudioVisualizer, ResponseView, Settings…
│   ├── hooks/  services/     mic capture, IPC hooks
│   └── styles/               design tokens + CSS
├── public/recorder-worklet.js   audio thread recorder
├── tests/                    vitest
├── scripts/                  dev runner, builds, icons, model setup
├── docs/                     reference docs
└── guide/                    ← you are here
```

The `shared/` folder is the key idea for testability. All tricky logic (state transitions, text streaming, WAV encoding, settings validation, notch math) is in **pure functions with no Electron imports**, so it runs in plain unit tests.
