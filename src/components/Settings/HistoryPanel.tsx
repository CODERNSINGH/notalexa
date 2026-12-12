import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Conversation, ConversationSummary } from '../../../shared/history';
import type { Settings } from '../../../shared/types';
import { api } from '../../services/api';
import { Button, Row, Section, Select, Toggle } from './controls';

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function dayLabel(t: number): string {
  const d = new Date(t);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
}

/**
 * Settings → History. Every conversation saved on this Mac, grouped by day.
 * Click to read it; delete one, or all (two-step confirm, no system dialog).
 */
export function HistoryPanel({ settings, update, toast }: {
  settings: Settings;
  update: (patch: unknown) => void;
  toast: (msg: string) => void;
}) {
  const [list, setList] = useState<ConversationSummary[] | null>(null);
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [open, setOpen] = useState<Conversation | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);

  const refresh = useCallback(async () => setList(await api.listConversations(query)), [query]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => api.onHistoryChanged(() => void refresh()), [refresh]);
  useEffect(() => {
    if (!openId) { setOpen(null); return; }
    void api.getConversation(openId).then(setOpen);
  }, [openId, list]);
  useEffect(() => {
    if (!confirmAll) return;
    const t = setTimeout(() => setConfirmAll(false), 4000);
    return () => clearTimeout(t);
  }, [confirmAll]);

  const groups = useMemo(() => {
    const g: Array<{ day: string; items: ConversationSummary[] }> = [];
    for (const c of list ?? []) {
      const day = dayLabel(c.updatedAt);
      const last = g[g.length - 1];
      if (last && last.day === day) last.items.push(c);
      else g.push({ day, items: [c] });
    }
    return g;
  }, [list]);

  const remove = async (id: string) => {
    await api.deleteConversation(id);
    if (openId === id) setOpenId(null);
    toast('Conversation deleted.');
  };
  const removeAll = async () => {
    if (!confirmAll) { setConfirmAll(true); return; }
    const n = await api.clearConversations();
    setConfirmAll(false);
    setOpenId(null);
    toast(`Deleted ${n} conversation${n === 1 ? '' : 's'}.`);
  };

  return (
    <>
      <h2>History</h2>
      <Section footer={<>Saved only on this Mac in ~/Library/Application Support/notalexa/history (readable only by you). Nothing is uploaded.</>}>
        <Row label="Save conversations" detail="Off: nothing new is written to disk. Follow-up questions still work until you quit.">
          <Toggle checked={settings.history.save} onChange={(v) => update({ history: { save: v } })} />
        </Row>
        <Row label="Start a new conversation after" detail="If you haven't asked anything for this long, your next question starts a fresh chat with no earlier context.">
          <Select
            value={String(settings.history.newChatAfterMin)}
            onChange={(v) => update({ history: { newChatAfterMin: Number(v) } })}
            options={[5, 10, 15, 30, 60].map((m) => ({ value: String(m), label: m === 60 ? '1 hour idle' : `${m} minutes idle` }))}
          />
        </Row>
        <Row label="Keep history" detail="Older conversations are deleted automatically.">
          <Select
            value={String(settings.history.keepDays)}
            onChange={(v) => update({ history: { keepDays: Number(v) } })}
            options={[{ value: '0', label: 'Forever' }, { value: '90', label: '90 days' }, { value: '30', label: '30 days' }, { value: '7', label: '7 days' }]}
          />
        </Row>
        <Row label="New conversation" detail="Forget the current context now. Your next question starts fresh.">
          <Button onClick={async () => { await api.newConversation(); toast('Next question starts a new conversation.'); }}>Start new</Button>
        </Row>
      </Section>

      <div className="history-toolbar">
        <input
          className="search"
          type="search"
          placeholder="Search conversations"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search conversations"
        />
        <Button onClick={() => void removeAll()} disabled={!list?.length}>
          {confirmAll ? 'Click again to delete all' : 'Delete all'}
        </Button>
      </div>

      {list && list.length === 0 && (
        <p className="history-empty">{query ? 'No conversations match your search.' : 'No conversations yet. Hold fn and ask something.'}</p>
      )}

      {groups.map((g) => (
        <Section key={g.day} title={g.day}>
          {g.items.map((c) => (
            <div key={c.id} className={`conv ${openId === c.id ? 'open' : ''}`}>
              <div className="conv-head" onClick={() => setOpenId(openId === c.id ? null : c.id)} role="button" tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter') setOpenId(openId === c.id ? null : c.id); }}>
                <div className="conv-text">
                  <div className="conv-title">
                    {c.title}
                    {c.active && <span className="mem-tag">current</span>}
                  </div>
                  <div className="conv-meta">{time(c.startedAt)} · {c.turnCount} {c.turnCount === 1 ? 'question' : 'questions'}{openId !== c.id && c.preview ? ` · ${c.preview}` : ''}</div>
                </div>
                <button className="icon-del" title="Delete conversation" aria-label="Delete conversation"
                  onClick={(e) => { e.stopPropagation(); void remove(c.id); }}>
                  <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
              </div>
              {openId === c.id && open && (
                <div className="conv-body">
                  {open.turns.map((t) => (
                    <div key={t.id} className="turn">
                      <div className="bubble q">{t.question}</div>
                      <div className="bubble a">{t.answer}</div>
                      <div className="turn-meta">{time(t.at)} · {t.model}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </Section>
      ))}
    </>
  );
}
