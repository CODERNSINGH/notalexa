# macOS permissions

notalexa asks for exactly two privacy permissions. Both are explained in **Settings → Setup**, which links straight to the right System Settings pane.

## Microphone (required)

Used only while you hold the push-to-talk key (or after you press the toggle shortcut). The macOS orange microphone indicator is on exactly while recording; the stream is closed the moment you release.

- First launch: macOS shows the prompt (text comes from `NSMicrophoneUsageDescription`).
- If denied, the notch shows **“Microphone access is off”** with a **Fix…** button →
  *System Settings → Privacy & Security → Microphone → enable notalexa*.

## Input Monitoring (for holding fn)

Electron's `globalShortcut` can't see the fn key or key-**up** events, so push-to-talk uses a small native helper with a **listen-only** `CGEventTap`. macOS requires *Input Monitoring* for that.

- Click **Grant access** in Settings → Setup (calls `CGRequestListenEventAccess`), then enable **notalexa** in *System Settings → Privacy & Security → Input Monitoring*.
- **In development** (`npm run dev`), macOS attributes the helper to the app that launched it: your **terminal** (Terminal, iTerm, VS Code…). Enable that app instead.
- The helper picks up the grant automatically (it re-checks for up to 5 minutes after you click Grant access). If it doesn't, quit and reopen notalexa.
- Ad-hoc-signed builds: each rebuild changes the code signature, so macOS may require you to re-enable the permission (remove the old entry with “–”, then add it again). Developer ID-signed builds keep the grant.

What the helper reports: only *trigger down/up*, *Escape (while the notch is open)*, and an anonymous *“another key was pressed while fn was held”* signal. It never transmits the keys you type, and it cannot block or inject keystrokes.

### Without Input Monitoring

Everything still works through the **toggle shortcut** (default **⌃⌥Space**: press to start, press to send), which uses Electron's `globalShortcut` and needs no permission. While the notch is open, Escape is temporarily registered as a global shortcut.

## Accessibility

Not required.

## Haptics

No permission is needed. macOS only plays `NSHapticFeedbackManager` feedback on Force Touch trackpads while a finger rests on the trackpad, so you won't feel it when your hands are only on the keyboard. That's a platform limitation. Turn haptics off in Settings → Interaction. They are never replaced with sounds.

## The fn (Globe) key itself

macOS assigns fn a system action. Set *System Settings → Keyboard → “Press Globe key to”* → **Do Nothing**. Otherwise tapping fn may open the emoji picker or start Dictation alongside notalexa.

If another app (such as a dictation tool) also uses fn as its push-to-talk key, both will react. Change the key in one of them. notalexa offers right ⌥ / ⌘ / ⌃ or ⌃⇧Space (Settings → General).

Fn **chords** (fn+Delete, fn+arrow keys, fn+F-keys) are recognised: notalexa abandons the recording silently, so normal fn shortcuts keep working.
