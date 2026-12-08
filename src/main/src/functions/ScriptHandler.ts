import { chainIdFromPluginId, chainInfo, storedPluginSettings } from '../../../common/chains';
import Script from './Script';
import type Bot_ from './Bot';
import { toRunnableJs } from './transpile';
import type {
  MacroInfo,
  Bot,
  MinecraftInstancesType,
  ExtendedProgress,
} from '../types';
import type { BrowserWindow } from 'electron';
import WindowHandler_ from './WindowHandler';
import ClientEvents from './ClientEvents';
import type Settings_ from './Settings';
import type WebRTC_nodejs from '../../../common/WebRTC_nodejs';
import DeviceHandler from './peer2peer/DeviceHandler';
import type Macros_ from './Macros';
import Recordings from './storage/Recordings';
import AutomationService from './AutomationService';
import type Script_ from './Script';
import MinecraftInstances from './minecraft/MinecraftInstances';
import MinecraftSessions from './minecraft/MinecraftSessions';
import MinecraftManager from './minecraft/MinecraftManager';
import MinecraftBridgeManager from './minecraft/MinecraftBridgeManager';
import McClientControls from './minecraft/McClientControls';
import MinecraftServerManager from './minecraftServer/MinecraftServerManager';
import { getMcBridgeServer } from './minecraft/bridge';
import {
  proxyPort,
  setProxyServer,
  setProxyStarter,
  waitForProxy,
} from './minecraft/bridge/proxyServers';
import { TypedEventEmitter } from '../../../common/TypedEventEmitter';
import PluginCatalog from './PluginCatalog';
import CooldownScheduler from './CooldownScheduler';
import ActiveIps from './minecraft/ActiveIps';
import type ErrorHandler_ from './ErrorHandler';
import CloudStorage from './storage/CloudStorage';
import { RunIdAllocator } from '../../../common/messaging';
import ProfileRuntime from './ProfileRuntime';
import { backendMessaging } from '../messaging';
import type { ProfileRuntimeSummary } from '../../../common/profileRuntime';
import type LlmService from './llm/LlmService';
import {
  MAX_SCRIPT_INSTANCES,
  pluginPresets,
  selectedPresetId,
  withPreset,
} from '../../../common/pluginPresets';

interface ScriptHandlerEvents extends Record<string, (...args: any) => any> {
  PROGRESS_UPDATE: (progress: ExtendedProgress, script: Script_) => void;
  RUNTIME_ACTIVITY_CHANGED: () => void;
  RUNTIME_SUMMARY_CHANGED: (summary: ProfileRuntimeSummary) => void;
}

const isDev = process.env.NODE_ENV === 'development';

export type ScriptDataType = {
  script: string; // the name that will be visible
  scriptId?: string; // The id of the script/plugin
  arguments?: ScriptArguments;
  scriptName?: string; // scriptname will be the filename of the script that has to run
};

export type ScriptArguments = {
  isMacro?: boolean;
  macroInfo?: MacroInfo;
  components?: unknown;
  optionOverrides?: Record<string, any>;
} & Record<string, unknown>;

class ScriptHandler_ extends TypedEventEmitter<ScriptHandlerEvents> {
  settings: Settings_;
  mainWindow: BrowserWindow;
  macros: Macros_;
  clientEvents: ClientEvents;
  /** Optional AI integration, set once the app has started. */
  llm?: LlmService;
  errorHandler: ErrorHandler_;
  deviceHandler: DeviceHandler;
  windowHandler: WindowHandler_;
  webRTCHandler: WebRTC_nodejs;
  recordings: Recordings;
  automationService: AutomationService;

  minecraftInstances: MinecraftInstances;
  minecraftSessions: MinecraftSessions;
  minecraftManager: MinecraftManager;
  minecraftBridgeManager: MinecraftBridgeManager;
  mcClientControls: McClientControls;
  minecraftServerManager: MinecraftServerManager;

  private cloudStorage: CloudStorage | null = null;
  private readonly runtimesById = new Map<number, ProfileRuntime>();
  private readonly runtimesByKey = new Map<string, ProfileRuntime>();
  /** The plugins each profile can run. */
  readonly plugins: PluginCatalog;
  /** Which server addresses of a profile answer. */
  readonly activeIps: ActiveIps;
  private readonly cooldowns: CooldownScheduler;

  private readonly scriptIds = new RunIdAllocator('script');
  /** Shared run-local bot allocator used by every worker. */
  private readonly botIdArray = new Uint16Array(
    new SharedArrayBuffer(Uint16Array.BYTES_PER_ELEMENT),
  );

  constructor(
    settings: Settings_,
    mainWindow: BrowserWindow,
    macros: Macros_,
    errorHandler: ErrorHandler_,
    webRTCHandler: WebRTC_nodejs,
  ) {
    super();
    this.macros = macros;
    this.settings = settings;
    this.mainWindow = mainWindow;
    this.webRTCHandler = webRTCHandler;
    this.plugins = new PluginCatalog(
      settings,
      macros,
      (profileId) => this.getRuntime(profileId).profileKey,
    );
    this.activeIps = new ActiveIps(settings);
    this.cooldowns = new CooldownScheduler({
      settings,
      isDisallowed: (profileId, pluginId) =>
        this.plugins.isDisallowed(profileId, pluginId),
      run: (profileId, pluginId, options) =>
        this.runByPluginId(profileId, pluginId, options),
    });
    this.windowHandler = new WindowHandler_(mainWindow);

    this.clientEvents = new ClientEvents(
      settings,
      this,
      macros,
      this.windowHandler,
    );

    this.deviceHandler = new DeviceHandler(this.clientEvents, settings);

    this.recordings = new Recordings();

    this.minecraftInstances = new MinecraftInstances();
    this.minecraftSessions = new MinecraftSessions();

    this.minecraftBridgeManager = new MinecraftBridgeManager(
      this.minecraftInstances,
      this.minecraftSessions,
      (instanceId) => {
        const profileId = instanceId
          ? this.minecraftManager?.profileIdForInstance(instanceId)
          : undefined;
        return profileId ? this.getRuntime(profileId).activeBots : undefined;
      },
    );
    this.mcClientControls = new McClientControls(this.minecraftBridgeManager);

    this.on('PROGRESS_UPDATE', (progress, script) => {
      const mcBridge = getMcBridgeServer();
      backendMessaging.messenger.publishToProfile(
        script.profile.profileId,
        'PROGRESS_UPDATE',
        progress,
      );
      if (!mcBridge) return;

      mcBridge.broadcastCommand('hud.scriptProgress', {
        instanceId: progress.instanceId,
        scriptId: script.scriptId,
        scriptName: script.name,
        current: progress.current,
        total: progress.total,
        ts: Date.now(),
      });
    });

    this.minecraftManager = new MinecraftManager(
      this.settings,
      this.minecraftInstances,
      this.minecraftSessions,
      () => this.minecraftBridgeManager.ensureMcBridgeServer(),
      () => this.minecraftBridgeManager.scheduleIdleStop(),
    );

    this.minecraftServerManager = new MinecraftServerManager(
      this.minecraftBridgeManager,
    );
    this.automationService = new AutomationService(
      this.macros,
      this.minecraftBridgeManager,
      this.minecraftSessions,
    );

    this.minecraftInstances.on(
      'changed',
      (instances: MinecraftInstancesType) => {
        instances.forEach((inst: MinecraftInstancesType[number]) => {
          const ownerId = this.minecraftManager.profileIdForInstance(
            inst.instanceId,
          );
          const runtime = ownerId ? this.getRuntime(ownerId) : undefined;
          if (!runtime) return;
          if (inst.status === 'running' || inst.status === 'starting') {
            runtime.activeScripts.upsertMinecraftInstance({
              instanceId: inst.instanceId,
              requestedVersion: inst.requestedVersion,
              stage: inst.stage,
              status: inst.status,
              pid: inst.pid,
              clientId: inst.clientId,
            });
          } else {
            runtime.activeScripts.removeMinecraftInstance(inst.instanceId);
          }
        });
      },
    );

    this.errorHandler = errorHandler;
    setProxyStarter({
      // No profile is installed yet on a fresh install; fall back to the default port.
      defaultPort: () =>
        settings.getProfile(settings.bootstrapProfileKey)
          ? this.proxyConfigPort(this.bootstrapRuntime.profileId)
          : 25565,
      start: (minecraftInstanceId) => this.startProxy(minecraftInstanceId),
    });
    // A fresh install has no profile yet; the renderer asks to install one.
    if (settings.getProfile(settings.bootstrapProfileKey))
      void this.updateActiveIps().catch((error) =>
        console.warn('Failed to refresh active IPs', error),
      );
  }

  /** Runtime of the bootstrap profile, created on first use. */
  private get bootstrapRuntime(): ProfileRuntime {
    return this.enableProfile(this.settings.bootstrapProfileKey);
  }

  enableProfile(profileKey: string): ProfileRuntime {
    const existing = this.runtimesByKey.get(profileKey);
    if (existing) return existing;
    if (!this.settings.getProfile(profileKey)) {
      throw new Error(`Unknown profile: ${profileKey}`);
    }
    this.settings.activateProfile(profileKey);
    this.settings.emit('profile:loaded', profileKey);
    const profileId = backendMessaging.profileId(profileKey);
    const runtime = new ProfileRuntime(
      profileId,
      profileKey,
      this.settings,
      this.mainWindow,
      this,
    );
    this.runtimesById.set(profileId, runtime);
    this.runtimesByKey.set(profileKey, runtime);
    runtime.activeScripts.on('script-ended', (instanceId: number) => {
      const mcBridge = getMcBridgeServer();
      mcBridge?.broadcastCommand('hud.scriptProgress.remove', {
        profileId,
        instanceId,
      });
      setProxyServer(`${profileId}:${instanceId}`);
      this.emit('RUNTIME_ACTIVITY_CHANGED');
    });
    const stats = this.settings.stats;
    runtime.activeBots.on('bot-status-connected', (bot: Bot) => {
      stats.incrementBotCount(bot.botInfo.username);
      this.emit('RUNTIME_ACTIVITY_CHANGED');
    });
    runtime.activeBots.on('bot-ended', (bot: Bot) => {
      if (bot.botInfo.status === 'connected')
        stats.stopPlayTime(bot.botInfo.username);
      this.emit('RUNTIME_ACTIVITY_CHANGED');
    });
    runtime.activeScripts.on('script-started', (script: Script_) => {
      stats.incrementScriptCount(script.name);
      this.emit('RUNTIME_ACTIVITY_CHANGED');
    });
    this.cooldowns.start(runtime);
    return runtime;
  }

  getRuntime(profileId: number): ProfileRuntime {
    const runtime = this.runtimesById.get(profileId);
    if (!runtime) throw new Error(`Profile runtime not enabled: ${profileId}`);
    return runtime;
  }

  getRuntimeByKey(profileKey: string): ProfileRuntime | undefined {
    return this.runtimesByKey.get(profileKey);
  }

  findBot(botId: number): Bot_ | null {
    for (const runtime of this.runtimesById.values()) {
      const bot = runtime.activeBots.getBot(botId);
      if (bot) return bot;
    }
    return null;
  }

  getRuntimeSummaries(profileKeys?: readonly string[]): ProfileRuntimeSummary[] {
    const allowed = profileKeys && new Set(profileKeys);
    return Array.from(this.runtimesById.values(), (runtime) => {
      if (allowed && !allowed.has(runtime.profileKey)) return undefined;
      return this.getRuntimeSummary(runtime);
    }).filter((summary): summary is ProfileRuntimeSummary => !!summary);
  }

  publishRuntimeSummary(profileId: number): void {
    const runtime = this.runtimesById.get(profileId);
    if (!runtime) return;
    const summary = this.getRuntimeSummary(runtime);
    backendMessaging.messenger.publishToProfile(
      profileId,
      'profiles:runtime-summary',
      summary,
    );
    this.emit('RUNTIME_SUMMARY_CHANGED', summary);
  }

  private getRuntimeSummary(runtime: ProfileRuntime): ProfileRuntimeSummary {
    const scripts = Object.values(runtime.activeScripts.toObject()).filter(
      (script) => script.origin !== 'minecraft',
    ).length;
    return {
      profileKey: runtime.profileKey,
      scripts,
      bots: runtime.activeBots.toArray().length,
    };
  }

  /** CLI compatibility only; client events must use an explicit profile id. */
  getBootstrapRuntime(): ProfileRuntime {
    return this.bootstrapRuntime;
  }

  /** Switch the runtime targeted by legacy/bootstrap CLI commands. */
  selectBootstrapProfile(profileKey: string): ProfileRuntime | null {
    if (!this.settings.selectBootstrapProfile(profileKey)) return null;
    const runtime = this.enableProfile(profileKey);
    void this.updateActiveIps(runtime.profileId).catch((error) =>
      console.warn('Failed to refresh active IPs', error),
    );
    return runtime;
  }

  private proxyConfigPort(profileId: number) {
    const { scripts } = this.settings.getProfileSettings(
      this.getRuntime(profileId).profileKey,
    );
    return Number(scripts?.jnbotproxy?.port) || 25565;
  }

  /** Starts (or reuses) the proxy of the profile that launched a Minecraft instance. */
  private async startProxy(minecraftInstanceId?: string) {
    const profileId =
      (minecraftInstanceId &&
        this.minecraftManager.profileIdForInstance(minecraftInstanceId)) ||
      this.bootstrapRuntime.profileId;
    const running = proxyPort(profileId);
    if (running) return running;
    const { activeScripts } = this.getRuntime(profileId);
    if (!activeScripts.getScriptsByName('jnbotproxy').length)
      await this.runScript(profileId, { script: 'jnbotproxy', arguments: {} });
    return waitForProxy(profileId);
  }

  stop(profileId: number, instanceId?: number) {
    const runtime =
      instanceId === undefined
        ? this.bootstrapRuntime
        : this.getRuntime(profileId);
    const target = instanceId ?? profileId;
    const s = runtime.activeScripts.getScript(target);
    if (s) s.stop();
  }

  stopAllScripts(profileId = this.bootstrapRuntime.profileId) {
    Object.values(this.getRuntime(profileId).activeScripts.scripts).forEach(
      (s) => s.stop(),
    );
  }

  restartScript(profileId: number, instanceId?: number) {
    const runtime =
      instanceId === undefined
        ? this.bootstrapRuntime
        : this.getRuntime(profileId);
    runtime.activeScripts.scripts[instanceId ?? profileId]?.restart(true);
  }

  async runScript(
    profileIdOrData: number | ScriptDataType,
    maybeScriptData?: ScriptDataType,
  ) {
    const runtime =
      typeof profileIdOrData === 'number'
        ? this.getRuntime(profileIdOrData)
        : this.bootstrapRuntime;
    const scriptData =
      typeof profileIdOrData === 'number' ? maybeScriptData! : profileIdOrData;
    const requestedPluginId =
      scriptData.script === 'macro'
        ? scriptData.arguments?.macroInfo?.pluginId ?? scriptData.scriptId
        : undefined;
    if (this.plugins.isDisallowed(runtime.profileId, requestedPluginId))
      return [];
    let scriptName = scriptData.script;
    // Chains run like plugins under a `chain:<id>` pluginId.
    if (chainIdFromPluginId(requestedPluginId)) {
      if (!this.toChainScript(runtime, requestedPluginId!, scriptData))
        return [];
      scriptName = 'chain';
    }
    const instanceId = this.scriptIds.allocate();

    if (scriptName === 'macro') {
      const args = (scriptData.arguments ??= {});
      args.isMacro = true;

      // Profile scripts run by pluginId, exactly like library plugins. When the
      // requested pluginId belongs to an active-server profile script it takes
      // priority and is resolved here. Any
      // macroInfo/components the caller sent are ignored in favour of the
      // freshly-resolved copy.
      const profileScript = args.macroInfo?.pluginId
        ? this.plugins.profileScript(runtime.profileId, args.macroInfo.pluginId)
        : undefined;
      if (profileScript) {
        const resolver = this.settings.profiles?.scripts;
        if (!resolver) {
          console.error(
            '[ScriptHandler] profile-script run requested but resolver not wired',
          );
          return [];
        }
        const resolved = await resolver.resolve(profileScript, true);
        if (!resolved?.code) {
          console.error(
            '[ScriptHandler] failed to resolve profile script',
            profileScript.id,
          );
          return [];
        }
        args.macroInfo = resolved.info;
        args.components = resolved.code;
      }

      if (!args.components) {
        const initialMacroInfo = args.macroInfo;
        if (!initialMacroInfo) return [];
        let macroInfo = initialMacroInfo;

        if (!macroInfo.pluginId) {
          let _macroInfo = this.macros
            .toList()
            .find((m) => m.name === macroInfo.name);
          if (!_macroInfo) return [];
          macroInfo = _macroInfo;
          args.macroInfo = macroInfo;
        }

        const macroCode = this.macros.getMacro(
          macroInfo.pluginId,
          macroInfo.language !== undefined,
        );

        if (macroCode.status === 'error') return macroCode; // TODO: show error  {error: "...",status:"..." }
        if (macroCode.status === 'success' && macroCode.info) {
          macroInfo = macroCode.info;
          args.macroInfo = macroInfo;
        }

        args.components = macroCode.code;
      }

      const macroInfo = args.macroInfo;
      if (!macroInfo) return [];
      scriptData.script = macroInfo.name;
      scriptData.scriptId = macroInfo.pluginId;
      if (this.plugins.isDisallowed(runtime.profileId, macroInfo.pluginId))
        return [];

      // TypeScript plugins are stored as raw `.ts`; strip types here in the
      // main process so the worker only ever runs plain JavaScript. The code
      // object is freshly resolved per run, so mutating it in place is safe.
      const components = args.components as { code?: string } | undefined;
      if (macroInfo.language === 'ts' && typeof components?.code === 'string') {
        components.code = await toRunnableJs(components.code, 'ts');
      }
    }
    const sharedArray = this.botIdArray;

    const activeScripts = runtime.activeScripts.getScriptsByScriptId(
      scriptData.scriptId!,
    );

    if (activeScripts.length >= MAX_SCRIPT_INSTANCES) {
      if (isDev)
        console.warn(
          `You cannot activate more than ${MAX_SCRIPT_INSTANCES} (the same) scripts at once`,
        );
      return [];
    }

    if (!scriptData.script) return [];

    // Pin the preset so restarts keep it after the selection changes.
    const stored = this.storedOptions(runtime, scriptData.scriptId);
    const presetId = selectedPresetId(
      stored,
      scriptData.arguments?.optionOverrides,
    );
    if (scriptName === 'macro') {
      scriptData.arguments!.optionOverrides = withPreset(
        scriptData.arguments!.optionOverrides ?? {},
        presetId,
      );
    }

    const script = new Script(
      {
        ...scriptData,
        scriptName: scriptName,
        scriptId: scriptData.scriptId ?? scriptName,
      },
      this,
      runtime,
      {
        instanceId,
        presetId,
        presetName: pluginPresets(stored)[presetId]?.name,
      },
      sharedArray,
    );
    runtime.activeScripts.prepare(script);

    return [await script.run()];
  }

  private storedOptions(runtime: ProfileRuntime, pluginId?: string) {
    const { scripts } = this.settings.getProfileSettings(runtime.profileKey);
    return pluginId ? storedPluginSettings(scripts, pluginId) : undefined;
  }

  /**
   * Turn a `chain:<id>` plugin run into the chain runner's script data: the
   * profile's saved chain and, like a plugin, the run's option overrides. False
   * when the chain no longer exists.
   */
  private toChainScript(
    runtime: ProfileRuntime,
    pluginId: string,
    scriptData: ScriptDataType,
  ): boolean {
    const { scripts } = this.settings.getProfileSettings(runtime.profileKey);
    const chain = scripts?.chains?.[chainIdFromPluginId(pluginId)!];
    if (!chain) return false;
    const { name } = chainInfo(chain, scripts);
    scriptData.script = name;
    scriptData.scriptId = pluginId;
    scriptData.arguments = {
      ...chain,
      name,
      optionOverrides: scriptData.arguments?.optionOverrides,
    };
    return true;
  }

  /**
   * Run a plugin by its id, wherever it lives. An active-server profile script
   * (profile-specific plugin / action) takes priority; otherwise the user's
   * own library plugin/action is used. `optionOverrides` replaces the stored
   * script options for this single run (e.g. a cooldown replaying the gamemode
   * it was created for). Resolves `false` when no plugin matches the id.
   */
  async runByPluginId(
    profileId: number,
    pluginId: string,
    optionOverrides?: Record<string, any>,
  ): Promise<boolean> {
    if (!pluginId || this.plugins.isDisallowed(profileId, pluginId)) return false;

    if (!this.plugins.exists(profileId, pluginId)) {
      console.error(
        '[ScriptHandler] runByPluginId: no plugin found for',
        pluginId,
      );
      return false;
    }

    // runScript resolves profile-script-vs-library by pluginId. `optionOverrides`
    // is read by the worker's runner and merged over the stored settings.
    await this.runScript(profileId, {
      script: 'macro',
      arguments: {
        devMode: false,
        optionOverrides,
        macroInfo: { pluginId } as MacroInfo,
      },
    });
    return true;
  }


  /** Refresh the list of reachable IPs for one profile runtime. */
  async updateActiveIps(profileIdOrKey?: number | string): Promise<string[]> {
    const runtime =
      typeof profileIdOrKey === 'number'
        ? this.getRuntime(profileIdOrKey)
        : profileIdOrKey
          ? this.enableProfile(profileIdOrKey)
          : this.bootstrapRuntime;
    return this.activeIps.refresh(runtime);
  }

  public getCloudStorage() {
    if (!this.cloudStorage) {
      this.cloudStorage = new CloudStorage(this);
    }

    return this.cloudStorage;
  }
}

export default ScriptHandler_;
