# 7. The AI pipeline in detail

```
 mic → WAV ──► whisper.cpp ──► text ──► Ollama LLM ──► tokens ──► sentences ──► Piper ──► afplay
      16 kHz     (0.12 s)               (1.3 s first)  (streamed)  (chunker)    (0.2 s)
```

## 7.1 Speech → text: whisper.cpp

**Service:** `electron/services/speechRecognitionService.ts`

whisper.cpp is a C++ port of OpenAI's Whisper that runs on the Apple GPU (Metal). It needs **16 kHz, mono, 16-bit PCM WAV**, so the renderer records at exactly that format (`AudioContext({ sampleRate: 16000 })`) and `shared/wav.ts` encodes it.

### Two modes (fast first, then fallback)

| Mode | How | Speed | When |
|---|---|---|---|
| **Warm server** | `whisper-server` on `127.0.0.1:<random port>`, model stays in memory, POST the WAV | **~0.12 s** | default |
| CLI | run `whisper-cli -m model -f file.wav -nt -np -sns` per question | ~1.3 s (reloads the model) | if the server fails |

- The server starts on **key-down** (`warmUp()`), so the model is loaded by the time you finish talking.
- It binds to **127.0.0.1 only** (not reachable from the network) on a random free port.
- Readiness is detected by polling the port (whisper-server doesn't print its "listening" line to a pipe; see [problem #2](13-problems-and-solutions.md)).
- It shuts down after **10 idle minutes** to free memory.

**Cleaning:** `cleanTranscript()` strips `[BLANK_AUDIO]`, `(music)` and timestamps. `isMeaninglessTranscript()` catches classic silence hallucinations ("Thank you.", "you").

**Models:** `tiny.en` 75 MB · **`base.en` 142 MB (default)** · `small.en` 466 MB · multilingual `base`/`small` · `large-v3-turbo-q5_0` 547 MB. Download from Settings.

## 7.2 Text → answer: Ollama

**Service:** `electron/services/llmService.ts`

Ollama runs LLMs locally and exposes an HTTP API on port 11434.

| Function | API |
|---|---|
| Is it running? | `GET /api/version` |
| Installed models | `GET /api/tags` |
| Model capabilities | `POST /api/show` → e.g. `["completion","tools","thinking"]` |
| Download a model | `POST /api/pull` (streamed progress) |
| What's in RAM | `GET /api/ps` |
| Pre-load a model | `POST /api/generate {model, keep_alive}` (no prompt) |
| **Unload** a model (free RAM) | `POST /api/generate {model, keep_alive: 0}` |
| Chat | `POST /api/chat {stream:true}` → NDJSON tokens |

**Streaming:** the response body is read chunk by chunk. `NDJSONParser` splits it into JSON lines, even when a line is split across two network chunks. Each token immediately updates the notch.

**Never assume Ollama exists:** on failure, `diagnose()` works out which of these it is:
- not installed → "Ollama isn't installed" + Get Ollama
- installed, not running → "Ollama isn't running" + Start Ollama (`open -g -a Ollama` or `ollama serve`)
- model missing (HTTP 404) → "Model not installed" + Download

### The "thinking" problem (and the fix)

Reasoning models like `qwen3:4b` first "think" (a long internal monologue) and then answer. We asked Ollama for `think: false`, but this model build **ignored it** and streamed the reasoning straight into the answer, ending with a bare `</think>`. The notch showed the reasoning and **the voice read it aloud**.

Fix, in three layers:
1. **Ask the model what it is:** `capabilities()` calls `/api/show`. If the model reports `"thinking"`, we send **`think: true`**, so Ollama puts the reasoning in a separate `message.thinking` field. We only read `message.content`, so the reasoning is never displayed or spoken.
2. **Filter anyway:** `ThinkFilter` removes `<think>…</think>` blocks even when split across tokens, and anything before a bare `</think>`.
3. **Guard mode for unknown models:** if capabilities can't be read (older Ollama), output is held back until it's clear no reasoning is coming (600 chars or a think tag).

Plus a better default: **`qwen3:4b-instruct`**, a non-thinking model that answers immediately (first token ≈1.3 s vs ≈10 s for the thinking model).

## 7.3 Streaming text → speech: SentenceChunker

You can't speak a single token, and waiting for the full answer is slow. `SentenceChunker` (`shared/text.ts`) buffers tokens and emits a sentence when it sees `.`, `!`, `?` or `…` followed by a space or newline:

```
tokens:  "The" " capital" " of" " France" " is" " Paris" "." " It's" …
emits:   "The capital of France is Paris."     ← spoken right away
```
- Short fragments are merged (minimum 24 chars) so the voice isn't choppy.
- Abbreviations like `e.g.`, `Dr.` and `Mr.` don't split sentences.
- `cleanForSpeech()` strips markdown, code blocks, links and emoji before speaking.

## 7.4 Text → speech: Piper (and fallbacks)

**Service:** `electron/services/ttsService.ts` · **worker:** `electron/native/piper_bridge.py`

Piper is a fast neural TTS (VITS models exported to ONNX). The default voice is `en_US-lessac-medium` (63 MB).

| Mode | How | Speed |
|---|---|---|
| **Persistent worker** (default) | one Python process keeps the voice loaded; JSON lines in/out | **~0.1–0.3 s / sentence** |
| Piper CLI | `piper -m voice.onnx -f out.wav --length-scale X` per sentence | ~1 s |
| macOS voice | `say -o out.wav …` | instant, less natural |

`TTSService.activeEngine()` automatically falls back to the macOS voice if Piper isn't installed, so the assistant can always talk. Speed setting → Piper `length_scale = 1 / speed`.

The **`TTSEngine` interface** (`check()`, `synthesize()`) is the extension point: adding a new local engine (Kokoro, for example) means writing one class.

## 7.5 Playback

**Service:** `electron/services/playbackService.ts`

- A queue of WAV files played one after another with `afplay -v <volume>`.
- **Stop** = `SIGKILL` the current afplay and clear the queue, so silence is instant.
- A `generation` counter prevents a clip that was loading during Stop from starting afterwards.
- For each clip, `wavEnvelope()` computes RMS loudness every 33 ms and sends it to the notch, so the speaking indicator matches the real voice.

## 7.6 Warm-up: the speed trick

The slowest part of local AI is **loading models**, not running them. notalexa loads all three while you are still talking:

```ts
// assistantController.pttDown()
this.stt.warmUp();       // whisper-server loads the speech model
this.llm.warmUp();       // Ollama loads the LLM into memory
this.tts.warmUp();       // Piper worker loads the voice
```

Result: by the time you release fn, everything is hot. That's why transcription takes 0.12 s instead of 1.3 s.
