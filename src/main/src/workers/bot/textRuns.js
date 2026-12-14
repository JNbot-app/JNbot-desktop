// Flattens a text component into styled runs that keep what ANSI loses: the font, shadow
// colour and every click event. Resource pack UIs (custom glyphs, negative spaces) need
// these to be drawn like the game does.
const { getHover } = require('./extensions/chatParts');

const COLORS = {
  black: '#000000', dark_blue: '#0000AA', dark_green: '#00AA00', dark_aqua: '#00AAAA',
  dark_red: '#AA0000', dark_purple: '#AA00AA', gold: '#FFAA00', gray: '#AAAAAA',
  dark_gray: '#555555', blue: '#5555FF', green: '#55FF55', aqua: '#55FFFF',
  red: '#FF5555', light_purple: '#FF55FF', yellow: '#FFFF55', white: '#FFFFFF',
};
const CODE_COLORS = Object.values(COLORS); // §0-§f
const CODE_FORMATS = { k: 'obfuscated', l: 'bold', m: 'strikethrough', n: 'underlined', o: 'italic' };
const FORMATS = ['bold', 'italic', 'underlined', 'strikethrough', 'obfuscated'];
// Default key of each keybind, as shown by a fresh client
const KEYS = {
  'key.forward': 'W', 'key.left': 'A', 'key.back': 'S', 'key.right': 'D', 'key.jump': 'Space',
  'key.sneak': 'Left Shift', 'key.sprint': 'Left Control', 'key.inventory': 'E',
  'key.swapOffhand': 'F', 'key.drop': 'Q', 'key.use': 'Right Button', 'key.attack': 'Left Button',
  'key.pickItem': 'Middle Button', 'key.chat': 'T', 'key.playerlist': 'Tab', 'key.command': '/',
  'key.socialInteractions': 'P', 'key.screenshot': 'F2', 'key.togglePerspective': 'F5',
  'key.smoothCamera': 'Not Bound', 'key.fullscreen': 'F11', 'key.spectatorOutlines': 'Not Bound',
  'key.advancements': 'L', 'key.saveToolbarActivator': 'C', 'key.loadToolbarActivator': 'X',
  'key.quickActions': 'G',
  ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`key.hotbar.${i + 1}`, String(i + 1)])),
};
// Click actions the UI handles itself; the rest run in the worker by index
const CLIENT_CLICKS = new Set(['open_url', 'copy_to_clipboard', 'suggest_command', 'run_command', 'change_page']);
const MAX_DEPTH = 32;
const STYLE_KEYS = ['font', 'color', 'shadow', ...FORMATS];

const flag = (value) => (value == null ? undefined : value === true || value === 1 || value === '1b' || value === 'true');
const fontId = (id) => (String(id).includes(':') ? String(id) : `minecraft:${id}`);

function toColor(value) {
  if (typeof value !== 'string') return undefined;
  return COLORS[value] ?? (/^#[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : undefined);
}

/** ARGB int or [r, g, b, a] floats; null hides the shadow. */
function toShadow(value) {
  let argb;
  if (Array.isArray(value)) {
    const [r, g, b, a = 1] = value.map((v) => Math.round(Number(v) * 255));
    argb = [a, r, g, b];
  } else if (typeof value === 'number') {
    argb = [(value >>> 24) & 255, (value >> 16) & 255, (value >> 8) & 255, value & 255];
  } else return undefined;
  if (!argb[0]) return null;
  return `rgba(${argb[1]}, ${argb[2]}, ${argb[3]}, ${Math.round((argb[0] / 255) * 100) / 100})`;
}

/**
 * @param component text component (JSON or simplified NBT)
 * @param {{ ChatMessage: any, language?: Record<string, string>, onClick: (event: object) => number }} options
 *   onClick registers a click event the worker runs (custom, show_dialog) and returns its index
 */
function toRuns(component, { ChatMessage, language = {}, onClick }) {
  const runs = [];

  function push(text, style) {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && STYLE_KEYS.every((k) => last[k] === style[k]) && last.click === style.click && last.hover === style.hover) {
      last.text += text;
      return;
    }
    const run = { text };
    for (const key of [...STYLE_KEYS, 'click', 'hover']) if (style[key] !== undefined) run[key] = style[key];
    runs.push(run);
  }

  // Legacy § codes inside text still format it
  function pushText(text, style) {
    if (!text.includes('§')) return push(text, style);
    let current = style;
    for (const [i, part] of text.split(/§(.)/s).entries()) {
      if (i % 2 === 0) push(part, current);
      else {
        const code = part.toLowerCase();
        const color = CODE_COLORS[parseInt(code, 16)];
        if (color) current = { ...style, color, ...Object.fromEntries(FORMATS.map((f) => [f, undefined])) };
        else if (code === 'r') current = style;
        else if (CODE_FORMATS[code]) current = { ...current, [CODE_FORMATS[code]]: true };
      }
    }
  }

  function click(json) {
    const event = json.click_event ?? json.clickEvent;
    const action = String(event?.action ?? '');
    if (!action) return undefined;
    if (CLIENT_CLICKS.has(action)) {
      const value = event.value ?? event.command ?? event.url ?? event.page;
      return value == null ? undefined : { action, value: String(value) };
    }
    if (action === 'custom' || action === 'show_dialog') return { action: 'custom', value: String(onClick(event)) };
    return undefined;
  }

  function hover(json) {
    if (!json.hover_event && !json.hoverEvent) return undefined;
    return ChatMessage ? getHover(ChatMessage, json) : undefined;
  }

  function translate(json, style, depth) {
    const format = language[json.translate] ?? json.fallback ?? json.translate;
    const args = Array.isArray(json.with) ? json.with : [];
    let next = 0;
    let last = 0;
    for (const match of String(format).matchAll(/%(?:(\d+)\$)?([sd%])/g)) {
      pushText(format.slice(last, match.index), style);
      last = match.index + match[0].length;
      if (match[2] === '%') push('%', style);
      else walk(args[match[1] ? Number(match[1]) - 1 : next++] ?? '', style, depth + 1);
    }
    pushText(format.slice(last), style);
  }

  function walk(node, parent, depth) {
    if (node == null || depth > MAX_DEPTH) return;
    if (typeof node !== 'object') return pushText(String(node), parent);
    if (Array.isArray(node)) {
      // The first entry is the parent of the rest
      const [first, ...rest] = node;
      return walk(typeof first === 'object' && first !== null && !Array.isArray(first) ? { ...first, extra: [...(first.extra ?? []), ...rest] } : { text: first ?? '', extra: rest }, parent, depth);
    }

    const style = { ...parent };
    if (node.font != null) style.font = fontId(node.font);
    const color = toColor(node.color);
    if (color) style.color = color;
    const shadow = toShadow(node.shadow_color);
    if (shadow !== undefined) style.shadow = shadow;
    for (const key of FORMATS) {
      const value = flag(node[key]);
      if (value !== undefined) style[key] = value || undefined;
    }
    style.click = click(node) ?? parent.click;
    style.hover = hover(node) ?? parent.hover;

    if (node.text != null || node[''] != null) pushText(String(node.text ?? node['']), style);
    else if (node.translate != null) translate(node, style, depth);
    else if (node.keybind != null) push(KEYS[node.keybind] ?? language[node.keybind] ?? node.keybind, style);
    else if (node.selector != null) push(String(node.selector), style);
    for (const child of Array.isArray(node.extra) ? node.extra : []) walk(child, style, depth + 1);
  }

  walk(component, {}, 0);
  return runs;
}

module.exports = { toRuns };
