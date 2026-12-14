import { freshUserData, bootElectron, cleanupUserData } from './helpers';
import type { AltWithData } from '../../src/main/src/types';

jest.mock('axios', () => ({
  __esModule: true,
  default: { get: jest.fn(async () => null) },
  get: jest.fn(async () => null),
}));

afterAll(cleanupUserData);
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function bootSettings(dir = freshUserData()) {
  bootElectron(dir);
  (global as any).send = jest.fn();
  (global as any).broadcast = jest.fn();
  const Settings = require('../../src/main/src/functions/Settings').default;
  return { instance: new Settings(), dir };
}

const alt = (username: string, password = 'pw'): AltWithData => ({
  username,
  UID: null,
  data: { premium: false, password, gkits: {}, ranks: {} },
});

describe('Settings backup passwords consistency', () => {
  test('toJSON encodes passwords for active and inactive profiles and round-trips losslessly', () => {
    const { instance: inst1 } = bootSettings();
    const active = inst1.bootstrapProfileKey;
    inst1.setAltsForProfile(active, [alt('user1', 'superSecret99!')]);
    inst1.setAltsForProfile('local', [alt('user2', 'copySecret88?')]);

    const exported1 = inst1.toJSON();
    const parsed = JSON.parse(exported1);
    const activeStored = parsed.perServer[active].altData.user1.password;
    const inactiveStored = parsed.perServer.local.altData.user2.password;
    expect(activeStored).not.toBe('superSecret99!');
    expect(inactiveStored).not.toBe('copySecret88?');
    expect(/^[A-Za-z0-9+/]+={0,2}$/.test(activeStored)).toBe(true);
    expect(/^[A-Za-z0-9+/]+={0,2}$/.test(inactiveStored)).toBe(true);
    inst1.close();

    const { instance: inst2 } = bootSettings();
    inst2.fromJSON(exported1);
    expect(inst2.getAltPassword('user1', active)).toBe('superSecret99!');
    expect(inst2.getAltPassword('user2', 'local')).toBe('copySecret88?');

    const exported2 = inst2.toJSON();
    inst2.close();
    const { instance: inst3 } = bootSettings();
    inst3.fromJSON(exported2);
    expect(inst3.getAltPassword('user1', active)).toBe('superSecret99!');
    expect(inst3.getAltPassword('user2', 'local')).toBe('copySecret88?');
    inst3.close();
  });

  test('fromJSON recovers both legacy plaintext and encoded passwords', () => {
    const { instance } = bootSettings();
    const legacyBackup = JSON.parse(instance.toJSON());
    legacyBackup.perServer = {
      profileA: {
        scripts: {}, reminders: [], triggers: {}, altTags: [], pluginData: {}, version: 2,
        altData: { botA: { password: 'plaintext_password_abc', ranks: {}, gkits: {} } },
      },
      profileB: {
        scripts: {}, reminders: [], triggers: {}, altTags: [], pluginData: {}, version: 2,
        altData: {
          botB: {
            password: Buffer.from(Buffer.from('encoded_password_xyz').toString('hex')).toString('base64'),
            ranks: {},
            gkits: {},
          },
        },
      },
    };

    expect(instance.fromJSON(JSON.stringify(legacyBackup))).toBe(true);
    expect(instance.getAltPassword('botA', 'profileA')).toBe('plaintext_password_abc');
    expect(instance.getAltPassword('botB', 'profileB')).toBe('encoded_password_xyz');
  });
});
