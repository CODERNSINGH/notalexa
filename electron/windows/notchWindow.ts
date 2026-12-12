import { BrowserWindow, screen } from 'electron';
import { EventEmitter } from 'node:events';
import { computeNotchGeometry, inferNotch, pickScreen, ScreenDescriptor } from '../../shared/geometry';
import { IPC } from '../../shared/ipc';
import type { NotchGeometry, Settings } from '../../shared/types';
import type { FocusPoint, NativeHelper } from '../services/nativeHelper';
import { log } from '../services/util';
import { loadPage, lockDown, secureWebPreferences } from './common';

/**
 * NotchWindowService — a transparent, frameless, click-through panel that sits over the
 * MacBook notch. The renderer draws an island that grows out of the hardware notch; the rest
 * of the window is fully transparent and ignores the mouse.
 *
 * Geometry comes from the native helper (NSScreen.safeAreaInsets + auxiliaryTopLeft/RightArea,
 * the only reliable source of notch size). Without the helper, it is inferred from Electron's
 * display info. Recomputed on every display change.
 *
 * Follows the user: on every open it moves to the screen of the window you're working in
 * (or the pointer's screen), and it is pinned to every Space + full-screen apps, so it
 * always appears on the desktop you're looking at — never pulls you to another one.
 */
export class NotchWindowService extends EventEmitter {
  win: BrowserWindow | null = null;
  geometry: NotchGeometry | null = null;
  private display: Settings['general']['display'] = 'notch';
  private loaded: Promise<void> | null = null;

  constructor(private helper: NativeHelper) {
    super();
    helper.on('screens', () => this.reposition());
  }

  /** Must be called after app 'ready' (the screen module is unavailable before). */
  create() {
    const onDisplay = () => {
      // Ask the helper for fresh geometry; fall back to Electron's numbers immediately.
      if (!this.helper.send({ cmd: 'screens' })) this.reposition();
    };
    screen.on('display-added', onDisplay);
    screen.on('display-removed', onDisplay);
    screen.on('display-metrics-changed', onDisplay);

    const win = new BrowserWindow({
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      roundedCorners: false,
      enableLargerThanScreen: true,
      type: 'panel',
      title: 'notalexa',
      webPreferences: secureWebPreferences({ backgroundThrottling: false }),
    });
    this.pinToAllSpaces(win);
    win.setIgnoreMouseEvents(true, { forward: true });
    lockDown(win);
    this.win = win;
    this.loaded = loadPage(win, 'notch').then(() => undefined);
    win.webContents.on('render-process-gone', (_e, d) => {
      log.error('notch', 'renderer gone:', d.reason);
      this.emit('crashed');
      if (!win.isDestroyed()) { this.loaded = loadPage(win, 'notch').then(() => undefined); }
    });
    this.reposition();
    return win;
  }

  /**
   * Above the menu bar, on every Space (desktop 1, 2, 3…), including full-screen apps.
   * macOS can drop these flags from a hidden panel, so they are re-applied before every show.
   */
  private pinToAllSpaces(win: BrowserWindow) {
    win.setAlwaysOnTop(true, 'screen-saver', 1);
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  }

  /** Where the user is working right now (asks the native helper; null if unavailable). */
  locateUser(): Promise<FocusPoint | null> {
    return this.helper.available ? this.helper.focus() : Promise.resolve(null);
  }

  setDisplayPreference(pref: Settings['general']['display']) {
    if (this.display !== pref) {
      this.display = pref;
      this.reposition();
    }
  }

  private screens(): ScreenDescriptor[] {
    const electronDisplays = screen.getAllDisplays();
    if (this.helper.available && this.helper.screens.length) {
      // Keep only screens Electron also knows (ids are CGDirectDisplayIDs on both sides).
      const ids = new Set(electronDisplays.map((d) => d.id));
      const list = this.helper.screens.filter((s) => ids.has(s.id));
      if (list.length) return list;
    }
    return electronDisplays.map((d) => {
      const menuBarHeight = Math.max(0, d.workArea.y - d.bounds.y);
      return {
        id: d.id,
        frame: d.bounds,
        menuBarHeight,
        builtin: d.internal,
        notch: inferNotch({ width: d.bounds.width, menuBarHeight, internal: d.internal }),
      };
    });
  }

  reposition(focus?: FocusPoint | null) {
    if (!this.win || this.win.isDestroyed()) return;
    const cursor = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const active = focus ? screen.getDisplayNearestPoint({ x: Math.round(focus.x), y: Math.round(focus.y) }) : null;
    const target = pickScreen(this.screens(), this.display, cursor?.id ?? null, screen.getPrimaryDisplay().id, active?.id ?? cursor?.id ?? null);
    if (!target) return;
    const g = computeNotchGeometry(target);
    const changed = JSON.stringify(g) !== JSON.stringify(this.geometry);
    this.geometry = g;
    if (changed) {
      this.win.setBounds(g.window, false);
      this.win.webContents.send(IPC.geometry, g);
      log.info('notch', `placed on display ${target.id}`, g.hasHardwareNotch ? 'hardware notch' : 'virtual notch', g.notch);
    }
  }

  /** Opens on the right screen (synchronously, before the renderer starts animating). */
  async show(focus?: FocusPoint | null) {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    if (!win.isVisible()) this.reposition(focus);   // never jump while already open
    await this.loaded;
    if (win.isDestroyed()) return;
    if (!win.isVisible()) {
      this.pinToAllSpaces(win);
      win.showInactive();
    }
  }

  hide() {
    if (!this.win || this.win.isDestroyed()) return;
    this.setMouseCapture(false);
    this.win.hide();
  }

  setMouseCapture(capture: boolean) {
    if (!this.win || this.win.isDestroyed()) return;
    this.win.setIgnoreMouseEvents(!capture, { forward: true });
  }

  send(channel: string, payload: unknown) {
    if (this.win && !this.win.isDestroyed()) this.win.webContents.send(channel, payload);
  }
}
