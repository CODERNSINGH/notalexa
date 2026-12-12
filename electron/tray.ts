import { app, Menu, nativeImage, Tray } from 'electron';
import path from 'node:path';
import type { AssistantState, ModelMemory, Settings } from '../shared/types';

export const formatBytes = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

const PHASE_LABEL: Record<string, string> = {
  idle: 'Ready',
  listening: 'Listening…',
  transcribing: 'Transcribing…',
  thinking: 'Thinking…',
  answering: 'Answering…',
  done: 'Ready',
  error: 'Ready',
  closing: 'Ready',
};

export class MenuBar {
  private tray: Tray | null = null;
  private phase = 'idle';
  private memory: ModelMemory | null = null;
  private memoryTimer: NodeJS.Timeout | null = null;

  constructor(
    private actions: {
      toggleListening: () => void;
      stopSpeaking: () => void;
      openSettings: (tab?: string) => void;
      getSettings: () => Settings;
      nativeReady: () => boolean;
      newConversation: () => void;
      getModelMemory: () => Promise<ModelMemory>;
      loadModel: () => Promise<unknown>;
      unloadAllModels: () => Promise<unknown>;
    },
  ) {}

  create() {
    const dir = app.isPackaged ? path.join(process.resourcesPath, 'icons') : path.join(app.getAppPath(), 'assets', 'icons');
    const icon = nativeImage.createFromPath(path.join(dir, 'trayTemplate.png'));
    icon.setTemplateImage(true);
    this.tray = new Tray(icon);
    this.tray.setToolTip('notalexa — Your AI. One key away.');
    this.refresh();
    // Keep the "AI model: … in memory" line fresh (Ollama may unload on its own timer, or
    // another app / terminal may load something). Local HTTP, a few ms.
    void this.refreshMemory();
    this.memoryTimer = setInterval(() => void this.refreshMemory(), 15_000);
    this.memoryTimer.unref();
  }

  /** Re-reads what Ollama holds in RAM and rebuilds the menu. */
  async refreshMemory() {
    try { this.memory = await this.actions.getModelMemory(); } catch { this.memory = null; }
    this.refresh();
  }

  update(state: AssistantState) {
    if (state.phase === this.phase) return;
    this.phase = state.phase;
    this.refresh();
    if (state.phase === 'done' || state.phase === 'idle') void this.refreshMemory();
  }

  refresh() {
    if (!this.tray) return;
    const s = this.actions.getSettings();
    const native = this.actions.nativeReady();
    const hint = native ? `Hold ${s.shortcuts.trigger.label} to talk` : `Press ${s.shortcuts.toggleShortcut.replace(/\+/g, ' ')} to talk`;
    const menu = Menu.buildFromTemplate([
      { label: `notalexa — ${PHASE_LABEL[this.phase] ?? 'Ready'}`, enabled: false },
      { label: hint, enabled: false },
      { type: 'separator' },
      { label: this.phase === 'listening' ? 'Stop Listening' : 'Start Listening', click: () => this.actions.toggleListening() },
      { label: 'Stop Speaking', enabled: this.phase === 'answering', click: () => this.actions.stopSpeaking() },
      { label: 'New Conversation', click: () => this.actions.newConversation() },
      { label: 'Conversation History…', click: () => this.actions.openSettings('history') },
      { type: 'separator' },
      ...this.memoryItems(s),
      { type: 'separator' },
      { label: 'Setup & Permissions…', click: () => this.actions.openSettings('setup') },
      { label: 'Settings…', accelerator: 'Command+,', click: () => this.actions.openSettings() },
      { type: 'separator' },
      { label: 'Quit notalexa', accelerator: 'Command+Q', click: () => app.quit() },
    ]);
    this.tray.setContextMenu(menu);
  }

  private memoryItems(s: Settings): Electron.MenuItemConstructorOptions[] {
    const m = this.memory;
    if (!m || !m.running) return [{ label: 'AI model: Ollama not running', enabled: false }];
    const busy = this.phase !== 'idle' && this.phase !== 'done' && this.phase !== 'error';
    if (m.models.length === 0) {
      return [
        { label: 'AI model: not in memory (0 GB)', enabled: false },
        { label: `Load ${s.ai.ollamaModel}`, click: () => void this.actions.loadModel().finally(() => this.refreshMemory()) },
      ];
    }
    const total = m.models.reduce((a, x) => a + x.sizeBytes, 0);
    const names = m.models.map((x) => x.name).join(', ');
    return [
      { label: `AI model: ${names} — ${formatBytes(total)} RAM`, enabled: false },
      { label: `Unload to Free ${formatBytes(total)}`, enabled: !busy, click: () => void this.actions.unloadAllModels().finally(() => this.refreshMemory()) },
    ];
  }
}
