import { pluginOptionSchemaInput, validatePluginOptionSchema } from '../../src/common/pluginOptions';
import { groupScriptsByKind, type ScriptKind } from '../../src/common/scriptKinds';

const schema = [{
  name: 'General',
  options: [
    { id: 'mode', label: 'Mode', type: 'select', options: [{ label: 'Safe', value: 'safe' }] },
    { id: 'enabled', label: 'Enabled', type: 'switch', defaultValue: true },
    { id: 'count', label: 'Count', type: 'slider', min: 1, max: 5, step: 1, defaultValue: 2 },
    { id: 'targets', label: 'Targets', type: 'list', fields: [{ key: 'name', label: 'Name', type: 'input' }] },
    { id: 'bot', label: 'Bot', type: 'activeBotSelect', botFilter: 'bots', defaultValue: ['steve'] },
    { id: 'clients', label: 'Clients', type: 'activeBotSelect', botFilter: 'minecraft', multiple: true, defaultValue: ['steve', 'alex'] },
  ],
}];

test('accepts typed and JSON-encoded schemas and reports invalid paths with correction hints', () => {
  expect(validatePluginOptionSchema(schema)).toEqual(schema);
  expect(validatePluginOptionSchema(JSON.stringify(schema))).toEqual(schema);
  expect(() => validatePluginOptionSchema([
    { name: 'General', options: [{ id: 'mode', label: 'Mode', type: 'select' }] },
  ])).toThrow(/optionSchema\[0\]\.options\[0\]\.options/);
  try {
    validatePluginOptionSchema('{not json');
    throw new Error('expected throw');
  } catch (error: any) {
    expect(error.details).toMatchObject({ field: 'optionSchema', correction: expect.stringContaining('native array') });
  }
});

test('rejects invalid option schemas', () => {
  const invalid = [
    [{ name: 'General', options: [{ id: 'mode', label: 'Mode', type: 'select' }] }],
    [{ name: 'General', options: [{ id: 'count', label: 'Count', type: 'slider', min: 5, max: 1, step: 1 }] }],
    [{ name: 'General', options: [{ id: 'token', label: 'Token', type: 'input', inputType: 'password', defaultValue: 'secret' }] }],
    [{ name: 'General', options: [{ id: 'rows', label: 'Rows', type: 'list', fields: [{ key: 'x', label: 'X', type: 'input' }, { key: 'x', label: 'Duplicate', type: 'switch' }] }] }],
    [{ name: 'General', options: [{ id: 'bot', label: 'Bot', type: 'activeBotSelect', defaultValue: 'scalar-string' }] }],
  ];
  for (const value of invalid) {
    expect(() => validatePluginOptionSchema(value)).toThrow();
  }
});

test('resolvePluginOptions respects overrides for controlling dependency options regardless of order', () => {
  const { resolvePluginOptions } = require('../../src/main/src/workers/bot/plugin/resolvePluginOptions');
  const gamemodeOpt = { id: 'gamemode', label: 'Gamemode', type: 'gamemodeSelect', defaultValue: 'survival' };
  const zoneOpt = { id: 'zone', label: 'Zone', type: 'input', valueByFieldId: 'gamemode', defaultValue: 'default-zone' };

  (global as any).settings = {
    scripts: {
      'test-plugin': {
        gamemode: 'skyblock',
        zone: { skyblock: 'skyblock-hub', survival: 'survival-spawn' },
      },
    },
  };

  for (const options of [[gamemodeOpt, zoneOpt], [zoneOpt, gamemodeOpt]]) {
    const resolved = resolvePluginOptions({ pluginId: 'test-plugin', config: [{ name: 'General', options }] }, { gamemode: 'survival' });
    expect(resolved).toMatchObject({ gamemode: 'survival', zone: 'survival-spawn' });
  }

  const plugin = { pluginId: 'test-plugin', config: [{ name: 'General', options: [gamemodeOpt, zoneOpt] }] };
  expect(resolvePluginOptions(plugin, { zone: { survival: 'override-spawn' } }).zone).toBe('skyblock-hub');
  expect(resolvePluginOptions(plugin, { gamemode: 'survival', zone: { survival: 'override-spawn' } }).zone).toBe('override-spawn');
});

test('scriptSelect groups kinds, falls back when profileScript is excluded, and rejects unknown kinds', () => {
  const script = (pluginId: string, extra: Record<string, unknown> = {}, profileScriptId?: string) => ({
    info: { pluginId, scriptType: 'script', ...extra },
    profileScriptId,
  });
  const scripts = [
    script('profile-action', { scriptType: 'action' }, 'entry'),
    script('action', { scriptType: 'action' }),
    script('recording', { scriptType: 'action', language: 'recording' }),
    script('plugin'),
    script('chain:abc'),
  ];
  const ids = (kinds?: ScriptKind[]) =>
    groupScriptsByKind(scripts, kinds).map((group) => [group.kind, group.scripts.map(({ info }) => info.pluginId)]);

  expect(ids()).toEqual([
    ['profileScript', ['profile-action']],
    ['action', ['action']],
    ['recording', ['recording']],
    ['plugin', ['plugin']],
    ['chain', ['chain:abc']],
  ]);
  expect(ids(['action'])).toEqual([['action', ['profile-action', 'action']]]);

  const makeSchema = (kinds: string[]) => [
    { name: 'General', options: [{ id: 'target', label: 'Target', type: 'scriptSelect', kinds, multiple: true }] },
  ];
  expect(pluginOptionSchemaInput.safeParse(makeSchema(['chain', 'action'])).success).toBe(true);
  expect(pluginOptionSchemaInput.safeParse(makeSchema(['macro'])).success).toBe(false);
});
