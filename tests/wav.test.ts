import { describe, expect, it } from 'vitest';
import { encodeWav, parseWav, wavEnvelope } from '../shared/wav';

describe('WAV', () => {
  it('round-trips 16 kHz mono PCM as whisper.cpp expects', () => {
    const samples = new Float32Array(16000).map((_, i) => Math.sin(i / 10) * 0.5);
    const wav = encodeWav(samples, 16000);
    const info = parseWav(wav)!;
    expect(info).toMatchObject({ sampleRate: 16000, channels: 1, bitsPerSample: 16, dataOffset: 44, dataLength: 32000 });
    expect(Math.round(info.durationMs)).toBe(1000);
  });
  it('clips out-of-range samples instead of wrapping', () => {
    const wav = encodeWav(new Float32Array([2, -2]), 16000);
    const v = new DataView(wav.buffer);
    expect(v.getInt16(44, true)).toBe(32767);
    expect(v.getInt16(46, true)).toBe(-32768);
  });
  it('rejects garbage', () => {
    expect(parseWav(new Uint8Array(100))).toBeNull();
  });
  it('envelope follows loudness', () => {
    const s = new Float32Array(16000);
    for (let i = 8000; i < 16000; i++) s[i] = Math.sin(i) * 0.8;
    const env = wavEnvelope(encodeWav(s, 16000), 100);
    expect(env[0]).toBe(0);
    expect(env[env.length - 1]).toBeGreaterThan(0.9);
  });
});
