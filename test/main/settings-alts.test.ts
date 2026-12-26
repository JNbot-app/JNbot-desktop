import path from 'path';
import fs from 'fs';
import {
  freshUserData,
  bootElectron,
  cleanupUserData,
  fileExists,
} from './helpers';
import type { AltWithData, ServerAltInfo } from '../../src/main/src/types';
import { makeEmptyProfile } from '../../src/common/profiles';
import { normalizePermissions } from '../../src/common/clientPermissions';
import { normalizeLauncherSettings } from '../../src/common/launcher';

jest.mock('axios', () => ({
  __esModule: true,
  default: { get: jest.fn(async () => null) },
  get: jest.fn(async () => null),
}));

afterAll(cleanupUserData);
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function seedProfiles() {
  const Profiles = require('../../src/main/src/functions/Profiles').default;
  const premium = makeEmptyProfile('jartexnetwork');
  premium.data = { ...premium.data, name: 'JartexNetwork', onlineMode: true };
  premium.share = { id: 'AAAAAAAAAA', official: true };
  const cracked = makeEmptyProfile('local');
  cracked.data = { ...cracked.data, name: 'Local' };
  fs.mkdirSync(path.dirname(Profiles.profilesPath), { recursive: true });
  if (!fs.existsSync(Profiles.profilesPath)) {
    fs.writeFileSync(Profiles.profilesPath, JSON.stringify({ version: 1, profiles: [premium, cracked] }));
  }
}

function bootSettings(dir = freshUserData()) {
  const electron = bootElectron(dir);
  (global as any).send = jest.fn();
  (global as any).broadcast = jest.fn();
  seedProfiles();
  const Settings = require('../../src/main/src/functions/Settings').default;
  const instance = new Settings();
  return { instance, electron, dir };
}

const altData = (password = 'pw', premium = false): ServerAltInfo => ({
  premium,
  password,
  gkits: {},
  ranks: {},
});

const alt = (username: string, password = 'pw', premium = false): AltWithData => ({
  username,
  UID: null,
  data: altData(password, premium),
});

function setAlts(instance: any, alts: AltWithData[]) {
  instance.setAltsForProfile(instance.bootstrapProfileKey, alts);
}

describe('Settings_ cold start & devices', () => {
  test('cold start creates global files lazily, boots with empty alts and a real server key', () => {
    const { dir, instance } = bootSettings();
    expect(fileExists(path.join(dir, 'appSettings'))).toBe(true);
    expect(fileExists(path.join(dir, 'shared.json'))).toBe(true);
    expect(instance.bootstrapProfileKey).toBeTruthy();
    expect(instance.bootstrapProfileKey).not.toBe('other');
    expect(instance.shared.alts).toEqual([]);

    const serverFile = path.join(dir, 'serverSettings', `${instance.bootstrapProfileKey}.json`);
    expect(fileExists(serverFile)).toBe(false);
    expect(instance.getAltsWithData()).toEqual([]);
    expect(fileExists(serverFile)).toBe(true);
  });

  test('migrates legacy devices, strips trusted flag on write, and preserves permissions', () => {
    const dir = freshUserData();
    bootSettings(dir).instance.close();

    const sharedPath = path.join(dir, 'shared.json');
    const shared = JSON.parse(fs.readFileSync(sharedPath, 'utf8'));
    shared.devices = [
      { id: 'legacy-once', token: 'once-token', name: 'Old phone', trusted: false },
      { id: 'legacy-persistent', token: 'persistent-token', name: 'Tablet', trusted: true },
    ];
    fs.writeFileSync(sharedPath, JSON.stringify(shared), 'utf8');

    const defaultPerms = normalizePermissions(undefined);
    const { instance } = bootSettings(dir);
    expect(instance.shared.devices).toEqual([
      { id: 'legacy-once', token: 'once-token', name: 'Old phone', permissions: defaultPerms },
      { id: 'legacy-persistent', token: 'persistent-token', name: 'Tablet', permissions: defaultPerms },
    ]);

    instance.updateDevice('legacy-once', { id: 'legacy-once', token: 'once-token', name: 'Renamed phone' });
    instance.close();
    const persisted = JSON.parse(fs.readFileSync(sharedPath, 'utf8'));
    expect(persisted.devices[0]).toEqual({ id: 'legacy-once', token: 'once-token', name: 'Renamed phone', permissions: defaultPerms });
  });

  test('renderer shared updates cannot wipe devices, reject device-only updates, and preserve unrelated fields', () => {
    const dir = freshUserData();
    const { instance } = bootSettings(dir);
    const device = { id: 'phone', token: 'secret', name: 'My phone' };
    instance.updateDevice(device.id, device);

    const alts = [{ username: 'Steve', UID: null }];
    const launcherOptions = normalizeLauncherSettings({ username: 'Steve' });
    instance.updateShared({ alts, launcherOptions });
    instance.updateShared({ devices: [], pluginMetadata: { example: {} } });
    expect(instance.shared.devices).toEqual([device]);
    expect(instance.shared.alts).toEqual(alts);
    expect(instance.shared.launcherOptions).toEqual(launcherOptions);

    const error = jest.spyOn(console, 'error').mockImplementation();
    instance.updateShared({ devices: [] });
    expect(error).toHaveBeenCalledWith('Invalid shared settings update: ', { devices: [] });
    error.mockRestore();

    instance.close();
    const restarted = bootSettings(dir).instance;
    expect(restarted.shared.devices).toEqual([expect.objectContaining({ id: device.id, token: device.token })]);
    restarted.close();
  });
});

describe('Settings_ alts management', () => {
  test('isolates password and premium per profile without leaking into shared.alts', () => {
    const { instance } = bootSettings();
    const premiumProfile = instance.bootstrapProfileKey;
    instance.setAltsForProfile(premiumProfile, [alt('Steve', 'secret', true)]);
    instance.setAltsForProfile('local', [alt('Steve', 'other', false)]);

    expect((instance.shared.alts[0] as any).password).toBeUndefined();
    expect((instance.shared.alts[0] as any).premium).toBeUndefined();
    expect(instance.getAltsWithDataForProfile(premiumProfile, { withPasswords: true })[0].data).toMatchObject({ password: 'secret', premium: true });
    expect(instance.getAltsWithDataForProfile('local', { withPasswords: true })[0].data).toMatchObject({ password: 'other', premium: false });
  });

  test('profile-scoped removal keeps shared identity, supports emptying, and persists reorder', () => {
    const { instance } = bootSettings();
    setAlts(instance, [alt('A'), alt('B'), alt('C')]);
    setAlts(instance, [alt('C'), alt('A')]);
    expect(instance.getAltsWithData().map((a) => a.username)).toEqual(['C', 'A']);
    expect(instance.getProfileSettings(instance.bootstrapProfileKey).altData.B).toBeUndefined();
    expect(instance.shared.alts.map((a: any) => a.username)).toContain('B');

    setAlts(instance, []);
    expect(instance.getAltsWithData()).toEqual([]);
    expect(instance.getProfileSettings(instance.bootstrapProfileKey).altData).toEqual({});
  });

  test('rejects non-array alt updates without wiping data, and preserves UID on rename', () => {
    const { instance } = bootSettings();
    setAlts(instance, [{ ...alt('Old'), UID: 'uid-old' }, alt('Other')]);
    expect(() => instance.setAltsForProfile(instance.bootstrapProfileKey, 'garbage')).toThrow('Alts must be an array');
    expect(instance.shared.alts).toHaveLength(2);

    instance.setAltsForProfile(instance.bootstrapProfileKey, [alt('New'), alt('Other')], { from: 'Old', to: 'New' });
    expect(instance.shared.alts).toEqual([{ username: 'New', UID: 'uid-old' }, { username: 'Other' }]);
  });
});

describe('Settings_ alt passwords', () => {
  const profileFile = (dir: string, profileKey: string) =>
    JSON.parse(fs.readFileSync(path.join(dir, 'serverSettings', `${profileKey}.json`), 'utf8'));

  test('keeps passwords out of alts and settings, but in the profile file', () => {
    const dir = freshUserData();
    const { instance } = bootSettings(dir);
    const profileKey = instance.bootstrapProfileKey;
    setAlts(instance, [alt('Steve', 'secret')]);

    expect(instance.getAltsWithDataForProfile(profileKey)[0].data).not.toHaveProperty('password');
    expect(instance.getProfileSettings(profileKey).altData.Steve).not.toHaveProperty('password');
    expect(instance.getAltPasswords(profileKey)).toEqual({ Steve: 'secret' });
    expect(instance.getAltPasswords(profileKey, ['Alex'])).toEqual({});

    instance.close();
    const stored = profileFile(dir, profileKey).altData.Steve.password;
    expect(stored).toBeTruthy();
    expect(stored).not.toBe('secret');
    expect(bootSettings(dir).instance.getAltPassword('Steve', profileKey)).toBe('secret');
  });

  test('keeps a password unless one is given, clears it when empty, and follows renames', () => {
    const { instance } = bootSettings();
    const profileKey = instance.bootstrapProfileKey;
    setAlts(instance, [alt('Steve', 'secret'), alt('Alex', 'other')]);

    const withoutPasswords = instance.getAltsWithDataForProfile(profileKey);
    setAlts(instance, withoutPasswords);
    expect(instance.getAltPasswords(profileKey)).toEqual({ Steve: 'secret', Alex: 'other' });

    instance.setAltsForProfile(
      profileKey,
      [{ ...withoutPasswords[0], username: 'Steve2' }, { ...withoutPasswords[1], data: { ...withoutPasswords[1].data, password: '' } }],
      { from: 'Steve', to: 'Steve2' },
    );
    expect(instance.getAltPasswords(profileKey)).toEqual({ Steve2: 'secret' });

    // A settings patch without passwords keeps them; removing an alt drops its password.
    instance.updateProfileSettings(profileKey, { path: ['altData'], value: { Steve2: { premium: false, gkits: {}, ranks: {} } } });
    expect(instance.getAltPassword('Steve2', profileKey)).toBe('secret');
    instance.updateProfileSettings(profileKey, { path: ['altData'], value: {} });
    expect(instance.getAltPasswords(profileKey)).toEqual({});
  });
});

describe('Settings_ exports keep alt passwords', () => {
  const encoded = (password: string) => Buffer.from(Buffer.from(password).toString('hex')).toString('base64');

  test('backups (cloud, file and QR transfer) include passwords of every profile and restore them', () => {
    const dir = freshUserData();
    const first = bootSettings(dir).instance;
    const active = first.bootstrapProfileKey;
    setAlts(first, [alt('Steve', 'activeSecret')]);
    first.setAltsForProfile('local', [alt('Alex', 'localSecret')]);
    first.close();

    // `local` is never opened in this session, so it comes straight from disk.
    const second = bootSettings(dir).instance;
    const backup = JSON.parse(second.toJSON());
    expect(backup.perServer[active].altData.Steve.password).toBe(encoded('activeSecret'));
    expect(backup.perServer.local.altData.Alex.password).toBe(encoded('localSecret'));
    second.close();

    const restored = bootSettings().instance;
    expect(restored.fromJSON(JSON.stringify(backup))).toBe(true);
    expect(restored.getAltPassword('Steve', active)).toBe('activeSecret');
    expect(restored.getAltPassword('Alex', 'local')).toBe('localSecret');
    expect(restored.getAltsWithDataForProfile('local')[0].data).not.toHaveProperty('password');
  });

  test('restoring a backup wins over unsaved edits of an open profile', () => {
    const source = bootSettings().instance;
    source.setAltsForProfile('local', [alt('Alex', 'fromBackup')]);
    const backup = source.toJSON();
    source.close();

    const target = bootSettings().instance;
    target.setAltsForProfile('local', [alt('Alex', 'unsaved')]);
    expect(target.fromJSON(backup)).toBe(true);
    expect(target.getAltPassword('Alex', 'local')).toBe('fromBackup');
  });

  test('profile sync copies (mobile) carry passwords and install them', async () => {
    const ProfileTransfer = require('../../src/main/src/functions/ProfileTransfer').default;
    const source = bootSettings().instance;
    source.setAltsForProfile('local', [alt('Alex', 'localSecret')]);
    const item = await new ProfileTransfer(source).export('local');
    expect(item.alts[0].data.password).toBe('localSecret');
    expect(item.settings.altData.Alex).not.toHaveProperty('password');
    source.close();

    const target = bootSettings().instance;
    const { installed, failed } = await new ProfileTransfer(target).import([item]);
    expect(failed).toEqual([]);
    expect(target.getAltPassword('Alex', installed[0].profileKey)).toBe('localSecret');
  });
});

describe('Settings_ persistence & migrations', () => {
  test('alts survive a reboot from the same userData dir', () => {
    const dir = freshUserData();
    const first = bootSettings(dir).instance;
    setAlts(first, [alt('Persist')]);
    first.sharedStorage.close();
    first.close();

    const second = bootSettings(dir).instance;
    expect(second.shared.alts.map((a: any) => a.username)).toEqual(['Persist']);
    expect(second.getAltPassword('Persist', second.bootstrapProfileKey)).toBe('pw');
  });

  test('migrates legacy shared premium only for active v2 profiles and skips newer versions', () => {
    const dir = freshUserData();
    const first = bootSettings(dir).instance;
    const active = first.bootstrapProfileKey;
    for (const profileKey of [active, 'local']) first.getProfileSettings(profileKey);
    first.close();

    const sharedPath = path.join(dir, 'shared.json');
    const shared = JSON.parse(fs.readFileSync(sharedPath, 'utf8'));
    shared.alts = [{ username: 'Steve', premium: true, UID: null }];
    shared.version = 2;
    fs.writeFileSync(sharedPath, JSON.stringify(shared), 'utf8');

    for (const [key, version] of [[active, 2], ['local', 2]] as const) {
      const p = path.join(dir, 'serverSettings', `${key}.json`);
      const s = JSON.parse(fs.readFileSync(p, 'utf8'));
      s.altData = { Steve: { password: 'pw', gkits: {}, ranks: {} } };
      s.version = version;
      fs.writeFileSync(p, JSON.stringify(s), 'utf8');
    }

    const { instance } = bootSettings(dir);
    expect(instance.getAltsWithDataForProfile('local')[0].data.premium).toBeUndefined();
    expect(instance.getAltsWithData()[0].data.premium).toBe(true);
    expect(instance.getProfileSettings(active).version).toBe(3);
    expect(instance.getProfileSettings('local').version).toBe(2);
    instance.close();

    expect(JSON.parse(fs.readFileSync(sharedPath, 'utf8')).alts[0].premium).toBeUndefined();

    // Newer version (100) is not re-migrated.
    const activePath = path.join(dir, 'serverSettings', `${active}.json`);
    const future = JSON.parse(fs.readFileSync(activePath, 'utf8'));
    future.version = 100;
    future.altData = { Steve: { password: 'pw', gkits: {}, ranks: {} } };
    fs.writeFileSync(activePath, JSON.stringify(future), 'utf8');
    const shared2 = JSON.parse(fs.readFileSync(sharedPath, 'utf8'));
    shared2.alts = [{ username: 'Steve', premium: true, UID: null }];
    fs.writeFileSync(sharedPath, JSON.stringify(shared2), 'utf8');

    const third = bootSettings(dir).instance;
    expect(third.getAltsWithData()[0].data.premium).toBe(false);
    third.close();
  });

  test('imports legacy v1 backup alt data with premium scoped to each profile', () => {
    const { instance } = bootSettings();
    const legacyBackup = {
      settings: {
        alts: [{
          username: 'Steve',
          premium: true,
          UID: null,
          jartexnetwork: { password: 'pw', gkits: {}, ranks: {} },
          pikanetwork: { password: 'pw', gkits: {}, ranks: {} },
        }],
        scripts: {}, altTags: {}, reminders: [], triggers: {}, devices: [], launcherOptions: {},
      },
    };
    expect(instance.fromJSON(JSON.stringify(legacyBackup))).toBe(true);
    expect(instance.shared.alts[0]).toEqual({ username: 'Steve', UID: null });
    expect(instance.getAltsWithDataForProfile('jartexnetwork')[0].data.premium).toBe(true);
    expect(instance.getAltsWithDataForProfile('pikanetwork')[0].data.premium).toBe(true);
  });
});

describe('Settings_ app setting ownership & legacy server list', () => {
  test('routes profile vs global app settings cleanly, batches events, and keeps settings isolated', () => {
    const { instance } = bootSettings();
    const profileKey = instance.bootstrapProfileKey;
    const profileEvent = jest.fn();
    const sharedEvent = jest.fn();
    instance.on(`profile:appSettings:${profileKey}`, profileEvent);
    instance.on('sharedAppSettings', sharedEvent);

    const next = instance.updateAppSettings(profileKey, [
      { key: 'ip', value: 'batch.example.test' },
      { key: 'port', value: 25570 },
    ]);
    expect(next).toMatchObject({ ip: 'batch.example.test', port: 25570 });
    expect(profileEvent).toHaveBeenCalledTimes(1);
    expect(sharedEvent).not.toHaveBeenCalled();

    instance.setAppSetting(profileKey, 'sidebarCollapsed', true);
    expect(instance.sharedAppSettings.sidebarCollapsed).toBe(true);
    expect(sharedEvent).toHaveBeenCalledTimes(1);
    expect(profileEvent).toHaveBeenCalledTimes(1);

    instance.updateProfileSettings(profileKey, { path: ['scripts', 'chat', 'gamemode'], value: 'survival' });
    expect(instance.getProfileAppSettings(profileKey).port).toBe(25570);
    expect(instance.getProfileSettings(profileKey).scripts.chat.gamemode).toBe('survival');
  });

  test('migrates legacy profile appSettings into appSettings.profileOverrides', () => {
    const dir = freshUserData();
    const first = bootSettings(dir).instance;
    const profileKey = first.bootstrapProfileKey;
    first.getProfileSettings(profileKey);
    first.close();

    const profilePath = path.join(dir, 'serverSettings', `${profileKey}.json`);
    const profileSettings = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
    profileSettings.appSettings = { join_delay: 60000 };
    fs.writeFileSync(profilePath, JSON.stringify(profileSettings), 'utf8');

    const second = bootSettings(dir).instance;
    expect(second.getProfileAppSettings(profileKey).join_delay).toBe(60000);
    second.close();

    expect(JSON.parse(fs.readFileSync(profilePath, 'utf8')).appSettings).toBeUndefined();
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'appSettings'), 'utf8')).profileOverrides[profileKey].join_delay).toBe(60000);
  });

  test('retains pending legacy servers until cleared', () => {
    const dir = freshUserData();
    fs.writeFileSync(
      path.join(dir, 'appSettings'),
      JSON.stringify({ server: 'pikanetwork', lastProfile: 'pikanetwork', installedServers: ['pikanetwork', 'jartexnetwork'] }),
    );
    const { instance } = bootSettings(dir);
    expect(instance.legacyServers).toEqual(['pikanetwork']);
    expect(instance.bootstrapProfileKey).toBe('pikanetwork');

    instance.setLegacyServers([]);
    expect(instance.legacyServers).toEqual([]);
    instance.close();
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'appSettings'), 'utf8')).installedServers).toBeUndefined();
  });
});
