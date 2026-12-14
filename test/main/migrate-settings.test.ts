import path from 'path';
import fs from 'fs';
import { migrateLegacySettings } from '../../src/main/src/functions/storage/migrateSettings';
import { freshUserData, cleanupUserData, readJson, writeRaw } from './helpers';

describe('migrateSettings', () => {
  let tmpDir: string;
  let legacyPath: string;
  let sharedPath: string;
  let serverDir: string;
  let appSettingsPath: string;
  const defaultJNdata: any = { serverList: ['jartexnetwork', 'pikanetwork'] };

  beforeEach(() => {
    tmpDir = freshUserData();
    legacyPath = path.join(tmpDir, 'settings.json');
    sharedPath = path.join(tmpDir, 'shared.json');
    serverDir = path.join(tmpDir, 'serverSettings');
    appSettingsPath = path.join(tmpDir, 'appSettings.json');
  });

  afterAll(cleanupUserData);

  const opts = () => ({ legacyPath, sharedPath, serverDir, appSettingsPath, defaultJNdata });

  it('returns false on missing or corrupt legacy file, and backs up if sharedPath already exists', () => {
    expect(migrateLegacySettings(opts())).toBe(false);
    expect(fs.existsSync(sharedPath)).toBe(false);

    writeRaw(legacyPath, '{ not valid json');
    expect(migrateLegacySettings(opts())).toBe(false);
    expect(fs.existsSync(sharedPath)).toBe(false);

    writeRaw(legacyPath, JSON.stringify({ alts: [] }));
    writeRaw(sharedPath, JSON.stringify({ version: 3 }));
    expect(migrateLegacySettings(opts())).toBe(false);
    expect(fs.existsSync(legacyPath + '.bak')).toBe(true);
  });

  it('migrates full legacy settings.json into shared.json and serverSettings files', () => {
    const legacy = {
      alts: [
        {
          username: 'Player1',
          UID: 'uid-123',
          email: 'player1@test.com',
          premium: true,
          jartexnetwork: { password: 'pw-jartex', gkits: { kit1: 1 }, ranks: { vip: true } },
          pikanetwork: { password: 'pw-pika' },
        },
        { username: 'Player2', UID: null },
      ],
      devices: [{ id: 'dev-1', name: 'Mobile' }],
      launcherOptions: { memory: 4096 },
      reminders: [{ id: 'rem-1', text: 'Vote' }],
      triggers: { on_death: { active: 4, onByDefault: true } },
      scripts: { jartexnetwork: { scriptA: { enabled: true } } },
      altTags: { jartexnetwork: ['tag1'] },
    };

    writeRaw(legacyPath, JSON.stringify(legacy));
    writeRaw(appSettingsPath, JSON.stringify({ server: 'jartexnetwork' }));

    expect(migrateLegacySettings(opts())).toBe(true);
    expect(fs.existsSync(legacyPath + '.bak')).toBe(true);

    const shared = readJson(sharedPath);
    expect(shared).toMatchObject({ version: 3, devices: legacy.devices, launcherOptions: legacy.launcherOptions });
    expect(shared.alts).toEqual([
      { username: 'Player1', UID: 'uid-123', email: 'player1@test.com' },
      { username: 'Player2', UID: null },
    ]);

    const jartexSettings = readJson(path.join(serverDir, 'jartexnetwork.json'));
    expect(jartexSettings).toMatchObject({
      version: 3,
      reminders: legacy.reminders,
      scripts: legacy.scripts.jartexnetwork,
      altTags: ['tag1'],
      triggers: [{ id: 'legacy-on_death', event: 'death', enabled: true, actions: [{ type: 'notification' }] }],
    });
    expect(jartexSettings.altData.Player1).toEqual({
      premium: true, password: 'pw-jartex', gkits: { kit1: 1 }, ranks: { vip: true },
    });

    const pikaSettings = readJson(path.join(serverDir, 'pikanetwork.json'));
    expect(pikaSettings.altData.Player1.password).toBe('pw-pika');
    expect(pikaSettings.reminders).toEqual([]);
    expect(pikaSettings.triggers).toEqual([]);
  });

  it('defaults current server to jartexnetwork when appSettings is missing', () => {
    writeRaw(legacyPath, JSON.stringify({ alts: [{ username: 'User1' }], reminders: [{ text: 'Check' }] }));
    expect(migrateLegacySettings(opts())).toBe(true);
    expect(readJson(path.join(serverDir, 'jartexnetwork.json')).reminders).toEqual([{ text: 'Check' }]);
  });
});
