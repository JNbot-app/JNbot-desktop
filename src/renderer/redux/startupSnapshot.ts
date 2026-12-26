import type { CustomProfile } from '../../common/profiles';
import type {
  AltWithData,
  AppSettings,
  JNdata,
  SettingsObj,
  Stats,
} from '../../main/src/types';

const SNAPSHOT_KEY = 'jnbot_startup_snapshot_v1';
const MAX_SNAPSHOT_BYTES = 1_500_000;

export interface StartupSnapshot {
  profileKey: string;
  JNdata: JNdata;
  customProfiles: CustomProfile[];
  appSettings: AppSettings;
  settings: SettingsObj;
  alts: AltWithData[];
  stats: Stats;
}

const isDesktopClient = (): boolean =>
  typeof window !== 'undefined' && (!window.web || Boolean(window.localBackend));

/**
 * Alts never keep passwords. Older snapshots stored them as `''`, which the
 * backend would now read as "clear the password", so drop the key entirely.
 */
const withoutPassword = <T extends { password?: string } | undefined>(info: T): T => {
  if (!info || !('password' in info)) return info;
  const { password: _password, ...rest } = info;
  return rest as T;
};

const sanitizeAlts = (alts: AltWithData[]): AltWithData[] =>
  alts.map((alt) => ({ ...alt, data: withoutPassword(alt.data) }));

const sanitizeSettings = (settings: SettingsObj): SettingsObj => {
  if (!settings.altData) return settings;
  const altData: SettingsObj['altData'] = {};
  for (const [username, info] of Object.entries(settings.altData))
    altData[username] = withoutPassword(info);
  return { ...settings, altData };
};

export function loadStartupSnapshot(
  expectedProfileKey: string | null,
): StartupSnapshot | null {
  if (!expectedProfileKey || !isDesktopClient()) return null;
  try {
    const raw = window.localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StartupSnapshot> | null;
    if (
      !parsed ||
      parsed.profileKey !== expectedProfileKey ||
      !parsed.JNdata ||
      !Array.isArray(parsed.JNdata.serverList) ||
      parsed.JNdata.serverList.length === 0 ||
      !parsed.settings ||
      !parsed.appSettings
    ) {
      return null;
    }
    return {
      profileKey: parsed.profileKey,
      JNdata: parsed.JNdata,
      customProfiles: Array.isArray(parsed.customProfiles)
        ? parsed.customProfiles
        : [],
      appSettings: parsed.appSettings,
      settings: sanitizeSettings(parsed.settings),
      alts: Array.isArray(parsed.alts) ? sanitizeAlts(parsed.alts) : [],
      stats: parsed.stats ?? ({ alts: {}, scripts: {} } as Stats),
    };
  } catch {
    return null;
  }
}

export function saveStartupSnapshot(state: {
  selectedProfileKey: string | null;
  selectedProfileId: number | null;
  JNdata: JNdata;
  customProfiles: CustomProfile[];
  appSettings: AppSettings;
  settings: SettingsObj;
  alts: AltWithData[];
  stats: Stats;
}): void {
  if (!isDesktopClient()) return;
  if (!state.selectedProfileKey || state.selectedProfileId === null) return;
  if (!Array.isArray(state.JNdata?.serverList) || state.JNdata.serverList.length === 0)
    return;

  try {
    const payload: StartupSnapshot = {
      profileKey: state.selectedProfileKey,
      JNdata: state.JNdata,
      customProfiles: state.customProfiles,
      appSettings: state.appSettings,
      settings: sanitizeSettings(state.settings),
      alts: sanitizeAlts(state.alts),
      stats: state.stats,
    };
    const serialized = JSON.stringify(payload);
    if (serialized.length > MAX_SNAPSHOT_BYTES) return;
    window.localStorage.setItem(SNAPSHOT_KEY, serialized);
  } catch {
    // Storage quota or restricted context — non-fatal.
  }
}

export function clearStartupSnapshot(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SNAPSHOT_KEY);
  } catch {
    // Ignore storage errors.
  }
}
