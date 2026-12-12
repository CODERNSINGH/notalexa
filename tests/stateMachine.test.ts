import { describe, expect, it } from 'vitest';
import { AssistantEvent, reduce } from '../shared/stateMachine';
import { AssistantState, initialAssistantState } from '../shared/types';

const run = (events: AssistantEvent[], allowInterruption = true, from: AssistantState = initialAssistantState) =>
  events.reduce((s, e) => reduce(s, e, { allowInterruption }), from);

describe('assistant state machine', () => {
  it('runs the happy path idle → listening → … → done → closing → idle', () => {
    let s = run([{ type: 'PTT_DOWN' }]);
    expect(s.phase).toBe('listening');
    expect(s.sessionId).toBe(1);
    s = run([{ type: 'PTT_UP' }], true, s);
    expect(s.phase).toBe('transcribing');
    s = run([{ type: 'TRANSCRIPT', text: 'hello' }], true, s);
    expect(s).toMatchObject({ phase: 'thinking', transcript: 'hello' });
    s = run([{ type: 'LLM_TOKEN', text: 'Hi ' }, { type: 'SPEECH_START' }, { type: 'LLM_TOKEN', text: 'there.' }], true, s);
    expect(s).toMatchObject({ phase: 'answering', response: 'Hi there.', speaking: true });
    s = run([{ type: 'LLM_DONE' }], true, s);
    expect(s.phase).toBe('answering'); // still speaking
    s = run([{ type: 'SPEECH_END' }], true, s);
    expect(s.phase).toBe('done');
    s = run([{ type: 'COLLAPSE' }, { type: 'CLOSED' }], true, s);
    expect(s.phase).toBe('idle');
    expect(s.sessionId).toBe(1);
  });

  it('finishes immediately when there is no voice output', () => {
    const s = run([{ type: 'PTT_DOWN' }, { type: 'PTT_UP' }, { type: 'TRANSCRIPT', text: 'q' }, { type: 'LLM_TOKEN', text: 'a' }, { type: 'LLM_DONE' }]);
    expect(s.phase).toBe('done');
  });

  it('Escape during listening closes without processing', () => {
    const s = run([{ type: 'PTT_DOWN' }, { type: 'CANCEL' }]);
    expect(s.phase).toBe('closing');
    expect(run([{ type: 'PTT_UP' }], true, s).phase).toBe('closing'); // late key-up ignored
  });

  it('ignores PTT_UP when not listening and stale transcript events', () => {
    expect(run([{ type: 'PTT_UP' }]).phase).toBe('idle');
    expect(run([{ type: 'TRANSCRIPT', text: 'x' }]).phase).toBe('idle');
    expect(run([{ type: 'LLM_TOKEN', text: 'x' }]).phase).toBe('idle');
  });

  it('interrupting an answer starts a new session when allowed', () => {
    const answering = run([{ type: 'PTT_DOWN' }, { type: 'PTT_UP' }, { type: 'TRANSCRIPT', text: 'q' }, { type: 'LLM_TOKEN', text: 'a' }]);
    const next = run([{ type: 'PTT_DOWN' }], true, answering);
    expect(next).toMatchObject({ phase: 'listening', sessionId: 2, response: '', transcript: '' });
    const blocked = run([{ type: 'PTT_DOWN' }], false, answering);
    expect(blocked).toBe(answering);
  });

  it('never re-enters listening while already listening', () => {
    const s = run([{ type: 'PTT_DOWN' }]);
    expect(run([{ type: 'PTT_DOWN' }], true, s)).toBe(s);
  });

  it('errors show, then collapse; errors when idle are ignored', () => {
    const err = { code: 'ollama-offline' as const, message: 'x' };
    const s = run([{ type: 'PTT_DOWN' }, { type: 'PTT_UP' }, { type: 'ERROR', error: err }]);
    expect(s).toMatchObject({ phase: 'error', error: err });
    expect(run([{ type: 'COLLAPSE' }, { type: 'CLOSED' }], true, s).phase).toBe('idle');
    expect(run([{ type: 'ERROR', error: err }]).phase).toBe('idle');
  });

  it('stop speaking completes the answer once the LLM is done', () => {
    const s = run([{ type: 'PTT_DOWN' }, { type: 'PTT_UP' }, { type: 'TRANSCRIPT', text: 'q' }, { type: 'SPEECH_START' }, { type: 'LLM_TOKEN', text: 'a' }, { type: 'LLM_DONE' }, { type: 'STOP_SPEAKING' }]);
    expect(s).toMatchObject({ phase: 'done', speaking: false });
  });

  it('a new press is allowed from error and closing', () => {
    const err = run([{ type: 'PTT_DOWN' }, { type: 'ERROR', error: { code: 'too-short', message: '' } }]);
    expect(run([{ type: 'PTT_DOWN' }], false, err).phase).toBe('listening');
    const closing = run([{ type: 'PTT_DOWN' }, { type: 'CANCEL' }]);
    expect(run([{ type: 'PTT_DOWN' }], false, closing).phase).toBe('listening');
  });
});
