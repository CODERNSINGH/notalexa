// IPC contract. Every channel the renderer can reach is listed here; the preload exposes
// exactly these and the main process validates every payload.

import type {
  AssistantState, Catalogs, DependencyCheck, DownloadProgress, ModelMemory, NotchGeometry, PlaybackEnvelope, Settings,
} from './types';
import type { Conversation, ConversationSummary } from './history';

export const IPC = {
  // main → renderer (events)
  state: 'assistant:state',
  geometry: 'notch:geometry',
  captureStart: 'capture:start',
  captureStop: 'capture:stop',
  captureCancel: 'capture:cancel',
  playbackEnvelope: 'playback:envelope',
  settingsChanged: 'settings:changed',
  downloadProgress: 'download:progress',
  diagnosticsChanged: 'diagnostics:changed',
  settingsNavigate: 'settings:navigate',

  // renderer → main (invoke)
  getState: 'assistant:getState',
  getGeometry: 'notch:getGeometry',
  captureAudio: 'capture:audio',
  captureError: 'capture:error',
  captureStarted: 'capture:started',
  dismiss: 'assistant:dismiss',
  stopSpeaking: 'assistant:stopSpeaking',
  setMouseCapture: 'notch:setMouseCapture',
  collapsed: 'notch:collapsed',
  getSettings: 'settings:get',
  updateSettings: 'settings:update',
  getDiagnostics: 'diagnostics:get',
  runAction: 'diagnostics:action',
  getCatalogs: 'catalogs:get',
  download: 'download:start',
  deleteAudio: 'privacy:deleteAudio',
  testVoice: 'voice:test',
  historyList: 'history:list',
  historyGet: 'history:get',
  historyDelete: 'history:delete',
  historyClear: 'history:clear',
  historyNew: 'history:new',
  historyChanged: 'history:changed',
  modelMemory: 'model:memory',
  loadModel: 'model:load',
  unloadModel: 'model:unload',
  openExternal: 'shell:openExternal',
  openSettings: 'app:openSettings',
} as const;

export interface CaptureStartPayload {
  sessionId: number;
  deviceId: string;
  sensitivity: number;
  smoothing: number;
  maxSeconds: number;
}

export interface CapturedAudio {
  sessionId: number;
  wav: Uint8Array;
  durationMs: number;
  peak: number;
}

export type CaptureErrorCode = 'mic-denied' | 'mic-unavailable' | 'internal';

/** API exposed to renderers on window.notalexa */
export interface NotalexaAPI {
  platform: string;
  // notch
  getState(): Promise<AssistantState>;
  getGeometry(): Promise<NotchGeometry | null>;
  onState(cb: (s: AssistantState) => void): () => void;
  onGeometry(cb: (g: NotchGeometry) => void): () => void;
  onCaptureStart(cb: (p: CaptureStartPayload) => void): () => void;
  onCaptureStop(cb: (p: { sessionId: number }) => void): () => void;
  onCaptureCancel(cb: (p: { sessionId: number }) => void): () => void;
  onPlaybackEnvelope(cb: (e: PlaybackEnvelope) => void): () => void;
  captureStarted(sessionId: number): void;
  sendAudio(a: CapturedAudio): Promise<void>;
  captureError(sessionId: number, code: CaptureErrorCode, message: string): void;
  dismiss(): void;
  stopSpeaking(): void;
  setMouseCapture(capture: boolean): void;
  collapsed(sessionId: number): void;
  // settings
  getSettings(): Promise<Settings>;
  updateSettings(patch: unknown): Promise<Settings>;
  onSettings(cb: (s: Settings) => void): () => void;
  getDiagnostics(): Promise<DependencyCheck[]>;
  onDiagnostics(cb: (d: DependencyCheck[]) => void): () => void;
  runAction(id: string): Promise<{ ok: boolean; message?: string }>;
  getCatalogs(): Promise<Catalogs>;
  download(kind: 'whisper' | 'ollama' | 'piper', id: string): Promise<{ ok: boolean; message?: string }>;
  onDownloadProgress(cb: (p: DownloadProgress) => void): () => void;
  // conversation history (Settings → History)
  listConversations(query?: string): Promise<ConversationSummary[]>;
  getConversation(id: string): Promise<Conversation | null>;
  deleteConversation(id: string): Promise<boolean>;
  clearConversations(): Promise<number>;
  newConversation(): Promise<void>;
  onHistoryChanged(cb: () => void): () => void;
  deleteAudio(): Promise<{ removed: number }>;
  testVoice(): Promise<{ ok: boolean; message?: string }>;
  /** What Ollama currently holds in RAM. */
  getModelMemory(): Promise<ModelMemory>;
  /** Load a model into RAM now (default: the selected model). */
  loadModel(name?: string): Promise<{ ok: boolean; message?: string }>;
  /** Free a model's RAM now; '*' = every loaded model. */
  unloadModel(name: string): Promise<{ ok: boolean; message?: string; count?: number }>;
  openExternal(url: string): Promise<void>;
  openSettings(tab?: string): void;
  onNavigate(cb: (tab: string) => void): () => void;
}
