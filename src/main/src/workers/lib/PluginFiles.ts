import fs from 'fs';
import path from 'path';
import workerScript from './workerScript';
import type { PluginFilesAPI } from 'common/types/pluginApi';
import { pluginDataFolder } from 'common/pluginData';

const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_FILES = 20;
const FLUSH_DELAY_MS = 200;
const FLUSH_BYTES = 1024 * 1024;
/** Flat names only: no separators, no leading dot, so `..` and hidden files are impossible. */
const NAME = /^[A-Za-z0-9][\w.-]{0,99}$/;

/**
 * `script.files`: plain text files in a private folder per plugin
 * (`<userData>/plugin-data/<pluginId>/`). Appends are buffered and written in
 * batches; every write is synchronous so order is kept and nothing is lost on exit.
 */
export function createPluginFiles(pluginId: string): PluginFilesAPI {
  const dir = path.join(
    workerScript.workerData.paths.pluginData,
    pluginDataFolder(pluginId),
  );
  let sizes: Map<string, number> | undefined;
  let total = 0;
  const pending = new Map<string, string[]>();
  let pendingBytes = 0;
  let timer: NodeJS.Timeout | undefined;

  const usage = () => {
    if (sizes) return sizes;
    fs.mkdirSync(dir, { recursive: true });
    sizes = new Map();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const { size } = fs.statSync(path.join(dir, entry.name));
      sizes.set(entry.name, size);
      total += size;
    }
    return sizes;
  };

  const fileOf = (name: string) => {
    if (typeof name !== 'string' || !NAME.test(name))
      throw new Error(
        `Invalid file name "${name}": use letters, digits, "-", "_" and "." (no folders).`,
      );
    return path.join(dir, name);
  };

  /** Throws before writing when the result would exceed the plugin's quota. */
  const reserve = (name: string, size: number, replace: boolean) => {
    const files = usage();
    const old = files.get(name);
    if (old === undefined && files.size >= MAX_FILES)
      throw new Error(`Plugin file limit reached (${MAX_FILES} files).`);
    const next = replace ? size : (old ?? 0) + size;
    if (total - (old ?? 0) + next > MAX_TOTAL_BYTES)
      throw new Error(`Plugin storage limit reached (${MAX_TOTAL_BYTES / 1024 / 1024} MB).`);
    total += next - (old ?? 0);
    files.set(name, next);
  };

  /** Removes and returns a file's buffered appends. */
  const take = (name: string) => {
    const text = pending.get(name)?.join('') ?? '';
    pending.delete(name);
    pendingBytes -= Buffer.byteLength(text);
    return text;
  };

  const flush = (only?: string) => {
    for (const name of only ? [only] : [...pending.keys()]) {
      const text = take(name);
      if (!text) continue;
      reserve(name, Buffer.byteLength(text), false);
      fs.appendFileSync(fileOf(name), text);
    }
    if (!pending.size && timer) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const flushQuietly = () => {
    try {
      flush();
    } catch (error) {
      console.error('[script.files]', (error as Error).message);
    }
  };
  workerScript.onceMessage('TERMINATE', flushQuietly);
  process.once('exit', flushQuietly);

  return {
    append(name, text) {
      fileOf(name);
      const chunk = String(text);
      const chunks = pending.get(name);
      if (chunks) chunks.push(chunk);
      else pending.set(name, [chunk]);
      pendingBytes += Buffer.byteLength(chunk);
      if (pendingBytes >= FLUSH_BYTES) flush();
      else timer ??= setTimeout(flushQuietly, FLUSH_DELAY_MS);
    },
    write(name, text) {
      const file = fileOf(name);
      take(name);
      const data = String(text);
      reserve(name, Buffer.byteLength(data), true);
      fs.writeFileSync(file, data);
    },
    async read(name) {
      const file = fileOf(name);
      flush(name);
      return fs.promises.readFile(file, 'utf8').catch((error) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
    },
    async list() {
      flush();
      usage();
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });
      return Promise.all(
        entries
          .filter((entry) => entry.isFile())
          .map(async ({ name }) => {
            const stat = await fs.promises.stat(path.join(dir, name));
            return { name, size: stat.size, modified: stat.mtimeMs };
          }),
      );
    },
    delete(name) {
      const file = fileOf(name);
      take(name);
      fs.rmSync(file, { force: true });
      const files = usage();
      total -= files.get(name) ?? 0;
      files.delete(name);
    },
    flush: () => flush(),
  };
}
