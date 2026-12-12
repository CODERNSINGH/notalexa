import { EventEmitter } from 'node:events';
import { promises as fs, readFileSync } from 'node:fs';
import { applyPatch, sanitizeSettings } from '../../shared/settingsSchema';
import { DEFAULT_SETTINGS, Settings } from '../../shared/types';
import { ensureDir, log, paths } from './util';
import path from 'node:path';

/** Bumped when a default changes in a way existing settings files should pick up. */
const SCHEMA = 3;

/**
 * Upgrades settings saved by older versions.
 *  v1 → v2: the island used to default to the built-in "notch" display; it now follows the
 *           screen you're working on ("active").
 *  v2 → v3: re-save once so values cleaned by sanitizeSettings (e.g. the old emoji key label)
 *           are also cleaned on disk.
 */
function migrate(raw: any): any {
  if (!raw || typeof raw !== 'object') return raw;
  const from = typeof raw._schema === 'number' ? raw._schema : 1;
  if (from < 2 && raw.general?.display === 'notch') raw.general.display = 'active';
  return raw;
}

/** Persists validated settings to ~/Library/Application Support/notalexa/settings.json */
export class SettingsService extends EventEmitter {
  private current: Settings = DEFAULT_SETTINGS;
  private writeChain: Promise<void> = Promise.resolve();

  load(): Settings {
    try {
      const raw = JSON.parse(readFileSync(paths.settingsFile, 'utf8'));
      this.current = sanitizeSettings(migrate(raw));
      if (raw?._schema !== SCHEMA) this.persist();
    } catch (e: any) {
      if (e?.code !== 'ENOENT') log.warn('settings', 'could not read settings, using defaults:', e?.message);
      this.current = DEFAULT_SETTINGS;
    }
    return this.current;
  }

  get(): Settings {
    return this.current;
  }

  update(patch: unknown): Settings {
    const prev = this.current;
    this.current = applyPatch(this.current, patch);
    this.persist();
    this.emit('changed', this.current, prev);
    return this.current;
  }

  private persist() {
    const data = JSON.stringify({ _schema: SCHEMA, ...this.current }, null, 2);
    this.writeChain = this.writeChain.then(async () => {
      try {
        await ensureDir(path.dirname(paths.settingsFile));
        const tmp = `${paths.settingsFile}.tmp`;
        await fs.writeFile(tmp, data, { mode: 0o600 });
        await fs.rename(tmp, paths.settingsFile);
      } catch (e: any) {
        log.error('settings', 'failed to save settings:', e?.message);
      }
    });
  }

  flush(): Promise<void> {
    return this.writeChain;
  }
}
