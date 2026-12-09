import path from 'path';
import fs from 'fs';
import { freshUserData, cleanupUserData } from './helpers';

describe('generateUID', () => {
  let tmpDir: string;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    tmpDir = freshUserData();
    process.env = { ...originalEnv, JNBOT_USER_DATA: tmpDir };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.resetModules();
  });

  afterAll(cleanupUserData);

  it('generates, persists, caches, and reloads a 64-char CLI fallback UID', () => {
    process.env.CLI_MODE = 'true';
    jest.resetModules();

    const generateUID = require('../../src/main/UID').default;
    const uid = generateUID();
    expect(uid).toMatch(/^C[a-z0-9]{63}$/);
    expect(generateUID()).toBe(uid);

    const filePath = path.join(tmpDir, 'jnbot', 'uid.txt');
    expect(fs.readFileSync(filePath, 'utf8')).toBe(uid);

    jest.resetModules();
    expect(require('../../src/main/UID').default()).toBe(uid);
  });

  it('throws helpful error if UID file is empty', () => {
    process.env.CLI_MODE = 'true';
    const filePath = path.join(tmpDir, 'jnbot', 'uid.txt');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, '', 'utf8');

    jest.resetModules();
    expect(() => require('../../src/main/UID').default()).toThrow(/Could not generate uid/);
  });

  it('falls back to generated UID when machineIdSync throws', () => {
    delete process.env.CLI_MODE;
    jest.resetModules();
    jest.doMock('node-machine-id', () => ({
      machineIdSync: () => { throw new Error('Access denied'); },
    }));

    const uid = require('../../src/main/UID').default();
    expect(uid).toMatch(/^C[a-z0-9]{63}$/);
  });
});
