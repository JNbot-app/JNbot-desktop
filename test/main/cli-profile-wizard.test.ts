import {
  listMarketplaceProfiles,
  installMarketplaceProfile,
  importCloudData,
  getProfileScriptItems,
  resolvePlugin,
  runPlugin,
  actions,
} from '../../src/cli/v2/actions';
import { createProgram } from '../../src/cli/v2/commands';
import type { CliRuntime } from '../../src/cli/v2/types';

describe('CLI Profile Wizard, Marketplace, and Profile Scripts', () => {
  let mockRuntime: CliRuntime;
  let installedServers: string[];
  let currentProfileKey: string;
  let importSharedCalledWith: any = null;
  let runByPluginIdCalledWith: any = null;

  beforeEach(() => {
    installedServers = ['jartexnetwork'];
    currentProfileKey = 'jartexnetwork';
    importSharedCalledWith = null;
    runByPluginIdCalledWith = null;

    const shareServers: Record<string, string> = { AAAAAAAAAA: 'pikanetwork', BBBBBBBBBB: 'localhost' };
    const marketEntry = (id: string, title: string, official: boolean) => ({
      id,
      kind: 'profile',
      listing: { title, description: '', details: [{ title: 'Profile', rows: [{ label: 'Gamemodes', value: 'bedwars' }] }] },
      publisher: { name: official ? 'JNbot' : 'Alice', official },
    });

    mockRuntime = {
      handler: {
        clientEvents: {
          shares: {
            marketplace: async () => [marketEntry('BBBBBBBBBB', 'Localhost', false), marketEntry('AAAAAAAAAA', 'PikaNetwork', true)],
            install: async ({ id }: { id: string }) => {
              const server = shareServers[id];
              if (!server) throw new Error('Share not found.');
              if (!installedServers.includes(server)) installedServers.push(server);
              return { localRef: server };
            },
          },
        },
        macros: {
          toList: () => [
            { pluginId: 'custom_macro', name: 'Custom Macro', scriptType: 'action', language: 'ts' },
          ],
        },
        settings: {
          JNdata: {
            version: 1,
            serverList: ['jartexnetwork', 'pikanetwork', 'localhost'],
            data: {
              jartexnetwork: {
                name: 'JartexNetwork',
                defaultIp: 'top.jartex.fun',
                scripts: [
                  {
                    id: 's_autosell',
                    pluginId: 'jartex_auto_sell',
                    source: { kind: 'url', url: 'https://example.com/autosell.jnp', infoPath: '' },
                  },
                ],
              },
              pikanetwork: { name: 'PikaNetwork', defaultIp: 'top.pika.host' },
              localhost: { name: 'Localhost', defaultIp: '127.0.0.1' },
            },
            servers: {
              jartexnetwork: { skyblock: { ranks: {}, gkits: {} } },
              pikanetwork: { bedwars: { ranks: {}, gkits: {} } },
              localhost: {},
            },
          },
          profiles: {
            list: [],
            scripts: {
              resolveInfo: async (script: any) => ({
                info: { name: 'Jartex Auto Sell', pluginId: script.pluginId, scriptType: 'Profile script' },
              }),
            },
          },
          getAvailableProfiles: () =>
            installedServers.map((server) => ({
              server,
              data: { name: server },
              gamemodes: {},
            })),
          getProfileSettings: () => ({ scripts: {} }),
          updateProfileSettings: () => undefined,
        },
        selectBootstrapProfile: (id: string) => {
          if (!installedServers.includes(id)) return null;
          currentProfileKey = id;
          return { profileKey: id, profileId: 1 } as any;
        },
        getBootstrapRuntime: () => ({
          profileKey: currentProfileKey,
          profileId: 1,
        }) as any,
        getCloudStorage: () => ({
          importSharedFromUser: async (options: any) => {
            importSharedCalledWith = options;
            installedServers.push('jartexnetwork');
          },
        }) as any,
        runByPluginId: async (profileId: number, pluginId: string) => {
          runByPluginIdCalledWith = { profileId, pluginId };
          return true;
        },
      } as any,
      close: async () => undefined,
    };
  });

  it('lists marketplace profiles official-first, installs via CLI, and rejects unknown IDs', async () => {
    const res = await listMarketplaceProfiles(mockRuntime);
    expect(res.ok).toBe(true);
    expect(res.data.map((row: any) => row.id)).toEqual(['AAAAAAAAAA', 'BBBBBBBBBB']);
    expect(res.data[0]).toMatchObject({ name: 'PikaNetwork', official: true, summary: 'bedwars', installed: false });

    const bad = await installMarketplaceProfile(mockRuntime, 'ZZZZZZZZZZ');
    expect(bad).toMatchObject({ ok: false, code: 2 });

    let result: any = null;
    const program = createProgram({
      runtime: mockRuntime,
      onResult: (r) => { result = r; },
      onOutput: () => undefined,
    });
    program.exitOverride();
    await program.parseAsync(['node', 'jnbot', 'profile', 'install', 'BBBBBBBBBB']);
    expect(result?.ok).toBe(true);
    expect(currentProfileKey).toBe('localhost');
    expect(installedServers).toContain('localhost');
  });

  it('validates and imports cloud data', async () => {
    const empty = await importCloudData(mockRuntime, '', '');
    expect(empty.ok).toBe(false);
    expect(empty.error).toContain('required');

    const res = await importCloudData(mockRuntime, 'user_123', 'share_abc');
    expect(res.ok).toBe(true);
    expect(importSharedCalledWith).toEqual({ userId: 'user_123', shareKey: 'share_abc' });
    expect(currentProfileKey).toBe('jartexnetwork');
  });

  it('resolves, lists, and runs profile scripts and library plugins', async () => {
    const items = await getProfileScriptItems(mockRuntime);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 'jartex_auto_sell', name: 'Jartex Auto Sell', type: 'script' });

    expect((await resolvePlugin(mockRuntime, 'jartex_auto_sell')).data.name).toBe('Jartex Auto Sell');
    expect((await runPlugin(mockRuntime, 'jartex_auto_sell')).ok).toBe(true);
    expect(runByPluginIdCalledWith).toEqual({ profileId: 1, pluginId: 'jartex_auto_sell' });

    const scriptsRes = await actions.scripts.execute(mockRuntime);
    expect(scriptsRes.data.some((s: any) => s.id === 'jartex_auto_sell')).toBe(true);
    const pluginsRes = await actions.plugins.execute(mockRuntime);
    expect(pluginsRes.data.some((p: any) => p.id === 'custom_macro')).toBe(true);
  });
});
