# 1. Overview: what notalexa is

## The idea

Today, asking an AI something on a Mac means: open a browser → find the tab → type → read. notalexa removes all of that:

**Hold fn → speak → release → get the answer (written + spoken) right in the notch.**

The MacBook notch is otherwise dead space. notalexa turns it into an assistant, much like the iPhone's Dynamic Island. The island grows out of the camera housing, shows a live waveform of your voice, then shows and speaks the answer, and shrinks back.

## Core philosophy

| Principle | What it means in the code |
|---|---|
| **One key away** | No windows to open. A global key listener lives in a native helper |
| **Local-first** | Speech recognition, the AI model and the voice all run on the Mac. No paid APIs |
| **Feels native** | Transparent panel over the hardware notch, spring animations, haptics, menu-bar app with no Dock icon |
| **Never stuck** | A strict state machine with timeouts on every stage |

## Feature list (all implemented)

### Interaction
- Hold **fn (Globe)** to talk, release to send (native `CGEventTap`)
- Other hold keys: Right ⌥, Right ⌘, Right ⌃, ⌃⇧Space
- **Toggle shortcut** ⌃⌥Space (press to start, press to send). It works without any permission and is recordable in Settings
- **Esc** cancels in any state
- **Interrupt**: press the key while it's answering to ask something new (can be turned off)
- **Stop speaking** button plus an optional global shortcut
- fn **chords** (fn+Delete, fn+arrows) are detected and ignored, so normal shortcuts still work
- **Haptic feedback** on start, on recording end, and when the answer starts (Force Touch trackpad)

### The notch UI
- Detects the real notch size and position for each display (Swift `NSScreen` APIs)
- Opens on the **screen you are working on** and on your **current desktop (Space)**, including over full-screen apps
- On displays without a notch, a virtual notch drops from the menu bar
- Repositions automatically when displays change
- States: listening (red REC dot + centred tapered waveform) → transcribing → thinking → answering (streamed text + voice indicator) → done → collapse
- The waveform uses **real microphone data** (FFT bands + RMS), drawn as thin white lines with attack/release smoothing
- The speaking indicator follows the **real amplitude of the synthesized voice**
- Errors appear in the notch with a hint and a **Fix…** button that opens Setup

### AI pipeline
- **whisper.cpp** speech recognition with selectable models (tiny → large-v3-turbo), English or multilingual
- A warm whisper server keeps the model loaded (≈0.1 s transcription), with a CLI fallback
- **Ollama** LLM: lists and downloads models, starts Ollama if needed, streams tokens
- Reasoning ("thinking") models are handled: their reasoning is never shown or spoken
- **Piper** neural voice with a persistent worker (≈0.2 s per sentence), CLI fallback, and the **macOS voice** as an automatic fallback
- Sentence-by-sentence streaming: the voice starts after the first sentence, not after the whole answer
- **Conversations & history**: follow-ups keep context within a conversation; after N idle minutes the next question starts a new one. Every conversation is saved locally. Search, read, delete one or all in **Settings → History**
- **RAM control**: see which model Ollama holds in memory and **load / unload** it from Settings or the menu bar; choose how long it stays loaded
- Response length: Brief / Balanced / Detailed
- Everything warms up **while you're still talking**

### Settings window (menu bar → Settings…)
- **Setup**: live health checks with one-click fixes (permissions, model downloads, start Ollama, install Piper)
- **General**: hold key, toggle shortcut, stop shortcut, launch at login, start minimized, animations, which display
- **AI Models**: Ollama model list (download/use), response length, conversation memory, Whisper model and language
- **Voice**: on/off, engine, system voice, speed, volume, preview, Piper voice downloads
- **Microphone**: input device, visual sensitivity, level smoothing
- **Interaction**: haptics, auto-collapse and delay, timeout, interruption
- **History**: saved conversations, search, delete one / all, new-chat idle time, retention
- **Privacy**: local-only, keep recordings, delete all audio
- **About**

### Engineering
- Strict TypeScript, React 19, Vite, Electron 39, Swift helper
- Sandboxed renderers, typed IPC whitelist, validated settings
- 48 unit tests, an end-to-end self-test, and a real-microphone test mode
- Apple Silicon `.dmg` and `.zip` packaging with hardened runtime

## Tech stack and why

| Layer | Tech | Why this choice |
|---|---|---|
| Desktop shell | **Electron 39** | Required by the brief. Web UI plus Node for process control |
| UI | **React 19 + TypeScript + Vite** | Component model, type safety, instant reload |
| Native bits | **Swift** helper (CLI, ~350 lines) | Electron *cannot* see fn key-up events or the notch size. Only native APIs can |
| Speech → text | **whisper.cpp** | Best open-source STT, C++ with Apple Metal GPU, MIT license |
| LLM | **Ollama** + `qwen3:4b-instruct` | Free, local, simple HTTP API with streaming; a 4B model fits 8–16 GB Macs |
| Text → speech | **Piper** | Natural neural voices, small (63 MB), fast on CPU, fully offline |
| Audio capture | **Web Audio API** + AudioWorklet | Real-time levels for the visualizer and raw PCM for whisper |
| Playback | **afplay** (macOS) | Built-in, can be killed instantly to stop speech |
| Tests | **Vitest** | Fast, TypeScript-native |
| Packaging | **electron-builder** | `.dmg`/`.zip`, code signing, arm64 only |
