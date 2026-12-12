// Conversation history + sessions. Pure logic (no Electron, no disk), fully unit-tested.
//
//   Conversation (= a session)
//   ├─ id, title, startedAt, updatedAt
//   └─ turns: [ { question, answer, at, model } … ]
//
// Session rule: a conversation stays "active" while you keep talking. If you are idle longer
// than `newChatAfterMin`, your next question starts a NEW conversation, so a chat from this
// morning never leaks into what you ask tonight. Only the active conversation is sent to the
// model as context (its last few turns).

export interface HistoryTurn {
  id: string;
  /** epoch ms when the answer finished */
  at: number;
  question: string;
  answer: string;
  /** Ollama model that answered */
  model: string;
}

export interface Conversation {
  id: string;
  title: string;
  startedAt: number;
  updatedAt: number;
  turns: HistoryTurn[];
}

/** What the History list shows (no full text, so the list stays light). */
export interface ConversationSummary {
  id: string;
  title: string;
  startedAt: number;
  updatedAt: number;
  turnCount: number;
  /** first characters of the last answer */
  preview: string;
  /** true while this conversation is still the one new questions continue */
  active: boolean;
}

export interface ChatTurnMessage { role: 'user' | 'assistant'; content: string }

/** How many earlier turns of the active conversation are sent as context (fits num_ctx 4096). */
export const MAX_CONTEXT_TURNS = 6;

/** Conversation ids are also file names, so they are strictly validated. */
export const CONVERSATION_ID = /^c-\d{8}-\d{6}-[a-z0-9]{4,8}$/;

export function newConversationId(now: number, rand = Math.random()): string {
  const d = new Date(now);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `c-${stamp}-${Math.floor(rand * 36 ** 6).toString(36).padStart(6, '0')}`;
}

/** Has the user been away long enough that the next question should start a new chat? */
export function isSessionExpired(lastActivityAt: number, now: number, newChatAfterMin: number): boolean {
  return now - lastActivityAt > newChatAfterMin * 60_000;
}

/** Title = the first question, tidied and shortened. */
export function makeTitle(question: string): string {
  const q = question.replace(/\s+/g, ' ').trim().replace(/^[a-z]/, (c) => c.toUpperCase());
  return q.length > 60 ? `${q.slice(0, 57).trimEnd()}…` : q || 'Conversation';
}

/** The last `maxTurns` turns as chat messages for the LLM. */
export function contextMessages(turns: HistoryTurn[], maxTurns = MAX_CONTEXT_TURNS): ChatTurnMessage[] {
  return turns.slice(-maxTurns).flatMap((t) => [
    { role: 'user' as const, content: t.question },
    { role: 'assistant' as const, content: t.answer },
  ]);
}

export function summarize(c: Conversation, activeId: string | null): ConversationSummary {
  const last = c.turns[c.turns.length - 1];
  return {
    id: c.id,
    title: c.title,
    startedAt: c.startedAt,
    updatedAt: c.updatedAt,
    turnCount: c.turns.length,
    preview: last ? last.answer.replace(/\s+/g, ' ').slice(0, 140) : '',
    active: c.id === activeId,
  };
}

/** Ids of conversations older than the retention period (keepDays 0 = keep forever). */
export function expiredConversations(list: Conversation[], keepDays: number, now: number): string[] {
  if (keepDays <= 0) return [];
  const cutoff = now - keepDays * 86_400_000;
  return list.filter((c) => c.updatedAt < cutoff).map((c) => c.id);
}

/** Validates a conversation read from disk; returns null if it is malformed. */
export function parseConversation(raw: unknown): Conversation | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !CONVERSATION_ID.test(r.id) || !Array.isArray(r.turns)) return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  const turns: HistoryTurn[] = r.turns
    .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
    .map((t) => ({ id: str(t.id, 64), at: num(t.at), question: str(t.question, 8000), answer: str(t.answer, 32000), model: str(t.model, 128) }))
    .filter((t) => t.question && t.answer);
  return {
    id: r.id,
    title: str(r.title, 120) || makeTitle(turns[0]?.question ?? ''),
    startedAt: num(r.startedAt) || turns[0]?.at || 0,
    updatedAt: num(r.updatedAt) || turns[turns.length - 1]?.at || 0,
    turns,
  };
}

/** Case-insensitive search over titles, questions and answers. */
export function matchesQuery(c: Conversation, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return c.title.toLowerCase().includes(q) || c.turns.some((t) => t.question.toLowerCase().includes(q) || t.answer.toLowerCase().includes(q));
}
