// Pure assistant state machine. The main process owns the state; the renderer only renders it.
// Every transition is deterministic and side-effect free so it can be unit tested.

import { AssistantError, AssistantState, initialAssistantState } from './types';

export type AssistantEvent =
  | { type: 'PTT_DOWN' }
  | { type: 'PTT_UP' }
  | { type: 'CANCEL' }                                // Escape, chord, or user dismiss
  | { type: 'TRANSCRIBING' }
  | { type: 'TRANSCRIPT'; text: string }
  | { type: 'LLM_TOKEN'; text: string }
  | { type: 'LLM_DONE' }
  | { type: 'SPEECH_START' }
  | { type: 'SPEECH_END' }
  | { type: 'STOP_SPEAKING' }
  | { type: 'ERROR'; error: AssistantError }
  | { type: 'NOTICE'; text: string }                  // non-fatal status, e.g. "Voice unavailable"
  | { type: 'COLLAPSE' }
  | { type: 'CLOSED' };

const ACTIVE_PHASES = new Set(['listening', 'transcribing', 'thinking', 'answering']);

export function isBusy(state: AssistantState): boolean {
  return ACTIVE_PHASES.has(state.phase);
}

export function isVisible(state: AssistantState): boolean {
  return state.phase !== 'idle';
}

function finishIfComplete(s: AssistantState): AssistantState {
  if (s.phase === 'answering' && s.llmDone && !s.speaking) {
    return { ...s, phase: 'done', status: '' };
  }
  return s;
}

export function reduce(
  state: AssistantState,
  event: AssistantEvent,
  opts: { allowInterruption: boolean } = { allowInterruption: true },
): AssistantState {
  switch (event.type) {
    case 'PTT_DOWN': {
      // Starting a new interaction is allowed from idle/done/error/closing,
      // and — when interruption is enabled — while thinking/answering.
      const interruptible = ['idle', 'done', 'error', 'closing'].includes(state.phase) ||
        (opts.allowInterruption && ['thinking', 'answering', 'transcribing'].includes(state.phase));
      if (!interruptible) return state;
      return {
        ...initialAssistantState,
        phase: 'listening',
        sessionId: state.sessionId + 1,
        status: 'Listening…',
      };
    }

    case 'PTT_UP':
      if (state.phase !== 'listening') return state;
      return { ...state, phase: 'transcribing', status: 'Transcribing…' };

    case 'TRANSCRIBING':
      if (state.phase !== 'transcribing') return state;
      return { ...state, status: 'Transcribing…' };

    case 'TRANSCRIPT':
      if (state.phase !== 'transcribing') return state;
      return { ...state, phase: 'thinking', transcript: event.text, status: 'Thinking…' };

    case 'LLM_TOKEN':
      if (state.phase !== 'thinking' && state.phase !== 'answering') return state;
      return {
        ...state,
        phase: 'answering',
        response: state.response + event.text,
        status: state.phase === 'thinking' ? '' : state.status,
      };

    case 'LLM_DONE':
      if (state.phase !== 'thinking' && state.phase !== 'answering') return state;
      return finishIfComplete({ ...state, phase: 'answering', llmDone: true });

    case 'SPEECH_START':
      if (state.phase !== 'answering' && state.phase !== 'thinking') return state;
      return { ...state, phase: 'answering', speaking: true };

    case 'SPEECH_END':
    case 'STOP_SPEAKING':
      if (!state.speaking) return state;
      return finishIfComplete({ ...state, speaking: false });

    case 'ERROR':
      if (state.phase === 'idle' || state.phase === 'closing') return state;
      return { ...state, phase: 'error', error: event.error, speaking: false, status: '' };

    case 'NOTICE':
      if (state.phase === 'idle' || state.phase === 'closing' || state.phase === 'error') return state;
      return { ...state, status: event.text };

    case 'CANCEL':
    case 'COLLAPSE':
      if (state.phase === 'idle' || state.phase === 'closing') return state;
      return { ...state, phase: 'closing', speaking: false, status: '' };

    case 'CLOSED':
      if (state.phase !== 'closing') return state;
      return { ...initialAssistantState, sessionId: state.sessionId };
  }
}
