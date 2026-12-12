import { shell, systemPreferences } from 'electron';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Catalogs, DependencyCheck, DownloadProgress, Settings } from '../../shared/types';
import type { KeyboardService } from './keyboardService';
import type { LLMService } from './llmService';
import type { NativeHelper } from './nativeHelper';
import type { SpeechRecognitionService } from './speechRecognitionService';
import type { TTSService } from './ttsService';
import { errorMessage, log, paths, run } from './util';

const PRIVACY_URLS = {
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  inputMonitoring: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent',
  keyboard: 'x-apple.systempreferences:com.apple.Keyboard-Settings.extension',
};

/**
 * Setup checks shown in Settings → Setup, plus the actions that fix them
 * (permission prompts, model downloads, starting Ollama, installing Piper).
 */
export class DiagnosticsService extends EventEmitter {
  private downloads = new Map<string, DownloadProgress>();
  private settings!: Settings;

  constructor(
    private helper: NativeHelper,
    private keyboard: KeyboardService,
    private stt: SpeechRecognitionService,
    private llm: LLMService,
    private tts: TTSService,
  ) { super(); }

  apply(s: Settings) { this.settings = s; }

  async checks(): Promise<DependencyCheck[]> {
    const out: DependencyCheck[] = [];
    const s = this.settings;

    // Keyboard / helper
    if (!this.helper.available) {
      out.push({ id: 'helper', label: 'Native helper', state: 'error', detail: 'Not running — Fn push-to-talk unavailable. Use the toggle shortcut instead.' });
    } else if (this.helper.inputMonitoring !== 'granted') {
      out.push({
        id: 'input-monitoring', label: 'Input Monitoring', state: 'error',
        detail: `Needed to detect ${s.shortcuts.trigger.label} being held. Using ${s.shortcuts.toggleShortcut} (press to start / stop) until granted.`,
        action: { id: 'request-input-monitoring', label: 'Grant access' },
      });
    } else {
      out.push({ id: 'input-monitoring', label: 'Push-to-talk key', state: 'ok', detail: `Hold ${s.shortcuts.trigger.label} to talk.` });
    }
    out.push(this.keyboard.toggleShortcutError
      ? { id: 'toggle-shortcut', label: 'Toggle shortcut', state: 'warn', detail: this.keyboard.toggleShortcutError }
      : { id: 'toggle-shortcut', label: 'Toggle shortcut', state: 'ok', detail: `${s.shortcuts.toggleShortcut} starts and stops listening.` });

    // Microphone
    const mic = systemPreferences.getMediaAccessStatus('microphone');
    out.push(mic === 'granted'
      ? { id: 'microphone', label: 'Microphone', state: 'ok', detail: 'Access granted.' }
      : mic === 'not-determined'
        ? { id: 'microphone', label: 'Microphone', state: 'warn', detail: 'macOS will ask the first time you talk.', action: { id: 'request-microphone', label: 'Allow now' } }
        : { id: 'microphone', label: 'Microphone', state: 'error', detail: 'Access denied.', action: { id: 'open-microphone-privacy', label: 'Open Privacy Settings' } });

    // whisper.cpp
    const stt = await this.stt.status();
    if (!stt.binary) {
      out.push({ id: 'whisper', label: 'Speech recognition (whisper.cpp)', state: 'error', detail: 'Not installed. Run: brew install whisper-cpp', action: { id: 'open-docs-models', label: 'How to install' } });
    } else if (!stt.modelInstalled) {
      out.push({ id: 'whisper', label: 'Speech recognition (whisper.cpp)', state: 'error', detail: `Model “${s.ai.whisperModel}” not downloaded.`, action: { id: 'download-whisper', label: 'Download' } });
    } else {
      out.push({ id: 'whisper', label: 'Speech recognition (whisper.cpp)', state: 'ok', detail: `${s.ai.whisperModel} · ${path.basename(stt.binary)}` });
    }

    // Ollama
    const running = await this.llm.isRunning();
    if (!running) {
      const installed = this.llm.appInstalled() || !!(await this.llm.binary());
      out.push(installed
        ? { id: 'ollama', label: 'Language model (Ollama)', state: 'error', detail: 'Ollama is installed but not running.', action: { id: 'start-ollama', label: 'Start Ollama' } }
        : { id: 'ollama', label: 'Language model (Ollama)', state: 'error', detail: 'Ollama is not installed (free, local).', action: { id: 'open-ollama-download', label: 'Get Ollama' } });
    } else {
      let models: string[] = [];
      try { models = await this.llm.listModels(); } catch (e) { log.warn('diagnostics', errorMessage(e)); }
      const want = s.ai.ollamaModel.includes(':') ? s.ai.ollamaModel : `${s.ai.ollamaModel}:latest`;
      const has = models.some((m) => m === want || m === s.ai.ollamaModel);
      out.push(has
        ? { id: 'ollama', label: 'Language model (Ollama)', state: 'ok', detail: `${s.ai.ollamaModel} · Ollama ${await this.llm.version()}` }
        : { id: 'ollama', label: 'Language model (Ollama)', state: 'error', detail: `Model “${s.ai.ollamaModel}” is not installed.`, action: { id: 'pull-ollama', label: 'Download' } });
    }

    // TTS
    if (!s.voice.enabled) {
      out.push({ id: 'tts', label: 'Voice (TTS)', state: 'ok', detail: 'Voice replies are turned off.' });
    } else if (s.voice.engine === 'system') {
      out.push({ id: 'tts', label: 'Voice (macOS system voice)', state: 'ok', detail: s.voice.systemVoice || 'System default voice' });
    } else {
      const bin = await this.tts.piper.binary();
      const voiceOk = existsSync(this.tts.piper.modelPath());
      if (!bin) out.push({ id: 'tts', label: 'Voice (Piper)', state: 'warn', detail: 'Piper not installed — using the macOS voice for now.', action: { id: 'install-piper', label: 'Install Piper' } });
      else if (!voiceOk) out.push({ id: 'tts', label: 'Voice (Piper)', state: 'warn', detail: `Voice “${s.voice.piperVoice}” not downloaded — using the macOS voice for now.`, action: { id: 'download-piper', label: 'Download voice' } });
      else out.push({ id: 'tts', label: 'Voice (Piper)', state: 'ok', detail: s.voice.piperVoice });
    }
    return out;
  }

  async catalogs(): Promise<Catalogs> {
    return {
      whisper: await this.stt.catalog(),
      ollama: await this.llm.catalog(),
      piper: await this.tts.piperCatalog(),
      systemVoices: await this.tts.system.voices(),
    };
  }

  private progress(p: DownloadProgress) {
    this.downloads.set(p.id, p);
    this.emit('progress', p);
    if (p.done) {
      this.downloads.delete(p.id);
      this.emit('changed');
    }
  }

  async download(kind: 'whisper' | 'ollama' | 'piper', id: string): Promise<{ ok: boolean; message?: string }> {
    const key = `${kind}:${id}`;
    if (this.downloads.has(key)) return { ok: false, message: 'Already downloading' };
    this.progress({ id: key, received: 0, total: 0, status: 'Starting…', done: false });
    try {
      if (kind === 'whisper') {
        await this.stt.downloadModel(id, (r, t) => this.progress({ id: key, received: r, total: t, status: 'Downloading', done: false }));
      } else if (kind === 'piper') {
        await this.tts.piper.download(id, (r, t) => this.progress({ id: key, received: r, total: t, status: 'Downloading', done: false }));
      } else {
        if (!(await this.llm.isRunning())) throw new Error('Start Ollama first.');
        await this.llm.pull(id, (status, c, t) => this.progress({ id: key, received: c, total: t, status, done: false }));
      }
      this.progress({ id: key, received: 1, total: 1, status: 'Installed', done: true });
      return { ok: true };
    } catch (e) {
      const message = errorMessage(e);
      this.progress({ id: key, received: 0, total: 0, status: 'Failed', done: true, error: message });
      return { ok: false, message };
    }
  }

  async run(actionId: string): Promise<{ ok: boolean; message?: string }> {
    const s = this.settings;
    switch (actionId) {
      case 'request-input-monitoring':
        this.keyboard.requestPermission();
        await shell.openExternal(PRIVACY_URLS.inputMonitoring);
        return { ok: true, message: 'Enable notalexa (or your terminal, in development) under Input Monitoring.' };
      case 'open-input-monitoring':
        await shell.openExternal(PRIVACY_URLS.inputMonitoring);
        return { ok: true };
      case 'request-microphone': {
        const ok = await systemPreferences.askForMediaAccess('microphone');
        this.emit('changed');
        return { ok };
      }
      case 'open-microphone-privacy':
        await shell.openExternal(PRIVACY_URLS.microphone);
        return { ok: true };
      case 'open-keyboard-settings':
        await shell.openExternal(PRIVACY_URLS.keyboard);
        return { ok: true };
      case 'start-ollama': {
        const ok = await this.llm.start();
        this.emit('changed');
        return ok ? { ok } : { ok, message: 'Could not start Ollama. Open the Ollama app manually.' };
      }
      case 'open-ollama-download':
        await shell.openExternal('https://ollama.com/download/mac');
        return { ok: true };
      case 'open-docs-models':
        await shell.openExternal('https://github.com/CODERNSINGH/notalexa/blob/main/docs/MODELS.md');
        return { ok: true };
      case 'download-whisper':
        return this.download('whisper', s.ai.whisperModel);
      case 'pull-ollama':
        return this.download('ollama', s.ai.ollamaModel);
      case 'download-piper':
        return this.download('piper', s.voice.piperVoice);
      case 'install-piper':
        return this.installPiper();
      default:
        return { ok: false, message: 'Unknown action' };
    }
  }

  /** Creates a private Python venv and installs the open-source piper-tts package into it. */
  private async installPiper(): Promise<{ ok: boolean; message?: string }> {
    const key = 'piper:install';
    if (this.downloads.has(key)) return { ok: false, message: 'Already installing' };
    const python = '/usr/bin/python3';
    if (!existsSync(python)) return { ok: false, message: 'python3 not found. Install Xcode Command Line Tools: xcode-select --install' };
    try {
      this.progress({ id: key, received: 0, total: 3, status: 'Creating Python environment…', done: false });
      let r = await run(python, ['-m', 'venv', paths.piperVenv], { timeoutMs: 120_000 });
      if (r.code !== 0) throw new Error(r.stderr.trim().split('\n').pop());
      this.progress({ id: key, received: 1, total: 3, status: 'Installing piper-tts…', done: false });
      r = await run(path.join(paths.piperVenv, 'bin', 'pip'), ['install', '--disable-pip-version-check', '-q', 'piper-tts'], { timeoutMs: 600_000 });
      if (r.code !== 0) throw new Error(r.stderr.trim().split('\n').pop());
      this.progress({ id: key, received: 2, total: 3, status: 'Downloading voice…', done: false });
      if (!existsSync(this.tts.piper.modelPath())) {
        const res = await this.download('piper', this.settings.voice.piperVoice);
        if (!res.ok) throw new Error(res.message);
      }
      this.tts.piper.reset();
      this.progress({ id: key, received: 3, total: 3, status: 'Installed', done: true });
      return { ok: true };
    } catch (e) {
      const message = errorMessage(e);
      this.progress({ id: key, received: 0, total: 0, status: 'Failed', done: true, error: message });
      return { ok: false, message };
    }
  }
}
