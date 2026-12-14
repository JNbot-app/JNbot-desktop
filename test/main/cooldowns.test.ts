import { chainReadyAt } from '../../src/common/chains';
import {
  presetRepeat,
  repeatPreset,
  scheduleLabel,
  tickReminders,
  reminderDueAt,
  withEditedOptions,
  setOverride,
  overrideValue,
  type Reminder,
  type ScriptSchedule,
  type ScriptCooldown,
} from '../../src/common/cooldowns';

const schedule: ScriptSchedule = {
  kind: 'schedule',
  id: 'schedule',
  name: 'Mining',
  pluginId: 'miner',
  nextRunAt: 105_000,
  autoStart: true,
};
const cooldown: ScriptCooldown = {
  id: 'cooldown',
  name: 'Mining',
  pluginId: 'miner',
  time: 0,
  cooldown: 100_000,
  autoStart: true,
};

test('consumes a one-time occurrence once and retains legacy cooldown behavior', () => {
  const result = tickReminders([schedule, cooldown], 110_000, 100_000);
  expect(result.fired).toEqual([schedule, cooldown]);
  expect(result.next).toEqual([{ ...cooldown, time: 110_000 }]);
  expect(tickReminders(result.next, 120_000, 110_000).fired).toEqual([]);
  expect(reminderDueAt(schedule)).toBe(105_000);
});

test('custom repeats advance from their anchor rather than the delayed tick', () => {
  const repeating = {
    ...schedule,
    repeat: { every: 2, unit: 'hour' as const },
  };
  expect(tickReminders([repeating], 110_000, 100_000).next).toEqual([
    { ...repeating, nextRunAt: 7_305_000 },
  ]);
});

test('skips missed one-time runs after restart, suspension, or overdue enable', () => {
  for (const [now, previous] of [
    [110_000, 110_000],
    [200_000, 100_000],
    [110_000, 108_000],
  ]) {
    expect(tickReminders([schedule], now, previous)).toEqual({
      fired: [],
      next: [],
      changed: true,
    });
  }
});

test('skips many missed repeats in one step and re-arms after restart', () => {
  const repeating = { ...schedule, repeat: { every: 1, unit: 'day' as const } };
  const result = tickReminders([repeating], 259_310_000, 259_300_000);
  expect(result.fired).toEqual([]);
  expect(result.next).toEqual([{ ...repeating, nextRunAt: 345_705_000 }]);
  expect(
    tickReminders(result.next, 345_710_000, 345_700_000).fired,
  ).toHaveLength(1);
});

test('paused schedules consume occurrences without dispatching', () => {
  expect(
    tickReminders([{ ...schedule, autoStart: false }], 110_000, 100_000).fired,
  ).toEqual([]);
  const repeating = {
    ...schedule,
    autoStart: false,
    repeat: { every: 1, unit: 'week' as const },
  };
  expect(tickReminders([repeating], 110_000, 100_000).next).toEqual([
    { ...repeating, nextRunAt: 604_905_000 },
  ]);
});

test('invalid persisted timestamps and repeat intervals never execute', () => {
  for (const nextRunAt of [NaN, Infinity, -1, 1.5]) {
    expect(
      tickReminders([{ ...schedule, nextRunAt }], 110_000, 100_000).fired,
    ).toEqual([]);
  }
  for (const every of [0, -1, 0.5, Infinity]) {
    expect(
      tickReminders(
        [{ ...schedule, repeat: { every, unit: 'hour' as const } }],
        110_000,
        100_000,
      ).fired,
    ).toEqual([]);
  }
});

test('repeat presets recognise equal intervals and custom day/minute mixes', () => {
  const repeat = presetRepeat('custom', 86_400_000 + 2 * 60_000);
  expect(repeat).toEqual({ every: 1442, unit: 'minute' });
  expect(scheduleLabel(repeat)).toBe('Every 1d 2m');
  expect(repeatPreset(repeat)).toBe('custom');
  expect(repeatPreset({ every: 60, unit: 'minute' })).toBe('hour');
});

test('option edits and override drafts preserve saved fields without copying them', () => {
  const plugin = { ...cooldown, options: { gamemode: 'prison' } };
  expect(withEditedOptions(plugin, { gamemode: 'prison' })).toBe(plugin);
  expect(withEditedOptions(plugin, { gamemode: 'skyblock' })).toEqual({
    ...plugin,
    options: { gamemode: 'skyblock' },
    optionsEdited: true,
  });

  const fields = [
    { id: 'gamemode', defaultValue: 'prison' },
    { id: 'alts', valueByFieldId: 'gamemode' },
  ];
  const saved = { gamemode: 'skyblock', alts: { skyblock: ['A'] } };
  const overrides = setOverride(fields[1], ['B'], fields, saved, {});
  expect(overrides).toEqual({ alts: { skyblock: ['B'] } });
  expect(overrideValue(fields[1], fields, saved, overrides)).toEqual(['B']);
  expect(overrideValue(fields[1], fields, saved, {})).toEqual(['A']);
});

test('chainReadyAt uses the soonest cooldown among the chain actions', () => {
  const make = (pluginId: string, length: number): Reminder => ({
    id: pluginId,
    name: pluginId,
    pluginId,
    cooldown: length,
    time: 0,
  });
  const chain = {
    id: 'c1',
    chains: [
      { id: '1', name: 'Gkits', scriptId: 'gkit' },
      { id: '2', name: 'Kits', scriptId: 'kit' },
    ],
  };
  const reminders = [make('gkit', 500), make('kit', 200), make('other', 100)];
  expect(chainReadyAt(chain, reminders)).toBe(200);
  expect(chainReadyAt({ ...chain, chains: [] }, reminders)).toBeUndefined();
});
