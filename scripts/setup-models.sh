#!/usr/bin/env bash
# One-shot setup of the local AI stack for notalexa (all free, all local):
#   whisper.cpp (Homebrew) + Whisper model, Ollama model, Piper TTS (Python venv) + voice.
# Safe to re-run: skips anything already installed.
set -euo pipefail

APP_DIR="$HOME/Library/Application Support/notalexa"
WHISPER_MODEL="${WHISPER_MODEL:-base.en}"
OLLAMA_MODEL="${OLLAMA_MODEL:-qwen3:4b-instruct}"
PIPER_VOICE="${PIPER_VOICE:-en_US-lessac-medium}"

bold() { printf "\033[1m%s\033[0m\n" "$*"; }
ok() { printf "  \033[32mOK\033[0m %s\n" "$*"; }
warn() { printf "  \033[33m!\033[0m %s\n" "$*"; }

[[ "$(uname -m)" == "arm64" ]] || { echo "notalexa requires Apple Silicon."; exit 1; }
mkdir -p "$APP_DIR/models/whisper" "$APP_DIR/models/piper"

bold "1/4 whisper.cpp"
if command -v whisper-cli >/dev/null 2>&1 || [[ -x /opt/homebrew/bin/whisper-cli ]]; then
  ok "whisper-cli installed"
elif command -v brew >/dev/null 2>&1; then
  brew install whisper-cpp && ok "installed whisper-cpp"
else
  warn "Homebrew not found. Install it from https://brew.sh, then run: brew install whisper-cpp"
fi
W="$APP_DIR/models/whisper/ggml-$WHISPER_MODEL.bin"
if [[ -f "$W" ]]; then ok "model $WHISPER_MODEL present"; else
  curl -fL --progress-bar -o "$W.part" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$WHISPER_MODEL.bin" && mv "$W.part" "$W" && ok "downloaded $WHISPER_MODEL"
fi

bold "2/4 Ollama"
if command -v ollama >/dev/null 2>&1 || [[ -d /Applications/Ollama.app ]]; then
  ok "Ollama installed"
  if ! curl -fs http://127.0.0.1:11434/api/version >/dev/null; then
    if [[ -d /Applications/Ollama.app ]]; then open -g -a Ollama; else (ollama serve >/dev/null 2>&1 &); fi
    for _ in $(seq 1 20); do curl -fs http://127.0.0.1:11434/api/version >/dev/null && break; sleep 0.5; done
  fi
  ollama pull "$OLLAMA_MODEL" && ok "model $OLLAMA_MODEL ready"
else
  warn "Ollama not installed. Download it free from https://ollama.com/download/mac (or: brew install ollama), then re-run."
fi

bold "3/4 Piper TTS"
if [[ -x "$APP_DIR/piper-venv/bin/piper" ]]; then ok "piper installed"; else
  /usr/bin/python3 -m venv "$APP_DIR/piper-venv"
  "$APP_DIR/piper-venv/bin/pip" install --disable-pip-version-check -q piper-tts && ok "installed piper-tts"
fi

bold "4/4 Piper voice"
V="$APP_DIR/models/piper/$PIPER_VOICE.onnx"
if [[ -f "$V" && -f "$V.json" ]]; then ok "voice $PIPER_VOICE present"; else
  IFS='-' read -r LOCALE NAME QUALITY <<< "$PIPER_VOICE"
  BASE="https://huggingface.co/rhasspy/piper-voices/resolve/main/${LOCALE%%_*}/$LOCALE/$NAME/$QUALITY/$PIPER_VOICE"
  curl -fsL -o "$V.json" "$BASE.onnx.json"
  curl -fL --progress-bar -o "$V.part" "$BASE.onnx" && mv "$V.part" "$V" && ok "downloaded $PIPER_VOICE"
fi

bold "Done. Start notalexa and hold fn to talk."
