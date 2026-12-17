import { McpInputError } from '../../../../common/mcp';
import { createCustomProfile } from '../../../../common/createCustomProfile';
import { parseProfileAdvanced } from '../../../../common/profileCreation';
import {
  gamemodeKey,
  generateProfileId,
  normalizeProfileGamemodes,
  profileFromJNdata,
  type CustomProfile,
} from '../../../../common/profiles';
import type { ProfileScript } from '../../../../common/profileScripts';
import { enabledExtensions } from '../../../../common/uiExtension';
import { newTagId, TAG_COLOR_PALETTE } from '../../../../common/altTags';
import { isProfileSpecificSetting, pickProfileSpecific, PROFILE_SPECIFIC_APP_SETTINGS } from '../../../../common/appSettingsSchema';
import type { AltTag, AltWithData, AppSettings, GamemodeJoinBehaviour, JNdataDataSection, JNdataServer } from '../../types';
import type ScriptHandler from '../ScriptHandler';
import type { Snapshotter } from './McpChanges';

/** App-wide settings assistants may read. Secrets (webhooks, AI keys, publisher identity) stay out. */
const READABLE_GLOBAL_SETTINGS = new Set([
  'theme', 'locale', 'allowPrereleaseUpdates', 'preventSleep', 'reduceMotion', 'pluginEditorCommand',
  'desktopBackgroundMode', 'autoUpdateShares', 'captcha_prompt', 'render_distance', 'reduced_events',
  'auto_ping_servers', 'optimistic_join_gamemode', 'script_console_logging', 'logging_dir',
  'discord_on_startup', 'worker_optimize_for_size', 'notification_on', 'script_finished_sound', 'gkit_ready',
]);
const isReadableGlobalSetting = (key: string) => READABLE_GLOBAL_SETTINGS.has(key) || key.startsWith('pathfinder_');

type JoinInput = Exclude<GamemodeJoinBehaviour, { kind: 'action' }> | { kind: 'action'; pluginId: string };

export type ProfileInput = {
  profileKey?: string;
  copyFrom?: string;
  name?: string;
  host?: string;
  port?: number;
  onlineMode?: boolean;
  shortName?: string;
  icon?: string | null;
  color?: string;
  ips?: string[];
  gamemodes?: string[];
  kitGamemodes?: string[];
  defaultGamemode?: string;
  ranksGkits?: Record<string, { ranks?: Record<string, { price: number; color: string }>; gkits?: Record<string, number> } | null>;
  joinBehaviours?: Record<string, JoinInput | null>;
  scripts?: Array<{ pluginId: string; hidden?: boolean }>;
  disallowedPlugins?: string[];
  botExtension?: string | null;
  profileUi?: string[];
  appSettingsDefaults?: Record<string, unknown>;
  dryRun?: boolean;
};

export type AltsInput = {
  upsert?: Array<{
    account: string;
    rename?: string;
    premium?: boolean;
    ranks?: Record<string, string | null>;
    gkits?: Record<string, string[]>;
  }>;
  remove?: string[];
  tags?: TagInput[];
};

export type TagInput = {
  name: string;
  rename?: string;
  color?: string;
  /** The tag's full alt list. */
  alts?: string[];
  add?: string[];
  remove?: string[];
  delete?: boolean;
};

/** Why an assistant may not edit a profile: something else owns and replaces its contents. */
export function readOnlyReason(profile: CustomProfile): string | undefined {
  if (profile.share)
    return profile.share.official
      ? 'It is a built-in profile from the marketplace; updates replace it.'
      : 'It was installed from a share link; updates replace it.';
  if (profile.sourceProfileId) return `It follows profile ${profile.sourceProfileId}, which provides its settings.`;
  if (profile.remoteSource) return 'It is synced from another device; the next sync replaces it.';
  return undefined;
}

const newScriptId = () => `s_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const byKey = <T>(record: Record<string, T>) => new Map(Object.entries(record).map(([key, value]) => [gamemodeKey(key), value]));

/** Re-key a per-gamemode record by the profile's gamemode labels, as save_profile and save_alts take them. */
const byLabel = <T>(record: Record<string, T>, gamemodes: string[] = []) => {
  const labels = new Map(gamemodes.map((label) => [gamemodeKey(label), label]));
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [labels.get(gamemodeKey(key)) ?? key, value]));
};

/** Older profiles store `rgb(r,g,b)`; reads return the hex form writes accept. */
const hexColor = (color: string | undefined) => {
  const rgb = color?.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  return rgb ? `#${rgb.slice(1, 4).map((part) => Number(part).toString(16).padStart(2, '0')).join('')}` : color;
};

/** Profile settings as save_app_settings takes them: only known keys, port as a number. */
const profileSettings = (settings: Partial<AppSettings> | undefined) => {
  const picked = pickProfileSpecific(settings);
  if (picked.port !== undefined) picked.port = Number(picked.port) as AppSettings['port'];
  return picked;
};

/** Profile and alt editing for assistants, through the same validation as the profile wizard and alt editor. */
export class McpProfiles {
  constructor(private readonly scriptHandler: ScriptHandler) {}

  private get settings() {
    return this.scriptHandler.settings;
  }

  /** Undo snapshots: a whole profile, a profile's alts with their tags, or the user's app settings for a profile. */
  readonly snapshotters: Record<'profile' | 'alts' | 'appSettings', Snapshotter> = {
    appSettings: {
      read: (profileKey) => this.settings.getProfileAppSettingOverrides(profileKey),
      write: (profileKey, value) => this.settings.replaceProfileAppSettings(profileKey, (value ?? {}) as Partial<AppSettings>),
    },
    profile: {
      read: (profileKey) => structuredClone(this.settings.profiles.get(profileKey)),
      write: (profileKey, value) =>
        value ? this.settings.profiles.upsert(value as CustomProfile) : this.settings.profiles.remove(profileKey),
    },
    alts: {
      read: (profileKey) => ({
        alts: this.settings.getAltsWithDataForProfile(profileKey, { withPasswords: true }),
        altTags: this.settings.getProfileSettings(profileKey).altTags ?? [],
      }),
      write: (profileKey, value) => {
        const { alts, altTags } = (value ?? { alts: [], altTags: [] }) as { alts: AltWithData[]; altTags: unknown };
        this.settings.setAltsForProfile(profileKey, alts);
        this.settings.updateProfileSettings(profileKey, { path: ['altTags'], value: altTags });
      },
    },
  };

  list(profileKeys: string[]) {
    return profileKeys.map((profileKey) => {
      const profile = this.settings.profiles.get(profileKey);
      const reason = profile && readOnlyReason(profile);
      return {
        profileKey,
        name: this.settings.JNdata.data[profileKey]?.name,
        editable: Boolean(profile && !reason),
        ...(reason ? { readOnly: reason } : {}),
      };
    });
  }

  /** The profile as the assistant edits it: plugin references by pluginId, no bundled code. */
  view(profileKey: string, profile = this.settings.profiles.get(profileKey)) {
    const data: JNdataDataSection | undefined = profile && !profile.sourceProfileId
      ? { ...profile.data, scripts: profile.scripts, botExtensionAction: profile.botExtensionAction, profileUiActions: profile.profileUiActions, disallowedPlugins: profile.disallowedPlugins }
      : this.settings.JNdata.data[profileKey];
    if (!data) throw new McpInputError('Unknown profile.', { field: 'profileKey', correction: 'Use a profileKey from get_profile.' });
    const ranksGkits: JNdataServer = (profile && !profile.sourceProfileId ? profile.gamemodes : this.settings.JNdata.servers[profileKey]) ?? {};
    const names = new Map(this.scriptHandler.macros.toList().map((plugin) => [plugin.pluginId, plugin.name]));
    const ref = (script: ProfileScript) => ({
      pluginId: script.pluginId,
      name: names.get(script.pluginId),
      ...(script.source.kind !== 'plugin' ? { source: script.source.kind } : {}),
    });
    const reason = profile ? readOnlyReason(profile) : 'It is not a local profile.';
    return {
      profileKey,
      editable: !reason,
      ...(reason ? { readOnly: reason } : {}),
      name: data.name,
      shortName: data.shortName,
      // Inline images are large and useless to the assistant.
      icon: data.icon?.startsWith('data:') ? '(inline image)' : data.icon,
      color: hexColor(data.color),
      host: data.defaultIp,
      port: data.defaultPort,
      ips: data.ips,
      onlineMode: Boolean(data.onlineMode),
      gamemodes: data.gamemodes,
      kitGamemodes: data.kitGamemodes,
      defaultGamemode: data.defaultGamemode,
      ranksGkits: byLabel(Object.fromEntries(Object.entries(ranksGkits).map(([mode, { ranks, gkits }]) => [mode, {
        ranks: Object.fromEntries(Object.entries(ranks ?? {}).map(([name, rank]) => [name, { ...rank, color: hexColor(rank.color) }])),
        gkits,
      }])), data.gamemodes),
      joinBehaviours: byLabel(Object.fromEntries(Object.entries(data.joinBehaviours ?? {}).map(([key, join]) => [
        key,
        join.kind === 'action' ? { kind: 'action', ...(join.action ? ref(join.action) : {}) } : join,
      ])), data.gamemodes),
      scripts: [...(data.scripts ?? [])]
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((script) => ({ ...ref(script), ...(script.hidden ? { hidden: true } : {}) })),
      disallowedPlugins: data.disallowedPlugins ?? [],
      botExtension: data.botExtensionAction ? ref(data.botExtensionAction) : null,
      profileUi: (data.profileUiActions ?? []).map(ref),
      appSettingsDefaults: profileSettings(data.appSettingsDefaults),
      ...(this.settings.JNdata.data[profileKey] ? {
        enabledProfileUi: enabledExtensions(
          data.profileUiActions,
          this.scriptHandler.macros.toList(),
          this.settings.getProfileSettings(profileKey)?.pluginData,
          data.disallowedPlugins,
        ).map(({ pluginId, script }) => (script ? ref(script) : { pluginId, name: names.get(pluginId) ?? pluginId })),
        accountCount: this.settings.getAltsWithDataForProfile(profileKey).length,
        appSettings: this.appSettings(profileKey),
      } : {}),
    };
  }

  /** Create (no profileKey), copy (copyFrom) or edit a profile. Validates everything before anything is saved. */
  save(input: ProfileInput): { profileKey?: string; created?: boolean; dryRun?: boolean; profile: ReturnType<McpProfiles['view']> } {
    const serverList = this.settings.JNdata.serverList;
    let profile: CustomProfile;
    if (input.profileKey) {
      const current = this.settings.profiles.get(input.profileKey);
      if (!current) throw new McpInputError('Unknown profile.', { field: 'profileKey', correction: 'Use a profileKey from get_profile.' });
      const reason = readOnlyReason(current);
      if (reason)
        throw new McpInputError(`This profile cannot be edited. ${reason}`, {
          field: 'profileKey',
          correction: `Ask the user whether to make an editable copy: save_profile with copyFrom "${input.profileKey}" and no profileKey.`,
        });
      profile = structuredClone(current);
    } else if (input.copyFrom) {
      if (!this.settings.JNdata.data[input.copyFrom])
        throw new McpInputError('Unknown profile to copy.', { field: 'copyFrom' });
      profile = profileFromJNdata(this.settings.JNdata, input.copyFrom, generateProfileId(serverList), input.name);
      delete profile.data.official;
    } else {
      profile = createCustomProfile(
        { name: input.name ?? '', host: input.host ?? '', port: input.port ?? 25565, onlineMode: input.onlineMode === true },
        serverList,
        [],
      );
    }

    profile = this.apply(profile, input);
    if (input.dryRun) return { dryRun: true, profile: this.view(profile.id, profile) };
    this.settings.profiles.upsert(profile);
    return { profileKey: profile.id, created: !input.profileKey, profile: this.view(profile.id) };
  }

  private apply(profile: CustomProfile, input: ProfileInput): CustomProfile {
    const data = profile.data;
    const currentRanks = byKey(profile.gamemodes ?? {});
    const ranksGkits = input.ranksGkits && Object.fromEntries(
      Object.entries(input.ranksGkits).flatMap(([mode, entry]) => entry
        ? [[gamemodeKey(mode), {
            ranks: entry.ranks ?? currentRanks.get(gamemodeKey(mode))?.ranks ?? {},
            gkits: entry.gkits ?? currentRanks.get(gamemodeKey(mode))?.gkits ?? {},
          }]]
        : []),
    );
    // The shared validator (also used by mobile) checks every field it knows.
    const parsed = parseProfileAdvanced({
      ...pick(input, ['shortName', 'icon', 'color', 'ips', 'gamemodes', 'kitGamemodes', 'defaultGamemode', 'appSettingsDefaults']),
      ...(ranksGkits ? { ranksGkits } : {}),
      ...(input.joinBehaviours ? {
        joinBehaviours: Object.fromEntries(Object.entries(input.joinBehaviours).flatMap(([mode, join]) =>
          join ? [[mode, join.kind === 'action' ? { kind: 'action' } : join]] : [])),
      } : {}),
    }, []);

    if (input.name !== undefined) data.name = input.name.trim();
    if (input.host !== undefined) data.defaultIp = input.host.trim();
    if (input.port !== undefined) data.defaultPort = input.port;
    if (input.onlineMode !== undefined) data.onlineMode = input.onlineMode;
    if (parsed.shortName !== undefined) data.shortName = parsed.shortName;
    if (parsed.icon !== undefined) data.icon = parsed.icon;
    if (parsed.color !== undefined) data.color = parsed.color;
    data.ips = [...new Set([data.defaultIp, ...(parsed.ips ?? data.ips ?? [])].filter(Boolean))];
    if (parsed.gamemodes) data.gamemodes = parsed.gamemodes;
    if (parsed.kitGamemodes) data.kitGamemodes = parsed.kitGamemodes;
    if (parsed.defaultGamemode !== undefined) data.defaultGamemode = parsed.defaultGamemode;
    if (parsed.appSettingsDefaults) data.appSettingsDefaults = pickProfileSpecific(parsed.appSettingsDefaults);

    if (!data.gamemodes.length) throw new McpInputError('A profile needs at least one gamemode.', { field: 'gamemodes' });
    const labels = new Set(data.gamemodes);
    const keys = new Set(data.gamemodes.map(gamemodeKey));
    const unknownMode = (field: string, mode: string) =>
      new McpInputError(`${mode} is not one of the profile's gamemodes.`, { field, correction: `Use one of: ${data.gamemodes.join(', ')}.` });
    for (const mode of input.kitGamemodes ?? []) if (!labels.has(mode)) throw unknownMode('kitGamemodes', mode);
    if (input.defaultGamemode && !labels.has(input.defaultGamemode)) throw unknownMode('defaultGamemode', input.defaultGamemode);
    for (const mode of Object.keys(input.ranksGkits ?? {})) if (!keys.has(gamemodeKey(mode))) throw unknownMode('ranksGkits', mode);
    for (const mode of Object.keys(input.joinBehaviours ?? {})) if (!keys.has(gamemodeKey(mode))) throw unknownMode('joinBehaviours', mode);

    if (input.ranksGkits) {
      const next = Object.fromEntries(currentRanks);
      for (const [mode, entry] of Object.entries(input.ranksGkits)) {
        if (entry) next[gamemodeKey(mode)] = parsed.ranksGkits![gamemodeKey(mode)];
        else delete next[gamemodeKey(mode)];
      }
      profile.gamemodes = next;
    }

    const library = this.scriptHandler.macros.toList();
    const reference = (field: string, pluginId: string, types: string[], existing: ProfileScript[]): ProfileScript => {
      const kept = existing.find((script) => script.pluginId === pluginId);
      if (kept) return kept;
      const plugin = library.find((candidate) => candidate.pluginId === pluginId);
      if (!plugin) throw new McpInputError(`Unknown plugin ${pluginId}.`, { field, correction: 'Use a pluginId from get_plugin mode "list".' });
      if (!types.includes(plugin.scriptType))
        throw new McpInputError(`${plugin.name} is a ${plugin.scriptType} plugin; this needs a ${types.join(' or ')} plugin.`, { field });
      return { id: newScriptId(), pluginId, source: { kind: 'plugin', pluginId } };
    };

    if (input.joinBehaviours) {
      const joins = data.joinBehaviours ?? {};
      const actions = Object.values(joins).flatMap((join) => (join.kind === 'action' && join.action ? [join.action] : []));
      for (const [mode, join] of Object.entries(input.joinBehaviours)) {
        const key = gamemodeKey(mode);
        if (!join) delete joins[key];
        else if (join.kind === 'action') joins[key] = { kind: 'action', action: reference('joinBehaviours', join.pluginId, ['action'], actions) };
        else joins[key] = parsed.joinBehaviours![mode] as GamemodeJoinBehaviour;
      }
      data.joinBehaviours = joins;
    }
    if (input.scripts) {
      if (new Set(input.scripts.map(({ pluginId }) => pluginId)).size !== input.scripts.length)
        throw new McpInputError('A plugin can only be on a profile once.', { field: 'scripts' });
      profile.scripts = input.scripts.map(({ pluginId, hidden }, order) => {
        const { hidden: _hidden, ...script } = reference('scripts', pluginId, ['script', 'action'], profile.scripts ?? []);
        return { ...script, order, ...(hidden ? { hidden } : {}) };
      });
    }
    if (input.disallowedPlugins) {
      const unknown = input.disallowedPlugins.find((id) => !library.some(({ pluginId }) => pluginId === id) && !profile.disallowedPlugins?.includes(id));
      if (unknown) throw new McpInputError(`Unknown plugin ${unknown}.`, { field: 'disallowedPlugins', correction: 'Use a pluginId from get_plugin mode "list".' });
      profile.disallowedPlugins = input.disallowedPlugins;
    }
    if (input.botExtension !== undefined)
      profile.botExtensionAction = input.botExtension === null
        ? undefined
        : reference('botExtension', input.botExtension, ['botExtension', 'action'], profile.botExtensionAction ? [profile.botExtensionAction] : []);
    if (input.profileUi) {
      if (new Set(input.profileUi).size !== input.profileUi.length)
        throw new McpInputError('An extension can only be on a profile once.', { field: 'profileUi' });
      const current = profile.profileUiActions ?? [];
      profile.profileUiActions = input.profileUi.map((pluginId) => reference('profileUi', pluginId, ['profileUi'], current));
    }

    return normalizeProfileGamemodes(profile);
  }

  /** Stored alts without passwords; `query` filters by name. */
  alts(profileKey: string, query?: string, limit = 100) {
    const needle = query?.trim().toLowerCase();
    const tags = this.settings.getProfileSettings(profileKey).altTags ?? [];
    const gamemodes = this.settings.JNdata.data[profileKey]?.gamemodes;
    const matches = this.settings.getAltsWithDataForProfile(profileKey)
      .filter(({ username }) => !needle || username.toLowerCase().includes(needle));
    return {
      tags: tags.map(({ name, color, alts }) => ({ name, color, accounts: alts.length })),
      total: matches.length,
      truncated: matches.length > limit,
      alts: matches.slice(0, limit).map(({ username, data }) => {
        const altTags = tags.filter((tag) => tag.alts.some((name) => name.toLowerCase() === username.toLowerCase()));
        return {
          account: username,
          premium: Boolean(data.premium),
          hasPassword: Boolean(this.settings.getAltPassword(username, profileKey)),
          ranks: byLabel(data.ranks ?? {}, gamemodes),
          gkits: byLabel(data.gkits ?? {}, gamemodes),
          ...(altTags.length ? { tags: altTags.map((tag) => tag.name) } : {}),
        };
      }),
    };
  }

  /** Add, edit and remove alts as one change: when one fails, none are saved. Alts are local, so built-in profiles allow this too. */
  saveAlts(profileKey: string, input: AltsInput) {
    if (!this.settings.JNdata.data[profileKey])
      throw new McpInputError('Unknown profile.', { field: 'profileKey', correction: 'Use a profileKey from get_profile.' });
    const before = this.snapshotters.alts.read(profileKey);
    const events = this.scriptHandler.clientEvents;
    const onlineMode = Boolean(this.settings.JNdata.data[profileKey].onlineMode);
    let account = '';
    try {
      for (account of input.remove ?? []) events.deleteAlt(profileKey, { username: account });
      for (const change of input.upsert ?? []) {
        account = change.account;
        const existing = this.settings.getAltsWithDataForProfile(profileKey)
          .find(({ username }) => username.toLowerCase() === change.account.trim().toLowerCase());
        const ranks: Record<string, string> = Object.fromEntries(byKey(existing?.data.ranks ?? {}));
        for (const [mode, rank] of Object.entries(change.ranks ?? {})) {
          if (rank) ranks[gamemodeKey(mode)] = rank;
          else delete ranks[gamemodeKey(mode)];
        }
        const gkits: Record<string, string[]> = Object.fromEntries(byKey(existing?.data.gkits ?? {}));
        for (const [mode, names] of Object.entries(change.gkits ?? {})) gkits[gamemodeKey(mode)] = names;
        events.upsertAlt(profileKey, {
          originalUsername: existing?.username,
          alt: {
            username: change.rename ?? existing?.username ?? change.account.trim(),
            UID: existing?.UID,
            // Without a password the stored one is kept, as the user set it in the app.
            data: { premium: change.premium ?? existing?.data.premium ?? onlineMode, ranks, gkits },
          },
        });
      }
      account = '';
      // Tags last, so they can use alts added in this call.
      if (input.tags) this.saveTags(profileKey, input.tags);
    } catch (error) {
      this.snapshotters.alts.write(profileKey, before);
      const message = error instanceof Error ? error.message : String(error);
      throw new McpInputError(`${account ? `${account}: ` : ''}${message} Nothing was saved.`, { field: account ? 'upsert' : 'tags' });
    }
    return { profileKey, accountCount: this.settings.getAltsWithDataForProfile(profileKey).length };
  }

  /** Create, edit or delete alt tags by name. */
  private saveTags(profileKey: string, changes: TagInput[]) {
    const accounts = new Map(this.settings.getAltsWithDataForProfile(profileKey).map(({ username }) => [username.toLowerCase(), username]));
    const resolve = (names: string[] = []) => names.map((name) => {
      const account = accounts.get(name.trim().toLowerCase());
      if (!account) throw new Error(`${name} is not an alt of this profile.`);
      return account;
    });
    const tags: AltTag[] = structuredClone(this.settings.getProfileSettings(profileKey).altTags ?? []);
    const find = (name: string) => tags.findIndex((tag) => tag.name.toLowerCase() === name.trim().toLowerCase());
    for (const change of changes) {
      const index = find(change.name);
      if (change.delete) {
        if (index < 0) throw new Error(`There is no tag ${change.name}.`);
        tags.splice(index, 1);
        continue;
      }
      const tag = index >= 0
        ? tags[index]
        : { id: newTagId(), name: change.name.trim(), color: TAG_COLOR_PALETTE[tags.length % TAG_COLOR_PALETTE.length], alts: [] };
      if (change.rename && change.rename.trim().toLowerCase() !== tag.name.toLowerCase()) {
        if (find(change.rename) >= 0) throw new Error(`A tag named ${change.rename} already exists.`);
        tag.name = change.rename.trim();
      }
      if (change.color) tag.color = change.color;
      const removed = new Set((change.remove ?? []).map((name) => name.trim().toLowerCase()));
      tag.alts = [...new Set([...(change.alts ? resolve(change.alts) : tag.alts), ...resolve(change.add)])]
        .filter((name) => !removed.has(name.toLowerCase()));
      if (index < 0) tags.push(tag);
    }
    this.settings.updateProfileSettings(profileKey, { path: ['altTags'], value: tags });
  }

  /** The profile's own app settings: what applies now, and which of them the user changed. */
  appSettings(profileKey: string) {
    const changed = this.settings.getProfileAppSettingOverrides(profileKey);
    return {
      values: profileSettings(this.settings.getProfileAppSettings(profileKey)),
      changed: Object.keys(pickProfileSpecific(changed)),
      profileDefaults: profileSettings(this.settings.JNdata.data[profileKey]?.appSettingsDefaults),
    };
  }

  /** Read-only app-wide settings (not per profile), without secrets. */
  globalAppSettings() {
    return Object.fromEntries(Object.entries(this.settings.sharedAppSettings).filter(([key]) => isReadableGlobalSetting(key)));
  }

  /** Change the user's own values (not the profile's defaults); `reset` goes back to the profile default. */
  saveAppSettings(profileKey: string, values: Record<string, unknown> = {}, reset: string[] = []) {
    if (!this.settings.JNdata.data[profileKey])
      throw new McpInputError('Unknown profile.', { field: 'profileKey', correction: 'Use a profileKey from get_profile.' });
    const unknown = [...Object.keys(values), ...reset].find((key) => !isProfileSpecificSetting(key));
    if (unknown)
      throw new McpInputError(`${unknown} is not a profile setting.`, { field: 'values', correction: `Use: ${PROFILE_SPECIFIC_APP_SETTINGS.join(', ')}.` });
    // Same checks as the profile wizard's default settings.
    const parsed = parseProfileAdvanced({ appSettingsDefaults: values }, []).appSettingsDefaults ?? {};
    if (parsed.version && !this.settings.JNdata.versions.includes(parsed.version))
      throw new McpInputError(`JNbot does not support Minecraft ${parsed.version}.`, { field: 'values', correction: `Use one of: ${this.settings.JNdata.versions.join(', ')}.` });
    const next = { ...this.settings.getProfileAppSettingOverrides(profileKey), ...parsed } as Record<string, unknown>;
    for (const key of reset) delete next[key];
    this.settings.replaceProfileAppSettings(profileKey, next as Partial<AppSettings>);
    return { profileKey, ...this.appSettings(profileKey) };
  }
}

function pick<T extends object, K extends keyof T>(value: T, keys: K[]): Partial<Pick<T, K>> {
  return Object.fromEntries(keys.filter((key) => value[key] !== undefined).map((key) => [key, value[key]])) as Partial<Pick<T, K>>;
}

export default McpProfiles;
