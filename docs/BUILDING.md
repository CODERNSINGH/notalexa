# Building & packaging

## Prerequisites

```bash
xcode-select --install     # swiftc for the native helper, iconutil for icons
npm install
```

## Development

```bash
npm run dev
```

`scripts/dev.mjs` builds the native helper if needed, starts Vite on `127.0.0.1:5733`, bundles main and preload with esbuild in watch mode, and restarts Electron whenever they change.

## Production build

```bash
npm run build      # build:helper (swiftc, arm64) + vite build + esbuild
npm start          # run the built app without packaging
npm run package    # icons + build + electron-builder → release/
```

Outputs:

- `release/mac-arm64/notalexa.app`
- `release/notalexa-0.1.0-arm64.dmg`
- `release/notalexa-0.1.0-arm64-mac.zip`

The bundle contains `Contents/Resources/native/notalexa-helper` (the Swift helper), `piper_bridge.py`, and the tray icons. `Info.plist` sets `LSUIElement` (menu-bar app) and `NSMicrophoneUsageDescription`. Only arm64 is built.

## Signing & notarization

By default the app is **ad-hoc signed** (`identity: "-"`) with the hardened runtime and `build/entitlements.mac.plist` (JIT, audio input, library validation disabled for ad-hoc). That's enough to run on the Mac that built it.

For distribution:

```bash
export CSC_NAME="Developer ID Application: Your Name (TEAMID)"
export APPLE_ID=you@example.com APPLE_APP_SPECIFIC_PASSWORD=xxxx APPLE_TEAM_ID=TEAMID
npx electron-builder --mac --arm64 -c.mac.identity="$CSC_NAME" -c.mac.notarize=true
```

With a Developer ID signature, you can remove `com.apple.security.cs.disable-library-validation` from the entitlements. Developer ID builds also keep the Input Monitoring grant across updates.
