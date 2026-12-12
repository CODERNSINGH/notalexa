import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false, getAppPath: () => '/tmp' } }));
const { keepAliveFor } = await import('../electron/services/llmService');

describe('model memory', () => {
  it('maps the keep-in-memory setting to Ollama keep_alive', () => {
    expect(keepAliveFor('answer')).toBe(0);      // unload right after the answer
    expect(keepAliveFor('5m')).toBe('5m');
    expect(keepAliveFor('30m')).toBe('30m');
    expect(keepAliveFor('forever')).toBe(-1);    // never auto-unload
  });
});
