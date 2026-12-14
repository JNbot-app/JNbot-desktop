import ProfileTransfer, {
  type PortableProfilePackage,
} from '../../src/main/src/functions/ProfileTransfer';

const packageFor = (
  ownerId: string,
  profileKey = 'jartexnetwork',
  revision = 'revision-1',
): PortableProfilePackage =>
  ({
    version: 1,
    source: { ownerId, profileKey },
    revision,
    exportedAt: 1,
    profile: {
      id: profileKey,
      predefined: false,
      createdAt: 1,
      updatedAt: 1,
      data: { id: profileKey, name: 'Jartex' },
      gamemodes: {},
    },
    settings: { scripts: {}, altData: {}, altTags: [], reminders: [], triggers: {}, pluginData: {}, version: 2 },
    appSettings: {},
    alts: [],
  }) as PortableProfilePackage;

function settings(existingRevision?: string) {
  const profiles = {
    get: jest.fn(() => (existingRevision ? { remoteSource: { revision: existingRevision } } : undefined)),
    materializeSyncedProfile: jest.fn(async (profile) => profile),
    upsert: jest.fn(),
  };
  return {
    profiles,
    replaceProfileSettings: jest.fn(),
    replaceProfileAppSettings: jest.fn(),
    setAltsForProfile: jest.fn(),
  } as any;
}

describe('ProfileTransfer imports', () => {
  test('isolates keys per owner, skips unchanged revisions, and replaces all slices on new revision', async () => {
    const unchanged = settings('revision-1');
    const result = await new ProfileTransfer(unchanged).import([
      packageFor('owner-a'),
      packageFor('owner-b'),
    ]);
    expect(result.failed).toEqual([]);
    expect(result.installed[0].profileKey).not.toBe(result.installed[1].profileKey);
    expect(result.installed[0].profileKey).toMatch(/^remote-[a-f0-9]{32}$/);
    expect(unchanged.profiles.materializeSyncedProfile).not.toHaveBeenCalled();
    expect(unchanged.replaceProfileSettings).not.toHaveBeenCalled();

    const updated = settings('older');
    const item = packageFor('owner-a');
    const updatedRes = await new ProfileTransfer(updated).import([item]);
    const key = updatedRes.installed[0].profileKey;
    expect(updated.profiles.upsert).toHaveBeenCalledTimes(1);
    expect(updated.replaceProfileSettings).toHaveBeenCalledWith(key, item.settings);
    expect(updated.replaceProfileAppSettings).toHaveBeenCalledWith(key, item.appSettings);
    expect(updated.setAltsForProfile).toHaveBeenCalledWith(key, item.alts);
  });

  test('one invalid cache entry does not block valid copies', async () => {
    const target = settings('revision-1');
    const result = await new ProfileTransfer(target).import([
      { ...packageFor('owner-a'), alts: null } as never,
      packageFor('owner-b'),
    ]);
    expect(result.failed).toHaveLength(1);
    expect(result.installed).toHaveLength(1);
  });
});
