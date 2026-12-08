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
  it('offers an inactive default entry until a proxy runs', () => {
    const proxies = load();
    expect(proxies.proxyServersCommand()).toEqual({
      servers: [{ name: 'JNbot Proxy', address: 'localhost:25565', active: false }],
    });

    proxies.setProxyStarter({ defaultPort: () => 25570, start: jest.fn() });
    expect(proxies.proxyServersCommand().servers[0].address).toBe('localhost:25570');
  });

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

  it('notifies listeners of real changes only', () => {
    const proxies = load();
    const listener = jest.fn();
    const unsubscribe = proxies.onProxyServersChanged(listener);

    proxies.setProxyServer('1:1', { profileId: 1, port: 25601 });
    proxies.setProxyServer('1:1');
    proxies.setProxyServer('1:1'); // already removed
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    proxies.setProxyServer('1:1', { profileId: 1, port: 25601 });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('resolves waiters once the profile proxy listens', async () => {
    const proxies = load();
    const port = proxies.waitForProxy(7);
    proxies.setProxyServer('7:1', { profileId: 7, port: 25607 });
    await expect(port).resolves.toBe(25607);
    await expect(proxies.waitForProxy(7)).resolves.toBe(25607);
  });

  it('starts a proxy through the registered starter', async () => {
    const proxies = load();
    await expect(proxies.startProxy()).rejects.toThrow('not ready');

    const start = jest.fn().mockResolvedValue(25610);
    proxies.setProxyStarter({ defaultPort: () => 25565, start });
    await expect(proxies.startProxy('instance-1')).resolves.toEqual({
      name: 'JNbot Proxy',
      address: 'localhost:25610',
      active: true,
    });
    expect(start).toHaveBeenCalledWith('instance-1');
  });
});

describe('bridge server and proxy registry', () => {
  it('broadcasts proxy changes while the bridge runs, and stops after', () => {
    jest.isolateModules(() => {
      const broadcastCommand = jest.fn();
      jest.doMock(
        '../../src/main/src/functions/minecraft/bridge/JnbotMcBridgeServer',
        () =>
          jest.fn().mockImplementation(() => ({
            on: jest.fn(),
            handle: jest.fn(),
            start: jest.fn(),
            stop: jest.fn(),
            broadcastCommand,
          })),
      );
      const bridge = require('../../src/main/src/functions/minecraft/bridge');
      const proxies: ProxyServers = require('../../src/main/src/functions/minecraft/bridge/proxyServers');

      bridge.startMcBridgeServer({ port: 1 });
      proxies.setProxyServer('1:1', { profileId: 1, port: 25601 });
      expect(broadcastCommand).toHaveBeenCalledWith('proxy.servers', {
        servers: [{ name: 'JNbot Proxy', address: 'localhost:25601', active: true }],
      });

      bridge.stopMcBridgeServer();
      broadcastCommand.mockClear();
      proxies.setProxyServer('1:1');
      expect(broadcastCommand).not.toHaveBeenCalled();
    });
  });
});
