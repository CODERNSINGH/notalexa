# Models & runtimes

Everything is free and runs locally. `npm run setup:models` does all of the below; each step can also be done from **Settings → Setup / AI Models / Voice** inside the app.

Files live in `~/Library/Application Support/notalexa/`:

```
models/whisper/ggml-<model>.bin
models/piper/<voice>.onnx(.json)
piper-venv/                       private Python environment for Piper
```

## 1. Speech recognition — whisper.cpp

```bash
brew install whisper-cpp          # provides whisper-cli and whisper-server (Metal-accelerated)
```

Download a model (or click **Download** in Settings → AI Models):

```bash
mkdir -p ~/Library/Application\ Support/notalexa/models/whisper
curl -L -o ~/Library/Application\ Support/notalexa/models/whisper/ggml-base.en.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin
```

| Model | Size | Notes |
|---|---|---|
| `tiny.en` | 75 MB | fastest |
| `base.en` | 142 MB | **default** — fast and accurate for English |
| `small.en` | 466 MB | more accurate |
| `base` / `small` | 142 / 466 MB | multilingual (choose a language or auto-detect) |
| `large-v3-turbo-q5_0` | 547 MB | best quality |

A custom `whisper-cli` path can be set in `settings.json` → `paths.whisperBinary`.

## 2. Language model — Ollama

Install Ollama from <https://ollama.com/download/mac> (or `brew install ollama`), start it, then:

```bash
ollama pull qwen3:4b-instruct
```

| Model | Size | Notes |
|---|---|---|
| `qwen3:4b-instruct` | 2.5 GB | **default** — answers directly, first token ≈ 1 s on M1-class Macs |
| `qwen3:4b` | 2.5 GB | “thinking” model: reasons first (5–15 s slower). Its reasoning is requested as a separate field and is never shown or spoken |
| `qwen3:1.7b` | 1.4 GB | for 8 GB Macs |
| `llama3.2:3b`, `gemma3:4b` | 2–3.3 GB | alternatives |
| `qwen3:8b` | 5.2 GB | smarter, needs 16 GB+ RAM |

Any model installed in Ollama appears in Settings → AI Models. notalexa checks whether Ollama is installed and running and whether the model exists, and can start Ollama for you. It never crashes if Ollama is missing; the notch explains what to do.

## 3. Voice — Piper (default) or macOS voice

```bash
/usr/bin/python3 -m venv ~/Library/Application\ Support/notalexa/piper-venv
~/Library/Application\ Support/notalexa/piper-venv/bin/pip install piper-tts
```

Voices download from `huggingface.co/rhasspy/piper-voices` (Settings → Voice). Default: `en_US-lessac-medium` (63 MB).

Piper runs as a persistent worker (`electron/native/piper_bridge.py`) so each sentence synthesises in ~0.1–0.3 s; if the worker can't start, notalexa calls the `piper` CLI per sentence. If Piper isn't installed, the built-in macOS voice (`say`) is used automatically, and you can choose it explicitly in Settings → Voice.

TTS engines implement the `TTSEngine` interface in `electron/services/ttsService.ts`. Adding another local engine (e.g. Kokoro) means implementing `check()` and `synthesize(text, outFile, opts)`.

## Licenses

notalexa **does not bundle** any model or third-party runtime. Everything is downloaded by the user from the original source.

| Component | License | Notes |
|---|---|---|
| whisper.cpp | MIT | |
| Whisper models (OpenAI) | MIT | |
| Ollama | MIT | |
| Qwen3 models | Apache-2.0 | check each model's card in the Ollama library |
| Llama 3.2 | Llama Community License | |
| Gemma 3 | Gemma Terms of Use | |
| piper-tts (piper1-gpl) | GPL-3.0 | invoked as a separate process, not linked into notalexa |
| Piper voices | **varies per voice** | read each voice's `MODEL_CARD` on Hugging Face before redistributing; some datasets restrict commercial use |

If you ship notalexa with models or Piper bundled, review those licenses first.
