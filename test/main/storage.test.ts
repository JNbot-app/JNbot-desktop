import fs from 'fs';
import path from 'path';
import { freshUserData, cleanupUserData, readJson, writeRaw } from './helpers';
import StorageModule from '../../src/main/src/functions/storage/Storage';

type Doc = { version: number; items: string[] };
const makeDefault = (): Doc => ({ version: 1, items: [] });

afterAll(cleanupUserData);
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('StorageModule', () => {
  test('creates new file on cold start, reads existing files, and applies afterRead', () => {
    const nested = path.join(freshUserData(), 'nested', 'store.json');
    const created = new StorageModule<Doc>(nested, makeDefault);
    expect(created.isNewUser).toBe(true);
    expect(fs.existsSync(nested)).toBe(true);
    expect(created.get()).toEqual(makeDefault());
    created.close();

    const existing = path.join(freshUserData(), 'store.json');
    writeRaw(existing, JSON.stringify({ version: 1, items: ['a'] }));
    const loaded = new StorageModule<Doc>(existing, makeDefault, {
      afterRead: (d) => ({ ...d, items: [...d.items, 'injected'] }),
    });
    expect(loaded.isNewUser).toBe(false);
    expect(loaded.get().items).toEqual(['a', 'injected']);
    loaded.close();
  });

  test('falls back to default on corrupt JSON or failed validation', () => {
    const corrupt = path.join(freshUserData(), 'corrupt.json');
    writeRaw(corrupt, '{ this is : not json ]');
    const s1 = new StorageModule<Doc>(corrupt, makeDefault);
    expect(s1.get()).toEqual(makeDefault());
    s1.close();

    const invalid = path.join(freshUserData(), 'invalid.json');
    writeRaw(invalid, JSON.stringify({ version: 1, items: 'not-an-array' }));
    const s2 = new StorageModule<Doc>(invalid, makeDefault, { validate: (d) => Array.isArray(d.items) });
    expect(s2.get().items).toEqual([]);
    s2.close();
  });

  test('set + close persists to disk and close is idempotent', () => {
    const file = path.join(freshUserData(), 'store.json');
    const store = new StorageModule<Doc>(file, makeDefault);
    store.set({ version: 2, items: ['x', 'y'] });
    store.close();
    store.close();
    expect(readJson(file)).toEqual({ version: 2, items: ['x', 'y'] });
  });

  test('saves within the delay even while changes keep coming', () => {
    const file = path.join(freshUserData(), 'store.json');
    const store = new StorageModule<Doc>(file, makeDefault);
    for (let i = 1; i <= 10; i++) {
      store.set({ version: i, items: [] });
      jest.advanceTimersByTime(1000);
    }
    expect(readJson(file).version).toBeGreaterThanOrEqual(5);
    store.close();
    expect(readJson(file).version).toBe(10);
  });

  test('a failed write keeps the previous file and leaves no temporary file', () => {
    const dir = freshUserData();
    const file = path.join(dir, 'store.json');
    writeRaw(file, JSON.stringify({ version: 1, items: ['kept'] }));
    const store = new StorageModule<Doc>(file, makeDefault);
    jest.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('crash'); });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    store.set({ version: 2, items: [] });
    store.close();
    jest.restoreAllMocks();

    expect(readJson(file)).toEqual({ version: 1, items: ['kept'] });
    expect(fs.readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });
});
