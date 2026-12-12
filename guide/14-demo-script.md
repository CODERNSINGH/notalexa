# 14. Demo script (5 minutes)

## Before the demo (5 min earlier)
- [ ] Ollama running (`ollama list` shows `qwen3:4b-instruct`)
- [ ] notalexa open; Setup page is all green
- [ ] Ask one warm-up question (loads every model)
- [ ] Volume up; Do Not Disturb on
- [ ] Optional: a second screen showing the terminal logs (`npm run dev`)

## 0:00 – The problem (30 s)
"To ask an AI something on a Mac, you open a browser, find a tab, type, and wait. And your data goes to the cloud. notalexa puts a private assistant in the one part of the screen nobody uses: the notch."

## 0:30 – The magic moment (60 s)
1. Hold **fn**: the island grows out of the notch and the white lines move with your voice.
2. Ask: *"What is the capital of France, and what is it famous for?"*
3. Release: Transcribing → Thinking → the answer streams in and is spoken.
4. Point out: "That was transcribed in about a tenth of a second, and the first word came in about a second, fully offline."

## 1:30 – Memory (30 s)
Hold fn: *"How many people live there?"* → it knows "there" means Paris.
"It keeps context within a conversation. If I stay idle for 10 minutes, the next question starts a new one. Everything is saved locally: Settings → History, where I can delete one or all."

## 2:00 – Control (30 s)
- Ask a long question, then press **Stop**: the voice stops instantly.
- Ask again and press **fn** mid-answer: it interrupts and listens.
- **Esc** closes everything.

## 2:30 – Offline proof (30 s)
Turn Wi-Fi **off** and ask another question. It still works.
"Speech recognition, the language model and the voice all run on this Mac's GPU and CPU."

## 3:00 – Settings tour (45 s)
Menu-bar logo → Settings:
- **Setup**: live health checks with one-click fixes
- **AI Models**: switch LLMs, response length
- **Voice**: Piper voices, speed, **Play sample**
- **Privacy**: recordings deleted immediately, clear history

## 3:45 – How it's built (60 s)
Show `guide/02-system-design.md` or the diagram at the top of `electron/main.ts`:
- Electron + React for UI, a **Swift helper** for what Electron can't do (fn key-up, notch size, haptics)
- the pipeline: **whisper.cpp → Ollama (streaming) → Piper**, sentence by sentence
- a **state machine** so it can never get stuck, with 48 unit tests
- security: sandboxed renderers, typed IPC, AI output can't execute anything

## 4:45 – Close (15 s)
"notalexa: your AI, one key away. Private, free, and native to the Mac."

## Backup plan
| If… | Do |
|---|---|
| fn doesn't trigger | use **⌃⌥Space** (press, speak, press) |
| mic issues | `NOTALEXA_WAV=q.wav npm run selftest` shows the full pipeline |
| Ollama slow (cold) | ask the warm-up question again; mention `keep_alive` |
