import { globalShortcut } from 'electron';
import { EventEmitter } from 'node:events';
import type { Settings } from '../../shared/types';
import type { HelperEvent, NativeHelper } from './nativeHelper';
import { log } from './util';

/**
 * Push-to-talk input.
 *
 *  • Primary: the native helper's listen-only CGEventTap, which sees Fn/Globe (and right-hand
 *    modifiers / key combos) going DOWN and UP. Requires the Input Monitoring permission.
 *  • Fallback: an Electron global accelerator (default ⌃⌥Space) that toggles recording —
 *    press once to start, again to stop. Always registered, so it also works as a second
 *    trigger when the helper is fine.
 *  • Escape: reported by the helper while an interaction is visible; if the helper is not
 *    usable, Escape is registered as a global shortcut only for the duration of the interaction.
 *
 * Events: 'pttDown', 'pttUp', 'cancel', 'escape', 'toggle', 'stopSpeaking', 'status'
 */
export class KeyboardService extends EventEmitter {
  private settings!: Settings;
  private active = false;
  private escapeRegistered = false;
  private registered: string[] = [];
  toggleShortcutError: string | null = null;

  constructor(private helper: NativeHelper) {
    super();
    helper.on('key', (ev: Extract<HelperEvent, { type: 'key' }>) => {
      switch (ev.event) {
        case 'pttDown': this.emit('pttDown', ev.focus ?? null); break;
        case 'pttUp': this.emit('pttUp'); break;
        case 'chord':
        case 'pttCancel': this.emit('cancel', 'chord'); break;
        case 'escape': this.emit('escape'); break;
      }
    });
    helper.on('permission', () => { this.syncEscape(); this.emit('status'); });
    helper.on('ready', () => { this.configureHelper(); this.emit('status'); });
    helper.on('unavailable', () => { this.syncEscape(); this.emit('status'); });
  }

  get nativeReady(): boolean {
    return this.helper.available && this.helper.inputMonitoring === 'granted';
  }

  apply(settings: Settings) {
    this.settings = settings;
    this.configureHelper();
    this.registerShortcuts();
  }

  private configureHelper() {
    if (!this.settings || !this.helper.available) return;
    const t = this.settings.shortcuts.trigger;
    this.helper.send({ cmd: 'configure', enabled: true, trigger: { kind: t.kind, keyCode: t.keyCode, modifiers: t.modifiers } });
    this.helper.send({ cmd: 'start' });
    this.helper.send({ cmd: 'setActive', active: this.active });
  }

  requestPermission() {
    this.helper.send({ cmd: 'requestInputMonitoring' });
  }

  private registerShortcuts() {
    for (const acc of this.registered) globalShortcut.unregister(acc);
    this.registered = [];
    this.toggleShortcutError = null;
    const { toggleShortcut, stopSpeakingShortcut } = this.settings.shortcuts;
    const reg = (acc: string, fn: () => void): boolean => {
      if (!acc) return true;
      try {
        if (globalShortcut.register(acc, fn)) { this.registered.push(acc); return true; }
      } catch (e: any) {
        log.warn('keyboard', `invalid accelerator ${acc}: ${e?.message}`);
      }
      return false;
    };
    if (!reg(toggleShortcut, () => this.emit('toggle'))) {
      this.toggleShortcutError = `“${toggleShortcut}” is already used by another app or is invalid.`;
      log.warn('keyboard', this.toggleShortcutError);
    }
    if (stopSpeakingShortcut) reg(stopSpeakingShortcut, () => this.emit('stopSpeaking'));
    this.emit('status');
  }

  /** Called by the controller when the notch becomes visible / hidden. */
  setActive(active: boolean) {
    if (this.active === active) return;
    this.active = active;
    this.helper.send({ cmd: 'setActive', active });
    this.syncEscape();
  }

  private syncEscape() {
    const needFallback = this.active && !this.nativeReady;
    if (needFallback && !this.escapeRegistered) {
      this.escapeRegistered = globalShortcut.register('Escape', () => this.emit('escape'));
    } else if (!needFallback && this.escapeRegistered) {
      globalShortcut.unregister('Escape');
      this.escapeRegistered = false;
    }
  }

  dispose() {
    globalShortcut.unregisterAll();
  }
}
