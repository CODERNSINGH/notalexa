// Text utilities for the streaming LLM → TTS path.

/**
 * Removes <think>…</think> reasoning blocks some models (e.g. Qwen3) emit, working on a
 * stream: feed() returns only the visible text that is safe to show so far.
 */
export class ThinkFilter {
  private buf = '';
  private inThink = false;
  private guardBuf = '';

  /**
   * @param guardChars When > 0, nothing is released until either a think tag is seen or this
   * many characters arrived without one. Used when we cannot tell whether a model reasons in
   * its answer stream — reasoning that ends in a bare '</think>' is then dropped, not shown.
   */
  constructor(private guardChars = 0) {}

  feed(chunk: string): string {
    if (this.guardChars > 0) {
      this.guardBuf += chunk;
      const close = this.guardBuf.indexOf('</think>');
      const open = this.guardBuf.indexOf('<think>');
      if (close !== -1 && (open === -1 || close < open)) {
        chunk = this.guardBuf.slice(close + 8);
      } else if (open !== -1 || this.guardBuf.length > this.guardChars) {
        chunk = this.guardBuf;
      } else {
        return '';
      }
      this.guardChars = 0;
      this.guardBuf = '';
    }
    this.buf += chunk;
    let out = '';
    for (;;) {
      if (this.inThink) {
        const end = this.buf.indexOf('</think>');
        if (end === -1) {
          // keep only a tail that could be the start of '</think>'
          this.buf = this.buf.slice(-8);
          return out;
        }
        this.buf = this.buf.slice(end + 8);
        this.inThink = false;
        continue;
      }
      // A bare '</think>' means the reasoning began before our stream (template-opened tag).
      const strayClose = this.buf.indexOf('</think>');
      const start = this.buf.indexOf('<think>');
      if (strayClose !== -1 && (start === -1 || strayClose < start)) {
        this.buf = this.buf.slice(strayClose + 8);
        continue;
      }
      if (start === -1) {
        // Hold back a possible partial '<think' at the end.
        const lt = this.buf.lastIndexOf('<');
        const tail = lt === -1 ? '' : this.buf.slice(lt);
        if (lt !== -1 && ('<think>'.startsWith(tail) || '</think>'.startsWith(tail))) {
          out += this.buf.slice(0, lt);
          this.buf = this.buf.slice(lt);
        } else {
          out += this.buf;
          this.buf = '';
        }
        return out;
      }
      out += this.buf.slice(0, start);
      this.buf = this.buf.slice(start + 7);
      this.inThink = true;
    }
  }

  flush(): string {
    if (this.guardChars > 0 && this.guardBuf) {
      this.guardChars = 0;
      const pending = this.guardBuf;
      this.guardBuf = '';
      return this.feed(pending) + this.flush();
    }
    const rest = this.inThink ? '' : this.buf;
    this.buf = '';
    return rest;
  }
}

/**
 * Emoji: pictographs plus the invisible joiners / variation selectors / skin-tone modifiers /
 * keycap marks / regional-indicator flags that build composite emoji.
 */
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{FE0E}\u{FE0F}\u{20E3}\u{200D}]/gu;

/** notalexa never shows or speaks emoji, even if the model writes them. */
export function stripEmoji(text: string): string {
  return text.replace(EMOJI, '');
}

/** Strip markdown and other symbols that sound wrong when spoken. */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')           // code blocks are not read aloud
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')    // links → text
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~)(.*?)\1/g, '$2')
    .replace(/[*#>|]/g, ' ')
    .replace(EMOJI, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Splits a token stream into speakable sentences so TTS can start before the LLM finishes.
 * Short fragments are merged so the voice does not sound choppy.
 */
export class SentenceChunker {
  private buf = '';
  constructor(private minLength = 24) {}

  push(text: string): string[] {
    this.buf += text;
    const out: string[] = [];
    const re = /([.!?…]+["')\]]?)(\s+)|(\n\s*\n|\n(?=\s*[-*\d]))/g;
    let last = 0;
    let m: RegExpExecArray | null;
    let pending = '';
    while ((m = re.exec(this.buf))) {
      const end = m.index + (m[1] ? m[1].length : 0);
      const piece = this.buf.slice(last, end);
      last = m.index + m[0].length;
      pending += (pending ? ' ' : '') + piece.trim();
      // Do not split on abbreviations like "e.g." or "Dr." or decimals.
      if (/\b(e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|St|No)\.$/i.test(piece.trim())) continue;
      if (pending.length >= this.minLength) {
        out.push(pending);
        pending = '';
      }
    }
    this.buf = (pending ? pending + ' ' : '') + this.buf.slice(last);
    return out.filter((s) => cleanForSpeech(s).length > 0);
  }

  flush(): string[] {
    const rest = this.buf.trim();
    this.buf = '';
    return rest && cleanForSpeech(rest).length > 0 ? [rest] : [];
  }
}

/** Clean whisper.cpp output: remove timestamps and non-speech annotations. */
export function cleanTranscript(raw: string): string {
  return raw
    .split('\n')
    .map((l) => l.replace(/^\s*\[[\d:.,\s>-]+\]\s*/, ''))
    .join(' ')
    .replace(/\[(BLANK_AUDIO|MUSIC|NOISE|SILENCE|INAUDIBLE|[A-Z _]+)\]/g, ' ')
    .replace(/\((?:music|noise|silence|applause|laughs?|coughs?|wind|static|beep|inaudible|upbeat music|sighs?)[^)]*\)/gi, ' ')
    .replace(/\*[^*]{0,40}\*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Transcripts that whisper commonly hallucinates on silence. */
export function isMeaninglessTranscript(text: string): boolean {
  const t = text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim();
  if (t.length < 2) return true;
  return ['you', 'thank you', 'thanks for watching', 'thank you for watching', 'bye'].includes(t);
}

/** Parses newline-delimited JSON from a stream, tolerating chunk boundaries. */
export class NDJSONParser<T = unknown> {
  private buf = '';
  push(chunk: string): T[] {
    this.buf += chunk;
    const lines = this.buf.split('\n');
    this.buf = lines.pop() ?? '';
    const out: T[] = [];
    for (const line of lines) {
      const s = line.trim();
      if (!s) continue;
      try { out.push(JSON.parse(s) as T); } catch { /* ignore malformed line */ }
    }
    return out;
  }
  flush(): T[] {
    const s = this.buf.trim();
    this.buf = '';
    if (!s) return [];
    try { return [JSON.parse(s) as T]; } catch { return []; }
  }
}
