# 4. The state machine

File: `shared/stateMachine.ts` (110 lines, pure, 9 unit tests)

## Why a state machine?

A voice assistant has many things happening at once: a key held, a mic recording, an AI streaming, a voice playing, the user pressing Esc. Without a state machine, you end up with a pile of booleans (`isRecording && !isThinking && …`) and impossible combinations, and the UI gets stuck in "Thinking…" forever.

With a state machine:
- there is exactly **one** current state;
- every event is either a valid transition or **ignored**;
- the logic is a **pure function** `reduce(state, event) → newState`, so it's easy to test.

## The states

| State | Meaning | Notch shows |
|---|---|---|
| `idle` | nothing happening | hidden |
| `listening` | key held, mic recording | waveform, orb, timer |
| `transcribing` | whisper.cpp running | "Transcribing…" |
| `thinking` | waiting for the first AI token | your words + "Thinking…" |
| `answering` | text streaming and/or voice speaking | answer + speaking bars + Stop |
| `done` | finished, waiting to collapse | answer + close button |
| `error` | something failed | message + hint + Fix… |
| `closing` | collapse animation | shrinking island |

## Transitions

```
            PTT_DOWN                PTT_UP               TRANSCRIPT
   idle ───────────────► listening ───────► transcribing ──────────► thinking
    ▲                        │                                          │ LLM_TOKEN
    │ CLOSED                 │ CANCEL (Esc / fn-chord)                  ▼
 closing ◄───────────────────┴──────────────────────────────────── answering
    ▲   ▲                                                             │ LLM_DONE and not speaking
    │   └──────── COLLAPSE (auto timer) ◄──── done ◄───────────────────┘
    │
    └──── COLLAPSE (after 2–7 s) ◄──── error ◄──── ERROR (from any working state)

 PTT_DOWN again while transcribing/thinking/answering → new session (if "Allow interruption")
```

## Events

| Event | Sent by |
|---|---|
| `PTT_DOWN` / `PTT_UP` | key down / up (or the toggle shortcut) |
| `CANCEL` | Esc, fn-chord, close button |
| `TRANSCRIPT` | whisper finished |
| `LLM_TOKEN` / `LLM_DONE` | Ollama stream |
| `SPEECH_START` / `SPEECH_END` / `STOP_SPEAKING` | TTS + playback |
| `ERROR` | any stage failure |
| `NOTICE` | non-fatal note, e.g. "Voice unavailable" |
| `COLLAPSE` / `CLOSED` | timers / renderer animation finished |

## The "done" rule

An answer is complete only when **both** are true:
- `llmDone`: Ollama finished streaming
- `!speaking`: no sentence is being synthesized or played

`finishIfComplete()` checks this on every related event. `speaking` turns on as soon as the first sentence is **queued** for synthesis, not when audio starts. That closes a race where the text finished before the voice began and the island collapsed mid-sentence.

## Why it can never get stuck

| Guard | Where |
|---|---|
| Recording auto-submits after the timeout | `setTimer('listen')` in `pttDown` |
| Transcribing/thinking time out after timeout + 5 s → error | `onTransition` → `setTimer('stage')` |
| Renderer must report the end of the collapse within 1.2 s, or main forces `CLOSED` | `setTimer('closing')` |
| Errors auto-collapse after 2.2 s (short errors) or 7 s | `onTransition` |
| Every result carries a `sessionId`; results from old sessions are ignored | `alive(session)` |
| One `AbortController` per session cancels whisper, Ollama, Piper and playback together | `abortSession()` |

## How it's tested

`tests/stateMachine.test.ts` replays event sequences and checks the result:

```ts
const s = run([{ type: 'PTT_DOWN' }, { type: 'PTT_UP' }, { type: 'TRANSCRIPT', text: 'q' },
               { type: 'LLM_TOKEN', text: 'a' }, { type: 'LLM_DONE' }]);
expect(s.phase).toBe('done');
```

Covered cases: the happy path, no-voice completion, Esc while listening, ignored stale events, interruption allowed and blocked, no double listening, errors, stop speaking, and restarting from error/closing.
