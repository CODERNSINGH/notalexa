import { describe, expect, it } from 'vitest';
import { cleanForSpeech, cleanTranscript, isMeaninglessTranscript, NDJSONParser, SentenceChunker, stripEmoji, ThinkFilter } from '../shared/text';

const feedAll = (f: ThinkFilter, chunks: string[]) => chunks.map((c) => f.feed(c)).join('') + f.flush();

describe('ThinkFilter (reasoning must never reach the UI or the voice)', () => {
  it('removes a complete <think> block split across chunks', () => {
    expect(feedAll(new ThinkFilter(), ['<th', 'ink>secret plan', ' more</th', 'ink>Hello', ' world'])).toBe('Hello world');
  });
  it('guard mode removes reasoning that ends with a bare </think> (template-opened tag)', () => {
    expect(feedAll(new ThinkFilter(600), ['Hmm, the user wants... ', 'Let me phrase it.</', 'think>\n\nParis is the capital.'])).toBe('\n\nParis is the capital.');
  });
  it('guard mode releases normal answers once it is clear there is no reasoning', () => {
    const f = new ThinkFilter(20);
    expect(f.feed('Paris is ')).toBe('');
    expect(f.feed('the capital of France.')).toBe('Paris is the capital of France.');
    expect(new ThinkFilter(600).feed('short') + '').toBe('');
    const g = new ThinkFilter(600); g.feed('short answer'); expect(g.flush()).toBe('short answer');
  });
  it('passes through normal text and "<" characters', () => {
    expect(feedAll(new ThinkFilter(), ['a < b and ', 'c <= d'])).toBe('a < b and c <= d');
  });
  it('drops an unterminated think block', () => {
    expect(feedAll(new ThinkFilter(), ['ok <think>never ends'])).toBe('ok ');
  });
});

describe('SentenceChunker', () => {
  it('emits sentences as tokens stream in', () => {
    const c = new SentenceChunker(10);
    const out = [...c.push('Paris is the capital'), ...c.push(' of France. It is famous'), ...c.push(' for the Eiffel Tower. '), ...c.flush()];
    expect(out).toEqual(['Paris is the capital of France.', 'It is famous for the Eiffel Tower.']);
  });
  it('merges short fragments and respects abbreviations', () => {
    const c = new SentenceChunker(20);
    const out = [...c.push('Yes. Dr. Smith said e.g. this is fine. And more text here. '), ...c.flush()];
    expect(out[0]).toBe('Yes. Dr. Smith said e.g. this is fine.');
  });
});

describe('cleanForSpeech', () => {
  it('strips markdown, code and emoji', () => {
    expect(cleanForSpeech('**Bold** and `code` ```js\nx()\n``` see [docs](https://x.y) \u{1F389}\n- item')).toBe('Bold and code see docs item');
  });
});

describe('transcripts', () => {
  it('cleans whisper annotations', () => {
    expect(cleanTranscript('[00:00:00.000 --> 00:00:02.000]  Hello there [BLANK_AUDIO] (music)')).toBe('Hello there');
  });
  it('flags silence hallucinations', () => {
    expect(isMeaninglessTranscript('Thank you.')).toBe(true);
    expect(isMeaninglessTranscript('')).toBe(true);
    expect(isMeaninglessTranscript('What time is it?')).toBe(false);
  });
});

describe('NDJSONParser', () => {
  it('handles objects split across chunks', () => {
    const p = new NDJSONParser<{ a: number }>();
    expect(p.push('{"a":1}\n{"a"')).toEqual([{ a: 1 }]);
    expect(p.push(':2}\n')).toEqual([{ a: 2 }]);
    expect(p.push('{"a":3}')).toEqual([]);
    expect(p.flush()).toEqual([{ a: 3 }]);
  });
  it('removes every emoji from model output (shown, spoken and saved)', () => {
    expect(stripEmoji('Paris \u{1F1EB}\u{1F1F7} is lovely \u{1F60D}\u{1F44D}\u{1F3FD}! \u2764\uFE0F Done \u{1F468}\u200D\u{1F4BB}.')).toBe('Paris  is lovely !  Done .');
    expect(stripEmoji('Use \u2318 + C, 50% off \u2192 3:00 \u00e9t\u00e9')).toBe('Use \u2318 + C, 50% off \u2192 3:00 \u00e9t\u00e9'); // symbols & accents kept
  });
});
