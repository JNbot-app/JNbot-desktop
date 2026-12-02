import { EventEmitter } from 'node:events';

const MAX_KEYS = 100;
const MAX_KEY_LENGTH = 80;
const MAX_BYTES = 256 * 1024;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export type PluginUiDataEvent =
  | { kind: 'set'; profileKey: string; pluginId: string; key: string; value: unknown }
  | { kind: 'clear'; profileKey: string; pluginId: string };

/**
 * In-memory per-profile key/value store published by running plugins (`script.ui`)
 * and read reactively by UI extensions (`usePluginData`).
 */
export class PluginUiDataStore extends EventEmitter {
  private readonly profiles = new Map<string, Map<string, Record<string, unknown>>>();

  private bucket(profileKey: string, pluginId: string, create: boolean) {
    let plugins = this.profiles.get(profileKey);
    if (!plugins && create) {
      plugins = new Map();
      this.profiles.set(profileKey, plugins);
    }
    if (!plugins) return undefined;
    let data = plugins.get(pluginId);
    if (!data && create) {
      data = {};
      plugins.set(pluginId, data);
    }
    return data;
  }

  set(profileKey: string, pluginId: string, rawKey: string, value: unknown): boolean {
    const key = String(rawKey).trim().slice(0, MAX_KEY_LENGTH);
    if (!key || FORBIDDEN_KEYS.has(key)) return false;

    const data = this.bucket(profileKey, pluginId, value !== undefined);
    if (!data) return false;

    let normalized: unknown = undefined;
    if (value !== undefined) {
      try {
        const serialized = JSON.stringify(value);
        if (serialized === undefined) return false;
        normalized = JSON.parse(serialized);
      } catch {
        return false;
      }
    }

    const hadKey = Object.prototype.hasOwnProperty.call(data, key);
    if (normalized === undefined) {
      if (!hadKey) return false;
      delete data[key];
      this.emit('change', { kind: 'set', profileKey, pluginId, key, value: undefined } satisfies PluginUiDataEvent);
      return true;
    }

    if (!hadKey && Object.keys(data).length >= MAX_KEYS) return false;
    const prevJson = hadKey ? JSON.stringify(data[key]) : undefined;
    const nextJson = JSON.stringify(normalized);
    if (prevJson === nextJson) return false;

    const candidate = { ...data, [key]: normalized };
    if (JSON.stringify(candidate).length > MAX_BYTES) return false;

    data[key] = normalized;
    this.emit('change', { kind: 'set', profileKey, pluginId, key, value: normalized } satisfies PluginUiDataEvent);
    return true;
  }

  get(profileKey: string, pluginId: string, key?: string): unknown {
    const data = this.bucket(profileKey, pluginId, false);
    if (!data) return key === undefined ? {} : undefined;
    if (key === undefined) return structuredClone(data);
    return Object.prototype.hasOwnProperty.call(data, key) ? structuredClone(data[key]) : undefined;
  }

  snapshot(profileKey: string, pluginId: string): Record<string, unknown> {
    return (this.get(profileKey, pluginId) as Record<string, unknown>) ?? {};
  }

  clear(profileKey: string, pluginId: string): void {
    const plugins = this.profiles.get(profileKey);
    if (!plugins?.delete(pluginId)) return;
    if (!plugins.size) this.profiles.delete(profileKey);
    this.emit('change', { kind: 'clear', profileKey, pluginId } satisfies PluginUiDataEvent);
  }
}

export const pluginUiDataStore = new PluginUiDataStore();
