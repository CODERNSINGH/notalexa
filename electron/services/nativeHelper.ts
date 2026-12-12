import { app } from 'electron';
import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ScreenDescriptor } from '../../shared/geometry';
import { log } from './util';

/** Where the user is working: centre of the frontmost window (source 1) or the mouse (source 0). */
export interface FocusPoint { x: number; y: number; source: 0 | 1 }

export type HelperEvent =
  | { type: 'ready'; version: number; inputMonitoring: 'granted' | 'denied' }
  | { type: 'permission'; inputMonitoring: 'granted' | 'denied' }
  | { type: 'screens'; screens: Array<ScreenDescriptor & { name: string; scale: number; safeAreaTop: number }> }
  | { type: 'key'; event: 'pttDown' | 'pttUp' | 'pttCancel' | 'chord' | 'escape'; focus?: FocusPoint }
  | { type: 'focus'; focus: FocusPoint }
  | { type: 'configured' }
  | { type: 'pong' }
  | { type: 'error'; message: string };

/**
 * Owns the Swift helper process (electron/native/macOSHelper). Restarts it if it crashes,
 * with backoff, and gives up after repeated failures so we never spin.
 */
export class NativeHelper extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buf = '';
  private restarts = 0;
  private stopping = false;
  available = false;
  inputMonitoring: 'granted' | 'denied' | 'unknown' = 'unknown';
  screens: Extract<HelperEvent, { type: 'screens' }>['screens'] = [];

  static binaryPath(): string {
    return app.isPackaged
      ? path.join(process.resourcesPath, 'native', 'notalexa-helper')
      : path.join(app.getAppPath(), 'build', 'native', 'notalexa-helper');
  }

  start(): boolean {
    const bin = NativeHelper.binaryPath();
    if (!existsSync(bin)) {
      log.warn('helper', `native helper not found at ${bin} — run "npm run build:helper". Falling back to Electron shortcuts.`);
      this.available = false;
      return false;
    }
    this.stopping = false;
    const proc = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = proc;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => this.onData(chunk));
    proc.stderr.on('data', (d) => log.warn('helper', String(d).trim()));
    proc.on('error', (err) => {
      log.error('helper', 'failed to start:', err.message);
      this.available = false;
      this.emit('unavailable');
    });
    proc.on('exit', (code, signal) => {
      this.proc = null;
      this.available = false;
      if (this.stopping) return;
      log.warn('helper', `exited (code=${code} signal=${signal})`);
      this.emit('unavailable');
      if (this.restarts < 5) {
        const delay = 500 * 2 ** this.restarts++;
        setTimeout(() => { if (!this.stopping) this.start(); }, delay).unref();
      }
    });
    this.available = true;
    return true;
  }

  private onData(chunk: string) {
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) !== -1) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (!line) continue;
      let ev: HelperEvent;
      try { ev = JSON.parse(line); } catch { continue; }
      if (ev.type === 'ready') {
        this.restarts = 0;
        this.inputMonitoring = ev.inputMonitoring;
      }
      if (ev.type === 'permission') this.inputMonitoring = ev.inputMonitoring;
      if (ev.type === 'screens') this.screens = ev.screens;
      this.emit('event', ev);
      this.emit(ev.type, ev);
    }
  }

  /** Resolves once the helper has reported its permission state (or after `ms`). */
  whenReady(ms = 2000): Promise<void> {
    if (!this.available || this.inputMonitoring !== 'unknown') return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(t); this.off('ready', done); this.off('permission', done); resolve(); };
      const t = setTimeout(done, ms);
      this.once('ready', done);
      this.once('permission', done);
    });
  }

  /** Asks the helper where the user is working. Resolves null if it doesn't answer quickly. */
  focus(timeoutMs = 120): Promise<FocusPoint | null> {
    if (!this.send({ cmd: 'focus' })) return Promise.resolve(null);
    return new Promise((resolve) => {
      const done = (ev?: Extract<HelperEvent, { type: 'focus' }>) => { clearTimeout(t); this.off('focus', done); resolve(ev?.focus ?? null); };
      const t = setTimeout(() => done(), timeoutMs);
      this.once('focus', done);
    });
  }

  send(cmd: Record<string, unknown>) {
    if (!this.proc || !this.proc.stdin.writable) return false;
    this.proc.stdin.write(JSON.stringify(cmd) + '\n');
    return true;
  }

  stop() {
    this.stopping = true;
    if (this.proc) {
      this.send({ cmd: 'quit' });
      const p = this.proc;
      setTimeout(() => p.kill('SIGTERM'), 300).unref();
    }
  }
}
