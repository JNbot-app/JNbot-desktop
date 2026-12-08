import type { MacroInfo } from '../../src/main/src/types';

const runJS = jest.fn();
const startBotAutomation = jest.fn(() => ({ done: Promise.resolve('replayed') }));
const iteratedAlts = jest.fn();
let finished: Promise<void>;
let markFinished: () => void;
const stop = jest.fn(() => markFinished());
const optionError = jest.fn();

jest.mock('worker_threads', () => ({
  ...jest.requireActual('worker_threads'),
  workerData: { id: 'worker' },
}));
jest.mock('../../src/main/src/workers/compiler/jsRuntime', () => ({ runJS }));
jest.mock('../../src/main/src/workers/bot/automation', () => ({ startBotAutomation }));
jest.mock('../../src/main/src/workers/lib/workerScript', () => ({
  __esModule: true,
  default: {
    stop,
    optionError,
    getAlts: () => [{ username: 'Alt1' }, { username: 'Alt2' }],
  },
}));
jest.mock('../../src/main/src/workers/scripts/iterateAlts', () => ({
  iterateBots: async function* (alts: { username: string }[], options: unknown) {
    iteratedAlts(alts.map((alt) => alt.username), options);
    for (const alt of alts) yield { username: alt.username };
  },
}));

import runner from '../../src/main/src/workers/bot/plugin/runner';

const accountOption = { config: [{ options: [{ id: 'account', type: 'alt' }] }] };

const action = (info: Partial<MacroInfo>) =>
  ({ name: 'Action', pluginId: 'action-1', settings: [], ...info }) as MacroInfo;

beforeEach(() => {
  jest.clearAllMocks();
  finished = new Promise((resolve) => (markFinished = resolve));
  (global as any).settings = { scripts: {} };
  (global as any).log = jest.fn();
});

describe('running an action plugin', () => {
  it('runs `main(bot, settings, args)` once per alt, then stops the worker', async () => {
    await runner(
      { components: { code: 'main' }, macroInfo: action({ language: 'js', scriptType: 'action' }), devMode: true, isMacro: true },
      { args: ['extra'] },
    );
    await finished;

    expect(runJS).toHaveBeenCalledTimes(2);
    expect(runJS.mock.calls.map(([run]) => [run.args[0].username, run.args[2], run.runAsAction])).toEqual([
      ['Alt1', ['extra'], true],
      ['Alt2', ['extra'], true],
    ]);
    expect(runJS.mock.calls[0][0].code).toBe('main');
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('runs a plugin script once without joining alts', async () => {
    await runner({
      components: { code: 'plugin' },
      macroInfo: action({ language: 'js', scriptType: 'plugin' } as any),
      devMode: false,
      isMacro: true,
    });

    expect(iteratedAlts).not.toHaveBeenCalled();
    expect(runJS).toHaveBeenCalledTimes(1);
    expect(runJS.mock.calls[0][0].runAsAction).toBeUndefined();
  });

  it('replays a recording on the chosen account', async () => {
    await runner({
      components: { steps: [] },
      macroInfo: action({ language: 'recording', ...accountOption } as any),
      devMode: false,
      isMacro: true,
      optionOverrides: { account: 'Alt2' },
    });
    await finished;

    expect(iteratedAlts).toHaveBeenCalledWith(
      ['Alt1', 'Alt2'],
      expect.objectContaining({ alts: 'Alt2' }),
    );
    expect(startBotAutomation).toHaveBeenCalledTimes(2);
  });

  it('asks for an account before replaying a recording without one', async () => {
    await runner({
      components: { steps: [] },
      macroInfo: action({ language: 'recording' } as any),
      devMode: false,
      isMacro: true,
    });
    await finished;

    expect(optionError).toHaveBeenCalledWith(
      expect.objectContaining({ field: 'account' }),
      expect.objectContaining({ pluginId: 'action-1' }),
    );
    expect(iteratedAlts).not.toHaveBeenCalled();
    expect(startBotAutomation).not.toHaveBeenCalled();
  });
});
