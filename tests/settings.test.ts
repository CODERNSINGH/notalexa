import { describe, expect, it } from 'vitest';
import { applyPatch, isLoopbackUrl, sanitizeSettings } from '../shared/settingsSchema';
import { DEFAULT_SETTINGS } from '../shared/types';

describe('settings validation', () => {
  it('fills defaults for empty / garbage input', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ voice: { speed: 'fast', volume: 9 } }).voice).toMatchObject({ speed: 1, volume: 1 });
  });
  it('local-only mode forces a loopback Ollama host', () => {
    expect(sanitizeSettings({ ai: { ollamaHost: 'https://evil.example.com' } }).ai.ollamaHost).toBe('http://127.0.0.1:11434');
    expect(sanitizeSettings({ ai: { ollamaHost: 'http://localhost:9999/' } }).ai.ollamaHost).toBe('http://localhost:9999');
    expect(isLoopbackUrl('http://[::1]:11434')).toBe(true);
    expect(isLoopbackUrl('file:///etc/passwd')).toBe(false);
  });
  it('rejects path traversal in model ids and relative binary paths', () => {
    const s = sanitizeSettings({ ai: { whisperModel: '../../etc/passwd', ollamaModel: 'qwen3:8b' }, paths: { whisperBinary: 'whisper-cli' } });
    expect(s.ai.whisperModel).toBe(DEFAULT_SETTINGS.ai.whisperModel);
    expect(s.ai.ollamaModel).toBe('qwen3:8b');
    expect(s.paths.whisperBinary).toBe('');
  });
  it('validates triggers', () => {
    expect(sanitizeSettings({ shortcuts: { trigger: { kind: 'modifier', keyCode: 12 } } }).shortcuts.trigger.kind).toBe('fn');
    expect(sanitizeSettings({ shortcuts: { trigger: { kind: 'modifier', keyCode: 61, label: 'R⌥' } } }).shortcuts.trigger).toMatchObject({ kind: 'modifier', keyCode: 61 });
    expect(sanitizeSettings({ shortcuts: { trigger: { kind: 'combo', keyCode: 49, modifiers: [] } } }).shortcuts.trigger.kind).toBe('fn');
  });
  it('patches deeply without prototype pollution', () => {
    const s = applyPatch(DEFAULT_SETTINGS, JSON.parse('{"voice":{"speed":1.5},"__proto__":{"polluted":true}}'));
    expect(s.voice.speed).toBe(1.5);
    expect(s.voice.volume).toBe(DEFAULT_SETTINGS.voice.volume);
    expect(({} as any).polluted).toBeUndefined();
  });
  it('validates accelerators', () => {
    expect(sanitizeSettings({ shortcuts: { toggleShortcut: 'Command+Shift+K' } }).shortcuts.toggleShortcut).toBe('Command+Shift+K');
    expect(sanitizeSettings({ shortcuts: { toggleShortcut: 'rm -rf /' } }).shortcuts.toggleShortcut).toBe(DEFAULT_SETTINGS.shortcuts.toggleShortcut);
  });
  it('defaults the island to the screen you are working on and accepts every display mode', () => {
    expect(sanitizeSettings({}).general.display).toBe('active');
    for (const m of ['active', 'cursor', 'notch', 'primary']) expect(sanitizeSettings({ general: { display: m } }).general.display).toBe(m);
    expect(sanitizeSettings({ general: { display: 'everywhere' } }).general.display).toBe('active');
  });
  it('validates how long the model stays in memory', () => {
    expect(sanitizeSettings({}).ai.keepModelLoaded).toBe('30m');
    for (const v of ['answer', '5m', '30m', 'forever']) expect(sanitizeSettings({ ai: { keepModelLoaded: v } }).ai.keepModelLoaded).toBe(v);
    expect(sanitizeSettings({ ai: { keepModelLoaded: '999h' } }).ai.keepModelLoaded).toBe('30m');
  });
  it('validates history settings', () => {
    expect(sanitizeSettings({}).history).toEqual({ save: true, newChatAfterMin: 10, keepDays: 0 });
    expect(sanitizeSettings({ history: { save: false, newChatAfterMin: 30, keepDays: 7 } }).history).toEqual({ save: false, newChatAfterMin: 30, keepDays: 7 });
    expect(sanitizeSettings({ history: { newChatAfterMin: 3, keepDays: -1 } }).history).toMatchObject({ newChatAfterMin: 10, keepDays: 0 });
  });
  it('cleans the emoji out of key labels saved by older versions', () => {
    const old = { shortcuts: { trigger: { kind: 'fn', keyCode: 63, modifiers: [], label: 'fn / \u{1F310}' } } };
    expect(sanitizeSettings(old).shortcuts.trigger.label).toBe('fn (Globe)');
  });
});
