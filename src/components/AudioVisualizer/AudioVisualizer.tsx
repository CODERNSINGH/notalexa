import { MutableRefObject, useEffect, useRef } from 'react';
import type { LiveCapture } from '../../hooks/useAssistant';

const LINE_WIDTH = 4;     // thickness of each white line, CSS px
const PIN_SPACING = 8;    // centre-to-centre distance between lines; count scales with the width
const HISTORY = 64;       // frames of loudness history used for the outward ripple
const RIPPLE_SPAN = 40;   // frames for a sound to ripple from the centre to the edges

/**
 * Shape of the waveform: 1 in the middle, falling smoothly to ~0.03 at the edges. The steep
 * curve keeps the outer part of the line short and lets the centre rise high.
 */
export function taper(distance: number, center: number): number {
  const d = Math.min(1, Math.abs(distance) / center);
  return 0.03 + 0.97 * Math.pow(Math.cos((d * Math.PI) / 2), 2.6);
}

/**
 * Live microphone visualizer. Everything comes from the real AnalyserNode (no random motion):
 *  - each pin's distance from the centre maps to a voice-band frequency (low pitch in the
 *    middle, where most voice energy is),
 *  - the overall loudness is kept as a short history and replayed outward, so each sound
 *    starts in the middle and ripples out to the sides,
 *  - the result is multiplied by `taper()`: tall in the middle, tiny pins at the edges.
 * Attack/release smoothing keeps it fluid. The loop only runs while listening.
 */
export function AudioVisualizer({ live, width, height }: { live: MutableRefObject<LiveCapture>; width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(width * dpr);
    el.height = Math.round(height * dpr);
    const ctx = el.getContext('2d', { alpha: true })!;
    ctx.scale(dpr, dpr);

    // Odd number of pins (one in the centre), as many as fit the width.
    const PINS = Math.max(9, Math.floor((width - LINE_WIDTH) / PIN_SPACING) | 1);
    const CENTER = (PINS - 1) / 2;
    const bands = CENTER + 1;                     // one band per distance from the centre
    const spectrum = new Float32Array(bands);
    const pins = new Float32Array(PINS);          // smoothed, displayed values
    const history = new Float32Array(HISTORY);    // loudness ring buffer (newest at `head`)
    let head = 0;
    let freq: Uint8Array<ArrayBuffer> | null = null;
    let time: Float32Array<ArrayBuffer> | null = null;
    let raf = 0;
    let level = 0;
    // Auto-gain: remembers how loud *your* voice is (slowly forgets), so normal speech fills
    // the full height whatever the mic or distance. The floor keeps silence/room noise flat.
    let voicePeak = 0.12;
    let spectrumPeak = 0.25;

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const { analyser, sensitivity, smoothing } = live.current;
      const release = 1 - Math.min(0.95, smoothing) * 0.92;   // from the "Level smoothing" setting
      const attack = 0.6;

      if (analyser) {
        if (!freq || freq.length !== analyser.frequencyBinCount) freq = new Uint8Array(analyser.frequencyBinCount);
        if (!time || time.length !== analyser.fftSize) time = new Float32Array(analyser.fftSize);
        analyser.getByteFrequencyData(freq);
        analyser.getFloatTimeDomainData(time);

        // Loudness (RMS) → history, for the outward ripple.
        let sum = 0;
        for (let i = 0; i < time.length; i++) sum += time[i] * time[i];
        // Noise gate (−0.04): fans and room hum stay flat; only your voice moves the lines.
        const target = Math.min(1, Math.max(0, Math.sqrt(sum / time.length) * 7 * sensitivity - 0.04));
        level += (target - level) * (target > level ? attack : release);
        voicePeak = Math.max(level, voicePeak * 0.996, 0.12);

        // Voice band 90 Hz – 4 kHz, log-spaced: band 0 (centre) = lowest pitch.
        const nyquist = analyser.context.sampleRate / 2;
        const lo = Math.max(1, Math.floor((90 / nyquist) * freq.length));
        const hi = Math.min(freq.length - 1, Math.floor((4000 / nyquist) * freq.length));
        for (let b = 0; b < bands; b++) {
          const a = Math.floor(lo * Math.pow(hi / lo, b / bands));
          const z = Math.max(a + 1, Math.floor(lo * Math.pow(hi / lo, (b + 1) / bands)));
          let m = 0;
          for (let i = a; i < z; i++) m = Math.max(m, freq[i]);
          spectrum[b] = Math.pow(m / 255, 1.5) * sensitivity;
        }
        let sMax = 0;
        for (let b = 0; b < bands; b++) sMax = Math.max(sMax, spectrum[b]);
        spectrumPeak = Math.max(sMax, spectrumPeak * 0.996, 0.25);
        for (let b = 0; b < bands; b++) spectrum[b] = Math.min(1, spectrum[b] / spectrumPeak);
      } else {
        level *= 0.85;
        spectrum.fill(0);
      }
      head = (head + 1) % HISTORY;
      history[head] = Math.min(1, level / voicePeak);   // 0…1 relative to your own voice

      for (let i = 0; i < PINS; i++) {
        const d = Math.abs(i - CENTER);
        const echo = history[(head - Math.round((d / CENTER) * RIPPLE_SPAN) + HISTORY * 4) % HISTORY];
        const loud = history[head];
        const raw = (0.45 * spectrum[d] * loud + 0.7 * echo) * taper(d, CENTER);
        const v = Math.min(1, raw);
        pins[i] += (v - pins[i]) * (v > pins[i] ? attack : release);
      }

      // Draw: thin white rounded lines, centred vertically. Outer pins are also fainter.
      ctx.clearRect(0, 0, width, height);
      const step = (width - LINE_WIDTH) / (PINS - 1);
      const mid = height / 2;
      ctx.fillStyle = '#ffffff';
      for (let i = 0; i < PINS; i++) {
        const t = taper(i - CENTER, CENTER);
        const h = Math.max(LINE_WIDTH, pins[i] * (height - 2));
        ctx.globalAlpha = (0.45 + 0.55 * Math.min(1, pins[i] * 2.2)) * (0.45 + 0.55 * t);
        ctx.beginPath();
        ctx.roundRect(i * step, mid - h / 2, LINE_WIDTH, h, LINE_WIDTH / 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [live, width, height]);

  return <canvas ref={canvas} className="visualizer" style={{ width, height }} aria-label="Microphone level" />;
}

/** Red recording dot beside the notch. It breathes slowly; a soft halo grows with your voice. */
export function RecordingDot({ live }: { live: MutableRefObject<LiveCapture> }) {
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    let level = 0;
    let buf: Float32Array<ArrayBuffer> | null = null;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const { analyser, sensitivity } = live.current;
      let target = 0;
      if (analyser) {
        if (!buf || buf.length !== analyser.fftSize) buf = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        target = Math.min(1, Math.sqrt(sum / buf.length) * 7 * sensitivity);
      }
      level += (target - level) * (target > level ? 0.5 : 0.12);
      if (el.current) el.current.style.setProperty('--level', level.toFixed(3));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [live]);
  return <span ref={el} className="rec-dot" aria-label="Recording" />;
}
