import fs from 'fs';
import path from 'path';
import { app } from 'electron';

const LIMIT = 256 * 1024;

/**
 * `useStorage` / `app.storage` data of one extension on one profile, kept in
 * `userData/ui-extensions/<profile>/<plugin>.json` and written at most once
 * a second.
 */
export class UiExtensionStorage {
  private readonly file: string;
  private data: Record<string, unknown> = {};
  private timer?: ReturnType<typeof setTimeout>;

  constructor(profileKey: string, pluginId: string) {
    this.file = path.join(
      app.getPath('userData'),
      'ui-extensions',
      encodeURIComponent(profileKey),
      `${encodeURIComponent(pluginId)}.json`,
    );
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) this.data = parsed;
    } catch {
      /* nothing stored yet */
    }
  }

  get snapshot() {
    return this.data;
  }

  /** `json` is the stringified value, or null to delete the key. */
  set(key: string, json: string | null) {
    const next = { ...this.data };
    if (json === null) delete next[key];
    else next[key] = JSON.parse(json);
    if (JSON.stringify(next).length > LIMIT) return;
    this.data = next;
    this.timer ??= setTimeout(() => this.flush(), 1000);
  }

  flush() {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = undefined;
    const temp = `${this.file}.tmp`;
    fs.promises
      .mkdir(path.dirname(this.file), { recursive: true })
      .then(() => fs.promises.writeFile(temp, JSON.stringify(this.data)))
      .then(() => fs.promises.rename(temp, this.file))
      .catch((error) => console.warn('[ui-extension] saving storage failed', error));
  }
}
