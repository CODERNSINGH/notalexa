# 9. Security and privacy

## Threat model in plain words

notalexa has access to a microphone and a global key listener, and it runs AI output. So the questions are:
1. Can a web page or the renderer do something dangerous? → **sandboxing + typed IPC**
2. Can the AI's answer make the app do something? → **AI output is only text**
3. Does private data leave the Mac? → **local-only by design**
4. Can a tampered settings file hurt? → **validation**

## 1. Electron hardening

| Setting | Value | Effect |
|---|---|---|
| `contextIsolation` | `true` | page JS can't touch Electron/Node internals |
| `nodeIntegration` | `false` | no `require('fs')` in the renderer |
| `sandbox` | `true` | renderer runs in Chromium's OS sandbox |
| CSP | `default-src 'self'; script-src 'self'; object-src 'none'…` | no remote or inline scripts |
| Navigation | `will-navigate` blocked, `window.open` denied | can't be redirected to another site |
| Permissions | only `media` (audio) granted | no camera, location or notifications |
| DevTools | disabled in packaged builds | |

## 2. Typed, validated IPC

- `preload.ts` exposes **only** the functions in `NotalexaAPI` (`shared/ipc.ts`). There's no raw `ipcRenderer`.
- `ipc/handlers.ts` checks every call:
  - the **sender frame URL** must be our own page (`file://` or the dev server);
  - notch-only channels (audio, capture, mouse) must come from the **notch window**;
  - payload shapes are checked (`sessionId` is an integer, `wav` is a `Uint8Array`, IDs match `^[A-Za-z0-9._:\-/]+$`…).
- `openExternal` only allows `https://` on a whitelist (ollama.com, github.com, huggingface.co, brew.sh).

## 3. AI output can't act

- The LLM's text is only **rendered as text** (React escapes it) and **spoken** (sent to Piper over stdin/JSON).
- It is never executed, never used as a file path, never passed to a shell.
- All child processes use `spawn(cmd, [args])` with argument arrays, **never a shell**, so even text like `; rm -rf /` is just text.
- The system prompt also tells the model it can't run commands or access files.

## 4. Settings validation (`shared/settingsSchema.ts`)

| Attack / mistake | Defence |
|---|---|
| `"whisperModel": "../../etc/passwd"` | model IDs must match a safe pattern and contain no `..` |
| `"whisperBinary": "whisper"` (relative) | binary paths must be absolute |
| `"ollamaHost": "https://evil.com"` | in local-only mode the host must be loopback (127.0.0.1 / localhost / ::1) |
| `"speed": 99` | numbers are clamped (0.5–2) |
| `{"__proto__": {...}}` | the merge skips `__proto__`, `constructor`, `prototype` |
| bad accelerator | must match `Modifier+Key` |

All of these are covered by `tests/settings.test.ts`.

## 5. Privacy guarantees

| Data | Guarantee |
|---|---|
| Your voice | recorded only while you hold the key; the WAV (permission `0600`) is deleted right after transcription |
| Transcript and answers | saved only on this Mac in `history/` (folder 0700, files 0600); delete one or all anytime, optional auto-delete after 7–90 days, or turn saving off |
| Network | AI traffic goes only to **127.0.0.1** (whisper-server and Ollama). Downloads happen only when you click, and only from Hugging Face (`download()` enforces an HTTPS host whitelist) |
| Keystrokes | the helper never reports what you type, only trigger up/down, Esc while active, and an anonymous "chord" |
| Temp files | purged at startup, at quit, and with *Delete all* |

## 6. Native code

- The Swift event tap is **listen-only**: it can't block, modify or inject keys.
- The helper exits when the app's pipe closes, so no orphan keyboard listener remains.
- The packaged app uses the **hardened runtime** with minimal entitlements: JIT (required by V8), audio input, and library-validation off only for ad-hoc signing.

## 7. Future tools

If tools are added later (open apps, read files), each sensitive action should need explicit confirmation in the notch. See [16-future-work.md](16-future-work.md).
