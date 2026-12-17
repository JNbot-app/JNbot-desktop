import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  McpChanges,
  diffSettings,
  setSettingsEntry,
  type Snapshotter,
} from '../../src/main/src/functions/mcp/McpChanges';

describe('settings diff helpers', () => {
  const before = {
    scripts: { a: { x: 1 }, b: { y: 1 }, chains: { c1: { id: 'c1', steps: [] } } },
    triggers: [{ id: 't1', on: true }],
    reminders: [{ id: 'r1', at: 1 }],
  };

  it('reports each changed entry with old and new values', () => {
    const after = structuredClone(before) as any;
    after.scripts.a.x = 2;
    delete after.scripts.b;
    after.scripts.chains.c2 = { id: 'c2' };
    after.triggers[0].on = false;
    after.reminders = [];

    expect(diffSettings(before, after)).toEqual([
      { path: ['scripts', 'a'], before: { x: 1 }, after: { x: 2 } },
      { path: ['scripts', 'b'], before: { y: 1 }, after: undefined },
      { path: ['scripts', 'chains', 'c2'], before: undefined, after: { id: 'c2' } },
      { path: ['triggers', 't1'], before: { id: 't1', on: true }, after: { id: 't1', on: false } },
      { path: ['reminders', 'r1'], before: { id: 'r1', at: 1 }, after: undefined },
    ]);
  });

  it('restores every diffed entry back to the old settings', () => {
    const after = { scripts: { a: { x: 9 }, chains: {} }, triggers: [{ id: 't2' }], reminders: [] } as any;
    const draft = structuredClone(after);
    for (const change of diffSettings(before, after)) setSettingsEntry(draft, change.path, change.before);
    expect(draft.scripts).toEqual(before.scripts);
    expect(draft.triggers).toEqual(before.triggers);
    expect(draft.reminders).toEqual(before.reminders);
    expect(diffSettings(before, structuredClone(before))).toEqual([]);
  });
});

/** In-memory profile settings + plugin library behaving like the real services. */
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-changes-'));
  const settings: Record<string, any> = { p1: { scripts: {}, triggers: [] } };
  const plugins = new Map<string, { info: any; code: any }>();
  let capture: any[] | undefined;

  const pluginService = {
    async captureSettingsChanges(run: () => Promise<unknown>) {
      capture = [];
      const result = await run();
      const changes = capture;
      capture = undefined;
      return { result, changes };
    },
    profileSettings: (key: string) => settings[key],
    restoreSettings(key: string, changes: any[]) {
      for (const { path: p, before } of changes) setSettingsEntry(settings[key], p, structuredClone(before));
    },
  };
  const writeSettings = (key: string, update: (draft: any) => void) => {
    const before = structuredClone(settings[key]);
    update(settings[key]);
    capture?.push(...diffSettings(before, settings[key]));
  };
  const macros = {
    readPluginInfo: (id: string) => plugins.get(id) && structuredClone(plugins.get(id)!.info),
    readPlugin: (id: string) => plugins.get(id) && structuredClone(plugins.get(id)!.code),
    saveInfo: (info: any) => plugins.set(info.pluginId, { code: undefined, ...plugins.get(info.pluginId), info }),
    save: (id: string, code: any) => plugins.set(id, { ...plugins.get(id)!, code }),
    delete: (id: string) => plugins.delete(id),
    invalidateLocalCache: jest.fn(),
    send: jest.fn(),
  };
  const profiles = new Map<string, unknown>();
  const snapshotter: Snapshotter = {
    read: (key) => structuredClone(profiles.get(key)),
    write: (key, value) => (value === undefined ? profiles.delete(key) : profiles.set(key, value)),
  };
  const create = () =>
    new McpChanges(dir, macros as any, pluginService as any, {
      profile: snapshotter,
      alts: snapshotter,
      appSettings: snapshotter,
    });
  return { dir, settings, plugins, profiles, writeSettings, create };
}

describe('McpChanges', () => {
  const meta = { clientName: 'Claude', summary: 'edit', profileKey: 'p1' };

  it('records settings writes and undoes them', async () => {
    const { settings, writeSettings, create } = setup();
    const changes = create();
    await changes.track(meta, async () =>
      writeSettings('p1', (draft) => {
        draft.scripts.farm = { speed: 2 };
        draft.triggers.push({ id: 't1' });
      }),
    );

    const [entry] = changes.list(['p1']);
    expect(entry).toMatchObject({ by: 'Claude', summary: 'edit', profileKey: 'p1' });
    expect(changes.revert(entry.changeId)).toEqual({ reverted: 'edit' });
    expect(settings.p1).toEqual({ scripts: {}, triggers: [] });
    expect(changes.list(['p1'])[0].revertedAt).toBeDefined();
    expect(() => changes.revert(entry.changeId)).toThrow('already undone');
  });

  it('refuses to undo over newer edits unless forced', async () => {
    const { settings, writeSettings, create } = setup();
    const changes = create();
    await changes.track(meta, async () => writeSettings('p1', (d) => (d.scripts.farm = { speed: 2 })));
    settings.p1.scripts.farm = { speed: 3 };

    const id = changes.list(['p1'])[0].changeId;
    expect(() => changes.revert(id)).toThrow('changed again');
    changes.revert(id, true);
    expect(settings.p1.scripts.farm).toBeUndefined();
  });

  it('deletes a created plugin and restores an edited one', async () => {
    const { plugins, create } = setup();
    const changes = create();
    await changes.track({ ...meta, plugin: {} }, async () => {
      plugins.set('new', { info: { pluginId: 'new', name: 'New' }, code: { v: 1 } });
      return { pluginId: 'new' };
    });
    plugins.set('old', { info: { pluginId: 'old', name: 'Old', editedAt: 1 }, code: { v: 1 } });
    await changes.track({ ...meta, plugin: { pluginId: 'old' } }, async () => {
      plugins.set('old', { info: { pluginId: 'old', name: 'Old', editedAt: 2 }, code: { v: 2 } });
    });

    const [editOld, createNew] = changes.list(['p1']);
    changes.revert(createNew.changeId);
    changes.revert(editOld.changeId);
    expect(plugins.has('new')).toBe(false);
    expect(plugins.get('old')).toEqual({ info: { pluginId: 'old', name: 'Old' }, code: { v: 1 } });
  });

  it('restores a deleted plugin', async () => {
    const { plugins, create } = setup();
    const changes = create();
    plugins.set('old', { info: { pluginId: 'old', name: 'Old' }, code: { v: 1 } });
    await changes.track({ ...meta, plugin: { pluginId: 'old' } }, async () => {
      plugins.delete('old');
    });

    changes.revert(changes.list(['p1'])[0].changeId);
    expect(plugins.get('old')).toEqual({ info: { pluginId: 'old', name: 'Old' }, code: { v: 1 } });
  });

  it('undoes a created profile by removing it and an edited one by restoring it', async () => {
    const { profiles, create } = setup();
    const changes = create();
    await changes.track({ clientName: 'c', summary: 'create', snapshot: 'profile' }, async () => {
      profiles.set('p2', { name: 'Two' });
      return { profileKey: 'p2' };
    });
    await changes.track({ ...meta, summary: 'rename', profileKey: 'p2', snapshot: 'profile' }, async () => {
      profiles.set('p2', { name: 'Renamed' });
    });

    const [rename, created] = changes.list(['p2']);
    expect(changes.isProfileChange(rename.changeId)).toBe(true);
    changes.revert(rename.changeId);
    expect(profiles.get('p2')).toEqual({ name: 'Two' });
    changes.revert(created.changeId);
    expect(profiles.has('p2')).toBe(false);
  });

  it('persists history and keeps only the newest 100 changes with their snapshot files', async () => {
    const { dir, profiles, create } = setup();
    const changes = create();
    profiles.set('p1', { n: 0 });
    for (let n = 1; n <= 101; n++)
      await changes.track({ ...meta, summary: `#${n}`, snapshot: 'profile' }, async () => {
        profiles.set('p1', { n });
      });

    const reloaded = create().list(['p1'], 1000);
    expect(reloaded).toHaveLength(100);
    expect(reloaded.at(-1)!.summary).toBe('#2');
    expect(fs.readdirSync(path.join(dir, 'changes'))).toHaveLength(100);
  });

  it('drops snapshots of undone changes, orphaned files and changes older than 30 days', async () => {
    const { dir, profiles, create } = setup();
    const changes = create();
    profiles.set('p1', { n: 0 });
    for (const n of [1, 2])
      await changes.track({ ...meta, summary: `#${n}`, snapshot: 'profile' }, async () => {
        profiles.set('p1', { n });
      });
    const snapshots = path.join(dir, 'changes');
    changes.revert(changes.list(['p1'])[0].changeId);
    expect(fs.readdirSync(snapshots)).toHaveLength(1);

    fs.writeFileSync(path.join(snapshots, 'orphan.json'), '{}');
    const history = JSON.parse(fs.readFileSync(path.join(dir, 'changes.json'), 'utf8'));
    history[0].at = Date.now() - 31 * 24 * 60 * 60 * 1000;
    fs.writeFileSync(path.join(dir, 'changes.json'), JSON.stringify(history));

    expect(create().list(['p1']).map((change) => change.summary)).toEqual(['#2']);
    expect(fs.readdirSync(snapshots)).toEqual([]);
  });
});
