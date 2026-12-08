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

  test('writes presets and creates a missing one from the Default values', () => {
    let profileSettings: any = { scripts: { plugin1: { mode: 'base' } } };
    const service = new McpPluginService({
      getRuntime: () => ({ profileKey: 'jartex' }),
      settings: {
        getProfileSettings: () => profileSettings,
        replaceProfileSettings: (_key: string, value: unknown) => {
          profileSettings = value;
        },
      },
      macros: { readPluginInfo: () => plugin },
    } as any);

    const fast = service.updateOptions(1, 'plugin1', { mode: 'fast' }, false, 'Fast');
    expect(fast.values).toEqual({ mode: 'fast' });
    expect(fast.presets.map(({ name }: { name: string }) => name)).toEqual(['Default', 'Fast']);
    expect(service.getOptions(1, 'plugin1').values).toEqual({ mode: 'base' });
    expect(service.getOptions(1, 'plugin1', 'fast').values).toEqual({ mode: 'fast' });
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

  test('saves, validates and deletes triggers', () => {
    const { service, settings } = create();
    const trigger = service.saveTrigger('jartex', { event: 'death', actions: [{ type: 'notification' }] }) as any;
    expect(settings().triggers).toEqual([trigger]);
    expect(() => service.saveTrigger('jartex', { event: 'death', actions: [] })).toThrow('Add at least one action');
    service.saveTrigger('jartex', { id: trigger.id }, true);
    expect(settings().triggers).toEqual([]);
  });

  test('saves chains with known actions only', async () => {
    const { service, settings } = create();
    const chain = await service.saveChain(1, { name: 'Sell', steps: [{ scriptId: 'sell' }] });
    expect(settings().scripts.chains[chain.id as string].chains[0]).toMatchObject({ id: '1', scriptId: 'sell' });
    expect(settings().scripts[chain.id as string].name).toBe('Sell');
    await expect(service.saveChain(1, { name: 'Bad', steps: [{ scriptId: 'missing' }] })).rejects.toThrow('unknown action');
  });

  test('keeps setup code and chain options, and rejects setup code that does not compile', async () => {
    const { service, settings } = create();
    const config = [{ name: 'General', options: [{ id: 'amount', label: 'Amount', type: 'input' }] }];
    const chain = await service.saveChain(1, { name: 'Sell', steps: [{ scriptId: 'sell' }], setup: 'chain.disableStep("sell");', config });
    await service.saveChain(1, { id: chain.id, name: 'Sell', steps: [{ scriptId: 'sell' }] });
    expect(settings().scripts.chains[chain.id]).toMatchObject({ setup: 'chain.disableStep("sell");', config });
    expect(service.getOptions(1, `chain:${chain.id}`).schema[0].options[0].id).toBe('amount');
    await service.saveChain(1, { id: chain.id, name: 'Sell', steps: [{ scriptId: 'sell' }], setup: null });
    expect(settings().scripts.chains[chain.id].setup).toBeUndefined();
    await expect(service.saveChain(1, { name: 'Bad', steps: [{ scriptId: 'sell' }], setup: 'if (' })).rejects.toThrow('does not compile');
  });

  test('edits cooldowns and lists when they are ready', async () => {
    const { service, settings } = create();
    settings().reminders = [{ id: 'c1', name: 'Kit', pluginId: 'sell', cooldown: 60_000, time: 0 }];
    const before = Date.now();
    service.saveCooldown('jartex', { id: 'c1', durationMinutes: 120, restart: true, autoRun: true });
    const [cooldown] = settings().reminders;
    expect(cooldown).toMatchObject({ cooldown: 7_200_000, autoStart: true });
    expect(cooldown.time).toBeGreaterThanOrEqual(before);
    const automations = await service.getAutomations(1);
    expect(automations.cooldowns[0]).toMatchObject({ pluginName: 'Sell', lasts: '2h', autoRun: true });
    expect(() => service.saveCooldown('jartex', { id: 'nope' })).toThrow('No cooldown');
    service.saveCooldown('jartex', { id: 'c1' }, true);
    expect(settings().reminders).toEqual([]);
  });

  test('creates, updates and deletes schedules', async () => {
    const { service, settings } = create();
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    const created = await service.saveSchedule(1, { name: 'Daily sell', pluginId: 'sell', runAt: tomorrow, repeat: { every: 1, unit: 'day' } });
    expect(settings().reminders[0]).toMatchObject({ kind: 'schedule', pluginId: 'sell', autoStart: true, repeat: { every: 1, unit: 'day' } });
    await service.saveSchedule(1, { id: created.id, repeat: null, enabled: false });
    expect(settings().reminders[0]).toMatchObject({ autoStart: false, repeat: undefined, name: 'Daily sell' });
    await expect(service.saveSchedule(1, { name: 'Past', pluginId: 'sell', runAt: '2000-01-01T00:00' })).rejects.toThrow('future');
    await expect(service.saveSchedule(1, { name: 'X', pluginId: 'missing', runAt: tomorrow })).rejects.toThrow('Unknown plugin');
    await service.saveSchedule(1, { id: created.id }, true);
    expect(settings().reminders).toEqual([]);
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
