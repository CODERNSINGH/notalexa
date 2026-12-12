// Microphone capture in the notch renderer (Web Audio API).
//
//  getUserMedia → MediaStreamSource ─┬→ AnalyserNode  (live visualizer, real input levels)
//                                    └→ AudioWorklet  (raw PCM → 16 kHz mono WAV for whisper.cpp)

import { encodeWav } from '../../shared/wav';
import type { CaptureErrorCode } from '../../shared/ipc';

export const TARGET_RATE = 16000;

export class CaptureError extends Error {
  constructor(public code: CaptureErrorCode, message: string) { super(message); }
}

export interface CaptureResult { wav: Uint8Array; durationMs: number; peak: number }

function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const t = pos - i0;
    out[i] = input[i0] * (1 - t) + input[i1] * t;
  }
  return out;
}

export class AudioCapture {
  analyser: AnalyserNode | null = null;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private chunks: Float32Array[] = [];
  private starting: Promise<void> | null = null;
  private cancelled = false;

  async start(deviceId: string): Promise<void> {
    this.cancelled = false;
    this.chunks = [];
    this.starting = this.open(deviceId);
    return this.starting;
  }

  private async getStream(deviceId: string): Promise<MediaStream> {
    const base: MediaTrackConstraints = {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    };
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { ...base, deviceId: { exact: deviceId } } : base,
      });
    } catch (e: any) {
      // Selected microphone unplugged → fall back to the system default.
      if (deviceId && (e?.name === 'OverconstrainedError' || e?.name === 'NotFoundError')) {
        return navigator.mediaDevices.getUserMedia({ audio: base });
      }
      throw e;
    }
  }

  private async open(deviceId: string) {
    try {
      this.stream = await this.getStream(deviceId);
    } catch (e: any) {
      if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') throw new CaptureError('mic-denied', e.message);
      if (e?.name === 'NotFoundError' || e?.name === 'NotReadableError' || e?.name === 'OverconstrainedError') {
        throw new CaptureError('mic-unavailable', e.message);
      }
      throw new CaptureError('internal', e?.message ?? String(e));
    }
    if (this.cancelled) { this.release(); return; }

    // Ask Chromium for 16 kHz directly; it resamples the mic for us.
    const ctx = new AudioContext({ sampleRate: TARGET_RATE, latencyHint: 'interactive' });
    this.ctx = ctx;
    this.source = ctx.createMediaStreamSource(this.stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.5;
    this.source.connect(analyser);
    this.analyser = analyser;

    try {
      await ctx.audioWorklet.addModule(new URL('recorder-worklet.js', document.baseURI).toString());
      const node = new AudioWorkletNode(ctx, 'notalexa-recorder', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1 });
      node.port.onmessage = (e) => { if (e.data?.type === 'pcm') this.chunks.push(e.data.data as Float32Array); };
      this.source.connect(node);
      this.node = node;
    } catch {
      // Fallback for environments where the worklet module cannot load.
      const sp = ctx.createScriptProcessor(4096, 1, 1);
      sp.onaudioprocess = (e) => this.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      const mute = ctx.createGain();
      mute.gain.value = 0;
      this.source.connect(sp);
      sp.connect(mute);
      mute.connect(ctx.destination);
      this.node = sp;
    }
    if (ctx.state === 'suspended') await ctx.resume();
  }

  /** Stops recording and returns 16 kHz mono 16-bit WAV. */
  async stop(): Promise<CaptureResult> {
    try { await this.starting; } catch { /* reported by start() */ }
    const ctx = this.ctx;
    if (ctx && this.node instanceof AudioWorkletNode) {
      const node = this.node;
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 300);
        const prev = node.port.onmessage;
        node.port.onmessage = (e) => {
          prev?.call(node.port, e);
          if (e.data?.type === 'flushed') { clearTimeout(t); resolve(); }
        };
        node.port.postMessage('flush');
      });
    }
    const rate = ctx?.sampleRate ?? TARGET_RATE;
    this.release();

    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    let pcm: Float32Array = new Float32Array(total);
    let off = 0;
    for (const c of this.chunks) { pcm.set(c, off); off += c.length; }
    this.chunks = [];
    pcm = resample(pcm, rate, TARGET_RATE);
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
    return { wav: encodeWav(pcm, TARGET_RATE), durationMs: (pcm.length / TARGET_RATE) * 1000, peak };
  }

  cancel() {
    this.cancelled = true;
    this.chunks = [];
    this.release();
  }

  private release() {
    if (this.node instanceof AudioWorkletNode) this.node.port.postMessage('stop');
    try { this.source?.disconnect(); } catch { /* already */ }
    try { this.node?.disconnect(); } catch { /* already */ }
    this.stream?.getTracks().forEach((t) => t.stop()); // turns the macOS mic indicator off
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.stream = null;
    this.node = null;
    this.source = null;
    this.analyser = null;
  }
}
