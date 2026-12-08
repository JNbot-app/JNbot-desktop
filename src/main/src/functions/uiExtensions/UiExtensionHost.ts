import { createHash } from 'crypto';
import type { Address } from '../../../../common/messaging';
import { USE_ACTIVE_BOTS, USE_SCRIPTS } from '../../../../common/clientPermissions';
import { reminderDueAt } from '../../../../common/cooldowns';
import { presetValues } from '../../../../common/pluginPresets';
import { isPluginDisallowed } from '../../../../common/profiles';
import type { ProfileScript } from '../../../../common/profileScripts';
import {
  UI_BOT_CHANNELS,
  UI_BOT_EVENTS,
  UI_EXT_HOST_EVENT,
  UI_EXT_LOG_EVENT,
  UI_EXT_RENDER_EVENT,
  UI_LIMITS,
  UI_SURFACES,
  enabledExtensions,
  sanitizeUiTree,
  type UiBotChannel,
  type UiEventRequest,
  type UiExtensionInfo,
  type UiHostRequest,
  type UiLogMessage,
  type UiMountRequest,
  type UiMountResult,
  type UiPlatform,
  type UiRenderMessage,
  type UiSurface,
  type UiSurfacesResult,
} from '../../../../common/uiExtension';
import { backendMessaging } from '../../messaging';
import type { MacroCodeJavascript, MacroInfo } from '../../types';
import type AccessControl from '../AccessControl';
import type Macros_ from '../Macros';
import type ScriptHandler_ from '../ScriptHandler';
import type Settings_ from '../Settings';
import { toExtensionJs } from '../transpile';
import { UiSandbox, type SandboxInput } from './UiSandbox';
import { UiExtensionStorage } from './UiExtensionStorage';
import { pluginUiDataStore, type PluginUiDataEvent } from './PluginUiDataStore';
import { allowedUrl, isAllowedHost, secureFetch, type FetchRequest, type FetchResult } from './secureFetch';

type Topic = 'bots' | 'plugins' | 'alts' | 'options' | 'cooldowns';
const TOPICS = new Set<string>(['bots', 'plugins', 'alts', 'options', 'cooldowns']);

/** Keep a runtime around this long after its last view closes, so reopening is instant. */
const IDLE_MS = 60_000;
/** How long after a click the extension may run plugins, open pages, etc. */
const GESTURE_MS = 10_000;
const GESTURE_ACTIONS = 20;
const MAX_MOUNTS_PER_CLIENT = 24;
const RENDER_INTERVAL_MS = 50;
const FETCH_CONCURRENCY = 6;
const FETCHES_PER_MINUTE = 120;
/** GET responses kept for `useFetch`, shared by all extensions and kept when a sandbox unloads. */
const RESPONSE_CACHE_BYTES = 4 << 20;
const BOT_EVENTS = new Set<string>(UI_BOT_EVENTS);
const BOT_CHANNELS = new Set<string>(UI_BOT_CHANNELS);
const BOT_EVENTS_PER_SECOND = 50;
const BOT_EVENT_FLUSH_MS = 100;
const STREAM_THROTTLE_MS: Record<UiBotChannel, number> = { info: 500, inventory: 250, chat: 200 };
const PLUGIN_DATA_FLUSH_MS = 100;
const MAX_DIAG_ERRORS = 10;
const MAX_DIAG_LOGS = 30;
const MAX_DIAG_ENTRIES = 50;

export interface UiExtensionDiagnosticError {
  at: number;
  phase: 'load' | 'render' | 'event' | 'crash';
  surface?: UiSurface;
  message: string;
}

export interface UiExtensionDiagnosticLog {
  at: number;
  level: UiLogMessage['level'];
  text: string;
}

export interface UiExtensionDiagnostics {
  pluginId: string;
  name: string;
  errors: UiExtensionDiagnosticError[];
  logs: UiExtensionDiagnosticLog[];
}

interface BotEventSubSpec {
  type: string;
  bot: string | null;
}

interface BotStreamSub {
  bot: string;
  channel: UiBotChannel;
  address: Address;
  off: () => void;
  lastSent: number;
  lastJson: string;
  pending?: unknown;
  timer?: ReturnType<typeof setTimeout>;
}

interface Mount {
  /** Id inside the sandbox: unique across clients. */
  key: string;
  client: Address;
  mountId: string;
  surface: UiSurface;
  props: Record<string, unknown>;
  platform: UiPlatform;
  runtime: Runtime;
  lastSent: number;
  pending?: UiRenderMessage;
  timer?: ReturnType<typeof setTimeout>;
}

interface Runtime {
  key: string;
  profileKey: string;
  pluginId: string;
  info: MacroInfo;
  /** The extension's own `title`, once it started. */
  title?: string;
  hash: string;
  preview: boolean;
  sandbox: UiSandbox;
  ready: Promise<UiSurface[]>;
  mounts: Set<Mount>;
  topics: Set<Topic>;
  sentTopics: Map<Topic, string>;
  topicTimer?: ReturnType<typeof setTimeout>;
  events: Map<number, (error?: string) => void>;
  gesture?: { client: Address; mountId: string; until: number; budget: number };
  idle?: ReturnType<typeof setTimeout>;
  fetches: { active: number; queue: Array<() => void>; recent: number[] };
  storage: UiExtensionStorage;
  botEvents: {
    subsSpec: BotEventSubSpec[];
    subs: Map<number, { key: string; off: () => void }>;
    queue: unknown[];
    timer?: ReturnType<typeof setTimeout>;
    second: number;
    count: number;
  };
  botStreams: {
    wanted: Array<{ bot: string; channel: UiBotChannel }>;
    subs: Map<string, BotStreamSub>;
  };
  pluginData: {
    plugins: Set<string>;
    off?: () => void;
    pending: Map<string, { patch: Record<string, unknown>; deleted: Set<string>; clear: boolean }>;
    timer?: ReturnType<typeof setTimeout>;
  };
  lastNotify: number;
  logs: { second: number; count: number };
  dispose: () => void;
  dead: boolean;
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * Runs Profile UI extensions and connects them to the clients showing them.
 *
 * A profile shows its own extensions plus the library ones the user turned on
 * (see `enabledExtensions`). One sandbox runs per extension of a profile and
 * serves every view of it (the player drawer, the dashboard, a bot panel, on
 * desktop and mobile), so their fetch cache and state are shared and an idle
 * profile costs nothing.
 * Clients mount a surface, receive render trees on `UI_EXT_RENDER_EVENT` and
 * send events back. Anything that changes the app (running plugins, chat,
 * opening pages) only works shortly after the user clicked something in that
 * extension, and is checked against the clicking client's permissions.
 */
export class UiExtensionHost {
  private readonly runtimes = new Map<string, Runtime>();
  private readonly loading = new Map<string, Promise<Runtime | null>>();
  private readonly mounts = new Map<string, Mount>();
  private readonly responses = new Map<string, { result: FetchResult; at: number; size: number }>();
  private responseBytes = 0;
  private readonly compiled = new Map<string, Promise<string>>();
  private readonly diagnostics = new Map<string, UiExtensionDiagnostics>();
  private requestSeq = 0;

  constructor(
    private readonly scriptHandler: ScriptHandler_,
    private readonly settings: Settings_,
    private readonly macros: Macros_,
    private readonly access: AccessControl,
  ) {
    scriptHandler.on('RUNTIME_SUMMARY_CHANGED', ({ profileKey }: { profileKey: string }) =>
      this.refreshTopics(profileKey),
    );
    settings.on('shared', () => {
      for (const runtime of this.runtimes.values()) this.refreshTopics(runtime.profileKey);
    });
    settings.on('JNdata', () => {
      for (const runtime of [...this.runtimes.values()]) this.closeIfRemoved(runtime);
    });
    backendMessaging.router.onUnregister((address) => {
      for (const mount of [...this.mounts.values()])
        if (mount.client === address) this.unmount({ mountId: mount.mountId }, address);
    });
  }

  // ---- client API -------------------------------------------------------------

  async surfaces(profileKey: string, origin?: Address): Promise<UiSurfacesResult> {
    this.access.assertProfile(origin, profileKey);
    const extensions = await Promise.all(
      this.profileScripts(profileKey).map(async ({ pluginId }): Promise<UiExtensionInfo | null> => {
        try {
          const runtime = await this.profileRuntime(profileKey, pluginId);
          if (!runtime) return null;
          const surfaces = await runtime.ready;
          this.scheduleIdle(runtime);
          const config = runtime.info.config?.length ? runtime.info.config : undefined;
          return { pluginId, title: runtime.title || runtime.info.name, surfaces, config };
        } catch (error) {
          const message = (error as Error)?.message ?? String(error);
          const name = this.macros.readPluginInfo(pluginId)?.name ?? pluginId;
          this.recordError(profileKey, pluginId, name, 'load', message);
          console.warn(`[ui-ext] surfaces(${profileKey}): ${pluginId} did not start:`, message);
          return null;
        }
      }),
    );
    return { extensions: extensions.filter((extension) => !!extension?.surfaces.length) as UiExtensionInfo[] };
  }

  async mount(request: UiMountRequest, origin: Address = 0 as Address): Promise<UiMountResult> {
    this.access.assertProfile(origin, request.profileKey);
    if (request.preview) this.access.assertClientAction(origin, 'SAVE_MACRO');
    const key = `${origin}:${request.mountId}`;
    if (this.mounts.has(key)) this.unmount(request, origin);
    let runtime: Runtime | null;
    try {
      runtime = request.preview
        ? await this.previewRuntime(key, request)
        : await this.profileRuntime(request.profileKey, String(request.pluginId ?? ''));
      if (!runtime) return { ok: false, reason: 'none' };
      const surfaces = await runtime.ready;
      if (!surfaces.includes(request.surface)) {
        if (runtime.preview) runtime.dispose();
        else this.scheduleIdle(runtime);
        return runtime.preview
          ? { ok: false, reason: 'error', error: `This extension has no "${request.surface}" view.` }
          : { ok: false, reason: 'none' };
      }
    } catch (error) {
      console.warn(`[ui-ext] mount ${request.surface} (${request.profileKey}) failed:`, error);
      return { ok: false, reason: 'error', error: error instanceof Error ? error.message : String(error) };
    }
    console.info(`[ui-ext] mounted ${request.surface} (${request.profileKey}) for ${origin} as ${key}`);
    const own = [...this.mounts.values()].filter((mount) => mount.client === origin);
    if (own.length >= MAX_MOUNTS_PER_CLIENT) this.unmount(own[0], origin);
    const mount: Mount = {
      key,
      client: origin,
      mountId: request.mountId,
      surface: request.surface,
      props: plainObject(request.props),
      platform: request.platform === 'mobile' ? 'mobile' : 'desktop',
      runtime,
      lastSent: 0,
    };
    this.mounts.set(key, mount);
    this.attach(mount, runtime);
    return { ok: true };
  }

  unmount(request: { mountId: string }, origin: Address = 0 as Address) {
    const mount = this.mounts.get(`${origin}:${request.mountId}`);
    if (!mount) return;
    this.mounts.delete(mount.key);
    clearTimeout(mount.timer);
    const { runtime } = mount;
    runtime.mounts.delete(mount);
    runtime.sandbox.post({ type: 'unmount', mountId: mount.key });
    if (runtime.preview) runtime.dispose();
    else this.scheduleIdle(runtime);
  }

  event(request: UiEventRequest, origin: Address = 0 as Address): Promise<{ error?: string }> {
    const mount = this.mounts.get(`${origin}:${request.mountId}`);
    if (!mount || typeof request.handler !== 'string') return Promise.resolve({});
    const { runtime } = mount;
    runtime.gesture = { client: origin, mountId: mount.mountId, until: Date.now() + GESTURE_MS, budget: GESTURE_ACTIONS };
    const requestId = ++this.requestSeq;
    let args: unknown[] = [];
    try {
      const json = JSON.stringify(Array.isArray(request.args) ? request.args.slice(0, 8) : []);
      if (json.length <= 64 * 1024) args = JSON.parse(json);
    } catch {
      /* not plain data: send no arguments */
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(), 60_000);
      const done = (error?: string) => {
        clearTimeout(timer);
        runtime.events.delete(requestId);
        resolve(error ? { error } : {});
      };
      runtime.events.set(requestId, done);
      runtime.sandbox.post({ type: 'event', mountId: mount.key, handler: request.handler, args, requestId });
    });
  }

  // ---- runtimes ---------------------------------------------------------------

  /** The extensions the profile shows: its own plus the library ones turned on. */
  private profileScripts(profileKey: string): ProfileScript[] {
    const data = this.settings.JNdata?.data?.[profileKey];
    const { pluginData } = this.settings.getProfileSettings(profileKey);
    return enabledExtensions(data?.profileUiActions, this.macros.toList(), pluginData, data?.disallowedPlugins).map(
      ({ pluginId, script }) => script ?? { id: pluginId, pluginId, source: { kind: 'plugin', pluginId } },
    );
  }

  /** One extension of the profile, (re)loaded when its code changed. */
  private profileRuntime(profileKey: string, pluginId: string): Promise<Runtime | null> {
    const key = `${profileKey}\0${pluginId}`;
    const inFlight = this.loading.get(key);
    if (inFlight) return inFlight;
    const load = this.loadProfileRuntime(key, profileKey, pluginId).finally(() => this.loading.delete(key));
    this.loading.set(key, load);
    return load;
  }

  private async loadProfileRuntime(key: string, profileKey: string, pluginId: string): Promise<Runtime | null> {
    const script = this.profileScripts(profileKey).find((candidate) => candidate.pluginId === pluginId);
    const existing = this.runtimes.get(key);
    if (!script) {
      console.info(`[ui-ext] ${profileKey}: extension ${pluginId} is not turned on`);
      existing?.dispose();
      return null;
    }
    // URL extensions download their code on every load: reuse the running one.
    if (existing && existing.pluginId === script.pluginId && script.source.kind === 'url') return existing;
    const resolved = await this.settings.profiles.scripts?.resolve(script, true);
    if (!resolved?.code) throw new Error('The profile UI plugin could not be loaded.');
    const { info } = resolved;
    if (info.language !== 'js' && info.language !== 'ts')
      throw new Error('Profile UI plugins must be written in JavaScript or TypeScript.');
    const code = (resolved.code as MacroCodeJavascript).code ?? '';
    const hash = sha(JSON.stringify([code, info.network ?? [], info.config ?? []]));
    if (existing && existing.hash === hash) return existing;
    console.info(`[ui-ext] ${profileKey}: starting "${info.name}" (${script.source.kind}, ${code.length} chars)`);
    const runtime = await this.createRuntime(key, profileKey, info, code, hash, false);
    if (existing) {
      // Move open views to the new code.
      for (const mount of existing.mounts) this.attach(mount, runtime);
      existing.mounts.clear();
      existing.dispose();
    }
    this.runtimes.set(key, runtime);
    return runtime;
  }

  private async previewRuntime(key: string, request: UiMountRequest) {
    const { code, language, pluginId } = request.preview!;
    const info = this.macros.readPluginInfo(pluginId) ?? ({ pluginId, name: 'Preview', language } as MacroInfo);
    return this.createRuntime(`preview:${key}`, request.profileKey, info, code, '', true, language);
  }

  private async createRuntime(
    key: string,
    profileKey: string,
    info: MacroInfo,
    source: string,
    hash: string,
    preview: boolean,
    language = info.language,
  ): Promise<Runtime> {
    const code = await this.compile(source, language === 'ts' ? 'ts' : 'js');
    let resolveReady!: (surfaces: UiSurface[]) => void;
    let rejectReady!: (error: Error) => void;
    const ready = new Promise<UiSurface[]>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    ready.catch(() => undefined);
    const offSettings = () => this.settings.off(`profile:settings:${profileKey}`, onSettings);
    const onSettings = () => {
      this.closeIfRemoved(runtime);
      this.refreshTopics(profileKey);
    };
    this.settings.on(`profile:settings:${profileKey}`, onSettings);

    const runtime: Runtime = {
      key,
      profileKey,
      pluginId: info.pluginId,
      info,
      hash,
      preview,
      ready,
      mounts: new Set(),
      topics: new Set(),
      sentTopics: new Map(),
      events: new Map(),
      fetches: { active: 0, queue: [], recent: [] },
      storage: new UiExtensionStorage(profileKey, info.pluginId),
      botEvents: { subsSpec: [], subs: new Map(), queue: [], second: 0, count: 0 },
      botStreams: { wanted: [], subs: new Map() },
      pluginData: { plugins: new Set(), pending: new Map() },
      lastNotify: 0,
      logs: { second: 0, count: 0 },
      dead: false,
      dispose: () => {
        if (runtime.dead) return;
        runtime.dead = true;
        clearTimeout(runtime.idle);
        clearTimeout(runtime.topicTimer);
        clearTimeout(runtime.botEvents.timer);
        for (const sub of runtime.botEvents.subs.values()) sub.off();
        runtime.botEvents.subs.clear();
        for (const sub of runtime.botStreams.subs.values()) {
          clearTimeout(sub.timer);
          sub.off();
        }
        runtime.botStreams.subs.clear();
        clearTimeout(runtime.pluginData.timer);
        runtime.pluginData.off?.();
        runtime.pluginData.off = undefined;
        runtime.pluginData.plugins.clear();
        runtime.pluginData.pending.clear();
        offSettings();
        runtime.sandbox.terminate();
        runtime.storage.flush();
        for (const done of runtime.events.values()) done();
        rejectReady(new Error('The extension stopped.'));
        if (this.runtimes.get(key) === runtime) this.runtimes.delete(key);
      },
      sandbox: new UiSandbox(
        code,
        (op, payload) => this.onOutput(runtime, op, payload, resolveReady, rejectReady),
        (error) => this.crashed(runtime, error, rejectReady),
      ),
    };
    runtime.sandbox.post({
      type: 'init',
      profile: this.publicProfile(profileKey),
      options: this.options(runtime),
      storage: runtime.storage.snapshot,
    });
    runtime.sentTopics.set('options', JSON.stringify(this.options(runtime)));
    return runtime;
  }

  /** Transpiled code by source, so reloading an unloaded extension skips the compiler. */
  private compile(source: string, language: 'js' | 'ts') {
    const key = sha(language + source);
    let code = this.compiled.get(key);
    if (code) {
      this.compiled.delete(key);
    } else {
      code = toExtensionJs(source, language);
      code.catch(() => this.compiled.delete(key));
    }
    this.compiled.set(key, code);
    if (this.compiled.size > 16) this.compiled.delete(this.compiled.keys().next().value!);
    return code;
  }

  private attach(mount: Mount, runtime: Runtime) {
    mount.runtime = runtime;
    runtime.mounts.add(mount);
    clearTimeout(runtime.idle);
    runtime.sandbox.post({
      type: 'mount',
      mountId: mount.key,
      surface: mount.surface,
      props: mount.props,
      platform: mount.platform,
    });
  }

  private scheduleIdle(runtime: Runtime) {
    clearTimeout(runtime.idle);
    if (runtime.mounts.size || runtime.dead) return;
    runtime.idle = setTimeout(() => runtime.dispose(), IDLE_MS);
    runtime.idle.unref?.();
  }

  private crashed(runtime: Runtime, error: string, rejectReady: (error: Error) => void) {
    if (runtime.dead) return;
    if (!runtime.preview) this.recordError(runtime.profileKey, runtime.pluginId, runtime.info.name, 'crash', error);
    console.warn(`[ui-ext] "${runtime.info.name}" (${runtime.key}) crashed:`, error);
    rejectReady(new Error(error));
    for (const mount of runtime.mounts) this.sendRender(mount, { mountId: mount.mountId, error }, true);
    // Views stay mounted: the next mount loads a fresh runtime.
    for (const mount of runtime.mounts) this.mounts.delete(mount.key);
    runtime.mounts.clear();
    runtime.dispose();
  }

  /** Close the views of an extension that was removed or turned off. */
  private closeIfRemoved(runtime: Runtime) {
    if (runtime.preview || runtime.dead) return;
    if (this.profileScripts(runtime.profileKey).some((script) => script.pluginId === runtime.pluginId)) return;
    for (const mount of runtime.mounts) {
      this.mounts.delete(mount.key);
      this.sendRender(mount, { mountId: mount.mountId, tree: null }, true);
    }
    runtime.mounts.clear();
    runtime.dispose();
  }

  // ---- sandbox output ---------------------------------------------------------

  private onOutput(
    runtime: Runtime,
    op: string,
    payload: string,
    resolveReady: (surfaces: UiSurface[]) => void,
    rejectReady: (error: Error) => void,
  ) {
    if (runtime.dead) return;
    let data: any;
    try {
      data = JSON.parse(payload);
    } catch {
      return;
    }
    switch (op) {
      case 'ready':
        if (typeof data?.title === 'string') runtime.title = data.title.trim().slice(0, 40) || undefined;
        resolveReady(Array.isArray(data?.surfaces) ? data.surfaces : []);
        return;
      case 'fatal':
        this.crashed(runtime, String(data), rejectReady);
        return;
      case 'render':
        return this.onRender(runtime, data, payload.length);
      case 'log':
        return this.onLog(runtime, data);
      case 'request':
        return this.onRequest(runtime, data);
      case 'subscribe':
        if (TOPICS.has(data?.topic)) {
          runtime.topics.add(data.topic);
          runtime.sentTopics.delete(data.topic);
          this.pushTopics(runtime);
        }
        return;
      case 'storage':
        if (typeof data?.key === 'string') runtime.storage.set(data.key, typeof data.value === 'string' ? data.value : null);
        return;
      case 'botEvents': {
        const subs = Array.isArray(data?.subs)
          ? data.subs
              .filter((entry: any) => BOT_EVENTS.has(String(entry?.type)))
              .map((entry: any): BotEventSubSpec => ({
                type: String(entry.type),
                bot: typeof entry.bot === 'string' && entry.bot ? entry.bot.toLowerCase() : null,
              }))
          : (Array.isArray(data?.types) ? data.types : [])
              .filter((type: unknown) => BOT_EVENTS.has(String(type)))
              .map((type: unknown): BotEventSubSpec => ({ type: String(type), bot: null }));
        runtime.botEvents.subsSpec = subs;
        this.syncBotEvents(runtime);
        return;
      }
      case 'botStreams': {
        runtime.botStreams.wanted = (Array.isArray(data?.streams) ? data.streams : [])
          .filter((entry: any) => typeof entry?.bot === 'string' && entry.bot && BOT_CHANNELS.has(String(entry?.channel)))
          .map((entry: any) => ({ bot: String(entry.bot).toLowerCase(), channel: String(entry.channel) as UiBotChannel }));
        this.syncBotStreams(runtime);
        return;
      }
      case 'pluginDataSub':
        if (typeof data?.pluginId === 'string' && data.pluginId) this.subscribePluginData(runtime, data.pluginId);
        return;
      case 'pluginDataUnsub':
        if (typeof data?.pluginId === 'string' && data.pluginId) this.unsubscribePluginData(runtime, data.pluginId);
        return;
      case 'eventDone': {
        const error = typeof data?.error === 'string' ? data.error : undefined;
        if (error && !runtime.preview)
          this.recordError(runtime.profileKey, runtime.pluginId, runtime.info.name, 'event', error);
        runtime.events.get(data?.requestId)?.(error);
        return;
      }
    }
  }

  private onRender(runtime: Runtime, data: any, size: number) {
    const mount = [...runtime.mounts].find((candidate) => candidate.key === data?.mountId);
    if (!mount) return console.warn(`[ui-ext] render for unknown mount ${data?.mountId}`);
    if (!mount.lastSent) console.info(`[ui-ext] first render of ${mount.key} (${size} bytes)`, data.error ?? '');
    if (typeof data.error === 'string') {
      if (!runtime.preview)
        this.recordError(runtime.profileKey, runtime.pluginId, runtime.info.name, 'render', data.error, mount.surface);
      this.sendRender(mount, { mountId: mount.mountId, error: data.error });
      return;
    }
    let tree;
    try {
      if (size > UI_LIMITS.maxTreeBytes) throw new Error('The UI is too large to show.');
      tree = sanitizeUiTree(data.tree, (url) => allowedUrl(url, runtime.info.network ?? []));
    } catch (error) {
      const message = (error as Error).message;
      if (!runtime.preview)
        this.recordError(runtime.profileKey, runtime.pluginId, runtime.info.name, 'render', message, mount.surface);
      console.warn(`[ui-ext] render of ${mount.key} rejected:`, message);
      this.sendRender(mount, { mountId: mount.mountId, error: message });
      return;
    }
    this.sendRender(mount, { mountId: mount.mountId, tree });
  }

  /** Forward a render, at most one per `RENDER_INTERVAL_MS` per view. */
  private sendRender(mount: Mount, message: UiRenderMessage, now = false) {
    mount.pending = message;
    const deliver = () => {
      mount.timer = undefined;
      if (!mount.pending) return;
      mount.lastSent = Date.now();
      backendMessaging.messenger.send(UI_EXT_RENDER_EVENT, mount.client, mount.pending);
      mount.pending = undefined;
    };
    const wait = mount.lastSent + RENDER_INTERVAL_MS - Date.now();
    if (now || wait <= 0) {
      clearTimeout(mount.timer);
      deliver();
    } else {
      mount.timer ??= setTimeout(deliver, wait);
    }
  }

  private onLog(runtime: Runtime, data: unknown) {
    if (!Array.isArray(data)) return;
    const [level, text] = data as [UiLogMessage['level'], string];
    const second = Math.floor(Date.now() / 1000);
    if (runtime.logs.second !== second) runtime.logs = { second, count: 0 };
    if (++runtime.logs.count > 50) return;
    const normalizedLevel: UiLogMessage['level'] = ['log', 'info', 'warn', 'error'].includes(level) ? level : 'log';
    const message = String(text);
    if (runtime.preview) {
      for (const mount of runtime.mounts)
        backendMessaging.messenger.send(UI_EXT_LOG_EVENT, mount.client, {
          mountId: mount.mountId,
          level: normalizedLevel,
          text: message,
        } satisfies UiLogMessage);
    } else {
      this.recordLog(runtime.profileKey, runtime.pluginId, runtime.info.name, normalizedLevel, message);
      if (normalizedLevel === 'error' || normalizedLevel === 'warn')
        console.warn(`[ui-extension ${runtime.info.name}]`, message);
    }
  }

  private onRequest(runtime: Runtime, data: any) {
    const id = data?.id;
    if (!Number.isInteger(id)) return;
    const settle = (error: string | undefined, result?: unknown) =>
      !runtime.dead && runtime.sandbox.post({ type: 'settle', id, error, result } as SandboxInput);
    const task = data.kind === 'fetch' ? this.fetch(runtime, data.payload) : this.action(runtime, data.payload);
    task.then(
      (result) => settle(undefined, result ?? null),
      (error) => settle(error instanceof Error ? error.message : String(error)),
    );
  }

  // ---- network ----------------------------------------------------------------

  private fetch(runtime: Runtime, request: FetchRequest & { maxAge?: unknown }) {
    const { fetches } = runtime;
    const allowed = runtime.info.network ?? [];
    const now = Date.now();
    const method = String(request?.method ?? 'GET').toUpperCase();
    const cacheKey =
      method === 'GET' ? JSON.stringify([runtime.profileKey, runtime.pluginId, String(request?.url), request?.headers ?? null]) : '';
    const maxAge = Number(request?.maxAge) || 0;
    const hit = cacheKey && maxAge > 0 ? this.responses.get(cacheKey) : undefined;
    if (hit && now - hit.at <= maxAge && isAllowedHost(new URL(hit.result.url).hostname, allowed)) {
      this.responses.delete(cacheKey);
      this.responses.set(cacheKey, hit);
      return Promise.resolve({ ...hit.result, at: hit.at, cached: true });
    }
    fetches.recent = fetches.recent.filter((at) => now - at < 60_000);
    if (fetches.recent.length >= FETCHES_PER_MINUTE)
      return Promise.reject(new Error(`An extension can make at most ${FETCHES_PER_MINUTE} requests a minute.`));
    fetches.recent.push(now);
    return new Promise((resolve, reject) => {
      const run = () => {
        fetches.active++;
        secureFetch(request, allowed)
          .then((result) => {
            const at = Date.now();
            if (cacheKey && result.status < 500) this.remember(cacheKey, result, at);
            resolve({ ...result, at });
          }, reject)
          .finally(() => {
            fetches.active--;
            fetches.queue.shift()?.();
          });
      };
      if (fetches.active < FETCH_CONCURRENCY) run();
      else fetches.queue.push(run);
    });
  }

  private remember(key: string, result: FetchResult, at: number) {
    const size = result.body.length + result.url.length + 256;
    const previous = this.responses.get(key);
    if (previous) {
      this.responses.delete(key);
      this.responseBytes -= previous.size;
    }
    if (size > RESPONSE_CACHE_BYTES / 4) return;
    this.responses.set(key, { result, at, size });
    this.responseBytes += size;
    for (const [oldest, entry] of this.responses) {
      if (this.responseBytes <= RESPONSE_CACHE_BYTES) break;
      this.responses.delete(oldest);
      this.responseBytes -= entry.size;
    }
  }

  // ---- bot events -------------------------------------------------------------

  /** Listen to exactly the online bots and events the extension's `useBotEvent` hooks ask for. */
  private syncBotEvents(runtime: Runtime) {
    const { botEvents } = runtime;
    const wanted = new Map<number, { username: string; botId: number; types: Set<string> }>();
    if (botEvents.subsSpec.length && !runtime.dead) {
      const profile = this.scriptHandler.getRuntimeByKey(runtime.profileKey);
      for (const bot of profile?.activeBots.toArray() ?? []) {
        if (!('MESSAGE_ADDRESS' in bot) || !bot.MESSAGE_ADDRESS || bot.status !== 'connected') continue;
        const lower = bot.username.toLowerCase();
        const types = new Set<string>();
        for (const spec of botEvents.subsSpec)
          if (!spec.bot || spec.bot === lower) types.add(spec.type);
        if (types.size) wanted.set(bot.MESSAGE_ADDRESS, { username: bot.username, botId: bot.botId, types });
      }
    }
    for (const [address, sub] of botEvents.subs) {
      const next = wanted.get(address);
      const nextKey = next ? [...next.types].sort().join() : '';
      if (!next || sub.key !== nextKey) {
        sub.off();
        botEvents.subs.delete(address);
      }
    }
    for (const [address, bot] of wanted) {
      if (!botEvents.subs.has(address)) {
        const key = [...bot.types].sort().join();
        botEvents.subs.set(address, {
          key,
          off: this.subscribeBot(runtime, address as Address, bot.username, bot.botId, bot.types),
        });
      }
    }
  }

  private subscribeBot(runtime: Runtime, address: Address, bot: string, botId: number, types: Set<string>) {
    const { messenger } = backendMessaging;
    const offs: Array<() => void> = [];
    if (types.has('chat'))
      offs.push(
        messenger.sub('chat', address, (line: { message?: unknown }) => {
          if (typeof line?.message === 'string')
            this.queueBotEvent(runtime, { type: 'chat', bot, botId, message: stripAnsi(line.message).slice(0, 1000) });
        }),
      );
    if ([...types].some((type) => type !== 'chat'))
      offs.push(
        messenger.sub('bot-event', address, (entry: Record<string, unknown>) => {
          const type = String(entry?.type);
          if (type === 'chat' || !types.has(type)) return;
          const event: Record<string, unknown> = { type, bot, botId };
          for (const field of ['reason', 'title', 'gamemode'])
            if (entry[field] != null) event[field] = String(entry[field]).slice(0, 1000);
          this.queueBotEvent(runtime, event);
        }),
      );
    return () => offs.forEach((off) => off());
  }

  // ---- selective bot streams (`useBotData`) -----------------------------------

  /** Subscribe only to the exact `(bot, channel)` pairs currently mounted in the extension. */
  private syncBotStreams(runtime: Runtime) {
    const { botStreams } = runtime;
    const profile = !runtime.dead && botStreams.wanted.length
      ? this.scriptHandler.getRuntimeByKey(runtime.profileKey)
      : undefined;
    const online = new Map<string, { botId: number; address: Address; username: string }>();
    for (const bot of profile?.activeBots.toArray() ?? []) {
      if ('MESSAGE_ADDRESS' in bot && bot.MESSAGE_ADDRESS && bot.status === 'connected' && bot.origin !== 'minecraft') {
        online.set(bot.username.toLowerCase(), {
          botId: bot.botId,
          address: bot.MESSAGE_ADDRESS as Address,
          username: bot.username,
        });
      }
    }

    const desired = new Map<string, { bot: string; channel: UiBotChannel; botId: number; address: Address }>();
    for (const { bot, channel } of botStreams.wanted) {
      const active = online.get(bot);
      if (active) desired.set(`${bot}\0${channel}`, { bot, channel, botId: active.botId, address: active.address });
    }

    for (const [key, sub] of botStreams.subs) {
      const next = desired.get(key);
      if (!next || next.address !== sub.address) {
        clearTimeout(sub.timer);
        sub.off();
        botStreams.subs.delete(key);
        if (!next && !runtime.dead && botStreams.wanted.some((w) => `${w.bot}\0${w.channel}` === key)) {
          runtime.sandbox.post({ type: 'botStream', bot: sub.bot, channel: sub.channel, value: null });
        }
      }
    }

    for (const [key, spec] of desired) {
      if (botStreams.subs.has(key)) continue;
      const sub = this.subscribeBotStream(runtime, spec.bot, spec.channel, spec.botId, spec.address);
      botStreams.subs.set(key, sub);
    }
  }

  private subscribeBotStream(
    runtime: Runtime,
    bot: string,
    channel: UiBotChannel,
    botId: number,
    address: Address,
  ): BotStreamSub {
    const sub: BotStreamSub = {
      bot,
      channel,
      address,
      off: () => undefined,
      lastSent: 0,
      lastJson: '',
    };
    const push = (value: unknown) => {
      if (runtime.dead) return;
      const summary = summarizeBotStream(channel, value);
      if (summary === undefined) return;
      const json = JSON.stringify(summary);
      if (json === sub.lastJson) return;
      sub.pending = summary;
      const deliver = () => {
        sub.timer = undefined;
        if (runtime.dead || sub.pending === undefined) return;
        const nextJson = JSON.stringify(sub.pending);
        if (nextJson === sub.lastJson) {
          sub.pending = undefined;
          return;
        }
        sub.lastSent = Date.now();
        sub.lastJson = nextJson;
        runtime.sandbox.post({ type: 'botStream', bot, channel, value: sub.pending });
        sub.pending = undefined;
      };
      const wait = sub.lastSent + STREAM_THROTTLE_MS[channel] - Date.now();
      if (wait <= 0) {
        clearTimeout(sub.timer);
        deliver();
      } else {
        sub.timer ??= setTimeout(deliver, wait);
      }
    };

    const { messenger } = backendMessaging;
    if (channel === 'chat') {
      const lines: string[] = [];
      sub.off = messenger.sub('chat', address, (payload: any) => {
        if (Array.isArray(payload?.messages)) {
          lines.length = 0;
          for (const item of payload.messages.slice(-50)) {
            const text = typeof item === 'string' ? item : typeof item?.message === 'string' ? item.message : '';
            if (text) lines.push(stripAnsi(text).slice(0, 500));
          }
          push([...lines]);
        } else if (typeof payload?.message === 'string') {
          lines.push(stripAnsi(payload.message).slice(0, 500));
          if (lines.length > 50) lines.splice(0, lines.length - 50);
          push([...lines]);
        }
      });
    } else {
      sub.off = messenger.sub(channel, address, (payload: unknown) => push(payload));
    }

    // Request an initial snapshot from the bot worker (only for the subscribed channel).
    const profile = this.scriptHandler.getRuntimeByKey(runtime.profileKey);
    const botWorker = profile?.activeBots.getBot(botId);
    if (botWorker) {
      const actionName = channel === 'info' ? 'infoPacket' : channel === 'inventory' ? 'sendInventoryPacket' : 'chatPacket';
      try {
        botWorker.runAction(actionName);
      } catch {
        /* bot may have just disconnected */
      }
    }
    return sub;
  }

  // ---- plugin -> UI data bridge (`usePluginData`) -----------------------------

  private subscribePluginData(runtime: Runtime, pluginId: string) {
    const { pluginData } = runtime;
    pluginData.plugins.add(pluginId);
    if (!pluginData.off) {
      const onChange = (event: PluginUiDataEvent) => {
        if (runtime.dead || event.profileKey !== runtime.profileKey || !pluginData.plugins.has(event.pluginId)) return;
        let entry = pluginData.pending.get(event.pluginId);
        if (!entry) {
          entry = { patch: {}, deleted: new Set(), clear: false };
          pluginData.pending.set(event.pluginId, entry);
        }
        if (event.kind === 'clear') {
          entry.patch = {};
          entry.deleted.clear();
          entry.clear = true;
        } else if (event.value === undefined) {
          delete entry.patch[event.key];
          entry.deleted.add(event.key);
        } else {
          entry.deleted.delete(event.key);
          entry.patch[event.key] = event.value;
        }
        pluginData.timer ??= setTimeout(() => {
          pluginData.timer = undefined;
          if (runtime.dead) return;
          for (const [id, queued] of pluginData.pending) {
            if (queued.clear) {
              runtime.sandbox.post({ type: 'pluginData', pluginId: id, clear: true });
            } else {
              const hasPatch = Object.keys(queued.patch).length > 0;
              const deleted = [...queued.deleted];
              if (hasPatch || deleted.length) {
                runtime.sandbox.post({
                  type: 'pluginData',
                  pluginId: id,
                  ...(hasPatch ? { patch: queued.patch } : {}),
                  ...(deleted.length ? { deleted } : {}),
                });
              }
            }
          }
          pluginData.pending.clear();
        }, PLUGIN_DATA_FLUSH_MS);
      };
      pluginUiDataStore.on('change', onChange);
      pluginData.off = () => pluginUiDataStore.off('change', onChange);
    }
    runtime.sandbox.post({
      type: 'pluginData',
      pluginId,
      snapshot: pluginUiDataStore.snapshot(runtime.profileKey, pluginId),
    });
  }

  private unsubscribePluginData(runtime: Runtime, pluginId: string) {
    const { pluginData } = runtime;
    pluginData.plugins.delete(pluginId);
    pluginData.pending.delete(pluginId);
    if (!pluginData.plugins.size) {
      clearTimeout(pluginData.timer);
      pluginData.timer = undefined;
      pluginData.off?.();
      pluginData.off = undefined;
    }
  }

  /** Deliver bot events in batches, at most `BOT_EVENTS_PER_SECOND`. */
  private queueBotEvent(runtime: Runtime, event: Record<string, unknown>) {
    const { botEvents } = runtime;
    if (runtime.dead) return;
    const second = Math.floor(Date.now() / 1000);
    if (botEvents.second !== second) {
      botEvents.second = second;
      botEvents.count = 0;
    }
    if (++botEvents.count > BOT_EVENTS_PER_SECOND) return;
    botEvents.queue.push({ ...event, at: Date.now() });
    botEvents.timer ??= setTimeout(() => {
      botEvents.timer = undefined;
      const events = botEvents.queue.splice(0);
      if (events.length && !runtime.dead) runtime.sandbox.post({ type: 'botEvents', events });
    }, BOT_EVENT_FLUSH_MS);
  }

  // ---- actions ----------------------------------------------------------------

  private gesture(runtime: Runtime) {
    const gesture = runtime.gesture;
    if (!gesture || gesture.until < Date.now())
      throw new Error('This only works from something the user clicks.');
    if (gesture.budget-- <= 0) throw new Error('Too many actions for one click.');
    return gesture;
  }

  private profileRuntimeOf(runtime: Runtime) {
    const profile = this.scriptHandler.getRuntimeByKey(runtime.profileKey);
    if (!profile) throw new Error('Open this profile first.');
    return profile;
  }

  private sendHost(client: Address, request: UiHostRequest) {
    backendMessaging.messenger.send(UI_EXT_HOST_EVENT, client, request);
  }

  private async action(runtime: Runtime, payload: any): Promise<unknown> {
    const name = payload?.name;
    const input = payload?.payload ?? {};
    switch (name) {
      case 'runPlugin': {
        const gesture = this.gesture(runtime);
        if (!this.access.hasPermission(gesture.client, USE_SCRIPTS)) throw new Error('This device may not run plugins.');
        const profile = this.profileRuntimeOf(runtime);
        const started = await this.scriptHandler.runByPluginId(profile.profileId, String(input.pluginId), plainObject(input.options));
        if (!started) throw new Error('That plugin does not exist or is not allowed on this profile.');
        return true;
      }
      case 'stopPlugin': {
        const gesture = this.gesture(runtime);
        if (!this.access.hasPermission(gesture.client, USE_SCRIPTS)) throw new Error('This device may not stop plugins.');
        const runs = this.profileRuntimeOf(runtime).activeScripts.getScriptsByScriptId(String(input.pluginId));
        await Promise.all(runs.map((run) => run.stop()));
        return runs.length;
      }
      case 'chat': {
        const gesture = this.gesture(runtime);
        if (!this.access.hasPermission(gesture.client, USE_ACTIVE_BOTS)) throw new Error('This device may not control bots.');
        const message = String(input.message).replace(/[\r\n]+/g, ' ').trim().slice(0, 256);
        if (!message) throw new Error('The message is empty.');
        const { activeBots } = this.profileRuntimeOf(runtime);
        const username = String(input.username).toLowerCase();
        const info = activeBots
          .toArray()
          .find((bot) => bot.origin !== 'minecraft' && bot.status === 'connected' && bot.username.toLowerCase() === username);
        const bot = info && activeBots.getBot(info.botId);
        if (!bot) throw new Error(`${input.username} is not online.`);
        bot.runAction('chatMessage', message);
        return true;
      }
      case 'runAction': {
        const gesture = this.gesture(runtime);
        if (!this.access.hasPermission(gesture.client, USE_SCRIPTS) || !this.access.hasPermission(gesture.client, USE_ACTIVE_BOTS))
          throw new Error('This device may not run actions on bots.');
        const profile = this.profileRuntimeOf(runtime);
        const pluginId = String(input.pluginId ?? '');
        if (!pluginId || this.scriptHandler.plugins.isDisallowed(profile.profileId, pluginId))
          throw new Error('That action does not exist or is not allowed on this profile.');
        const username = String(input.username ?? '').toLowerCase();
        const info = profile.activeBots
          .toArray()
          .find((bot) => bot.origin !== 'minecraft' && bot.status === 'connected' && bot.username.toLowerCase() === username);
        const bot = info && profile.activeBots.getBot(info.botId);
        if (!bot) throw new Error(`${input.username} is not online.`);
        const args = Array.isArray(input.args) ? input.args.slice(0, 20) : [];
        bot.runAction('runScriptAction', { id: pluginId, arg: args, optionOverrides: plainObject(input.options) });
        return true;
      }
      case 'disconnectBot': {
        const gesture = this.gesture(runtime);
        if (!this.access.hasPermission(gesture.client, USE_ACTIVE_BOTS)) throw new Error('This device may not control bots.');
        const profile = this.profileRuntimeOf(runtime);
        const username = String(input.username ?? '').toLowerCase();
        const info = profile.activeBots
          .toArray()
          .find((bot) => bot.origin !== 'minecraft' && bot.username.toLowerCase() === username);
        if (!info || !('MESSAGE_ADDRESS' in info) || !info.MESSAGE_ADDRESS)
          throw new Error(`${input.username} is not online.`);
        backendMessaging.messenger.send('STOP_BOT', info.MESSAGE_ADDRESS as Address, { botId: info.botId });
        return true;
      }
      case 'openPlayer': {
        const gesture = this.gesture(runtime);
        const username = String(input.username).trim();
        if (!/^[\w.-]{1,40}$/.test(username)) throw new Error('Invalid username.');
        this.sendHost(gesture.client, { mountId: gesture.mountId, action: 'openPlayer', username });
        return true;
      }
      case 'openOptions': {
        const gesture = this.gesture(runtime);
        this.sendHost(gesture.client, {
          mountId: gesture.mountId,
          action: 'openOptions',
          pluginId: runtime.pluginId,
          name: runtime.info.name,
          config: runtime.info.config ?? [],
        });
        return true;
      }
      case 'openUrl': {
        const gesture = this.gesture(runtime);
        const url = allowedUrl(String(input.url).slice(0, 2000), runtime.info.network ?? []);
        if (!url)
          throw new Error('Only links to the extension\'s allowed sites can be opened. Add the site under "Allowed sites" in the plugin settings.');
        this.sendHost(gesture.client, { mountId: gesture.mountId, action: 'openUrl', url });
        return true;
      }
      case 'copy': {
        const gesture = this.gesture(runtime);
        this.sendHost(gesture.client, { mountId: gesture.mountId, action: 'copy', text: String(input.text).slice(0, 10_000) });
        return true;
      }
      case 'notify': {
        const now = Date.now();
        if (now - runtime.lastNotify < 2000) return false;
        runtime.lastNotify = now;
        const tone = ['success', 'info', 'warning', 'error'].includes(input.tone) ? input.tone : 'info';
        const message = String(input.message).slice(0, 300);
        const gesture = runtime.gesture && runtime.gesture.until > now ? runtime.gesture : null;
        const targets = gesture
          ? [{ client: gesture.client, mountId: gesture.mountId }]
          : [...new Map([...runtime.mounts].map((mount) => [mount.client, mount])).values()];
        for (const target of targets)
          this.sendHost(target.client, { mountId: target.mountId, action: 'notify', message, tone });
        return true;
      }
      default:
        throw new Error(`Unknown action ${String(name)}.`);
    }
  }

  // ---- live data --------------------------------------------------------------

  /** Push changed live data to every runtime of the profile. */
  private refreshTopics(profileKey: string) {
    const runtimes = new Set([...this.runtimes.values(), ...[...this.mounts.values()].map((mount) => mount.runtime)]);
    for (const runtime of runtimes)
      if (runtime.profileKey === profileKey) {
        this.pushTopics(runtime, true);
        if (runtime.botEvents.subsSpec.length) this.syncBotEvents(runtime);
        if (runtime.botStreams.wanted.length || runtime.botStreams.subs.size) this.syncBotStreams(runtime);
      }
  }

  /** Send changed topic values, coalesced to one push per 250 ms. */
  private pushTopics(runtime: Runtime, debounce = false) {
    const push = () => {
      runtime.topicTimer = undefined;
      if (runtime.dead) return;
      for (const topic of ['options', ...runtime.topics] as Topic[]) {
        const value = this.topicValue(runtime, topic);
        const json = JSON.stringify(value);
        if (runtime.sentTopics.get(topic) === json) continue;
        runtime.sentTopics.set(topic, json);
        runtime.sandbox.post({ type: 'topic', topic, value });
      }
    };
    if (!debounce) {
      clearTimeout(runtime.topicTimer);
      push();
    } else {
      runtime.topicTimer ??= setTimeout(push, 250);
    }
  }

  private topicValue(runtime: Runtime, topic: Topic): unknown {
    const profile = this.scriptHandler.getRuntimeByKey(runtime.profileKey);
    switch (topic) {
      case 'options':
        return this.options(runtime);
      case 'alts':
        return this.settings.getAltsWithDataForProfile(runtime.profileKey).map((alt) => ({
          username: alt.username,
          premium: !!alt.data.premium,
          ranks: alt.data.ranks ?? {},
          gkits: alt.data.gkits ?? {},
        }));
      case 'bots':
        return (profile?.activeBots.toArray() ?? []).map((bot) => ({
          id: bot.botId,
          username: bot.username,
          status: bot.status,
          paused: !!bot.paused,
          version: bot.version,
          host: bot.host,
          port: bot.port,
          plugin: 'SCRIPT_NAME' in bot ? bot.SCRIPT_NAME : undefined,
          pluginId: 'PLUGIN_ID' in bot ? bot.PLUGIN_ID : undefined,
          minecraft: bot.origin === 'minecraft',
        }));
      case 'cooldowns':
        return (this.settings.getProfileSettings(runtime.profileKey).reminders ?? []).map((reminder) => ({
          id: reminder.id,
          name: reminder.name,
          pluginId: reminder.pluginId,
          kind: reminder.kind === 'schedule' ? 'schedule' : 'cooldown',
          readyAt: reminderDueAt(reminder),
          autoStart: !!reminder.autoStart,
        }));
      case 'plugins': {
        const running = new Set(
          Object.values(profile?.activeScripts.toObject() ?? {}).flatMap((run: any) => [run.pluginId, run.scriptId]),
        );
        const disallowed = this.settings.JNdata?.data?.[runtime.profileKey];
        return this.macros
          .toList()
          .filter((info) => (info.scriptType === 'script' || info.scriptType === 'action') && !isPluginDisallowed(disallowed, info.pluginId))
          .map((info) => ({
            id: info.pluginId,
            name: info.name,
            description: info.description,
            type: info.scriptType,
            running: running.has(info.pluginId),
          }));
      }
    }
  }

  /** Stored option values with the schema's defaults filled in. */
  private options(runtime: Runtime) {
    const stored = presetValues(this.settings.getProfileSettings(runtime.profileKey).scripts?.[runtime.pluginId]);
    const values: Record<string, unknown> = {};
    for (const section of runtime.info.config ?? [])
      for (const option of section.options)
        if (option.defaultValue !== undefined) values[option.id] = option.defaultValue;
    return { ...values, ...stored };
  }

  private publicProfile(profileKey: string) {
    const data = this.settings.JNdata?.data?.[profileKey];
    if (!data) return { id: profileKey };
    return {
      id: profileKey,
      name: data.name,
      shortName: data.shortName,
      color: data.color,
      gamemodes: data.gamemodes,
      defaultGamemode: data.defaultGamemode,
      catalog: this.settings.JNdata?.servers?.[profileKey] ?? {},
    };
  }
  // ---- diagnostics (for MCP & debugging) --------------------------------------

  getDiagnostics(profileKey: string, pluginId: string): UiExtensionDiagnostics | null {
    const entry = this.diagnostics.get(`${profileKey}\0${pluginId}`);
    if (!entry) return null;
    return {
      pluginId: entry.pluginId,
      name: entry.name,
      errors: [...entry.errors],
      logs: [...entry.logs],
    };
  }

  recentProblems(profileKey: string): Array<{
    pluginId: string;
    name: string;
    kind: 'profileUi';
    errorCount: number;
    lastAt: number;
    lastMessage: string;
  }> {
    const prefix = `${profileKey}\0`;
    const problems: Array<{
      pluginId: string;
      name: string;
      kind: 'profileUi';
      errorCount: number;
      lastAt: number;
      lastMessage: string;
    }> = [];
    for (const [key, entry] of this.diagnostics) {
      if (!key.startsWith(prefix) || !entry.errors.length) continue;
      const last = entry.errors[entry.errors.length - 1];
      problems.push({
        pluginId: entry.pluginId,
        name: entry.name,
        kind: 'profileUi',
        errorCount: entry.errors.length,
        lastAt: last.at,
        lastMessage: last.surface ? `[${last.surface}] ${last.message}` : last.message,
      });
    }
    return problems.sort((a, b) => b.lastAt - a.lastAt);
  }

  private diagBucket(profileKey: string, pluginId: string, name: string): UiExtensionDiagnostics {
    const key = `${profileKey}\0${pluginId}`;
    let entry = this.diagnostics.get(key);
    if (!entry) {
      entry = { pluginId, name, errors: [], logs: [] };
      this.diagnostics.set(key, entry);
      if (this.diagnostics.size > MAX_DIAG_ENTRIES)
        this.diagnostics.delete(this.diagnostics.keys().next().value!);
    } else {
      entry.name = name;
    }
    return entry;
  }

  private recordError(
    profileKey: string,
    pluginId: string,
    name: string,
    phase: UiExtensionDiagnosticError['phase'],
    message: string,
    surface?: UiSurface,
  ) {
    const entry = this.diagBucket(profileKey, pluginId, name);
    entry.errors.push({ at: Date.now(), phase, ...(surface ? { surface } : {}), message: message.slice(0, 1000) });
    if (entry.errors.length > MAX_DIAG_ERRORS) entry.errors.splice(0, entry.errors.length - MAX_DIAG_ERRORS);
  }

  private recordLog(
    profileKey: string,
    pluginId: string,
    name: string,
    level: UiLogMessage['level'],
    text: string,
  ) {
    const entry = this.diagBucket(profileKey, pluginId, name);
    entry.logs.push({ at: Date.now(), level, text: text.slice(0, 1000) });
    if (entry.logs.length > MAX_DIAG_LOGS) entry.logs.splice(0, entry.logs.length - MAX_DIAG_LOGS);
  }
}

export interface ExtensionCheck {
  views: UiSurface[];
  errors: string[];
}

const SAMPLE_PROPS: Record<UiSurface, Record<string, unknown>> = {
  player: { username: 'Notch' },
  dashboard: {},
  bot: { username: 'Notch', botId: 1 },
  page: {},
};

/**
 * Load an extension in a sandbox without any app access (no fetch, live data
 * or actions) and report its views. With `render`, every view also renders
 * once with sample props and empty data, and render errors are reported; the
 * AI assistant uses that to check its work.
 */
export async function checkExtension(
  source: string,
  language: 'js' | 'ts',
  { render = false, config = [] }: { render?: boolean; config?: MacroInfo['config'] } = {},
): Promise<ExtensionCheck> {
  let code: string;
  try {
    code = await toExtensionJs(source, language);
  } catch (error) {
    return { views: [], errors: [error instanceof Error ? error.message : String(error)] };
  }
  return new Promise((resolve) => {
    const errors: string[] = [];
    let views: UiSurface[] = [];
    const pending = new Set<UiSurface>();
    const done = () => {
      clearTimeout(timer);
      sandbox.terminate();
      for (const surface of pending) errors.push(`${surface}: did not render within 3 seconds.`);
      pending.clear();
      resolve({ views, errors });
    };
    const timer = setTimeout(done, 3000);
    const options: Record<string, unknown> = {};
    for (const section of config ?? [])
      for (const option of section.options) if (option.defaultValue !== undefined) options[option.id] = option.defaultValue;
    const sandbox = new UiSandbox(
      code,
      (op, payload) => {
        let data: any;
        try {
          data = JSON.parse(payload);
        } catch {
          return;
        }
        switch (op) {
          case 'fatal':
            errors.push(String(data));
            return done();
          case 'ready':
            views = UI_SURFACES.filter((surface) => Array.isArray(data?.surfaces) && data.surfaces.includes(surface));
            if (!render || !views.length) return done();
            for (const surface of views) {
              pending.add(surface);
              sandbox.post({ type: 'mount', mountId: surface, surface, props: SAMPLE_PROPS[surface], platform: 'desktop' });
            }
            return;
          case 'subscribe':
            if (TOPICS.has(data?.topic))
              sandbox.post({ type: 'topic', topic: data.topic, value: data.topic === 'options' ? options : [] });
            return;
          case 'request':
            if (Number.isInteger(data?.id))
              sandbox.post({ type: 'settle', id: data.id, error: 'Not available while checking the extension.' });
            return;
          case 'render': {
            const surface = data?.mountId as UiSurface;
            if (!pending.delete(surface)) return;
            try {
              if (typeof data.error === 'string') throw new Error(data.error);
              if (payload.length > UI_LIMITS.maxTreeBytes) throw new Error('The UI is too large to show.');
              sanitizeUiTree(data.tree);
            } catch (error) {
              errors.push(`${surface}: ${(error as Error).message}`);
            }
            if (!pending.size) done();
          }
        }
      },
      (error) => {
        errors.push(error);
        done();
      },
    );
    sandbox.post({ type: 'init', profile: { id: 'check' }, options, storage: {} });
  });
}

const viewsCache = new Map<string, Promise<UiSurface[]>>();

/** The views an extension in either language provides, e.g. for the marketplace review. */
export function extensionViews(source: string): Promise<UiSurface[]> {
  const key = sha(source);
  let views = viewsCache.get(key);
  if (views) return views;
  views = checkExtension(source, 'ts').then((result) =>
    result.views.length ? result.views : checkExtension(source, 'js').then(({ views: found }) => found),
  );
  viewsCache.set(key, views);
  if (viewsCache.size > 32) viewsCache.delete(viewsCache.keys().next().value!);
  return views;
}

function plainObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  try {
    const json = JSON.stringify(value);
    return json.length <= 64 * 1024 ? JSON.parse(json) : {};
  } catch {
    return {};
  }
}

const ANSI_PATTERN = /\x1b\[[0-9;]*m/g;
const stripAnsi = (text: string) => text.replace(ANSI_PATTERN, '');

function summarizeBotStream(channel: UiBotChannel, raw: unknown): unknown {
  if (channel === 'chat') return Array.isArray(raw) ? raw : undefined;
  if (!raw || typeof raw !== 'object') return undefined;
  const data = raw as Record<string, any>;
  if (channel === 'info') {
    return {
      username: typeof data.username === 'string' ? data.username : undefined,
      position: data.position && typeof data.position === 'object'
        ? { x: Number(data.position.x) || 0, y: Number(data.position.y) || 0, z: Number(data.position.z) || 0 }
        : undefined,
      gamemode: typeof data.gamemode === 'string' ? data.gamemode : undefined,
      health: typeof data.health === 'number' ? data.health : undefined,
      hunger: typeof data.hunger === 'number' ? data.hunger : undefined,
      level: typeof data.level === 'number' ? data.level : undefined,
      xp: typeof data.xp === 'number' ? data.xp : undefined,
      xpProgress: typeof data.xpProgress === 'number' ? data.xpProgress : undefined,
      ping: typeof data.ping === 'number' ? data.ping : undefined,
    };
  }
  if (channel === 'inventory') {
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const items = rawItems
      .filter((item): item is Record<string, any> => !!item && typeof item === 'object' && typeof item.name === 'string')
      .map((item) => {
        const label = typeof item.display?.name === 'string' ? stripAnsi(item.display.name).trim() : '';
        const lore = typeof item.display?.lore === 'string' ? stripAnsi(item.display.lore).trim() : '';
        return {
          slot: Number(item.slot) || 0,
          name: item.name,
          displayName: typeof item.displayName === 'string' ? item.displayName : item.name,
          count: Number(item.count) || 1,
          ...(label ? { label: label.slice(0, 200) } : {}),
          ...(lore ? { lore: lore.slice(0, 600) } : {}),
        };
      });
    return {
      isInventory: Boolean(data.isInventory),
      title: typeof data.title === 'string' ? stripAnsi(data.title).slice(0, 200) : '',
      inventoryStart: typeof data.inventoryStart === 'number' ? data.inventoryStart : 0,
      selected: typeof data.selected === 'number' ? data.selected : 0,
      type: typeof data.type === 'string' ? data.type : '',
      items,
    };
  }
  return undefined;
}
