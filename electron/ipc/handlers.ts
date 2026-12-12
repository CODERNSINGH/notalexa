import { BrowserWindow, ipcMain, IpcMainEvent, IpcMainInvokeEvent, shell } from 'electron';
import { IPC } from '../../shared/ipc';
import type { NotchGeometry } from '../../shared/types';
import type { AssistantController } from '../assistantController';
import type { AudioService } from '../services/audioService';
import type { DiagnosticsService } from '../services/diagnosticsService';
import type { SettingsService } from '../services/settingsService';
import type { TTSService } from '../services/ttsService';
import type { LLMService } from '../services/llmService';
import type { HistoryService } from '../services/historyService';
import { CONVERSATION_ID } from '../../shared/history';
import type { PlaybackService } from '../services/playbackService';
import { DEV_SERVER_URL } from '../windows/common';
import { errorMessage } from '../services/util';

interface Deps {
  controller: AssistantController;
  settings: SettingsService;
  diagnostics: DiagnosticsService;
  audio: AudioService;
  tts: TTSService;
  playback: PlaybackService;
  llm: LLMService;
  history: HistoryService;
  /** Called after a load/unload so the menu bar can refresh its memory line. */
  onModelMemoryChanged: () => void;
  notchWindow: () => BrowserWindow | null;
  openSettings: (tab?: string) => void;
  setMouseCapture: (capture: boolean) => void;
  getGeometry: () => NotchGeometry | null;
}

const isInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isStr = (v: unknown, max = 256): v is string => typeof v === 'string' && v.length <= max;

/**
 * Every IPC entry point. Each handler checks:
 *   1. the sender is one of our own pages (not a navigated/foreign frame), and
 *   2. the payload has the expected shape.
 * Notch-only channels additionally require the sender to be the notch window.
 */
export function registerIpc(d: Deps) {
  const trusted = (e: IpcMainEvent | IpcMainInvokeEvent) => {
    const url = e.senderFrame?.url ?? '';
    return (DEV_SERVER_URL ? url.startsWith(DEV_SERVER_URL) : false) || url.startsWith('file://');
  };
  const fromNotch = (e: IpcMainEvent | IpcMainInvokeEvent) => trusted(e) && d.notchWindow()?.webContents.id === e.sender.id;

  const handle = (channel: string, fn: (e: IpcMainInvokeEvent, ...args: any[]) => any, notchOnly = false) =>
    ipcMain.handle(channel, async (e, ...args) => {
      if (!(notchOnly ? fromNotch(e) : trusted(e))) throw new Error('Untrusted sender');
      return fn(e, ...args);
    });
  const on = (channel: string, fn: (e: IpcMainEvent, ...args: any[]) => void, notchOnly = false) =>
    ipcMain.on(channel, (e, ...args) => {
      if (!(notchOnly ? fromNotch(e) : trusted(e))) return;
      fn(e, ...args);
    });

  // ---- notch
  handle(IPC.getState, () => d.controller.state);
  handle(IPC.getGeometry, () => d.getGeometry());
  handle(IPC.captureAudio, (_e, payload: unknown) => {
    const p = payload as { sessionId?: unknown; wav?: unknown; durationMs?: unknown };
    if (!p || !isInt(p.sessionId) || !(p.wav instanceof Uint8Array) || typeof p.durationMs !== 'number') {
      throw new Error('Invalid audio payload');
    }
    d.controller.receiveAudio(p.sessionId, p.wav, p.durationMs);
  }, true);
  on(IPC.captureStarted, (_e, sessionId: unknown) => { if (isInt(sessionId)) d.controller.captureStarted(sessionId); }, true);
  on(IPC.captureError, (_e, sessionId: unknown, code: unknown, message: unknown) => {
    if (!isInt(sessionId) || !['mic-denied', 'mic-unavailable', 'internal'].includes(code as string)) return;
    d.controller.captureError(sessionId, code as any, isStr(message, 500) ? message : '');
  }, true);
  on(IPC.dismiss, () => d.controller.dismiss());
  on(IPC.stopSpeaking, () => d.controller.stopSpeaking());
  on(IPC.setMouseCapture, (_e, capture: unknown) => d.setMouseCapture(capture === true), true);
  on(IPC.collapsed, (_e, sessionId: unknown) => { if (isInt(sessionId)) d.controller.collapsed(sessionId); }, true);
  on(IPC.openSettings, (_e, tab: unknown) => d.openSettings(isStr(tab, 32) ? tab : undefined));

  // ---- settings
  handle(IPC.getSettings, () => d.settings.get());
  handle(IPC.updateSettings, (_e, patch: unknown) => {
    if (!patch || typeof patch !== 'object') throw new Error('Invalid settings patch');
    return d.settings.update(patch);
  });
  handle(IPC.getDiagnostics, () => d.diagnostics.checks());
  handle(IPC.runAction, (_e, id: unknown) => {
    if (!isStr(id, 64)) throw new Error('Invalid action');
    return d.diagnostics.run(id);
  });
  handle(IPC.getCatalogs, () => d.diagnostics.catalogs());
  handle(IPC.download, (_e, kind: unknown, id: unknown) => {
    if (!['whisper', 'ollama', 'piper'].includes(kind as string) || !isStr(id, 128) || !/^[A-Za-z0-9._:\-/]+$/.test(id)) {
      throw new Error('Invalid download request');
    }
    return d.diagnostics.download(kind as any, id);
  });
  // ---- conversation history
  const convId = (v: unknown): v is string => isStr(v, 64) && CONVERSATION_ID.test(v);
  handle(IPC.historyList, (_e, query: unknown) => d.history.list(isStr(query, 200) ? query : ''));
  handle(IPC.historyGet, (_e, id: unknown) => (convId(id) ? d.history.get(id) : null));
  handle(IPC.historyDelete, (_e, id: unknown) => {
    if (!convId(id)) throw new Error('Invalid conversation id');
    return d.history.delete(id);
  });
  handle(IPC.historyClear, () => d.history.clear());
  handle(IPC.historyNew, () => d.controller.newConversation());
  handle(IPC.deleteAudio, async () => ({ removed: await d.audio.deleteAll() }));
  handle(IPC.testVoice, async () => {
    try {
      const file = await d.tts.synthesize('Hi, I am notalexa. Hold the key, speak, and let go.');
      if (file) d.playback.enqueue(file, -1);
      return { ok: true };
    } catch (e) {
      return { ok: false, message: errorMessage(e) };
    }
  });
  // ---- model memory (Ollama load / unload)
  const modelName = (v: unknown): v is string => isStr(v, 128) && /^[A-Za-z0-9._:\-/]+$/.test(v);
  handle(IPC.modelMemory, () => d.llm.memory());
  handle(IPC.loadModel, async (_e, name: unknown) => {
    if (name !== undefined && !modelName(name)) throw new Error('Invalid model name');
    try {
      await d.llm.load((name as string | undefined) ?? d.llm.model);
      return { ok: true };
    } catch (e) {
      return { ok: false, message: errorMessage(e) };
    } finally { d.onModelMemoryChanged(); }
  });
  handle(IPC.unloadModel, async (_e, name: unknown) => {
    if (name !== '*' && !modelName(name)) throw new Error('Invalid model name');
    try {
      if (name === '*') return { ok: true, count: await d.llm.unloadAll() };
      await d.llm.unload(name as string);
      return { ok: true, count: 1 };
    } catch (e) {
      return { ok: false, message: errorMessage(e) };
    } finally { d.onModelMemoryChanged(); }
  });

  handle(IPC.openExternal, async (_e, url: unknown) => {
    // Only well-known documentation / download sites.
    if (!isStr(url, 300)) return;
    const u = new URL(url);
    const allowed = ['ollama.com', 'github.com', 'huggingface.co', 'brew.sh'];
    if (u.protocol === 'https:' && allowed.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) {
      await shell.openExternal(u.toString());
    }
  });
}
