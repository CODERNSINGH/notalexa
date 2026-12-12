<p align="center">
  <img src="assets/icons/icon.png" width="128" alt="notalexa">
</p>

<h1 align="center">notalexa</h1>

<p align="center">
  <b>Your AI. One key away.</b><br>
  A private, local-first voice assistant that lives in the MacBook notch.
</p>

<p align="center">
  <img alt="Platform" src="https://img.shields.io/badge/platform-macOS%2013%2B-111111?style=flat-square">
  <img alt="Apple Silicon" src="https://img.shields.io/badge/Apple%20Silicon-arm64-111111?style=flat-square">
  <img alt="Electron" src="https://img.shields.io/badge/Electron-39-2b2e3a?style=flat-square&logo=electron&logoColor=9feaf9">
  <img alt="React" src="https://img.shields.io/badge/React-19-20232a?style=flat-square&logo=react&logoColor=61dafb">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="Swift" src="https://img.shields.io/badge/Swift-native%20helper-f05138?style=flat-square&logo=swift&logoColor=white">
  <img alt="Tests" src="https://img.shields.io/badge/tests-48%20passing-2ea44f?style=flat-square">
  <img alt="License" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square">
</p>

<p align="center">
  <img src="docs/images/hero.png" alt="notalexa answering a question in the MacBook notch" width="820">
</p>

Hold **fn**, ask a question, let go. The notch grows into a small island, listens, thinks, and answers in text and a natural voice. Speech recognition, the language model and the voice all run on your Mac: no accounts, no API keys, no cloud, no subscription.

| | |
|---|---|
| **Private by design** | Audio, questions and answers never leave the Mac. AI traffic goes only to `127.0.0.1`. |
| **Fast** | Measured on Apple Silicon with warm models: transcription in **0.12 s**, first word of the answer in about **1.2 s**. |
| **Native feel** | Sits exactly on the hardware notch, follows you across screens, Spaces and full-screen apps, and never steals focus. |
| **Free** | whisper.cpp, Ollama and Piper are open source. Nothing paid is required. |

---

## Contents

- [Screenshots](#screenshots)
- [Features](#features)
- [How it works](#how-it-works)
- [Getting started](#getting-started)
- [Usage](#usage)
- [Conversations and memory](#conversations-and-memory)
- [Privacy and security](#privacy-and-security)
- [Development](#development)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Roadmap](#roadmap)
- [License](#license)

---

## Screenshots

**One question, three states.** The island grows out of the notch while you hold the key, shows your words while the model thinks, then streams the answer while it is spoken.

<p align="center">
  <img src="docs/images/states.png" alt="Listening, thinking and answering states of the notch island">
</p>

<sub>Captured from the running app with a recorded question, so the listening waveform is at rest. While you speak, the lines rise with your voice:</sub>

<p align="center">
  <img src="docs/images/waveform.png" alt="Waveform shape at silence, normal speech and loud speech" width="640">
</p>

<sub>The waveform is driven by the real microphone signal: tallest in the middle, short at the edges, and every sound ripples outward from the centre.</sub>

**Settings.** Live setup checks with one-click fixes, model management with RAM control, and saved conversations.

<table>
  <tr>
    <td width="33%"><img src="docs/images/settings-setup.png" alt="Setup tab"></td>
    <td width="33%"><img src="docs/images/settings-ai.png" alt="AI Models tab"></td>
    <td width="33%"><img src="docs/images/settings-history.png" alt="History tab"></td>
  </tr>
  <tr>
    <td align="center"><sub>Setup: every dependency checked live</sub></td>
    <td align="center"><sub>AI Models: switch models, load and unload from RAM</sub></td>
    <td align="center"><sub>History: conversations saved locally</sub></td>
  </tr>
</table>

---

## Features

**Talking to it**
- Hold **fn (Globe)** to talk, release to send. Detected natively with a listen-only `CGEventTap`.
- Alternative hold keys: Right Option, Right Command, Right Control, or Control-Shift-Space.
- Toggle shortcut **Control-Option-Space** (press to start, press to send). Works without any permission.
- **Esc** cancels at any stage. Pressing the key while it answers interrupts and starts a new question.
- fn shortcuts such as fn-Delete are recognised and ignored, so normal typing is never hijacked.
- Haptic feedback on Force Touch trackpads.

**The notch**
- Reads the exact notch size from `NSScreen` and places the island on it. Displays without a notch get a virtual one under the menu bar.
- Opens on the screen you are working on, on your current Space, and over full-screen apps.
- Red recording dot, a live waveform driven by the microphone, a speaking indicator that follows the real voice, and streamed text.
- Errors explain what happened and offer a **Fix** button that opens the right setup step.

**Local AI pipeline**
- **whisper.cpp** for speech recognition, kept warm in memory (0.12 s per question), with a CLI fallback.
- **Ollama** for the language model, with token streaming. Reasoning models are handled so their hidden reasoning is never shown or spoken.
- **Piper** neural voice through a persistent worker, with the macOS voice as an automatic fallback.
- Speech starts after the first sentence, not after the whole answer. All three engines warm up while you are still talking.
- Emoji and markdown in model output are filtered out before anything is shown or spoken.

**Control**
- See which model Ollama holds in RAM, and **load or unload** it from Settings or the menu bar.
- Choose how long the model stays loaded: unload after each answer, 5 minutes, 30 minutes, or always.
- Saved conversation history with search, delete one, and delete all.
- Download and switch speech models, language models and voices from inside the app.

---

## How it works

```mermaid
flowchart LR
    subgraph Input
        K["fn key<br/>(Swift helper, CGEventTap)"]
        M["Microphone<br/>(Web Audio, 16 kHz)"]
    end
    subgraph Brain["Electron main process"]
        C["AssistantController<br/>state machine + pipeline"]
        H["HistoryService<br/>conversations on disk"]
    end
    subgraph Engines["Local AI engines (separate processes)"]
        W["whisper.cpp<br/>speech to text"]
        O["Ollama<br/>language model"]
        P["Piper<br/>text to speech"]
    end
    subgraph Output
        N["Notch island<br/>(React)"]
        A["Speaker<br/>(afplay)"]
    end
    K --> C
    M -->|WAV| C
    C -->|audio| W -->|text| C
    C -->|"question + context"| O -->|streamed tokens| C
    C -->|sentences| P -->|audio| A
    C --> N
    C <--> H
```

**One question, step by step** (timings measured on this project):

| Step | What happens | Time |
|---|---|---|
| Key down | The Swift helper reports fn. The island opens on your current screen. whisper, Ollama and Piper start warming up. | instant |
| Speaking | The renderer records 16 kHz mono audio and draws the live waveform. | while you talk |
| Key up | The audio is encoded as WAV and handed to the warm whisper server. | |
| Transcription | whisper.cpp turns speech into text. | 0.12 s |
| Thinking | The question and the current conversation's last turns are sent to Ollama. | first word ~1.2 s |
| Answering | Tokens stream into the notch. Each finished sentence goes to Piper and is played immediately. | streamed |
| Done | The turn is saved to History. The island collapses after a few seconds. | |

**Design principles**
1. **One source of truth.** Only the main process owns the assistant state. Windows just render it.
2. **One service, one job.** The LLM service talks to Ollama and knows nothing about the notch.
3. **Heavy work out of process.** AI engines run as separate processes, so the UI stays at 60 fps.
4. **Never stuck.** A pure, unit-tested state machine with a timeout on every stage.
5. **Fail soft.** A missing permission, model or runtime produces a clear message and a fix, never a crash.

---

## Getting started

### Requirements

| | |
|---|---|
| Mac | Apple Silicon (M1 or later). A notched MacBook is ideal; other displays get a virtual notch. |
| macOS | 13 Ventura or later |
| Tools | Node.js 20+, Xcode Command Line Tools, [Homebrew](https://brew.sh) |
| AI runtime | [Ollama](https://ollama.com/download/mac) |

### Install and run

```bash
git clone https://github.com/CODERNSINGH/notalexa.git
cd notalexa
npm install

# whisper.cpp + speech model, Ollama model, Piper + voice (free, about 3 GB)
npm run setup:models

# development mode with live reload
npm run dev
```

On first launch the **Setup** page lists anything still missing, with one-click fixes: permissions, model downloads, starting Ollama and installing Piper.

### Build the app

```bash
npm run package
# release/notalexa-0.1.0-arm64.dmg and release/notalexa-0.1.0-arm64-mac.zip
```

`npm run package` signs with your Apple Development or Developer ID certificate when one is available, so macOS permissions such as Input Monitoring stay granted across rebuilds. Without a certificate the build is ad-hoc signed. See [docs/BUILDING.md](docs/BUILDING.md).

### Permissions

| Permission | Why | Without it |
|---|---|---|
| Microphone | Records only while you hold the key | The assistant cannot hear you |
| Input Monitoring | Detects fn being held and released | Use the Control-Option-Space toggle instead |

Tip: set **System Settings > Keyboard > Press Globe key to > Do Nothing**, so tapping fn does not also open the character viewer or dictation.

---

## Usage

| Action | How |
|---|---|
| Ask a question | Hold **fn**, speak, release |
| Toggle mode | **Control-Option-Space** to start, again to send |
| Cancel anything | **Esc** |
| Interrupt an answer | Press the key again |
| Stop the voice, keep the text | **Stop** in the notch |
| New conversation | Menu bar > New Conversation |
| Free the model's RAM | Menu bar > Unload, or Settings > AI Models > Memory |
| Settings and history | Menu bar icon > Settings |

---

## Conversations and memory

Ollama itself is stateless. notalexa provides the memory.

- Questions are grouped into **conversations**. Follow-ups such as "How many people live there?" use the current conversation as context, so "there" is understood.
- If you are idle longer than a set time (default **10 minutes**; 5 to 60 configurable), your next question starts a **new conversation**. A chat from the morning never leaks into the evening.
- Only the last six turns are sent to the model, which keeps answers fast. Everything stays saved.
- Every conversation is stored as a JSON file in `~/Library/Application Support/notalexa/history/`, readable only by your user account. Search it, read it, delete one or delete all from **Settings > History**. Optional automatic deletion after 7, 30 or 90 days.

---

## Privacy and security

- **Local only.** The only network requests are model downloads you start yourself, restricted to Hugging Face and the Ollama library.
- **Recordings are temporary.** Audio is written privately and deleted right after transcription unless you opt in to keep it.
- **Hardened Electron.** Context isolation, sandboxed renderers, strict Content Security Policy, a typed IPC allowlist with sender and payload validation, and only the audio permission granted.
- **Model output cannot act.** Answers are only displayed and spoken. No shell is ever used; child processes are started with argument arrays.
- **Keystrokes stay private.** The native helper is listen-only and reports nothing except the trigger key, Escape while active, and an anonymous "shortcut in use" signal.
- **Validated settings.** A tampered settings or history file cannot inject paths, remote hosts or unexpected values.

---

## Development

| Command | Purpose |
|---|---|
| `npm run dev` | Development mode (renderer hot reload, main process auto-restart) |
| `npm run build` | Build the Swift helper, renderer and main process |
| `npm run package` | Signed `.dmg` and `.zip` for Apple Silicon |
| `npm test` | 48 unit tests (Vitest) |
| `npm run typecheck` | Strict TypeScript check |
| `npm run setup:models` | Install and download all AI components |
| `npm run build:icons` | Regenerate every icon from `assets/icons/notalexa.png` |
| `NOTALEXA_WAV=question.wav npm run selftest` | Run the full pipeline on a recorded question |

Development-only flags (ignored in packaged builds): `--selftest=<wav>`, `--mic-test=<seconds>`, `--data-dir=<path>` for a separate data folder, and `--settings-tab=<tab>`.

**Tests** cover the state machine, streaming text (including the reasoning filter and emoji removal), WAV encoding, settings validation, notch geometry and screen selection, the waveform shape, model memory settings, and the conversation and session rules.

---

## Project structure

```
notalexa/
├── electron/                     Main process (Node.js)
│   ├── main.ts                   Wires every service together; system design overview
│   ├── assistantController.ts    The pipeline and the assistant state
│   ├── services/                 One file per service: speech, LLM, TTS, playback,
│   │                             history, keyboard, haptics, settings, diagnostics
│   ├── windows/                  Notch panel and settings window
│   ├── ipc/handlers.ts           Every IPC endpoint, validated
│   └── native/
│       ├── macOSHelper/main.swift   fn key, notch geometry, active screen, haptics
│       └── piper_bridge.py          Persistent Piper voice worker
├── shared/                       Pure, unit-tested logic shared by both sides
├── src/                          React renderers: notch island and settings
├── tests/                        Vitest unit tests
├── scripts/                      Dev runner, builds, signing, icons, model setup
├── docs/                         Reference documentation and images
└── guide/                        In-depth project guide
```

---

## Documentation

| Document | Contents |
|---|---|
| [guide/](guide/README.md) | The complete project guide: system design, the life of one question, state machine, memory and sessions, native helper, AI pipeline, security, code walkthrough, testing, problems solved |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Processes, services and data flow |
| [docs/MODELS.md](docs/MODELS.md) | Choosing and installing Whisper, Ollama and Piper models, and their licenses |
| [docs/PERMISSIONS.md](docs/PERMISSIONS.md) | Microphone and Input Monitoring |
| [docs/TESTING.md](docs/TESTING.md) | Unit tests, self-test and acceptance checklist |
| [docs/BUILDING.md](docs/BUILDING.md) | Packaging and signing |

---

## Roadmap

- Bundle whisper.cpp inside the app and add one-click Ollama installation, so new users need no Terminal or Homebrew.
- First-run setup that picks a model based on the Mac's memory.
- Voice activity detection to end toggle-mode recordings automatically.
- Optional tools with explicit confirmation in the notch.
- Developer ID signing, notarization and automatic updates.

---

## License

notalexa is released under the [MIT License](LICENSE).

Third-party runtimes and models keep their own licenses: whisper.cpp (MIT), Ollama (MIT), Piper (GPL-3.0), each Piper voice (see its model card), and each Ollama model (see its model page). notalexa does not bundle any of them. They are installed separately on your Mac. Details in [docs/MODELS.md](docs/MODELS.md).

## Acknowledgements

[whisper.cpp](https://github.com/ggml-org/whisper.cpp), [Ollama](https://ollama.com), [Piper](https://github.com/OHF-Voice/piper1-gpl), [Electron](https://www.electronjs.org), and the Qwen, Llama and Gemma model teams.
