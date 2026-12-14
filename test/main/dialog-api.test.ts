import { EventEmitter } from 'events';
import { attachDialogApi } from '../../src/main/src/workers/bot/dialogApi';
import itemInfo from '../../src/main/src/workers/bot/extensions/itemInfo';

const registry = require('prismarine-registry')('1.21.11');
const windows = require('prismarine-windows')(registry);

// A pack menu tile: a 32 pixel glyph, a space back to its start, then the label drawn on it
const prompt = {
  kind: 'dialog',
  title: 'Kits',
  titleRuns: [{ text: 'Kits' }],
  body: [
    {
      text: 'Keys Info',
      width: 200,
      runs: [
        { text: '\uE001', font: 'dialogs:ui', click: { action: 'custom', value: '0' }, hover: 'Open keys\nRare' },
        { text: '\uF802', font: 'dialogs:ui' },
        { text: 'Keys', color: '#1F1F20' },
        { text: ' Info', click: { action: 'run_command', value: '/info' } },
      ],
    },
  ],
  inputs: [],
  buttons: [{ label: 'Close', runs: [{ text: 'Close' }], width: 150, tooltip: 'Bye' }],
  columns: 1,
  canEscape: true,
  glyphs: {
    'dialogs:ui': {
      '\uE001': { t: 'p/tile.png', x: 0, y: 0, w: 16, h: 16, opaque: 16, ascent: 7, height: 32 },
      '\uF802': { advance: -33 },
    },
  },
};

function setup() {
  const bot: any = new EventEmitter();
  bot.registry = registry;
  bot.inventory = windows.createWindow(0, 'minecraft:inventory', 'Inventory');
  bot.currentWindow = null;
  bot.chat = jest.fn();
  bot.clickWindow = jest.fn();
  bot.closeWindow = jest.fn();
  const actions = { dialogAction: jest.fn(), promptClick: jest.fn(), closePrompt: jest.fn() };
  const api = attachDialogApi(bot, actions);
  return { bot, actions, api };
}

describe('dialog api', () => {
  test('names clickable parts after the text drawn on them', () => {
    const { bot, api } = setup();
    const opened = jest.fn();
    bot.on('dialogOpen', opened);
    api.update(prompt);

    expect(opened).toHaveBeenCalledWith(bot.dialog);
    expect(bot.dialog.title).toBe('Kits');
    expect(bot.dialog.elements).toEqual([
      { label: 'Keys', lore: ['Open keys', 'Rare'], slot: 0 },
      { label: 'Info', lore: [], slot: 1 },
      { label: 'Close', lore: ['Bye'], slot: 2, button: 0 },
    ]);
  });

  test('is a window that container code can read and click', async () => {
    const { bot, actions, api } = setup();
    const windowOpen = jest.fn();
    bot.on('windowOpen', windowOpen);
    api.update(prompt);

    const window = bot.currentWindow;
    expect(windowOpen).toHaveBeenCalledWith(window);
    expect(window.inventoryStart).toBe(9);
    expect(itemInfo.name(window.slots[0])).toBe('Keys');
    expect(itemInfo.lore(window.slots[0])).toBe('Open keys\nRare');

    const click = bot.clickWindow(0, 0, 0);
    api.update({ ...prompt, title: 'Keys' }); // The server answers with the next menu
    await click;
    expect(actions.promptClick).toHaveBeenCalledWith(0);
    expect(bot.dialog.title).toBe('Keys');

    await bot.dialog.click('info', { timeout: 1 });
    expect(bot.chat).toHaveBeenCalledWith('/info');
    await bot.dialog.click(/close/i, { values: { a: 1 }, timeout: 1 });
    expect(actions.dialogAction).toHaveBeenCalledWith({ button: 0, values: { a: 1 } });
  });

  test('closing clears the window and leaves a real container alone', () => {
    const { bot, api } = setup();
    const closed = jest.fn();
    bot.on('windowClose', closed);
    api.update(prompt);
    const window = bot.currentWindow;
    api.update(null);
    expect(bot.dialog).toBeNull();
    expect(bot.currentWindow).toBeNull();
    expect(closed).toHaveBeenCalledWith(window);

    const chest = windows.createWindow(1, 'minecraft:generic_9x3', 'Chest');
    bot.currentWindow = chest;
    api.update(prompt);
    expect(bot.dialog).not.toBeNull();
    expect(bot.currentWindow).toBe(chest);
  });
});
