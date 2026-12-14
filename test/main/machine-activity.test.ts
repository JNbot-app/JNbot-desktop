import { BOT_ACTIVITY_EVENT, type BotActivitySnapshot } from '../../src/common/botActivity';
import MachineActivity from '../../src/main/src/workers/bot/statemachines/MachineActivity';

function createFakeMessenger() {
  let subCb: (() => void) | undefined;
  let addSubCb: ((addr: any) => void) | undefined;
  let unsubCb: (() => void) | undefined;
  let subscribed = false;

  const published: BotActivitySnapshot[] = [];
  const publishedTo: Array<{ address: any; snapshot: BotActivitySnapshot }> = [];

  const messenger = {
    onSubscription: jest.fn((_ev: string, cb: () => void) => {
      subCb = cb;
      return () => {
        subCb = undefined;
      };
    }),
    onAdditionalSubscription: jest.fn((_ev: string, cb: (addr: any) => void) => {
      addSubCb = cb;
      return () => {
        addSubCb = undefined;
      };
    }),
    onUnsubscription: jest.fn((_ev: string, cb: () => void) => {
      unsubCb = cb;
      return () => {
        unsubCb = undefined;
      };
    }),
    hasSubscribers: jest.fn(() => subscribed),
    publish: jest.fn((_ev: string, snap: BotActivitySnapshot) => {
      published.push(snap);
    }),
    publishTo: jest.fn((_ev: string, address: any, snap: BotActivitySnapshot) => {
      publishedTo.push({ address, snapshot: snap });
    }),
    triggerSubscribe() {
      subscribed = true;
      subCb?.();
    },
    triggerAdditionalSubscribe(address: any) {
      subscribed = true;
      addSubCb?.(address);
    },
    triggerUnsubscribe() {
      subscribed = false;
      unsubCb?.();
    },
    published,
    publishedTo,
  };

  return messenger;
}

describe('MachineActivity', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(10_000);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('tracks runs, rolling avgMs, clears error on succeed, and excludes hidden tasks', () => {
    const taskA = { name: 'Mine' } as any;
    const hiddenTask = { name: 'Internal', hidden: true } as any;
    const taskB = { name: '' } as any; // fallback name "Task #2"
    const machine = { paused: false, name: 'Miner' };

    const activity = new MachineActivity([taskA, hiddenTask, taskB], machine);
    const messenger = createFakeMessenger();
    activity.attach(messenger as any);

    const t0 = activity.begin(taskA);
    activity.setStatus('digging');
    jest.advanceTimersByTime(100);
    activity.succeed(taskA, t0);

    const t1 = activity.begin(taskA);
    jest.advanceTimersByTime(300);
    activity.succeed(taskA, t1);

    // Hidden task should not alter active index, status, or recent
    const th = activity.begin(hiddenTask);
    activity.fail(hiddenTask, new Error('ignored'));
    activity.succeed(hiddenTask, th);

    // Trigger initial snapshot on subscription
    messenger.triggerSubscribe();
    expect(messenger.published).toHaveLength(1);
    const snap1 = messenger.published[0];
    expect(snap1.state).toBe('running');
    expect(snap1.active).toBe(0);
    expect(snap1.status).toBe('digging');
    expect(snap1.tasks).toHaveLength(2);
    expect(snap1.tasks[0]).toMatchObject({ name: 'Mine', runs: 2, avgMs: 200, error: undefined });
    expect(snap1.tasks[1]).toMatchObject({ name: 'Task #2', runs: 0 });
    // Consecutive runs of taskA collapse into one recent entry with count 2
    expect(snap1.recent).toEqual([{ task: 0, count: 2, at: 10_100 }]);

    // Switching to taskB clears status; failing records error, succeeding clears it
    activity.begin(taskB);
    activity.fail(taskB, new Error('stuck'));
    jest.advanceTimersByTime(250);
    const snap2 = messenger.published[messenger.published.length - 1];
    expect(snap2.active).toBe(1);
    expect(snap2.status).toBeUndefined();
    expect(snap2.tasks[1].error).toBe('stuck');
    expect(snap2.tasks[1].errorAt).toBeGreaterThan(0);

    const tb = activity.begin(taskB);
    activity.succeed(taskB, tb);
    jest.advanceTimersByTime(250);
    const snap3 = messenger.published[messenger.published.length - 1];
    expect(snap3.tasks[1].error).toBeUndefined();
    expect(snap3.tasks[1].errorAt).toBeUndefined();

    activity.finish();
  });

  it('caps recent history at 20 entries and orders newest first', () => {
    const taskA = { name: 'A' } as any;
    const taskB = { name: 'B' } as any;
    const activity = new MachineActivity([taskA, taskB], { paused: false });
    const messenger = createFakeMessenger();
    activity.attach(messenger as any);

    for (let i = 0; i < 25; i++) {
      activity.begin(i % 2 === 0 ? taskA : taskB);
      jest.advanceTimersByTime(10);
    }

    messenger.triggerSubscribe();
    const snap = messenger.published[0];
    expect(snap.recent).toHaveLength(20);
    // Last step was i=24 (even -> taskA = index 0)
    expect(snap.recent[0].task).toBe(0);
    expect(snap.recent[1].task).toBe(1);

    activity.finish();
  });

  it('coalesces updates on timer, sends snapshot to additional subscribers, and flushes finished state on finish()', () => {
    const taskA = { name: 'A' } as any;
    const machine = { paused: false };
    const activity = new MachineActivity([taskA], machine);
    const messenger = createFakeMessenger();
    activity.attach(messenger as any);

    messenger.triggerSubscribe();
    expect(messenger.published).toHaveLength(1);

    // No dirty changes -> timer ticks should not publish
    jest.advanceTimersByTime(1000);
    expect(messenger.published).toHaveLength(1);

    // Additional subscriber gets an immediate unicast snapshot
    messenger.triggerAdditionalSubscribe({ id: 'viewer-2' });
    expect(messenger.publishedTo).toHaveLength(1);
    expect(messenger.publishedTo[0].address).toEqual({ id: 'viewer-2' });

    // Pause + touch publishes 'paused' on next flush
    machine.paused = true;
    activity.touch();
    jest.advanceTimersByTime(250);
    expect(messenger.published[messenger.published.length - 1].state).toBe('paused');

    // Finish flushes immediately with 'finished' and stops further publishing
    activity.finish();
    expect(messenger.published[messenger.published.length - 1].state).toBe('finished');
    const countAfterFinish = messenger.published.length;
    activity.touch();
    jest.advanceTimersByTime(1000);
    expect(messenger.published).toHaveLength(countAfterFinish);
    expect(messenger.publish).toHaveBeenCalledWith(BOT_ACTIVITY_EVENT, expect.anything());
  });
});
