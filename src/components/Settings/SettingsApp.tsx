import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Catalogs, DependencyCheck, DownloadProgress, Settings, TriggerConfig } from '../../../shared/types';
import { api } from '../../services/api';
import { Button, Progress, Row, Section, Segmented, Select, Slider, Toggle } from './controls';
import { ShortcutRecorder } from './ShortcutRecorder';
import { ModelMemoryPanel } from './ModelMemory';
import { HistoryPanel } from './HistoryPanel';
import logo from '../../assets/logo.png';

type Tab = 'setup' | 'general' | 'ai' | 'history' | 'voice' | 'audio' | 'interaction' | 'privacy' | 'about';

const TABS: Array<{ id: Tab; label: string; icon: string }> = [
  { id: 'setup', label: 'Setup', icon: 'M8 1.5l1.6 1 1.9-.2.6 1.8 1.6 1-.6 1.8.6 1.8-1.6 1-.6 1.8-1.9-.2-1.6 1-1.6-1-1.9.2-.6-1.8-1.6-1 .6-1.8-.6-1.8 1.6-1 .6-1.8 1.9.2z M5.5 8l1.7 1.7L10.5 6.3' },
  { id: 'general', label: 'General', icon: 'M2 4h12M2 8h12M2 12h12' },
  { id: 'ai', label: 'AI Models', icon: 'M8 2l1.5 3.5L13 7l-3.5 1.5L8 12l-1.5-3.5L3 7l3.5-1.5z' },
  { id: 'history', label: 'History', icon: 'M8 1.5a6.5 6.5 0 1 1-6.1 4.3M1.5 2.5v3.3h3.3M8 4.5V8l2.5 1.5' },
  { id: 'voice', label: 'Voice', icon: 'M3 6v4M6 4v8M9 2v12M12 5v6' },
  { id: 'audio', label: 'Microphone', icon: 'M8 1.5a2 2 0 0 1 2 2v4a2 2 0 0 1-4 0v-4a2 2 0 0 1 2-2zM4 7.5a4 4 0 0 0 8 0M8 11.5v3' },
  { id: 'interaction', label: 'Interaction', icon: 'M5 2v8l2-2 1.5 4 1.5-.6L8.5 7.5H11z' },
  { id: 'privacy', label: 'Privacy', icon: 'M8 1.5l5 2v4c0 3.2-2.2 5.5-5 7-2.8-1.5-5-3.8-5-7v-4z' },
  { id: 'about', label: 'About', icon: 'M8 1.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM8 7v4.5M8 4.6v.1' },
];

const TRIGGERS: Array<{ id: string; t: TriggerConfig }> = [
  { id: 'fn', t: { kind: 'fn', keyCode: 63, modifiers: [], label: 'fn (Globe)' } },
  { id: 'ropt', t: { kind: 'modifier', keyCode: 61, modifiers: [], label: 'Right ⌥ Option' } },
  { id: 'rcmd', t: { kind: 'modifier', keyCode: 54, modifiers: [], label: 'Right ⌘ Command' } },
  { id: 'rctrl', t: { kind: 'modifier', keyCode: 62, modifiers: [], label: 'Right ⌃ Control' } },
  { id: 'ctrlshiftspace', t: { kind: 'combo', keyCode: 49, modifiers: ['ctrl', 'shift'], label: '⌃⇧ Space' } },
];

const triggerId = (t: TriggerConfig) =>
  TRIGGERS.find((x) => x.t.kind === t.kind && x.t.keyCode === t.keyCode && x.t.modifiers.join() === t.modifiers.join())?.id ?? 'fn';

const mb = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)} GB` : `${n} MB`);

export function SettingsApp() {
  const [tab, setTab] = useState<Tab>('setup');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [checks, setChecks] = useState<DependencyCheck[] | null>(null);
  const [catalogs, setCatalogs] = useState<Catalogs | null>(null);
  const [downloads, setDownloads] = useState<Record<string, DownloadProgress>>({});
  const [toast, setToast] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [c, cat] = await Promise.all([api.getDiagnostics(), api.getCatalogs()]);
    setChecks(c);
    setCatalogs(cat);
  }, []);

  useEffect(() => {
    void api.getSettings().then(setSettings);
    void refresh();
    const offs = [
      api.onSettings(setSettings),
      api.onDiagnostics((d) => { setChecks(d); void api.getCatalogs().then(setCatalogs); }),
      api.onDownloadProgress((p) => {
        setDownloads((prev) => {
          const next = { ...prev, [p.id]: p };
          if (p.done && !p.error) delete next[p.id];
          return next;
        });
        if (p.done) {
          if (p.error) setToast(`Download failed: ${p.error}`);
          void refresh();
        }
      }),
      api.onNavigate((t) => setTab(t as Tab)),
    ];
    // Re-check when the window regains focus (the user may have changed System Settings).
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => { offs.forEach((f) => f()); window.removeEventListener('focus', onFocus); };
  }, [refresh]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  const update = useCallback(async (patch: unknown) => {
    setSettings(await api.updateSettings(patch));
  }, []);

  const runAction = async (id: string) => {
    const res = await api.runAction(id);
    if (res.message) setToast(res.message);
    void refresh();
  };

  const download = async (kind: 'whisper' | 'ollama' | 'piper', id: string) => {
    const res = await api.download(kind, id);
    if (!res.ok && res.message) setToast(res.message);
    void refresh();
  };

  if (!settings) return <div className="loading" />;
  const s = settings;

  return (
    <div className="settings">
      <aside className="sidebar">
        <div className="drag" />
        <div className="brand">
          <img className="brand-mark" src={logo} alt="" />
          <div>
            <div className="brand-name">notalexa</div>
            <div className="brand-tag">Your AI. One key away.</div>
          </div>
        </div>
        <nav>
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
              <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden><path d={t.icon} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
              {t.label}
              {t.id === 'setup' && checks?.some((c) => c.state === 'error') && <span className="badge" />}
            </button>
          ))}
        </nav>
      </aside>

      <main className="pane">
        <div className="drag" />
        <div className="pane-inner">
          {tab === 'setup' && <SetupTab checks={checks} downloads={downloads} runAction={runAction} settings={s} />}

          {tab === 'general' && (
            <>
              <h2>General</h2>
              <Section title="Push-to-talk">
                <Row label="Hold to talk" detail="Hold this key, speak, release to send.">
                  <Select
                    value={triggerId(s.shortcuts.trigger)}
                    options={TRIGGERS.map((x) => ({ value: x.id, label: x.t.label }))}
                    onChange={(id) => update({ shortcuts: { trigger: TRIGGERS.find((x) => x.id === id)!.t } })}
                  />
                </Row>
                <Row label="Toggle shortcut" detail="Press once to start listening, again to send. Works without Input Monitoring.">
                  <ShortcutRecorder value={s.shortcuts.toggleShortcut} onChange={(v) => update({ shortcuts: { toggleShortcut: v } })} />
                </Row>
                <Row label="Stop speaking shortcut" detail="Optional. Interrupts the voice reply.">
                  <ShortcutRecorder allowEmpty value={s.shortcuts.stopSpeakingShortcut} onChange={(v) => update({ shortcuts: { stopSpeakingShortcut: v } })} />
                </Row>
              </Section>
              {s.shortcuts.trigger.kind === 'fn' && (
                <p className="callout">
                  Tip: set <b>System Settings → Keyboard → “Press Globe key to”</b> to <b>Do Nothing</b> so macOS doesn’t open the emoji picker or dictation when you tap fn.
                  <button className="link" onClick={() => runAction('open-keyboard-settings')}>Open Keyboard Settings</button>
                </p>
              )}
              <Section title="App">
                <Row label="Launch at login"><Toggle checked={s.general.launchAtLogin} onChange={(v) => update({ general: { launchAtLogin: v } })} /></Row>
                <Row label="Start minimized" detail="Open only the menu bar icon at launch."><Toggle checked={s.general.startMinimized} onChange={(v) => update({ general: { startMinimized: v } })} /></Row>
                <Row label="Notch animations"><Toggle checked={s.general.animations} onChange={(v) => update({ general: { animations: v } })} /></Row>
                <Row label="Show on" detail="Where the island appears when you press the key. It always opens on your current desktop (Space) and over full-screen apps.">
                  <Select value={s.general.display} onChange={(v) => update({ general: { display: v } })} options={[
                    { value: 'active', label: 'Screen you’re working on' },
                    { value: 'cursor', label: 'Screen with the pointer' },
                    { value: 'notch', label: 'Built-in display (notch)' },
                    { value: 'primary', label: 'Main display' },
                  ]} />
                </Row>
              </Section>
            </>
          )}

          {tab === 'ai' && (
            <>
              <h2>AI Models</h2>
              <Section title="Language model (Ollama)" footer={<>Models run locally in Ollama. Downloads come from the Ollama library.</>}>
                <ModelList
                  entries={catalogs?.ollama ?? []}
                  selected={s.ai.ollamaModel}
                  onSelect={(id) => update({ ai: { ollamaModel: id } })}
                  onDownload={(id) => download('ollama', id)}
                  downloads={downloads}
                  kind="ollama"
                />
              </Section>
              <ModelMemoryPanel settings={s} update={update} toast={setToast} />
              <Section title="Answers">
                <Row label="Response length">
                  <Segmented value={s.ai.responseLength} onChange={(v) => update({ ai: { responseLength: v } })} options={[
                    { value: 'brief', label: 'Brief' }, { value: 'balanced', label: 'Balanced' }, { value: 'detailed', label: 'Detailed' },
                  ]} />
                </Row>
                <Row label="Remember conversation" detail="Follow-up questions use the current conversation as context. A new conversation starts after you are idle (History tab).">
                  <Toggle checked={s.ai.rememberConversation} onChange={(v) => update({ ai: { rememberConversation: v } })} />
                </Row>
              </Section>
              <Section title="Speech recognition (whisper.cpp)" footer="Models download from huggingface.co/ggerganov/whisper.cpp. English-only models are faster and more accurate for English.">
                <ModelList
                  entries={catalogs?.whisper ?? []}
                  selected={s.ai.whisperModel}
                  onSelect={(id) => update({ ai: { whisperModel: id } })}
                  onDownload={(id) => download('whisper', id)}
                  downloads={downloads}
                  kind="whisper"
                />
                {!s.ai.whisperModel.endsWith('.en') && (
                  <Row label="Language">
                    <Select value={s.ai.whisperLanguage} onChange={(v) => update({ ai: { whisperLanguage: v } })} options={[
                      { value: 'auto', label: 'Detect automatically' }, { value: 'en', label: 'English' }, { value: 'de', label: 'German' },
                      { value: 'es', label: 'Spanish' }, { value: 'fr', label: 'French' }, { value: 'hi', label: 'Hindi' },
                      { value: 'it', label: 'Italian' }, { value: 'ja', label: 'Japanese' }, { value: 'pt', label: 'Portuguese' }, { value: 'zh', label: 'Chinese' },
                    ]} />
                  </Row>
                )}
              </Section>
            </>
          )}

          {tab === 'voice' && (
            <>
              <h2>Voice</h2>
              <Section>
                <Row label="Speak answers"><Toggle checked={s.voice.enabled} onChange={(v) => update({ voice: { enabled: v } })} /></Row>
                <Row label="Engine">
                  <Segmented value={s.voice.engine} onChange={(v) => update({ voice: { engine: v } })} options={[
                    { value: 'piper', label: 'Piper (neural)' }, { value: 'system', label: 'macOS voice' },
                  ]} />
                </Row>
                {s.voice.engine === 'system' && (
                  <Row label="System voice">
                    <Select value={s.voice.systemVoice} onChange={(v) => update({ voice: { systemVoice: v } })} options={[
                      { value: '', label: 'System default' }, ...(catalogs?.systemVoices ?? []).map((v) => ({ value: v, label: v })),
                    ]} />
                  </Row>
                )}
                <Row label="Speed"><Slider value={s.voice.speed} min={0.6} max={1.6} step={0.05} format={(v) => `${v.toFixed(2)}×`} onChange={(v) => update({ voice: { speed: v } })} /></Row>
                <Row label="Volume"><Slider value={s.voice.volume} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => update({ voice: { volume: v } })} /></Row>
                <Row label="Preview"><Button onClick={async () => { const r = await api.testVoice(); if (!r.ok) setToast(r.message ?? 'Voice failed'); }}>Play sample</Button></Row>
              </Section>
              {s.voice.engine === 'piper' && (
                <Section title="Piper voices" footer="Voices download from huggingface.co/rhasspy/piper-voices. Each voice has its own license — see its MODEL_CARD before redistributing.">
                  <ModelList
                    entries={catalogs?.piper ?? []}
                    selected={s.voice.piperVoice}
                    onSelect={(id) => update({ voice: { piperVoice: id } })}
                    onDownload={(id) => download('piper', id)}
                    downloads={downloads}
                    kind="piper"
                  />
                </Section>
              )}
            </>
          )}

          {tab === 'audio' && <AudioTab settings={s} update={update} />}

          {tab === 'interaction' && (
            <>
              <h2>Interaction</h2>
              <Section>
                <Row label="Haptic feedback" detail="Subtle trackpad taps on Force Touch trackpads (only felt while touching the trackpad).">
                  <Toggle checked={s.interaction.haptics} onChange={(v) => update({ interaction: { haptics: v } })} />
                </Row>
                <Row label="Collapse automatically" detail="Hide the answer after it finishes.">
                  <Toggle checked={s.interaction.autoCollapse} onChange={(v) => update({ interaction: { autoCollapse: v } })} />
                </Row>
                {s.interaction.autoCollapse && (
                  <Row label="Keep answer visible for">
                    <Slider value={s.interaction.collapseDelay} min={2} max={30} step={1} format={(v) => `${v}s`} onChange={(v) => update({ interaction: { collapseDelay: v } })} />
                  </Row>
                )}
                <Row label="Timeout" detail="Longest recording, and longest wait for each AI stage.">
                  <Slider value={s.interaction.timeout} min={15} max={180} step={5} format={(v) => `${v}s`} onChange={(v) => update({ interaction: { timeout: v } })} />
                </Row>
                <Row label="Allow interruption" detail="Pressing the key while notalexa answers starts a new question.">
                  <Toggle checked={s.interaction.allowInterruption} onChange={(v) => update({ interaction: { allowInterruption: v } })} />
                </Row>
              </Section>
            </>
          )}

          {tab === 'privacy' && (
            <>
              <h2>Privacy</h2>
              <Section footer="notalexa never sends your audio or questions to the internet. The only network requests are model downloads you start yourself.">
                <Row label="Local-only processing" detail="Speech recognition, the language model and the voice all run on this Mac.">
                  <Toggle checked={s.privacy.localOnly} onChange={() => setToast('Local-only processing is always on in this version.')} />
                </Row>
                <Row label="Keep recordings" detail="Off: audio is deleted right after transcription.">
                  <Toggle checked={s.privacy.keepRecordings} onChange={(v) => update({ privacy: { keepRecordings: v } })} />
                </Row>
              </Section>
              <Section>
                <Row label="Conversation history" detail="Saved on this Mac only. View, search and delete in History.">
                  <Button onClick={() => setTab('history')}>Open History</Button>
                </Row>
                <Row label="Audio files" detail="Temporary recordings, kept recordings and synthesized speech.">
                  <Button onClick={async () => { const r = await api.deleteAudio(); setToast(`Deleted ${r.removed} file(s).`); }}>Delete all</Button>
                </Row>
              </Section>
            </>
          )}

          {tab === 'history' && <HistoryPanel settings={s} update={update} toast={setToast} />}

          {tab === 'about' && (
            <>
              <h2>About</h2>
              <Section>
                <Row label="notalexa" detail="A local-first voice assistant for the MacBook notch.">0.1.0</Row>
                <Row label="Speech recognition">whisper.cpp (MIT)</Row>
                <Row label="Language model">Ollama (MIT) · model licenses vary</Row>
                <Row label="Voice">Piper (GPL-3.0, run as a separate process)</Row>
              </Section>
              <p className="callout">Hold <b>{s.shortcuts.trigger.label}</b>, speak, release. Press <b>Esc</b> to cancel.</p>
            </>
          )}
        </div>
      </main>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

function SetupTab({ checks, downloads, runAction, settings }: {
  checks: DependencyCheck[] | null; downloads: Record<string, DownloadProgress>; runAction: (id: string) => void; settings: Settings;
}) {
  const ready = checks && !checks.some((c) => c.state === 'error');
  const active = Object.values(downloads);
  return (
    <>
      <h2>Setup</h2>
      <div className={`hero ${ready ? 'ready' : ''}`}>
        <img className="hero-logo" src={logo} alt="notalexa" />
        <div>
          <div className="hero-title">{checks == null ? 'Checking…' : ready ? 'Ready' : 'A few things to set up'}</div>
          <div className="hero-sub">
            {ready ? <>Hold <b>{settings.shortcuts.trigger.label}</b> (or press <b>{settings.shortcuts.toggleShortcut.replace(/\+/g, ' ')}</b>) and speak.</> : 'Everything runs on your Mac. No accounts, no API keys.'}
          </div>
        </div>
      </div>
      <Section>
        {(checks ?? []).map((c) => (
          <Row key={c.id} label={<span className="check-label"><span className={`status ${c.state}`} />{c.label}</span>} detail={c.detail}>
            {c.action && <Button primary={c.state === 'error'} onClick={() => runAction(c.action!.id)}>{c.action.label}</Button>}
          </Row>
        ))}
      </Section>
      {active.length > 0 && (
        <Section title="Downloads">
          {active.map((d) => (
            <Row key={d.id} label={d.id.replace(/^[a-z]+:/, '')} detail={d.error ?? `${d.status}${d.total ? ` · ${Math.round((d.received / d.total) * 100)}%` : ''}`}>
              <Progress value={d.total ? d.received / d.total : 0} />
            </Row>
          ))}
        </Section>
      )}
    </>
  );
}

function ModelList({ entries, selected, onSelect, onDownload, downloads, kind }: {
  entries: Catalogs['whisper']; selected: string; onSelect: (id: string) => void; onDownload: (id: string) => void;
  downloads: Record<string, DownloadProgress>; kind: string;
}) {
  return (
    <>
      {entries.map((e) => {
        const d = downloads[`${kind}:${e.id}`];
        const isSel = e.id === selected || (kind === 'ollama' && `${e.id}:latest` === selected);
        return (
          <div key={e.id} className={`model ${isSel ? 'selected' : ''}`}>
            <button className="radio" disabled={!e.installed} onClick={() => onSelect(e.id)} aria-label={`Use ${e.label}`}>
              <span />
            </button>
            <div className="model-text">
              <div className="row-label">{e.label} {e.note && <span className="tag">{e.note}</span>}</div>
              <div className="row-detail">{e.id}{e.sizeMB ? ` · ${mb(e.sizeMB)}` : ''}</div>
              {d && !d.done && <Progress value={d.total ? d.received / d.total : 0} />}
            </div>
            <div className="row-control">
              {e.installed
                ? (isSel ? <span className="in-use">In use</span> : <Button onClick={() => onSelect(e.id)}>Use</Button>)
                : <Button disabled={!!d && !d.done} onClick={() => onDownload(e.id)}>{d && !d.done ? 'Downloading…' : 'Download'}</Button>}
            </div>
          </div>
        );
      })}
    </>
  );
}

function AudioTab({ settings: s, update }: { settings: Settings; update: (p: unknown) => void }) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const load = () => navigator.mediaDevices.enumerateDevices().then((d) => setDevices(d.filter((x) => x.kind === 'audioinput' && x.deviceId !== 'default')));
    void load();
    navigator.mediaDevices.addEventListener('devicechange', load);
    return () => navigator.mediaDevices.removeEventListener('devicechange', load);
  }, []);
  const options = useMemo(() => [
    { value: '', label: 'System default' },
    ...devices.map((d, i) => ({ value: d.deviceId, label: d.label || `Microphone ${i + 1}` })),
  ], [devices]);
  return (
    <>
      <h2>Microphone</h2>
      <Section>
        <Row label="Input device"><Select value={s.audio.microphoneId} options={options} onChange={(v) => update({ audio: { microphoneId: v } })} /></Row>
        <Row label="Visualizer sensitivity" detail="How strongly the waveform reacts to your voice.">
          <Slider value={s.audio.sensitivity} min={0.5} max={3} step={0.1} format={(v) => `${v.toFixed(1)}×`} onChange={(v) => update({ audio: { sensitivity: v } })} />
        </Row>
        <Row label="Level smoothing" detail="Higher is calmer, lower is snappier.">
          <Slider value={s.audio.smoothing} min={0} max={0.95} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => update({ audio: { smoothing: v } })} />
        </Row>
      </Section>
    </>
  );
}
