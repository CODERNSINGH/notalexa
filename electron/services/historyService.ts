import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  CONVERSATION_ID, Conversation, ConversationSummary, HistoryTurn, expiredConversations, isSessionExpired,
  makeTitle, matchesQuery, newConversationId, parseConversation, summarize,
} from '../../shared/history';
import { ensureDir, log, paths } from './util';

/**
 * HistoryService: saved conversations + sessions.
 *
 * Storage: ~/Library/Application Support/notalexa/history/<conversation-id>.json
 *          one file per conversation, written atomically (tmp + rename), permission 0600,
 *          folder 0700. Plain JSON, so the user can inspect or back it up.
 *
 * Sessions: `activeFor()` returns the conversation new questions continue. If the user was
 *           idle longer than the "new chat after" setting, it starts a fresh one. A new
 *           conversation is only written to disk when its first answer arrives (no empty files).
 *
 * `save = false` keeps sessions working but in RAM only (nothing written; existing files untouched).
 *
 * Events: 'changed' whenever the list changes (the Settings window refreshes).
 */
export class HistoryService extends EventEmitter {
  save = true;
  keepDays = 0;
  private conversations = new Map<string, Conversation>();
  private activeId: string | null = null;
  private writes: Promise<void> = Promise.resolve();

  private file(id: string) {
    if (!CONVERSATION_ID.test(id)) throw new Error('invalid conversation id');
    return path.join(paths.history, `${id}.json`);
  }

  /** Loads every saved conversation (small JSON files) and applies retention. */
  async init() {
    await ensureDir(paths.history);
    let names: string[] = [];
    try { names = await fs.readdir(paths.history); } catch { /* empty */ }
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      try {
        const c = parseConversation(JSON.parse(await fs.readFile(path.join(paths.history, name), 'utf8')));
        if (c && c.turns.length) this.conversations.set(c.id, c);
      } catch (e: any) {
        log.warn('history', `skipping unreadable ${name}:`, e?.message);
      }
    }
    // Resume the most recent conversation (still subject to the idle rule at the next question).
    const latest = [...this.conversations.values()].sort((a, b) => b.updatedAt - a.updatedAt)[0];
    this.activeId = latest?.id ?? null;
    await this.applyRetention();
    log.info('history', `${this.conversations.size} conversation(s) loaded`);
  }

  /**
   * The conversation the next question belongs to. Starts a new one when there is none
   * or the user has been idle longer than `newChatAfterMin`.
   */
  activeFor(newChatAfterMin: number, now = Date.now()): Conversation {
    const current = this.activeId ? this.conversations.get(this.activeId) : undefined;
    if (current && !isSessionExpired(current.updatedAt, now, newChatAfterMin)) return current;
    if (current) log.info('history', `idle > ${newChatAfterMin} min → new conversation`);
    return this.startNew(now);
  }

  /** Explicit "New conversation" (menu bar / History tab). */
  startNew(now = Date.now()): Conversation {
    // Drop the previous one if nothing was ever said in it.
    const prev = this.activeId ? this.conversations.get(this.activeId) : undefined;
    if (prev && prev.turns.length === 0) this.conversations.delete(prev.id);
    const c: Conversation = { id: newConversationId(now), title: '', startedAt: now, updatedAt: now, turns: [] };
    this.conversations.set(c.id, c);
    this.activeId = c.id;
    this.emit('changed');
    return c;
  }

  addTurn(conversationId: string, turn: Omit<HistoryTurn, 'id'>) {
    const c = this.conversations.get(conversationId);
    if (!c) return;                      // deleted while the answer was streaming
    c.turns.push({ ...turn, id: `t${c.turns.length + 1}` });
    c.updatedAt = turn.at;
    if (!c.title) c.title = makeTitle(turn.question);
    this.persist(c);
    this.emit('changed');
  }

  list(query = ''): ConversationSummary[] {
    return [...this.conversations.values()]
      .filter((c) => c.turns.length > 0 && matchesQuery(c, query))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((c) => summarize(c, this.activeId));
  }

  get(id: string): Conversation | null {
    return this.conversations.get(id) ?? null;
  }

  get count() {
    return this.list().length;
  }

  async delete(id: string) {
    if (!this.conversations.delete(id)) return false;
    if (this.activeId === id) this.activeId = null;   // the next question starts fresh
    await this.writes;
    await fs.rm(this.file(id), { force: true });
    this.emit('changed');
    return true;
  }

  async clear(): Promise<number> {
    const n = this.count;
    this.conversations.clear();
    this.activeId = null;
    await this.writes;
    let names: string[] = [];
    try { names = await fs.readdir(paths.history); } catch { /* none */ }
    await Promise.all(names.filter((n) => n.endsWith('.json') || n.endsWith('.tmp')).map((n) => fs.rm(path.join(paths.history, n), { force: true })));
    this.emit('changed');
    return n;
  }

  async applyRetention(now = Date.now()) {
    for (const id of expiredConversations([...this.conversations.values()], this.keepDays, now)) await this.delete(id);
  }

  flush() {
    return this.writes;
  }

  private persist(c: Conversation) {
    if (!this.save) return;
    const data = JSON.stringify(c, null, 2);
    const file = this.file(c.id);
    this.writes = this.writes.then(async () => {
      try {
        await ensureDir(paths.history);
        await fs.writeFile(`${file}.tmp`, data, { mode: 0o600 });
        await fs.rename(`${file}.tmp`, file);
      } catch (e: any) {
        log.error('history', 'save failed:', e?.message);
      }
    });
  }
}
