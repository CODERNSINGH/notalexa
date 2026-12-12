import { app } from 'electron';
import { ChildProcess, spawn, SpawnOptions } from 'node:child_process';
import { createWriteStream, existsSync, promises as fs } from 'node:fs';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import https from 'node:https';

// ------------------------------------------------------------------ logging

export const log = {
  info: (scope: string, ...a: unknown[]) => console.log(`[${scope}]`, ...a),
  warn: (scope: string, ...a: unknown[]) => console.warn(`[${scope}]`, ...a),
  error: (scope: string, ...a: unknown[]) => console.error(`[${scope}]`, ...a),
};

// ------------------------------------------------------------------ paths

export const paths = {
  get root() { return app.getPath('userData'); },
  get whisperModels() { return path.join(this.root, 'models', 'whisper'); },
  get piperVoices() { return path.join(this.root, 'models', 'piper'); },
  get piperVenv() { return path.join(this.root, 'piper-venv'); },
  get tmp() { return path.join(this.root, 'tmp'); },
  get recordings() { return path.join(this.root, 'recordings'); },
  get history() { return path.join(this.root, 'history'); },
  get settingsFile() { return path.join(this.root, 'settings.json'); },
};

export async function ensureDir(dir: string): Promise<string> {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export async function isExecutable(p: string): Promise<boolean> {
  try { await fs.access(p, fsConstants.X_OK); return true; } catch { return false; }
}

/** GUI apps on macOS get a minimal PATH; include the usual tool locations explicitly. */
export const SEARCH_PATH = [
  '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin',
  path.join(process.env.HOME ?? '', '.local', 'bin'),
];

export function childEnv(): NodeJS.ProcessEnv {
  const existing = (process.env.PATH ?? '').split(':').filter(Boolean);
  return { ...process.env, PATH: Array.from(new Set([...SEARCH_PATH, ...existing])).join(':') };
}

export async function findBinary(names: string[], extraDirs: string[] = []): Promise<string | null> {
  const dirs = [...extraDirs, ...SEARCH_PATH, ...(process.env.PATH ?? '').split(':')];
  for (const name of names) {
    for (const dir of dirs) {
      if (!dir) continue;
      const p = path.join(dir, name);
      if (await isExecutable(p)) return p;
    }
  }
  return null;
}

// ------------------------------------------------------------------ processes

export interface RunResult { code: number | null; stdout: string; stderr: string; signal: NodeJS.Signals | null }

export class ProcessError extends Error {
  constructor(message: string, public result?: RunResult, public kind: 'failed' | 'timeout' | 'aborted' = 'failed') {
    super(message);
  }
}

/**
 * Runs a binary (never through a shell — arguments are passed as an array, so model output
 * or file names can never be interpreted as shell syntax). Killable via AbortSignal.
 */
export function run(
  cmd: string,
  args: string[],
  opts: { input?: string; timeoutMs?: number; signal?: AbortSignal; spawn?: SpawnOptions; onSpawn?: (c: ChildProcess) => void } = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new ProcessError('aborted', undefined, 'aborted'));
    const child = spawn(cmd, args, { env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'], ...opts.spawn });
    opts.onSpawn?.(child);
    let stdout = '', stderr = '';
    let settled = false;
    let reason: 'timeout' | 'aborted' | null = null;
    const kill = (why: 'timeout' | 'aborted') => {
      reason = why;
      child.kill('SIGTERM');
      setTimeout(() => { if (!settled) child.kill('SIGKILL'); }, 1500).unref();
    };
    const timer = opts.timeoutMs ? setTimeout(() => kill('timeout'), opts.timeoutMs) : null;
    const onAbort = () => kill('aborted');
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout?.on('data', (d) => { stdout += d; if (stdout.length > 4e6) stdout = stdout.slice(-4e6); });
    child.stderr?.on('data', (d) => { stderr += d; if (stderr.length > 1e6) stderr = stderr.slice(-1e6); });
    child.on('error', (err) => {
      settled = true;
      if (timer) clearTimeout(timer);
      reject(new ProcessError(`${path.basename(cmd)}: ${err.message}`));
    });
    child.on('close', (code, signal) => {
      settled = true;
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      const result = { code, stdout, stderr, signal };
      if (reason) return reject(new ProcessError(`${path.basename(cmd)} ${reason}`, result, reason));
      resolve(result);
    });
    if (opts.input !== undefined) child.stdin?.end(opts.input);
    else child.stdin?.end();
  });
}

// ------------------------------------------------------------------ downloads

const ALLOWED_DOWNLOAD_HOSTS = new Set(['huggingface.co', 'cdn-lfs.huggingface.co', 'cdn-lfs.hf.co', 'cas-bridge.xethub.hf.co']);

/**
 * Downloads a model file over HTTPS to `dest` (atomically, via a .part file).
 * Only Hugging Face hosts are allowed; this is the only network traffic the app makes
 * besides the local Ollama API, and it happens only when the user clicks "Download".
 */
export async function download(
  url: string,
  dest: string,
  onProgress: (received: number, total: number) => void,
  signal?: AbortSignal,
  redirects = 0,
): Promise<void> {
  const u = new URL(url);
  const okHost = u.protocol === 'https:' && (ALLOWED_DOWNLOAD_HOSTS.has(u.hostname) || u.hostname.endsWith('.hf.co') || u.hostname.endsWith('.huggingface.co'));
  if (!okHost) throw new Error(`Refusing to download from ${u.hostname}`);
  if (redirects > 8) throw new Error('Too many redirects');
  await ensureDir(path.dirname(dest));
  const part = `${dest}.part`;

  await new Promise<void>((resolve, reject) => {
    const req = https.get(u, { headers: { 'User-Agent': 'notalexa-model-downloader' } }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, u).toString();
        download(next, dest, onProgress, signal, redirects + 1).then(resolve, reject);
        return;
      }
      if (status !== 200) {
        res.resume();
        reject(new Error(`Download failed: HTTP ${status}`));
        return;
      }
      const total = Number(res.headers['content-length'] ?? 0);
      let received = 0;
      let lastEmit = 0;
      const file = createWriteStream(part, { mode: 0o600 });
      res.on('data', (chunk: Buffer) => {
        received += chunk.length;
        const now = Date.now();
        if (now - lastEmit > 150) { lastEmit = now; onProgress(received, total); }
      });
      res.pipe(file);
      file.on('finish', async () => {
        file.close();
        try {
          if (total && received !== total) throw new Error('Download incomplete');
          await fs.rename(part, dest);
          onProgress(received, total || received);
          resolve();
        } catch (e) { reject(e); }
      });
      file.on('error', reject);
      res.on('error', reject);
    });
    req.on('error', reject);
    signal?.addEventListener('abort', () => req.destroy(new Error('aborted')), { once: true });
  }).catch(async (e) => {
    if (existsSync(part)) await fs.rm(part, { force: true });
    throw e;
  });
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
