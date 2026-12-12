import { useEffect, useRef, useState } from 'react';
import type { CaptureStartPayload } from '../../shared/ipc';
import { AssistantState, initialAssistantState, NotchGeometry, PlaybackEnvelope } from '../../shared/types';
import { api } from '../services/api';
import { AudioCapture, CaptureError } from '../services/audioCapture';

export function useAssistantState() {
  const [state, setState] = useState<AssistantState>(initialAssistantState);
  const [geometry, setGeometry] = useState<NotchGeometry | null>(null);
  useEffect(() => {
    void api.getState().then(setState);
    void api.getGeometry().then((g) => g && setGeometry(g));
    const offs = [api.onState(setState), api.onGeometry(setGeometry)];
    return () => offs.forEach((f) => f());
  }, []);
  return { state, geometry };
}

export interface LiveCapture {
  analyser: AnalyserNode | null;
  sensitivity: number;
  smoothing: number;
  startedAt: number;
}

/**
 * Bridges main-process capture commands to the Web Audio recorder.
 * Returns a ref with the live analyser so the visualizer can read real mic levels.
 */
export function useCaptureBridge() {
  const live = useRef<LiveCapture>({ analyser: null, sensitivity: 1.4, smoothing: 0.6, startedAt: 0 });
  const [, force] = useState(0);
  const capture = useRef<AudioCapture | null>(null);
  const session = useRef<number>(-1);

  useEffect(() => {
    const offStart = api.onCaptureStart(async (p: CaptureStartPayload) => {
      capture.current?.cancel();
      const c = new AudioCapture();
      capture.current = c;
      session.current = p.sessionId;
      live.current = { analyser: null, sensitivity: p.sensitivity, smoothing: p.smoothing, startedAt: performance.now() };
      try {
        await c.start(p.deviceId);
        if (capture.current !== c) return;
        live.current = { ...live.current, analyser: c.analyser };
        api.captureStarted(p.sessionId);
        force((n) => n + 1);
      } catch (e) {
        if (capture.current !== c) return;
        const err = e instanceof CaptureError ? e : new CaptureError('internal', String(e));
        api.captureError(p.sessionId, err.code, err.message);
        capture.current = null;
      }
    });

    const offStop = api.onCaptureStop(async ({ sessionId }) => {
      const c = capture.current;
      if (!c || session.current !== sessionId) {
        api.captureError(sessionId, 'mic-unavailable', 'Recording was not running.');
        return;
      }
      capture.current = null;
      live.current = { ...live.current, analyser: null };
      try {
        const result = await c.stop();
        await api.sendAudio({ sessionId, wav: result.wav, durationMs: result.durationMs, peak: result.peak });
      } catch (e) {
        api.captureError(sessionId, 'internal', String(e));
      }
    });

    const offCancel = api.onCaptureCancel(({ sessionId }) => {
      if (session.current === sessionId) {
        capture.current?.cancel();
        capture.current = null;
        live.current = { ...live.current, analyser: null };
      }
    });

    return () => { offStart(); offStop(); offCancel(); capture.current?.cancel(); };
  }, []);

  return live;
}

/** Latest TTS clip envelope + its start time, for the speaking indicator. */
export function usePlaybackEnvelope() {
  const ref = useRef<{ env: PlaybackEnvelope | null; startedAt: number }>({ env: null, startedAt: 0 });
  useEffect(() => api.onPlaybackEnvelope((env) => { ref.current = { env, startedAt: performance.now() }; }), []);
  return ref;
}
