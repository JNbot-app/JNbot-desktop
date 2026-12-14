import fs from 'fs';
import path from 'path';
import { produce } from 'immer';
import {
  freshUserData,
  bootElectron,
  cleanupUserData,
  writeRaw,
} from './helpers';
import {
  mergeProfilesIntoJNdata,
  type CustomProfile,
} from '../../src/common/profiles';

afterAll(cleanupUserData);
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function makeProfile(id: string): CustomProfile {
  return {
    id,
    predefined: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    data: {} as any,
    gamemodes: {} as any,
  };
}

function bootProfiles(dir = freshUserData()) {
  bootElectron(dir);
  const Profiles = require('../../src/main/src/functions/Profiles').default;
  const instance = new Profiles();
  return { instance, dir };
}

describe('Profiles_ CRUD and validation', () => {
  test('upserts in place, removes safely, and strips invalid entries in setAll', () => {
    const { instance } = bootProfiles();
    instance.upsert(makeProfile('myserver'));
    instance.upsert(makeProfile('myserver'));
    expect(instance.list).toHaveLength(1);

    instance.remove('does-not-exist');
    instance.remove('myserver');
    expect(instance.list).toEqual([]);

    instance.setAll([
      makeProfile('good'),
      makeProfile('jartexnetwork'),
      { id: '', predefined: false } as any,
      null as any,
    ]);
    expect(instance.list.map((p: CustomProfile) => p.id)).toEqual(['good', 'jartexnetwork']);
    expect(instance.list.every((p: CustomProfile) => !p.predefined)).toBe(true);
  });

  test('corrupt or malformed profiles.json falls back to empty list without throwing', () => {
    const dir1 = freshUserData();
    writeRaw(path.join(dir1, 'profiles.json'), JSON.stringify({ version: 1, profiles: 'nope' }));
    expect(bootProfiles(dir1).instance.list).toEqual([]);

    const dir2 = freshUserData();
    writeRaw(path.join(dir2, 'profiles.json'), 'not json at all');
    expect(bootProfiles(dir2).instance.list).toEqual([]);
  });
});

describe('profile export and portable bundled paths', () => {
  test('refuses export for missing scripts, and bundles/restores gamemode join actions', async () => {
    const { instance } = bootProfiles();
    (instance as any).scripts = { bundleForExport: jest.fn(async () => null) };
    await expect(instance.buildExportPayload({
      ...makeProfile('export-test'),
      scripts: [{ id: 'missing-script', pluginId: 'missing-plugin' }],
    } as any)).rejects.toThrow('missing-script');

    const codeObf = require('../../src/main/src/functions/scriptObfuscate').obfuscateCodeToBase64({ code: 'function main() {}' });
    (instance as any).scripts = {
      bundleForExport: jest.fn(async (s: any) => ({ bundle: { scriptId: s.id, info: { pluginId: s.pluginId }, codeObf } })),
    };
    const profile = {
      ...makeProfile('join-action'),
      data: { joinBehaviours: {
        skyblock: { kind: 'action', action: { id: 'join_sb', pluginId: 'joiner', source: { kind: 'plugin', pluginId: 'joiner' } } },
        bedwars: { kind: 'direct' },
      } },
    } as any;

    const exported = await instance.buildExportPayload(profile);
    expect(exported.scriptBundles?.map((b: any) => b.scriptId)).toEqual(['join_sb']);
    const imported = await (instance as any).materializeImportedBundles(exported);
    expect(imported.data.joinBehaviours.bedwars).toEqual({ kind: 'direct' });
    expect(imported.data.joinBehaviours.skyblock.action.source).toEqual({
      kind: 'bundled',
      infoPath: 'profileScripts/join-action/join_sb.info.json',
      codePath: 'profileScripts/join-action/join_sb.code.jnc',
    });
  });

  test('materializes imported bytes as relative references and rejects path traversal outside root', async () => {
    const { instance, dir } = bootProfiles();
    const profile = {
      ...makeProfile('portable'),
      scripts: [{ id: 'script', pluginId: 'script', source: { kind: 'bundled', infoPath: '/old/script.info.json', codePath: '/old/script.code.jnc' } }],
      scriptBundles: [{ scriptId: 'script', info: { pluginId: 'script' }, codeObf: require('../../src/main/src/functions/scriptObfuscate').obfuscateCodeToBase64({ code: 'raw-code' }) }],
    } as any;
    const imported = await (instance as any).materializeImportedBundles(profile);
    expect(imported?.scripts?.[0].source).toEqual({
      kind: 'bundled',
      infoPath: 'profileScripts/portable/script.info.json',
      codePath: 'profileScripts/portable/script.code.jnc',
    });
    expect(fs.readFileSync(path.join(dir, 'profileScripts/portable/script.code.jnc'))).toEqual(Buffer.from(profile.scriptBundles[0].codeObf, 'base64'));
    expect(() => instance.setAll([{ ...makeProfile('bad'), scripts: [{ id: 'bad', pluginId: 'bad', source: { kind: 'bundled', infoPath: '../escape', codePath: '../escape' } }] } as any])).toThrow();
  });

  test('normalizes legacy paths within this data root and drops URL cache paths', () => {
    const { instance, dir } = bootProfiles();
    instance.setAll([{ ...makeProfile('legacy'), scripts: [
      { id: 'bundle', pluginId: 'bundle', source: { kind: 'bundled', infoPath: path.join(dir, 'profileScripts/legacy/bundle.info.json'), codePath: path.join(dir, 'profileScripts/legacy/bundle.code.jnc') } },
      { id: 'url', pluginId: 'url', source: { kind: 'url', url: 'https://example.com/script.jnp', infoPath: '/other/device/cache.json' } },
      { id: 'plugin', pluginId: 'plugin', source: { kind: 'plugin', pluginId: 'plugin' } },
    ] } as any]);
    expect(instance.list[0].scripts?.map((s: any) => s.source)).toEqual([
      { kind: 'bundled', infoPath: 'profileScripts/legacy/bundle.info.json', codePath: 'profileScripts/legacy/bundle.code.jnc' },
      { kind: 'url', url: 'https://example.com/script.jnp', infoPath: '' },
      { kind: 'plugin', pluginId: 'plugin' },
    ]);
  });

  test('a failed bundled restore rolls back and keeps previous script files intact', async () => {
    const { instance, dir } = bootProfiles();
    const root = path.join(dir, 'profileScripts/stable');
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'old.code.jnc'), 'original');
    const bad = {
      ...makeProfile('stable'),
      scripts: [
        { id: 'valid', pluginId: 'valid', source: { kind: 'bundled', infoPath: '', codePath: '' } },
        { id: '../escape', pluginId: 'escape', source: { kind: 'bundled', infoPath: '', codePath: '' } },
      ],
      scriptBundles: [
        { scriptId: 'valid', info: {}, codeObf: Buffer.from('new').toString('base64') },
        { scriptId: '../escape', info: {}, codeObf: Buffer.from('bad').toString('base64') },
      ],
    } as any;
    await expect((instance as any).materializeImportedBundles(bad)).rejects.toThrow('Invalid bundled script id');
    expect(fs.readFileSync(path.join(root, 'old.code.jnc'), 'utf8')).toBe('original');
    expect(fs.readdirSync(root)).toEqual(['old.code.jnc']);
  });
});

describe('synced profile copies', () => {
  const sourceData = (overrides: Record<string, unknown> = {}) => ({
    id: 'source',
    name: 'Source server',
    shortName: 'Source',
    defaultIp: 'updated.example.com',
    defaultPort: 25565,
    ips: [],
    gamemodes: ['Updated'],
    kitGamemodes: [],
    defaultGamemode: 'Updated',
    joinBehaviours: {},
    color: '#123456',
    icon: null,
    scripts: [{ id: 'updated-script' }],
    appSettingsDefaults: { delay_between_actions: 500 },
    ...overrides,
  }) as any;

  const baseJNdata = (data = sourceData()) => ({
    version: 1,
    serverList: ['source'],
    data: { source: data },
    servers: { source: { updated: { ranks: { Hero: { price: 10 } }, gkits: {} } } },
    versions: [],
    fullVersions: [],
  }) as any;

  const syncedProfile = (): CustomProfile => ({
    ...makeProfile('source-synced'),
    sourceProfileId: 'source',
    data: sourceData({
      id: 'source-synced',
      name: 'My farming profile',
      shortName: 'Farming',
      defaultIp: 'snapshot.example.com',
      scripts: [{ id: 'snapshot-script' }],
    }),
    gamemodes: { snapshot: { ranks: {}, gkits: {} } },
    scripts: [{ id: 'snapshot-script' } as any],
  });

  test('adopts source data while preserving local identity, including inside an Immer draft', () => {
    const merged = mergeProfilesIntoJNdata(baseJNdata(), [syncedProfile()]);
    expect(merged.data['source-synced']).toMatchObject({
      id: 'source-synced',
      name: 'My farming profile',
      shortName: 'Farming',
      defaultIp: 'updated.example.com',
      scripts: [{ id: 'updated-script' }],
      appSettingsDefaults: { delay_between_actions: 500 },
    });
    expect(merged.servers['source-synced']).toEqual(baseJNdata().servers.source);

    expect(() => produce({ jndata: baseJNdata() }, (draft) => {
      draft.jndata = mergeProfilesIntoJNdata(draft.jndata, [syncedProfile()]);
    })).not.toThrow();
  });

  test('falls back to stored snapshot when source is missing and leaves ordinary profiles unchanged', () => {
    const emptyBase = { ...baseJNdata(), serverList: [], data: {}, servers: {} };
    const fallback = mergeProfilesIntoJNdata(emptyBase, [syncedProfile()]);
    expect(fallback.data['source-synced']).toMatchObject({ defaultIp: 'snapshot.example.com', scripts: [{ id: 'snapshot-script' }] });
    expect(fallback.servers['source-synced']).toHaveProperty('snapshot');

    const ordinary = syncedProfile();
    delete ordinary.sourceProfileId;
    const merged = mergeProfilesIntoJNdata(baseJNdata(), [ordinary]);
    expect(merged.data['source-synced'].defaultIp).toBe('snapshot.example.com');
  });
});
