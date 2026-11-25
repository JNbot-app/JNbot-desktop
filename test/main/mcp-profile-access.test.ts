import McpManager, { profileGrant } from '../../src/main/src/functions/mcp/McpManager';
import { McpBotBridge } from '../../src/main/src/functions/mcp/McpBotBridge';
import { normalizePermissions } from '../../src/common/clientPermissions';
import { backendMessaging } from '../../src/main/src/messaging';

/** A JNbot backend with installed profiles where only `open` have a runtime, like the phone. */
function setup({ installed = ['jartex', 'hypixel', 'minemen'], open = ['jartex'], profiles = ['jartex'] as '*' | string[] } = {}) {
  const runtimes = new Map<string, any>();
  const makeRuntime = (profileKey: string) => {
    const runtime = {
      profileId: runtimes.size + 1,
      profileKey,
      activeBots: { toArray: () => [] },
      activeScripts: Object.assign([], { toObject: () => ({}) }),
      consoleHandler: { recentProblems: () => [], getAllLogs: () => [] },
    };
    runtimes.set(profileKey, runtime);
    return runtime;
  };
  open.forEach(makeRuntime);
  const devices: Record<string, any> = {
    client: { id: 'client', name: 'Claude', token: 'token', permissions: normalizePermissions({ profiles, mcp: { enabled: true } }) },
  };
  const scriptHandler = {
    settings: {
      JNdata: { serverList: installed, data: Object.fromEntries(installed.map((key) => [key, { name: key.toUpperCase() }])) },
      getAltsWithDataForProfile: (key: string) => (key === 'hypixel' ? [{ username: 'Zola' }, { username: 'Alex' }] : []),
    },
    getRuntimeByKey: (key: string) => runtimes.get(key),
    getRuntime: (id: number) => [...runtimes.values()].find((runtime) => runtime.profileId === id),
    getRuntimeSummaries: () => [...runtimes.values()].map(({ profileKey }) => ({ profileKey, bots: 0, scripts: 0 })),
    enableProfile: jest.fn((key: string) => runtimes.get(key) ?? makeRuntime(key)),
    updateActiveIps: jest.fn().mockResolvedValue([]),
    deviceHandler: {
      getDevice: (id: string) => devices[id] && structuredClone(devices[id]),
      getDevices: () => devices,
      findDevice: (token: string) => Object.values(devices).find((device) => device.token === token) ?? null,
      updateDevice: jest.fn((id: string, data: any) => { devices[id] = { ...devices[id], ...data }; }),
    },
  };
  const manager = Object.create(McpManager.prototype) as any;
  manager.scriptHandler = scriptHandler;
  manager.botBridge = new McpBotBridge(scriptHandler as any);
  manager.emitActivity = jest.fn();
  manager.contextNotes = () => ({});
  manager.macros = { toList: () => [] };
  const client = () => manager.clientById('client');
  const tool = (name: string) => manager.tools(client()).find((entry: any) => entry.name === name);
  return { manager, scriptHandler, devices, runtimes, client, tool };
}

describe('MCP profile access', () => {
  test('a "*" grant means every profile, and a grant is never empty', () => {
    expect(profileGrant(['*'])).toBe('*');
    expect(profileGrant(['jartex', '*'])).toBe('*');
    expect(profileGrant(['jartex', 'jartex', '', 'hypixel'])).toEqual(['jartex', 'hypixel']);
    expect(() => profileGrant([])).toThrow('Choose at least one profile.');
  });

  test('lists granted profiles that the app has not opened yet', () => {
    const { manager, tool } = setup({ profiles: ['hypixel'] });
    const context = tool('get_jnbot_context').handler({}, manager.clientById('client'));
    expect(context).toEqual([expect.objectContaining({
      profileKey: 'hypixel',
      name: 'HYPIXEL',
      accountCount: 2,
      bots: [],
      activeRuns: [],
    })]);
  });

  test('a changed grant applies to the very next request', () => {
    const { manager, tool } = setup({ profiles: ['jartex'] });
    manager.updateClient('client', { profileKeys: ['minemen'] });
    const context = tool('get_jnbot_context').handler({}, manager.clientById('client'));
    expect(context.map(({ profileKey }: any) => profileKey)).toEqual(['minemen']);
  });

  test('choosing "All profiles" in the editor grants every installed profile', () => {
    const { manager, devices, client } = setup({ profiles: ['jartex'] });
    expect(manager.updateClient('client', { profileKeys: ['*'] }).profileKeys).toEqual(['*']);
    expect(devices.client.permissions.profiles).toBe('*');
    expect(manager.allowedProfiles(client())).toEqual(['jartex', 'hypixel', 'minemen']);
  });

  test('refuses to save a grant without profiles', () => {
    const { manager, devices } = setup({ profiles: ['jartex'] });
    expect(() => manager.updateClient('client', { profileKeys: [] })).toThrow('Choose at least one profile.');
    expect(devices.client.permissions.profiles).toEqual(['jartex']);
  });

  test('other updates keep the profile grant', () => {
    const { manager, devices } = setup({ profiles: ['hypixel'] });
    manager.updateClient('client', { name: 'Renamed' });
    expect(devices.client.permissions.profiles).toEqual(['hypixel']);
  });

  test('never lists or opens profiles outside the grant or not installed', () => {
    const { manager, scriptHandler, client } = setup({ profiles: ['hypixel', 'uninstalled'] });
    expect(manager.allowedProfiles(client())).toEqual(['hypixel']);
    expect(() => manager.runtimeFor(client(), 'jartex')).toThrow('permission_denied');
    expect(() => manager.runtimeFor(client(), 'uninstalled')).toThrow('permission_denied');
    expect(scriptHandler.enableProfile).not.toHaveBeenCalled();
  });

  test('opens a granted profile once when a tool needs its runtime', () => {
    const { manager, scriptHandler, client } = setup({ profiles: ['jartex', 'hypixel'] });
    expect(manager.runtimeFor(client(), 'jartex').profileKey).toBe('jartex');
    expect(scriptHandler.enableProfile).not.toHaveBeenCalled();

    const runtime = manager.runtimeFor(client(), 'hypixel');
    expect(runtime.profileKey).toBe('hypixel');
    expect(manager.runtimeFor(client(), 'hypixel')).toBe(runtime);
    expect(scriptHandler.enableProfile).toHaveBeenCalledTimes(1);
    expect(scriptHandler.updateActiveIps).toHaveBeenCalledWith(runtime.profileId);
  });

  test('reading context does not open profiles', () => {
    const { manager, scriptHandler, tool } = setup({ profiles: '*' });
    tool('get_jnbot_context').handler({ profileKey: 'minemen' }, manager.clientById('client'));
    tool('get_plugin').handler({ mode: 'list', profileKey: 'minemen' }, manager.clientById('client'));
    expect(scriptHandler.enableProfile).not.toHaveBeenCalled();
  });

  test('control_bot join opens a profile the app has not opened yet', async () => {
    const { manager, runtimes, tool } = setup({ profiles: ['hypixel'] });
    const joinBot = jest.spyOn(manager.botBridge, 'joinBot').mockResolvedValue({ state: 'connecting' });
    let execute: () => Promise<unknown> = async () => undefined;
    manager.submit = (_client: unknown, _tool: string, _pack: string, _target: unknown, _args: unknown, run: () => Promise<unknown>) => {
      manager.assertProfile(manager.clientById('client'), 'hypixel');
      execute = run;
      return { status: 'queued' };
    };

    tool('control_bot').handler({ profileKey: 'hypixel', account: 'Zola', action: 'join' }, manager.clientById('client'));
    await expect(execute()).resolves.toEqual({ target: { profileKey: 'hypixel', account: 'Zola' }, state: 'connecting', alreadyActive: false });
    expect(joinBot).toHaveBeenCalledWith('client', runtimes.get('hypixel').profileId, { username: 'Zola', version: undefined, login: true, gamemode: undefined });
  });

  test('bot tools on a closed profile say how to get the bot online', () => {
    const { manager } = setup({ profiles: ['hypixel'] });
    expect(() => manager.botBridge.target({ profileKey: 'hypixel', account: 'Zola' }))
      .toThrow('Zola is not online in hypixel. No bots are online there. Connect it first with control_bot action "join".');
  });

  test('a created profile is added to the grant as it is when the change runs', async () => {
    const { manager, devices, client } = setup({ profiles: ['jartex'] });
    let execute: () => Promise<unknown> = async () => undefined;
    manager.submit = (_c: unknown, _t: string, _p: string, _target: unknown, _a: unknown, run: () => Promise<unknown>) => {
      execute = run;
      return { status: 'awaiting_approval' };
    };
    manager.changes = { track: (_meta: unknown, run: () => Promise<unknown>) => run() };
    manager.profiles = { save: () => ({ profileKey: 'newprofile' }) };

    manager.saveProfile(client(), { name: 'New' });
    // The user grants another profile while the change waits for approval.
    manager.updateClient('client', { profileKeys: ['jartex', 'hypixel'] });
    await execute();
    expect(devices.client.permissions.profiles).toEqual(['jartex', 'hypixel', 'newprofile']);
  });

  test('joining an account again after its bot left really joins again', async () => {
    const { manager, runtimes } = setup({ profiles: ['jartex'] });
    const bridge = manager.botBridge;
    jest.spyOn(bridge, 'getSession').mockResolvedValue({ instanceId: 7, messagingAddress: 'session' });
    const join = jest.spyOn(backendMessaging.messenger, 'request').mockResolvedValue({ botId: 1, username: 'Zola', version: '1.8.9', status: 'connected' } as any);
    const runtime = runtimes.get('jartex');
    const target = { profileKey: 'jartex', account: 'Zola' };
    try {
      await bridge.joinLogical('client', runtime, target, {});
      await new Promise((resolve) => setImmediate(resolve));
      // The bot never showed up as active here (it left right away), then the assistant joins again.
      await expect(bridge.joinLogical('client', runtime, target, {})).resolves.toMatchObject({ alreadyActive: false });
      expect(join).toHaveBeenCalledTimes(2);
    } finally {
      join.mockRestore();
    }
  });
});
