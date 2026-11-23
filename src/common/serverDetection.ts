import type { ProfileJoinBehaviour } from './mobileClientContract';

/**
 * "Set up a server from its address": a bot joins the server, opens its
 * gamemode menu (or asks /server) and reports what it found. Shared by the
 * desktop profile wizard, the mobile app and the AI assistant (MCP).
 */
export type DetectServerInput = {
  host: string;
  port: number;
  /** A stored alt to look with; needed for premium servers. */
  account?: string;
};

export type DetectedGamemode = { name: string; join: ProfileJoinBehaviour };

export type ServerDetection = {
  /** Only premium accounts can join. */
  onlineMode: boolean;
  /** The Minecraft version the bot joined with. */
  version?: string;
  gamemodes: DetectedGamemode[];
  /** One sentence for the user on what was found. */
  summary: string;
  /** A premium server: look again with a premium account. */
  needsAccount?: boolean;
};

export type ServerDetectionDraft = {
  gamemodes?: string[];
  joinBehaviours?: Record<string, unknown>;
  defaultGamemode?: string;
  appSettingsDefaults?: { version?: string };
};

/**
 * Add the chosen detected gamemodes with their join methods to a profile
 * draft, and the version the bot joined with when none is set yet.
 */
export function applyServerDetection<T extends ServerDetectionDraft>(
  draft: T,
  detection: ServerDetection,
  names: readonly string[] = detection.gamemodes.map(({ name }) => name),
): T {
  const chosen = detection.gamemodes.filter(({ name }) => names.includes(name));
  const gamemodes = [...(draft.gamemodes ?? [])];
  const joinBehaviours = { ...draft.joinBehaviours };
  for (const { name, join } of chosen) {
    if (!gamemodes.some((mode) => mode.toLowerCase() === name.toLowerCase())) gamemodes.push(name);
    joinBehaviours[name.toLowerCase()] = join;
  }
  const version = draft.appSettingsDefaults?.version ?? detection.version;
  return {
    ...draft,
    gamemodes,
    joinBehaviours,
    defaultGamemode: draft.defaultGamemode || chosen[0]?.name || draft.defaultGamemode,
    ...(version && { appSettingsDefaults: { ...draft.appSettingsDefaults, version } }),
  };
}
