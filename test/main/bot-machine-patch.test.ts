import BotMachine, { withMachinePatches, type MachinePatch } from '../../src/main/src/workers/bot/statemachines/BotMachine';

jest.mock('../../src/main/src/workers/bot/BotSession', () => ({ __esModule: true, default: class {} }));
jest.mock('../../src/main/src/workers/lib/workerScript', () => ({ __esModule: true, default: {} }));

const task = (name: string, run = jest.fn()) => ({ name, when: () => true, run });
const names = (machine: BotMachine) => (machine as any).tasks.map((t: any) => t.name);
const machines: BotMachine[] = [];
const create = (options: Record<string, unknown> = {}) => {
  const machine = new BotMachine([task('open'), task('deposit'), task('claim')], { delay: 0, ...options });
  machines.push(machine);
  return machine;
};

afterEach(() => machines.splice(0).forEach((machine) => machine.finish()));

it('changes tasks by name', () => {
  const machine = create()
    .insertBefore('open', task('first'))
    .insertAfter('deposit', task('salvage'))
    .replaceTask('claim', task('claim all'))
    .removeTask('open');
  expect(names(machine)).toEqual(['first', 'deposit', 'salvage', 'claim all']);
  expect(() => machine.removeTask('open')).toThrow('no task named "open"');
});

it('wraps a task around its original run', async () => {
  const machine = create();
  const original = (machine as any).tasks[1].run;
  const calls: string[] = [];
  original.mockImplementation(() => calls.push('deposit'));
  machine.wrapTask('deposit', async (ctx, run) => {
    calls.push('salvage');
    await run(ctx);
  });
  await (machine as any).tasks[1].run({});
  expect(calls).toEqual(['salvage', 'deposit']);
});

it('patches each machine once, right before it starts', () => {
  const patches: MachinePatch[] = [];
  const machine = withMachinePatches(patches, () => create());
  // Patches added after the machine was created still apply.
  patches.push((m) => m.insertAfter('open', task('salvage')));
  expect(names(machine)).toEqual(['open', 'deposit', 'claim']);
  machine.start();
  machine.finish();
  machine.start();
  expect(names(machine)).toEqual(['open', 'salvage', 'deposit', 'claim']);
});

it('keeps the patches of the run that created the machine', async () => {
  const machine = withMachinePatches([(m) => m.removeTask('open')], () => create());
  await withMachinePatches([], async () => machine.start());
  expect(names(machine)).toEqual(['deposit', 'claim']);
});

it('finds the run through awaits and timers', async () => {
  const machine = await withMachinePatches([(m) => m.removeTask('open')], async () => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    return create();
  });
  machine.start();
  expect(names(machine)).toEqual(['deposit', 'claim']);
});

it('targets machines by name; plain patches skip built-in ones', () => {
  const patches: MachinePatch[] = [
    (m) => m.removeTask('open'),
    { 'transfer:trade': (m) => m.removeTask('claim') },
  ];
  const [own, named, builtIn] = withMachinePatches(patches, () => [
    create(),
    create({ name: 'Kit Collector' }),
    create({ name: 'transfer:trade', builtIn: true }),
  ]);
  [own, named, builtIn].forEach((m) => m.start());
  expect(names(own)).toEqual(['deposit', 'claim']);
  expect(names(named)).toEqual(['deposit', 'claim']);
  expect(names(builtIn)).toEqual(['open', 'deposit']);
  expect(named.name).toBe('Kit Collector');
});

it('leaves machines outside a patched run alone', () => {
  withMachinePatches([(m) => m.removeTask('open')], () => undefined);
  const machine = create().start();
  expect(names(machine)).toEqual(['open', 'deposit', 'claim']);
});

it('refuses to start a machine its patch does not fit', () => {
  const machine = withMachinePatches([(m) => m.removeTask('missing')], () => create());
  expect(() => machine.start()).toThrow('no task named "missing"');
  expect(machine.active).toBe(false);
});
