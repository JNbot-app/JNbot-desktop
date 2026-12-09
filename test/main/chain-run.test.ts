const mockRunJS = jest.fn();
const mockScriptActionRunner = jest.fn();

jest.mock('../../src/main/src/workers/compiler/jsRuntime', () => ({
  runJS: (...args: unknown[]) => mockRunJS(...args),
}));

jest.mock('../../src/main/src/workers/compiler/scriptActions', () =>
  (...args: unknown[]) => mockScriptActionRunner(...args),
);

import ChainRun from '../../src/main/src/workers/scripts/chains/ChainRun';
import type { Chain } from '../../src/common/chains';

const baseChain = (overrides: Partial<Chain> = {}): Chain => ({
  id: 'chain-1',
  name: 'Test Chain',
  chains: [
    { id: 's1', name: 'Login', scriptId: 'plugin-login', options: { user: '{alt}', mode: 'default' } },
    { id: 's2', name: 'Farm', scriptId: 'plugin-farm', options: { target: '{zone}', count: 5 } },
  ],
  ...overrides,
});

const fakeBot = { username: 'AltOne' } as any;

beforeEach(() => {
  mockRunJS.mockReset();
  mockScriptActionRunner.mockReset();
  (global as any).log = jest.fn();
});

describe('ChainRun', () => {
  it('merges object returns into data and interpolates placeholders with 3-tier option precedence', async () => {
    const run = new ChainRun(baseChain(), fakeBot);
    run.api.setOptions('s2', { target: 'override-{zone}', extra: 'from-setOptions' });

    mockScriptActionRunner
      .mockResolvedValueOnce({ zone: 'nether' })
      .mockResolvedValueOnce(0);

    const r1 = await run.run(run.steps[0]);
    expect(r1).toEqual({ ok: true, directive: undefined });
    expect(run.data).toEqual({ alt: 'AltOne', zone: 'nether' });
    expect(mockScriptActionRunner).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        id: 'plugin-login',
        optionOverrides: { user: 'AltOne', mode: 'default' },
      }),
    );

    await run.run(run.steps[1], { extra: 'from-call-{alt}' });
    expect(mockScriptActionRunner).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        id: 'plugin-farm',
        optionOverrides: {
          target: 'override-nether',
          count: 5,
          extra: 'from-call-AltOne',
        },
      }),
    );
  });

  it('maps status codes to directives, handles false/throw, and ignores array returns in data', async () => {
    const run = new ChainRun(baseChain(), fakeBot);

    mockScriptActionRunner.mockResolvedValueOnce(1);
    expect(await run.run(run.steps[0])).toEqual({ ok: true, directive: 'next' });

    mockScriptActionRunner.mockResolvedValueOnce(2);
    expect(await run.run(run.steps[0])).toEqual({ ok: true, directive: 'retry' });

    mockScriptActionRunner.mockResolvedValueOnce(3);
    expect(await run.run(run.steps[0])).toEqual({ ok: true, directive: 'previous' });

    mockScriptActionRunner.mockResolvedValueOnce(false);
    expect(await run.run(run.steps[0])).toEqual({ ok: false, directive: undefined });

    mockScriptActionRunner.mockResolvedValueOnce(['not', 'a', 'record']);
    await run.run(run.steps[0]);
    expect(run.data).toEqual({ alt: 'AltOne' });

    mockScriptActionRunner.mockRejectedValueOnce(new Error('action crashed'));
    expect(await run.run(run.steps[0])).toEqual({ ok: false });
    expect((global as any).log).toHaveBeenCalledWith(
      expect.stringContaining('Step "Login" failed'),
      'error',
    );
  });

  it('resolves steps by id > scriptId > name and throws on unknown ref', () => {
    const chain = baseChain({
      chains: [
        { id: 'a', name: 'shared', scriptId: 'shared', options: {} },
        { id: 'shared', name: 'second', scriptId: 'other', options: {} },
      ],
    });
    const run = new ChainRun(chain, fakeBot);
    expect(run.find('shared').id).toBe('shared'); // id wins over scriptId/name
    expect(run.find('other').id).toBe('shared'); // scriptId
    expect(run.find('second').id).toBe('shared'); // name
    expect(() => run.find('does-not-exist')).toThrow(/no step "does-not-exist"/);
  });

  it('supports enable/disable, addStep positioning, patches, navigation, and nested current stack', async () => {
    const run = new ChainRun(baseChain(), fakeBot);

    run.api.disableStep('Login');
    expect(run.isEnabled(run.steps[0])).toBe(false);
    run.api.enableStep('plugin-login');
    expect(run.isEnabled(run.steps[0])).toBe(true);

    const added = run.api.addStep({ name: 'Mid', scriptId: 'plugin-mid' }, 's1');
    expect(run.steps.map((s) => s.name)).toEqual(['Login', 'Mid', 'Farm']);
    expect(added.enabled).toBe(true);

    const patch = { task: 'idle', action: 'skip' } as any;
    run.api.patch('Farm', patch);

    const seenCurrent: Array<string | null> = [];
    mockScriptActionRunner.mockImplementationOnce(async () => {
      seenCurrent.push(run.api.current?.id ?? null);
      await run.api.runStep('Farm');
      seenCurrent.push(run.api.current?.id ?? null);
      return 0;
    });
    mockScriptActionRunner.mockImplementationOnce(async (opts: any) => {
      seenCurrent.push(run.api.current?.id ?? null);
      expect(opts.context.patches).toEqual([patch]);
      throw new Error('inner fail');
    });

    await run.run(run.steps[0]);
    expect(seenCurrent).toEqual(['s1', 's2', 's1']);
    expect(run.api.current).toBeNull();

    run.api.goTo('Farm');
    expect(run.next).toBe('step:s2');
    run.api.skipAlt();
    expect(run.next).toBe('nextAlt');
    run.api.stop();
    expect(run.next).toBe('stop');
  });

  it('runs setup code only when non-empty and returns false on setup error', async () => {
    const emptyRun = new ChainRun(baseChain({ setup: '   ' }), fakeBot);
    expect(await emptyRun.setup()).toBe(true);
    expect(mockRunJS).not.toHaveBeenCalled();

    mockRunJS.mockResolvedValueOnce(undefined);
    const okRun = new ChainRun(baseChain({ setup: 'chain.disableStep("s2");' }), fakeBot, { foo: 1 });
    expect(await okRun.setup()).toBe(true);
    expect(mockRunJS).toHaveBeenCalledWith(
      expect.objectContaining({ scriptOptions: { foo: 1 }, runAsAction: true }),
    );

    mockRunJS.mockRejectedValueOnce(new Error('syntax boom'));
    expect(await okRun.setup()).toBe(false);
    expect((global as any).log).toHaveBeenCalledWith(
      expect.stringContaining('setup code failed'),
      'error',
    );
  });
});
