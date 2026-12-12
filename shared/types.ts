// Types shared by the Electron main process, preload and renderer.
// Keep this file free of Node/Electron/DOM imports.

export type AssistantPhase =
  | 'idle'          // nothing on screen
  | 'listening'     // trigger held, microphone recording
  | 'transcribing'  // whisper.cpp running
  | 'thinking'      // waiting for the first LLM token
  | 'answering'     // LLM streaming and/or voice playing
  | 'done'          // answer complete, waiting for auto-collapse / dismissal
  | 'error'         // something failed — message shown in the notch
  | 'closing';      // collapse animation running

export type ErrorCode =
  | 'mic-denied'
  | 'mic-unavailable'
  | 'too-short'
  | 'empty-transcript'
  | 'whisper-missing'
  | 'whisper-model-missing'
  | 'transcription-failed'
  | 'ollama-missing'
  | 'ollama-offline'
  | 'ollama-model-missing'
  | 'llm-failed'
  | 'tts-unavailable'
  | 'playback-failed'
  | 'timeout'
  | 'internal';

export interface AssistantError {
  code: ErrorCode;
  message: string;
  hint?: string;
  /** When set, the notch shows a small "Fix" button that opens Settings → Setup. */
  fixable?: boolean;
}

export interface AssistantState {
  phase: AssistantPhase;
  sessionId: number;
  transcript: string;
  response: string;
  llmDone: boolean;
  speaking: boolean;
  error: AssistantError | null;
  /** Short status line, e.g. "Transcribing…" */
  status: string;
}

export const initialAssistantState: AssistantState = {
  phase: 'idle',
  sessionId: 0,
  transcript: '',
  response: '',
  llmDone: false,
  speaking: false,
  error: null,
  status: '',
};

// ---------------------------------------------------------------- Settings

export type TriggerKind = 'fn' | 'modifier' | 'combo';

export interface TriggerConfig {
  kind: TriggerKind;
  /** macOS virtual key code (kVK_*) — for 'modifier' and 'combo'. */
  keyCode: number;
  /** For 'combo' only. */
  modifiers: Array<'cmd' | 'opt' | 'ctrl' | 'shift'>;
  /** Human label shown in the UI. */
  label: string;
}

export type ResponseLength = 'brief' | 'balanced' | 'detailed';
export type TTSEngineId = 'piper' | 'system';

export type KeepModelLoaded = 'answer' | '5m' | '30m' | 'forever';

/** A model currently held in memory by the Ollama server (from GET /api/ps). */
export interface LoadedModel {
  name: string;
  /** Total memory used by the model, bytes. */
  sizeBytes: number;
  /** Part of it on the GPU (on Apple Silicon this is the same unified RAM). */
  gpuBytes: number;
  /** ISO time when Ollama will unload it automatically; null = never. */
  expiresAt: string | null;
  parameterSize?: string;
  quantization?: string;
}

export interface ModelMemory {
  /** Is the Ollama server reachable? */
  running: boolean;
  models: LoadedModel[];
  /** Total RAM of this Mac, bytes. */
  systemRam: number;
}

export interface Settings {
  general: {
    launchAtLogin: boolean;
    startMinimized: boolean;
    animations: boolean;
    /**
     * Which display hosts the notch UI.
     * active = the screen of the window you're working in (default), cursor = the screen with the pointer,
     * notch = always the built-in display, primary = the main display.
     */
    display: 'active' | 'cursor' | 'notch' | 'primary';
  };
  shortcuts: {
    trigger: TriggerConfig;
    /** Electron accelerator for press-to-start / press-to-stop (works without the native helper). */
    toggleShortcut: string;
    /** Electron accelerator that stops voice playback. Empty = disabled. */
    stopSpeakingShortcut: string;
  };
  ai: {
    ollamaHost: string;
    ollamaModel: string;
    whisperModel: string;
    whisperLanguage: string; // 'auto' or ISO code
    responseLength: ResponseLength;
    rememberConversation: boolean;
    /**
     * How long Ollama keeps the model in RAM after an answer.
     * 'answer' = unload right after each answer (least RAM, slower next answer),
     * '5m' / '30m' = keep it warm for a while, 'forever' = never unload automatically.
     */
    keepModelLoaded: KeepModelLoaded;
  };
  voice: {
    enabled: boolean;
    engine: TTSEngineId;
    piperVoice: string;
    systemVoice: string;
    /** 0.5 – 2.0, 1 = normal */
    speed: number;
    /** 0 – 1 */
    volume: number;
  };
  audio: {
    microphoneId: string; // '' = system default
    /** Visual gain applied to mic levels (0.5 – 3). */
    sensitivity: number;
    /** 0 (snappy) – 0.95 (very smooth) */
    smoothing: number;
  };
  interaction: {
    haptics: boolean;
    autoCollapse: boolean;
    /** Seconds to keep the answer on screen after it finishes. */
    collapseDelay: number;
    /** Max seconds for any single stage (recording, transcription, generation). */
    timeout: number;
    allowInterruption: boolean;
  };
  privacy: {
    localOnly: boolean;
    keepRecordings: boolean;
  };
  history: {
    /** Save conversations to disk (Settings → History). Off = sessions still work, in RAM only. */
    save: boolean;
    /** Idle minutes after which the next question starts a new conversation. */
    newChatAfterMin: 5 | 10 | 15 | 30 | 60;
    /** Delete conversations older than this many days. 0 = keep forever. */
    keepDays: 0 | 7 | 30 | 90;
  };
  paths: {
    whisperBinary: string; // '' = auto-detect
    piperBinary: string;   // '' = auto-detect
  };
}

export const DEFAULT_SETTINGS: Settings = {
  general: { launchAtLogin: false, startMinimized: true, animations: true, display: 'active' },
  shortcuts: {
    trigger: { kind: 'fn', keyCode: 63, modifiers: [], label: 'fn (Globe)' },
    toggleShortcut: 'Control+Option+Space',
    stopSpeakingShortcut: '',
  },
  ai: {
    ollamaHost: 'http://127.0.0.1:11434',
    ollamaModel: 'qwen3:4b-instruct',
    whisperModel: 'base.en',
    whisperLanguage: 'en',
    responseLength: 'brief',
    rememberConversation: true,
    keepModelLoaded: '30m',
  },
  voice: {
    enabled: true,
    engine: 'piper',
    piperVoice: 'en_US-lessac-medium',
    systemVoice: '',
    speed: 1,
    volume: 0.9,
  },
  audio: { microphoneId: '', sensitivity: 1.4, smoothing: 0.6 },
  interaction: {
    haptics: true,
    autoCollapse: true,
    collapseDelay: 8,
    timeout: 60,
    allowInterruption: true,
  },
  privacy: { localOnly: true, keepRecordings: false },
  history: { save: true, newChatAfterMin: 10, keepDays: 0 },
  paths: { whisperBinary: '', piperBinary: '' },
};

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? (T[K] extends unknown[] ? T[K] : DeepPartial<T[K]>) : T[K] };

// ---------------------------------------------------------------- Diagnostics

export type CheckState = 'ok' | 'warn' | 'error' | 'pending';

export interface DependencyCheck {
  id: string;
  label: string;
  state: CheckState;
  detail: string;
  action?: { id: string; label: string };
}

export interface DownloadProgress {
  id: string;        // e.g. 'whisper:base.en', 'ollama:qwen3:4b', 'piper:en_US-lessac-medium'
  received: number;
  total: number;
  status: string;
  done: boolean;
  error?: string;
}

export interface CatalogEntry {
  id: string;
  label: string;
  sizeMB: number;
  installed: boolean;
  note?: string;
}

export interface Catalogs {
  whisper: CatalogEntry[];
  ollama: CatalogEntry[];
  piper: CatalogEntry[];
  systemVoices: string[];
}

export interface NotchGeometry {
  /** Window bounds in Electron (top-left origin) points. */
  window: { x: number; y: number; width: number; height: number };
  /** The hardware notch (or virtual notch) relative to the window. */
  notch: { x: number; width: number; height: number };
  hasHardwareNotch: boolean;
}

/** Speech playback envelope so the UI can animate to the real voice signal. */
export interface PlaybackEnvelope {
  id: number;
  frameMs: number;
  levels: number[]; // 0..1
}
