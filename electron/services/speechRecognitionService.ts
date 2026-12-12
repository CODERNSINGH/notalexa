// ─────────────────────────────────────────────────────────────────────────────
// SpeechRecognitionService — speech → text with whisper.cpp (runs 100% locally)
// ─────────────────────────────────────────────────────────────────────────────
//
// Two ways to run whisper.cpp, fastest first:
//
//   1. WARM SERVER (default)  `whisper-server` is started once on a random loopback
//      port (127.0.0.1 only) and keeps the model loaded in memory. Each question is a
//      single HTTP POST → ~0.1–0.3 s. It is started while the user is still talking
//      (warmUp) and stopped after 10 idle minutes to give the memory back.
//
//   2. CLI FALLBACK           If the server can't start, we run `whisper-cli` once per
//      question (~1 s, the model is reloaded every time).
//
// Both use the Apple GPU (Metal) automatically.

import { ChildProcess, spawn } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { cleanTranscript } from '../../shared/text';
import type { CatalogEntry } from '../../shared/types';
import { childEnv, download, findBinary, isExecutable, log, paths, ProcessError, run } from './util';

/** Models the user can download from Settings → AI Models. */
export const WHISPER_MODELS = [
  { id: 'tiny.en', label: 'Tiny (English)', sizeMB: 75, note: 'Fastest, least accurate' },
  { id: 'base.en', label: 'Base (English)', sizeMB: 142, note: 'Recommended default' },
  { id: 'small.en', label: 'Small (English)', sizeMB: 466, note: 'More accurate' },
  { id: 'base', label: 'Base (multilingual)', sizeMB: 142 },
  { id: 'small', label: 'Small (multilingual)', sizeMB: 466 },
  { id: 'large-v3-turbo-q5_0', label: 'Large v3 Turbo (q5)', sizeMB: 547, note: 'Best quality, slower' },
];

const IDLE_SHUTDOWN_MS = 10 * 60_000;  // stop the warm server after 10 idle minutes
const SERVER_START_TIMEOUT_MS = 60_000; // first start compiles Metal shaders (slow once)

export class TranscriptionError extends Error {
  constructor(public code: 'whisper-missing' | 'whisper-model-missing' | 'transcription-failed' | 'timeout', message: string) {
    super(message);
  }
}

interface WarmServer { proc: ChildProcess; port: number; model: string; ready: Promise<void> }

export class SpeechRecognitionService {
  model = 'base.en';        // from Settings
  language = 'en';          // 'en', 'auto', 'de', …
  binaryOverride = '';      // optional custom path to whisper-cli

  private server: WarmServer | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private serverBroken = false; // set when the server fails → use the CLI until settings change

  // ── files & binaries ─────────────────────────────────────────────────────

  modelPath(id = this.model): string {
    return path.join(paths.whisperModels, `ggml-${id}.bin`);
  }

  /** whisper-cli from Homebrew (/opt/homebrew/bin) or a custom path. */
  async cliBinary(): Promise<string | null> {
    if (this.binaryOverride && (await isExecutable(this.binaryOverride))) return this.binaryOverride;
    return findBinary(['whisper-cli', 'whisper-cpp', 'whisper']);
  }

  /** whisper-server normally sits next to whisper-cli. */
  async serverBinary(): Promise<string | null> {
    const cli = await this.cliBinary();
    if (cli) {
      const sibling = path.join(path.dirname(cli), 'whisper-server');
      if (await isExecutable(sibling)) return sibling;
    }
    return findBinary(['whisper-server']);
  }

  async status() {
    return { binary: await this.cliBinary(), modelInstalled: existsSync(this.modelPath()) };
  }

  async catalog(): Promise<CatalogEntry[]> {
    return WHISPER_MODELS.map((m) => ({ ...m, installed: existsSync(this.modelPath(m.id)) }));
  }

  async downloadModel(id: string, onProgress: (received: number, total: number) => void) {
    if (!WHISPER_MODELS.some((m) => m.id === id)) throw new Error(`Unknown whisper model ${id}`);
    const url = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${id}.bin`;
    await download(url, this.modelPath(id), onProgress);
  }

  // ── public API ───────────────────────────────────────────────────────────

  /** Called on key-down: load the model while the user is still talking. */
  warmUp() {
    if (this.serverBroken) return;
    this.ensureServer().catch((e) => log.warn('whisper', 'warm-up failed:', e?.message));
  }

  /** Turns a 16 kHz mono WAV file into text. */
  async transcribe(wavFile: string, opts: { signal?: AbortSignal; timeoutMs: number }): Promise<string> {
    const bin = await this.cliBinary();
    if (!bin) throw new TranscriptionError('whisper-missing', 'whisper.cpp is not installed.');
    if (!existsSync(this.modelPath())) {
      throw new TranscriptionError('whisper-model-missing', `Whisper model “${this.model}” is not downloaded.`);
    }

    // 1) fast path: warm server
    if (!this.serverBroken) {
      try {
        return cleanTranscript(await this.transcribeWithServer(wavFile, opts));
      } catch (e: any) {
        if (opts.signal?.aborted) throw e;
        if (e instanceof TranscriptionError) throw e;
        log.warn('whisper', 'server failed, using whisper-cli instead:', e?.message);
        this.serverBroken = true;
        this.stopServer();
      }
    }
    // 2) fallback: one-shot CLI
    return cleanTranscript(await this.transcribeWithCli(bin, wavFile, opts));
  }

  /** Settings changed (model / language / binary) → restart the server lazily. */
  reset() {
    this.serverBroken = false;
    this.stopServer();
  }

  stopServer() {
    if (this.server) {
      this.server.proc.kill('SIGTERM');
      this.server = null;
    }
  }

  // ── CLI ──────────────────────────────────────────────────────────────────

  private threads() {
    return String(Math.max(2, Math.min(8, os.cpus().length - 2)));
  }

  private async transcribeWithCli(bin: string, wavFile: string, opts: { signal?: AbortSignal; timeoutMs: number }) {
    const args = [
      '-m', this.modelPath(), '-f', wavFile, '-l', this.language, '-t', this.threads(),
      '-nt',  // no timestamps
      '-np',  // print only the text
      '-sns', // suppress non-speech tokens such as (music)
    ];
    try {
      const result = await run(bin, args, { signal: opts.signal, timeoutMs: opts.timeoutMs });
      if (result.code !== 0) {
        const lastLine = result.stderr.trim().split('\n').pop() ?? `exit code ${result.code}`;
        throw new TranscriptionError('transcription-failed', `whisper.cpp failed: ${lastLine}`);
      }
      return result.stdout;
    } catch (e) {
      if (e instanceof ProcessError && e.kind === 'timeout') throw new TranscriptionError('timeout', 'Transcription timed out.');
      throw e;
    }
  }

  // ── warm server ──────────────────────────────────────────────────────────

  /** Asks the OS for a free port on 127.0.0.1. */
  private freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const probe = net.createServer();
      probe.unref();
      probe.on('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const { port } = probe.address() as net.AddressInfo;
        probe.close(() => resolve(port));
      });
    });
  }

  /** Starts whisper-server (once) and waits until it answers HTTP. */
  private async ensureServer(): Promise<WarmServer> {
    this.touchIdleTimer();
    if (this.server && this.server.model === this.model) {
      await this.server.ready;
      return this.server;
    }
    this.stopServer();

    const bin = await this.serverBinary();
    if (!bin) throw new Error('whisper-server not found');
    if (!existsSync(this.modelPath())) throw new TranscriptionError('whisper-model-missing', 'model missing');

    const port = await this.freePort();
    const proc = spawn(bin, [
      '-m', this.modelPath(), '--host', '127.0.0.1', '--port', String(port),
      '-t', this.threads(), '-l', this.language, '-nt', '-sns',
    ], { env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout?.resume(); // drain output so the pipe never fills up
    proc.stderr?.resume();

    let exited = false;
    proc.on('exit', () => {
      exited = true;
      if (this.server?.proc === proc) this.server = null;
    });

    // whisper-server doesn't flush its "listening" line to a pipe, so we detect
    // readiness by polling the port until it responds.
    const ready = (async () => {
      const deadline = Date.now() + SERVER_START_TIMEOUT_MS;
      while (Date.now() < deadline) {
        if (exited) throw new Error('whisper-server exited during startup');
        try {
          await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(500) });
          return;
        } catch { /* not listening yet */ }
        await new Promise((r) => setTimeout(r, 150));
      }
      proc.kill('SIGTERM');
      throw new Error('whisper-server did not start in time');
    })();
    ready.catch(() => { /* reported to whoever awaits it */ });

    const server: WarmServer = { proc, port, model: this.model, ready };
    this.server = server;
    await ready;
    log.info('whisper', `server ready on 127.0.0.1:${port} (${server.model})`);
    return server;
  }

  private async transcribeWithServer(wavFile: string, opts: { signal?: AbortSignal; timeoutMs: number }) {
    const { port } = await this.ensureServer();
    const audio = await fs.readFile(wavFile);
    const form = new FormData();
    form.append('file', new Blob([audio], { type: 'audio/wav' }), 'audio.wav');
    form.append('response_format', 'text');
    form.append('temperature', '0.0');

    const timeout = AbortSignal.timeout(opts.timeoutMs);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/inference`, { method: 'POST', body: form, signal });
      if (!res.ok) throw new Error(`whisper-server HTTP ${res.status}`);
      const text = await res.text();
      if (/^\s*\{\s*"error"/.test(text)) throw new Error(text);
      this.touchIdleTimer();
      return text;
    } catch (e) {
      if (timeout.aborted) throw new TranscriptionError('timeout', 'Transcription timed out.');
      throw e;
    }
  }

  private touchIdleTimer() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.stopServer(), IDLE_SHUTDOWN_MS);
    this.idleTimer.unref();
  }
}
