import { MutableRefObject, useEffect, useRef } from 'react';
import type { PlaybackEnvelope } from '../../../shared/types';

type EnvRef = MutableRefObject<{ env: PlaybackEnvelope | null; startedAt: number }>;

/**
 * Five bars driven by the amplitude envelope of the clip actually being played
 * (computed from the synthesized WAV in the main process).
 */
export function SpeakingIndicator({ envelope, active }: { envelope: EnvRef; active: boolean }) {
  const bars = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    const smooth = [0, 0, 0, 0, 0];
    const weights = [0.55, 0.8, 1, 0.8, 0.55];
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const { env, startedAt } = envelope.current;
      let v = 0;
      if (env && env.levels.length) {
        const idx = Math.floor((performance.now() - startedAt) / env.frameMs);
        v = idx < env.levels.length ? env.levels[idx] : 0;
      }
      const kids = bars.current?.children;
      if (!kids) return;
      for (let i = 0; i < 5; i++) {
        // Slight per-bar phase offset so the bars don't move in lockstep.
        const lagged = env ? env.levels[Math.max(0, Math.floor((performance.now() - startedAt) / env.frameMs) - Math.abs(i - 2))] ?? 0 : 0;
        const target = (0.6 * v + 0.4 * lagged) * weights[i];
        smooth[i] += (target - smooth[i]) * (target > smooth[i] ? 0.5 : 0.18);
        (kids[i] as HTMLElement).style.transform = `scaleY(${(0.18 + smooth[i] * 0.82).toFixed(3)})`;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, envelope]);
  return (
    <div className={`speaking ${active ? 'on' : ''}`} ref={bars} aria-label={active ? 'Speaking' : undefined}>
      <i /><i /><i /><i /><i />
    </div>
  );
}

export function ResponseView({
  transcript, response, streaming, status,
}: { transcript: string; response: string; streaming: boolean; status: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Follow the stream, like a teleprompter.
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [response]);
  return (
    <div className="response">
      {transcript && <p className="transcript small">“{transcript}”</p>}
      <div className="answer" ref={scroller}>
        <p>
          {response}
          {streaming && <span className="caret" />}
        </p>
      </div>
      {status && <p className="notice">{status}</p>}
    </div>
  );
}
