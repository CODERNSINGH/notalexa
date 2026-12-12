// Preload — the only bridge between web content and the main process.
// Exposes a fixed, typed API (no raw ipcRenderer, no Node) on window.notalexa.

import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';
import { IPC, NotalexaAPI } from '../shared/ipc';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

const api: NotalexaAPI = {
  platform: process.platform,
  getState: () => ipcRenderer.invoke(IPC.getState),
  getGeometry: () => ipcRenderer.invoke(IPC.getGeometry),
  onState: (cb) => subscribe(IPC.state, cb),
  onGeometry: (cb) => subscribe(IPC.geometry, cb),
  onCaptureStart: (cb) => subscribe(IPC.captureStart, cb),
  onCaptureStop: (cb) => subscribe(IPC.captureStop, cb),
  onCaptureCancel: (cb) => subscribe(IPC.captureCancel, cb),
  onPlaybackEnvelope: (cb) => subscribe(IPC.playbackEnvelope, cb),
  captureStarted: (sessionId) => ipcRenderer.send(IPC.captureStarted, sessionId),
  sendAudio: (a) => ipcRenderer.invoke(IPC.captureAudio, a),
  captureError: (sessionId, code, message) => ipcRenderer.send(IPC.captureError, sessionId, code, message),
  dismiss: () => ipcRenderer.send(IPC.dismiss),
  stopSpeaking: () => ipcRenderer.send(IPC.stopSpeaking),
  setMouseCapture: (capture) => ipcRenderer.send(IPC.setMouseCapture, capture),
  collapsed: (sessionId) => ipcRenderer.send(IPC.collapsed, sessionId),
  getSettings: () => ipcRenderer.invoke(IPC.getSettings),
  updateSettings: (patch) => ipcRenderer.invoke(IPC.updateSettings, patch),
  onSettings: (cb) => subscribe(IPC.settingsChanged, cb),
  getDiagnostics: () => ipcRenderer.invoke(IPC.getDiagnostics),
  onDiagnostics: (cb) => subscribe(IPC.diagnosticsChanged, cb),
  runAction: (id) => ipcRenderer.invoke(IPC.runAction, id),
  getCatalogs: () => ipcRenderer.invoke(IPC.getCatalogs),
  download: (kind, id) => ipcRenderer.invoke(IPC.download, kind, id),
  onDownloadProgress: (cb) => subscribe(IPC.downloadProgress, cb),
  listConversations: (query) => ipcRenderer.invoke(IPC.historyList, query),
  getConversation: (id) => ipcRenderer.invoke(IPC.historyGet, id),
  deleteConversation: (id) => ipcRenderer.invoke(IPC.historyDelete, id),
  clearConversations: () => ipcRenderer.invoke(IPC.historyClear),
  newConversation: () => ipcRenderer.invoke(IPC.historyNew),
  onHistoryChanged: (cb) => subscribe(IPC.historyChanged, cb),
  deleteAudio: () => ipcRenderer.invoke(IPC.deleteAudio),
  testVoice: () => ipcRenderer.invoke(IPC.testVoice),
  getModelMemory: () => ipcRenderer.invoke(IPC.modelMemory),
  loadModel: (name) => ipcRenderer.invoke(IPC.loadModel, name),
  unloadModel: (name) => ipcRenderer.invoke(IPC.unloadModel, name),
  openExternal: (url) => ipcRenderer.invoke(IPC.openExternal, url),
  openSettings: (tab) => ipcRenderer.send(IPC.openSettings, tab),
  onNavigate: (cb) => subscribe(IPC.settingsNavigate, cb),
};

contextBridge.exposeInMainWorld('notalexa', api);
