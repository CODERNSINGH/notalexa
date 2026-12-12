// ═════════════════════════════════════════════════════════════════════════════
//  notalexa — main process entry point.  THE SYSTEM DESIGN, IN ONE PICTURE:
// ═════════════════════════════════════════════════════════════════════════════
//
//   ┌──────────── INPUT ────────────┐   ┌────────── BRAIN ──────────┐   ┌──────── OUTPUT ────────┐
//   │ NativeHelper (Swift)          │   │ AssistantController       │   │ NotchWindowService     │
//   │   fn down/up, Esc, notch size │──►│   owns the state machine  │──►│   island UI over notch │
//   │ KeyboardService               │   │   (shared/stateMachine)   │   │ PlaybackService        │
//   │   fn hold / ⌃⌥Space fallback  │   │   runs the AI pipeline    │   │   afplay, Stop, queue  │
//   │ Notch renderer: mic capture   │   │                           │   │ HapticService          │
//   └───────────────────────────────┘   └─────────────┬─────────────┘   └────────────────────────┘
//                                                     │ uses
//          ┌──────────────────────┬───────────────────┼────────────────────┬───────────────────┐
//          ▼                      ▼                   ▼                    ▼                   ▼
//    AudioService     SpeechRecognitionService    LLMService          TTSService        SettingsService
//    WAV → temp file  whisper.cpp (warm server)   Ollama (streaming)  Piper / macOS     settings.json
//
//   ONE QUESTION:  fn down → listening → fn up → WAV → whisper → text → Ollama (tokens stream
//   into the notch) → sentences → Piper → afplay → done → auto-collapse.
//
//   RULES OF THE DESIGN
//   1. Main process = single source of truth. Renderers only draw state and capture the mic.
//   2. Every service does ONE job and knows nothing about the UI.
//   3. Heavy AI work runs in separate processes (whisper, Ollama, Piper) → UI never freezes.
//   4. Everything is local. The only network calls are model downloads the user starts.
//   5. Renderers are sandboxed; they talk to main only through the typed API in preload.ts.
//
//  Full explanation: guide/ folder (start with guide/README.md).
// ═════════════════════════════════════════════════════════════════════════════

import { app, BrowserWindow, dialog, session, systemPreferences } from 'electron';
import { IPC } from '../shared/ipc';
import type { Settings } from '../shared/types';
import { AssistantController } from './assistantController';
import { registerIpc } from './ipc/handlers';
import { AudioService } from './services/audioService';
import { DiagnosticsService } from './services/diagnosticsService';
import { HapticService } from './services/hapticService';
import { KeyboardService } from './services/keyboardService';
import { keepAliveFor, LLMService } from './services/llmService';
import { HistoryService } from './services/historyService';
import { NativeHelper } from './services/nativeHelper';
import { PlaybackService } from './services/playbackService';
import { SettingsService } from './services/settingsService';
import { SpeechRecognitionService } from './services/speechRecognitionService';
import { TTSService } from './services/ttsService';
import { log } from './services/util';
import { MenuBar } from './tray';
import { NotchWindowService } from './windows/notchWindow';
import { openSettingsWindow, settingsWindow } from './windows/settingsWindow';

app.setName('notalexa');

// Development only: --data-dir=/path runs with a separate data folder (settings, history,
// models), e.g. for demos and documentation screenshots. Ignored in packaged builds.
const dataDirArg = process.argv.find((a) => a.startsWith('--data-dir='));
if (dataDirArg && !app.isPackaged) app.setPath('userData', dataDirArg.slice('--data-dir='.length));

if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  // Supported: Apple Silicon Macs only (see README).
  app.whenReady().then(() => {
    dialog.showErrorBox('notalexa', 'notalexa requires a Mac with Apple Silicon (M1 or later).');
    app.quit();
  });
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  main();
}

function main() {
  // Menu-bar app: no Dock icon.
  app.dock?.hide();

  const settings = new SettingsService();
  const helper = new NativeHelper();
  const keyboard = new KeyboardService(helper);
  const haptics = new HapticService(helper);
  const audio = new AudioService();
  const stt = new SpeechRecognitionService();
  const llm = new LLMService();
  const tts = new TTSService();
  const playback = new PlaybackService();
  const notch = new NotchWindowService(helper);
  const history = new HistoryService();
  const controller = new AssistantController(notch, keyboard, audio, stt, llm, tts, playback, haptics, history);
  const diagnostics = new DiagnosticsService(helper, keyboard, stt, llm, tts);
  const openSettings = (tab?: string) => openSettingsWindow(tab);
  const menuBar = new MenuBar({
    toggleListening: () => void controller.toggle(),
    stopSpeaking: () => controller.stopSpeaking(),
    openSettings,
    getSettings: () => settings.get(),
    nativeReady: () => keyboard.nativeReady,
    newConversation: () => controller.newConversation(),
    getModelMemory: () => llm.memory(),
    loadModel: () => llm.load().catch((e) => log.warn('llm', 'load failed:', e?.message)),
    unloadAllModels: () => llm.unloadAll().catch((e) => log.warn('llm', 'unload failed:', e?.message)),
  });

  const applySettings = (s: Settings, prev?: Settings) => {
    keyboard.apply(s);
    haptics.enabled = s.interaction.haptics;
    audio.keepRecordings = s.privacy.keepRecordings;
    stt.model = s.ai.whisperModel;
    stt.language = s.ai.whisperModel.endsWith('.en') ? 'en' : s.ai.whisperLanguage;
    stt.binaryOverride = s.paths.whisperBinary;
    if (prev && (prev.ai.whisperModel !== s.ai.whisperModel || prev.ai.whisperLanguage !== s.ai.whisperLanguage || prev.paths.whisperBinary !== s.paths.whisperBinary)) stt.reset();
    llm.host = s.ai.ollamaHost;
    llm.model = s.ai.ollamaModel;
    llm.keepAlive = keepAliveFor(s.ai.keepModelLoaded);
    tts.apply(s);
    playback.volume = s.voice.volume;
    notch.setDisplayPreference(s.general.display);
    controller.applySettings(s);
    diagnostics.apply(s);
    if (app.isPackaged && app.getLoginItemSettings().openAtLogin !== s.general.launchAtLogin) {
      try { app.setLoginItemSettings({ openAtLogin: s.general.launchAtLogin }); } catch (e) { log.warn('app', 'login item:', e); }
    }
    menuBar.refresh();
  };

  const broadcast = (channel: string, payload: unknown) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, payload);
  };
  const pushDiagnostics = async () => {
    const w = settingsWindow();
    if (w) w.webContents.send(IPC.diagnosticsChanged, await diagnostics.checks());
    menuBar.refresh();
  };

  app.whenReady().then(async () => {
    const s = settings.load();

    // Microphone only for our own pages; every other permission is denied.
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
      const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
      cb(permission === 'media' && mediaTypes.every((t) => t === 'audio'));
    });
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');

    await audio.init();
    history.save = s.history.save;
    history.keepDays = s.history.keepDays;
    await history.init();
    history.on('changed', () => broadcast(IPC.historyChanged, null));
    helper.start();
    notch.create();
    applySettings(s);
    menuBar.create();

    registerIpc({
      controller, settings, diagnostics, audio, tts, playback, llm, history,
      onModelMemoryChanged: () => void menuBar.refreshMemory(),
      notchWindow: () => notch.win,
      openSettings,
      setMouseCapture: (c) => notch.setMouseCapture(c),
      getGeometry: () => notch.geometry,
    });

    settings.on('changed', (next: Settings, prev: Settings) => {
      applySettings(next, prev);
      broadcast(IPC.settingsChanged, next);
      void pushDiagnostics();
    });
    controller.on('state', (st) => menuBar.update(st));
    diagnostics.on('progress', (p) => broadcast(IPC.downloadProgress, p));
    diagnostics.on('changed', () => void pushDiagnostics());
    keyboard.on('status', () => void pushDiagnostics());

    // Ask for the microphone up front so the first push-to-talk isn't interrupted by a prompt.
    if (systemPreferences.getMediaAccessStatus('microphone') === 'not-determined') {
      void systemPreferences.askForMediaAccess('microphone').then(() => pushDiagnostics());
    }

    // First run, or something essential missing → open Setup.
    await helper.whenReady();
    // The tap is started on 'configure'; give it a moment to report 'granted'.
    if (helper.inputMonitoring === 'granted') await new Promise((r) => setTimeout(r, 100));
    const checks = await diagnostics.checks();
    const broken = checks.some((c) => c.state === 'error');
    // Development only: --settings-tab=history opens Settings on that tab.
    const tabArg = process.argv.find((a) => a.startsWith('--settings-tab='));
    if (tabArg && !app.isPackaged) openSettings(tabArg.slice('--settings-tab='.length));
    else if (!s.general.startMinimized || broken) openSettings(broken ? 'setup' : undefined);
    log.info('app', `ready — ${checks.map((c) => `${c.id}:${c.state}`).join(' ')}`);

    // Development microphone test: --mic-test=5 records from the real mic for 5 s, then submits
    // (same path as holding the key). Never available in packaged builds.
    const micArg = process.argv.find((a) => a.startsWith('--mic-test='));
    if (micArg && !app.isPackaged) {
      const seconds = Math.min(30, Math.max(1, Number(micArg.split('=')[1]) || 5));
      controller.pttDown();
      setTimeout(() => controller.pttUp(), seconds * 1000);
    }

    // Development self-test (never available in packaged builds): --selftest=/path/to/speech.wav
    const selfTestArg = process.argv.find((a) => a.startsWith('--selftest='));
    if (selfTestArg && !app.isPackaged) {
      const { readFile } = await import('node:fs/promises');
      const wav = new Uint8Array(await readFile(selfTestArg.slice('--selftest='.length)));
      const started = Date.now();
      const result = await controller.selfTest(wav);
      log.info('selftest', JSON.stringify({ phase: result.phase, transcript: result.transcript, response: result.response, error: result.error, ms: Date.now() - started }));
      if (process.argv.includes('--selftest-quit')) {
        setTimeout(() => app.quit(), 1500 + (playback.isPlaying ? 15000 : 0));
      }
    }
  });

  app.on('second-instance', () => openSettings());
  app.on('activate', () => openSettings());
  // Menu-bar app: closing the settings window does not quit.
  app.on('window-all-closed', () => { /* keep running */ });

  let quitting = false;
  app.on('before-quit', (e) => {
    if (quitting) return;
    quitting = true;
    // Application closes during processing: abort everything and clean up temp audio.
    controller.shutdown();
    keyboard.dispose();
    stt.stopServer();
    tts.dispose();
    helper.stop();
    e.preventDefault();
    setTimeout(() => app.exit(0), 2000).unref(); // never hang on quit
    Promise.all([settings.flush(), history.flush(), audio.purgeTemp()]).finally(() => app.exit(0));
  });
}
