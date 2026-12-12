# notalexa: the complete guide

This folder explains **everything** in notalexa: what was built, how every part works, how the system is designed, where memory and context live, which problems came up and how they were solved, and how to demo and defend the project.

> **notalexa** is a local-first voice assistant for the MacBook notch. Hold **fn**, speak, release. The notch expands, listens, transcribes your voice (whisper.cpp), asks a local AI model (Ollama), and answers in text and a natural voice (Piper). No cloud, no API keys, no subscription.

## Read in this order

| # | File | What you'll learn |
|---|---|---|
| 1 | [01-overview.md](01-overview.md) | What the product does, every feature, the tech stack, and why each piece was chosen |
| 2 | [02-system-design.md](02-system-design.md) | The architecture: layers, processes, services, design rules |
| 3 | [03-one-question-step-by-step.md](03-one-question-step-by-step.md) | Exactly what happens from pressing fn to hearing the answer, with real timings |
| 4 | [04-state-machine.md](04-state-machine.md) | The 8 states of the assistant and why it can never get stuck |
| 5 | [05-memory-and-context.md](05-memory-and-context.md) | Conversation memory, the AI's context window, system prompt, settings, every file stored on disk |
| 6 | [06-native-helper-fn-notch-haptics.md](06-native-helper-fn-notch-haptics.md) | How the Swift helper detects the fn key, measures the notch, and plays haptics |
| 7 | [07-ai-pipeline.md](07-ai-pipeline.md) | whisper.cpp, Ollama and Piper in detail, including speed tricks and the "thinking" fix |
| 8 | [08-ui-and-animations.md](08-ui-and-animations.md) | The notch island, the live waveform, the settings window, and the design system |
| 9 | [09-security-and-privacy.md](09-security-and-privacy.md) | How the app is locked down and what data never leaves the Mac |
| 10 | [10-code-walkthrough.md](10-code-walkthrough.md) | Every file in the repo: what it does and its key functions |
| 11 | [11-setup-run-build.md](11-setup-run-build.md) | Exact commands to install, run, test, and package |
| 12 | [12-testing.md](12-testing.md) | Unit tests, end-to-end self-test, real-mic test, acceptance checklist |
| 13 | [13-problems-and-solutions.md](13-problems-and-solutions.md) | Every real bug found while building and how it was fixed |
| 14 | [14-demo-script.md](14-demo-script.md) | A 5-minute demo plan for presentations |
| 15 | [15-viva-interview-questions.md](15-viva-interview-questions.md) | Likely questions with answers |
| 16 | [16-future-work.md](16-future-work.md) | Ideas for extending the project |

## The project in numbers

- **~6,250 lines** of source in TypeScript, React, Swift, Python and CSS, across **55 files**
- **13 main-process modules**: 10 services, 2 windows, 1 controller
- **8 assistant states**, tested by **48 unit tests**
- **3 local AI engines**: whisper.cpp (speech → text), Ollama (LLM), Piper (text → speech), plus the macOS voice as a fallback
- **Measured speed** with warm models on Apple Silicon: transcription **0.12 s**, first answer word **≈1.3 s**
- **Cost**: ₹0. Everything is free and open source.

## One-line summary for your resume

> Built **notalexa**, a privacy-first macOS voice assistant living in the MacBook notch (Electron + React + TypeScript + a native Swift helper). Push-to-talk on the fn key via a CGEventTap, real-time audio visualisation with the Web Audio API, and a fully local AI pipeline (whisper.cpp → Ollama LLM with token streaming → Piper neural TTS) reaching about 1.3 s to first answer, with a tested state machine, sandboxed IPC, and a signed Apple Silicon build.
