import type { MacroInfo } from '../../src/main/src/types';

const runJS = jest.fn();
const stopWorker = jest.fn();
const optionError = jest.fn();
let onActionData: (data: unknown) => void;

jest.mock('worker_threads', () => ({
  ...jest.requireActual('worker_threads'),
  workerData: { id: 'worker' },
}));
jest.mock('../../src/main/src/workers/compiler/jsRuntime', () => ({ runJS }));
jest.mock('../../src/main/src/workers/lib/workerScript', () => ({
  __esModule: true,
  default: {
    stop: stopWorker,
    optionError,
    onMessage: (_event: string, handler: (data: unknown) => void) => {
      onActionData = handler;
      return jest.fn();
    },
  },
}));
jest.mock('../../src/main/src/functions/Script', () => ({
  __esModule: true,
  default: class Script {
    constructor(
      readonly data: any,
      _handler: unknown,
      _runtime: unknown,
      readonly scriptOptions: unknown,
    ) {}
    async run() {
      return this;
    }
  },
}));

import ScriptHandler from '../../src/main/src/functions/ScriptHandler';
import CooldownScheduler from '../../src/main/src/functions/CooldownScheduler';
import runner from '../../src/main/src/workers/bot/plugin/runner';
import scriptActionRunner from '../../src/main/src/workers/compiler/scriptActions';
import { resolvePluginOptions } from '../../src/main/src/workers/bot/plugin/resolvePluginOptions';
import { startAction, startPlugin } from '../../src/main/src/workers/compiler/scriptApi';

const plugin = {
  name: 'Gifter',
  pluginId: 'gifter',
  language: 'js',
  scriptType: 'script',
  config: [
    {
      name: 'General',
      options: [
        { id: 'receiver', label: 'Receiver', type: 'input', required: true },
        { id: 'amount', label: 'Amount', type: 'input', defaultValue: 1 },
        { id: 'gamemode', label: 'Mode', type: 'gamemodeSelect', defaultValue: 'skyblock' },
        { id: 'warp', label: 'Warp', type: 'input', valueByFieldId: 'gamemode' },
      ],
    },
  ],
} as unknown as MacroInfo;

const stored = (selected?: string) => ({
  receiver: 'default-receiver',
  warp: { skyblock: 'default-warp' },
  ...(selected && { $preset: selected }),
  $presets: {
    second: {
      name: 'Alts 11-20',
      values: { receiver: 'me', amount: 5, warp: { skyblock: 'second-warp' } },
    },
    empty: { name: 'Empty', values: {} },
  },
});

const useStored = (value: Record<string, unknown>) => {
  (global as any).settings = { scripts: { gifter: value } };
};

beforeEach(() => {
  jest.clearAllMocks();
  (global as any).log = jest.fn();
  (global as any).send = jest.fn((event: string, data: any) => {
    if (event === 'SCRIPT_ACTION_DATA')
      onActionData({ ...data, info: plugin, code: { code: 'action' } });
  });
});

describe('resolvePluginOptions', () => {
  test('resolves flat settings, selected preset, explicit overrides, and strips preset bookkeeping', () => {
    useStored(stored());
    expect(resolvePluginOptions(plugin)).toEqual({
      receiver: 'default-receiver',
      amount: 1,
      gamemode: 'skyblock',
      warp: 'default-warp',
    });

    useStored(stored('second'));
    const selected = resolvePluginOptions(plugin);
    expect(selected).toMatchObject({ receiver: 'me', amount: 5, warp: 'second-warp' });
    expect(selected).not.toHaveProperty('$preset');
    expect(selected).not.toHaveProperty('$presets');

    expect(resolvePluginOptions(plugin, { $preset: 'default' }).receiver).toBe('default-receiver');
    expect(resolvePluginOptions(plugin, { $preset: 'second', amount: 9 })).toMatchObject({ receiver: 'me', amount: 9 });
  });

  test('an empty preset does not fall back to Default and stops the worker on missing required field', () => {
    useStored(stored());
    resolvePluginOptions(plugin, { $preset: 'empty' });
    expect(optionError).toHaveBeenCalledWith(expect.objectContaining({ field: 'receiver' }), plugin);
    expect(stopWorker).toHaveBeenCalled();
  });

  test('a deleted preset warns and falls back to Default', () => {
    useStored(stored());
    expect(resolvePluginOptions(plugin, { $preset: 'deleted' }).receiver).toBe('default-receiver');
    expect(global.log).toHaveBeenCalledWith(expect.stringContaining('no longer exists'), 'warning');
  });

  test('resolves dependent overrides, controlling overrides, and scalar fallbacks', async () => {
    useStored({ receiver: 'me', warp: { skyblock: 'saved-warp', prison: 'prison-warp' } });
    expect(resolvePluginOptions(plugin, { gamemode: 'prison' }).warp).toBe('prison-warp');

    useStored({ receiver: 'me', warp: 'any-warp' });
    expect(resolvePluginOptions(plugin, { gamemode: 'prison' }).warp).toBe('any-warp');

    useStored({ receiver: 'me', warp: { skyblock: 'saved-warp' } });
    const optionOverrides = { gamemode: 'prison', warp: { prison: 'override-warp' } };
    await scriptActionRunner({ id: 'gifter', optionOverrides });
    expect(runJS.mock.calls[0][0].scriptOptions.warp).toBe('override-warp');
  });

  test('missing dependent value reports to chain step when caused by override, else to plugin', () => {
    const required = {
      ...plugin,
      config: [{ name: 'General', options: [
        { id: 'gamemode', label: 'Mode', type: 'gamemodeSelect' },
        { id: 'warp', label: 'Warp', type: 'input', valueByFieldId: 'gamemode', required: true },
      ] }],
    } as unknown as MacroInfo;
    useStored({ gamemode: 'skyblock', warp: { skyblock: 'saved-warp' } });
    const report = jest.fn();
    resolvePluginOptions(required, { gamemode: 'prison' }, report);
    expect(report).toHaveBeenCalledWith('warp', expect.any(String));
    expect(optionError).not.toHaveBeenCalled();

    useStored({ gamemode: 'prison' });
    resolvePluginOptions(required, {}, report);
    expect(optionError).toHaveBeenCalledWith(expect.objectContaining({ field: 'warp' }), required);
  });
});

describe('plugin execution and API', () => {
  test('parallel instances and script actions each receive their own preset settings', async () => {
    useStored(stored());
    await runner({ components: { code: 'script' }, macroInfo: plugin, devMode: false, isMacro: true, optionOverrides: { $preset: 'default' } });
    await runner({ components: { code: 'script' }, macroInfo: plugin, devMode: false, isMacro: true, optionOverrides: { $preset: 'second' } });
    expect(runJS.mock.calls.map(([run]) => run.scriptOptions.receiver)).toEqual(['default-receiver', 'me']);

    runJS.mockClear();
    await scriptActionRunner({ id: 'gifter', bot: {} as any, args: [], optionOverrides: { $preset: 'second', amount: 7 } });
    expect(runJS.mock.calls[0][0].args[1]).toEqual({ receiver: 'me', amount: 7, gamemode: 'skyblock', warp: 'second-warp' });
  });

  test('startPlugin resolves preset by name, preserves overrides, and rejects unknown presets', () => {
    const started = () => (global.send as jest.Mock).mock.calls.find(([event]) => event === 'SIMULATE')[1][1];
    useStored(stored());
    startPlugin({ name: 'Gifter', pluginId: 'gifter', preset: 'alts 11-20', optionOverrides: { amount: 9 } });
    expect(started().arguments.optionOverrides).toEqual({ $preset: 'second', amount: 9 });
    expect(() => startPlugin({ name: 'Gifter', pluginId: 'gifter', preset: 'nope' })).toThrow('gifter has no preset "nope"');
  });

  test('startAction passes picked preset or explicit "default"', async () => {
    useStored(stored('second'));
    await startAction({ actionId: 'gifter', bot: {} as any, preset: 'second', optionOverrides: { amount: 7 }, args: [] });
    expect(runJS.mock.calls[0][0].args[1]).toMatchObject({ receiver: 'me', amount: 7 });

    runJS.mockClear();
    await startAction({ actionId: 'gifter', bot: {} as any, preset: 'default', args: [] });
    expect(runJS.mock.calls[0][0].args[1].receiver).toBe('default-receiver');
  });
});

describe('ScriptHandler and CooldownScheduler', () => {
  const setup = (scripts: Record<string, unknown>, running: unknown[] = []) => {
    const runtime = {
      profileId: 1,
      profileKey: 'profile',
      activeScripts: { getScriptsByScriptId: jest.fn(() => running), prepare: jest.fn() },
    };
    const handler = Object.create(ScriptHandler.prototype) as any;
    handler.getRuntime = () => runtime;
    handler.settings = { getProfileSettings: () => ({ scripts }) };
    handler.macros = { getMacro: () => ({ status: 'success', info: plugin, code: { code: '' } }) };
    handler.scriptIds = { allocate: () => 1 };
    handler.plugins = { isDisallowed: () => false, profileScript: () => undefined };
    return handler;
  };
  const run = (handler: any, optionOverrides?: Record<string, unknown>) =>
    handler.runScript(1, { script: 'macro', arguments: { macroInfo: plugin, optionOverrides } });

  test('pins selected or overridden preset and enforces parallel instance limit', async () => {
    const [pinned] = await run(setup({ gifter: stored('second') }));
    expect(pinned.data.arguments.optionOverrides).toEqual({ $preset: 'second' });
    expect(pinned.scriptOptions).toMatchObject({ presetId: 'second', presetName: 'Alts 11-20' });

    const [overridden] = await run(setup({ gifter: stored('second') }), { $preset: 'empty', amount: 3 });
    expect(overridden.data.arguments.optionOverrides).toEqual({ $preset: 'empty', amount: 3 });
    expect(overridden.scriptOptions.presetName).toBe('Empty');

    expect(await run(setup({}, Array(7).fill({})))).toHaveLength(1);
    expect(await run(setup({}, Array(8).fill({})))).toEqual([]);
  });

  test('a due schedule only replaces the instance running its own preset', () => {
    const stops = { default: jest.fn(), second: jest.fn() };
    const options = { $preset: 'second' };
    const profile = {
      scripts: { gifter: stored() },
      reminders: [{ kind: 'schedule', id: 's', name: 'S', pluginId: 'gifter', nextRunAt: Date.now() - 1, autoStart: true, options }],
    };
    const runFn = jest.fn(async () => true);
    const scheduler = new CooldownScheduler({
      settings: { getProfileSettings: () => profile, updateProfileSettings: jest.fn() } as any,
      isDisallowed: () => false,
      run: runFn,
    });
    const runtime = {
      profileId: 1,
      profileKey: 'profile',
      activeScripts: {
        getScriptsByScriptId: () => [
          { stop: stops.default, presetId: 'default' },
          { stop: stops.second, presetId: 'second' },
        ],
      },
    };
    scheduler.tick(runtime, Date.now() - 1_000);
    scheduler.tick(runtime);
    expect(stops.second).toHaveBeenCalled();
    expect(stops.default).not.toHaveBeenCalled();
    expect(runFn).toHaveBeenCalledWith(1, 'gifter', options);
  });
});
