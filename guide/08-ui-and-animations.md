# 8. UI and animations

## 8.1 The notch window

**File:** `electron/windows/notchWindow.ts`

A special Electron window:

| Option | Why |
|---|---|
| `transparent: true`, `frame: false`, `hasShadow: false` | invisible except for the island we draw |
| `type: 'panel'`, `focusable: false`, `showInactive()` | never steals focus from your app |
| `setAlwaysOnTop(true, 'screen-saver')` | above the menu bar |
| `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` | works on every Space and in full-screen apps |
| `setIgnoreMouseEvents(true, { forward: true })` | clicks pass through to apps below, except on the island |
| `backgroundThrottling: false` | animations keep running smoothly |

The window is **620 × 340** pt, placed at the top of the screen and centred on the notch. It's hidden when idle, so it uses zero CPU then.

**It follows you: right screen, right desktop.**
1. When fn goes down, the Swift helper finds the **frontmost app's front window** (`NSWorkspace.frontmostApplication` + `CGWindowListCopyWindowInfo`; window *bounds* need no extra permission) and sends its centre with the key event: `{"event":"pttDown","focus":{"x":927,"y":554}}`. If there is no window (desktop, full-screen video), it sends the mouse position.
2. `NotchWindowService.show(focus)` picks the display containing that point (`pickScreen(..., 'active')`) and moves the window there *before* the renderer starts animating.
3. Before every show, `pinToAllSpaces()` re-applies "visible on all workspaces + full-screen + screen-saver level". macOS can drop these flags from a hidden panel, which made the island open on another desktop. So it always appears on the desktop (Space) you are on, never pulling you to another one.

Settings → General → *Show on*: **Screen you're working on** (default) · Screen with the pointer · Built-in display (notch) · Main display. Old settings files that had "notch" are migrated once to the new default (`settingsService.migrate`, `_schema: 2`).

**Mouse handling:** when the pointer enters the island, the renderer calls `setMouseCapture(true)` so buttons work. When it leaves, clicks pass through again.

## 8.2 The island (Dynamic-Island style)

**File:** `src/components/Notch/Notch.tsx` · **styles:** `src/styles/notch.css`

The island is a pure **black** box. Collapsed, it's exactly the notch's size, so it's invisible against the camera cut-out. Expanded, it grows sideways and down:

| Phase | Size |
|---|---|
| collapsed | notch (220 × 38) |
| listening | notch + 110 pt each side (440 wide), height fits the waveform |
| processing | notch + 110 pt each side (440 wide), height fits content |
| answering / done / error | 540 wide, height fits content (max 320) |

- Height is measured with a `ResizeObserver` and animated with CSS `transition: width/height 0.5s cubic-bezier(0.32, 0.72, 0, 1)`, a spring-like curve.
- **Concave "ears":** `::before` / `::after` with a `radial-gradient` create the inverted rounded corners where the island meets the screen edge, just like the hardware notch.
- **Open animation:** the island renders at notch size first, then expands on the next frame (double `requestAnimationFrame`), so it visibly grows *out of* the notch.
- **Close animation:** content stays visible while it shrinks (`lastPhase`), then the renderer tells main `collapsed`.
- The **top row** uses the space beside the camera: left = red recording dot + "Listening", spinner, or logo; right = speaking bars. There's no timer, so it stays calm and uncluttered.

## 8.3 The live waveform

**File:** `src/components/AudioVisualizer/AudioVisualizer.tsx`

- **Thick white lines** (4 px wide, 8 px apart, rounded ends) spanning the island (440 pt, the same width as the other states; waveform ≈396 × 46 pt → 49 lines).
- **Auto-gain:** it remembers how loud your voice is (a peak that slowly decays), so normal speech fills the full height with any mic; a small noise gate keeps room noise flat.
- **Shape:** `taper(d) = 0.03 + 0.97·cos(d·π/2)^2.6`, where `d` is the distance from the centre (0 → 1). The middle pin can reach full height; the outer 2–3 pins on each side stay very small; heights grow smoothly towards the centre. Outer pins are also slightly fainter. Tested in `tests/visualizer.test.ts`.

```
silence   · · · · · · · · · · · · · · · · · · · · · · · · ·
speaking  · · · ▎ ▍ ▌ ▋ ▊ █ █ █ █ █ █ █ ▊ ▋ ▌ ▍ ▎ · · ·
```
- **Outward ripple:** loudness is stored in a 64-frame ring buffer. A pin shows the loudness from up to 40 frames ago, depending on its distance from the centre, so every syllable starts in the middle and travels outward.
- **Real input only:** each frame reads the `AnalyserNode`:
  - `getByteFrequencyData` → voice band **90 Hz – 4 kHz**, split into log-spaced bands (low frequencies in the middle)
  - `getFloatTimeDomainData` → RMS loudness
- **Smoothing:** fast **attack** (0.6) so lines jump up with your voice, slower **release** (from the *Level smoothing* setting) so they fall gently, without jitter.
- **Sensitivity** setting = gain on the levels.
- With no input, the lines rest as small dots. The end-to-end self-test (no mic) stays flat, which shows it isn't a fake animation.
- The `requestAnimationFrame` loop only exists while listening, so there's no CPU use when idle.

`RecordingDot` (top-left) is a plain **red dot** (macOS system red `#ff3b30`), like a camera's REC light. It breathes slowly, and a soft red halo grows with your voice. While answering, the top-left shows the notalexa logo ring (`src/assets/logo-ring.png`).

## 8.4 Speaking indicator

`SpeakingIndicator` in `ResponseView.tsx`: 5 thin white bars. Main sends each clip's loudness envelope; the renderer indexes it by elapsed time (`(now - start) / 33 ms`), so the bars move with the actual voice. It's animated with `transform: scaleY()` only, which is cheap for the GPU.

## 8.5 Other notch components

| Component | Shows |
|---|---|
| `ProcessingIndicator` | your words in quotes + three bouncing dots + shimmer text |
| `ResponseView` | transcript (dim), streamed answer with caret, auto-scroll, notices |
| error view | message, hint, **Fix…** button |

## 8.6 Settings window

**Files:** `src/components/Settings/*`, `src/styles/settings.css`

- macOS look: `titleBarStyle: 'hiddenInset'`, `vibrancy: 'sidebar'`, sidebar navigation, grouped rows.
- Follows light and dark mode automatically (`prefers-color-scheme`).
- Custom controls: `Toggle`, `Select`, `Slider` (filled track), `Segmented`, `ShortcutRecorder` (press keys to record an accelerator), progress bars for downloads, and toasts.
- Re-checks setup whenever the window gets focus (for example after you change System Settings).

## 8.7 Design tokens

`src/styles/tokens.css` defines all colours, fonts and curves in one place:

```css
--island-bg: #000;  --island-text: rgba(255,255,255,.94);
--accent-1: #7dd3fc; --accent-2: #a78bfa; --accent-3: #f0abfc;   /* orb gradient */
--spring: cubic-bezier(0.32, 0.72, 0, 1);
--font: -apple-system, 'SF Pro Text', …;
```

## 8.8 Performance and accessibility

- Only `transform`, `opacity`, `width/height` on one small element are animated.
- No animation loops run when idle; the window is hidden.
- `prefers-reduced-motion` and the *Notch animations* setting disable motion.
- Buttons have `aria-label`s; the visualizer has `aria-label="Microphone level"`.
