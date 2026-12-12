import { describe, expect, it } from 'vitest';
import {
  CONVERSATION_ID, Conversation, contextMessages, expiredConversations, isSessionExpired, makeTitle,
  matchesQuery, newConversationId, parseConversation, summarize,
} from '../shared/history';

const MIN = 60_000;
const turn = (i: number, at: number) => ({ id: `t${i}`, at, question: `question ${i}`, answer: `answer ${i}`, model: 'qwen3:4b-instruct' });

describe('sessions', () => {
  it('continues the conversation while you keep talking, starts a new one after the idle gap', () => {
    const last = Date.UTC(2026, 11, 12, 9, 0);
    expect(isSessionExpired(last, last + 3 * MIN, 10)).toBe(false);   // 3 min later → same chat
    expect(isSessionExpired(last, last + 10 * MIN, 10)).toBe(false);  // exactly at the limit → same chat
    expect(isSessionExpired(last, last + 11 * MIN, 10)).toBe(true);   // away 11 min → new chat
    expect(isSessionExpired(last, last + 8 * 60 * MIN, 10)).toBe(true); // slept → new chat
  });
  it('sends only the last turns of the active conversation as context', () => {
    const turns = Array.from({ length: 20 }, (_, i) => turn(i + 1, i));
    const ctx = contextMessages(turns, 6);
    expect(ctx).toHaveLength(12);
    expect(ctx[0]).toEqual({ role: 'user', content: 'question 15' });
    expect(ctx[11]).toEqual({ role: 'assistant', content: 'answer 20' });
    expect(contextMessages([])).toEqual([]);
  });
});

describe('conversation storage', () => {
  it('makes file-safe ids and readable titles', () => {
    const id = newConversationId(Date.UTC(2026, 11, 12, 9, 5, 7), 0.5);
    expect(CONVERSATION_ID.test(id)).toBe(true);
    expect(CONVERSATION_ID.test('../../etc/passwd')).toBe(false);
    expect(makeTitle('  what is   the capital of france ')).toBe('What is the capital of france');
    expect(makeTitle('x'.repeat(100)).length).toBeLessThanOrEqual(60);
  });
  it('rejects malformed or tampered files and keeps valid turns', () => {
    expect(parseConversation({ id: '../evil', turns: [] })).toBeNull();
    expect(parseConversation('nope')).toBeNull();
    const c = parseConversation({ id: 'c-20261212-090507-abc123', turns: [turn(1, 5), { question: 'no answer' }, null] });
    expect(c?.turns).toHaveLength(1);
    expect(c?.title).toBe('Question 1');
    expect(c?.updatedAt).toBe(5);
  });
  it('summarizes, searches, and applies retention', () => {
    const now = Date.UTC(2026, 11, 12);
    const fresh: Conversation = { id: 'c-20261212-000000-aaaaaa', title: 'Paris', startedAt: now - MIN, updatedAt: now - MIN, turns: [turn(1, now - MIN)] };
    const old: Conversation = { ...fresh, id: 'c-20261001-000000-bbbbbb', title: 'Old', updatedAt: now - 40 * 86_400_000 };
    expect(summarize(fresh, fresh.id)).toMatchObject({ turnCount: 1, active: true, preview: 'answer 1' });
    expect(matchesQuery(fresh, 'PARIS')).toBe(true);
    expect(matchesQuery(fresh, 'answer 1')).toBe(true);
    expect(matchesQuery(fresh, 'tokyo')).toBe(false);
    expect(expiredConversations([fresh, old], 30, now)).toEqual([old.id]);
    expect(expiredConversations([fresh, old], 0, now)).toEqual([]);   // keep forever
  });
});
