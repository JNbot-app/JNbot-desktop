import { normalizeProxyConfig } from '../../src/common/proxyConfig';
import {
  CHANGE_GLOBAL_SETTINGS,
  DEFAULT_REMOTE_PERMISSIONS,
  FULL_REMOTE_PERMISSIONS,
  MANAGE_PLUGINS,
  hasRemotePermission,
  normalizePermissions,
} from '../../src/common/clientPermissions';

describe('proxy pool compatibility', () => {
  test('migrates single-proxy shape and deduplicates rotating pools', () => {
    expect(normalizeProxyConfig({ enabled: true, url: ' socks5://one:1080 ' }))
      .toEqual({ enabled: true, urls: ['socks5://one:1080'] });
    expect(normalizeProxyConfig({ enabled: true, urls: ['socks5://one:1080', '', 'socks5://one:1080', ' socks4://two:1080 '] }))
      .toEqual({ enabled: true, urls: ['socks5://one:1080', 'socks4://two:1080'] });
  });
});

describe('remote access permissions', () => {
  test('normalizes invalid masks to default while preserving explicit 0, profiles, and signed bitmasks', () => {
    expect(normalizePermissions(undefined)).toMatchObject({ profiles: '*', permissionMask: DEFAULT_REMOTE_PERMISSIONS });
    expect(normalizePermissions({ permissionMask: 1.5 }).permissionMask).toBe(DEFAULT_REMOTE_PERMISSIONS);
    expect(normalizePermissions({ permissionMask: 2 ** 40 }).permissionMask).toBe(DEFAULT_REMOTE_PERMISSIONS);
    expect(normalizePermissions({ permissionMask: 0 }).permissionMask).toBe(0);
    expect(normalizePermissions({ permissionMask: FULL_REMOTE_PERMISSIONS }).permissionMask).toBe(-1);

    const permissions = normalizePermissions({
      profiles: ['jartexnetwork', '', 'jartexnetwork'],
      permissionMask: CHANGE_GLOBAL_SETTINGS | MANAGE_PLUGINS,
    });
    expect(permissions.profiles).toEqual(['jartexnetwork']);
    expect(hasRemotePermission(permissions.permissionMask, CHANGE_GLOBAL_SETTINGS)).toBe(true);
    expect(hasRemotePermission(permissions.permissionMask, MANAGE_PLUGINS)).toBe(true);
  });
});
