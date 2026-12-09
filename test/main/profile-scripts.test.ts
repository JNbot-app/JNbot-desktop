import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let testRoot = '';
const mockAxiosGet = jest.fn();

jest.mock('axios', () => ({
  __esModule: true,
  default: { get: (...args: unknown[]) => mockAxiosGet(...args) },
}));

jest.mock('../../src/main/src/functions/ipcHandle', () => ({
  handle: jest.fn(),
}));

jest.mock('../../src/main/src/functions/storage/portablePaths', () => ({
  portableRoot: () => path.join(testRoot, 'portable'),
  devicePath: (...parts: string[]) => path.join(testRoot, 'device', ...parts),
  portablePath: (...parts: string[]) => path.join(testRoot, 'portable', ...parts),
}));

import ProfileScripts_ from '../../src/main/src/functions/ProfileScripts';
import { checksumOfCode, obfuscateCode } from '../../src/main/src/functions/scriptObfuscate';
import type { ProfileScript } from '../../src/common/profileScripts';

const makePayload = (pluginId = 'p1', name = 'My Plugin', codeText = 'console.log(1);') => ({
  info: {
    pluginId,
    name,
    language: 'js',
    scriptType: 'macro',
  },
  code: { code: codeText },
});

describe('ProfileScripts', () => {
  let service: ProfileScripts_;
  const mockMacros = {
    readPluginInfo: jest.fn(),
    readPlugin: jest.fn(),
    saveInfo: jest.fn(),
    _importPlugin: jest.fn(),
  };

  beforeEach(() => {
    testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'jnbot-pscripts-'));
    mockAxiosGet.mockReset();
    mockMacros.readPluginInfo.mockReset();
    mockMacros.readPlugin.mockReset();
    service = new ProfileScripts_(mockMacros as any);
  });

  afterEach(() => {
    fs.rmSync(testRoot, { recursive: true, force: true });
  });

  it('falls back from Cloudflare Pages /plugin proxy to raw.githubusercontent.com when proxy fails', async () => {
    const payload = makePayload('proxy-plugin', 'Proxy Plugin');
    const proxyUrl = 'https://jnbot.pages.dev/plugin/main/hypixel/abc123.jnp';
    const expectedFallback =
      'https://raw.githubusercontent.com/usserwout/JNbot-updater/refs/heads/main/plugins/hypixel/abc123.jnp';

    mockAxiosGet
      .mockRejectedValueOnce(new Error('502 Bad Gateway'))
      .mockResolvedValueOnce({ data: JSON.stringify(payload) });

    const script: ProfileScript = {
      id: 's1',
      pluginId: 'proxy-plugin',
      source: { kind: 'url', url: proxyUrl, infoPath: '' },
    };

    const resolved = await service.resolve(script, true);
    expect(resolved?.info.pluginId).toBe('proxy-plugin');
    expect(resolved?.code).toEqual(payload.code);
    expect(mockAxiosGet).toHaveBeenNthCalledWith(1, proxyUrl, expect.any(Object));
    expect(mockAxiosGet).toHaveBeenNthCalledWith(2, expectedFallback, expect.any(Object));
  });

  it('deduplicates concurrent downloads for the same URL', async () => {
    const payload = makePayload('dedup-plugin');
    let release!: () => void;
    mockAxiosGet.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ data: JSON.stringify(payload) });
        }),
    );

    const script: ProfileScript = {
      id: 's-dedup',
      pluginId: 'dedup-plugin',
      source: { kind: 'url', url: 'https://example.com/a.jnp', infoPath: '' },
    };

    const p1 = service.resolve(script, true);
    const p2 = service.resolve(script, true);
    release();
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(mockAxiosGet).toHaveBeenCalledTimes(1);
    expect(r1?.info.pluginId).toBe('dedup-plugin');
    expect(r2?.info.pluginId).toBe('dedup-plugin');
  });

  it('caches checksum-pinned url code on disk, ignores corrupted cache, and flags checksum mismatch', async () => {
    const payload = makePayload('pinned-plugin', 'Pinned', 'return 42;');
    const validChecksum = checksumOfCode(payload.code as any);
    mockAxiosGet.mockResolvedValue({ data: JSON.stringify(payload) });

    const script: ProfileScript = {
      id: 's-pin',
      pluginId: 'pinned-plugin',
      checksum: validChecksum,
      source: { kind: 'url', url: 'https://example.com/pinned.jnp', infoPath: '' },
    };

    // First run downloads and populates disk code cache
    const first = await service.resolve(script, true);
    expect(first?.checksumOk).toBe(true);
    expect(mockAxiosGet).toHaveBeenCalledTimes(1);

    // Second run hits disk cache with zero network requests
    const second = await service.resolve(script, true);
    expect(second?.code).toEqual(payload.code);
    expect(mockAxiosGet).toHaveBeenCalledTimes(1);

    // Tamper with disk cache file -> must reject cache and re-download
    const cacheFile = path.join(testRoot, 'device/profileScripts/_urlcache', `${validChecksum}.code.json`);
    fs.writeFileSync(
      cacheFile,
      JSON.stringify({ ...payload, code: { code: 'tampered();' } }),
    );
    const third = await service.resolve(script, true);
    expect(third?.code).toEqual(payload.code);
    expect(mockAxiosGet).toHaveBeenCalledTimes(2);

    // Wrong expected checksum -> checksumOk = false, verified = false
    const mismatched = await service.resolve(
      { ...script, checksum: 'deadbeef' },
      true,
    );
    expect(mismatched?.checksumOk).toBe(false);
    expect(mismatched?.verified).toBe(false);
  });

  it('serves cached info with code: null for display resolves and reports clean errors from resolveInfo', async () => {
    const payload = makePayload('disp-plugin', 'Display Only');
    mockAxiosGet.mockResolvedValueOnce({ data: JSON.stringify(payload) });

    const script: ProfileScript = {
      id: 's-disp',
      pluginId: 'disp-plugin',
      source: { kind: 'url', url: 'https://example.com/disp.jnp', infoPath: '' },
    };

    // Cold display resolve downloads once to seed info cache, returns code: null
    const cold = await service.resolve(script, false);
    expect(cold?.info.name).toBe('Display Only');
    expect(cold?.code).toBeNull();
    expect(mockAxiosGet).toHaveBeenCalledTimes(1);

    // Invalid URL protocol rejected without hitting network
    const badUrl = await service.resolveInfo({
      id: 's-bad',
      pluginId: 'bad',
      source: { kind: 'url', url: 'ftp://example.com/x.jnp', infoPath: '' },
    });
    expect(badUrl.error).toMatch(/valid http/i);

    // Non-JSON response surfaces parse error
    mockAxiosGet.mockResolvedValueOnce({ data: 'not json {{' });
    const badJson = await service.resolveInfo({
      id: 's-json',
      pluginId: 'broken',
      source: { kind: 'url', url: 'https://example.com/broken.jnp', infoPath: '' },
    });
    expect(badJson.error).toMatch(/valid JSON/i);

    // Missing local plugin surfaces clear error
    mockMacros.readPluginInfo.mockReturnValue(null);
    const missingPlugin = await service.resolveInfo({
      id: 's-missing',
      pluginId: 'nope',
      source: { kind: 'plugin', pluginId: 'nope' },
    });
    expect(missingPlugin.error).toMatch(/not found/i);
  });

  it('resolves bundled scripts from obfuscated disk files and rejects escaping paths', async () => {
    const payload = makePayload('bundled-1', 'Bundled');
    const dir = path.join(testRoot, 'portable/profileScripts/prof-1');
    fs.mkdirSync(dir, { recursive: true });
    const infoPath = path.join(dir, 'b.info.json');
    const codePath = path.join(dir, 'b.code.jnc');
    fs.writeFileSync(infoPath, JSON.stringify(payload.info));
    fs.writeFileSync(codePath, obfuscateCode(payload.code as any) as any);

    const resolved = await service.resolve(
      {
        id: 's-bundle',
        pluginId: 'bundled-1',
        checksum: checksumOfCode(payload.code as any),
        source: {
          kind: 'bundled',
          infoPath: 'profileScripts/prof-1/b.info.json',
          codePath: 'profileScripts/prof-1/b.code.jnc',
        },
      },
      true,
    );

    expect(resolved?.info.pluginId).toBe('bundled-1');
    expect(resolved?.code).toEqual(payload.code);
    expect(resolved?.checksumOk).toBe(true);

    // Path traversal outside profileScripts/ must fail safely
    const escaped = await service.resolve(
      {
        id: 's-escape',
        pluginId: 'escape',
        source: {
          kind: 'bundled',
          infoPath: 'profileScripts/../../etc/passwd',
          codePath: 'profileScripts/prof-1/b.code.jnc',
        },
      },
      true,
    );
    expect(escaped).toBeNull();
  });

  it('prunes cached script files that no profile references', () => {
    const portable = path.join(testRoot, 'portable', 'profileScripts');
    const urlCache = path.join(testRoot, 'device', 'profileScripts', '_urlcache');
    const write = (file: string) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '{}');
    };
    const url = 'https://example.com/kept.jnp';
    const urlHash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);
    const kept = [
      path.join(portable, 'prof-1', 'a.info.json'),
      path.join(portable, 'prof-1', 'a.code.jnc'),
      path.join(urlCache, `${urlHash}.info.json`),
      path.join(urlCache, 'sum1.code.json'),
    ];
    const removed = [
      path.join(portable, 'prof-1', 'old.code.jnc'),
      path.join(portable, 'prof-gone', 'x.info.json'),
      path.join(portable, '_staging', 'p.info.json'),
      path.join(urlCache, 'ffffffffffffffff.info.json'),
      path.join(urlCache, 'sum0.code.json'),
    ];
    [...kept, ...removed].forEach(write);
    const inFlight = path.join(portable, '.stage-x', 'y.info.json');
    write(inFlight);

    service.pruneCache([{
      id: 'prof-1',
      scripts: [
        { id: 'a', pluginId: 'a', source: { kind: 'bundled', infoPath: 'profileScripts/prof-1/a.info.json', codePath: 'profileScripts/prof-1/a.code.jnc' } },
        { id: 'u', pluginId: 'u', checksum: 'sum1', source: { kind: 'url', url, infoPath: '' } },
      ],
    } as any]);

    for (const file of [...kept, inFlight]) expect(fs.existsSync(file)).toBe(true);
    for (const file of removed) expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(path.join(portable, 'prof-gone'))).toBe(false);
  });
});
