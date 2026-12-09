import {
  activityWarning,
  isTaskBusy,
  type BotActivitySnapshot,
} from '../../src/common/botActivity';

const snapshot = (patch: Partial<BotActivitySnapshot> = {}): BotActivitySnapshot => ({
  now: 100_000,
  state: 'running',
  startedAt: 0,
  active: 0,
  lastRanAt: 90_000,
  tasks: [
    { name: 'mine', runs: 3, lastAt: 80_000, avgMs: 200 },
    { name: 'sell', runs: 1, lastAt: 85_000, avgMs: 900 },
  ],
  recent: [{ task: 0, count: 3, at: 80_000 }],
  ...patch,
});

describe('bot activity', () => {
  it('treats the active task as busy only while it started after the last finish', () => {
    expect(isTaskBusy(snapshot(), 0)).toBe(false);
    expect(isTaskBusy(snapshot({ lastRanAt: 70_000 }), 0)).toBe(true);
    expect(isTaskBusy(snapshot({ lastRanAt: 70_000 }), 1)).toBe(false);
    expect(isTaskBusy(snapshot({ active: -1 }), -1)).toBe(false);
  });

  it('warns on idle only after a task finished and no long task is running', () => {
    expect(activityWarning(snapshot(), 95_000)).toBeUndefined();
    expect(activityWarning(snapshot(), 101_000)).toBe('No task has matched for 11s');
    expect(activityWarning(snapshot({ lastRanAt: 70_000 }), 200_000)).toBeUndefined();
    expect(activityWarning(snapshot({ lastRanAt: 0, active: -1 }), 200_000)).toBeUndefined();
  });

  it('warns when a task keeps repeating, unless paused or finished', () => {
    const repeating = { recent: [{ task: 1, count: 25, at: 90_000 }] };
    expect(activityWarning(snapshot(repeating), 90_001)).toBe('"sell" ran 25× in a row, it may be stuck');
    expect(activityWarning(snapshot({ state: 'paused', ...repeating }), 1e9)).toBeUndefined();
    expect(activityWarning(snapshot({ state: 'finished', ...repeating }), 1e9)).toBeUndefined();
  });
});
