import BotEvents from '../../src/main/src/functions/BotEvents';
import CooldownScheduler from '../../src/main/src/functions/CooldownScheduler';
import type { Reminder, ScriptSchedule } from '../../src/common/cooldowns';

const schedule: ScriptSchedule = {
  kind: 'schedule',
  id: 'user-schedule',
  name: 'Mining',
  pluginId: 'miner',
  nextRunAt: 105_000,
  autoStart: true,
  options: { gamemode: 'skyblock' },
};

function fixture(initial: Reminder[] = [schedule]) {
  const settings = { reminders: initial };
  const calls: string[] = [];
  const storage = {
    getProfileSettings: jest.fn(() => settings),
    updateProfileSettings: jest.fn((_key, patch) => {
      calls.push('persist');
      settings.reminders = patch.value;
    }),
  };
  const runtime = {
    profileId: 7,
    profileKey: 'profile-a',
    activeScripts: {
      getScriptsByScriptId: jest.fn(() => [
        { stop: () => calls.push('stop'), presetId: 'default' },
      ]),
    },
  };
  const deps = {
    settings: storage as any,
    isDisallowed: jest.fn(() => false),
    run: jest.fn(async () => {
      calls.push('run');
      return true;
    }),
  };
  const scheduler = new CooldownScheduler(deps);
  scheduler.start(runtime, 100_000);
  schedulers.push(scheduler);
  const events = Object.assign(Object.create(BotEvents.prototype), {
    script: { profile: runtime, scriptHandler: { settings: storage } },
  });
  const tick = () => scheduler.tick(runtime);
  return { settings, deps, tick, events, calls, storage };
}

const schedulers: CooldownScheduler[] = [];

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(110_000);
});
afterEach(() => {
  schedulers.splice(0).forEach((scheduler) => scheduler.stop());
  jest.restoreAllMocks();
});

test('persists consumption in the owning profile before stopping/starting a script', () => {
  const f = fixture();
  f.tick();
  expect(f.calls).toEqual(['persist', 'stop', 'run']);
  expect(f.storage.updateProfileSettings).toHaveBeenCalledWith('profile-a', {
    path: ['reminders'],
    value: [],
  });
  expect(f.deps.run).toHaveBeenCalledWith(7, 'miner', {
    gamemode: 'skyblock',
  });
  f.tick();
  expect(f.deps.run).toHaveBeenCalledTimes(1);
});

test('profile-disallowed scripts are consumed without execution or stopping another run', () => {
  const f = fixture();
  f.deps.isDisallowed.mockReturnValue(true);
  f.tick();
  expect(f.calls).toEqual(['persist']);
});

test('execution failure is reported and never retries the consumed occurrence', async () => {
  const f = fixture();
  const error = new Error('Unavailable script');
  f.deps.run.mockRejectedValue(error);
  const logger = jest.spyOn(console, 'error').mockImplementation(() => {});
  f.tick();
  await Promise.resolve();
  expect(logger).toHaveBeenCalledWith(
    '[CooldownScheduler] Scheduled run failed:',
    'miner',
    error,
  );
  expect(f.settings.reminders).toEqual([]);
});

test('script cooldown API cannot see, reset, overwrite, or remove user schedules', () => {
  const f = fixture([{ ...schedule, reminderId: 'same' }]);
  expect(f.events.COOLDOWN_GET('miner')).toEqual([]);
  expect(
    f.events.COOLDOWN_RESET({ id: schedule.id, pluginId: 'miner' }).ok,
  ).toBe(false);
  expect(
    f.events.COOLDOWN_REMOVE({ id: schedule.id, pluginId: 'miner' }).ok,
  ).toBe(false);
  expect(
    f.events.COOLDOWN_ADD({
      pluginId: 'miner',
      reminder: {
        reminderId: 'same',
        name: 'Mining cooldown',
        cooldown: 60_000,
      },
    }).ok,
  ).toBe(true);
  expect(f.settings.reminders[0]).toEqual({ ...schedule, reminderId: 'same' });
  expect(f.events.COOLDOWN_GET('miner')).toHaveLength(1);
});

test('a plugin re-adding its cooldown keeps options the user edited', () => {
  const add = (f: ReturnType<typeof fixture>) =>
    f.events.COOLDOWN_ADD({
      pluginId: 'miner',
      reminder: {
        reminderId: 'prison',
        name: 'Mining cooldown',
        cooldown: 60_000,
        options: { gamemode: 'prison' },
      },
    });
  const existing = {
    id: 'c',
    name: 'Mining cooldown',
    pluginId: 'miner',
    reminderId: 'prison',
    cooldown: 60_000,
    time: 0,
    options: { gamemode: 'skyblock' },
  };

  const edited = fixture([{ ...existing, optionsEdited: true }]);
  add(edited);
  expect(edited.settings.reminders[0]).toMatchObject({
    options: { gamemode: 'skyblock' },
    optionsEdited: true,
  });

  const untouched = fixture([existing]);
  add(untouched);
  expect(untouched.settings.reminders[0].options).toEqual({
    gamemode: 'prison',
  });
});

test('user schedules do not count toward the script cooldown cap', () => {
  const f = fixture(
    Array.from({ length: 10 }, (_, index) => ({
      ...schedule,
      id: `schedule-${index}`,
    })),
  );
  expect(
    f.events.COOLDOWN_ADD({
      pluginId: 'miner',
      reminder: { name: 'Mining cooldown', cooldown: 60_000 },
    }).ok,
  ).toBe(true);
  expect(f.settings.reminders).toHaveLength(11);
});
