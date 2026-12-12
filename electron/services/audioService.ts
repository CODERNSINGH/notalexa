import { promises as fs } from 'node:fs';
import path from 'node:path';
import { parseWav } from '../../shared/wav';
import { ensureDir, log, paths } from './util';

export const MIN_RECORDING_MS = 350;
const MAX_BYTES = 16_000 * 2 * 310 + 44; // ~5 minutes of 16 kHz mono PCM

export class AudioValidationError extends Error {
  constructor(public code: 'too-short' | 'invalid', message: string) { super(message); }
}

/**
 * Main-process side of audio capture: validates PCM WAV produced by the renderer, stores it
 * in a private temp folder (0600) for whisper.cpp, and deletes it afterwards unless the user
 * opted to keep recordings.
 */
export class AudioService {
  keepRecordings = false;

  async init() {
    await ensureDir(paths.tmp);
    await this.purgeTemp(); // leftovers from a crash or force-quit
  }

  async store(sessionId: number, wav: Uint8Array): Promise<{ file: string; durationMs: number }> {
    if (!(wav instanceof Uint8Array) || wav.byteLength > MAX_BYTES) {
      throw new AudioValidationError('invalid', 'Recording is invalid or too large.');
    }
    const info = parseWav(wav);
    if (!info || info.sampleRate !== 16000 || info.channels !== 1 || info.bitsPerSample !== 16) {
      throw new AudioValidationError('invalid', 'Recording must be 16 kHz mono 16-bit PCM.');
    }
    if (info.durationMs < MIN_RECORDING_MS) {
      throw new AudioValidationError('too-short', 'Recording too short.');
    }
    await ensureDir(paths.tmp);
    const file = path.join(paths.tmp, `rec-${Date.now()}-${sessionId}.wav`);
    await fs.writeFile(file, wav, { mode: 0o600 });
    return { file, durationMs: info.durationMs };
  }

  /** Called when a recording is no longer needed. */
  async release(file: string) {
    try {
      if (this.keepRecordings) {
        await ensureDir(paths.recordings);
        await fs.rename(file, path.join(paths.recordings, path.basename(file)));
      } else {
        await fs.rm(file, { force: true });
      }
    } catch (e: any) {
      log.warn('audio', 'release failed:', e?.message);
    }
  }

  async purgeTemp(): Promise<number> {
    let removed = 0;
    try {
      for (const f of await fs.readdir(paths.tmp)) {
        await fs.rm(path.join(paths.tmp, f), { force: true, recursive: true });
        removed++;
      }
    } catch { /* dir may not exist */ }
    return removed;
  }

  /** Privacy action: delete temp audio, kept recordings and synthesized speech. */
  async deleteAll(): Promise<number> {
    let removed = await this.purgeTemp();
    try {
      for (const f of await fs.readdir(paths.recordings)) {
        await fs.rm(path.join(paths.recordings, f), { force: true });
        removed++;
      }
    } catch { /* none */ }
    return removed;
  }
}
