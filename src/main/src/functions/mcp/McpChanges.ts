import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from '../storage/PortableWrites';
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

/** Reads and restores one kind of profile data (a profile, its alts) as a whole, for undo. */
export type Snapshotter = {
  read(profileKey: string): unknown;
  /** `undefined` = it did not exist before, so remove it. */
  write(profileKey: string, value: unknown): void;
};
export type SnapshotKind = 'profile' | 'alts' | 'appSettings';

type Change = {
  id: string;
  at: number;
  clientName: string;
  summary: string;
  profileKey?: string;
  settings?: SettingsChange[];
  /** The plugin it saved or deleted; `created` when it did not exist before. */
  plugin?: { pluginId: string; created: boolean; afterHash: string };
  /** Whole profile data it replaced; the old value is in the snapshot file. */
  snapshot?: { kind: SnapshotKind; afterHash: string };
  revertedAt?: number;
};

const MAX_CHANGES = 100;
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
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
    private readonly snapshotters: Record<SnapshotKind, Snapshotter>,
  ) {
    this.file = path.join(directory, 'changes.json');
    this.snapshots = path.join(directory, 'changes');
    fs.mkdirSync(this.snapshots, { recursive: true });
    try {
      this.changes = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      this.changes = [];
    }
    const count = this.changes.length;
    this.prune();
    if (this.changes.length !== count) this.persist();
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

  /** Profile and alt changes need the profiles permission to undo. */
  isProfileChange(changeId: string) {
    return Boolean(this.find(changeId).snapshot);
  }

  /**
   * Runs a write and records what it changed: settings entries, and the plugin
   * in `plugin` (no pluginId = it creates one and returns its pluginId), and
   * the whole profile data of `snapshot` (no profileKey = it creates the
   * profile and returns its profileKey).
   */
  async track<T>(
    meta: { clientName: string; summary: string; profileKey?: string; plugin?: { pluginId?: string }; snapshot?: SnapshotKind },
    run: () => Promise<T>,
  ): Promise<T> {
    const id = randomUUID();
    if (meta.snapshot) return this.trackSnapshot(id, { ...meta, snapshot: meta.snapshot }, run);
    const before = meta.plugin?.pluginId ? this.pluginSnapshot(meta.plugin.pluginId) : undefined;
    const { result, changes } = await this.plugins.captureSettingsChanges(run);
    const pluginId = meta.plugin && (meta.plugin.pluginId ?? (result as { pluginId?: string } | undefined)?.pluginId);
    const after = pluginId ? this.pluginSnapshot(pluginId) : undefined;
    const pluginChanged = (before || after) && !same(before, after);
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

  private async trackSnapshot<T>(
    id: string,
    meta: { clientName: string; summary: string; profileKey?: string; snapshot: SnapshotKind },
    run: () => Promise<T>,
  ): Promise<T> {
    const snapshotter = this.snapshotters[meta.snapshot];
    const before = meta.profileKey ? snapshotter.read(meta.profileKey) : undefined;
    const result = await run();
    const profileKey = meta.profileKey ?? (result as { profileKey?: string } | undefined)?.profileKey;
    const after = profileKey ? snapshotter.read(profileKey) : undefined;
    if (!profileKey || same(before, after)) return result;
    if (before !== undefined) fs.writeFileSync(path.join(this.snapshots, `${id}.json`), JSON.stringify(before), { mode: 0o600 });
    this.changes.push({
      id,
      at: Date.now(),
      clientName: meta.clientName,
      summary: meta.summary,
      profileKey,
      snapshot: { kind: meta.snapshot, afterHash: sha256(JSON.stringify(after ?? null)) },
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
    const snapshot = change.snapshot;
    const snapshotter = snapshot && this.snapshotters[snapshot.kind];
    if (snapshotter && sha256(JSON.stringify(snapshotter.read(change.profileKey!) ?? null)) !== snapshot.afterHash)
      edited.push(`${snapshot.kind === 'profile' ? 'profile' : snapshot.kind === 'alts' ? 'alts of' : 'app settings of'} ${change.profileKey}`);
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
    if (snapshotter) {
      const file = path.join(this.snapshots, `${change.id}.json`);
      snapshotter.write(change.profileKey!, fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined);
    }
    change.revertedAt = Date.now();
    this.prune();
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
    if (!change) throw new McpInputError('Unknown change.', { field: 'changeId', correction: 'Use a changeId from the changes tool.' });
    return change;
  }

  /** Keeps the newest changes of the last MAX_AGE, and only the snapshots an undo can still use. */
  private prune() {
    const cutoff = Date.now() - MAX_AGE;
    this.changes = this.changes.slice(-MAX_CHANGES).filter((change) => change.at >= cutoff);
    const needed = new Set(this.changes.filter((change) => !change.revertedAt).map((change) => `${change.id}.json`));
    for (const file of fs.readdirSync(this.snapshots))
      if (!needed.has(file)) fs.rmSync(path.join(this.snapshots, file), { force: true });
  }

  private persist() {
    writeFileAtomic(this.file, JSON.stringify(this.changes), 0o600);
  }
}

export default McpChanges;
