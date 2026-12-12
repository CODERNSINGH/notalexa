# 10. Code walkthrough: every file

Line counts are approximate. Files marked (key) are the most important to understand first.

## electron/: main process

| File | Lines | What it does | Key functions |
|---|---|---|---|
| (key) `main.ts` | 240 | Entry point. The **system design diagram** is at the top. Creates every service (dependency injection), applies settings, registers IPC, sets permission handlers, runs the self-test and mic test, handles a clean quit | `main()`, `applySettings()` |
| (key) `assistantController.ts` | 450 | **The brain.** Owns the state, handles key events, runs the pipeline (audio → whisper → Ollama → TTS → playback), manages sessions, timers, conversation memory, errors | `pttDown`, `pttUp`, `process`, `speak`, `escape`, `stopSpeaking`, `selfTest` |
| `preload.ts` | 47 | The only bridge to renderers: exposes `window.notalexa` | `subscribe()` |
| `tray.ts` | 64 | Menu-bar icon and menu (status, start/stop, settings, quit) | `MenuBar.refresh()` |
| `ipc/handlers.ts` | 112 | Every IPC endpoint, with sender and payload validation | `registerIpc()` |
| `windows/common.ts` | 38 | Secure `webPreferences`, page loading, navigation lock-down | `secureWebPreferences`, `lockDown` |
| (key) `windows/notchWindow.ts` | 139 | The transparent panel over the notch; positioning from helper or Electron data; mouse pass-through | `create`, `reposition`, `show`, `hide`, `setMouseCapture` |
| `windows/settingsWindow.ts` | 41 | Settings window (vibrancy, hidden title bar) | `openSettingsWindow(tab)` |

### electron/services/

| File | Lines | Job |
|---|---|---|
| `util.ts` | 183 | Shared helpers: app paths, logging, `findBinary`, `run()` (spawn with timeout and abort, **no shell**), safe HTTPS `download()` |
| `historyService.ts` | 150 | Saved conversations (one JSON file each), sessions (`activeFor`), delete one/all, retention |
| `settingsService.ts` | 53 | Load, validate and atomically save `settings.json`; emits `changed` |
| `nativeHelper.ts` | 125 | Starts and restarts the Swift helper; parses its JSON lines; `whenReady()` |
| `keyboardService.ts` | 108 | fn hold via helper, ⌃⌥Space toggle via `globalShortcut`, Esc fallback, stop-speaking shortcut |
| `hapticService.ts` | 24 | Maps moments (activate, recorded, responding) to haptic patterns |
| `audioService.ts` | 79 | Validates the WAV, saves it privately, deletes it or keeps it, purges temp files |
| (key) `speechRecognitionService.ts` | 257 | whisper.cpp: warm server + CLI fallback, model catalog and download |
| (key) `llmService.ts` | 255 | Ollama: status, models, pull, warm-up, **load / unload / memory**, capabilities, **streaming chat**, thinking handling, error diagnosis, system prompt |
| (key) `ttsService.ts` | 290 | `TTSEngine` interface; Piper (persistent worker + CLI) and macOS voice; voice catalog and download |
| `playbackService.ts` | 104 | Sequential `afplay` queue, instant stop, loudness envelope per clip |
| `diagnosticsService.ts` | 219 | Setup checks, one-click fixes, downloads with progress, Piper installer |

### electron/native/

| File | Job |
|---|---|
| (key) `macOSHelper/main.swift` | fn/modifier/combo hold detection (listen-only CGEventTap), Escape, chord detection, notch geometry, haptics. See [06](06-native-helper-fn-notch-haptics.md) |
| `piper_bridge.py` | Persistent Piper worker: loads the voice once, synthesises sentences on request |

## shared/: pure logic (no Electron, fully testable)

| File | Lines | Job |
|---|---|---|
| (key) `types.ts` | 224 | All shared types: `AssistantState`, `Settings` + defaults, `ErrorCode`, diagnostics, geometry |
| (key) `stateMachine.ts` | 110 | `reduce(state, event)`, the assistant's rules ([04](04-state-machine.md)) |
| `settingsSchema.ts` | 135 | `sanitizeSettings`, `applyPatch`, `isLoopbackUrl` |
| `ipc.ts` | 96 | Channel names and the `NotalexaAPI` interface (the IPC contract) |
| `text.ts` | 200 | `ThinkFilter`, `SentenceChunker`, `cleanForSpeech`, `cleanTranscript`, `isMeaninglessTranscript`, `NDJSONParser` |
| `history.ts` | 140 | Session rule `isSessionExpired`, `contextMessages`, ids, titles, validation, search, retention |
| `wav.ts` | 97 | `encodeWav`, `parseWav`, `wavEnvelope` |
| `geometry.ts` | 62 | `computeNotchGeometry`, `inferNotch`, `pickScreen` |

## src/: renderers (React)

| File | Job |
|---|---|
| `notch/main.tsx`, `settings/main.tsx` | entry points for the two windows |
| `services/api.ts` | typed `window.notalexa` |
| (key) `services/audioCapture.ts` | mic → AudioContext 16 kHz → analyser + worklet → WAV; friendly mic errors; device fallback |
| `hooks/useAssistant.ts` | `useAssistantState` (state + geometry), `useCaptureBridge` (start/stop recording on main's command), `usePlaybackEnvelope` |
| (key) `components/Notch/Notch.tsx` | the island: sizes, phases, open/close animation, mouse capture, buttons |
| `components/AudioVisualizer/AudioVisualizer.tsx` | centred tapered waveform (`taper()`, outward ripple) + red `RecordingDot` |
| `components/ProcessingIndicator/ProcessingIndicator.tsx` | transcript + "Thinking…" |
| `components/ResponseView/ResponseView.tsx` | streamed answer, speaking bars |
| `components/Settings/SettingsApp.tsx` | all settings tabs, setup checks, model lists, downloads |
| `components/Settings/controls.tsx` | Toggle, Select, Slider, Segmented, Button, Progress, Row, Section |
| `components/Settings/HistoryPanel.tsx` | History tab: grouped list, search, chat view, delete one / all, session settings |
| `components/Settings/ModelMemory.tsx` | AI model RAM: live view, load / unload, keep-in-memory setting |
| `components/Settings/ShortcutRecorder.tsx` | records an accelerator from key presses |
| `assets/logo.png`, `assets/logo-ring.png` | brand logo (generated from `assets/icons/notalexa.png`) |
| `styles/tokens.css` | design tokens, light/dark |
| `styles/notch.css`, `styles/settings.css` | component styles and animations |

`public/recorder-worklet.js` runs on the audio thread and forwards raw PCM blocks, so recording never drops audio even if the UI is busy.

## tests/

`stateMachine`, `text`, `wav`, `settings`, `geometry`, `visualizer`, `llm`, `history`: 48 tests. See [12](12-testing.md).

## scripts/

| Script | Job |
|---|---|
| `dev.mjs` | Vite dev server + esbuild watch + Electron auto-restart |
| `build-electron.mjs` | bundle main and preload with esbuild |
| `build-helper.sh` | compile the Swift helper (arm64) and ad-hoc sign it |
| `make-icons.py` | app icon (.icns), menu-bar template icons, and UI logos from **your `notalexa.png`** |
| `setup-models.sh` | install whisper.cpp, Whisper model, Ollama model, Piper and a voice |

## Config files

| File | Job |
|---|---|
| `package.json` | dependencies and npm scripts |
| `vite.config.ts` | two pages (notch, settings), dev server port 5733 |
| `tsconfig.json` | strict TypeScript |
| `electron-builder.yml` | packaging: arm64 dmg/zip, helper + piper bridge + icons as resources, `LSUIElement`, mic usage text, hardened runtime |
| `build/entitlements.mac.plist` | JIT, audio input, library validation |
| `notch.html`, `settings.html` | HTML shells with a strict CSP |

## How to read the code in 30 minutes

1. `electron/main.ts`: the diagram at the top, then how services are created.
2. `shared/stateMachine.ts`: the rules.
3. `electron/assistantController.ts`: `pttDown` → `pttUp` → `process` → `speak`.
4. `electron/services/llmService.ts` → `chat()`: streaming.
5. `src/components/Notch/Notch.tsx`: how state becomes UI.
6. `electron/native/macOSHelper/main.swift` → `KeyMonitor.handle`: the fn key.
