import { ChildProcess, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import { wavEnvelope } from '../../shared/wav';
import type { PlaybackEnvelope } from '../../shared/types';
import { log } from './util';

interface Item { file: string; session: number }

/**
 * Plays synthesized WAV files sequentially through macOS (afplay → Core Audio).
 * stop() kills the current clip immediately and drops the queue.
 *
 * Events:
 *   'start'    (session)            first clip of a run begins
 *   'clip'     (PlaybackEnvelope)   amplitude envelope for the clip now playing (drives the UI)
 *   'drained'  (session)            queue empty and nothing playing
 *   'error'    (Error)
 */
export class PlaybackService extends EventEmitter {
  volume = 0.9;
  private queue: Item[] = [];
  private current: { proc: ChildProcess; item: Item } | null = null;
  private clipId = 0;
  private playing = false;
  private generation = 0;   // bumped by stop(); work started before a stop is discarded
  private advancing = false; // guards against two clips starting while the next file is read

  get isPlaying() { return this.playing; }

  enqueue(file: string, session: number) {
    this.queue.push({ file, session });
    if (!this.current && !this.advancing) void this.next();
  }

  private async next(): Promise<void> {
    this.advancing = true;
    try {
      await this.advance();
    } finally {
      this.advancing = false;
    }
  }

  private async advance(): Promise<void> {
    const item = this.queue.shift();
    if (!item) {
      if (this.playing) {
        this.playing = false;
        this.emit('drained');
      }
      return;
    }
    const gen = this.generation;
    let bytes: Buffer;
    try {
      bytes = await fs.readFile(item.file);
      if (gen !== this.generation) {
        await fs.rm(item.file, { force: true }).catch(() => {});
        return;
      }
    } catch (e) {
      this.emit('error', e);
      return this.advance();
    }
    if (!this.playing) {
      this.playing = true;
      this.emit('start', item.session);
    }
    const envelope: PlaybackEnvelope = { id: ++this.clipId, frameMs: 33, levels: wavEnvelope(bytes, 33) };
    const proc = spawn('/usr/bin/afplay', ['-v', this.volume.toFixed(2), item.file], { stdio: 'ignore' });
    this.current = { proc, item };
    this.emit('clip', envelope);
    const finish = async (failed?: Error) => {
      if (this.current?.proc !== proc) return;
      this.current = null;
      await fs.rm(item.file, { force: true }).catch(() => {});
      if (failed) this.emit('error', failed);
      void this.next();
    };
    proc.on('error', (e) => finish(e));
    proc.on('exit', (code, signal) => {
      if (code !== 0 && signal == null) finish(new Error(`afplay exited with ${code}`));
      else finish();
    });
  }

  stop() {
    this.generation++;
    const dropped = this.queue.splice(0);
    for (const it of dropped) fs.rm(it.file, { force: true }).catch(() => {});
    if (this.current) {
      const { proc, item } = this.current;
      this.current = null;
      proc.kill('SIGKILL');
      fs.rm(item.file, { force: true }).catch(() => {});
    }
    if (this.playing) {
      this.playing = false;
      this.emit('drained');
    }
    if (dropped.length) log.info('playback', `stopped, dropped ${dropped.length} queued clip(s)`);
  }
}
