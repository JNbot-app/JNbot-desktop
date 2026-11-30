import { UI_BOT_CHANNELS, UI_BOT_EVENTS, UI_COMPONENTS, UI_SURFACES } from '../../../../common/uiExtension';

/**
 * The library a Profile UI extension runs against, evaluated inside the
 * sandbox before the extension's own code.
 *
 * It is a small React-like runtime: `h()` builds elements (JSX compiles to
 * it), function components keep hook state per tree position, and every
 * render of a mount is serialized to a plain-JSON `UiNode` tree that the host
 * validates and forwards to the client. Functions in props become `{ $h }`
 * references; the client sends the id back and the handler runs here.
 *
 * The only thing it can reach outside the sandbox is `__host(op, json)`,
 * which takes and returns strings. Everything else (fetch, timers, app
 * actions, live data) goes through it as messages the host validates.
 *
 * Kept as plain ES2020 in a string (no template literals inside) because it
 * must not depend on anything from the main bundle. The matching editor
 * types live in `src/common/types/profileUi.txt`.
 */
const RUNTIME = String.raw`(() => {
  'use strict';
  const host = globalThis.__host;
  delete globalThis.__host;
  Object.defineProperty(Error, 'prepareStackTrace', { value: undefined, writable: false, configurable: false });

  const COMPONENTS = new Set(__COMPONENTS__);
  const SURFACES = __SURFACES__;
  const BOT_EVENTS = __BOT_EVENTS__;
  const BOT_CHANNELS = __BOT_CHANNELS__;
  const stringify = JSON.stringify;
  const parse = JSON.parse;
  const freeze = Object.freeze;
  const send = (op, data) => host(op, stringify(data));
  const define = (name, value) =>
    Object.defineProperty(globalThis, name, { value, writable: false, configurable: false, enumerable: false });
  const errorText = (err) => {
    try {
      return err && typeof err.message === 'string' ? err.message : String(err);
    } catch (_) {
      return 'Unknown error';
    }
  };
  const guard = (fn, ...args) => {
    try {
      return fn(...args);
    } catch (err) {
      console.error(errorText(err));
      return undefined;
    }
  };

  // ---- console ------------------------------------------------------------
  const format = (value) => {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return value.stack || value.message;
    try {
      return stringify(value);
    } catch (_) {
      return String(value);
    }
  };
  const logger = (level) => (...parts) => send('log', [level, parts.map(format).join(' ').slice(0, 4000)]);
  define('console', freeze({ log: logger('log'), info: logger('info'), warn: logger('warn'), error: logger('error'), debug: logger('log') }));

  // ---- timers -------------------------------------------------------------
  const timers = new Map();
  let timerSeq = 0;
  const startTimer = (fn, ms, repeat) => {
    if (typeof fn !== 'function') throw new TypeError('The timer callback must be a function.');
    const id = ++timerSeq;
    timers.set(id, { fn, repeat });
    send('timer', { id, ms: Number(ms) || 0, repeat });
    return id;
  };
  const stopTimer = (id) => {
    if (timers.delete(id)) send('clearTimer', { id });
  };
  define('setTimeout', (fn, ms) => startTimer(fn, ms, false));
  define('setInterval', (fn, ms) => startTimer(fn, ms, true));
  define('clearTimeout', stopTimer);
  define('clearInterval', stopTimer);

  // ---- requests to the host ------------------------------------------------
  const pending = new Map();
  let requestSeq = 0;
  const request = (kind, payload) =>
    new Promise((resolve, reject) => {
      const id = ++requestSeq;
      pending.set(id, { resolve, reject });
      send('request', { id, kind, payload });
    });

  const toResponse = (r) => {
    const headers = r.headers || {};
    return freeze({
      ok: r.ok,
      status: r.status,
      url: r.url,
      cached: !!r.cached,
      fetchedAt: r.at,
      headers: freeze({ get: (name) => headers[String(name).toLowerCase()] ?? null }),
      text: async () => r.body,
      json: async () => parse(r.body),
    });
  };
  const fetch = (url, init) => {
    const options = init || {};
    let body = options.body;
    const headers = Object.assign({}, options.headers);
    if (body != null && typeof body !== 'string') {
      body = stringify(body);
      if (!Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
    }
    const maxAge = Number(options.maxAge) > 0 ? Number(options.maxAge) : undefined;
    return request('fetch', { url: String(url), method: options.method, headers, body: body == null ? undefined : body, maxAge }).then(toResponse);
  };
  define('fetch', fetch);

  // ---- elements -----------------------------------------------------------
  const ELEMENT = Symbol('jnbot.element');
  const Fragment = 'Fragment';
  const h = (type, props, ...children) => {
    const { key, ...rest } = props || {};
    if (children.length) rest.children = children.length === 1 ? children[0] : children;
    return { $$typeof: ELEMENT, type, key: key == null ? undefined : String(key), props: rest };
  };
  define('h', h);
  define('Fragment', Fragment);
  for (const name of COMPONENTS) define(name, name);
  define('defineExtension', (extension) => extension);
  const isElement = (value) => value !== null && typeof value === 'object' && value.$$typeof === ELEMENT;

  // ---- reconciler ---------------------------------------------------------
  const mounts = new Map();
  let fiberCtx = null;
  let renderCtx = null;
  let flushQueued = false;

  const flush = () => {
    flushQueued = false;
    for (const mount of mounts.values()) if (mount.dirty) renderMount(mount);
    syncBotEvents();
    syncBotStreams();
  };
  const schedule = (mount) => {
    if (mount.dead || mount.dirty) return;
    mount.dirty = true;
    if (!flushQueued) {
      flushQueued = true;
      Promise.resolve().then(flush);
    }
  };

  const describe = (value) => (typeof value === 'object' ? 'an object' : 'a ' + typeof value);

  const expand = (mount, value, path, out) => {
    if (value == null || typeof value === 'boolean') return;
    if (typeof value === 'string' || typeof value === 'number') {
      out.push(String(value));
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((child, i) =>
        expand(mount, child, path + '.' + (isElement(child) && child.key !== undefined ? '$' + child.key : i), out),
      );
      return;
    }
    if (!isElement(value)) throw new TypeError('Cannot render ' + describe(value) + '. Render text, numbers or elements like <Text>.');
    const { type, props } = value;
    if (type === Fragment) {
      expand(mount, props.children, path, out);
      return;
    }
    if (typeof type === 'function') {
      expand(mount, renderComponent(mount, type, props, path + ':' + (type.name || 'C')), path + '/', out);
      return;
    }
    if (!COMPONENTS.has(type))
      throw new TypeError('Unknown component <' + String(type) + '>. Use the built-in components such as <Stack>, <Card> and <Text>.');
    const node = { t: type };
    if (value.key !== undefined) node.k = value.key;
    const p = {};
    let hasProps = false;
    for (const name in props) {
      if (name === 'children') continue;
      const serialized = serialize(mount, props[name], path + '#' + name);
      if (serialized !== undefined) {
        p[name] = serialized;
        hasProps = true;
      }
    }
    if (hasProps) node.p = p;
    if (props.children !== undefined) {
      const children = [];
      expand(mount, props.children, path + '>', children);
      if (children.length) node.c = children;
    }
    out.push(node);
  };

  const serialize = (mount, value, path) => {
    if (value === undefined || typeof value === 'symbol') return undefined;
    if (typeof value === 'function') {
      renderCtx.handlers.set(path, value);
      return { $h: path };
    }
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'bigint') return String(value);
    if (value === null || typeof value !== 'object') return value;
    if (isElement(value)) {
      const out = [];
      expand(mount, value, path, out);
      if (!out.length) return undefined;
      return { $el: out.length === 1 ? out[0] : { t: 'Stack', c: out } };
    }
    if (value instanceof Date) return value.toISOString();
    if (Array.isArray(value)) return value.map((item, i) => serialize(mount, item, path + '.' + i) ?? null);
    const out = {};
    for (const key in value) {
      const serialized = serialize(mount, value[key], path + '.' + key);
      if (serialized !== undefined) out[key] = serialized;
    }
    return out;
  };

  const renderComponent = (mount, type, props, path) => {
    let fiber = mount.fibers.get(path);
    if (!fiber || fiber.type !== type) {
      if (fiber) destroyFiber(fiber);
      fiber = { mount, type, hooks: [], dead: false };
      mount.fibers.set(path, fiber);
    }
    renderCtx.seen.add(path);
    const previous = fiberCtx;
    fiberCtx = { fiber, index: 0 };
    try {
      return type(props);
    } finally {
      fiberCtx = previous;
    }
  };

  const destroyFiber = (fiber) => {
    fiber.dead = true;
    for (const hook of fiber.hooks) {
      if (!hook) continue;
      if (hook.cleanup) guard(hook.cleanup);
      if (hook.unsub) hook.unsub();
    }
  };

  const sendRender = (mount, message) => {
    const json = stringify(message);
    if (json === mount.last) return;
    mount.last = json;
    host('render', json);
  };

  const renderMount = (mount) => {
    mount.dirty = false;
    if (++mount.renders > 50) {
      sendRender(mount, { mountId: mount.id, error: 'Too many re-renders. A component keeps changing state while it renders.' });
      return;
    }
    const ctx = { seen: new Set(), handlers: new Map(), effects: [], waiting: false };
    renderCtx = ctx;
    let tree = null;
    try {
      const out = [];
      expand(mount, h(mount.component, mount.props), 'r', out);
      tree = out.length === 0 ? null : out.length === 1 ? out[0] : { t: 'Stack', c: out };
    } catch (err) {
      renderCtx = null;
      sendRender(mount, { mountId: mount.id, error: errorText(err) });
      return;
    }
    renderCtx = null;
    for (const [path, fiber] of mount.fibers) {
      if (!ctx.seen.has(path)) {
        mount.fibers.delete(path);
        destroyFiber(fiber);
      }
    }
    mount.handlers = ctx.handlers;
    // Live data the tree depends on is still on its way: wait for it instead
    // of flashing an empty list.
    if (!ctx.waiting) sendRender(mount, { mountId: mount.id, tree });
    for (const effect of ctx.effects) {
      if (effect.fiber.dead) continue;
      const { hook } = effect;
      if (hook.cleanup) guard(hook.cleanup);
      hook.ran = true;
      hook.deps = effect.deps;
      const cleanup = guard(effect.fn);
      hook.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
    }
  };

  // ---- hooks --------------------------------------------------------------
  const slot = (name) => {
    if (!fiberCtx) throw new Error(name + '() can only be called inside a component.');
    return [fiberCtx.fiber, fiberCtx.index++];
  };
  const depsChanged = (previous, next) =>
    !previous || !next || previous.length !== next.length || next.some((value, i) => !Object.is(value, previous[i]));

  const useState = (initial) => {
    const [fiber, i] = slot('useState');
    let hook = fiber.hooks[i];
    if (!hook) {
      hook = fiber.hooks[i] = { value: typeof initial === 'function' ? initial() : initial };
      hook.set = (next) => {
        if (fiber.dead) return;
        const value = typeof next === 'function' ? next(hook.value) : next;
        if (Object.is(value, hook.value)) return;
        hook.value = value;
        schedule(fiber.mount);
      };
    }
    return [hook.value, hook.set];
  };

  const useRef = (initial) => {
    const [fiber, i] = slot('useRef');
    return (fiber.hooks[i] || (fiber.hooks[i] = { ref: { current: initial } })).ref;
  };

  const useMemo = (factory, deps) => {
    const [fiber, i] = slot('useMemo');
    const hook = fiber.hooks[i];
    if (hook && !depsChanged(hook.deps, deps)) return hook.value;
    const value = factory();
    fiber.hooks[i] = { value, deps };
    return value;
  };

  const useEffect = (fn, deps) => {
    const [fiber, i] = slot('useEffect');
    const hook = fiber.hooks[i] || (fiber.hooks[i] = { deps: undefined, cleanup: undefined, ran: false });
    if (!hook.ran || depsChanged(hook.deps, deps)) renderCtx.effects.push({ fiber, hook, fn, deps });
  };

  const useInterval = (fn, ms) => {
    const latest = useRef(fn);
    latest.current = fn;
    useEffect(() => {
      if (ms == null || ms === false) return undefined;
      const id = setInterval(() => latest.current(), Math.max(1000, Number(ms) || 0));
      return () => clearInterval(id);
    }, [ms]);
  };

  // useFetch: one cache per extension, shared by every view and component.
  const queries = new Map();
  const IDLE = freeze({ data: undefined, error: undefined, loading: false, status: 0, refresh: () => Promise.resolve() });
  const updateQuery = (q) => {
    q.result = freeze({ data: q.data, error: q.error, loading: q.loading, status: q.status, refresh: q.refresh });
  };
  const notifyQuery = (q) => {
    for (const fiber of q.fibers) schedule(fiber.mount);
  };
  const readBody = (text) => {
    if (!text || !/^\s*[[{"]/.test(text)) return text;
    try {
      return parse(text);
    } catch (_) {
      return text;
    }
  };
  // Ask the host for its cached copy when it is fresh enough: it outlives this
  // sandbox, so reopening a view after the extension was unloaded costs no request.
  const startQuery = (q, maxAge) => {
    const run = ++q.run;
    q.loading = true;
    updateQuery(q);
    q.promise = fetch(q.url, maxAge ? Object.assign({}, q.init, { maxAge }) : q.init)
      .then(async (res) => {
        const data = readBody(await res.text());
        if (run !== q.run) return;
        q.fetchedAt = res.fetchedAt;
        q.data = data;
        q.status = res.status;
        q.error = res.ok ? undefined : new Error('Request failed with status ' + res.status);
      }, (err) => {
        if (run !== q.run) return;
        q.error = err instanceof Error ? err : new Error(errorText(err));
      })
      .then(() => {
        if (run !== q.run) return;
        q.loading = false;
        q.at = q.fetchedAt || Date.now();
        q.fetchedAt = 0;
        updateQuery(q);
        notifyQuery(q);
      });
    return q.promise;
  };
  const getQuery = (key, url, init) => {
    let q = queries.get(key);
    if (q) return q;
    q = { url, init, data: undefined, error: undefined, status: 0, loading: false, at: 0, run: 0, fibers: new Set(), result: IDLE, promise: null };
    q.refresh = () => {
      const promise = startQuery(q);
      notifyQuery(q);
      return promise;
    };
    updateQuery(q);
    queries.set(key, q);
    if (queries.size > 200) {
      for (const [k, other] of queries) {
        if (queries.size <= 150) break;
        if (!other.fibers.size && !other.loading) queries.delete(k);
      }
    }
    return q;
  };
  const useFetch = (url, init) => {
    const [fiber, i] = slot('useFetch');
    const options = init || {};
    const key = url ? stringify([String(url), options.method || 'GET', options.headers || null, options.body ?? null]) : null;
    const hook = fiber.hooks[i] || (fiber.hooks[i] = { key: null, unsub: null });
    if (hook.key !== key) {
      if (hook.unsub) hook.unsub();
      hook.key = key;
      hook.unsub = null;
      if (key) {
        const q = getQuery(key, String(url), options);
        q.fibers.add(fiber);
        hook.unsub = () => q.fibers.delete(fiber);
      }
    }
    if (!key) return IDLE;
    const q = queries.get(key);
    const staleTime = options.staleTime ?? 60000;
    if (!q.loading && (q.at === 0 || Date.now() - q.at > staleTime)) startQuery(q, q.at === 0 ? staleTime : 0);
    return q.result;
  };

  const useAsync = (fn, deps) => {
    const [fiber, i] = slot('useAsync');
    let hook = fiber.hooks[i];
    if (!hook) {
      hook = fiber.hooks[i] = { deps: undefined, run: 0, result: null, fn };
      const start = () => {
        const run = ++hook.run;
        const previous = hook.result;
        hook.result = freeze({ data: previous ? previous.data : undefined, error: undefined, loading: true, refresh: hook.refresh });
        const done = (data, error) => {
          if (run !== hook.run || fiber.dead) return;
          hook.result = freeze({ data, error, loading: false, refresh: hook.refresh });
          schedule(fiber.mount);
        };
        Promise.resolve()
          .then(() => hook.fn())
          .then((data) => done(data, undefined), (err) => done(hook.result.data, err instanceof Error ? err : new Error(errorText(err))));
      };
      hook.start = start;
      hook.refresh = () => {
        start();
        schedule(fiber.mount);
      };
    }
    hook.fn = fn;
    const nextDeps = deps || [];
    if (!hook.result || depsChanged(hook.deps, nextDeps)) {
      hook.deps = nextDeps;
      hook.start();
    }
    return hook.result;
  };

  // Live app data, pushed by the host once something asks for it.
  const topics = new Map();
  const topic = (name) => {
    let t = topics.get(name);
    if (!t) topics.set(name, (t = { value: undefined, fibers: new Set(), requested: false }));
    return t;
  };
  const setTopic = (name, value) => {
    const t = topic(name);
    t.value = value;
    for (const fiber of t.fibers) schedule(fiber.mount);
  };
  const useTopic = (name, hookName, fallback) => {
    const [fiber, i] = slot(hookName);
    const t = topic(name);
    if (!fiber.hooks[i]) {
      t.fibers.add(fiber);
      fiber.hooks[i] = { unsub: () => t.fibers.delete(fiber) };
    }
    if (!t.requested) {
      t.requested = true;
      send('subscribe', { topic: name });
    }
    if (t.value === undefined) {
      renderCtx.waiting = true;
      return fallback;
    }
    return t.value;
  };
  // Bot events, sent by the host only while some component listens.
  const botListeners = new Set();
  let sentBotEvents = '[]';
  const syncBotEvents = () => {
    const pairs = new Map();
    for (const l of botListeners) {
      const key = l.type + '\0' + (l.bot || '');
      if (!pairs.has(key)) pairs.set(key, { type: l.type, bot: l.bot || null });
    }
    const list = [...pairs.values()].sort((a, b) => (a.type + '\0' + (a.bot || '')).localeCompare(b.type + '\0' + (b.bot || '')));
    const json = stringify(list);
    if (json === sentBotEvents) return;
    sentBotEvents = json;
    send('botEvents', { subs: list });
  };
  const useBotEvent = (type, handler, filter) => {
    const [fiber, i] = slot('useBotEvent');
    const name = String(type);
    if (!BOT_EVENTS.includes(name))
      throw new TypeError('Unknown bot event "' + name + '". Use one of: ' + BOT_EVENTS.join(', ') + '.');
    let hook = fiber.hooks[i];
    if (!hook) {
      const listener = { type: name, fn: handler, bot: null };
      botListeners.add(listener);
      hook = fiber.hooks[i] = {
        listener,
        unsub: () => {
          botListeners.delete(listener);
          syncBotEvents();
        },
      };
    }
    const { listener } = hook;
    listener.type = name;
    listener.fn = handler;
    listener.bot = filter && filter.bot != null ? String(filter.bot).toLowerCase() : null;
  };
  const dispatchBotEvents = (events) => {
    for (const event of events) {
      const value = freeze(event);
      const bot = String(event.bot).toLowerCase();
      for (const listener of [...botListeners])
        if (listener.type === event.type && (!listener.bot || listener.bot === bot) && typeof listener.fn === 'function')
          guard(listener.fn, value);
    }
  };

  // Selective per-bot data streams ('info' | 'inventory' | 'chat'), subscribed only while mounted.
  const botStreamSubs = new Map();
  const botStreamValues = new Map();
  let sentBotStreams = '[]';
  const syncBotStreams = () => {
    const list = [];
    for (const [key, fibers] of botStreamSubs) {
      if (!fibers.size) {
        botStreamSubs.delete(key);
        botStreamValues.delete(key);
        continue;
      }
      const sep = key.indexOf('\0');
      list.push({ bot: key.slice(0, sep), channel: key.slice(sep + 1) });
    }
    list.sort((a, b) => (a.bot + '\0' + a.channel).localeCompare(b.bot + '\0' + b.channel));
    const json = stringify(list);
    if (json === sentBotStreams) return;
    sentBotStreams = json;
    send('botStreams', { streams: list });
  };
  const useBotData = (username, channel) => {
    const [fiber, i] = slot('useBotData');
    const ch = String(channel);
    if (!BOT_CHANNELS.includes(ch))
      throw new TypeError('Unknown bot channel "' + ch + '". Use one of: ' + BOT_CHANNELS.join(', ') + '.');
    const bot = username ? String(username).trim().toLowerCase() : '';
    const key = bot ? bot + '\0' + ch : null;
    let hook = fiber.hooks[i];
    if (!hook || hook.key !== key) {
      if (hook && hook.unsub) hook.unsub();
      if (key) {
        let fibers = botStreamSubs.get(key);
        if (!fibers) botStreamSubs.set(key, (fibers = new Set()));
        fibers.add(fiber);
        hook = fiber.hooks[i] = {
          key,
          unsub: () => {
            fibers.delete(fiber);
            if (!fibers.size) {
              botStreamSubs.delete(key);
              botStreamValues.delete(key);
            }
            syncBotStreams();
          },
        };
      } else {
        hook = fiber.hooks[i] = { key: null, unsub: null };
      }
    }
    return key ? (botStreamValues.has(key) ? botStreamValues.get(key) : null) : null;
  };
  const onBotStream = (bot, channel, value) => {
    const key = String(bot).toLowerCase() + '\0' + String(channel);
    const fibers = botStreamSubs.get(key);
    if (!fibers || !fibers.size) return;
    botStreamValues.set(key, value);
    for (const fiber of fibers) schedule(fiber.mount);
  };

  // Live data published by bot plugins via script.ui.set(key, value).
  const pluginDataSubs = new Map();
  const pluginDataCache = new Map();
  const EMPTY_OBJ = freeze({});
  const usePluginData = (rawPluginId, rawKey, fallback) => {
    const [fiber, i] = slot('usePluginData');
    const pluginId = rawPluginId ? String(rawPluginId).trim() : '';
    const watchKey = rawKey === undefined ? null : String(rawKey);
    let hook = fiber.hooks[i];
    if (!hook || hook.pluginId !== pluginId || hook.watchKey !== watchKey) {
      if (hook && hook.unsub) hook.unsub();
      if (pluginId) {
        let subs = pluginDataSubs.get(pluginId);
        const first = !subs || !subs.size;
        if (!subs) pluginDataSubs.set(pluginId, (subs = new Set()));
        const entry = { fiber, key: watchKey };
        subs.add(entry);
        if (first) send('pluginDataSub', { pluginId });
        hook = fiber.hooks[i] = {
          pluginId,
          watchKey,
          unsub: () => {
            subs.delete(entry);
            if (!subs.size) {
              pluginDataSubs.delete(pluginId);
              pluginDataCache.delete(pluginId);
              send('pluginDataUnsub', { pluginId });
            }
          },
        };
      } else {
        hook = fiber.hooks[i] = { pluginId: '', watchKey: null, unsub: null };
      }
    }
    if (!pluginId) return watchKey === null ? EMPTY_OBJ : fallback;
    const data = pluginDataCache.get(pluginId) || EMPTY_OBJ;
    if (watchKey === null) return data;
    return Object.prototype.hasOwnProperty.call(data, watchKey) ? data[watchKey] : fallback;
  };
  const onPluginData = (message) => {
    const pluginId = String(message.pluginId || '');
    const subs = pluginDataSubs.get(pluginId);
    if (!subs || !subs.size) return;
    if (message.clear) {
      pluginDataCache.set(pluginId, EMPTY_OBJ);
      for (const sub of subs) schedule(sub.fiber.mount);
      return;
    }
    if (message.snapshot) {
      pluginDataCache.set(pluginId, freeze(Object.assign({}, message.snapshot)));
      for (const sub of subs) schedule(sub.fiber.mount);
      return;
    }
    if (message.patch || message.deleted) {
      const next = Object.assign({}, pluginDataCache.get(pluginId));
      const changed = new Set();
      if (message.patch) {
        for (const k in message.patch) {
          next[k] = message.patch[k];
          changed.add(k);
        }
      }
      if (Array.isArray(message.deleted)) {
        for (const k of message.deleted) {
          delete next[k];
          changed.add(k);
        }
      }
      pluginDataCache.set(pluginId, freeze(next));
      for (const sub of subs) if (sub.key === null || changed.has(sub.key)) schedule(sub.fiber.mount);
    }
  };

  const EMPTY = freeze([]);
  const useBots = () => useTopic('bots', 'useBots', EMPTY);
  const usePlugins = () => useTopic('plugins', 'usePlugins', EMPTY);
  const useAlts = () => useTopic('alts', 'useAlts', EMPTY);
  const useCooldowns = () => useTopic('cooldowns', 'useCooldowns', EMPTY);
  const useOptions = () => useTopic('options', 'useOptions', freeze({}));

  // Persistent key/value storage for this extension on this profile.
  const STORAGE_LIMIT = 256 * 1024;
  let storage = {};
  const storageFibers = new Map();
  const readStored = (key, fallback) => (Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : fallback);
  const writeStored = (key, value) => {
    const next = Object.assign({}, storage);
    if (value === undefined) delete next[key];
    else next[key] = parse(stringify(value));
    const size = stringify(next).length;
    if (size > STORAGE_LIMIT) throw new Error('Storage is full: it holds at most 256 KB per extension.');
    storage = next;
    send('storage', { key, value: value === undefined ? null : stringify(next[key]) });
    for (const fiber of storageFibers.get(key) || []) schedule(fiber.mount);
  };
  const useStorage = (rawKey, initial) => {
    const [fiber, i] = slot('useStorage');
    const key = String(rawKey);
    let hook = fiber.hooks[i];
    if (!hook || hook.key !== key) {
      if (hook) hook.unsub();
      const subscribers = storageFibers.get(key) || new Set();
      storageFibers.set(key, subscribers);
      subscribers.add(fiber);
      hook = fiber.hooks[i] = {
        key,
        unsub: () => subscribers.delete(fiber),
        set: (next) => writeStored(key, typeof next === 'function' ? next(readStored(key, hook.initial)) : next),
      };
    }
    hook.initial = initial;
    return [readStored(key, initial), hook.set];
  };

  const usePlatform = () => {
    if (!fiberCtx) throw new Error('usePlatform() can only be called inside a component.');
    return fiberCtx.fiber.mount.platform;
  };

  const hooks = { useState, useRef, useMemo, useCallback: (fn, deps) => useMemo(() => fn, deps), useEffect, useInterval, useFetch, useAsync, useBots, usePlugins, useAlts, useCooldowns, useOptions, useStorage, usePlatform, useBotEvent, useBotData, usePluginData };
  for (const name in hooks) define(name, hooks[name]);

  // ---- app ----------------------------------------------------------------
  let profile = null;
  const action = (name, payload) => request('action', { name, payload });
  define('app', freeze({
    get profile() {
      return profile;
    },
    runPlugin: (pluginId, options) => action('runPlugin', { pluginId: String(pluginId), options: options && options.options }),
    stopPlugin: (pluginId) => action('stopPlugin', { pluginId: String(pluginId) }),
    runAction: (pluginId, username, args, options) => action('runAction', { pluginId: String(pluginId), username: String(username), args: Array.isArray(args) ? args : [], options: options && options.options }),
    disconnectBot: (username) => action('disconnectBot', { username: String(username) }),
    chat: (username, message) => action('chat', { username: String(username), message: String(message) }),
    openPlayer: (username) => action('openPlayer', { username: String(username) }),
    openOptions: () => action('openOptions', {}),
    openUrl: (url) => action('openUrl', { url: String(url) }),
    copy: (text) => action('copy', { text: String(text) }),
    notify: (message, tone) => action('notify', { message: String(message), tone }),
    storage: freeze({
      get: (key, fallback) => readStored(String(key), fallback),
      set: (key, value) => writeStored(String(key), value),
      keys: () => Object.keys(storage),
    }),
  }));

  // ---- module + host messages ----------------------------------------------
  const surfaces = {};
  define('__load', (factory) => {
    const module = { exports: {} };
    try {
      factory(module, module.exports, (name) => {
        throw new Error('Extensions cannot import modules ("' + name + '"). Everything you need is available globally.');
      });
      const exported = module.exports || {};
      const source = exported.default && typeof exported.default === 'object' ? exported.default : exported;
      for (const name of SURFACES) if (typeof source[name] === 'function') surfaces[name] = source[name];
      if (!Object.keys(surfaces).length)
        throw new Error('Export at least one view: export default { player, dashboard, bot, page }.');
      send('ready', { surfaces: Object.keys(surfaces), title: typeof source.title === 'string' ? source.title : undefined });
    } catch (err) {
      send('fatal', errorText(err));
    }
  });

  const runEvent = ({ mountId, handler, args, requestId }) => {
    const mount = mounts.get(mountId);
    const fn = mount && mount.handlers.get(handler);
    if (!fn) {
      send('eventDone', { requestId });
      return;
    }
    let result;
    try {
      result = fn(...(Array.isArray(args) ? args : []));
    } catch (err) {
      send('eventDone', { requestId, error: errorText(err) });
      return;
    }
    Promise.resolve(result).then(
      () => send('eventDone', { requestId }),
      (err) => send('eventDone', { requestId, error: errorText(err) }),
    );
  };

  define('__in', (message) => {
    for (const mount of mounts.values()) mount.renders = 0;
    switch (message.type) {
      case 'init':
        profile = freeze(message.profile || null);
        storage = message.storage || {};
        setTopic('options', message.options || {});
        topic('options').requested = true;
        break;
      case 'mount': {
        const component = surfaces[message.surface];
        const mount = { id: message.mountId, component, props: freeze(message.props || {}), platform: message.platform, fibers: new Map(), handlers: new Map(), dirty: false, dead: false, last: '', renders: 0 };
        if (!component) {
          sendRender(mount, { mountId: mount.id, error: 'This extension has no "' + message.surface + '" view.' });
          return;
        }
        mounts.set(mount.id, mount);
        schedule(mount);
        break;
      }
      case 'unmount': {
        const mount = mounts.get(message.mountId);
        if (!mount) return;
        mount.dead = true;
        mounts.delete(mount.id);
        for (const fiber of mount.fibers.values()) destroyFiber(fiber);
        break;
      }
      case 'event':
        runEvent(message);
        break;
      case 'settle': {
        const request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id);
        if (message.error == null) request.resolve(message.result);
        else request.reject(new Error(message.error));
        break;
      }
      case 'timer': {
        const timer = timers.get(message.id);
        if (!timer) return;
        if (!timer.repeat) timers.delete(message.id);
        guard(timer.fn);
        break;
      }
      case 'topic':
        setTopic(message.topic, message.value);
        break;
      case 'botEvents':
        if (Array.isArray(message.events)) dispatchBotEvents(message.events);
        break;
      case 'botStream':
        onBotStream(message.bot, message.channel, message.value);
        break;
      case 'pluginData':
        onPluginData(message);
        break;
    }
  });
})();`;

export const UI_SANDBOX_RUNTIME = RUNTIME.replace('__COMPONENTS__', JSON.stringify(UI_COMPONENTS))
  .replace('__SURFACES__', JSON.stringify(UI_SURFACES))
  .replace('__BOT_EVENTS__', JSON.stringify(UI_BOT_EVENTS))
  .replace('__BOT_CHANNELS__', JSON.stringify(UI_BOT_CHANNELS));
