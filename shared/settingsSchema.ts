// Settings validation. Every value that crosses IPC or is read from disk passes through here,
// so a malformed settings.json or a compromised renderer cannot inject unexpected values.

import { DEFAULT_SETTINGS, DeepPartial, Settings, TriggerConfig } from './types';
import { stripEmoji } from './text';

const clamp = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.min(max, Math.max(min, n));
};
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const str = (v: unknown, fallback: string, max = 256): string =>
  typeof v === 'string' && v.length <= max ? v : fallback;
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T =>
  (options as readonly unknown[]).includes(v) ? (v as T) : fallback;

/** Model / voice identifiers: letters, digits and a few separators only (no paths). */
export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:\-/]{0,127}$/;
const safeId = (v: unknown, fallback: string): string =>
  typeof v === 'string' && SAFE_ID.test(v) && !v.includes('..') ? v : fallback;

/** Electron accelerator: modifier/key names joined by '+'. */
const ACCEL = /^([A-Za-z0-9]+\+)*[A-Za-z0-9]+$/;
const accelerator = (v: unknown, fallback: string): string =>
  v === '' ? '' : typeof v === 'string' && v.length < 64 && ACCEL.test(v) ? v : fallback;

export function isLoopbackUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === 'http:' || u.protocol === 'https:') &&
      ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(u.hostname);
  } catch {
    return false;
  }
}

function trigger(v: unknown, fallback: TriggerConfig): TriggerConfig {
  if (!v || typeof v !== 'object') return fallback;
  const t = v as Partial<TriggerConfig>;
  const kind = oneOf(t.kind, ['fn', 'modifier', 'combo'] as const, fallback.kind);
  const modifiers = Array.isArray(t.modifiers)
    ? t.modifiers.filter((m): m is 'cmd' | 'opt' | 'ctrl' | 'shift' => ['cmd', 'opt', 'ctrl', 'shift'].includes(m as string))
    : [];
  const keyCode = Math.round(clamp(t.keyCode, 0, 255, fallback.keyCode));
  if (kind === 'modifier' && ![54, 60, 61, 62].includes(keyCode)) return fallback;
  if (kind === 'combo' && modifiers.length === 0) return fallback;
  return {
    kind,
    keyCode: kind === 'fn' ? 63 : keyCode,
    modifiers: kind === 'combo' ? Array.from(new Set(modifiers)) : [],
    // Labels saved by older versions contained an emoji (the globe symbol); the app shows none.
    label: kind === 'fn' ? 'fn (Globe)' : stripEmoji(str(t.label, fallback.label, 48)).trim() || fallback.label,
  };
}

export function sanitizeSettings(input: unknown, base: Settings = DEFAULT_SETTINGS): Settings {
  const i = (input && typeof input === 'object' ? input : {}) as DeepPartial<Settings>;
  const d = base;
  const g = i.general ?? {}, sc = i.shortcuts ?? {}, ai = i.ai ?? {}, vo = i.voice ?? {},
    au = i.audio ?? {}, ix = i.interaction ?? {}, pr = i.privacy ?? {}, pa = i.paths ?? {}, hi = i.history ?? {};
  const oneOfNum = <T extends number>(v: unknown, options: readonly T[], fallback: T): T =>
    (options as readonly unknown[]).includes(v) ? (v as T) : fallback;

  const localOnly = bool(pr.localOnly, d.privacy.localOnly);
  let ollamaHost = str(ai.ollamaHost, d.ai.ollamaHost, 200).replace(/\/+$/, '');
  if (!/^https?:\/\//.test(ollamaHost)) ollamaHost = d.ai.ollamaHost;
  // Local-only mode: the LLM endpoint must be on this machine.
  if (localOnly && !isLoopbackUrl(ollamaHost)) ollamaHost = DEFAULT_SETTINGS.ai.ollamaHost;

  const path = (v: unknown, fb: string) => {
    const s = str(v, fb, 1024);
    return s === '' || (s.startsWith('/') && !s.includes('\0')) ? s : fb;
  };

  return {
    general: {
      launchAtLogin: bool(g.launchAtLogin, d.general.launchAtLogin),
      startMinimized: bool(g.startMinimized, d.general.startMinimized),
      animations: bool(g.animations, d.general.animations),
      display: oneOf(g.display, ['active', 'cursor', 'notch', 'primary'] as const, d.general.display),
    },
    shortcuts: {
      trigger: trigger(sc.trigger, d.shortcuts.trigger),
      toggleShortcut: accelerator(sc.toggleShortcut, d.shortcuts.toggleShortcut),
      stopSpeakingShortcut: accelerator(sc.stopSpeakingShortcut, d.shortcuts.stopSpeakingShortcut),
    },
    ai: {
      ollamaHost,
      ollamaModel: safeId(ai.ollamaModel, d.ai.ollamaModel),
      whisperModel: safeId(ai.whisperModel, d.ai.whisperModel),
      whisperLanguage: typeof ai.whisperLanguage === 'string' && /^(auto|[a-z]{2,3})$/.test(ai.whisperLanguage)
        ? ai.whisperLanguage : d.ai.whisperLanguage,
      responseLength: oneOf(ai.responseLength, ['brief', 'balanced', 'detailed'] as const, d.ai.responseLength),
      rememberConversation: bool(ai.rememberConversation, d.ai.rememberConversation),
      keepModelLoaded: oneOf(ai.keepModelLoaded, ['answer', '5m', '30m', 'forever'] as const, d.ai.keepModelLoaded),
    },
    voice: {
      enabled: bool(vo.enabled, d.voice.enabled),
      engine: oneOf(vo.engine, ['piper', 'system'] as const, d.voice.engine),
      piperVoice: safeId(vo.piperVoice, d.voice.piperVoice),
      systemVoice: vo.systemVoice === '' ? '' : typeof vo.systemVoice === 'string' && /^[\p{L}\p{N} ()._'-]{1,64}$/u.test(vo.systemVoice) ? vo.systemVoice : d.voice.systemVoice,
      speed: clamp(vo.speed, 0.5, 2, d.voice.speed),
      volume: clamp(vo.volume, 0, 1, d.voice.volume),
    },
    audio: {
      microphoneId: str(au.microphoneId, d.audio.microphoneId, 512),
      sensitivity: clamp(au.sensitivity, 0.5, 3, d.audio.sensitivity),
      smoothing: clamp(au.smoothing, 0, 0.95, d.audio.smoothing),
    },
    interaction: {
      haptics: bool(ix.haptics, d.interaction.haptics),
      autoCollapse: bool(ix.autoCollapse, d.interaction.autoCollapse),
      collapseDelay: clamp(ix.collapseDelay, 2, 60, d.interaction.collapseDelay),
      timeout: clamp(ix.timeout, 10, 300, d.interaction.timeout),
      allowInterruption: bool(ix.allowInterruption, d.interaction.allowInterruption),
    },
    privacy: {
      localOnly,
      keepRecordings: bool(pr.keepRecordings, d.privacy.keepRecordings),
    },
    history: {
      save: bool(hi.save, d.history.save),
      newChatAfterMin: oneOfNum(hi.newChatAfterMin, [5, 10, 15, 30, 60] as const, d.history.newChatAfterMin),
      keepDays: oneOfNum(hi.keepDays, [0, 7, 30, 90] as const, d.history.keepDays),
    },
    paths: {
      whisperBinary: path(pa.whisperBinary, d.paths.whisperBinary),
      piperBinary: path(pa.piperBinary, d.paths.piperBinary),
    },
  };
}

/** Deep-merge a partial patch onto current settings, then validate. */
export function applyPatch(current: Settings, patch: unknown): Settings {
  const merge = (a: any, b: any): any => {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return b === undefined ? a : b;
    const out: any = { ...a };
    for (const k of Object.keys(b)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = a && typeof a[k] === 'object' && !Array.isArray(a[k]) ? merge(a[k], b[k]) : b[k];
    }
    return out;
  };
  return sanitizeSettings(merge(current, patch), current);
}
