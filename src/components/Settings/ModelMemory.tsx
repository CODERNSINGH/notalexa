import { useCallback, useEffect, useState } from 'react';
import type { KeepModelLoaded, LoadedModel, ModelMemory, Settings } from '../../../shared/types';
import { api } from '../../services/api';
import { Button, Row, Section, Select } from './controls';

const gb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

function untilText(m: LoadedModel): string {
  if (!m.expiresAt) return 'stays loaded';
  const min = Math.round((new Date(m.expiresAt).getTime() - Date.now()) / 60_000);
  return min <= 0 ? 'unloading now' : `auto-unloads in ${min} min`;
}

/**
 * Settings → AI Models → Memory.
 * Shows what the Ollama server holds in RAM right now and lets the user load / unload it.
 * Ollama is a separate server, so this works no matter how Ollama was started
 * (the Ollama app, `ollama serve` or `ollama run` in a terminal).
 */
export function ModelMemoryPanel({ settings, update, toast }: {
  settings: Settings;
  update: (patch: unknown) => void;
  toast: (msg: string) => void;
}) {
  const [mem, setMem] = useState<ModelMemory | null>(null);
  const [busy, setBusy] = useState<string | null>(null);   // model name being loaded/unloaded

  const refresh = useCallback(async () => setMem(await api.getModelMemory()), []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 3000);   // live while the tab is open
    return () => clearInterval(t);
  }, [refresh]);

  const run = async (name: string, action: () => Promise<{ ok: boolean; message?: string }>, done: string) => {
    setBusy(name);
    const r = await action();
    setBusy(null);
    toast(r.ok ? done : r.message ?? 'Something went wrong.');
    void refresh();
  };

  const selected = settings.ai.ollamaModel;
  const models = mem?.models ?? [];
  const total = models.reduce((a, m) => a + m.sizeBytes, 0);
  const selectedLoaded = models.some((m) => m.name === selected);

  return (
    <Section
      title="Memory"
      footer={<>The model lives inside the Ollama server, not in notalexa. Unloading frees its RAM instantly, even if Ollama was started from a terminal. It loads again automatically (a few seconds) the next time you ask something.</>}
    >
      <Row
        label="In memory now"
        detail={!mem ? 'Checking…' : !mem.running ? 'Ollama is not running, so no model is using memory.' : models.length === 0 ? 'No model loaded. 0 GB used.' : `${gb(total)} of ${gb(mem.systemRam)} RAM`}
      >
        {mem?.running && models.length > 1 && (
          <Button onClick={() => void run('*', () => api.unloadModel('*'), 'All models unloaded.')} disabled={!!busy}>Unload all</Button>
        )}
      </Row>
      {mem?.running && models.length > 0 && (
        <div className="memory-bar" aria-hidden>
          {models.map((m) => <span key={m.name} style={{ width: `${Math.min(100, (m.sizeBytes / mem.systemRam) * 100)}%` }} />)}
        </div>
      )}

      {models.map((m) => (
        <Row
          key={m.name}
          label={<><span className="mem-dot on" /> {m.name}{m.name === selected && <span className="mem-tag">in use</span>}</>}
          detail={[gb(m.sizeBytes), m.parameterSize, m.quantization, untilText(m)].filter(Boolean).join(' · ')}
        >
          <Button onClick={() => void run(m.name, () => api.unloadModel(m.name), `${m.name} unloaded. ${gb(m.sizeBytes)} freed.`)} disabled={!!busy}>
            {busy === m.name ? 'Unloading…' : 'Unload'}
          </Button>
        </Row>
      ))}

      {mem?.running && !selectedLoaded && (
        <Row label={<><span className="mem-dot" /> {selected}</>} detail="Not in memory. The first answer will take a few extra seconds while it loads.">
          <Button primary onClick={() => void run(selected, () => api.loadModel(selected), `${selected} loaded.`)} disabled={!!busy}>
            {busy === selected ? 'Loading…' : 'Load now'}
          </Button>
        </Row>
      )}

      <Row label="Keep model in memory" detail="After an answer, how long Ollama keeps the model loaded. Shorter = less RAM, slower next answer.">
        <Select<KeepModelLoaded>
          value={settings.ai.keepModelLoaded}
          onChange={(v) => update({ ai: { keepModelLoaded: v } })}
          options={[
            { value: 'answer', label: 'Unload after each answer' },
            { value: '5m', label: '5 minutes' },
            { value: '30m', label: '30 minutes' },
            { value: 'forever', label: 'Always (until unloaded)' },
          ]}
        />
      </Row>
    </Section>
  );
}
