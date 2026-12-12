# 12. Testing

Three levels: **unit**, **end-to-end**, and **manual**.

## Unit tests (Vitest), 48 tests

```bash
npm test
```

| File | Tests | What's proven |
|---|---|---|
| `stateMachine.test.ts` | 9 | happy path; no-voice completion; Esc; stale events ignored; interruption on/off; no double listening; errors; stop speaking; restart from error/closing |
| `text.test.ts` | 12 | **reasoning never leaks** (split tags, bare `</think>`, guard mode); sentence streaming; markdown → speech; **emoji removed from model output**; whisper cleanup; silence hallucinations; NDJSON split chunks |
| `wav.test.ts` | 4 | 16 kHz WAV round trip; clipping; garbage rejected; loudness envelope |
| `settings.test.ts` | 10 | defaults; clamping; loopback-only host; path traversal; trigger validation; prototype pollution; accelerators |
| `geometry.test.ts` | 5 | real MacBook Pro notch placement; external display virtual notch; **follows the active window's screen**; display choice; Electron fallback |
| `history.test.ts` | 5 | session split after idle gap; context = last 6 turns; safe ids; tampered files rejected; search; retention |
| `llm.test.ts` | 1 | keep-in-memory setting → Ollama `keep_alive` |
| `visualizer.test.ts` | 2 | waveform is tallest in the middle, symmetric, and tapers to tiny pins at the edges |

Why it's testable: all logic in `shared/` is pure (no Electron).

## End-to-end self-test (whole app, no microphone)

```bash
say -o /tmp/q.wav --file-format=WAVE --data-format=LEI16@16000 "What is the capital of France, and what is it famous for?"
NOTALEXA_WAV=/tmp/q.wav npm run selftest
```

Real output:
```
[assistant] idle → listening
[whisper] server ready on 127.0.0.1:62323 (base.en)
[assistant] listening → transcribing
[assistant] transcribed in 124 ms: "What is the capital of France? And what is it famous for?"
[assistant] transcribing → thinking
[assistant] first token after 1266 ms
[assistant] thinking → answering
[assistant] answer complete in 2183 ms (150 chars)
[assistant] answering → done
[selftest] {"phase":"done","response":"The capital of France is Paris. It's famous for the Eiffel Tower, the Louvre Museum, …"}
```

## Real-microphone test

```bash
npm run build && npx electron . --mic-test=5      # records 5 s from the real mic, then answers
```

## Manual acceptance checklist

| # | Requirement | How to check | Status |
|---|---|---|---|
| 1 | Launches on Apple Silicon | open the app; menu-bar icon, no Dock icon | verified |
| 2 | Notch position | log `hardware notch {x:200,width:220,height:38}`; screenshot | verified |
| 3 | Smooth expand/collapse | watch | verified (screenshots) |
| 4 | fn push-to-talk | hold fn after granting Input Monitoring | try on your Mac |
| 5 | Alternative shortcut | ⌃⌥Space, or right ⌥ in Settings | registered |
| 6 | Mic recording | orange indicator only while holding | permission granted |
| 7 | Visualizer follows real input | speak vs silence; self-test stays flat | flat in self-test |
| 8 | Release submits | | verified (pipeline) |
| 9 | Whisper transcript | | verified, 124 ms |
| 10 | Ollama answer | | verified, 1.3 s first token |
| 11 | Piper voice | | verified |
| 12 | Answer in notch | | verified (screenshot) |
| 13 | Stop playback | Stop button | implemented |
| 14 | Esc cancels | | implemented |
| 15 | Haptics | finger on trackpad | implemented (hardware-dependent) |
| 16 | No paid API | | verified |
| 17 | Missing dependencies handled | quit Ollama → error + Fix | verified (Setup checks) |
| 18 | Nothing uploaded | only 127.0.0.1 traffic | by design |
| 19 | Responsive during AI | | verified (child processes) |
| 20 | Packaged arm64 app | `npm run package` | verified (`.dmg` + `.zip`) |

## Edge cases to try

- tap fn quickly → "Hold the key while you speak"
- fn+Delete → nothing happens (chord ignored)
- hold fn in silence → "I didn't catch that"
- ask a follow-up: "What's its population?" → remembers the context
- press fn while it's answering → interrupts
- unplug the selected mic → falls back to the default
- connect or disconnect a monitor → notch repositions
- work on an external display, or on desktop 3, or in a full-screen app → press fn → the island opens **there**
