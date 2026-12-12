# 16. Future work

Ideas ordered by value and effort.

## Quick wins
- **Voice activity detection (VAD):** whisper.cpp ships a VAD model; auto-stop toggle-mode recording when you stop talking.
- **Copy answer:** a button in the notch (⌘C) to copy the answer.
- **History panel:** an optional list of recent Q&A in Settings (opt-in, stored encrypted).
- **More voices:** a Kokoro TTS engine through the existing `TTSEngine` interface.

## Medium
- **Tools with confirmation:** "open Safari", "set a 5-minute timer", "what's on my calendar?". The model proposes an action and the notch shows **Allow / Deny** before anything runs. Never auto-execute.
- **Screen context:** "explain this error". Capture the frontmost window (with permission) and send it to a local vision model (e.g. `qwen2.5vl`).
- **Wake word:** "Hey notalexa" with a small on-device keyword model, off by default.
- **Multilingual auto-switch:** detect the spoken language and pick a matching Piper voice.

## Larger
- **Developer ID signing, notarization and auto-update** (`electron-updater`), so the Input Monitoring grant survives updates.
- **Model manager:** disk usage, delete models, recommended model by RAM size.
- **Plugins:** a small, sandboxed tool API.
- **Universal app:** an Intel build (the brief excludes it for now).

## Performance ideas
- Stream audio to whisper while you talk (`whisper-stream`) for near-zero transcription wait.
- Speculative TTS: synthesize the first sentence while the rest of the answer is still generating (partly done already).
- Quantized larger models (Q4_K_M 8B) on 16 GB+ Macs.
