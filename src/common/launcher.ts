import { MinecraftLauncherTypes } from './CommonEnums';

/** One playable setup: a Minecraft version, its loader and the mods turned on for it. */
export type LauncherInstallation = {
  id: string;
  name: string;
  version: string;
  launcherFlags: MinecraftLauncherTypes;
  /** Active ModHandler mod ids. */
  mods: string[];
  /** Active ModHandler modpack ids. */
  modPacks: string[];
  maxMemoryMB?: number;
  fullscreen?: boolean;
  extraJvmArgs?: string;
  lastPlayed?: number;
};

/** Device-local launcher state (launcherOptions.json). */
export type LauncherSettings = {
  installations: LauncherInstallation[];
  selected: string;
  /** Alt to play as. */
  username: string;
  /** `host:port` to join; '' joins nothing; unset joins the profile's server. */
  server?: string;
  /** Custom Minecraft root (e.g. an existing .minecraft). */
  minecraftDirectory?: string;
};

export const DEFAULT_MC_VERSION = '1.21.11';
export const DEFAULT_MAX_MEMORY_MB = 2048;

const LOADER_NAMES: Partial<Record<MinecraftLauncherTypes, string>> = {
  [MinecraftLauncherTypes.VANILLA]: 'Vanilla',
  [MinecraftLauncherTypes.JNBOT_CLIENT]: 'JNbot Client',
  [MinecraftLauncherTypes.FABRIC]: 'Fabric',
  [MinecraftLauncherTypes.OPTIFINE]: 'OptiFine',
  [MinecraftLauncherTypes.FORGE]: 'Forge',
  [MinecraftLauncherTypes.QUILT]: 'Quilt',
  [MinecraftLauncherTypes.LABYMOD]: 'LabyMod',
  [MinecraftLauncherTypes.LUNAR]: 'Lunar',
};

export const loaderName = (flags: MinecraftLauncherTypes) =>
  LOADER_NAMES[flags] ?? 'Vanilla';

/** Modrinth loader of a launcher type, or null when it cannot load mods. */
export const modLoader = (flags: MinecraftLauncherTypes): string | null => {
  switch (flags) {
    case MinecraftLauncherTypes.JNBOT_CLIENT:
    case MinecraftLauncherTypes.FABRIC:
      return 'fabric';
    case MinecraftLauncherTypes.QUILT:
      return 'quilt';
    case MinecraftLauncherTypes.FORGE:
      return 'forge';
    default:
      return null;
  }
};

export const createInstallation = (
  init: Partial<LauncherInstallation> &
    Pick<LauncherInstallation, 'version' | 'launcherFlags'>,
): LauncherInstallation => ({
  id: Math.random().toString(36).slice(2, 10),
  name: loaderName(init.launcherFlags),
  mods: [],
  modPacks: [],
  ...init,
});

export const defaultLauncherSettings = (): LauncherSettings => {
  const installation = createInstallation({
    id: 'default',
    version: DEFAULT_MC_VERSION,
    launcherFlags: MinecraftLauncherTypes.JNBOT_CLIENT,
  });
  return { installations: [installation], selected: installation.id, username: '' };
};

type LegacyLauncherOptions = {
  username?: string;
  version?: string;
  launcherFlags?: MinecraftLauncherTypes;
  maxMemoryMB?: number;
  window?: { fullscreen?: boolean };
  extraJvmArgs?: string;
  minecraftDirectory?: string;
};

/**
 * Accepts stored launcher state in any shape and returns valid settings.
 * Pre-installation options (one version + loader) become a single installation;
 * ModHandler moves the old per-version mod lists onto installations.
 */
export const normalizeLauncherSettings = (raw: unknown): LauncherSettings => {
  const fallback = defaultLauncherSettings();
  if (!raw || typeof raw !== 'object') return fallback;
  const stored = raw as Partial<LauncherSettings> & LegacyLauncherOptions;

  if (!Array.isArray(stored.installations)) {
    const installation = createInstallation({
      id: 'default',
      version: stored.version || DEFAULT_MC_VERSION,
      launcherFlags: stored.launcherFlags ?? MinecraftLauncherTypes.JNBOT_CLIENT,
      maxMemoryMB: stored.maxMemoryMB,
      fullscreen: stored.window?.fullscreen,
      extraJvmArgs: stored.extraJvmArgs,
    });
    return {
      installations: [installation],
      selected: installation.id,
      username: stored.username ?? '',
      ...(stored.minecraftDirectory ? { minecraftDirectory: stored.minecraftDirectory } : {}),
    };
  }

  const installations = stored.installations.length
    ? stored.installations
    : fallback.installations;
  return {
    ...stored,
    installations,
    selected: installations.some((i) => i.id === stored.selected)
      ? stored.selected!
      : installations[0].id,
    username: stored.username ?? '',
  };
};

export const selectedInstallation = (settings: LauncherSettings) =>
  settings.installations.find((i) => i.id === settings.selected) ??
  settings.installations[0];
