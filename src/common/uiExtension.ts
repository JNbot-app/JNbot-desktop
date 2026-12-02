/**
 * Wire contract for Profile UI extensions, shared by the main process, the
 * desktop renderer and the mobile app.
 *
 * An extension runs in a sandbox on the backend and renders a tree of
 * `UiNode`s built from a fixed component catalog. Clients only ever receive
 * that plain-JSON tree and draw it with their own native components, so an
 * extension can never inject markup, styles or scripts into the app. Event
 * handlers travel as `{ $h: id }` references; the client sends the id back
 * and the handler runs in the sandbox.
 */

import type { PluginOptionSchema } from './types/pluginOptions';

/** Places in the app an extension can render into. */
export const UI_SURFACES = ['player', 'dashboard', 'bot', 'page'] as const;
export type UiSurface = (typeof UI_SURFACES)[number];

export type UiPlatform = 'desktop' | 'mobile';

/** Every component an extension can render. Unknown names are dropped. */
export const UI_COMPONENTS = [
  // Layout
  'Stack', 'Grid', 'Card', 'Tabs', 'Collapse', 'Divider',
  // Display
  'Text', 'Title', 'McText', 'Stat', 'Tag', 'Alert', 'Progress', 'Details', 'Table', 'List',
  'Chart', 'Image', 'Icon', 'McItem', 'PlayerHead', 'PlayerSkin', 'PlayerName',
  'Empty', 'Loading', 'Tooltip',
  // Input
  'Button', 'Link', 'Input', 'NumberInput', 'Slider', 'Select', 'Switch', 'Segmented',
] as const;
export type UiComponent = (typeof UI_COMPONENTS)[number];

/** Named colors. Clients map them onto their theme, so they work in dark and light mode. */
export const UI_TONES = [
  'success', 'warning', 'danger', 'info',
  'blue', 'green', 'red', 'gold', 'orange', 'purple', 'cyan', 'magenta', 'gray',
] as const;
export type UiTone = (typeof UI_TONES)[number];

export const UI_ICONS = [
  'trophy', 'star', 'crown', 'fire', 'bolt', 'heart', 'clock', 'calendar',
  'money', 'gem', 'sword', 'shield', 'user', 'team', 'chart', 'rise', 'fall',
  'check', 'close', 'warning', 'info', 'reload', 'play', 'stop', 'settings',
  'link', 'copy', 'search', 'home', 'global', 'message', 'gift', 'lock', 'key',
] as const;
export type UiIcon = (typeof UI_ICONS)[number];

/** A handler reference: the id the client sends back in `UI_EXT_EVENT`. */
export interface UiHandler {
  $h: string;
}
/** An element passed as a prop value (a Card `extra`, a Table cell, a Tab's content). */
export interface UiElementProp {
  $el: UiNode;
}

export type UiPropValue =
  | string
  | number
  | boolean
  | null
  | UiHandler
  | UiElementProp
  | UiPropValue[]
  | { [key: string]: UiPropValue };

export interface UiElement {
  /** Component name. */
  t: UiComponent;
  /** Stable key within its parent. */
  k?: string;
  p?: Record<string, UiPropValue>;
  c?: UiNode[];
}
export type UiNode = UiElement | string;

export const UI_LIMITS = {
  maxNodes: 4000,
  maxDepth: 48,
  maxString: 4000,
  maxTreeBytes: 768 * 1024,
} as const;

// ---- Messages ---------------------------------------------------------------

/** Backend → client: a new tree (or a render error) for one mounted surface. */
export const UI_EXT_RENDER_EVENT = 'ui-ext:render';
export interface UiRenderMessage {
  mountId: string;
  tree?: UiNode | null;
  error?: string;
}

/** Backend → client: something the extension asked the app to do. */
export const UI_EXT_HOST_EVENT = 'ui-ext:host';
export type UiHostRequest =
  | { mountId: string; action: 'openPlayer'; username: string }
  | { mountId: string; action: 'openOptions'; pluginId: string; name: string; config: PluginOptionSchema }
  | { mountId: string; action: 'openUrl'; url: string }
  | { mountId: string; action: 'copy'; text: string }
  | { mountId: string; action: 'notify'; message: string; tone?: 'success' | 'info' | 'warning' | 'error' };

/** Backend → client: console output of a preview mount. */
export const UI_EXT_LOG_EVENT = 'ui-ext:log';
export interface UiLogMessage {
  mountId: string;
  level: 'log' | 'info' | 'warn' | 'error';
  text: string;
}

/** Unsaved editor code, rendered for the code editor's preview tab. */
export interface UiPreviewSource {
  code: string;
  language: 'js' | 'ts';
  /** Option schema + values of the plugin being edited. */
  pluginId: string;
}

export interface UiMountRequest {
  /** Client-chosen id, unique per client. */
  mountId: string;
  profileKey: string;
  /** The extension to show; ignored for a preview. */
  pluginId?: string;
  surface: UiSurface;
  props?: Record<string, unknown>;
  platform: UiPlatform;
  preview?: UiPreviewSource;
}

export type UiMountResult =
  | { ok: true }
  | { ok: false; reason: 'none' }
  | { ok: false; reason: 'error'; error: string };

export interface UiEventRequest {
  mountId: string;
  handler: string;
  args?: unknown[];
}

/** One extension shown on a profile. */
export interface UiExtensionInfo {
  pluginId: string;
  /** The extension's `title`, else its plugin name: the dashboard section and bot tab label. */
  title: string;
  surfaces: UiSurface[];
  /** The extension's option schema, when it has options. */
  config?: PluginOptionSchema;
}

/** Answer of `UI_EXT_SURFACES`: the profile's extensions that started, in display order. */
export interface UiSurfacesResult {
  extensions: UiExtensionInfo[];
}

/** Per-profile plugin state; `extension` turns a UI extension on or off for that profile. */
export type UiPluginData = Record<string, { extension?: boolean } | undefined> | undefined;

/**
 * The UI extensions a profile shows, in order: the profile's own ones unless
 * the user turned them off, then library extensions the user turned on.
 * Library extensions are off by default as most are made for one profile.
 */
export function enabledExtensions<S extends { pluginId: string }>(
  own: S[] | undefined,
  library: { pluginId: string; scriptType?: string }[],
  pluginData: UiPluginData,
  disallowed: string[] = [],
): { pluginId: string; script?: S }[] {
  const list: { pluginId: string; script?: S }[] = [];
  const seen = new Set(disallowed);
  for (const script of own ?? [])
    if (!seen.has(script.pluginId) && pluginData?.[script.pluginId]?.extension !== false) {
      seen.add(script.pluginId);
      list.push({ pluginId: script.pluginId, script });
    }
  for (const plugin of library)
    if (plugin.scriptType === 'profileUi' && !seen.has(plugin.pluginId) && pluginData?.[plugin.pluginId]?.extension) {
      seen.add(plugin.pluginId);
      list.push({ pluginId: plugin.pluginId });
    }
  return list;
}

/** Bot events an extension can listen to with `useBotEvent`. */
export const UI_BOT_EVENTS = ['chat', 'spawn', 'death', 'kicked', 'disconnect', 'window', 'gamemode'] as const;
export type UiBotEvent = (typeof UI_BOT_EVENTS)[number];

/** Selective per-bot data channels an extension can subscribe to with `useBotData`. */
export const UI_BOT_CHANNELS = ['info', 'inventory', 'chat'] as const;
export type UiBotChannel = (typeof UI_BOT_CHANNELS)[number];

// ---- Validation -------------------------------------------------------------

const COMPONENTS = new Set<string>(UI_COMPONENTS);
/** Props that load or open a web address. */
const URL_PROPS: Partial<Record<UiComponent, string>> = { Image: 'src', Link: 'href' };

/**
 * Validate a tree coming out of the sandbox before it reaches any client.
 * Throws when the tree is too big; drops anything that is not plain data.
 * Clients still pick each component's props explicitly, so this only has to
 * guarantee shape and size. `allowUrl` returns the URL to keep for a web link
 * or image, or null to drop it (it could otherwise leak data to any site).
 */
export function sanitizeUiTree(raw: unknown, allowUrl?: (url: string) => string | null): UiNode | null {
  let nodes = 0;
  const node = (value: unknown, depth: number): UiNode | null => {
    if (typeof value === 'string') return clamp(value);
    if (typeof value === 'number') return String(value);
    if (!isObject(value) || typeof value.t !== 'string' || !COMPONENTS.has(value.t))
      return null;
    if (++nodes > UI_LIMITS.maxNodes) throw new Error(`The UI has more than ${UI_LIMITS.maxNodes} elements.`);
    if (depth > UI_LIMITS.maxDepth) throw new Error(`The UI is nested more than ${UI_LIMITS.maxDepth} levels deep.`);
    const element: UiElement = { t: value.t as UiComponent };
    if (typeof value.k === 'string') element.k = clamp(value.k);
    if (isObject(value.p)) {
      const props: Record<string, UiPropValue> = {};
      for (const [key, prop] of Object.entries(value.p)) {
        const clean = propValue(prop, depth + 1);
        if (clean !== undefined) props[key] = clean;
      }
      const urlProp = URL_PROPS[element.t];
      const url = urlProp && props[urlProp];
      if (allowUrl && isHttpUrl(url)) {
        const safe = allowUrl(url);
        if (safe) props[urlProp!] = safe;
        else delete props[urlProp!];
      }
      element.p = props;
    }
    if (Array.isArray(value.c)) {
      element.c = value.c
        .map((child) => node(child, depth + 1))
        .filter((child): child is UiNode => child !== null);
    }
    return element;
  };
  const propValue = (value: unknown, depth: number): UiPropValue | undefined => {
    if (depth > UI_LIMITS.maxDepth) throw new Error(`The UI is nested more than ${UI_LIMITS.maxDepth} levels deep.`);
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string') return clamp(value);
    if (Array.isArray(value)) {
      return value
        .map((item) => propValue(item, depth + 1))
        .filter((item): item is UiPropValue => item !== undefined);
    }
    if (!isObject(value)) return undefined;
    if (typeof value.$h === 'string') return { $h: value.$h };
    if ('$el' in value) {
      const child = node(value.$el, depth + 1);
      return child === null ? undefined : { $el: child };
    }
    const out: Record<string, UiPropValue> = {};
    for (const [key, item] of Object.entries(value)) {
      const clean = propValue(item, depth + 1);
      if (clean !== undefined) out[key] = clean;
    }
    return out;
  };
  return node(raw, 0);
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const clamp = (value: string) =>
  value.length > UI_LIMITS.maxString ? value.slice(0, UI_LIMITS.maxString) : value;

// ---- Helpers shared by the clients ------------------------------------------

/** Accepts `#rgb`/`#rrggbb` only, so a color prop can never smuggle CSS. */
export const isHexColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);

/** Accepts http(s) and image data URLs only. */
export const isSafeImageUrl = (value: unknown): value is string =>
  typeof value === 'string' &&
  (/^https?:\/\//i.test(value) || /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(value));

export const isHttpUrl = (value: unknown): value is string =>
  typeof value === 'string' && /^https?:\/\//i.test(value);

export const playerHeadUrl = (name: string, size = 64) =>
  `https://crafthead.net/avatar/${encodeURIComponent(name)}/${size}`;

export const playerSkinUrl = (name: string) =>
  `https://crafthead.net/armor/body/${encodeURIComponent(name)}`;

/** Read a handler id from a prop value. */
export const handlerId = (value: unknown): string | undefined =>
  isObject(value) && typeof value.$h === 'string' ? value.$h : undefined;

/** Read an element prop. */
export const elementProp = (value: unknown): UiNode | undefined =>
  isObject(value) && '$el' in value ? (value.$el as UiNode) : undefined;

export interface McTextSpan {
  text: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
}

const MC_COLORS: Record<string, string> = {
  '0': '#000000', '1': '#0000AA', '2': '#00AA00', '3': '#00AAAA',
  '4': '#AA0000', '5': '#AA00AA', '6': '#FFAA00', '7': '#AAAAAA',
  '8': '#555555', '9': '#5555FF', a: '#55FF55', b: '#55FFFF',
  c: '#FF5555', d: '#FF55FF', e: '#FFFF55', f: '#FFFFFF',
};

/** Split Minecraft `§`/`&` formatting codes (incl. `&#rrggbb`) into styled spans. */
export function parseMcText(input: string): McTextSpan[] {
  const spans: McTextSpan[] = [];
  let style: Omit<McTextSpan, 'text'> = {};
  let text = '';
  const flush = () => {
    if (text) spans.push({ text, ...style });
    text = '';
  };
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if ((char === '§' || char === '&') && i + 1 < input.length) {
      const hex = input.slice(i + 1, i + 8);
      if (/^#[0-9a-f]{6}$/i.test(hex)) {
        flush();
        style = { color: hex };
        i += 7;
        continue;
      }
      const code = input[i + 1].toLowerCase();
      const color = MC_COLORS[code];
      const format = { l: 'bold', o: 'italic', n: 'underline', m: 'strike' }[code];
      if (color || format || code === 'r' || code === 'k') {
        flush();
        if (color) style = { color };
        else if (code === 'r') style = {};
        else if (format) style = { ...style, [format]: true };
        i += 1;
        continue;
      }
    }
    text += char;
  }
  flush();
  return spans;
}
