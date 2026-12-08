import type {
  AltWithData,
  LaunchMinecraftOptions,
  ModList,
  MinecraftLaunchLogSnapshot,
} from '../../types';
import MinecraftLauncher from './MinecraftLauncher';
import MinecraftAccountService, {
  type LaunchSessionResult,
} from './MinecraftAccountService';
import type Settings_ from '../Settings';
import type MinecraftInstances from './MinecraftInstances';
import { isMinecraftLaunchStatusPayload } from './MinecraftInstances';
import type MinecraftSessions from './MinecraftSessions';
import type JnbotMcBridgeServer from './bridge/JnbotMcBridgeServer';
import { randomUUID } from 'crypto';
import type { VersionInfo } from './launcher/MinecraftLauncherTypes';
import Modrinth from './launcher/Modrinth';
import type { SearchProjectOptions } from '@xmcl/modrinth';
import { backendMessaging } from '../../messaging';
import { MinecraftLauncherTypes } from '../../../../common/CommonEnums';
import { offlineUuid } from './minecraftPaths';
import {
  createInstallation,
  DEFAULT_MAX_MEMORY_MB,
  type LauncherInstallation,
  type LauncherSettings,
  modLoader,
  normalizeLauncherSettings,
  selectedInstallation,
} from '../../../../common/launcher';

const toClientAccount = (alt: AltWithData) => ({
  name: alt.username,
  uuid: (alt.data.premium && alt.UID) || offlineUuid(alt.username),
  premium: !!alt.data.premium,
});

class MinecraftManager {
  private settings: Settings_;
  private minecraftInstances: MinecraftInstances;
  private ensureMcBridgeServer: () => JnbotMcBridgeServer;
  private scheduleMcBridgeIdleStop: () => void;
  private minecraftLauncher: MinecraftLauncher;
  private minecraftAccounts: MinecraftAccountService;
  private readonly profileByInstance = new Map<
    string,
    { profileId: number; profileKey: string }
  >();
  private readonly cancelledInstances = new Set<string>();
  private readonly crashesByInstance = new Map<string, unknown>();
  private lastCrash?: { instanceId: string; crash: unknown };

  constructor(
    settings: Settings_,
    minecraftInstances: MinecraftInstances,
    _minecraftSessions: MinecraftSessions,
    ensureMcBridgeServer: () => JnbotMcBridgeServer,
    scheduleMcBridgeIdleStop: () => void,
  ) {
    this.settings = settings;
    this.minecraftInstances = minecraftInstances;
    this.ensureMcBridgeServer = () => {
      const server = ensureMcBridgeServer();
      // In-game account switcher (JNbot client title screen)
      server.handle('accounts.list', (client) => ({
        accounts: this.altsForInstance(client?.instanceId).map(toClientAccount),
      }));
      server.handle('accounts.login', (client, params) =>
        this.loginClientAccount(
          client?.instanceId,
          (params as { name?: unknown } | undefined)?.name,
        ),
      );
      return server;
    };
    this.scheduleMcBridgeIdleStop = scheduleMcBridgeIdleStop;

    this.minecraftLauncher = new MinecraftLauncher((event, data) => {
      const instanceId =
        data && typeof data === 'object' && 'bridgeInstanceId' in data
          ? String((data as { bridgeInstanceId: unknown }).bridgeInstanceId)
          : undefined;
      const profileId = instanceId
        ? this.profileByInstance.get(instanceId)?.profileId
        : undefined;
      if (profileId)
        backendMessaging.messenger.publishToProfile(profileId, event, data);
      else global.send(event, data);

      if (
        event === 'MC_LAUNCH_STATUS' &&
        isMinecraftLaunchStatusPayload(data)
      ) {
        this.minecraftInstances.updateFromLaunchStatus(data);
        if (data.stage === 'exit' || data.stage === 'error') {
          if (data.stage === 'exit' && data.code === 0)
            this.profileByInstance.delete(data.bridgeInstanceId);
          this.scheduleMcBridgeIdleStop();
        }
      }
      if (event === 'MC_LAUNCH_CRASH_INFO' && instanceId) {
        this.crashesByInstance.set(instanceId, data);
        this.lastCrash = { instanceId, crash: data };
        this.profileByInstance.delete(instanceId);
      }
    });

    this.minecraftAccounts = new MinecraftAccountService();
    this.adoptLegacyModLists();
  }

  get launcherSettings(): LauncherSettings {
    return normalizeLauncherSettings(this.settings.shared.launcherOptions);
  }

  private saveLauncherSettings(next: LauncherSettings) {
    this.settings.updateShared({ launcherOptions: next }, true);
  }

  private installation(id: string): LauncherInstallation {
    const installation = this.launcherSettings.installations.find(
      (i) => i.id === id,
    );
    if (!installation) throw new Error('This installation no longer exists.');
    return installation;
  }

  private updateInstallation(
    id: string,
    update: (installation: LauncherInstallation) => LauncherInstallation,
  ) {
    const launcher = this.launcherSettings;
    this.saveLauncherSettings({
      ...launcher,
      installations: launcher.installations.map((i) =>
        i.id === id ? update(i) : i,
      ),
    });
  }

  /** Mods used to be turned on per Minecraft version; give each installation its version's list. */
  private adoptLegacyModLists() {
    const legacy = this.minecraftLauncher.modHandler.takeLegacyActive();
    if (!legacy) return;
    const installations = [...this.launcherSettings.installations];
    for (const [version, lists] of Object.entries(legacy)) {
      if (!lists.mods.length && !lists.modPacks.length) continue;
      // Into an empty modded installation of that version, else a new one.
      const index = installations.findIndex(
        (i) =>
          i.version === version &&
          modLoader(i.launcherFlags) &&
          !i.mods.length &&
          !i.modPacks.length,
      );
      if (index >= 0) installations[index] = { ...installations[index], ...lists };
      else
        installations.push(
          createInstallation({
            version,
            launcherFlags: MinecraftLauncherTypes.JNBOT_CLIENT,
            ...lists,
          }),
        );
    }
    this.saveLauncherSettings({ ...this.launcherSettings, installations });
  }

  async launchMinecraft(
    options?: LaunchMinecraftOptions,
    profile?: { profileId: number; profileKey: string },
  ) {
    const launcher = this.launcherSettings;
    const selected = selectedInstallation(launcher);
    // An explicit version (e.g. joining a proxy session) only reuses the
    // selected installation when it matches, so its mods fit the game.
    const installation = options?.installationId
      ? this.installation(options.installationId)
      : !options?.version || options.version === selected.version
        ? selected
        : undefined;
    const launchOptions: LaunchMinecraftOptions = {
      username: launcher.username,
      version: installation?.version ?? '',
      launcherFlags: installation?.launcherFlags ?? MinecraftLauncherTypes.JNBOT_CLIENT,
      maxMemoryMB: installation?.maxMemoryMB ?? DEFAULT_MAX_MEMORY_MB,
      ...(launcher.minecraftDirectory ? { minecraftDirectory: launcher.minecraftDirectory } : {}),
      ...(launcher.server !== undefined ? { server: launcher.server } : {}),
      ...(installation
        ? {
            installationId: installation.id,
            mods: { mods: installation.mods, modPacks: installation.modPacks },
            window: { fullscreen: installation.fullscreen ?? false },
            extraJvmArgs: installation.extraJvmArgs,
          }
        : {}),
      ...options,
    };
    if (!launchOptions.version || !launchOptions.username) {
      throw new Error(
        'Minecraft version and username must be specified to launch Minecraft',
      );
    }

    const bridgeInstanceId = launchOptions.bridgeInstanceId ?? randomUUID();
    if (profile) this.profileByInstance.set(bridgeInstanceId, profile);
    this.ensureMcBridgeServer();
    this.minecraftInstances.create({
      instanceId: bridgeInstanceId,
      username: launchOptions.username,
      requestedVersion: launchOptions.version,
    });

    const profileKey = profile?.profileKey ?? this.settings.bootstrapProfileKey;
    const alts = this.settings.getAltsWithDataForProfile(profileKey);
    const alt = alts.find((a) => a.username === launchOptions.username);
    const sendEvent = this.sendEventFor(profile?.profileId);

    let session: LaunchSessionResult | null = null;
    try {
      // Only premium accounts have a Microsoft session; cracked/offline alts
      // launch with an offline UUID. getLaunchSessionForAlt reuses the shared
      // prismarine-auth cache and prompts for device-code login on demand.
      if (alt?.data.premium) {
        session = await this.minecraftAccounts.getLaunchSessionForAlt(
          alt,
          sendEvent,
        );
      }

      const result = await this.minecraftLauncher.launchMinecraft(
        { ...launchOptions, bridgeInstanceId },
        profile
          ? this.settings.getProfileAppSettings(profile.profileKey)
          : this.settings.getProfileAppSettings(
              this.settings.bootstrapProfileKey,
            ),
        session?.session ?? undefined,
        launchOptions.launcherFlags === MinecraftLauncherTypes.LUNAR
          ? {
              // Every profile alt shows up in Lunar's account switcher
              accounts: alts.map(toClientAccount),
              getSession: async (name) =>
                (await this.minecraftAccounts.getSession(name, sendEvent))
                  .session,
            }
          : undefined,
      );

      if (this.cancelledInstances.delete(bridgeInstanceId)) {
        await this.minecraftLauncher.stopMinecraft(bridgeInstanceId);
        this.minecraftInstances.stop(bridgeInstanceId);
        this.profileByInstance.delete(bridgeInstanceId);
        this.scheduleMcBridgeIdleStop();
        return result;
      }

      this.minecraftInstances.setMinecraftRoot(
        bridgeInstanceId,
        result.minecraftRoot,
      );
      if (launchOptions.installationId)
        this.updateInstallation(launchOptions.installationId, (i) => ({
          ...i,
          lastPlayed: Date.now(),
        }));
      this.scheduleMcBridgeIdleStop();
      return result;
    } catch (err) {
      this.cancelledInstances.delete(bridgeInstanceId);
      this.profileByInstance.delete(bridgeInstanceId);
      this.minecraftInstances.failed(bridgeInstanceId);
      throw err;
    }
  }

  profileIdForInstance(instanceId: string): number | undefined {
    return this.profileByInstance.get(instanceId)?.profileId;
  }

  private sendEventFor(profileId?: number) {
    return profileId
      ? (event: string, data?: unknown) =>
          backendMessaging.messenger.publishToProfile(profileId, event, data)
      : (event: string, data?: unknown) => global.send(event, data);
  }

  private altsForInstance(instanceId?: string) {
    const profile = instanceId
      ? this.profileByInstance.get(instanceId)
      : undefined;
    return this.settings.getAltsWithDataForProfile(
      profile?.profileKey ?? this.settings.bootstrapProfileKey,
    );
  }

  /** Session for an alt picked in the client's account switcher. */
  private async loginClientAccount(instanceId: string | undefined, name: unknown) {
    const alt = this.altsForInstance(instanceId).find(
      (a) => a.username === name,
    );
    if (!alt) throw new Error(`Unknown account: ${String(name)}`);
    if (!alt.data.premium) return { ...toClientAccount(alt), accessToken: '' };

    const profileId = instanceId
      ? this.profileByInstance.get(instanceId)?.profileId
      : undefined;
    const { session } = await this.minecraftAccounts.getSession(
      alt.username,
      this.sendEventFor(profileId),
    );
    return {
      name: session.name,
      uuid: session.uuid,
      premium: true,
      accessToken: session.accessToken,
    };
  }

  async stopMinecraft(instanceId: string, profileId: number): Promise<boolean> {
    if (this.profileByInstance.get(instanceId)?.profileId !== profileId)
      return false;
    this.cancelledInstances.add(instanceId);
    const stopped = await this.minecraftLauncher.stopMinecraft(instanceId);
    this.minecraftInstances.stop(instanceId);
    this.profileByInstance.delete(instanceId);
    this.scheduleMcBridgeIdleStop();
    if (stopped) this.cancelledInstances.delete(instanceId);
    return true;
  }

  async loginMinecraftMicrosoft(
    username?: string,
    profile?: { profileId: number },
  ) {
    return await this.minecraftAccounts.loginWithMicrosoftDeviceCode(
      this.settings,
      username,
      profile
        ? (event, data) =>
            backendMessaging.messenger.publishToProfile(
              profile.profileId,
              event,
              data,
            )
        : (event, data) => global.send(event, data),
    );
  }

  async getMinecraftVersions(): Promise<VersionInfo[]> {
    return await this.minecraftLauncher.getMinecraftVersions({ limit: 30 });
  }

  getLaunchLogs(bridgeInstanceId: string): MinecraftLaunchLogSnapshot {
    return this.minecraftLauncher.getRecentLogs(bridgeInstanceId);
  }

  getLastCrash(bridgeInstanceId?: string): { instanceId?: string; crash?: unknown } {
    if (bridgeInstanceId) {
      return {
        instanceId: bridgeInstanceId,
        crash: this.crashesByInstance.get(bridgeInstanceId),
      };
    }
    return this.lastCrash ?? {};
  }

  clearLaunchLogs(bridgeInstanceId: string): boolean {
    return this.minecraftLauncher.clearRecentLogs(bridgeInstanceId);
  }

  listInstallationMods(installationId: string): ModList & { installationId: string } {
    const installation = this.installation(installationId);
    return {
      ...this.minecraftLauncher.modHandler.getModList(installation.version, installation),
      installationId,
    };
  }

  /** Turns a Modrinth mod or modpack on for an installation, downloading its metadata. */
  async addInstallationMod(params: {
    installationId: string;
    modId: string;
    type: 'mod' | 'modpack';
    isProject: boolean;
  }) {
    const installation = this.installation(params.installationId);
    const loader = modLoader(installation.launcherFlags);
    if (!loader) throw new Error(`Mods can't be added to this installation.`);
    const id = await this.minecraftLauncher.modHandler.resolve({
      ...params,
      mcVersion: installation.version,
      loader,
    });
    const key = params.type === 'modpack' ? 'modPacks' : 'mods';
    this.updateInstallation(installation.id, (i) =>
      i[key].includes(id) ? i : { ...i, [key]: [...i[key], id] },
    );
    return this.listInstallationMods(installation.id);
  }

  /**
   * Moves an installation to another version and/or loader, finding each of
   * its mods again for the new target. Mods without a matching release are
   * turned off; their names are returned.
   */
  async retargetInstallation(params: {
    installationId: string;
    version?: string;
    launcherFlags?: MinecraftLauncherTypes;
  }): Promise<{ dropped: string[] }> {
    const installation = this.installation(params.installationId);
    const version = params.version ?? installation.version;
    const launcherFlags = params.launcherFlags ?? installation.launcherFlags;
    const loader = modLoader(launcherFlags);
    const handler = this.minecraftLauncher.modHandler;
    const dropped: string[] = [];

    const move = async (ids: string[], type: 'mod' | 'modpack') => {
      const moved = await Promise.all(
        ids.map(async (id) => {
          const info = handler.info(id, type, installation.version);
          const name = info?.name ?? id;
          if (!loader || !info?.projectId) return void dropped.push(name);
          return handler
            .resolve({ modId: info.projectId, type, isProject: true, mcVersion: version, loader })
            .catch(() => void dropped.push(name));
        }),
      );
      return moved.filter((id): id is string => !!id);
    };
    const [mods, modPacks] = await Promise.all([
      move(installation.mods, 'mod'),
      move(installation.modPacks, 'modpack'),
    ]);

    this.updateInstallation(installation.id, (i) => ({ ...i, version, launcherFlags, mods, modPacks }));
    return { dropped };
  }

  removeInstallationMod(params: {
    installationId: string;
    modId: string;
    type: 'mod' | 'modpack';
  }) {
    const installation = this.installation(params.installationId);
    const ids = this.minecraftLauncher.modHandler.matchingIds(
      params.modId,
      params.type,
      installation.version,
    );
    const key = params.type === 'modpack' ? 'modPacks' : 'mods';
    this.updateInstallation(installation.id, (i) => ({
      ...i,
      [key]: i[key].filter((id) => !ids.has(id)),
    }));
    return this.listInstallationMods(installation.id);
  }

  getModProject(projectId: string) {
    return Modrinth.getProject(projectId);
  }

  searchMod(query: SearchProjectOptions) {
    return Modrinth.queryMods(query);
  }
}

export default MinecraftManager;
