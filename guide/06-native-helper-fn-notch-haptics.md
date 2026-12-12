# 6. The native helper: fn key, notch size, haptics

File: `electron/native/macOSHelper/main.swift` (350 lines, compiled by `scripts/build-helper.sh` into `build/native/notalexa-helper`)

## Why a Swift helper at all?

| Need | Can Electron do it? | Solution |
|---|---|---|
| Detect **fn** press | No, `globalShortcut` can't register fn alone | `CGEventTap` |
| Detect key **release** (key-up) | No, `globalShortcut` only fires on press | `CGEventTap` |
| Exact **notch size** | No, there is no API | `NSScreen.safeAreaInsets`, `auxiliaryTopLeftArea` |
| **Haptics** | No, there is no API | `NSHapticFeedbackManager` |

Everything else stays in Electron/TypeScript. The helper is a small command-line program with no window. It talks JSON over stdin/stdout and exits when the app quits (stdin closes).

## Protocol

App → helper (stdin):
```json
{"cmd":"configure","enabled":true,"trigger":{"kind":"fn","keyCode":63,"modifiers":[]}}
{"cmd":"start"}                     start the key listener
{"cmd":"setActive","active":true}   report Esc while the notch is open
{"cmd":"screens"}                   send display geometry
{"cmd":"haptic","pattern":"levelChange"}
{"cmd":"requestInputMonitoring"}
```

Helper → app (stdout):
```json
{"type":"ready","version":1,"inputMonitoring":"granted"}
{"type":"screens","screens":[{"id":1,"frame":{…},"notch":{"x":790,"width":220,"height":38},…}]}
{"type":"key","event":"pttDown"}  /  "pttUp"  /  "pttCancel"  /  "chord"  /  "escape"
{"type":"permission","inputMonitoring":"denied"}
```

## Part 1: detecting fn (the CGEventTap)

```swift
CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap,
                  options: .listenOnly,                       // ← can only LISTEN
                  eventsOfInterest: flagsChanged | keyDown | keyUp, …)
```

- `.listenOnly` means it can't block, change, or inject keystrokes.
- fn generates a **`flagsChanged`** event with keycode **63** (or 179 for the Globe key). We read whether the `maskSecondaryFn` flag is set:
  ```swift
  if type == .flagsChanged && (keyCode == 63 || keyCode == 179) {
      setHeld(flags.contains(.maskSecondaryFn))   // true = down, false = up
  }
  ```
- `setHeld` only emits when the state **changes**, so key repeat can't fire twice.

**The chord problem:** people use fn+Delete (forward delete), fn+arrows, and fn+F-keys. If any `keyDown` happens while fn is held, the helper emits `chord`, and on release it sends `pttCancel` instead of `pttUp`. The recording is dropped silently, so normal fn shortcuts don't trigger the assistant.

**Other hold keys:**
- *Right ⌥/⌘/⌃/⇧* use device-specific flag bits (e.g. `0x40` = right Option), so the left Option key doesn't trigger it.
- *Combo* (⌃⇧Space): `keyDown` of Space with exactly those modifiers = down; `keyUp` = up.

**Privacy:** the helper never sends which keys you type. It only sends trigger down/up, Escape (only while the notch is open), and an anonymous "chord" signal.

**Permission:** a listen-only tap needs **Input Monitoring**. `CGPreflightListenEventAccess()` checks it, and `CGRequestListenEventAccess()` shows the system prompt. After you click *Grant access*, the helper re-checks every 1.5 s, for 5 minutes at most, and starts the tap as soon as access is granted. No restart is needed.

**Fallback:** without permission, `KeyboardService` uses Electron's `globalShortcut` for **⌃⌥Space** (press to start, press to send) and temporarily registers Esc while the notch is open.

## Part 2: measuring the notch

```swift
screen.safeAreaInsets.top          // notch height (38 pt on a 14" MacBook Pro)
screen.auxiliaryTopLeftArea        // menu-bar area LEFT of the notch
screen.auxiliaryTopRightArea       // menu-bar area RIGHT of the notch
notchX     = left.maxX - screen.frame.minX
notchWidth = right.minX - left.maxX // 220 pt on this Mac
```

AppKit uses a **bottom-left** origin and Electron a **top-left** origin, so the helper converts with `y = primaryHeight - (frame.y + frame.height)`.

It re-sends geometry whenever displays change (`NSApplication.didChangeScreenParametersNotification`): plugging in a monitor, changing resolution, and so on.

On the TypeScript side, `shared/geometry.ts` → `computeNotchGeometry()` turns that into window bounds (a 620×340 window centred on the notch at the top of the screen) and the notch's position inside the window. With no notch (external display), it creates a **virtual notch** 200 pt wide and menu-bar height. Without the helper, `inferNotch()` estimates it from Electron data (internal display + menu bar ≥ 32 pt → notch ≈ 12% of the width).

Real values on this machine:
```
[notch] placed on display 1 hardware notch { x: 200, width: 220, height: 38 }
```

## Part 3: haptics

```swift
NSHapticFeedbackManager.defaultPerformer.perform(.levelChange, performanceTime: .now)
```
| Moment | Pattern |
|---|---|
| fn pressed | `levelChange` |
| recording finished | `alignment` |
| answer starts speaking | `generic` |

macOS only plays these on Force Touch trackpads **while a finger rests on the trackpad**, and there's no API to check that. They're never replaced with sounds, and you can turn them off in Settings.

## Robustness

- `nativeHelper.ts` restarts the helper if it crashes (backoff 0.5 s, 1 s, 2 s… max 5 tries).
- The helper uses `NSApplication` with activation policy `.prohibited`: no Dock icon, never steals focus.
- If the event tap is disabled by macOS (timeout), it re-enables itself.
