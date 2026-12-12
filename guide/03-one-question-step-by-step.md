# 3. One question, step by step

Example: you hold fn and say *"What is the capital of France, and what is it famous for?"*

Timings are from a real run on Apple Silicon (`base.en`, `qwen3:4b-instruct`, Piper lessac).

## ① Key down (t = 0)

```
You press fn
 └─ macOS emits a flagsChanged event (keycode 63, Fn flag set)
     └─ notalexa-helper's CGEventTap sees it          (main.swift → KeyMonitor.handle)
         └─ prints {"type":"key","event":"pttDown"}    (stdout, JSON line)
             └─ NativeHelper parses it → emits 'key'   (nativeHelper.ts)
                 └─ KeyboardService emits 'pttDown'    (keyboardService.ts)
                     └─ AssistantController.pttDown()  (assistantController.ts)
```

`pttDown()` then:
1. Runs the state machine: `idle → listening` (new `sessionId`).
2. Creates a **Session** with its own `AbortController` (used to cancel everything later).
3. `notch.show()`: the transparent window appears over the notch **without stealing focus** (`showInactive`).
4. `haptics.perform('activate')`: a trackpad tap.
5. Sends `capture:start` to the notch renderer.
6. **Warm-up, in parallel, while you talk:**
   - `stt.warmUp()` starts `whisper-server` and loads the speech model
   - `llm.warmUp()` makes Ollama load the LLM into memory
   - `tts.warmUp()` starts the Piper worker and loads the voice
7. Sets a safety timer: auto-submit after the timeout (default 60 s).

## ② Listening (you are talking)

In the **notch renderer** (`useCaptureBridge` → `AudioCapture.start`):

```
getUserMedia (mic) ──► AudioContext @16 kHz ──┬─► AnalyserNode ──► AudioVisualizer (60 fps canvas)
                                               └─► AudioWorklet ──► Float32 chunks kept in memory
```

- The island expands with a spring animation: the notch → 440 × 96 px.
- The waveform reads FFT bands from the analyser, so it moves only with real sound.
- The macOS orange mic indicator is on only now.

## ③ Key up

```
fn released → helper prints pttUp → controller.pttUp()
  state: listening → transcribing   (notch shows "Transcribing…")
  haptic 'recorded'
  sends capture:stop to the renderer
```

The renderer stops the mic, joins the chunks, and **encodes a WAV** (16 kHz, mono, 16-bit; `shared/wav.ts`), then sends it back with `api.sendAudio()`.

Main checks it (`audioService.store`): is it a valid WAV, 16 kHz mono, at least 350 ms long? Then it writes it to `~/Library/Application Support/notalexa/tmp/rec-….wav` with permission `0600` (only you can read it).

## ④ Speech → text (≈ 0.12 s)

`SpeechRecognitionService.transcribe()` → HTTP POST to the warm `whisper-server`:

```
POST http://127.0.0.1:<random port>/inference   (multipart: the WAV)
← " What is the capital of France? And what is it famous for?"
```

- `cleanTranscript()` removes things like `[BLANK_AUDIO]` and `(music)`.
- `isMeaninglessTranscript()` rejects silence hallucinations ("Thank you.") and shows "I didn't catch that".
- State: `transcribing → thinking`. The notch shows your words in quotes plus "Thinking…".
- The recording is **deleted** right away (unless "Keep recordings" is on).

## ⑤ Text → answer (first word ≈ 1.3 s, done ≈ 2.2 s)

`LLMService.chat()` → `POST http://127.0.0.1:11434/api/chat` with `stream: true` and these messages:

```
[ system:  "You are notalexa… Answer in one or two short sentences… no markdown…
            Current date and time: Saturday, December 12, 2026 at 2:16 AM" ]
[ …previous questions & answers (conversation memory)… ]
[ user:    "What is the capital of France? And what is it famous for?" ]
```

Ollama streams back one JSON line per token:
```
{"message":{"content":"The"}}
{"message":{"content":" capital"}} …
```

For **every token**:
1. `ThinkFilter` makes sure no hidden reasoning gets through.
2. `dispatch(LLM_TOKEN)`: the notch text grows live (`thinking → answering`).
3. `SentenceChunker.push(token)`: when a full sentence is ready, it goes to the voice.

## ⑥ Voice (starts after the first sentence)

```
"The capital of France is Paris."   ─► Piper worker ─► tts-1.wav ─► PlaybackService queue ─► afplay
"It's famous for the Eiffel Tower…" ─► Piper worker ─► tts-2.wav ─┘  (plays right after #1)
```

- Sentences are synthesized **in order** on a promise chain (`session.speechChain`), while earlier ones are already playing.
- For each clip, `wavEnvelope()` computes its loudness every 33 ms and sends it to the notch, so the 5 white speaking bars move with the real voice.
- Each played file is deleted afterwards.

## ⑦ Done → collapse

- LLM finished **and** every sentence spoken → state `done`.
- After `collapseDelay` (8 s), `COLLAPSE` → `closing`. The island shrinks back into the notch; the renderer reports `collapsed` → `idle` → window hidden.
- The question and answer are added to the **conversation memory** (see [05](05-memory-and-context.md)).

## What if you…

| You do | What happens |
|---|---|
| tap fn quickly (< 0.35 s) | "Hold the key while you speak" (closes after 2 s) |
| press fn+Delete | helper sends `chord` → recording silently cancelled |
| press Esc anytime | `AbortController.abort()` kills the whisper request, Ollama stream, Piper job and afplay → `closing` |
| press fn while it's answering | old session aborted, voice stopped, new recording starts |
| click **Stop** | voice stops, text keeps streaming |
| Ollama is closed | "Ollama isn't running" + **Fix…** → Setup → **Start Ollama** |
| stay silent | "I didn't catch that" |
