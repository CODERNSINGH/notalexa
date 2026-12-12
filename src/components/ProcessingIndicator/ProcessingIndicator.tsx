/** "Transcribing… / Thinking…" with a shimmer, plus the recognised text once available. */
export function ProcessingIndicator({ status, transcript }: { status: string; transcript: string }) {
  return (
    <div className="processing">
      {transcript && <p className="transcript">“{transcript}”</p>}
      <div className="status-row">
        <span className="dots" aria-hidden><i /><i /><i /></span>
        <span className="shimmer">{status}</span>
      </div>
    </div>
  );
}
