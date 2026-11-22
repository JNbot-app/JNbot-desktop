import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type Macros from '../Macros';
import type { MacroInfo } from '../../types';
import { McpInputError } from '../../../../common/mcp';
import type McpPluginService from './McpPluginService';
import { sha256 } from './security';

/** A profile settings entry: `scripts.<key>`, `scripts.chains.<id>`, or the trigger/reminder with that id. */
export type SettingsPath = string[];
export type SettingsChange = { path: SettingsPath; before: unknown; after: unknown };

type PluginSnapshot = { info: MacroInfo; code: unknown };

type Change = {
  id: string;
  at: number;
  clientName: string;
  summary: string;
  profileKey?: string;
  settings?: SettingsChange[];
  /** The plugin it saved; `created` when it did not exist before. */
  plugin?: { pluginId: string; created: boolean; afterHash: string };
  revertedAt?: number;
};

const MAX_CHANGES = 100;
const LISTS = ['triggers', 'reminders'] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function getSettingsEntry(settings: any, [root, ...rest]: SettingsPath): unknown {
  if ((LISTS as readonly string[]).includes(root))
    return (settings[root] ?? []).find((entry: { id?: string }) => entry.id === rest[0]);
  return rest.length === 2 ? settings.scripts?.chains?.[rest[1]] : settings.scripts?.[rest[0]];
}

export function setSettingsEntry(draft: any, [root, ...rest]: SettingsPath, value: unknown) {
  if ((LISTS as readonly string[]).includes(root)) {
    const list = draft[root] ?? [];
    const index = list.findIndex((entry: { id?: string }) => entry.id === rest[0]);
    if (value === undefined) {
      if (index >= 0) list.splice(index, 1);
    } else if (index < 0) list.push(value);
    else list[index] = value;
    draft[root] = list;
    return;
  }
  draft.scripts ??= {};
  const parent = rest.length === 2 ? (draft.scripts.chains ??= {}) : draft.scripts;
  if (value === undefined) delete parent[rest.at(-1)!];
  else parent[rest.at(-1)!] = value;
}

/** The settings entries a write changed, with their old and new values. */
export function diffSettings(before: any, after: any): SettingsChange[] {
  const changes: SettingsChange[] = [];
  const compare = (path: SettingsPath) => {
    const old = getSettingsEntry(before, path);
    const next = getSettingsEntry(after, path);
    if (!same(old, next)) changes.push({ path, before: structuredClone(old), after: structuredClone(next) });
  };
  const keys = (a: object | undefined, b: object | undefined) => new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const key of keys(before.scripts, after.scripts)) if (key !== 'chains') compare(['scripts', key]);
  for (const key of keys(before.scripts?.chains, after.scripts?.chains)) compare(['scripts', 'chains', key]);
  for (const list of LISTS) {
    const ids = new Set([...(before[list] ?? []), ...(after[list] ?? [])].map((entry: { id?: string }) => entry.id));
    for (const id of ids) if (id) compare([list, id]);
  }
  return changes;
}

/** History of what assistants changed, so a change can be undone. */
export class McpChanges {
  private readonly file: string;
  private readonly snapshots: string;
  private changes: Change[];

  constructor(
    directory: string,
    private readonly macros: Macros,
    private readonly plugins: McpPluginService,
  ) {
    this.file = path.join(directory, 'changes.json');
    this.snapshots = path.join(directory, 'changes');
    fs.mkdirSync(this.snapshots, { recursive: true });
    try {
      this.changes = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      this.changes = [];
    }
  }

  list(profileKeys: string[], limit = 20) {
    return this.changes
      .filter((change) => !change.profileKey || profileKeys.includes(change.profileKey))
      .slice(-limit)
      .reverse()
      .map(({ id, at, clientName, summary, profileKey, revertedAt }) => ({
        changeId: id,
        at: new Date(at).toISOString(),
        by: clientName,
        summary,
        profileKey,
        ...(revertedAt ? { revertedAt: new Date(revertedAt).toISOString() } : {}),
      }));
  }

  profileOf(changeId: string) {
    return this.find(changeId).profileKey;
  }

  /**
   * Runs a write and records what it changed: settings entries, and the plugin
   * in `plugin` (no pluginId = it creates one and returns its pluginId).
   */
  async track<T>(
    meta: { clientName: string; summary: string; profileKey?: string; plugin?: { pluginId?: string } },
    run: () => Promise<T>,
  ): Promise<T> {
    const id = randomUUID();
    const before = meta.plugin?.pluginId ? this.pluginSnapshot(meta.plugin.pluginId) : undefined;
    const { result, changes } = await this.plugins.captureSettingsChanges(run);
    const pluginId = meta.plugin && (meta.plugin.pluginId ?? (result as { pluginId?: string } | undefined)?.pluginId);
    const after = pluginId ? this.pluginSnapshot(pluginId) : undefined;
    const pluginChanged = after && !same(before, after);
    if (!changes.length && !pluginChanged) return result;
    if (pluginChanged && before) fs.writeFileSync(path.join(this.snapshots, `${id}.json`), JSON.stringify(before));
    this.changes.push({
      id,
      at: Date.now(),
      clientName: meta.clientName,
      summary: meta.summary,
      profileKey: meta.profileKey,
      ...(changes.length ? { settings: changes } : {}),
      ...(pluginChanged ? { plugin: { pluginId: pluginId!, created: !before, afterHash: this.hash(after) } } : {}),
    });
    this.prune();
    this.persist();
    return result;
  }

  /** Puts back what a change replaced. Refuses when it was edited since, unless forced. */
  revert(changeId: string, force = false) {
    const change = this.find(changeId);
    if (change.revertedAt) throw new McpInputError('This change was already undone.', { field: 'changeId' });
    const settings = change.profileKey ? this.plugins.profileSettings(change.profileKey) : undefined;
    const edited = (change.settings ?? [])
      .filter((entry) => !same(getSettingsEntry(settings, entry.path), entry.after))
      .map((entry) => entry.path.join('.'));
    const plugin = change.plugin;
    if (plugin && this.hash(this.pluginSnapshot(plugin.pluginId)) !== plugin.afterHash) edited.push(`plugin ${plugin.pluginId}`);
    if (edited.length && !force)
      throw new McpInputError('These were changed again after this change, so undoing it would also throw away the newer changes.', {
        field: 'changeId',
        issues: edited.map((item) => ({ path: item, problem: 'changed since' })),
        correction: 'Tell the user what would be lost and retry with force: true only if they agree.',
      });

    if (change.settings) this.plugins.restoreSettings(change.profileKey!, change.settings);
    if (plugin) {
      if (plugin.created) this.macros.delete(plugin.pluginId);
      else this.restorePlugin(plugin.pluginId, JSON.parse(fs.readFileSync(path.join(this.snapshots, `${change.id}.json`), 'utf8')));
      this.macros.invalidateLocalCache();
      this.macros.send();
    }
    change.revertedAt = Date.now();
    this.persist();
    return { reverted: change.summary };
  }

  private restorePlugin(pluginId: string, snapshot: PluginSnapshot) {
    const { security: _security, ...info } = snapshot.info;
    this.macros.saveInfo(info as MacroInfo);
    this.macros.save(pluginId, snapshot.code as any);
  }

  private pluginSnapshot(pluginId: string): PluginSnapshot | undefined {
    const info = this.macros.readPluginInfo(pluginId);
    if (!info) return undefined;
    const { security: _security, editedAt: _editedAt, ...stable } = info;
    return { info: stable as MacroInfo, code: this.macros.readPlugin(pluginId) };
  }

  private hash(snapshot: PluginSnapshot | undefined) {
    return sha256(JSON.stringify(snapshot ?? null));
  }

  private find(changeId: string) {
    const change = this.changes.find(({ id }) => id === changeId);
    if (!change) throw new McpInputError('Unknown change.', { field: 'changeId', correction: 'Use a changeId from list_changes.' });
    return change;
  }

  private prune() {
    for (const removed of this.changes.splice(0, Math.max(0, this.changes.length - MAX_CHANGES)))
      fs.rmSync(path.join(this.snapshots, `${removed.id}.json`), { force: true });
  }

  private persist() {
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.changes), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
  }
}

export default McpChanges;
