import fs from 'fs';
import path from 'path';
import StorageModule from '../../src/main/src/functions/storage/Storage';
import Recordings from '../../src/main/src/functions/storage/Recordings';
import { migrateLegacySettings } from '../../src/main/src/functions/storage/migrateSettings';
import Console from '../../src/main/src/functions/Console';

describe('Storage and Disk Failure Resilience', () => {
  const tmpDir = path.join(__dirname, 'tmp-resilience-tests');

  beforeAll(() => {
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
  });

  afterAll(() => {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  });

  afterEach(() => jest.restoreAllMocks());

  describe('StorageModule Resilience', () => {
    interface TestData { name: string; count: number; }
    const defaultData = (): TestData => ({ name: 'default', count: 0 });

    it('falls back to defaults on 0-byte or unreadable (EACCES) files', () => {
      const emptyPath = path.join(tmpDir, 'empty.json');
      fs.writeFileSync(emptyPath, '', 'utf8');
      const s1 = new StorageModule<TestData>(emptyPath, defaultData);
      expect(s1.get()).toEqual({ name: 'default', count: 0 });
      s1.close();

      const lockedPath = path.join(tmpDir, 'unreadable.json');
      fs.writeFileSync(lockedPath, JSON.stringify({ name: 'locked', count: 99 }), 'utf8');
      jest.spyOn(fs, 'readFileSync').mockImplementation(() => { throw new Error('EACCES'); });
      const s2 = new StorageModule<TestData>(lockedPath, defaultData);
      expect(s2.get()).toEqual({ name: 'default', count: 0 });
      s2.close();
    });

    it('preserves in-memory state without throwing on ENOSPC, EIO, or read-only openSync', () => {
      const filePath = path.join(tmpDir, 'enospc-save.json');
      const storage = new StorageModule<TestData>(filePath, defaultData);

      const writeSpy = jest.spyOn(fs, 'writeSync').mockImplementation(() => {
        throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
      });
      storage.set({ name: 'updated', count: 42 });
      expect(() => storage.save()).not.toThrow();
      expect(storage.get()).toEqual({ name: 'updated', count: 42 });
      writeSpy.mockRestore();

      const truncSpy = jest.spyOn(fs, 'ftruncateSync').mockImplementation(() => {
        throw Object.assign(new Error('EIO'), { code: 'EIO' });
      });
      expect(() => storage.save()).not.toThrow();
      truncSpy.mockRestore();
      storage.close();

      const roPath = path.join(tmpDir, 'readonly.json');
      fs.writeFileSync(roPath, JSON.stringify({ name: 'initial', count: 5 }), 'utf8');
      const origOpen = fs.openSync;
      jest.spyOn(fs, 'openSync').mockImplementation((p: any, flags: any, ...args: any[]) => {
        if (flags === 'r+') throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
        return origOpen.call(fs, p, flags, ...args);
      });
      const ro = new StorageModule<TestData>(roPath, defaultData);
      ro.set({ name: 'new', count: 10 });
      expect(() => { ro.save(); ro.close(); }).not.toThrow();
      expect(ro.get()).toEqual({ name: 'new', count: 10 });
    });
  });

  describe('Recordings Resilience', () => {
    it('handles unreadable dir, skips corrupt files, and returns null for missing data', async () => {
      const fsPromises = require('fs/promises');
      const readdirSpy = jest.spyOn(fsPromises, 'readdir').mockRejectedValueOnce(new Error('ENOENT'));
      expect(await new Recordings().getRecordings()).toEqual([]);

      readdirSpy.mockResolvedValueOnce(['valid.json', 'corrupt.json', 'empty.json', 'other.txt']);
      jest.spyOn(fsPromises, 'readFile').mockImplementation((p: string) => {
        if (p.includes('valid.json')) return Promise.resolve(JSON.stringify({ id: 'rec-1', name: 'Valid' }));
        if (p.includes('corrupt.json')) return Promise.resolve('{"truncated": ');
        if (p.includes('empty.json')) return Promise.resolve('');
        return Promise.reject(new Error('ENOENT'));
      });
      const recordings = new Recordings();
      expect(await recordings.getRecordings()).toEqual([{ id: 'rec-1', name: 'Valid' }]);
      expect(await recordings.getRecordingData('missing-id')).toBeNull();
    });

    it('handles ENOSPC on updateName and updateRecordingData without throwing', async () => {
      const recordings = new Recordings();
      const fsPromises = require('fs/promises');
      jest.spyOn(recordings, 'getRecordings').mockResolvedValue([{ id: 'rec-1', name: 'Old' } as any]);
      jest.spyOn(fsPromises, 'writeFile').mockRejectedValue(new Error('ENOSPC'));

      await expect(recordings.updateName('rec-1', 'New')).resolves.not.toThrow();
      await expect(recordings.updateRecordingData('rec-1', 'log')).resolves.not.toThrow();
    });
  });

  it('migrateLegacySettings leaves legacy file intact on ENOSPC', () => {
    const legacyPath = path.join(tmpDir, 'legacy-full.json');
    fs.writeFileSync(legacyPath, JSON.stringify({ alts: [{ username: 'Steve' }], launcherOptions: {} }), 'utf8');
    jest.spyOn(fs, 'writeFileSync').mockImplementation(() => {
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    });

    const result = migrateLegacySettings({
      legacyPath,
      sharedPath: path.join(tmpDir, 'shared.json'),
      serverDir: path.join(tmpDir, 'serverSettings'),
      appSettingsPath: path.join(tmpDir, 'appSettings.json'),
      defaultJNdata: {} as any,
    });
    expect(result).toBe(false);
    expect(fs.existsSync(legacyPath)).toBe(true);
  });

  it('Console openStream handles read-only directory without throwing', () => {
    jest.spyOn(fs, 'mkdirSync').mockImplementation(() => {
      throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    });
    expect(() => {
      const c = new Console(() => ({ script_console_logging: true, logging_dir: path.join(tmpDir, 'readonly-logs') }) as any);
      c.writeStream('test message', 'script-1');
      c.closeStream();
    }).not.toThrow();
  });
});
