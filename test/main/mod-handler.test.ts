import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

const mockFromProjectVersion = jest.fn();
const mockFromProjectId = jest.fn();

jest.mock('../../src/main/src/functions/minecraft/launcher/Modrinth', () => ({
  __esModule: true,
  default: {
    fromProjectVersion: (...args: unknown[]) => mockFromProjectVersion(...args),
    fromProjectId: (...args: unknown[]) => mockFromProjectId(...args),
  },
}));

import ModHandler from '../../src/main/src/functions/minecraft/launcher/ModHandler';

describe('ModHandler', () => {
  let root: string;
  const originalFetch = global.fetch;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'jnbot-modhandler-'));
    mockFromProjectVersion.mockReset();
    mockFromProjectId.mockReset();
  });

  afterEach(async () => {
    global.fetch = originalFetch;
    await fs.rm(root, { recursive: true, force: true });
  });

  it('takeLegacyActive returns legacy active lists once, clears them, and persists', async () => {
    const settingsPath = path.join(root, 'libraries/jnbot/modSettings.json');
    await fs.mkdir(path.dirname(settingsPath), { recursive: true });
    await fs.writeFile(
      settingsPath,
      JSON.stringify({
        mods: {},
        modpacks: {},
        active: { '1.20.4': { mods: ['mod-a'], modPacks: ['pack-1'] } },
      }),
    );

    const handler = new ModHandler(root);
    expect(handler.takeLegacyActive()).toEqual({
      '1.20.4': { mods: ['mod-a'], modPacks: ['pack-1'] },
    });
    expect(handler.takeLegacyActive()).toBeUndefined();
  });

  it('installMod skips fetch when jar already exists and writes bytes when missing', async () => {
    const fetchMock = jest.fn(async () => ({
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    }));
    global.fetch = fetchMock as any;

    const handler = new ModHandler(root);
    const modInfo = {
      id: 'v-sodium',
      projectId: 'p-sodium',
      mcVersion: '1.20.4',
      name: 'Sodium',
      file: { filename: 'sodium.jar', url: 'https://cdn.modrinth.com/data/x/versions/v-sodium/sodium.jar' },
    } as any;

    await handler.installMod(modInfo);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const jarPath = path.join(root, 'libraries/jnbot/mods/1.20.4/sodium.jar');
    expect(Array.from(await fs.readFile(jarPath))).toEqual([1, 2, 3, 4]);

    // Second call must skip download
    await handler.installMod(modInfo);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('installModPack extracts .mrpack, copies nested configs without overwriting existing ones, and deduplicates jars in loadMods', async () => {
    // Build a real .mrpack zip in memory containing modrinth.index.json + config files
    const zip = new AdmZip();
    zip.addFile(
      'modrinth.index.json',
      Buffer.from(
        JSON.stringify({
          files: [
            {
              path: 'mods/sodium.jar',
              downloads: ['https://cdn.modrinth.com/data/a/versions/v-sodium/sodium.jar'],
            },
            {
              path: 'mods/lithium.jar',
              downloads: ['https://cdn.modrinth.com/data/b/versions/v-lithium/lithium.jar'],
            },
          ],
        }),
      ),
    );
    zip.addFile('config/existing.toml', Buffer.from('from-modpack'));
    zip.addFile('config/sub/new.toml', Buffer.from('fresh-config'));
    const mrpackBytes = zip.toBuffer();

    // Pre-create an existing user config that must NOT be overwritten
    await fs.mkdir(path.join(root, 'config'), { recursive: true });
    await fs.writeFile(path.join(root, 'config/existing.toml'), 'user-custom');

    const modInfoById: Record<string, any> = {
      'v-sodium': {
        id: 'v-sodium',
        projectId: 'p-sodium',
        mcVersion: '1.20.4',
        file: { filename: 'sodium.jar', url: 'https://cdn.modrinth.com/data/a/versions/v-sodium/sodium.jar' },
      },
      'v-lithium': {
        id: 'v-lithium',
        projectId: 'p-lithium',
        mcVersion: '1.20.4',
        file: { filename: 'lithium.jar', url: 'https://cdn.modrinth.com/data/b/versions/v-lithium/lithium.jar' },
      },
      'v-pack': {
        id: 'v-pack',
        projectId: 'p-pack',
        mcVersion: '1.20.4',
        file: { filename: 'pack.mrpack', url: 'https://cdn.modrinth.com/data/p/versions/v-pack/pack.mrpack' },
      },
    };

    mockFromProjectVersion.mockImplementation(async (id: string) => ({
      toModInfo: () => modInfoById[id],
      toModPackInfo: () => modInfoById[id],
    }));

    global.fetch = jest.fn(async (url: string) => ({
      arrayBuffer: async () =>
        url.endsWith('.mrpack')
          ? mrpackBytes.buffer.slice(mrpackBytes.byteOffset, mrpackBytes.byteOffset + mrpackBytes.byteLength)
          : new Uint8Array([9, 9]).buffer,
    })) as any;

    const handler = new ModHandler(root);
    // Request both standalone sodium AND the modpack containing sodium + lithium
    const jars = await handler.loadMods('1.20.4', {
      mods: ['v-sodium'],
      modPacks: ['v-pack'],
    });

    // sodium.jar must appear only once (deduplicated)
    expect(jars.sort()).toEqual([
      path.join(root, 'libraries/jnbot/mods/1.20.4/lithium.jar'),
      path.join(root, 'libraries/jnbot/mods/1.20.4/sodium.jar'),
    ]);

    // Existing config preserved; nested new config copied
    expect(await fs.readFile(path.join(root, 'config/existing.toml'), 'utf8')).toBe('user-custom');
    expect(await fs.readFile(path.join(root, 'config/sub/new.toml'), 'utf8')).toBe('fresh-config');

    // getModsFromModPack normalizes paths to basenames
    const packMods = await handler.getModsFromModPack('v-pack', '1.20.4');
    expect(packMods.map((m) => m.path)).toEqual(['sodium.jar', 'lithium.jar']);

    // matchingIds matches both projectId and version id
    expect([...handler.matchingIds('p-sodium', 'mod', '1.20.4')].sort()).toEqual([
      'p-sodium',
      'v-sodium',
    ]);
  });

  it('rejects modpack files without a valid cdn.modrinth.com version URL', async () => {
    const zip = new AdmZip();
    zip.addFile(
      'modrinth.index.json',
      Buffer.from(
        JSON.stringify({
          files: [{ path: 'mods/bad.jar', downloads: ['https://example.com/bad.jar'] }],
        }),
      ),
    );
    const mrpackBytes = zip.toBuffer();

    mockFromProjectVersion.mockResolvedValue({
      toModPackInfo: () => ({
        id: 'v-badpack',
        projectId: 'p-badpack',
        mcVersion: '1.20.4',
        file: { filename: 'bad.mrpack', url: 'https://cdn.modrinth.com/data/x/versions/v-badpack/bad.mrpack' },
      }),
    });

    global.fetch = jest.fn(async () => ({
      arrayBuffer: async () =>
        mrpackBytes.buffer.slice(mrpackBytes.byteOffset, mrpackBytes.byteOffset + mrpackBytes.byteLength),
    })) as any;

    const handler = new ModHandler(root);
    await expect(handler.loadModPack('v-badpack', '1.20.4')).rejects.toThrow(
      /No valid download URL/,
    );
  });
});
