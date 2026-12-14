// Plugin API for server dialogs (1.21.6+): `bot.dialog`, `bot.openDialog` and the
// `dialogOpen`/`dialogClose` events. An open dialog is also exposed as a window
// (`bot.currentWindow`) whose slots are its clickable parts, named after the text drawn on
// them, so plugins written for container menus (`bot.items`, `bot.clickWindow`,
// `bot.openWindow`) keep working when a server moves its menus to dialogs.
const nbt = require('prismarine-nbt');
const { layoutText, lineLeft, plainText, LINE_HEIGHT } = require('../../../../common/mcText');

const CLICK_TIMEOUT = 3000;
const OPEN_TIMEOUT = 5000;
const ANSI = /\x1b\[[0-9;]*m/g; // eslint-disable-line no-control-regex

const clean = (text) => plainText(String(text ?? '').replace(ANSI, '')).replace(/\s+/g, ' ').trim();
const cleanLines = (text) =>
  plainText(String(text ?? '').replace(ANSI, ''))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** Rectangles (in GUI pixels) of the parts of one dialog text, from the game's own layout. */
function pieceBoxes(runs, glyphs, width) {
  const boxes = [];
  layoutText(runs, glyphs, width).forEach((line, row) => {
    const left = lineLeft(width, line.width);
    for (const piece of line.pieces) {
      const { ascent, height } = piece.kind === 'text' ? piece : piece.glyph;
      const top = row * LINE_HEIGHT + 7 - ascent;
      boxes.push({
        piece,
        x: left + piece.x,
        y: top,
        w: Math.max(piece.width, 1),
        h: height,
      });
    }
  });
  return boxes;
}

const contains = (box, x, y) => x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;

/**
 * Clickable parts of a dialog text. Pack menus draw a label on top of a clickable tile, so
 * each part is named after the text inside its area (smallest area wins), then its hover.
 */
function textElements(runs, glyphs, width) {
  const groups = new Map(); // click value -> { click, hover, box, texts }
  const texts = [];
  for (const box of pieceBoxes(runs, glyphs, width)) {
    const { run } = box.piece;
    if (box.piece.kind === 'text' && clean(box.piece.text)) texts.push(box);
    const click = run.click;
    if (!click || (click.action !== 'custom' && click.action !== 'run_command')) continue;
    const key = `${click.action}:${click.value}`;
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { click, hover: run.hover, box: { ...box }, texts: [] });
      continue;
    }
    group.hover ??= run.hover;
    const b = group.box;
    const right = Math.max(b.x + b.w, box.x + box.w);
    const bottom = Math.max(b.y + b.h, box.y + box.h);
    b.x = Math.min(b.x, box.x);
    b.y = Math.min(b.y, box.y);
    b.w = right - b.x;
    b.h = bottom - b.y;
  }

  const area = (group) => group.box.w * group.box.h;
  for (const text of texts) {
    const x = text.x + text.w / 2;
    const y = text.y + text.h / 2;
    let best = null;
    for (const group of groups.values())
      if (contains(group.box, x, y) && (!best || area(group) < area(best))) best = group;
    best?.texts.push(text);
  }

  return [...groups.values()]
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)
    .map((group) => {
      const parts = group.texts.sort((a, b) => a.y - b.y || a.x - b.x);
      let label = '';
      parts.forEach((part, i) => {
        const previous = parts[i - 1];
        const gap = previous && (part.y !== previous.y || part.x - (previous.x + previous.w) > 1);
        label += (gap ? ' ' : '') + part.piece.text;
      });
      const lore = cleanLines(group.hover);
      return { label: clean(label) || lore[0] || '', lore, click: group.click };
    });
}

/** The clickable parts of an open dialog prompt: text clicks of the body, then its buttons. */
function dialogElements(prompt) {
  const elements = prompt.body.flatMap((body) =>
    body.runs ? textElements(body.runs, prompt.glyphs, body.width) : [],
  );
  prompt.buttons.forEach((button, index) =>
    elements.push({
      label: clean(button.runs.map((run) => run.text).join('')) || clean(button.label),
      lore: cleanLines(button.tooltip),
      button: index,
    }),
  );
  return elements;
}

function matcher(query) {
  if (typeof query === 'function') return query;
  if (query instanceof RegExp) return (el) => query.test(el.label) || el.lore.some((l) => query.test(l));
  const text = String(query).toLowerCase();
  return (el) => el.label.toLowerCase().includes(text);
}

/**
 * @param {import('mineflayer').Bot} bot
 * @param {{ dialogAction(data: { button: number, values?: object }): void, promptClick(index: number): void, closePrompt(): void }} actions
 */
function attachDialogApi(bot, actions) {
  const windows = require('prismarine-windows')(bot.registry);
  const Item = require('prismarine-item')(bot.registry);
  const paper = bot.registry.itemsByName.paper.id;
  let window = null; // Virtual window of the open dialog

  class Dialog {
    constructor(prompt) {
      this.title = clean(prompt.title);
      this.body = prompt.body
        .map((body) => clean(typeof body.text === 'string' ? body.text : body.text?.message))
        .filter(Boolean)
        .join('\n');
      this.inputs = prompt.inputs.map(({ key, type, label }) => ({ key, type, label: clean(label) }));
      /** @type {{ label: string, lore: string[], slot: number }[]} */
      this.elements = dialogElements(prompt).map((el, slot) => {
        Object.defineProperty(el, 'click', { value: el.click, enumerable: false });
        return Object.assign(el, { slot });
      });
    }

    get open() {
      return bot.dialog === this;
    }

    find(query) {
      if (typeof query === 'number') return this.elements[query];
      if (query && typeof query === 'object' && 'slot' in query) return this.elements[query.slot];
      return this.elements.find(matcher(query));
    }

    /** Clicks a part; resolves with the dialog open afterwards (null when closed). */
    async click(query, { values = {}, timeout = CLICK_TIMEOUT } = {}) {
      const el = this.find(query);
      if (!el) throw new Error(`No dialog element matches ${String(query)}`);
      if (!this.open) throw new Error('The dialog is no longer open');
      const next = nextChange(timeout);
      if (el.button !== undefined) actions.dialogAction({ button: el.button, values });
      else if (el.click.action === 'run_command') bot.chat(`/${el.click.value.replace(/^\//, '')}`);
      else actions.promptClick(Number(el.click.value));
      await next;
      return bot.dialog;
    }

    close() {
      if (this.open) actions.closePrompt();
    }
  }

  /** Resolves on the next dialog change, or after `timeout` ms. */
  function nextChange(timeout) {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        bot.removeListener('dialogOpen', done);
        bot.removeListener('dialogClose', done);
        resolve();
      };
      const timer = setTimeout(done, timeout);
      bot.on('dialogOpen', done);
      bot.on('dialogClose', done);
    });
  }

  function toItem(el, slot) {
    const item = new Item(paper, 1);
    item.customName = el.label;
    item.customLore = el.lore.map((line) => nbt.string(line));
    item.slot = slot;
    return item;
  }

  function mirrorInventory(slot, _old, item) {
    if (!window || slot < bot.inventory.inventoryStart || slot >= bot.inventory.inventoryEnd) return;
    window.updateSlot(slot - bot.inventory.inventoryStart + window.inventoryStart, item);
  }

  function createWindow(dialog) {
    const start = Math.max(9, Math.ceil(dialog.elements.length / 9) * 9);
    const win = new windows.Window(-1, 'jnbot:dialog', dialog.title, start + 36, { start, end: start + 35 }, -1, false);
    win.dialog = dialog;
    dialog.elements.forEach((el, slot) => (win.slots[slot] = toItem(el, slot)));
    for (let i = bot.inventory.inventoryStart; i < bot.inventory.inventoryEnd; i++) {
      const item = bot.inventory.slots[i];
      win.slots[i - bot.inventory.inventoryStart + start] = item;
    }
    return win;
  }

  bot.dialog = null;
  bot.inventory.on('updateSlot', mirrorInventory);

  // Dialog windows are clicked and closed through the dialog
  const { clickWindow, closeWindow } = bot;
  bot.clickWindow = async (slot, mouseButton, mode) => {
    const win = bot.currentWindow;
    if (!win?.dialog) return clickWindow(slot, mouseButton, mode);
    if (slot >= 0 && slot < win.dialog.elements.length) await win.dialog.click(slot);
  };
  bot.closeWindow = (win) => (win?.dialog ? win.dialog.close() : closeWindow(win));

  bot.openDialog = (command, { timeout = OPEN_TIMEOUT, check = () => true } = {}) =>
    new Promise((resolve) => {
      const done = (dialog) => {
        clearTimeout(timer);
        bot.removeListener('dialogOpen', onOpen);
        resolve(dialog);
      };
      const onOpen = (dialog) => check(dialog) && done(dialog);
      const timer = setTimeout(() => done(null), timeout);
      bot.on('dialogOpen', onOpen);
      bot.chat(command);
    });

  return {
    /** The dialog prompt changed: a new dialog (with its pack glyphs resolved) or null. */
    update(prompt) {
      const previous = window;
      if (!prompt) {
        if (!bot.dialog) return;
        bot.dialog = null;
        window = null;
        if (bot.currentWindow === previous) {
          bot.currentWindow = null;
          bot.emit('windowClose', previous);
        }
        bot.emit('dialogClose');
        return;
      }
      const dialog = new Dialog(prompt);
      bot.dialog = dialog;
      bot.emit('dialogOpen', dialog);
      // A dialog shown over a container leaves that container the current window
      if (bot.currentWindow && bot.currentWindow !== previous) return;
      window = createWindow(dialog);
      bot.currentWindow = window;
      bot.emit('windowOpen', window);
    },
    dispose() {
      bot.inventory.removeListener('updateSlot', mirrorInventory);
    },
  };
}

module.exports = { attachDialogApi, dialogElements };
