import { EventEmitter } from 'events';

jest.mock('axios', () => ({ get: jest.fn(async () => ({ status: 404 })) }));
jest.mock('../../src/main/src/workers/bot/pathFinderPlugin', () => jest.fn());
jest.mock('../../src/main/src/workers/compiler/scriptActions', () => jest.fn());
jest.mock('../../src/main/src/workers/bot/extensions/nbtParser', () => ({
  getItemText: (item: { displayName: string }) => ({ name: item.displayName, lore: '' }),
  toAnsi: (text: string) => text,
}));
jest.mock('../../src/main/src/workers/bot/extensions/runBotCode', () => jest.fn());
jest.mock('../../src/main/src/workers/lib/workerScript', () => ({
  __esModule: true,
  default: { onMessage: () => () => {}, onceMessage: () => () => {} },
}));
jest.mock('../../src/main/src/workers/bot/automation', () => ({
  startBotAutomation: jest.fn(),
  controlBotAutomation: jest.fn(),
  stopBotAutomation: jest.fn(),
}));
jest.mock('../../src/main/src/workers/bot/plugin/RecipeActions', () => ({
  getRecipeActionHandler: jest.fn(),
}));

const inject = require('../../src/main/src/workers/bot/botActions');

function createBot(triggers: unknown[] = []) {
  global.settings = { triggers } as any;
  const bot = new EventEmitter() as any;
  bot.username = 'Tester';
  bot.registry = require('prismarine-registry')('1.21.4');
  bot._client = new EventEmitter();
  bot.inventory = Object.assign(new EventEmitter(), {
    type: 'minecraft:inventory',
    inventoryStart: 9,
    slots: Array(46).fill(null),
    selectedItem: null,
  });
  bot.currentWindow = null;
  bot.quickBarSlot = 0;
  bot.getWindowTitle = () => 'Inventory';
  bot.openInventory = jest.fn();
  bot.closeInventory = jest.fn();
  bot.messenger = {
    hasSubscribers: (channel: string) => channel === 'inventory',
    publish: jest.fn(),
    onSubscription: () => () => {},
    onAdditionalSubscription: () => () => {},
    onUnsubscription: () => () => {},
  };
  inject(bot);
  return bot;
}

const item = { name: 'stone', displayName: 'Stone', count: 1 };
/** Inventory snapshots are published once per burst, after the current I/O callbacks. */
const flushPublish = () => new Promise((resolve) => setImmediate(resolve));

describe('inventory held item', () => {
  it('keeps the inventory open while a crafting slot contains an item', async () => {
    const bot = createBot();
    bot.inventory.selectedItem = item;
    bot.clickWindow = jest.fn(async () => {
      bot.inventory.slots[1] = item;
      bot.inventory.selectedItem = null;
    });

    await bot.actions.inventoryClick({ slot: 1 });
    await flushPublish();

    expect(bot.closeInventory).not.toHaveBeenCalled();
    expect(bot.messenger.publish).toHaveBeenCalledWith(
      'inventory',
      expect.objectContaining({ selectedItem: null }),
    );

    bot.actions.closeWindow();
    expect(bot.closeInventory).toHaveBeenCalledTimes(1);
  });

  it('clears the held item when gamemode changes or a window closes', async () => {
    const bot = createBot();
    bot.inventory.selectedItem = item;
    bot.currentWindow = { ...bot.inventory, selectedItem: item };

    bot.emit('gamemodeChanged', 'creative');
    await flushPublish();
    expect(bot.inventory.selectedItem).toBeNull();
    expect(bot.currentWindow.selectedItem).toBeNull();

    const window = { selectedItem: item };
    bot.inventory.selectedItem = item;
    bot.emit('windowClose', window);
    await flushPublish();
    expect(window.selectedItem).toBeNull();
    expect(bot.inventory.selectedItem).toBeNull();
    expect(bot.messenger.publish).toHaveBeenLastCalledWith(
      'inventory',
      expect.objectContaining({ selectedItem: null }),
    );
  });
});

describe('inventory publishing', () => {
  it('publishes one snapshot for a burst of window slot updates', async () => {
    const bot = createBot();
    const window = Object.assign(new EventEmitter(), {
      type: 'minecraft:generic_9x6',
      inventoryStart: 54,
      slots: Array(90).fill(null),
      selectedItem: null,
    });
    bot.currentWindow = window;

    bot.emit('windowOpen', window);
    // window_items updates every slot, then the server sends set_slot bursts
    for (let i = 0; i < 300; i++) {
      window.slots[i % 90] = item;
      window.emit('updateSlot', i % 90, null, item);
    }
    bot.inventory.emit('updateSlot', 36, null, item);
    expect(bot.messenger.publish).not.toHaveBeenCalled();

    await flushPublish();
    expect(bot.messenger.publish).toHaveBeenCalledTimes(1);
    expect(bot.messenger.publish.mock.calls[0][1].items.filter(Boolean)).toHaveLength(90);

    window.emit('updateSlot', 0, item, null);
    await flushPublish();
    expect(bot.messenger.publish).toHaveBeenCalledTimes(2);
  });
});
