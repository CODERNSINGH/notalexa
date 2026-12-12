import { app, BrowserWindow, shell, WebPreferences } from 'electron';
import path from 'node:path';

export const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;

export function preloadPath() {
  return path.join(__dirname, 'preload.js');
}

export function secureWebPreferences(extra: Partial<WebPreferences> = {}): WebPreferences {
  return {
    preload: preloadPath(),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    spellcheck: false,
    devTools: !app.isPackaged,
    ...extra,
  };
}

export function loadPage(win: BrowserWindow, page: 'notch' | 'settings') {
  if (DEV_SERVER_URL) return win.loadURL(`${DEV_SERVER_URL}/${page}.html`);
  return win.loadFile(path.join(__dirname, '..', 'dist', `${page}.html`));
}

/** No navigation, no new windows. External links (docs) open in the default browser after validation. */
export function lockDown(win: BrowserWindow) {
  const allowed = (url: string) =>
    (DEV_SERVER_URL && url.startsWith(DEV_SERVER_URL)) || url.startsWith('file://');
  win.webContents.on('will-navigate', (e, url) => { if (!allowed(url)) e.preventDefault(); });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
}
