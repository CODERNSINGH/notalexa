# 11. Setup, run, build

## Requirements

- Apple Silicon Mac (M1 or later), macOS 13+
- Node.js ≥ 20, Xcode Command Line Tools (`xcode-select --install`), Homebrew
- [Ollama](https://ollama.com/download/mac)

## First-time setup

```bash
git clone https://github.com/CODERNSINGH/notalexa.git
cd notalexa
npm install
npm run setup:models        # whisper.cpp + base.en, qwen3:4b-instruct, Piper + lessac voice (~3 GB)
```

## Run (development)

```bash
npm run dev
```
- the menu-bar icon (your logo ring) appears
- the Setup page opens if anything is missing
- grant **Microphone**, and **Input Monitoring** for your *terminal app* (in dev mode macOS attributes the key listener to the terminal)
- hold **fn** and speak, or press **⌃⌥Space**

## Build and install the app

```bash
npm run package                                 # → release/notalexa-0.1.0-arm64.dmg (+ .zip)
# install:
osascript -e 'quit app "notalexa"'
rm -rf /Applications/notalexa.app
ditto release/mac-arm64/notalexa.app /Applications/notalexa.app
open /Applications/notalexa.app
```
Or open the `.dmg` and drag notalexa to Applications.

**Signing and permissions:** `npm run package` signs with your Apple Development / Developer ID certificate if one is in the keychain (free: Xcode → Settings → Accounts → add your Apple ID → Manage Certificates → +). Then Input Monitoring stays granted across rebuilds. Without a certificate the build is ad-hoc signed and macOS treats every rebuild as a new app. In that case run `tccutil reset ListenEvent dev.notalexa.app` and grant again. The first certificate signing may ask for your login keychain password; choose **Always Allow**.

## All commands

| Command | Does |
|---|---|
| `npm run dev` | development with live reload |
| `npm run build` | helper + renderer + main |
| `npm start` | run the built app |
| `npm run package` | `.dmg` + `.zip` (Apple Silicon) |
| `npm test` | 48 unit tests |
| `npm run typecheck` | TypeScript |
| `npm run build:icons` | regenerate all icons from `assets/icons/notalexa.png` |
| `npm run setup:models` | install and download all AI parts |
| `NOTALEXA_WAV=q.wav npm run selftest` | end-to-end test with a WAV |
| `npx electron . --mic-test=5` | real microphone for 5 s, then submit (dev only) |
| `npx electron . --data-dir=/tmp/demo` | run with a separate data folder: settings, history, models (dev only; used for README screenshots) |
| `npx electron . --settings-tab=history` | open Settings on a given tab (dev only) |

## Changing models

- Settings → AI Models → **Download** / **Use**
- or `ollama pull qwen3:8b` and then select it
- Whisper: Settings → AI Models → Speech recognition
- Voice: Settings → Voice → Piper voices

## Troubleshooting

| Problem | Fix |
|---|---|
| fn does nothing | Setup → Input Monitoring → Grant access; set "Press Globe key to" → Do Nothing; check that another app (e.g. Wispr Flow) isn't using fn |
| "Ollama isn't running" | Setup → Start Ollama, or open the Ollama app |
| "Model not installed" | Setup → Download, or `ollama pull qwen3:4b-instruct` |
| No voice, only text | Setup → Voice → Install Piper / Download voice (the macOS voice is used meanwhile) |
| "Microphone access is off" | System Settings → Privacy & Security → Microphone → notalexa |
| Notch in the wrong place | Settings → General → Show on → Display with notch |
| Two copies fighting | only one instance runs at a time; quit the other from its menu-bar icon |
