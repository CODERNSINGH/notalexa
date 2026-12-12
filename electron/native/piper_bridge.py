#!/usr/bin/env python3
"""Persistent Piper TTS worker for notalexa.

Why: loading a Piper voice (an ONNX neural network) takes ~0.5–1 s. Instead of starting
`piper` for every sentence, the app keeps this one worker running with the voice loaded,
so each sentence is synthesised in ~0.1–0.3 s.

Protocol: one JSON object per line on stdin, one reply per line on stdout.

  → {"id": 1, "model": "/abs/voice.onnx", "text": "Hello", "out": "/abs/out.wav", "length_scale": 1.0}
  ← {"id": 1, "ok": true}
  ← {"id": 1, "ok": false, "error": "..."}
  → {"id": 2, "warm": true, "model": "/abs/voice.onnx"}     # just load the voice

Safety: the text is only ever synthesised, never executed; the worker writes only to the
output path the app gives it.
"""
import json
import sys
import wave
import warnings

warnings.filterwarnings("ignore")

try:
    from piper_tts import PiperVoice, SynthesisConfig  # piper-tts >= 1.3
except ImportError:  # pragma: no cover
    from piper import PiperVoice, SynthesisConfig  # type: ignore

voices = {}


def reply(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def load(model):
    """Load a voice once and keep it (only one voice in memory at a time)."""
    voice = voices.get(model)
    if voice is None:
        voices.clear()
        voice = PiperVoice.load(model)
        voices[model] = voice
    return voice


reply({"ready": True})

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    req_id = None
    try:
        req = json.loads(line)
        req_id = req.get("id")
        if req.get("warm"):
            load(req["model"])
            reply({"id": req_id, "ok": True})
            continue
        voice = load(req["model"])
        cfg = SynthesisConfig(length_scale=float(req.get("length_scale", 1.0)))
        with wave.open(req["out"], "wb") as wav:
            voice.synthesize_wav(str(req["text"]), wav, syn_config=cfg)
        reply({"id": req_id, "ok": True})
    except Exception as exc:  # noqa: BLE001
        reply({"id": req_id, "ok": False, "error": str(exc)[:300]})
