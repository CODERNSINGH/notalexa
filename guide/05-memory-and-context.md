# 5. Memory and context: what is remembered, where, and for how long

"Memory" in notalexa means four different things. Here they are, one by one.

## 5.1 Conversations, sessions and saved history

**Ollama remembers nothing.** Every request to Ollama is independent. "Memory" exists only because notalexa sends the earlier turns along with each new question. notalexa owns that memory, not Ollama.

### The model of the data

```
Conversation (= a session)                     saved as history/<id>.json  (0600)
├─ id      c-20261212-090507-r6j779
├─ title   "Capital of France?"                ← first question
├─ startedAt / updatedAt
└─ turns
   ├─ { question, answer, at, model }
   ├─ { question, answer, at, model }
   └─ …
```

### How two conversations are split (the session rule)

There is always one **active** conversation. When you ask something, `historyService.activeFor(newChatAfterMin)` decides:

```
            time since the last answer in the active conversation
                     ≤ N minutes                 > N minutes  (or none yet)
                          │                              │
               CONTINUE the same chat          START a new conversation
          (earlier turns sent as context)      (no context: fresh start)
```

- **N = "Start a new conversation after"**: 5 / **10 (default)** / 15 / 30 / 60 minutes idle (History tab).
- The clock is the time of the **last answer**, so a long back-and-forth stays one conversation as long as each gap is shorter than N, even if the whole chat lasts an hour.
- **Manual split:** menu bar → *New Conversation*, or History → *Start new*.
- **Deleting** the active conversation also starts fresh.
- After a **restart**, the most recent conversation is resumed, but the same idle rule applies.

Example (verified by the integration test):

| Time | You ask | Result |
|---|---|---|
| 09:00 | "Capital of France?" | new conversation **A** (no context) |
| 09:02 | "How many people live there?" | **A**, 1 earlier turn as context → "there" = Paris |
| 09:09 | "Famous food there?" | **A**, 2 earlier turns |
| *(app restarted)* | | A is resumed |
| 09:15 | "And the language?" | **A**, 3 earlier turns (6 min gap) |
| 11:30 | "Weather in Tokyo?" | idle 2 h 15 min → new conversation **B** |

### What is sent to the model

`[system prompt] + [last 6 turns of the ACTIVE conversation] + [new question]` (`contextMessages()`, `MAX_CONTEXT_TURNS = 6`). Six turns fit comfortably in the 4,096-token context and keep answers fast. Older turns of a long conversation stay saved and visible in History; they just aren't sent. *Remember conversation* off = no context is sent, but history is still saved.

### Saved history (Settings → History)

- Every finished answer is appended to its conversation file **immediately** (atomic write: `.tmp` → rename). A crash can't corrupt it, and nothing is lost on quit.
- Folder `~/Library/Application Support/notalexa/history/` is `0700` and files are `0600`, so only your macOS user can read them. Plain JSON, easy to back up.
- **History tab:** conversations grouped by *Today / Yesterday / date*, search over questions and answers, click to read as chat bubbles, the trash button to **delete one**, **Delete all** (click twice to confirm), *current* tag on the active conversation.
- **Settings:** *Save conversations* (off = RAM only, nothing written), *Start a new conversation after*, *Keep history* (forever / 90 / 30 / 7 days, auto-deleted on launch and when changed), *Start new*.
- Only **completed** answers are saved. Cancelled (Esc) and failed questions are not.
- Files are validated on load (`parseConversation`); ids are checked against a strict pattern before being used as file names, so a tampered file can't point outside the folder.

**Code:** `shared/history.ts` (pure rules, tested in `tests/history.test.ts`), `electron/services/historyService.ts` (disk + sessions), `assistantController.process()` (uses `activeFor` / `addTurn`), `src/components/Settings/HistoryPanel.tsx`, IPC `history:*`.

## 5.2 The AI's context (what the model "knows" for each question)

**Where:** `electron/services/llmService.ts` → `systemPrompt()`

Each request includes a system prompt that sets the assistant's behaviour:

```
You are notalexa, a voice assistant that lives in the notch of the user's Mac.
Your replies are read aloud by a text-to-speech voice and shown in a small panel.
Answer in one or two short sentences.                   ← changes with "Response length"
Speak naturally. Do not use markdown, bullet lists, tables, code blocks, emoji or URLs…
If you do not know something or it needs live data (news, weather, prices), say so briefly.
You cannot run commands, open apps, or access files.
Current date and time: Saturday, December 12, 2026 at 2:16 AM.   ← so "what day is it" works
```

| Setting | Prompt line |
|---|---|
| Brief | "Answer in one or two short sentences." |
| Balanced | "Answer in at most four sentences." |
| Detailed | "Answer thoroughly but stay under two short paragraphs." |

Other model parameters: `temperature: 0.6`, `num_ctx: 4096`, `keep_alive: '30m'` (the model stays in Ollama's memory for 30 minutes, so the next question is instant).

**Model memory (RAM/GPU):** while loaded, Ollama holds the model (measured: **3.5 GB** for `qwen3:4b-instruct`). You control it (see 5.2b below). The warm whisper server (~200 MB) stops after 10 idle minutes. The Piper worker (~150 MB) lives until you quit.

## 5.2b Loading and unloading the AI model (RAM control)

**Is Ollama inside notalexa?** No. Ollama is a **separate server process** on `127.0.0.1:11434`. notalexa is a client that talks to it over HTTP. The model's weights live in the Ollama process's RAM, not in notalexa.

**Can notalexa unload a model if Ollama was started from a terminal?** Yes. The Ollama app, `ollama serve` and `ollama run` all start the **same single server**, and any client can tell it to free a model. (If a terminal `ollama run` chat is still open, its next message loads it again.)

| Action | Ollama API | Measured |
|---|---|---|
| What's in RAM? | `GET /api/ps` → name, size, expiry | ~5 ms |
| Load now | `POST /api/generate {model, keep_alive}` with no prompt | 1.9 s (cold) |
| Unload now | `POST /api/generate {model, keep_alive: 0}`, then wait until `/api/ps` no longer lists it (Ollama frees asynchronously) | **0.3 s, 3.5 GB freed** |

**Where in the app:**
- **Settings → AI Models → Memory:** live view (refreshes every 3 s) with a RAM bar, each loaded model with size, quantization and auto-unload time, an **Unload** button per model, **Unload all**, **Load now** for the selected model, and the *Keep model in memory* setting.
- **Menu bar:** `AI model: qwen3:4b-instruct — 3.5 GB RAM` → **Unload to Free 3.5 GB** (or **Load …** when nothing is loaded). Refreshed every 15 s and after every answer.

**Keep model in memory** (`ai.keepModelLoaded` → Ollama `keep_alive`, see `keepAliveFor()`):

| Setting | keep_alive | Trade-off |
|---|---|---|
| Unload after each answer | `0` | least RAM; every question waits ~2 s to load |
| 5 minutes | `'5m'` | good for occasional use |
| 30 minutes (default) | `'30m'` | fast follow-ups |
| Always | `-1` | fastest; RAM stays used until you click Unload |

The model is warmed up when you press fn, so even after an unload, most of the loading happens while you're still talking.

**Code:** `llmService.memory()`, `load()`, `unload()`, `unloadAll()`; IPC `model:memory`, `model:load`, `model:unload` (names validated); UI `src/components/Settings/ModelMemory.tsx`; menu `electron/tray.ts → memoryItems()`.

## 5.3 Settings memory (persisted)

**Where:** `electron/services/settingsService.ts`
**File:** `~/Library/Application Support/notalexa/settings.json` (permission `0600`)

- Loaded once at startup and **validated** by `sanitizeSettings()`. A corrupted or tampered file can't break the app; bad values fall back to defaults.
- Saved atomically on every change: write `settings.json.tmp`, then rename. A crash mid-write never leaves a half-written file.
- Only the settings are saved, never conversations.

Example:
```json
{
  "general": { "launchAtLogin": false, "startMinimized": true, "animations": true, "display": "notch" },
  "shortcuts": { "trigger": { "kind": "fn", "keyCode": 63, "modifiers": [], "label": "fn (Globe)" },
                 "toggleShortcut": "Control+Option+Space", "stopSpeakingShortcut": "" },
  "ai": { "ollamaHost": "http://127.0.0.1:11434", "ollamaModel": "qwen3:4b-instruct",
          "whisperModel": "base.en", "whisperLanguage": "en", "responseLength": "brief",
          "rememberConversation": true },
  "voice": { "enabled": true, "engine": "piper", "piperVoice": "en_US-lessac-medium", "speed": 1, "volume": 0.9 },
  …
}
```

## 5.4 Everything stored on disk

All under `~/Library/Application Support/notalexa/`:

| Path | What | Lifetime |
|---|---|---|
| `settings.json` | your settings | permanent |
| `history/<id>.json` | one file per conversation | until deleted, or *Keep history* expires it |
| `models/whisper/ggml-*.bin` | speech models | until you delete them |
| `models/piper/*.onnx(.json)` | voice models | until you delete them |
| `piper-venv/` | private Python environment with Piper | permanent |
| `tmp/rec-*.wav` | your recording | **deleted right after transcription** |
| `tmp/tts-*.wav` | synthesized speech | **deleted right after it plays** |
| `recordings/` | kept recordings | only if *Keep recordings* is on |

Ollama models live in Ollama's own folder (`~/.ollama/models`).

Cleanup safety nets:
- At startup, `audioService.init()` empties `tmp/`, removing leftovers from a crash.
- On quit, `purgeTemp()` runs again.
- Settings → Privacy → *Delete all* removes `tmp/` and `recordings/`.

## 5.5 Short-lived runtime memory (per question)

| Data | Where | Freed when |
|---|---|---|
| Audio chunks (Float32) | renderer `AudioCapture.chunks` | WAV is sent, or cancel |
| Current state (transcript, response) | `controller.state` | next question / collapse |
| `Session` (AbortController, speech chain) | `controller.session` | next question / Esc |
| Playback queue | `PlaybackService.queue` | played or Stop |

## Summary

| Memory | Persistent? | Leaves the Mac? |
|---|---|---|
| Conversation history | Yes, `history/*.json` (0600), until you delete it or it expires | Never |
| Active session context | No, last 6 turns, new chat after N idle minutes | Never |
| System prompt / context | No, rebuilt every question | Never |
| Settings | Yes, `settings.json` | Never |
| Recordings | No, deleted immediately (unless opted in) | Never |
| Models | Yes, on disk | downloaded once, from Hugging Face / Ollama |
