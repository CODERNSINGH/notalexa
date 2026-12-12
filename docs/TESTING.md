# Testing

## Unit tests

```bash
npm test
```

48 tests in `tests/`:

| File | Covers |
|---|---|
| `stateMachine.test.ts` | every assistant transition: happy path, Escape, interruption on/off, stale events, errors, stop speaking, no-voice completion |
| `text.test.ts` | reasoning removal (incl. bare `</think>`, split tags, guard mode), sentence chunking for streaming TTS, markdown→speech cleanup, whisper transcript cleanup + silence hallucinations, NDJSON stream parsing |
| `wav.test.ts` | 16 kHz WAV encode/parse round trip, clipping, invalid input, playback envelope |
| `settings.test.ts` | defaults, clamping, loopback-only Ollama host, path traversal, trigger validation, prototype pollution, accelerators |
| `geometry.test.ts` | notch placement using real MacBook Pro 14" geometry, external displays (virtual notch), display selection, Electron-only fallback |

## End-to-end self-test (real pipeline, no microphone)

Runs the full app — notch UI, whisper.cpp, Ollama, Piper, playback — on a WAV file:

```bash
say -o /tmp/q.wav --file-format=WAVE --data-format=LEI16@16000 "What is the capital of France?"
NOTALEXA_WAV=/tmp/q.wav npm run selftest
```

Log output (actual run on Apple Silicon, `base.en` + `qwen3:4b-instruct` + Piper lessac):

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
```

The self-test is only available in unpackaged builds (`app.isPackaged === false`).

## Manual acceptance checklist

| # | Check | How |
|---|---|---|
| 1 | Launches | `npm run dev` or open `release/mac-arm64/notalexa.app`; menu bar icon appears, no Dock icon |
| 2 | Notch position | Hold fn: the island grows out of the camera housing. Log line `[notch] placed on display … hardware notch {x, width, height}` |
| 3 | Smooth expand/collapse | Spring expansion; collapse after the answer or on Esc |
| 4 | Fn push-to-talk | After granting Input Monitoring: hold fn → listening, release → transcribing |
| 5 | Alternative shortcut | ⌃⌥Space starts, ⌃⌥Space again sends; also choose right ⌥ in Settings → General |
| 6 | Microphone | macOS mic indicator turns on only while holding |
| 7 | Visualizer is real | Silent room = flat dots; speaking/clapping = bars react; the self-test (no mic) stays flat |
| 8 | Release submits | — |
| 9–12 | Whisper / Ollama / Piper / answer in notch | transcript shown in quotes; answer streams; voice starts after the first sentence |
| 13 | Stop playback | **Stop** button or the optional shortcut |
| 14 | Esc cancels | in every phase |
| 15 | Haptics | with a finger resting on a Force Touch trackpad |
| 16–18 | No paid API / missing deps / no uploads | quit Ollama → “Ollama isn't running” + Fix; Little Snitch or `nettop` shows only loopback traffic during use |
| 19 | Responsive during AI | UI animations stay smooth; everything heavy runs in child processes |
| 20 | Packaging | `npm run package` → `.dmg` + `.zip` |

Edge cases worth exercising: tap fn quickly (→ “Hold the key while you speak”); fn+Delete (silently ignored); hold fn in silence (→ “I didn't catch that”); unplug the selected mic (falls back to the default); press fn while it's answering (interrupts); disconnect an external display while the notch is open (re-positions).
