import { EventEmitter } from 'node:events';
import { IPC, CaptureErrorCode } from '../shared/ipc';
import { AssistantEvent, isBusy, reduce } from '../shared/stateMachine';
import { SentenceChunker, isMeaninglessTranscript } from '../shared/text';
import { AssistantError, AssistantState, initialAssistantState, Settings } from '../shared/types';
import { AudioService, AudioValidationError } from './services/audioService';
import type { HapticService } from './services/hapticService';
import type { HistoryService } from './services/historyService';
import { contextMessages } from '../shared/history';
import type { KeyboardService } from './services/keyboardService';
import type { FocusPoint } from './services/nativeHelper';
import { ChatMessage, LLMError, LLMService, systemPrompt } from './services/llmService';
import type { PlaybackService } from './services/playbackService';
import { SpeechRecognitionService, TranscriptionError } from './services/speechRecognitionService';
import type { TTSService } from './services/ttsService';
import { errorMessage, log } from './services/util';
import type { NotchWindowService } from './windows/notchWindow';

const ERROR_TEXT: Record<string, Pick<AssistantError, 'message' | 'hint' | 'fixable'>> = {
  'mic-denied': { message: 'Microphone access is off', hint: 'Allow notalexa in System Settings → Privacy & Security → Microphone.', fixable: true },
  'mic-unavailable': { message: 'No microphone available', hint: 'Connect a microphone or pick another one in Settings → Audio.', fixable: true },
  'too-short': { message: 'Hold the key while you speak', hint: 'Release it when you are done talking.' },
  'empty-transcript': { message: 'I didn’t catch that', hint: 'Try again a little closer to the mic.' },
  'whisper-missing': { message: 'Speech recognition isn’t installed', hint: 'Install whisper.cpp: brew install whisper-cpp', fixable: true },
  'whisper-model-missing': { message: 'Whisper model not downloaded', hint: 'Download one in Settings → Setup.', fixable: true },
  'transcription-failed': { message: 'Couldn’t transcribe audio', fixable: true },
  'ollama-missing': { message: 'Ollama isn’t installed', hint: 'Get it free from ollama.com, then choose a model in Settings.', fixable: true },
  'ollama-offline': { message: 'Ollama isn’t running', hint: 'Open Ollama, or start it from Settings → Setup.', fixable: true },
  'ollama-model-missing': { message: 'Model not installed', hint: 'Download it in Settings → Setup.', fixable: true },
  'llm-failed': { message: 'The model couldn’t answer', fixable: true },
  'timeout': { message: 'That took too long', hint: 'Try a shorter question or a smaller model.' },
  'playback-failed': { message: 'Couldn’t play the voice', fixable: true },
  'internal': { message: 'Something went wrong' },
};

function makeError(code: AssistantError['code'], detail?: string): AssistantError {
  const base = ERROR_TEXT[code] ?? ERROR_TEXT.internal;
  return { code, message: base.message, hint: base.hint ?? detail, fixable: base.fixable };
}

interface Session {
  id: number;
  abort: AbortController;
  startedAt: number;
  speechChain: Promise<void>;
  pendingSpeech: number;
  ttsFailed: boolean;
  captureConfirmed: boolean;
}

/**
 * The assistant pipeline. Owns the state machine and drives every service:
 *
 *   key down → show notch → renderer records mic → key up → WAV → whisper.cpp → transcript
 *   → Ollama (streamed) → sentence chunks → Piper → afplay  (text shown as it streams)
 *
 * Every async step is tied to a session id and an AbortController, so a new key press,
 * Escape, or a timeout cancels in-flight work and stale results are ignored. The UI can
 * never get stuck: every non-idle phase has a timer or an explicit exit.
 */
export class AssistantController extends EventEmitter {
  state: AssistantState = initialAssistantState;
  private settings!: Settings;
  private session: Session | null = null;
  private timers = new Map<string, NodeJS.Timeout>();
  private audioWaiter: { sessionId: number; resolve: (a: { wav: Uint8Array; durationMs: number }) => void; reject: (e: AssistantError) => void } | null = null;

  constructor(
    private notch: NotchWindowService,
    private keyboard: KeyboardService,
    private audio: AudioService,
    private stt: SpeechRecognitionService,
    private llm: LLMService,
    private tts: TTSService,
    private playback: PlaybackService,
    private haptics: HapticService,
    private history: HistoryService,
  ) {
    super();
    keyboard.on('pttDown', (focus: FocusPoint | null) => this.pttDown({ focus }));
    keyboard.on('pttUp', () => this.pttUp());
    keyboard.on('toggle', () => void this.toggle());
    keyboard.on('cancel', () => this.cancelRecording());
    keyboard.on('escape', () => this.escape());
    keyboard.on('stopSpeaking', () => this.stopSpeaking());

    playback.on('start', (sid: number) => {
      if (this.session?.id !== sid) return;
      this.dispatch({ type: 'SPEECH_START' });
      this.haptics.perform('responding');
    });
    playback.on('clip', (env) => this.notch.send(IPC.playbackEnvelope, env));
    playback.on('drained', () => this.maybeSpeechEnd());
    playback.on('error', (e: Error) => {
      log.warn('playback', e.message);
      this.dispatch({ type: 'NOTICE', text: 'Couldn’t play the voice' });
    });
  }

  applySettings(s: Settings) {
    this.settings = s;
    this.history.save = s.history.save;
    this.history.keepDays = s.history.keepDays;
    void this.history.applyRetention();
  }

  // ------------------------------------------------------------------ state

  private dispatch(event: AssistantEvent) {
    const prev = this.state;
    const next = reduce(prev, event, { allowInterruption: this.settings.interaction.allowInterruption });
    if (next === prev) return;
    this.state = next;
    this.onTransition(prev, next);
    this.notch.send(IPC.state, next);
    this.emit('state', next);
  }

  private onTransition(prev: AssistantState, next: AssistantState) {
    if (prev.phase !== next.phase) {
      log.info('assistant', `${prev.phase} → ${next.phase}`);
      this.clearTimer('collapse');
      this.clearTimer('stage');
    }
    this.keyboard.setActive(next.phase !== 'idle');

    switch (next.phase) {
      case 'done':
        if (prev.phase !== 'done' && this.settings.interaction.autoCollapse) {
          this.setTimer('collapse', this.settings.interaction.collapseDelay * 1000, () => this.dispatch({ type: 'COLLAPSE' }));
        }
        break;
      case 'error': {
        const short = next.error?.code === 'too-short' || next.error?.code === 'empty-transcript';
        this.setTimer('collapse', short ? 2200 : 7000, () => this.dispatch({ type: 'COLLAPSE' }));
        break;
      }
      case 'closing':
        // The renderer reports when the collapse animation ends; never wait longer than 1.2 s.
        this.setTimer('closing', 1200, () => this.dispatch({ type: 'CLOSED' }));
        break;
      case 'idle':
        this.clearTimer('closing');
        this.notch.hide();
        break;
    }
    // Stage timeouts: nothing may stay in a working phase forever.
    if (prev.phase !== next.phase && ['transcribing', 'thinking'].includes(next.phase)) {
      this.setTimer('stage', (this.settings.interaction.timeout + 5) * 1000, () => {
        this.abortSession();
        this.dispatch({ type: 'ERROR', error: makeError('timeout') });
      });
    }
  }

  private setTimer(name: string, ms: number, fn: () => void) {
    this.clearTimer(name);
    this.timers.set(name, setTimeout(() => { this.timers.delete(name); fn(); }, ms));
  }

  private clearTimer(name: string) {
    const t = this.timers.get(name);
    if (t) { clearTimeout(t); this.timers.delete(name); }
  }

  // ------------------------------------------------------------------ input

  pttDown(opts: { capture?: boolean; focus?: FocusPoint | null } = {}) {
    const before = this.state;
    const next = reduce(before, { type: 'PTT_DOWN' }, { allowInterruption: this.settings.interaction.allowInterruption });
    if (next === before) return;

    // Interrupt anything in flight.
    this.abortSession();
    this.playback.stop();
    if (this.audioWaiter) this.audioWaiter.reject(makeError('internal'));
    this.clearTimer('closing');

    this.dispatch({ type: 'PTT_DOWN' });
    const session: Session = {
      id: this.state.sessionId,
      abort: new AbortController(),
      startedAt: Date.now(),
      speechChain: Promise.resolve(),
      pendingSpeech: 0,
      ttsFailed: false,
      captureConfirmed: false,
    };
    this.session = session;

    void this.notch.show(opts.focus);   // on the screen + Space the user is working in
    this.haptics.perform('activate');
    if (opts.capture !== false) this.notch.send(IPC.captureStart, {
      sessionId: session.id,
      deviceId: this.settings.audio.microphoneId,
      sensitivity: this.settings.audio.sensitivity,
      smoothing: this.settings.audio.smoothing,
      maxSeconds: this.settings.interaction.timeout,
    });

    // Warm up all three engines while the user is still talking → faster answers.
    this.stt.warmUp();                                  // whisper-server loads the model
    void this.llm.warmUp();                             // Ollama loads the LLM into memory
    if (this.settings.voice.enabled) this.tts.warmUp(); // Piper worker loads the voice

    // Recording limit — submit automatically.
    this.setTimer('listen', this.settings.interaction.timeout * 1000, () => this.pttUp());
  }

  pttUp(injected?: Uint8Array) {
    this.clearTimer('listen');
    if (this.state.phase !== 'listening' || !this.session) return;
    const session = this.session;
    this.dispatch({ type: 'PTT_UP' });
    this.haptics.perform('recorded');
    void this.process(session, injected);
  }

  /**
   * Development self-test: runs the full pipeline (notch UI → whisper → Ollama → TTS → playback)
   * on a WAV file instead of the microphone. Only reachable from an unpackaged build
   * via `npm run selftest` (see docs/TESTING.md).
   */
  async selfTest(wav: Uint8Array, listenMs = 1500): Promise<AssistantState> {
    this.pttDown({ capture: false });
    await new Promise((r) => setTimeout(r, listenMs));
    this.pttUp(wav);
    return new Promise((resolve) => {
      const onState = (st: AssistantState) => {
        if (st.phase === 'done' || st.phase === 'error' || st.phase === 'idle') {
          this.off('state', onState);
          resolve(st);
        }
      };
      this.on('state', onState);
    });
  }

  /** Toggle shortcut (⌃⌥Space). Looks up where the user is working first (~5 ms) so the island opens there. */
  async toggle() {
    if (this.state.phase === 'listening') return this.pttUp();
    const focus = await this.notch.locateUser();
    // Re-read the phase: the key may have been pressed again while we were looking.
    if ((this.state.phase as AssistantState['phase']) !== 'listening') this.pttDown({ focus });
  }

  /** Fn was used as a modifier (Fn+Delete etc.) — silently abandon the recording. */
  cancelRecording() {
    if (this.state.phase !== 'listening') return;
    this.clearTimer('listen');
    this.notch.send(IPC.captureCancel, { sessionId: this.state.sessionId });
    this.abortSession();
    this.dispatch({ type: 'CANCEL' });
  }

  escape() {
    if (this.state.phase === 'idle') return;
    this.clearTimer('listen');
    if (this.state.phase === 'listening') this.notch.send(IPC.captureCancel, { sessionId: this.state.sessionId });
    this.abortSession();
    this.playback.stop();
    this.dispatch({ type: 'CANCEL' });
  }

  dismiss() {
    this.escape();
  }

  stopSpeaking() {
    if (!this.state.speaking && !this.session?.pendingSpeech) return;
    if (this.session) {
      // Stop synthesising the rest of the answer, but keep the text streaming.
      this.session.ttsFailed = true;
    }
    this.playback.stop();
    this.dispatch({ type: 'STOP_SPEAKING' });
  }

  collapsed(sessionId: number) {
    if (sessionId === this.state.sessionId && this.state.phase === 'closing') this.dispatch({ type: 'CLOSED' });
  }

  // ------------------------------------------------------------------ renderer capture callbacks

  captureStarted(sessionId: number) {
    if (this.session?.id === sessionId) this.session.captureConfirmed = true;
  }

  captureError(sessionId: number, code: CaptureErrorCode, message: string) {
    if (this.state.sessionId !== sessionId) return;
    log.warn('capture', code, message);
    this.clearTimer('listen');
    this.abortSession();
    this.dispatch({ type: 'ERROR', error: makeError(code === 'internal' ? 'mic-unavailable' : code, message) });
  }

  receiveAudio(sessionId: number, wav: Uint8Array, durationMs: number) {
    if (this.audioWaiter?.sessionId === sessionId) {
      this.audioWaiter.resolve({ wav, durationMs });
      this.audioWaiter = null;
    }
  }

  private waitForAudio(session: Session): Promise<{ wav: Uint8Array; durationMs: number }> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        if (this.audioWaiter?.sessionId === session.id) this.audioWaiter = null;
        reject(makeError('mic-unavailable', 'No audio was received from the microphone.'));
      }, 5000);
      this.audioWaiter = {
        sessionId: session.id,
        resolve: (a) => { clearTimeout(t); resolve(a); },
        reject: (e) => { clearTimeout(t); reject(e); },
      };
      this.notch.send(IPC.captureStop, { sessionId: session.id });
    });
  }

  // ------------------------------------------------------------------ pipeline

  private alive(session: Session) {
    return this.session === session && !session.abort.signal.aborted;
  }

  private async process(session: Session, injected?: Uint8Array) {
    const timeoutMs = this.settings.interaction.timeout * 1000;
    let file: string | null = null;
    try {
      // 1. Audio
      const { wav } = injected ? { wav: injected } : await this.waitForAudio(session);
      if (!this.alive(session)) return;
      try {
        file = (await this.audio.store(session.id, wav)).file;
      } catch (e) {
        if (e instanceof AudioValidationError && e.code === 'too-short') throw makeError('too-short');
        throw makeError('internal', errorMessage(e));
      }

      // 2. Speech → text
      const t0 = Date.now();
      let transcript: string;
      try {
        transcript = await this.stt.transcribe(file, { signal: session.abort.signal, timeoutMs });
      } catch (e) {
        if (!this.alive(session)) return;
        if (e instanceof TranscriptionError) throw makeError(e.code, e.message);
        throw makeError('transcription-failed', errorMessage(e));
      }
      if (!this.alive(session)) return;
      log.info('assistant', `transcribed in ${Date.now() - t0} ms: "${transcript.slice(0, 80)}"`);
      if (isMeaninglessTranscript(transcript)) throw makeError('empty-transcript');
      this.dispatch({ type: 'TRANSCRIPT', text: transcript });

      // 3. Text → LLM (streamed) → sentences → TTS
      // Session: continue the active conversation, or start a new one if the user was away
      // longer than "new chat after". Its last turns are the model's short-term memory.
      const conversation = this.history.activeFor(this.settings.history.newChatAfterMin);
      const messages: ChatMessage[] = [
        { role: 'system', content: systemPrompt(this.settings.ai.responseLength) },
        ...(this.settings.ai.rememberConversation ? contextMessages(conversation.turns) : []),
        { role: 'user', content: transcript },
      ];
      log.info('assistant', conversation.turns.length ? `continuing conversation (${conversation.turns.length} earlier turn(s))` : 'new conversation');
      const chunker = new SentenceChunker();
      const t1 = Date.now();
      let first = true;
      let answer: string;
      try {
        answer = await this.llm.chat(messages, (token) => {
          if (!this.alive(session)) return;
          if (first) { first = false; log.info('assistant', `first token after ${Date.now() - t1} ms`); }
          this.dispatch({ type: 'LLM_TOKEN', text: token });
          for (const sentence of chunker.push(token)) this.speak(session, sentence);
        }, { signal: session.abort.signal, timeoutMs });
      } catch (e) {
        if (!this.alive(session)) return;
        if (e instanceof LLMError) throw makeError(e.code, e.message);
        throw makeError('llm-failed', errorMessage(e));
      }
      if (!this.alive(session)) return;
      for (const sentence of chunker.flush()) this.speak(session, sentence);
      if (!answer) throw makeError('llm-failed', 'The model returned an empty answer.');
      log.info('assistant', `answer complete in ${Date.now() - t1} ms (${answer.length} chars)`);

      this.history.addTurn(conversation.id, { at: Date.now(), question: transcript, answer, model: this.llm.model });
      this.dispatch({ type: 'LLM_DONE' });
      this.maybeSpeechEnd();
    } catch (e) {
      if (!this.alive(session)) return;
      const err = (e && typeof e === 'object' && 'code' in e && 'message' in e) ? (e as AssistantError) : makeError('internal', errorMessage(e));
      if (err.code !== 'too-short' && err.code !== 'empty-transcript') log.warn('assistant', 'error:', err.code, err.hint ?? err.message);
      this.playback.stop();
      this.dispatch({ type: 'ERROR', error: err });
    } finally {
      if (file) void this.audio.release(file);
    }
  }

  private speak(session: Session, sentence: string) {
    if (!this.settings.voice.enabled || session.ttsFailed) return;
    session.pendingSpeech++;
    // "speaking" covers synthesis + playback, so the answer is not marked done while
    // the first sentence is still being synthesised.
    if (!this.state.speaking) this.dispatch({ type: 'SPEECH_START' });
    session.speechChain = session.speechChain.then(async () => {
      if (!this.alive(session) || session.ttsFailed) return;
      try {
        const file = await this.tts.synthesize(sentence, session.abort.signal);
        if (file && this.alive(session) && !session.ttsFailed) this.playback.enqueue(file, session.id);
      } catch (e) {
        if (!this.alive(session)) return;
        session.ttsFailed = true;
        log.warn('tts', errorMessage(e));
        this.dispatch({ type: 'NOTICE', text: 'Voice unavailable — set it up in Settings' });
      }
    }).finally(() => {
      session.pendingSpeech--;
      this.maybeSpeechEnd();
    });
  }

  private maybeSpeechEnd() {
    const s = this.session;
    if (!this.state.speaking) return;
    if (!this.state.llmDone) return;
    if (s && s.pendingSpeech > 0) return;
    if (this.playback.isPlaying) return;
    this.dispatch({ type: 'SPEECH_END' });
  }

  private abortSession() {
    if (this.session) {
      this.session.abort.abort();
      this.session = null;
    }
    if (this.audioWaiter) {
      this.audioWaiter = null;
    }
  }

  /** Ends the current conversation: the next question starts a fresh one (no context). */
  newConversation() {
    this.history.startNew();
  }

  get busy() {
    return isBusy(this.state);
  }

  shutdown() {
    this.abortSession();
    this.playback.stop();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
