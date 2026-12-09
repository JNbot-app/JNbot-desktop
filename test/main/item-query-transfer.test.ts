import { EventEmitter } from 'events';
import vm from 'vm';

jest.mock('../../src/main/src/workers/bot/extensions/itemInfo', () => ({
  name: (item: any) => item.customName ?? '',
  lore: (item: any) => item.lore ?? '',
}));
jest.mock('../../src/main/src/workers/bot/openWindow', () => jest.fn());
jest.mock('../../src/main/src/workers/bot/extensions/nbtParser', () => ({}));
jest.mock('../../src/main/src/workers/lib/MissingDataHandler', () => ({
  getOrAskTransferToUsername: async () => 'Asked',
}));
jest.mock('../../src/main/src/workers/bot/statemachines/joinGamemode/joinGamemodeBehaviourV3', () => ({}));
jest.mock('../../src/main/src/workers/lib/workerScript', () => ({ __esModule: true, default: {} }));
jest.mock('../../src/main/src/workers/bot/gamemode', () => ({ installGamemodeApi: () => {} }));
jest.mock('../../src/main/src/workers/bot/statemachines/BotMachine', () => {
  // Runs every task once, in order, then finishes.
  class FakeMachine {
    finished: (() => void) | null = null;
    constructor(private tasks: any[], private options: any) {}
    onFinish(callback: () => void) {
      this.finished = callback;
      return this;
    }
    start() {
      setImmediate(async () => {
        for (const task of this.tasks) await task.run({ ...this.options, machine: this });
        this.finished?.();
      });
      return this;
    }
    finish() {}
  }
  return { __esModule: true, default: FakeMachine };
});

const injectBotHelpers = require('../../src/main/src/workers/bot/usserPlugin');
const { ItemQuery } = injectBotHelpers;
const injectTransfer = require('../../src/main/src/workers/bot/itemTransferV2');
const createGiftBehaviour = require('../../src/main/src/workers/bot/statemachines/transferItems/giftBehaviour');
const { cloneConfig, mergeConfig } = require('../../src/main/src/workers/bot/statemachines/transferItems/transferConfig');

/** A value created the way plugin code creates it: in its own VM context. */
const fromPlugin = (code: string) => vm.runInNewContext(`(${code})`);

function createBot(items: Record<number, object>) {
  const slots: any[] = [];
  for (const [slot, item] of Object.entries(items)) slots[+slot] = { slot: +slot, count: 1, ...item };
  const bot: any = { currentWindow: null, inventory: { inventoryStart: 9, inventoryEnd: 45, slots } };
  bot.items = (query: unknown) => new ItemQuery(bot, query);
  return bot;
}

const key = { name: 'tripwire_hook', displayName: 'Tripwire Hook', customName: '§6Vote Key', lore: '§7Keys Owned: §f5' };
const apple = { name: 'golden_apple', displayName: 'Golden Apple' };
const clock = { name: 'clock', displayName: 'Clock' };

describe('bot.items', () => {
  const bot = createBot({ 9: key, 10: apple, 11: clock });

  it('matches RegExps created in a plugin VM context', () => {
    expect(bot.items({ lore: fromPlugin('/keys owned/i') }).has()).toBe(true);
    expect(bot.items(fromPlugin('/vote key/i')).first()?.name).toBe('tripwire_hook');
    expect(bot.items(fromPlugin('{ lore: /keys owned/i }')).has()).toBe(true);
  });

  it('gives the same answer every time for a global RegExp', () => {
    const query = bot.items({ lore: /keys owned/gi });
    expect([query.has(), query.has(), query.has()]).toEqual([true, true, true]);
  });
});

describe('bot.transfer', () => {
  const run = async (exclude: unknown) => {
    const bot = createBot({ 9: key, 10: apple, 11: clock });
    injectTransfer(bot);
    bot.transfer.addMode('drop', {
      tasks: [
        {
          name: 'drop',
          run: ({ state }: any) => {
            for (const item of state.items.all()) bot.inventory.slots[item.slot] = null;
          },
        },
      ],
    });
    return bot.transfer('drop', { exclude });
  };

  it('excludes a mixed list of filters, including plugin RegExps', async () => {
    const result = await run(fromPlugin("[{ type: 'clock' }, /vote/i]"));
    expect(result).toEqual({
      completed: true,
      count: 1,
      items: [{ name: 'golden_apple', displayName: 'Golden Apple', count: 1 }],
    });
  });
});

describe('transfer config', () => {
  it('keeps RegExp overrides from a plugin and merges plugin objects', () => {
    const config = cloneConfig();
    mergeConfig(config, fromPlugin("{ gift: { keysOwnedLore: /sleutels:\\s*(\\d+)/i } }"));
    expect(config.gift.keysOwnedLore.exec('sleutels: 7')?.[1]).toBe('7');
    expect(config.gift.command).toBe('/gift {username}');
  });
});

function createTickBot() {
  const bot = Object.assign(new EventEmitter(), {
    version: '1.20.4',
    registry: { blocksByName: {} },
    loadPlugin: jest.fn(),
    waitForTicks: (_ticks: number): Promise<void> => Promise.resolve(),
  });
  injectBotHelpers(bot);
  return bot;
}

it('resolves waitForTicks on physics ticks and falls back after 500 ms per tick if ticks stop', async () => {
  jest.useFakeTimers({ now: 0 });
  try {
    const bot = createTickBot();
    const normal = bot.waitForTicks(2).then(() => Date.now());
    setTimeout(() => bot.emit('physicsTick'), 20);
    setTimeout(() => bot.emit('physicsTick'), 300);
    await jest.runAllTimersAsync();
    await expect(normal).resolves.toBe(300);
    expect(bot.listenerCount('physicsTick')).toBe(0);

    const stalled = bot.waitForTicks(2).then(() => Date.now());
    setTimeout(() => bot.emit('physicsTick'), 20);
    await jest.runAllTimersAsync();
    await expect(stalled).resolves.toBe(1300);
    expect(bot.listenerCount('physicsTick')).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

it('deposits gift items at 500 ms intervals without physics ticks', async () => {
  jest.useFakeTimers({ now: 0 });
  try {
    const bot = Object.assign(createTickBot(), {
      currentWindow: {
        title: 'Select Items To Send',
        inventoryStart: 18,
        inventoryEnd: 21,
        slots: [...Array(17).fill(null), clock, apple, apple, apple],
      },
      transfer: { config: cloneConfig() },
    });
    const clickTimes: number[] = [];
    const clickWindow = jest.fn(async (slot: number) => {
      clickTimes.push(Date.now());
      bot.currentWindow.slots[slot - 18] = bot.currentWindow.slots[slot];
      bot.currentWindow.slots[slot] = null;
    });
    const deposit = createGiftBehaviour().find(({ name }: { name: string }) => name === 'Depositing items');
    const done = deposit.run({
      bot: Object.assign(bot, { clickWindow }),
      state: { itemFilter: (item: typeof apple) => item.name === apple.name },
    });

    await jest.runAllTimersAsync();
    await done;
    expect(clickTimes).toEqual([0, 500, 1000]);
    expect(clickWindow.mock.calls.map(([slot]) => slot)).toEqual([18, 19, 20]);
    expect(Date.now()).toBe(1500);
  } finally {
    jest.useRealTimers();
  }
});
