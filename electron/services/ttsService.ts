// ─────────────────────────────────────────────────────────────────────────────
// TTSService — text → speech, 100% local
// ─────────────────────────────────────────────────────────────────────────────
//
// Engines (all implement the same small TTSEngine interface, so adding a new local
// engine later = one new class):
//
//   • PiperEngine   Neural voice. Fast path: a persistent Python worker
//                   (electron/native/piper_bridge.py) keeps the voice loaded → ~0.1–0.3 s
//                   per sentence. Fallback: run the `piper` CLI once per sentence (~1 s).
//   • SystemVoice   The built-in macOS voice (`say`). Used automatically when Piper
//                   isn't installed yet, so the assistant can always talk.

import { app } from 'electron';
import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { cleanForSpeech } from '../../shared/text';
import type { CatalogEntry, Settings, TTSEngineId } from '../../shared/types';
import { childEnv, download, ensureDir, findBinary, isExecutable, log, paths, run } from './util';

export interface TTSEngine {
  readonly id: TTSEngineId;
  check(): Promise<{ ok: boolean; detail: string }>;
  synthesize(text: string, outFile: string, speed: number, signal?: AbortSignal): Promise<void>;
  warmUp?(): void;
  dispose?(): void;
}

// ═════════════════════════════════════════════════════════════ Piper

export const PIPER_VOICES = [
  { id: 'en_US-lessac-medium', label: 'Lessac (US, female)', sizeMB: 63, note: 'Default' },
  { id: 'en_US-amy-medium', label: 'Amy (US, female)', sizeMB: 63 },
  { id: 'en_US-ryan-high', label: 'Ryan (US, male, high quality)', sizeMB: 120 },
  { id: 'en_US-joe-medium', label: 'Joe (US, male)', sizeMB: 63 },
  { id: 'en_GB-alba-medium', label: 'Alba (UK, female)', sizeMB: 63 },
  { id: 'en_GB-northern_english_male-medium', label: 'Northern English (UK, male)', sizeMB: 63 },
];

/** "en_US-lessac-medium" → its Hugging Face download URL. */
export function piperVoiceUrl(id: string, ext: '.onnx' | '.onnx.json'): string {
  const m = /^([a-z]{2,3})_([A-Z]{2})-([a-z0-9_]+)-(x_low|low|medium|high)$/.exec(id);
  if (!m) throw new Error(`Invalid Piper voice id: ${id}`);
  const [, lang, region, name, quality] = m;
  return `https://huggingface.co/rhasspy/piper-voices/resolve/main/${lang}/${lang}_${region}/${name}/${quality}/${id}${ext}`;
}

class PiperEngine implements TTSEngine {
  readonly id = 'piper' as const;
  voice = 'en_US-lessac-medium';
  binaryOverride = '';

  // persistent worker state
  private worker: { proc: ChildProcessWithoutNullStreams; ready: Promise<void> } | null = null;
  private pending = new Map<number, { resolve: () => void; reject: (e: Error) => void }>();
  private nextId = 1;
  private workerBroken = false;

  modelPath(id = this.voice) {
    return path.join(paths.piperVoices, `${id}.onnx`);
  }

  /** Our private venv first (installed by Setup), then PATH. */
  async binary(): Promise<string | null> {
    if (this.binaryOverride && (await isExecutable(this.binaryOverride))) return this.binaryOverride;
    return findBinary(['piper'], [path.join(paths.piperVenv, 'bin')]);
  }

  /** The Python that belongs to the piper install (needed for the worker). */
  private async python(): Promise<string | null> {
    const bin = await this.binary();
    if (!bin) return null;
    const py = path.join(path.dirname(bin), 'python3');
    return (await isExecutable(py)) ? py : null;
  }

  private bridgeScript() {
    return app.isPackaged
      ? path.join(process.resourcesPath, 'native', 'piper_bridge.py')
      : path.join(app.getAppPath(), 'electron', 'native', 'piper_bridge.py');
  }

  async check() {
    if (!(await this.binary())) return { ok: false, detail: 'Piper is not installed.' };
    if (!existsSync(this.modelPath()) || !existsSync(this.modelPath() + '.json')) {
      return { ok: false, detail: `Voice “${this.voice}” is not downloaded.` };
    }
    return { ok: true, detail: this.voice };
  }

  async download(id: string, onProgress: (r: number, t: number) => void) {
    if (!PIPER_VOICES.some((v) => v.id === id)) throw new Error(`Unknown voice ${id}`);
    await download(piperVoiceUrl(id, '.onnx.json'), this.modelPath(id) + '.json', () => {});
    await download(piperVoiceUrl(id, '.onnx'), this.modelPath(id), onProgress);
  }

  // ── persistent worker ────────────────────────────────────────────────────

  private async ensureWorker(): Promise<void> {
    if (this.worker) return this.worker.ready;
    const py = await this.python();
    if (!py || !existsSync(this.bridgeScript())) throw new Error('Piper worker unavailable');

    const proc = spawn(py, ['-u', this.bridgeScript()], { env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    let buffer = '';
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Piper worker start timeout')), 20_000);
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk: string) => {
        buffer += chunk;
        let nl: number;
        while ((nl = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          let msg: any;
          try { msg = JSON.parse(line); } catch { continue; }
          if (msg.ready) { clearTimeout(timer); resolve(); continue; }
          const waiter = this.pending.get(msg.id);
          if (!waiter) continue;
          this.pending.delete(msg.id);
          msg.ok ? waiter.resolve() : waiter.reject(new Error(msg.error ?? 'Piper failed'));
        }
      });
      proc.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Piper worker exited (${code})`));
        for (const w of this.pending.values()) w.reject(new Error('Piper worker exited'));
        this.pending.clear();
        if (this.worker?.proc === proc) this.worker = null;
      });
      proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    });
    proc.stderr.on('data', (d) => {
      const s = String(d).trim();
      if (s && !/warn/i.test(s)) log.warn('piper', s.slice(0, 300));
    });
    ready.catch(() => {});
    this.worker = { proc, ready };
    return ready;
  }

  /** Sends one JSON request to the worker and waits for its reply. */
  private request(payload: Record<string, unknown>, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      signal?.addEventListener('abort', () => {
        if (this.pending.delete(id)) reject(new Error('aborted'));
      }, { once: true });
      this.worker!.proc.stdin.write(JSON.stringify({ id, ...payload }) + '\n');
    });
  }

  /** Called on key-down so the voice is loaded before the first sentence arrives. */
  warmUp() {
    if (this.workerBroken || !existsSync(this.modelPath())) return;
    this.ensureWorker()
      .then(() => this.request({ warm: true, model: this.modelPath() }))
      .catch((e) => log.warn('piper', 'warm-up failed:', e?.message));
  }

  async synthesize(text: string, outFile: string, speed: number, signal?: AbortSignal) {
    const lengthScale = Number((1 / speed).toFixed(3)); // >1 slower, <1 faster

    // 1) fast path: persistent worker
    if (!this.workerBroken) {
      try {
        await this.ensureWorker();
        await this.request({ model: this.modelPath(), text, out: outFile, length_scale: lengthScale }, signal);
        return;
      } catch (e: any) {
        if (signal?.aborted) throw e;
        log.warn('piper', 'worker failed, using the piper CLI instead:', e?.message);
        this.workerBroken = true;
        this.dispose();
      }
    }

    // 2) fallback: one CLI run per sentence (text on stdin, never through a shell)
    const bin = await this.binary();
    if (!bin) throw new Error('Piper is not installed');
    const result = await run(bin, ['-m', this.modelPath(), '-f', outFile, '--length-scale', String(lengthScale)], {
      input: text, signal, timeoutMs: 30_000,
    });
    if (result.code !== 0) throw new Error(`Piper failed: ${result.stderr.trim().split('\n').pop()}`);
  }

  /** Voice or install changed → try the worker again. */
  reset() {
    this.workerBroken = false;
    this.dispose();
  }

  dispose() {
    this.worker?.proc.kill('SIGTERM');
    this.worker = null;
  }
}

// ═════════════════════════════════════════════════════════════ macOS voice

class SystemVoiceEngine implements TTSEngine {
  readonly id = 'system' as const;
  voice = '';

  async check() {
    return existsSync('/usr/bin/say')
      ? { ok: true, detail: this.voice || 'System default voice' }
      : { ok: false, detail: '/usr/bin/say not found' };
  }

  /** English voices installed on this Mac (for the Settings dropdown). */
  async voices(): Promise<string[]> {
    try {
      const result = await run('/usr/bin/say', ['-v', '?'], { timeoutMs: 5000 });
      return result.stdout.split('\n')
        .map((line) => /^(.+?)\s{2,}(en[_-][A-Z]{2})/.exec(line)?.[1]?.trim())
        .filter((v): v is string => !!v);
    } catch {
      return [];
    }
  }

  async synthesize(text: string, outFile: string, speed: number, signal?: AbortSignal) {
    const args = ['-o', outFile, '--file-format=WAVE', '--data-format=LEI16@22050', '-r', String(Math.round(185 * speed))];
    if (this.voice) args.push('-v', this.voice);
    const result = await run('/usr/bin/say', args, { input: text, signal, timeoutMs: 30_000 });
    if (result.code !== 0) throw new Error(`say failed: ${result.stderr.trim()}`);
  }
}

// ═════════════════════════════════════════════════════════════ service

export class TTSService {
  readonly piper = new PiperEngine();
  readonly system = new SystemVoiceEngine();
  private engineId: TTSEngineId = 'piper';
  private speed = 1;
  private counter = 0;

  apply(s: Settings) {
    const voiceChanged = this.piper.voice !== s.voice.piperVoice || this.piper.binaryOverride !== s.paths.piperBinary;
    this.engineId = s.voice.engine;
    this.piper.voice = s.voice.piperVoice;
    this.piper.binaryOverride = s.paths.piperBinary;
    this.system.voice = s.voice.systemVoice;
    this.speed = s.voice.speed;
    if (voiceChanged) this.piper.reset();
  }

  /** The chosen engine, or the macOS voice if Piper isn't ready. */
  async activeEngine(): Promise<TTSEngine | null> {
    const preferred = this.engineId === 'piper' ? this.piper : this.system;
    if ((await preferred.check()).ok) return preferred;
    if (preferred !== this.system && (await this.system.check()).ok) {
      log.warn('tts', 'Piper unavailable — using the macOS system voice.');
      return this.system;
    }
    return null;
  }

  warmUp() {
    if (this.engineId === 'piper') this.piper.warmUp();
  }

  async piperCatalog(): Promise<CatalogEntry[]> {
    return PIPER_VOICES.map((v) => ({
      ...v,
      installed: existsSync(this.piper.modelPath(v.id)) && existsSync(this.piper.modelPath(v.id) + '.json'),
    }));
  }

  /** Speaks one sentence into a private temp WAV file. Returns null if there is nothing to say. */
  async synthesize(text: string, signal?: AbortSignal): Promise<string | null> {
    const speech = cleanForSpeech(text); // strip markdown, emoji, code blocks
    if (!speech) return null;
    const engine = await this.activeEngine();
    if (!engine) throw new Error('No text-to-speech engine is available.');
    await ensureDir(paths.tmp);
    const out = path.join(paths.tmp, `tts-${Date.now()}-${this.counter++}.wav`);
    await engine.synthesize(speech, out, this.speed, signal);
    await fs.chmod(out, 0o600).catch(() => {});
    return out;
  }

  dispose() {
    this.piper.dispose();
  }
}
