import { chainIdFromPluginId, chainInfo } from '../../../common/chains';
import type { ProfileScript } from '../../../common/profileScripts';
import { isPluginDisallowed } from '../../../common/profiles';
import type { MacroInfo, ProfileScriptSummary, ScriptActionInfo } from '../types';
import type Macros_ from './Macros';
import type Settings_ from './Settings';

type CatalogSettings = Pick<Settings_, 'JNdata' | 'getProfileSettings' | 'profiles'>;
type CatalogMacros = Pick<Macros_, 'toList' | 'getScriptActions'>;

/**
 * The plugins a profile can run: the user's plugin library, the profile's own
 * scripts (`JNdata.data[profileKey].scripts`) and saved chains, minus the
 * plugins the profile blocks.
 */
export default class PluginCatalog {
  constructor(
    private readonly settings: CatalogSettings,
    private readonly macros: CatalogMacros,
    private readonly profileKeyOf: (profileId: number) => string,
  ) {}

  private profileData(profileId: number) {
    return this.settings.JNdata?.data?.[this.profileKeyOf(profileId)];
  }

  private allProfileScripts(profileId: number): ProfileScript[] {
    return (this.profileData(profileId) as { scripts?: ProfileScript[] } | undefined)?.scripts ?? [];
  }

  /** True when the profile explicitly blocks the plugin. */
  isDisallowed(profileId: number, pluginId?: string): boolean {
    return isPluginDisallowed(this.profileData(profileId), pluginId);
  }

  /** The profile script (any source) owning `pluginId`. */
  profileScript(profileId: number, pluginId: string): ProfileScript | undefined {
    return this.allProfileScripts(profileId).find((s) => s.pluginId === pluginId);
  }

  /**
   * The profile's own (`url`/`bundled`) script owning `pluginId`. Scripts that
   * only reference a library plugin are left out: the library has them.
   */
  ownProfileScript(profileId: number, pluginId: string): ProfileScript | undefined {
    return this.ownProfileScripts(profileId).find((s) => s.pluginId === pluginId);
  }

  private ownProfileScripts(profileId: number): ProfileScript[] {
    return this.allProfileScripts(profileId).filter((s) => s.source?.kind !== 'plugin');
  }

  /** The profile's dashboard scripts, in profile order. */
  dashboardScripts(profileId: number): ProfileScript[] {
    return this.allProfileScripts(profileId).filter((s) => !s.hidden);
  }

  /** Whether `pluginId` names a chain, profile script or library plugin. */
  exists(profileId: number, pluginId: string): boolean {
    return (
      !!chainIdFromPluginId(pluginId) ||
      !!this.profileScript(profileId, pluginId) ||
      this.macros.toList().some((m) => m.pluginId === pluginId)
    );
  }

  /** Library scripts (not actions) the profile allows. */
  libraryScripts(profileId: number): MacroInfo[] {
    return this.macros
      .toList()
      .filter((m) => m.scriptType === 'script' && !this.isDisallowed(profileId, m.pluginId));
  }

  /** Library action plugins. */
  libraryActions(): MacroInfo[] {
    return this.macros.getScriptActions();
  }

  /**
   * Metadata of an installed plugin, profile script or chain (`chain:<id>`).
   * Null when the id is unknown or blocked on this profile.
   */
  async info(profileId: number, pluginId: string): Promise<MacroInfo | null> {
    if (this.isDisallowed(profileId, pluginId)) return null;
    const chainId = chainIdFromPluginId(pluginId);
    if (chainId) {
      const { scripts } = this.settings.getProfileSettings(this.profileKeyOf(profileId));
      const chain = scripts?.chains?.[chainId];
      return chain ? (chainInfo(chain, scripts) as MacroInfo) : null;
    }
    const installed = this.macros.toList().find((info) => info.pluginId === pluginId);
    if (installed) return installed;
    const script = this.ownProfileScript(profileId, pluginId);
    if (!script) return null;
    const resolved = await this.settings.profiles?.scripts?.resolveInfo(script);
    return resolved?.info ?? null;
  }

  /**
   * Actions offered to the action pickers (triggers, cooldowns, chains): the
   * library's action plugins plus the profile's own action scripts, tagged
   * `profile: true`. One entry per pluginId, the library copy winning,
   * matching which code an action runs.
   */
  async uiActions(profileId: number): Promise<ScriptActionInfo[]> {
    const byId = new Map<string, ScriptActionInfo>();
    for (const action of [...this.libraryActions(), ...(await this.profileActions(profileId))]) {
      if (!byId.has(action.pluginId) && !this.isDisallowed(profileId, action.pluginId))
        byId.set(action.pluginId, action);
    }
    return [...byId.values()];
  }

  private async profileActions(profileId: number): Promise<ScriptActionInfo[]> {
    const resolver = this.settings.profiles?.scripts;
    if (!resolver) return [];
    const resolved = await Promise.all(this.ownProfileScripts(profileId).map((s) => resolver.resolve(s)));
    return resolved
      .filter((r) => r?.info?.scriptType === 'action')
      .map((r): ScriptActionInfo => ({ ...(r!.info as MacroInfo), profile: true }));
  }

  /** Display info of the allowed dashboard scripts (e.g. Discord's `/run-script`). */
  async dashboardScriptInfos(profileId: number): Promise<ProfileScriptSummary[]> {
    const resolver = this.settings.profiles?.scripts;
    const scripts = this.dashboardScripts(profileId).filter((s) => !this.isDisallowed(profileId, s.pluginId));
    return Promise.all(
      scripts.map(async (s) => {
        const resolved = resolver
          ? await (resolver.resolveInfo ? resolver.resolveInfo(s) : resolver.resolve(s)).catch(() => null)
          : null;
        return {
          id: s.id,
          pluginId: s.pluginId,
          name: resolved?.info?.name ?? s.pluginId,
          description: resolved?.info?.description ?? '',
        };
      }),
    );
  }
}
