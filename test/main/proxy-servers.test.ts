type ProxyServers = typeof import('../../src/main/src/functions/minecraft/bridge/proxyServers');

/** A fresh copy of the module, since it keeps the running proxies in module state. */
const load = (): ProxyServers => {
  let mod!: ProxyServers;
  jest.isolateModules(() => {
    mod = require('../../src/main/src/functions/minecraft/bridge/proxyServers');
  });
  return mod;
};

describe('proxy server registry', () => {
  it('lists each running port once', () => {
    const proxies = load();
    proxies.setProxyServer('1:1', { profileId: 1, port: 25601 });
    proxies.setProxyServer('1:2', { profileId: 1, port: 25601 });
    proxies.setProxyServer('2:1', { profileId: 2, port: 25602 });

    expect(proxies.proxyServersCommand().servers).toEqual([
      { name: 'JNbot Proxy', address: 'localhost:25601', active: true },
      { name: 'JNbot Proxy', address: 'localhost:25602', active: true },
    ]);
    expect(proxies.proxyPort(2)).toBe(25602);
    expect(proxies.proxyPort(3)).toBeUndefined();
  });

  it('resolves waiters once the profile proxy listens', async () => {
    const proxies = load();
    const port = proxies.waitForProxy(7);
    proxies.setProxyServer('7:1', { profileId: 7, port: 25607 });
    await expect(port).resolves.toBe(25607);
    await expect(proxies.waitForProxy(7)).resolves.toBe(25607);
  });
});
