import { existsSync } from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { NDJSONParser, ThinkFilter, stripEmoji } from '../../shared/text';
import type { CatalogEntry, KeepModelLoaded, LoadedModel, ModelMemory, ResponseLength } from '../../shared/types';
import { childEnv, findBinary, log } from './util';

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

export const SUGGESTED_MODELS: Array<{ id: string; label: string; sizeMB: number; note?: string }> = [
  { id: 'qwen3:4b-instruct', label: 'Qwen 3 4B Instruct', sizeMB: 2500, note: 'Recommended — answers instantly, no reasoning step' },
  { id: 'qwen3:4b', label: 'Qwen 3 4B (thinking)', sizeMB: 2500, note: 'Reasons first: smarter, slower. Reasoning is never shown or spoken' },
  { id: 'qwen3:1.7b', label: 'Qwen 3 1.7B', sizeMB: 1400, note: 'Fastest, for 8 GB Macs' },
  { id: 'llama3.2:3b', label: 'Llama 3.2 3B', sizeMB: 2000 },
  { id: 'gemma3:4b', label: 'Gemma 3 4B', sizeMB: 3300 },
  { id: 'qwen3:8b', label: 'Qwen 3 8B', sizeMB: 5200, note: 'Smarter, needs 16 GB+' },
];

export class LLMError extends Error {
  constructor(public code: 'ollama-missing' | 'ollama-offline' | 'ollama-model-missing' | 'llm-failed' | 'timeout', message: string) {
    super(message);
  }
}

const LENGTH_GUIDE: Record<ResponseLength, string> = {
  brief: 'Answer in one or two short sentences.',
  balanced: 'Answer in at most four sentences.',
  detailed: 'Answer thoroughly but stay under two short paragraphs.',
};

export function systemPrompt(length: ResponseLength, now = new Date()): string {
  return [
    'You are notalexa, a voice assistant that lives in the notch of the user\'s Mac.',
    'Your replies are read aloud by a text-to-speech voice and shown in a small panel.',
    LENGTH_GUIDE[length],
    'Speak naturally. Do not use markdown, bullet lists, tables, code blocks, emoji or URLs unless the user explicitly asks.',
    'If you do not know something or it needs live data (news, weather, prices), say so briefly.',
    'You cannot run commands, open apps, or access files.',
    `Current date and time: ${now.toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' })}.`,
  ].join(' ');
}

/**
 * Talks to the local Ollama runtime over its HTTP API (default http://127.0.0.1:11434).
 * Never assumes Ollama exists: every call maps connection failures to a clear error.
 */
export class LLMService {
  host = 'http://127.0.0.1:11434';
  model = 'qwen3:4b-instruct';
  /** Ollama keep_alive: how long the model stays in RAM after a request (0 = unload now, -1 = forever). */
  keepAlive: string | number = '30m';
  private capabilityCache = new Map<string, string[]>();

  async binary(): Promise<string | null> {
    return findBinary(['ollama'], ['/Applications/Ollama.app/Contents/Resources']);
  }

  appInstalled(): boolean {
    return existsSync('/Applications/Ollama.app');
  }

  async isRunning(): Promise<boolean> {
    try {
      const res = await fetch(`${this.host}/api/version`, { signal: AbortSignal.timeout(1500) });
      return res.ok;
    } catch {
      return false;
    }
  }

  async version(): Promise<string | null> {
    try {
      const res = await fetch(`${this.host}/api/version`, { signal: AbortSignal.timeout(1500) });
      return ((await res.json()) as { version?: string }).version ?? null;
    } catch {
      return null;
    }
  }

  async listModels(): Promise<string[]> {
    const res = await fetch(`${this.host}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { models?: Array<{ name: string }> };
    return (data.models ?? []).map((m) => m.name);
  }

  async catalog(): Promise<CatalogEntry[]> {
    let installed: string[] = [];
    try { installed = await this.listModels(); } catch { /* offline */ }
    const norm = (n: string) => (n.includes(':') ? n : `${n}:latest`);
    const entries: CatalogEntry[] = SUGGESTED_MODELS.map((m) => ({ ...m, installed: installed.map(norm).includes(norm(m.id)) }));
    for (const name of installed) {
      if (!entries.some((e) => norm(e.id) === norm(name))) entries.push({ id: name, label: name, sizeMB: 0, installed: true });
    }
    return entries;
  }

  /** Start the Ollama service if it is installed but not running. */
  async start(): Promise<boolean> {
    if (await this.isRunning()) return true;
    if (this.appInstalled()) {
      spawn('/usr/bin/open', ['-g', '-a', 'Ollama'], { detached: true, stdio: 'ignore' }).unref();
    } else {
      const bin = await this.binary();
      if (!bin) return false;
      spawn(bin, ['serve'], { detached: true, stdio: 'ignore', env: childEnv() }).unref();
    }
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (await this.isRunning()) return true;
    }
    return false;
  }

  async pull(model: string, onProgress: (status: string, completed: number, total: number) => void, signal?: AbortSignal) {
    const res = await fetch(`${this.host}/api/pull`, {
      method: 'POST',
      body: JSON.stringify({ model, stream: true }),
      signal,
    });
    if (!res.ok || !res.body) throw new Error(`Pull failed: HTTP ${res.status}`);
    const parser = new NDJSONParser<{ status?: string; completed?: number; total?: number; error?: string }>();
    const decoder = new TextDecoder();
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      for (const ev of parser.push(decoder.decode(chunk, { stream: true }))) {
        if (ev.error) throw new Error(ev.error);
        onProgress(ev.status ?? '', ev.completed ?? 0, ev.total ?? 0);
      }
    }
  }

  /** Model capabilities from /api/show (e.g. 'thinking'), cached per model. */
  async capabilities(model = this.model): Promise<string[]> {
    const cached = this.capabilityCache.get(model);
    if (cached) return cached;
    try {
      const res = await fetch(`${this.host}/api/show`, {
        method: 'POST', body: JSON.stringify({ model }), signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return [];
      const caps = ((await res.json()) as { capabilities?: string[] }).capabilities ?? [];
      this.capabilityCache.set(model, caps);
      return caps;
    } catch {
      return [];
    }
  }

  /** Ask Ollama to load the model into memory (no generation) so the first token comes faster. */
  async warmUp() {
    try {
      await fetch(`${this.host}/api/generate`, {
        method: 'POST',
        // While the user is still talking: keep it at least until the answer is done.
        body: JSON.stringify({ model: this.model, keep_alive: this.keepAlive === 0 ? '2m' : this.keepAlive }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch { /* best effort */ }
  }

  // ------------------------------------------------------------------ memory
  //
  // Ollama is a separate server process (the Ollama app, `ollama serve` or `ollama run` in a
  // terminal: all the same server on 127.0.0.1:11434). The model's weights live in THAT
  // process's RAM. Any client can ask the server to load or unload a model, so notalexa can
  // free the memory no matter who started Ollama.

  /** Models currently in memory (GET /api/ps). */
  async memory(): Promise<ModelMemory> {
    const systemRam = os.totalmem();
    try {
      const res = await fetch(`${this.host}/api/ps`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) return { running: true, models: [], systemRam };
      const body = (await res.json()) as { models?: any[] };
      const models: LoadedModel[] = (body.models ?? []).map((m) => {
        const exp = typeof m.expires_at === 'string' ? m.expires_at : null;
        // keep_alive -1 shows up as an expiry hundreds of years away.
        const never = !exp || new Date(exp).getFullYear() > 2200;
        return {
          name: String(m.name ?? m.model ?? 'unknown'),
          sizeBytes: Number(m.size) || 0,
          gpuBytes: Number(m.size_vram) || 0,
          expiresAt: never ? null : exp,
          parameterSize: m.details?.parameter_size,
          quantization: m.details?.quantization_level,
        };
      });
      return { running: true, models, systemRam };
    } catch {
      return { running: false, models: [], systemRam };
    }
  }

  /** Loads a model into RAM now (no text generated) and keeps it per the keep-alive setting. */
  async load(model = this.model): Promise<void> {
    if (!(await this.isRunning())) throw await this.diagnose();
    const res = await fetch(`${this.host}/api/generate`, {
      method: 'POST',
      body: JSON.stringify({ model, keep_alive: this.keepAlive === 0 ? '5m' : this.keepAlive }),
      signal: AbortSignal.timeout(120_000),
    });
    if (res.status === 404) throw new LLMError('ollama-model-missing', `Model "${model}" is not installed.`);
    if (!res.ok) throw new LLMError('llm-failed', `Ollama could not load ${model} (HTTP ${res.status}).`);
    await res.arrayBuffer();
  }

  /** Frees a model's RAM immediately (keep_alive: 0). Works however Ollama was started. */
  async unload(model: string): Promise<void> {
    const res = await fetch(`${this.host}/api/generate`, {
      method: 'POST',
      body: JSON.stringify({ model, keep_alive: 0 }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok && res.status !== 404) throw new LLMError('llm-failed', `Ollama could not unload ${model} (HTTP ${res.status}).`);
    await res.arrayBuffer();
    // Ollama frees the memory asynchronously: wait until /api/ps no longer lists it,
    // so the UI shows the real state (usually < 1 s).
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const { models } = await this.memory();
      if (!models.some((m) => m.name === model)) return;
      await new Promise((r) => setTimeout(r, 150));
    }
    log.warn('llm', `${model} still listed 10 s after unload`);
  }

  /** Unloads every model Ollama currently holds (including ones loaded by other apps). */
  async unloadAll(): Promise<number> {
    const { models } = await this.memory();
    await Promise.all(models.map((m) => this.unload(m.name)));
    return models.length;
  }

  private async diagnose(): Promise<LLMError> {
    if (!(await this.isRunning())) {
      const installed = this.appInstalled() || !!(await this.binary());
      return installed
        ? new LLMError('ollama-offline', 'Ollama is installed but not running.')
        : new LLMError('ollama-missing', 'Ollama is not installed.');
    }
    return new LLMError('llm-failed', 'The model failed to respond.');
  }

  /** Streams a chat completion. Calls onToken with visible text (reasoning blocks removed). */
  async chat(
    messages: ChatMessage[],
    onToken: (text: string) => void,
    opts: { signal?: AbortSignal; timeoutMs: number },
  ): Promise<string> {
    const timeout = AbortSignal.timeout(opts.timeoutMs);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    // Reasoning ("thinking") models: some builds ignore think:false and stream their reasoning
    // into the answer. Asking for think:true makes Ollama return the reasoning in a separate
    // `thinking` field, which notalexa never displays or speaks — only `content` is used.
    const caps = await this.capabilities();
    const thinking = caps.includes('thinking');
    let res: Response;
    try {
      res = await fetch(`${this.host}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          messages,
          stream: true,
          ...(thinking ? { think: true } : {}),
          keep_alive: this.keepAlive,
          options: { temperature: 0.6, num_ctx: 4096 },
        }),
        signal,
      });
    } catch (e: any) {
      if (opts.signal?.aborted) throw e;
      if (timeout.aborted) throw new LLMError('timeout', 'The model took too long to respond.');
      throw await this.diagnose();
    }

    if (!res.ok || !res.body) {
      const body = await res.text().catch(() => '');
      if (res.status === 404 || /not found/i.test(body)) {
        throw new LLMError('ollama-model-missing', `Model “${this.model}” is not installed in Ollama.`);
      }
      if (res.status === 400 && /think/i.test(body)) {
        log.warn('llm', 'This Ollama version does not support the "think" option; please update Ollama.');
      }
      throw new LLMError('llm-failed', `Ollama error ${res.status}: ${body.slice(0, 200)}`);
    }

    // Only message.content is read; message.thinking (reasoning) is deliberately ignored.
    const parser = new NDJSONParser<{ message?: { content?: string; thinking?: string }; done?: boolean; error?: string }>();
    // Capabilities unknown (older Ollama) → guard mode, so stray reasoning is never displayed or spoken.
    const think = new ThinkFilter(caps.length === 0 ? 600 : 0);
    const decoder = new TextDecoder();
    let full = '';
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        for (const ev of parser.push(decoder.decode(chunk, { stream: true }))) {
          if (ev.error) throw new LLMError('llm-failed', ev.error);
          // Reasoning removed (ThinkFilter), then emoji removed: never shown, spoken or saved.
          const piece = stripEmoji(think.feed(ev.message?.content ?? ''));
          if (piece) {
            // Drop leading whitespace before the first visible token.
            const visible = full ? piece : piece.replace(/^\s+/, '');
            if (visible) { full += visible; onToken(visible); }
          }
        }
      }
      const rest = stripEmoji(think.flush());
      if (rest) { full += rest; onToken(rest); }
    } catch (e: any) {
      if (opts.signal?.aborted) throw e;
      if (timeout.aborted) throw new LLMError('timeout', 'The model took too long to respond.');
      if (e instanceof LLMError) throw e;
      throw new LLMError('llm-failed', e?.message ?? 'Stream failed');
    }
    return full.trim();
  }
}

/** Settings value → Ollama keep_alive. */
export function keepAliveFor(v: KeepModelLoaded): string | number {
  return v === 'answer' ? 0 : v === 'forever' ? -1 : v;
}
