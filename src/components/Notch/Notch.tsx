import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AssistantState, NotchGeometry, Settings } from '../../../shared/types';
import { useCaptureBridge, usePlaybackEnvelope } from '../../hooks/useAssistant';
import { api } from '../../services/api';
import { AudioVisualizer, RecordingDot } from '../AudioVisualizer/AudioVisualizer';
import { ProcessingIndicator } from '../ProcessingIndicator/ProcessingIndicator';
import { ResponseView, SpeakingIndicator } from '../ResponseView/ResponseView';
import logoRing from '../../assets/logo-ring.png';

const SIDE = 110;             // width of each "ear" beside the hardware notch while expanded
const ANSWER_WIDTH = 540;
const MAX_HEIGHT = 320;
const COLLAPSE_MS = 420;
/** Waveform: spans almost the whole island, tall in the middle, tapering to tiny pins at both edges. */
const VISUALIZER_INSET = 20;   // px of breathing room on each side
const VISUALIZER_HEIGHT = 46;

/**
 * The island. It is always drawn as an extension of the hardware notch: collapsed it is
 * exactly the notch's size (pure black, invisible against the cut-out); expanded it grows
 * sideways and downward with a spring curve.
 */
export function Notch({ state, geometry }: { state: AssistantState; geometry: NotchGeometry | null }) {
  const live = useCaptureBridge();
  const envelope = usePlaybackEnvelope();
  const [animations, setAnimations] = useState(true);
  const [open, setOpen] = useState(false);
  const [contentHeight, setContentHeight] = useState(0);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void api.getSettings().then((s: Settings) => setAnimations(s.general.animations));
    return api.onSettings((s) => setAnimations(s.general.animations));
  }, []);

  const notch = geometry?.notch ?? { x: 210, width: 200, height: 32 };
  const visible = state.phase !== 'idle' && state.phase !== 'closing';
  // While collapsing, keep rendering the last content so it shrinks away instead of vanishing.
  const lastPhase = useRef(state.phase);
  if (visible) lastPhase.current = state.phase;
  const phase = state.phase === 'closing' ? lastPhase.current : state.phase;

  // Open on the frame after mount so the expansion animates from the notch's own shape.
  useEffect(() => {
    if (visible) {
      const r = requestAnimationFrame(() => requestAnimationFrame(() => setOpen(true)));
      return () => cancelAnimationFrame(r);
    }
    setOpen(false);
  }, [visible]);

  // Collapse animation finished → tell the main process it can hide the window.
  useEffect(() => {
    if (state.phase !== 'closing') return;
    const t = setTimeout(() => api.collapsed(state.sessionId), animations ? COLLAPSE_MS : 0);
    return () => clearTimeout(t);
  }, [state.phase, state.sessionId, animations]);

  useLayoutEffect(() => {
    const el = content.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContentHeight(el.scrollHeight));
    ro.observe(el);
    setContentHeight(el.scrollHeight);
    return () => ro.disconnect();
  }, [phase]);

  const wide = phase === 'answering' || phase === 'done';
  const width = !open ? notch.width : wide ? Math.max(ANSWER_WIDTH, notch.width + 2 * SIDE) : notch.width + 2 * SIDE;
  const height = !open ? notch.height : Math.min(MAX_HEIGHT, notch.height + contentHeight);
  const left = notch.x + notch.width / 2 - width / 2;
  const side = (width - notch.width) / 2;

  const capture = (on: boolean) => api.setMouseCapture(on);

  return (
    <div className={`stage ${animations ? '' : 'no-anim'}`}>
      <div
        className={`island phase-${phase} ${open ? 'open' : ''} ${state.phase === 'closing' ? 'closing-shape' : ''}`}
        style={{ width, height, left, ['--notch-h' as string]: `${notch.height}px` }}
        onMouseEnter={() => capture(true)}
        onMouseLeave={() => capture(false)}
      >
        {/* Top row: the strips either side of the camera housing */}
        <div className="top-row" style={{ height: notch.height }}>
          <div className="ear left" style={{ width: side }}>
            {phase === 'listening' && <><RecordingDot live={live} /><span className="label listening-label">Listening</span></>}
            {(phase === 'transcribing' || phase === 'thinking') && <span className="spinner-orb" />}
            {(phase === 'answering' || phase === 'done') && <img className="brand-logo" src={logoRing} alt="" />}
            {phase === 'error' && <span className="error-dot" />}
          </div>
          <div className="ear right" style={{ width: side }}>
            {(phase === 'answering' || phase === 'done') && <SpeakingIndicator envelope={envelope} active={state.speaking} />}
          </div>
        </div>

        <div className="content" ref={content}>
          {phase === 'listening' && (
            <div className="listening">
              <AudioVisualizer live={live} width={notch.width + 2 * SIDE - 2 * VISUALIZER_INSET} height={VISUALIZER_HEIGHT} />
            </div>
          )}

          {(phase === 'transcribing' || phase === 'thinking') && (
            <ProcessingIndicator status={state.status || (phase === 'thinking' ? 'Thinking…' : 'Transcribing…')} transcript={state.transcript} />
          )}

          {(phase === 'answering' || phase === 'done') && (
            <>
              <ResponseView transcript={state.transcript} response={state.response} streaming={!state.llmDone} status={state.status} />
              <div className="actions">
                {state.speaking ? (
                  <button className="pill" onClick={() => api.stopSpeaking()} title="Stop speaking">
                    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><rect width="10" height="10" rx="2" fill="currentColor" /></svg>
                    Stop
                  </button>
                ) : <span />}
                <button className="icon-btn" onClick={() => api.dismiss()} title="Close (Esc)" aria-label="Close">
                  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M1 1l8 8M9 1L1 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
                </button>
              </div>
            </>
          )}

          {phase === 'error' && state.error && (
            <div className="error">
              <div>
                <p className="error-title">{state.error.message}</p>
                {state.error.hint && <p className="error-hint">{state.error.hint}</p>}
              </div>
              {state.error.fixable && (
                <button className="pill" onClick={() => { api.openSettings('setup'); api.dismiss(); }}>Fix…</button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
