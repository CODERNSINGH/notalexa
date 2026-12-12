# 13. Problems found while building, and how they were solved

These are real bugs hit during development. Each one is a good story for an interview.

## 1. Electron crashed at startup: "screen module can't be used before ready"
- **Cause:** `NotchWindowService` subscribed to `screen.on('display-added')` in its constructor, which runs before `app.whenReady()`.
- **Fix:** moved the display listeners into `create()`, which runs after ready.
- **Lesson:** Electron modules have lifecycles; read the docs for each.

## 2. Transcription took 31 seconds
- **Cause:** the code waited for whisper-server to print "listening" to stdout, but the server doesn't flush that line to a pipe (it only does to a terminal). The wait timed out after 30 s, then fell back to the CLI.
- **Fix:** detect readiness by **polling the HTTP port** every 150 ms.
- **Result:** 31 s → **0.12 s**.
- **Lesson:** never rely on log text for readiness; probe the actual service.

## 3. The assistant read its own thinking aloud
- **Cause:** `qwen3:4b` is a reasoning model. We sent `think: false`, but this model build ignored it and streamed its reasoning into the answer, ending with a bare `</think>` (the opening tag was in the prompt template). Our filter only removed complete `<think>…</think>` pairs.
- **Fix (3 layers):** ask Ollama for the model's capabilities and send `think: true` to thinking models, so reasoning goes to a separate field we never read; handle a bare `</think>`; add a guard mode for unknown models. Also changed the default model to `qwen3:4b-instruct` (no reasoning step, 8× faster first token).
- **Test:** `text.test.ts` reproduces the exact case.
- **Lesson:** don't trust a flag; verify the model's real behaviour.

## 4. Settings window showed an empty right side
- **Cause:** `<body class="settings">`, and the CSS rule `.settings { display: grid }` meant for the app container also matched `<body>`. The body became a 2-column grid and squeezed the whole app into the 212 px column.
- **How it was found:** Chrome DevTools Protocol → measured `.pane` width = 0, then `body` display = grid.
- **Fix:** renamed body classes to `page-settings` / `page-notch`.
- **Lesson:** scope CSS class names.

## 5. Two voice clips could play at the same time
- **Cause:** `PlaybackService.next()` is async (reads the file first). A second `enqueue()` during that read started another `next()`.
- **Fix:** an `advancing` flag, plus a `generation` counter so a clip that was loading when **Stop** was pressed is discarded.

## 6. Answer "done" while the voice hadn't started
- **Cause:** if the LLM finished before the first sentence was synthesized, `speaking` was still false, so the state went to `done` and the island could collapse mid-speech.
- **Fix:** `speaking` becomes true when the first sentence is **queued**, not when audio starts.

## 7. Quitting sometimes hung
- **Fix:** a 2-second fail-safe `app.exit(0)` in `before-quit`, on top of the normal cleanup (abort, stop helper/server/worker, purge temp files).

## 8. Startup always said "Input Monitoring: error"
- **Cause:** the startup check ran before the helper reported its permission state.
- **Fix:** `NativeHelper.whenReady()` waits for the helper's first report (max 2 s).

## 9. App icon was invisible (all white)
- **Cause:** the PNG generator multiplied alpha by 255 twice, so values overflowed and wrapped to almost transparent.
- **Fix:** corrected the alpha math. Later the icons were regenerated from the official `notalexa.png` with `scripts/make-icons.py`.

## 10. Microphone permission and focus
- **Problem:** the notch window must never steal keyboard focus, but it needs the mic.
- **Solution:** `type: 'panel'`, `focusable: false`, `showInactive()`; the mic is requested up front with `systemPreferences.askForMediaAccess` so the first fn press isn't interrupted by a prompt.

## 11. fn is also a normal modifier
- **Problem:** fn+Delete or fn+arrows would trigger the assistant.
- **Solution:** the helper reports a "chord" when another key is pressed while fn is held → the recording is dropped silently.

## 12. Two apps on one key
- **Observed:** this Mac also runs another fn-based voice app. Both react to fn.
- **Solution:** configurable hold key (right ⌥/⌘/⌃, ⌃⇧Space) and a toggle shortcut; documented in Setup and the guide.

## 13. Input Monitoring is ON in System Settings, but the app says "not granted"
- **Symptom:** after every rebuild, the toggle for notalexa stays on (still showing the *old* icon), yet fn does nothing and Setup shows a red dot. This happened with every app built this way.
- **Cause:** the builds were **ad-hoc signed** (`identity: "-"`). macOS stores privacy permissions against the app's *designated requirement*, which for ad-hoc apps is just the **hash of that exact binary** (`codesign -dr -` → `cdhash H"…"`). A rebuild produces a new hash, so the old toggle points to an app that no longer exists.
- **Fix:** `scripts/package.mjs` signs with a real certificate when one exists (Developer ID, or the free **Apple Development** certificate from Xcode). The requirement then becomes *bundle id + certificate*, which stays the same across rebuilds, so permission is granted once and kept.
- **One-time cleanup:** `tccutil reset ListenEvent dev.notalexa.app`, then grant again.
- **Lesson:** on macOS, permissions belong to the *code signature*, not the app name.
