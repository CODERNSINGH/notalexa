import { app, BrowserWindow } from 'electron';
import { loadPage, lockDown, secureWebPreferences } from './common';

let win: BrowserWindow | null = null;

export function openSettingsWindow(tab?: string): BrowserWindow {
  if (win && !win.isDestroyed()) {
    if (tab) win.webContents.send('settings:navigate', tab);
    win.show();
    win.focus();
    app.focus({ steal: true });
    return win;
  }
  win = new BrowserWindow({
    width: 820,
    height: 620,
    minWidth: 720,
    minHeight: 520,
    show: false,
    title: 'notalexa Settings',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    vibrancy: 'sidebar',
    visualEffectState: 'followWindow',
    backgroundColor: '#00000000',
    webPreferences: secureWebPreferences(),
  });
  lockDown(win);
  void loadPage(win, 'settings');
  win.once('ready-to-show', () => {
    win?.show();
    app.focus({ steal: true });
    if (tab) win?.webContents.send('settings:navigate', tab);
  });
  win.on('closed', () => { win = null; });
  return win;
}

export function settingsWindow() {
  return win && !win.isDestroyed() ? win : null;
}
