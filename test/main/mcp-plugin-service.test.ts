import McpPluginService from '../../src/main/src/functions/mcp/McpPluginService';

const plugin = {
  pluginId: 'plugin1',
  name: 'Plugin',
  description: '',
  scriptType: 'script' as const,
  language: 'js' as const,
  createdAt: 1,
  editedAt: 1,
  public: false,
  config: [
    {
      name: 'General',
      options: [
        { id: 'mode', label: 'Mode', type: 'input' as const },
        {
          id: 'secret',
          label: 'Secret',
          type: 'input' as const,
          inputType: 'password' as const,
        },
      ],
    },
  ],
};

describe('MCP plugin options', () => {
  test('reads and updates ordinary values without exposing secrets', () => {
    let profileSettings: any = {
      scripts: { plugin1: { mode: 'old', secret: 'hidden' } },
    };
    let pluginInfo = plugin;
    const service = new McpPluginService({
      getRuntime: () => ({ profileKey: 'jartex' }),
      settings: {
        getProfileSettings: () => profileSettings,
        replaceProfileSettings: (_key: string, value: unknown) => {
          profileSettings = value;
        },
      },
      macros: {
        readPluginInfo: () => pluginInfo,
        saveInfo: (value: typeof plugin) => {
          pluginInfo = value;
        },
        invalidateLocalCache: jest.fn(),
      },
    } as any);

    expect(service.getOptions(1, 'plugin1').values).toEqual({ mode: 'old' });
    expect(
      service.getOptions(1, 'plugin1').schema[0].options[1].defaultValue,
    ).toBeUndefined();
    expect(service.updateOptions(1, 'plugin1', { mode: 'new' }).values).toEqual(
      { mode: 'new' },
    );
    expect(() =>
      service.updateOptions(1, 'plugin1', { secret: 'changed' }),
    ).toThrow('Sensitive plugin option');

    const schema = service.updateSchema('plugin1', [
      {
        name: 'General',
        options: [{ id: 'enabled', label: 'Enabled', type: 'switch' }],
      },
    ]);
    expect(schema[0].options[0].id).toBe('enabled');
  });
});

describe('MCP triggers and chains', () => {
  const create = () => {
    let profileSettings: any = { triggers: [], scripts: {} };
    const service = new McpPluginService({
      getRuntime: () => ({ profileKey: 'jartex' }),
      plugins: {
        uiActions: async () => [{ pluginId: 'sell' }],
        info: async (_id: number, pluginId: string) => (pluginId === 'sell' ? { name: 'Sell' } : null),
      },
      settings: {
        getProfileSettings: () => profileSettings,
        replaceProfileSettings: (_key: string, value: unknown) => {
          profileSettings = value;
        },
      },
    } as any);
    return { service, settings: () => profileSettings };
  };

  test('saves chains with known actions, keeps setup/options and rejects bad setup code', async () => {
    const { service, settings } = create();
    const config = [{ name: 'General', options: [{ id: 'amount', label: 'Amount', type: 'input' }] }];
    const chain = await service.saveChain(1, { name: 'Sell', steps: [{ scriptId: 'sell' }], setup: 'chain.disableStep("sell");', config });
    await service.saveChain(1, { id: chain.id, name: 'Sell', steps: [{ scriptId: 'sell' }] });
    const chainId = chain.id!;
    expect(settings().scripts.chains[chainId]).toMatchObject({ setup: 'chain.disableStep("sell");', config });
    expect(service.getOptions(1, `chain:${chainId}`).schema[0].options[0].id).toBe('amount');
    await service.saveChain(1, { id: chainId, name: 'Sell', steps: [{ scriptId: 'sell' }], setup: null });
    expect(settings().scripts.chains[chainId].setup).toBeUndefined();
    await expect(service.saveChain(1, { name: 'Bad', steps: [{ scriptId: 'missing' }] })).rejects.toThrow('unknown action');
    await expect(service.saveChain(1, { name: 'Bad', steps: [{ scriptId: 'sell' }], setup: 'if (' })).rejects.toThrow('does not compile');
  });

  test('turns UI extensions on and off per profile and validates plugin kind', () => {
    let profileSettings: any = { pluginData: { libui: { pinned: true } } };
    const macrosById: Record<string, any> = {
      libui: { pluginId: 'libui', name: 'Stats', scriptType: 'profileUi' },
      blocked: { pluginId: 'blocked', name: 'Blocked UI', scriptType: 'profileUi' },
      normal: { pluginId: 'normal', name: 'Normal', scriptType: 'script' },
    };
    const service = new McpPluginService({
      getRuntime: () => ({ profileKey: 'jartex' }),
      settings: {
        JNdata: {
          data: {
            jartex: {
              profileUiActions: [{ id: 's1', pluginId: 'bundledUi', source: { kind: 'bundled', infoPath: 'a', codePath: 'b' } }],
              disallowedPlugins: ['blocked'],
            },
          },
        },
        getProfileSettings: () => profileSettings,
        replaceProfileSettings: (_key: string, value: unknown) => {
          profileSettings = value;
        },
      },
      macros: { readPluginInfo: (id: string) => macrosById[id] },
    } as any);

    expect(service.setExtensionEnabled('jartex', 'libui', true)).toEqual({ pluginId: 'libui', profileKey: 'jartex', enabled: true });
    expect(profileSettings.pluginData.libui).toEqual({ pinned: true, extension: true });

    expect(service.setExtensionEnabled('jartex', 'bundledUi', false)).toEqual({ pluginId: 'bundledUi', profileKey: 'jartex', enabled: false });
    expect(profileSettings.pluginData.bundledUi).toEqual({ pinned: false, extension: false });

    expect(() => service.setExtensionEnabled('jartex', 'normal', true)).toThrow('profileUi');
    expect(() => service.setExtensionEnabled('jartex', 'missing', true)).toThrow('Unknown UI extension');
    expect(() => service.setExtensionEnabled('jartex', 'blocked', true)).toThrow('disallowed');
  });
});
