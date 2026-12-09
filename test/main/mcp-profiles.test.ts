import { McpProfiles } from '../../src/main/src/functions/mcp/McpProfiles';
import { mergeProfilesIntoJNdata, type CustomProfile } from '../../src/common/profiles';

/** In-memory stand-ins for the settings, plugin library and alt editor McpProfiles uses. */
function setup(initial: CustomProfile[] = []) {
  let profiles = initial.map((profile) => structuredClone(profile));
  const altData: Record<string, Array<{ username: string; data: any }>> = {};
  const altTags: Record<string, any[]> = {};
  const pluginData: Record<string, Record<string, { pinned?: boolean; extension?: boolean }>> = {};
  const overrides: Record<string, Record<string, unknown>> = {};
  const settings = {
    profiles: {
      get: (id: string) => profiles.find((profile) => profile.id === id),
      upsert: (profile: CustomProfile) => { profiles = [...profiles.filter(({ id }) => id !== profile.id), profile]; },
      remove: (id: string) => { profiles = profiles.filter((profile) => profile.id !== id); },
    },
    get JNdata() {
      return mergeProfilesIntoJNdata({ serverList: [], data: {}, servers: {}, versions: ['1.8.9', '1.20.4'] } as any, profiles);
    },
    getAltsWithDataForProfile: (key: string) => structuredClone(altData[key] ?? []),
    setAltsForProfile: (key: string, alts: any[]) => { altData[key] = structuredClone(alts); },
    getProfileSettings: (key: string) => ({
      altTags: structuredClone(altTags[key] ?? []),
      pluginData: structuredClone(pluginData[key] ?? {}),
    }),
    updateProfileSettings: (key: string, patch: { value: any[] }) => { altTags[key] = structuredClone(patch.value); },
    getProfileAppSettingOverrides: (key: string) => structuredClone(overrides[key] ?? {}),
    replaceProfileAppSettings: (key: string, values: Record<string, unknown>) => { overrides[key] = structuredClone(values); },
    getProfileAppSettings: (key: string) => ({ version: '1.8.9', join_delay: 4000, theme: 'dark', ...overrides[key] }),
  };
  const clientEvents = {
    upsertAlt: (key: string, { alt, originalUsername }: any) => {
      const ranks = settings.JNdata.servers[key] ?? {};
      for (const [mode, rank] of Object.entries(alt.data.ranks))
        if (!(ranks[mode]?.ranks ?? {})[rank as string]) throw new TypeError(`The rank ${rank} is unavailable for ${mode}.`);
      const rest = (altData[key] ?? []).filter(({ username }) => username !== (originalUsername ?? alt.username));
      altData[key] = [...rest, alt];
    },
    deleteAlt: (key: string, { username }: any) => {
      altData[key] = (altData[key] ?? []).filter((alt) => alt.username !== username);
    },
  };
  const macros = {
    toList: () => [
      { pluginId: 'farm', name: 'Farm', scriptType: 'script' },
      { pluginId: 'joiner', name: 'Joiner', scriptType: 'action' },
      { pluginId: 'ownUi', name: 'Own UI', scriptType: 'profileUi' },
      { pluginId: 'libUi', name: 'Library UI', scriptType: 'profileUi' },
    ],
  };
  const service = new McpProfiles({ settings, clientEvents, macros } as any);
  return { service, settings, altData, altTags, pluginData, overrides };
}

const create = (service: McpProfiles) =>
  service.save({ name: 'Test', host: 'play.test.net', gamemodes: undefined }).profileKey!;

describe('McpProfiles', () => {
  it('creates a profile and edits gamemodes, ranks and join methods', () => {
    const { service, settings } = setup();
    const key = create(service);
    expect(service.view(key)).toMatchObject({ name: 'Test', host: 'play.test.net', port: 25565, gamemodes: ['Hub'], editable: true });

    const { profile } = service.save({
      profileKey: key,
      gamemodes: ['Hub', 'Factions'],
      ranksGkits: { FACTIONS: { ranks: { VIP: { price: 10, color: '#ffaa00' } } } },
      joinBehaviours: { Factions: { kind: 'action', pluginId: 'joiner' } },
      scripts: [{ pluginId: 'farm' }],
    });
    expect(profile.ranksGkits.Factions).toEqual({ ranks: { VIP: { price: 10, color: '#ffaa00' } }, gkits: {} });
    expect(profile.joinBehaviours.Factions).toMatchObject({ kind: 'action', pluginId: 'joiner' });
    expect(profile.scripts).toEqual([{ pluginId: 'farm', name: 'Farm' }]);

    // Reads use the forms writes accept: hex colors, numeric port, known setting keys.
    settings.profiles.get(key)!.data.color = 'rgb(174, 76, 230)';
    settings.profiles.get(key)!.data.appSettingsDefaults = { port: '42365', auto_version: false } as any;
    expect(service.view(key)).toMatchObject({ color: '#ae4ce6', appSettingsDefaults: { port: 42365 } });
    expect(service.view(key).appSettingsDefaults).not.toHaveProperty('auto_version');

    // Removing a gamemode removes what belongs to it.
    const pruned = service.save({ profileKey: key, gamemodes: ['Hub'] }).profile;
    expect(pruned.ranksGkits).toEqual({});
    expect(pruned.joinBehaviours.Factions).toBeUndefined();
  });

  it('rejects invalid input without saving anything', () => {
    const { service, settings } = setup();
    const key = create(service);
    const before = JSON.stringify(settings.profiles.get(key));
    expect(() => service.save({ profileKey: key, ranksGkits: { Skyblock: { gkits: {} } } })).toThrow(/not one of the profile's gamemodes/);
    expect(() => service.save({ profileKey: key, color: 'orange' })).toThrow();
    expect(() => service.save({ profileKey: key, scripts: [{ pluginId: 'missing' }] })).toThrow(/Unknown plugin/);
    expect(() => service.save({ profileKey: key, joinBehaviours: { Hub: { kind: 'action', pluginId: 'farm' } } })).toThrow(/needs a action/);
    expect(() => service.save({ profileKey: key, gamemodes: ['Bad Name'] })).toThrow();
    expect(service.save({ profileKey: key, name: 'Renamed', dryRun: true }).profile.name).toBe('Renamed');
    expect(JSON.stringify(settings.profiles.get(key))).toBe(before);
  });

  it('refuses installed profiles but makes editable copies of them', () => {
    const { service } = setup();
    const key = create(service);
    const { service: withShare } = setup([{ ...(service as any).scriptHandler.settings.profiles.get(key), share: { id: 'x', official: true } }]);
    expect(withShare.view(key)).toMatchObject({ editable: false });
    expect(() => withShare.save({ profileKey: key, name: 'Nope' })).toThrow(/cannot be edited/);

    const copy = withShare.save({ copyFrom: key, name: 'My copy' });
    expect(copy.profile).toMatchObject({ name: 'My copy', editable: true });
    expect(copy.profileKey).not.toBe(key);
  });

  it('keeps existing script references, like bundled ones, when reordering', () => {
    const { service, settings } = setup();
    const key = create(service);
    const bundled = { id: 's1', pluginId: 'packed', source: { kind: 'bundled', infoPath: 'a', codePath: 'b' } } as const;
    settings.profiles.upsert({ ...settings.profiles.get(key)!, scripts: [bundled] });
    service.save({ profileKey: key, scripts: [{ pluginId: 'farm' }, { pluginId: 'packed', hidden: true }] });
    expect(settings.profiles.get(key)!.scripts).toEqual([
      expect.objectContaining({ pluginId: 'farm', order: 0, source: { kind: 'plugin', pluginId: 'farm' } }),
      { ...bundled, order: 1, hidden: true },
    ]);
  });

  it('saves alts all or nothing, keeping passwords', () => {
    const { service, altData } = setup();
    const key = create(service);
    service.save({ profileKey: key, gamemodes: ['Hub', 'Factions'], ranksGkits: { Factions: { ranks: { VIP: { price: 1, color: '#ffffff' } } } } });
    altData[key] = [{ username: 'Zola', data: { premium: false, password: 'secret', ranks: {}, gkits: {} } }];

    service.saveAlts(key, { upsert: [{ account: 'zola', ranks: { Factions: 'VIP' } }, { account: 'Mika' }] });
    expect(altData[key].find(({ username }) => username === 'Zola')!.data).toMatchObject({ password: 'secret', ranks: { factions: 'VIP' } });
    expect(service.alts(key).alts.map(({ account }) => account).sort()).toEqual(['Mika', 'Zola']);
    expect(JSON.stringify(service.alts(key))).not.toContain('secret');

    const before = structuredClone(altData[key]);
    expect(() => service.saveAlts(key, { remove: ['Mika'], upsert: [{ account: 'Zola', ranks: { Factions: 'MVP' } }] })).toThrow(/Nothing was saved/);
    expect(altData[key]).toEqual(before);
  });

  it('creates, fills and deletes alt tags by name, undoing everything on a bad name', () => {
    const { service, altData, altTags } = setup();
    const key = create(service);
    altData[key] = [{ username: 'Zola', data: { ranks: {}, gkits: {} } }];

    service.saveAlts(key, { upsert: [{ account: 'Mika' }], tags: [{ name: 'Farmers', alts: ['zola', 'mika'] }] });
    expect(altTags[key]).toEqual([expect.objectContaining({ name: 'Farmers', alts: ['Zola', 'Mika'] })]);
    service.saveAlts(key, { tags: [{ name: 'farmers', rename: 'Miners', remove: ['Zola'] }] });
    expect(altTags[key]).toEqual([expect.objectContaining({ name: 'Miners', alts: ['Mika'] })]);

    const before = structuredClone({ alts: altData[key], tags: altTags[key] });
    expect(() => service.saveAlts(key, { upsert: [{ account: 'Nova' }], tags: [{ name: 'Miners', add: ['Ghost'] }] })).toThrow(/Ghost is not an alt/);
    expect({ alts: altData[key], tags: altTags[key] }).toEqual(before);

    service.saveAlts(key, { tags: [{ name: 'Miners', delete: true }] });
    expect(altTags[key]).toEqual([]);
  });

  it('changes and resets the user\'s own profile settings, checked like the wizard', () => {
    const { service, overrides } = setup();
    const key = create(service);
    expect(service.saveAppSettings(key, { join_delay: 2500, version: '1.20.4' })).toMatchObject({
      values: { join_delay: 2500, version: '1.20.4' },
      changed: ['version', 'join_delay'],
    });
    expect(service.appSettings(key).values).not.toHaveProperty('theme');
    expect(() => service.saveAppSettings(key, { theme: 'light' })).toThrow(/not a profile setting/);
    expect(() => service.saveAppSettings(key, { version: '1.2.5' })).toThrow(/does not support/);
    expect(() => service.saveAppSettings(key, { join_delay: -1 })).toThrow();
    service.saveAppSettings(key, {}, ['join_delay']);
    expect(overrides[key]).toEqual({ version: '1.20.4' });
  });

  it('reports enabledProfileUi combining own extensions and per-profile toggles', () => {
    const { service, pluginData } = setup();
    const key = create(service);
    service.save({ profileKey: key, profileUi: ['ownUi'] });
    expect(service.view(key).enabledProfileUi).toEqual([{ pluginId: 'ownUi', name: 'Own UI' }]);

    pluginData[key] = { ownUi: { extension: false }, libUi: { extension: true } };
    expect(service.view(key).enabledProfileUi).toEqual([{ pluginId: 'libUi', name: 'Library UI' }]);
  });
});
