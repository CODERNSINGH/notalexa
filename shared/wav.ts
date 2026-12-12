// Minimal PCM WAV encode/decode. whisper.cpp requires 16 kHz mono 16-bit PCM.

export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const writeStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);              // PCM
  view.setUint16(22, 1, true);              // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++, off += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  dataOffset: number;
  dataLength: number;
  durationMs: number;
}

/** Parses a PCM WAV header (walks chunks, so LIST/fact chunks are fine). Returns null if invalid. */
export function parseWav(bytes: Uint8Array): WavInfo | null {
  if (bytes.length < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (off: number) => String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let off = 12;
  let fmt: { channels: number; sampleRate: number; bits: number; format: number } | null = null;
  while (off + 8 <= bytes.length) {
    const id = tag(off);
    let size = view.getUint32(off + 4, true);
    const body = off + 8;
    if (id === 'fmt ') {
      fmt = {
        format: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      if (!fmt || (fmt.format !== 1 && fmt.format !== 0xfffe) || fmt.channels < 1 || fmt.sampleRate < 1) return null;
      // Streaming writers (e.g. piper to stdout) may leave size as 0 or 0xFFFFFFFF.
      if (size === 0 || size === 0xffffffff || body + size > bytes.length) size = bytes.length - body;
      const bytesPerSec = fmt.sampleRate * fmt.channels * (fmt.bits / 8);
      return {
        sampleRate: fmt.sampleRate,
        channels: fmt.channels,
        bitsPerSample: fmt.bits,
        dataOffset: body,
        dataLength: size,
        durationMs: (size / bytesPerSec) * 1000,
      };
    }
    off = body + size + (size % 2);
  }
  return null;
}

/** RMS amplitude envelope (0..1) of 16-bit PCM WAV data, one value per frame. */
export function wavEnvelope(bytes: Uint8Array, frameMs = 33): number[] {
  const info = parseWav(bytes);
  if (!info || info.bitsPerSample !== 16) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samplesPerFrame = Math.max(1, Math.round((info.sampleRate * frameMs) / 1000)) * info.channels;
  const total = Math.floor(info.dataLength / 2);
  const out: number[] = [];
  let peak = 0;
  for (let start = 0; start < total; start += samplesPerFrame) {
    let sum = 0;
    const end = Math.min(total, start + samplesPerFrame);
    for (let i = start; i < end; i++) {
      const s = view.getInt16(info.dataOffset + i * 2, true) / 32768;
      sum += s * s;
    }
    const rms = Math.sqrt(sum / Math.max(1, end - start));
    out.push(rms);
    if (rms > peak) peak = rms;
  }
  // Normalise so quiet voices still animate.
  return peak > 0 ? out.map((v) => Math.min(1, v / peak)) : out;
}
