import { createHash } from 'crypto';
import type { Address } from '../../../../common/messaging';
import { USE_ACTIVE_BOTS, USE_SCRIPTS } from '../../../../common/clientPermissions';
import { presetValues } from '../../../../common/pluginPresets';
import { isPluginDisallowed } from '../../../../common/profiles';
import type { ProfileScript } from '../../../../common/profileScripts';
import {
  UI_EXT_HOST_EVENT,
  UI_EXT_LOG_EVENT,
  UI_EXT_RENDER_EVENT,
  UI_LIMITS,
  isHttpUrl,
  sanitizeUiTree,
  type UiEventRequest,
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
import { secureFetch, type FetchRequest } from './secureFetch';

type Topic = 'bots' | 'plugins' | 'alts' | 'options';
const TOPICS = new Set<string>(['bots', 'plugins', 'alts', 'options']);

/** Keep a runtime around this long after its last view closes, so reopening is instant. */
const IDLE_MS = 60_000;
/** How long after a click the extension may run plugins, open pages, etc. */
const GESTURE_MS = 10_000;
const GESTURE_ACTIONS = 20;
const MAX_MOUNTS_PER_CLIENT = 24;
const RENDER_INTERVAL_MS = 50;
const FETCH_CONCURRENCY = 6;
const FETCHES_PER_MINUTE = 120;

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
  lastNotify: number;
  logs: { second: number; count: number };
  dispose: () => void;
  dead: boolean;
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * Runs Profile UI extensions and connects them to the clients showing them.
 *
 * One sandbox runs per profile extension and serves every view of it (the
 * player drawer, the dashboard, a bot panel, on desktop and mobile), so their
 * fetch cache and state are shared and an idle profile costs nothing.
 * Clients mount a surface, receive render trees on `UI_EXT_RENDER_EVENT` and
 * send events back. Anything that changes the app (running plugins, chat,
 * opening pages) only works shortly after the user clicked something in that
 * extension, and is checked against the clicking client's permissions.
 */
export class UiExtensionHost {
  private readonly runtimes = new Map<string, Runtime>();
  private readonly loading = new Map<string, Promise<Runtime | null>>();
  private readonly mounts = new Map<string, Mount>();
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
    settings.on('JNdata', () => this.reloadChangedProfiles());
    backendMessaging.router.onUnregister((address) => {
      for (const mount of [...this.mounts.values()])
        if (mount.client === address) this.unmount({ mountId: mount.mountId }, address);
    });
  }

  // ---- client API -------------------------------------------------------------

  async surfaces(profileKey: string, origin?: Address): Promise<UiSurfacesResult> {
    this.access.assertProfile(origin, profileKey);
    const runtime = await this.profileRuntime(profileKey).catch((error) => {
      console.warn(`[ui-ext] surfaces(${profileKey}): loading the extension failed:`, error);
      return null;
    });
    if (!runtime) return { surfaces: [] };
    const surfaces = await runtime.ready.catch((error) => {
      console.warn(`[ui-ext] surfaces(${profileKey}): extension did not start:`, error?.message ?? error);
      return [];
    });
    console.info(`[ui-ext] surfaces(${profileKey}) from ${origin}:`, surfaces);
    this.scheduleIdle(runtime);
    return { pluginId: runtime.pluginId, surfaces };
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
        : await this.profileRuntime(request.profileKey);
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

  private profileScript(profileKey: string): ProfileScript | null {
    const data = this.settings.JNdata?.data?.[profileKey];
    const script = data?.profileUiAction;
    return script && !isPluginDisallowed(data, script.pluginId) ? script : null;
  }

  /** The profile's extension, (re)loaded when its code changed. */
  private profileRuntime(profileKey: string): Promise<Runtime | null> {
    const inFlight = this.loading.get(profileKey);
    if (inFlight) return inFlight;
    const load = this.loadProfileRuntime(profileKey).finally(() => this.loading.delete(profileKey));
    this.loading.set(profileKey, load);
    return load;
  }

  private async loadProfileRuntime(profileKey: string): Promise<Runtime | null> {
    const script = this.profileScript(profileKey);
    const existing = this.runtimes.get(profileKey);
    if (!script) {
      const data = this.settings.JNdata?.data?.[profileKey];
      console.info(
        `[ui-ext] ${profileKey}: no extension`,
        !data ? '(profile not in JNdata)' : !data.profileUiAction ? '(no profileUiAction)' : `(plugin ${data.profileUiAction.pluginId} is disallowed)`,
      );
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
    const runtime = await this.createRuntime(profileKey, profileKey, info, code, hash, false);
    if (existing) {
      // Move open views to the new code.
      for (const mount of existing.mounts) this.attach(mount, runtime);
      existing.mounts.clear();
      existing.dispose();
    }
    this.runtimes.set(profileKey, runtime);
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
    const code = await toExtensionJs(source, language === 'ts' ? 'ts' : 'js');
    let resolveReady!: (surfaces: UiSurface[]) => void;
    let rejectReady!: (error: Error) => void;
    const ready = new Promise<UiSurface[]>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    ready.catch(() => undefined);
    const offSettings = () => this.settings.off(`profile:settings:${profileKey}`, onSettings);
    const onSettings = () => this.refreshTopics(profileKey);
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
      lastNotify: 0,
      logs: { second: 0, count: 0 },
      dead: false,
      dispose: () => {
        if (runtime.dead) return;
        runtime.dead = true;
        clearTimeout(runtime.idle);
        clearTimeout(runtime.topicTimer);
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
    console.warn(`[ui-ext] "${runtime.info.name}" (${runtime.key}) crashed:`, error);
    rejectReady(new Error(error));
    for (const mount of runtime.mounts) this.sendRender(mount, { mountId: mount.mountId, error }, true);
    // Views stay mounted: the next mount loads a fresh runtime.
    for (const mount of runtime.mounts) this.mounts.delete(mount.key);
    runtime.mounts.clear();
    runtime.dispose();
  }

  private reloadChangedProfiles() {
    for (const runtime of [...this.runtimes.values()]) {
      if (runtime.preview) continue;
      const script = this.profileScript(runtime.profileKey);
      if (script?.pluginId === runtime.pluginId) continue;
      // The profile dropped or replaced its extension: close its views.
      for (const mount of runtime.mounts) {
        this.mounts.delete(mount.key);
        this.sendRender(mount, { mountId: mount.mountId, tree: null }, true);
      }
      runtime.mounts.clear();
      runtime.dispose();
    }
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
      case 'eventDone':
        runtime.events.get(data?.requestId)?.(typeof data?.error === 'string' ? data.error : undefined);
        return;
    }
  }

  private onRender(runtime: Runtime, data: any, size: number) {
    const mount = [...runtime.mounts].find((candidate) => candidate.key === data?.mountId);
    if (!mount) return console.warn(`[ui-ext] render for unknown mount ${data?.mountId}`);
    if (!mount.lastSent) console.info(`[ui-ext] first render of ${mount.key} (${size} bytes)`, data.error ?? '');
    if (typeof data.error === 'string') {
      this.sendRender(mount, { mountId: mount.mountId, error: data.error });
      return;
    }
    let tree;
    try {
      if (size > UI_LIMITS.maxTreeBytes) throw new Error('The UI is too large to show.');
      tree = sanitizeUiTree(data.tree);
    } catch (error) {
      console.warn(`[ui-ext] render of ${mount.key} rejected:`, (error as Error).message);
      this.sendRender(mount, { mountId: mount.mountId, error: (error as Error).message });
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
    if (runtime.preview) {
      for (const mount of runtime.mounts)
        backendMessaging.messenger.send(UI_EXT_LOG_EVENT, mount.client, {
          mountId: mount.mountId,
          level: ['log', 'info', 'warn', 'error'].includes(level) ? level : 'log',
          text: String(text),
        } satisfies UiLogMessage);
    } else if (level === 'error' || level === 'warn') {
      console.warn(`[ui-extension ${runtime.info.name}]`, String(text));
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

  private fetch(runtime: Runtime, request: FetchRequest) {
    const { fetches } = runtime;
    const now = Date.now();
    fetches.recent = fetches.recent.filter((at) => now - at < 60_000);
    if (fetches.recent.length >= FETCHES_PER_MINUTE)
      return Promise.reject(new Error(`An extension can make at most ${FETCHES_PER_MINUTE} requests a minute.`));
    fetches.recent.push(now);
    const allowed = runtime.info.network ?? [];
    return new Promise((resolve, reject) => {
      const run = () => {
        fetches.active++;
        secureFetch(request, allowed)
          .then(resolve, reject)
          .finally(() => {
            fetches.active--;
            fetches.queue.shift()?.();
          });
      };
      if (fetches.active < FETCH_CONCURRENCY) run();
      else fetches.queue.push(run);
    });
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
        if (!isHttpUrl(input.url)) throw new Error('Only http and https links can be opened.');
        this.sendHost(gesture.client, { mountId: gesture.mountId, action: 'openUrl', url: String(input.url).slice(0, 2000) });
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
    for (const runtime of runtimes) if (runtime.profileKey === profileKey) this.pushTopics(runtime, true);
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
