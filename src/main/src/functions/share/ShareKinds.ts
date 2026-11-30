import { randomUUID } from 'node:crypto';
import {
  SERVER_ID_PATTERN,
  type ShareDetailSection,
  type ShareEnvelope,
  type ShareInstallInput,
  type ShareItemSummary,
  type ShareKind,
  type ShareListing,
  type ShareMeta,
  type SharePluginPreview,
} from '../../../../common/share';
import type { CustomProfile } from '../../../../common/profiles';
import {
  TRIGGER_ACTION_TYPES,
  TRIGGER_EVENTS,
  describeTrigger,
  type Trigger,
  type TriggerAction,
} from '../../../../common/triggers';
import type { Chain, ChainStep, MacroCode, MacroInfo } from '../../types';
import { chainNextLabel, normalizeChainStep, type ChainNext } from '../../../../common/chains';
import type Macros_ from '../Macros';
import type { PortablePlugin, PortablePluginPreview } from '../Macros';
import type ProfileTransfer from '../ProfileTransfer';
import type Settings_ from '../Settings';
import type { ProfileScript } from '../../../../common/profileScripts';
import generateUID from '../../../UID';
import { getPlatform } from '../../platform';
import { checksumOfCode, deobfuscateCodeFromBase64 } from '../scriptObfuscate';
import { pluginContentDigest, pluginSecurity, publisherFingerprint, type PluginProvenance } from '../signing';

export interface ShareContext {
  settings: Settings_;
  macros: Macros_;
  profileTransfer: ProfileTransfer;
}

export type Envelope = ShareEnvelope<unknown, PortablePlugin>;

export interface BuiltShare {
  meta: Omit<ShareMeta, 'createdAt' | 'minAppVersion' | 'servers'>;
  payload: unknown;
  plugins: PortablePlugin[];
  /** Looks for the marketplace card. */
  listing?: Pick<ShareListing, 'color' | 'serverId'>;
  /** Banner source (https URL or data URI); uploaded as an image. */
  banner?: string;
}

interface ShareKindHandler {
  build(ref: string, ctx: ShareContext, profileKey?: string): Promise<BuiltShare>;
  /** Rows for the review panel; defaults to the envelope's plugins. */
  preview?(envelope: Envelope, ctx: ShareContext, profileKey?: string): SharePluginPreview[];
  /** What gets added besides the plugins, shown before installing. */
  describe?(envelope: Envelope): ShareDetailSection[];
  /**
   * Install and return the local reference (plugin id, folder, profile key, ...).
   * With `existingRef` the share updates that item in place.
   */
  install(
    envelope: Envelope,
    input: ShareInstallInput & { existingRef?: string },
    ctx: ShareContext,
  ): Promise<string>;
}

const codeText = (code: MacroCode): string =>
  typeof (code as { code?: unknown }).code === 'string'
    ? (code as { code: string }).code
    : JSON.stringify(code, null, 2);

const hexColor = (value: unknown) =>
  typeof value === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(value) ? value : undefined;

/** Banner and accent colour of a plugin, for its card. */
const pluginLooks = (info: MacroInfo) => ({
  banner: info.banner,
  listing: { color: hexColor(info.theme?.primaryColor) },
});

const pluginItem = (info: MacroInfo): ShareItemSummary => ({
  name: info.name.slice(0, 100),
  type: info.scriptType,
  ...(info.description ? { description: info.description.slice(0, 300) } : {}),
});

/** Bot-extension plugins only run on desktop. */
const pluginOptions = () => ({ allowDesktopTypes: getPlatform().platform !== 'mobile' });

const networkOf = (info: MacroInfo) => (info.network?.length ? { network: info.network.slice(0, 50) } : {});

function previewRow(preview: PortablePluginPreview): SharePluginPreview {
  const { package: item } = preview;
  return {
    ownerId: item.source.ownerId,
    pluginId: item.source.pluginId,
    revision: item.revision,
    name: item.bundle.info.name,
    description: item.bundle.info.description,
    scriptType: item.bundle.info.scriptType,
    ...networkOf(item.bundle.info),
    state: preview.state,
    verification: preview.verification,
    publisherName: preview.publisherName,
    fingerprint: preview.fingerprint,
    reason: preview.reason,
    code: codeText(item.bundle.code),
  };
}

const profileScripts = (ctx: ShareContext, profileKey: string): ProfileScript[] =>
  ctx.settings.JNdata?.data?.[profileKey]?.scripts ?? [];

/** Package of a script that may only exist inside its profile. */
async function exportProfileScript(script: ProfileScript, ctx: ShareContext): Promise<PortablePlugin | null> {
  const exported = await ctx.settings.profiles.scripts?.bundleForExport(script);
  if (!exported) return null;
  const { bundle, signature } = exported;
  const code = deobfuscateCodeFromBase64(bundle.codeObf) as MacroCode;
  return {
    version: 1,
    source: { ownerId: generateUID(), pluginId: bundle.info.pluginId },
    revision: pluginContentDigest(bundle.info, code),
    exportedAt: Date.now(),
    bundle: { format: 'jnbot-plugin', version: 2, info: bundle.info, code, signature },
  };
}

/**
 * Plugins to bundle: scripts of `profileKey` too, so the share also works on
 * profiles that do not have them.
 */
async function exportPlugins(
  pluginIds: Iterable<string>,
  ctx: ShareContext,
  profileKey?: string,
): Promise<PortablePlugin[]> {
  const scripts = profileKey ? profileScripts(ctx, profileKey) : [];
  const plugins = await Promise.all(
    [...new Set(pluginIds)].map(async (pluginId) => {
      const script = scripts.find((item) => item.pluginId === pluginId);
      const exported = script && (await exportProfileScript(script, ctx));
      if (exported) return exported;
      return ctx.macros.findPlugin(pluginId) ? ctx.macros.exportPortablePlugin(pluginId, { sign: true }) : null;
    }),
  );
  return plugins.filter((item): item is PortablePlugin => !!item);
}

/** The version of a bundled plugin you already have, and how it compares. */
interface LocalPlugin {
  pluginId: string;
  state: 'identical' | 'update' | 'conflict';
  inProfile?: boolean;
}

const localDigest = (ctx: ShareContext, pluginId: string) => {
  const info = ctx.macros.findPlugin(pluginId);
  const code = info && ctx.macros.readPlugin(pluginId);
  return code ? pluginContentDigest(info, code) : undefined;
};

/** Still exactly what an import wrote (older records only know whether it was edited). */
const unedited = (ctx: ShareContext, pluginId: string, provenance: PluginProvenance) =>
  provenance.importSource?.contentDigest
    ? localDigest(ctx, pluginId) === provenance.importSource.contentDigest
    : provenance.status !== 'modified';

/**
 * Finds your version of a bundled plugin: a script of one of `profileKeys`,
 * a copy an earlier install made of it, or the plugin with the same id. A copy
 * from this publisher wins over the same id, so updates follow the copy.
 */
function localPlugin(
  item: PortablePlugin,
  ctx: ShareContext,
  profileKeys: string[],
  provenance: Record<string, PluginProvenance>,
): LocalPlugin | undefined {
  const { pluginId } = item.source;
  // Scripts linked to the library are compared as library plugins below.
  const script = profileKeys
    .flatMap((key) => profileScripts(ctx, key))
    .find((entry) => entry.pluginId === pluginId && entry.source.kind !== 'plugin');
  if (script) {
    // Without a checksum the profile's version cannot be compared; it wins, as it always did.
    const same = !script.checksum || script.checksum === checksumOfCode(item.bundle.code);
    return { pluginId, state: same ? 'identical' : 'conflict', inProfile: true };
  }
  if (localDigest(ctx, pluginId) === item.revision) return { pluginId, state: 'identical' };

  const publicKey = item.bundle.signature?.publicKey;
  const fingerprint = publicKey ? publisherFingerprint(publicKey) : undefined;
  const fromPublisher = (record?: PluginProvenance) => !!fingerprint && record?.fingerprint === fingerprint;
  const copies = Object.entries(provenance).filter(
    ([id, record]) =>
      id !== pluginId &&
      record.importSource?.pluginId === pluginId &&
      (fromPublisher(record) || record.importSource.revision === item.revision) &&
      !!ctx.macros.findPlugin(id),
  );
  const same = copies.find(([id, record]) => record.importSource!.revision === item.revision && unedited(ctx, id, record));
  if (same) return { pluginId: same[0], state: 'identical' };

  const [targetId, target] = copies[0] ?? (ctx.macros.findPlugin(pluginId) ? [pluginId, provenance[pluginId]] : []);
  if (!targetId) return undefined;
  const update = !!target?.importSource && fromPublisher(target) && unedited(ctx, targetId, target);
  return { pluginId: targetId, state: update ? 'update' : 'conflict' };
}

/**
 * Review rows for the bundled plugins, compared with what you have (scripts of
 * `profileKeys` included). Invalid and unsupported plugins keep their state.
 */
export function previewPlugins(envelope: Envelope, ctx: ShareContext, profileKeys: string[] = []): SharePluginPreview[] {
  const provenance = pluginSecurity().listProvenance();
  return ctx.macros.previewPortablePlugins(envelope.plugins, pluginOptions()).map((preview, index) => {
    const row = previewRow(preview);
    if (row.state === 'invalid' || row.state === 'unsupported') return row;
    const local = localPlugin(envelope.plugins[index], ctx, profileKeys, provenance);
    return { ...row, state: local?.state ?? 'new', ...(local?.inProfile ? { inProfile: true } : {}) };
  });
}

/** Rows for a chain or trigger: plugins you already have exactly are not worth a row. */
const previewForProfile = (envelope: Envelope, ctx: ShareContext, profileKey?: string) =>
  previewPlugins(envelope, ctx, profileKey ? [profileKey] : envelope.meta.servers).filter(
    (row) => row.state !== 'identical',
  );

/**
 * Applies the user's decisions to the bundled plugins. `ids` maps every shared
 * plugin id to the local one the share should use (your version when you kept
 * it, the copy when one was installed); `added` holds the library plugins that
 * now are the shared version.
 */
async function installPlugins(
  envelope: Envelope,
  input: ShareInstallInput,
  ctx: ShareContext,
  profileKeys: string[] = [],
): Promise<{ ids: Map<string, string>; added: Set<string> }> {
  const provenance = pluginSecurity().listProvenance();
  const ids = new Map<string, string>();
  const added = new Set<string>();
  const packages: PortablePlugin[] = [];
  const decisions: Parameters<ShareContext['macros']['importPortablePlugins']>[1] = [];
  for (const item of envelope.plugins) {
    const { ownerId, pluginId } = item.source;
    const local = localPlugin(item, ctx, profileKeys, provenance);
    if (local?.state === 'identical') {
      ids.set(pluginId, local.pluginId);
      if (!local.inProfile) added.add(local.pluginId);
      continue;
    }
    const decision = input.decisions.find(
      (entry) => entry.ownerId === ownerId && entry.pluginId === pluginId && entry.revision === item.revision,
    );
    let action = decision?.action ?? 'skip';
    // A profile's script is never overwritten, and a copy of nothing is just an install.
    if (action === 'replace' && local?.inProfile) action = 'keep-both';
    if (action === 'keep-both' && !local) action = 'replace';
    if (action === 'skip') {
      if (local) ids.set(pluginId, local.pluginId);
      continue;
    }
    packages.push(item);
    decisions.push({ ...decision!, action, ...(action === 'replace' && local ? { targetPluginId: local.pluginId } : {}) });
  }
  if (!packages.length) return { ids, added };
  const result = await ctx.macros.importPortablePlugins(packages, decisions, pluginOptions());
  if (result.failed.length) {
    throw new Error(result.failed.map((item) => item.error).join('\n'));
  }
  for (const item of result.installed) {
    ids.set(item.sourcePluginId, item.installedPluginId);
    added.add(item.installedPluginId);
  }
  for (const item of result.skipped) {
    if (!item.upToDate) continue;
    ids.set(item.pluginId, item.pluginId);
    added.add(item.pluginId);
  }
  return { ids, added };
}

/** Turn newly installed UI extensions on for the profile they were installed from. */
function enableExtensions(ctx: ShareContext, pluginIds: Iterable<string>, profileKey?: string) {
  if (!profileKey) return;
  const patches = [...pluginIds]
    .filter((pluginId) => ctx.macros.readPluginInfo(pluginId)?.scriptType === 'profileUi')
    .map((pluginId) => ({ path: ['pluginData', pluginId, 'extension'], value: true }));
  if (patches.length) ctx.settings.updateProfileSettings(profileKey, patches);
}

function profileSettings(ctx: ShareContext, profileKey?: string) {
  if (!profileKey) throw new Error('A profile is required.');
  return ctx.settings.getProfileSettings(profileKey);
}

const NOTHING_INSTALLED = 'Nothing was installed.';

const isText = (value: unknown, max = 200): value is string =>
  typeof value === 'string' && value.length <= max;

/** Display name of a plugin bundled in the share, by its shared id. */
const pluginName = (envelope: Envelope, pluginId: string) =>
  envelope.plugins.find((item) => item.source.pluginId === pluginId)?.bundle.info.name ??
  `Missing plugin (${pluginId})`;

const plugin: ShareKindHandler = {
  async build(pluginId, ctx) {
    const plugins = await exportPlugins([pluginId], ctx);
    if (!plugins.length) throw new Error('Plugin not found.');
    const { info } = plugins[0].bundle;
    return {
      meta: { title: info.name, description: info.description ?? '', items: [pluginItem(info)] },
      payload: {},
      plugins,
      ...pluginLooks(info),
    };
  },
  async install(envelope, input, ctx) {
    if (envelope.plugins.length !== 1) throw new Error('Invalid plugin share.');
    const { ids, added } = await installPlugins(envelope, input, ctx);
    const localId = ids.get(envelope.plugins[0].source.pluginId);
    if (!localId || !added.has(localId)) throw new Error(NOTHING_INSTALLED);
    enableExtensions(ctx, [localId], input.profileKey);
    return localId;
  },
};

const bundle: ShareKindHandler = {
  async build(folder, ctx) {
    const pluginIds = Object.entries(ctx.settings.shared.pluginMetadata ?? {})
      .filter(([, metadata]) => metadata?.folder === folder)
      .map(([pluginId]) => pluginId);
    const plugins = await exportPlugins(pluginIds, ctx);
    if (!plugins.length) throw new Error('This folder has no plugins to share.');
    const cover = plugins.find((item) => item.bundle.info.banner)?.bundle.info ?? plugins[0].bundle.info;
    return {
      meta: {
        title: folder,
        description: '',
        items: plugins.map((item) => pluginItem(item.bundle.info)),
      },
      payload: {},
      plugins,
      ...pluginLooks(cover),
    };
  },
  describe(envelope) {
    return [
      {
        title: 'Bundle',
        rows: [
          { label: 'Folder', value: envelope.meta.title },
          { label: 'Plugins', value: String(envelope.plugins.length) },
        ],
      },
    ];
  },
  async install(envelope, input, ctx) {
    const folder = input.existingRef ?? envelope.meta.title.trim().slice(0, 100);
    const { added } = await installPlugins(envelope, input, ctx);
    if (!added.size) throw new Error(NOTHING_INSTALLED);
    enableExtensions(ctx, added, input.profileKey);
    const pluginMetadata = { ...ctx.settings.shared.pluginMetadata };
    for (const pluginId of added) pluginMetadata[pluginId] = { ...pluginMetadata[pluginId], folder };
    ctx.settings.updateShared({ pluginMetadata }, true);
    return folder;
  },
};

const profile: ShareKindHandler = {
  async build(profileKey, ctx) {
    // Publish the library plugins you edit, not stale imported snapshots of them.
    ctx.settings.profiles.linkLibraryScripts(profileKey);
    // An installed copy's share link is local state, not part of the profile.
    const { share: _share, ...portable } = await ctx.profileTransfer.portableProfile(profileKey);
    return {
      meta: {
        title: portable.data.name,
        description: '',
        items: (portable.scriptBundles ?? []).map(({ info }) => pluginItem(info)),
      },
      payload: portable,
      plugins: [],
      banner: portable.data.icon ?? undefined,
      listing: {
        color: hexColor(portable.data.color),
        // Official profiles install under their server id, which other shares target.
        ...(pluginSecurity().isReviewer() && SERVER_ID_PATTERN.test(portable.id) ? { serverId: portable.id } : {}),
      },
    };
  },
  describe(envelope) {
    const data = (envelope.payload as CustomProfile)?.data;
    if (!data) return [];
    const gamemodes = Array.isArray(data.gamemodes) ? data.gamemodes.map(String) : [];
    return [
      {
        title: 'Profile',
        rows: [
          { label: 'Name', value: String(data.name) },
          { label: 'Server', value: `${data.defaultIp || 'no IP set'}:${data.defaultPort}` },
          ...(gamemodes.length ? [{ label: 'Gamemodes', value: gamemodes.join(', ') }] : []),
          { label: 'Not included', value: 'Your settings, alts and plugin options stay your own' },
        ],
      },
    ];
  },
  preview(envelope, ctx) {
    const portable = envelope.payload as CustomProfile;
    return ctx.settings.profiles.bundleVerifications(portable).map(({ script, info, verification }) => ({
      ownerId: 'profile',
      pluginId: script.id,
      revision: '',
      name: info.name,
      description: info.description,
      scriptType: info.scriptType,
      ...networkOf(info),
      state: verification.status === 'invalid' || verification.status === 'unsupported' ? 'invalid' : 'new',
      verification: verification.status === 'unsupported' ? 'invalid' : verification.status,
      publisherName: verification.publisherName,
      fingerprint: verification.fingerprint,
      reason: verification.reason,
      code: verification.code ? codeText(verification.code) : '',
    }));
  },
  async install(envelope, input, ctx) {
    const portable = envelope.payload as CustomProfile;
    if (!portable?.data || typeof portable.data !== 'object' || !isText(portable.data.name)) {
      throw new Error('Invalid profile share.');
    }
    const official = pluginSecurity().isOfficialPublicKey(envelope.signature.publicKey);
    // An official profile installs under its own id and replaces a local
    // profile with that id, so old local copies turn into the installed one and
    // keep their settings. Others cannot claim a profile you already have.
    const taken = official ? undefined : ctx.settings.profiles.get(portable.id);
    const claimable = SERVER_ID_PATTERN.test(portable.id) && (!taken || taken.share?.id === input.id);
    const id = input.existingRef ?? (claimable ? portable.id : `shared-${input.id}`);
    const materialized = await ctx.settings.profiles.materializeSyncedProfile({
      ...structuredClone(portable),
      id,
      predefined: false,
      sourceProfileId: undefined,
      remoteSource: undefined,
      share: { id: input.id, official },
      data: { ...structuredClone(portable.data), id },
    });
    ctx.settings.profiles.upsert(materialized);
    return id;
  },
};

type SharedChain = {
  name: string;
  description?: string;
  gamemode?: string | null;
  steps: ChainStep[];
  setup?: string;
  config?: Chain['config'];
};

/** Longest setup code a shared chain may carry. */
const MAX_SETUP_LENGTH = 50_000;

const isNext = (value: unknown) => value === undefined || isText(value, 60);

/** Steps exactly as they run: overrides and outcomes travel with the share. */
const isSharedStep = (step: any): step is ChainStep =>
  isText(step?.name) &&
  isText(step?.scriptId) &&
  isText(String(step?.id), 60) &&
  (step.options === undefined || (typeof step.options === 'object' && !Array.isArray(step.options))) &&
  isNext(step.onSuccess) &&
  isNext(step.onFail);

const chain: ShareKindHandler = {
  async build(chainId, ctx, profileKey) {
    const scripts = profileSettings(ctx, profileKey).scripts ?? {};
    const source = scripts.chains?.[chainId] as Chain | undefined;
    if (!source) throw new Error('Chain not found.');
    const options = scripts[chainId] ?? {};
    const name = String(options.name ?? source.name ?? 'Chain').slice(0, 100);
    const description = String(options.description ?? '').slice(0, 300);
    const stripped =
      options.altRange || options.withTags?.length || options.ignoreAlts?.length
        ? ['Alt range, tags and ignored alts']
        : [];
    return {
      meta: {
        title: name,
        description,
        items: source.chains.map((step) => ({ name: step.name.slice(0, 100), type: 'action' })),
        stripped,
      },
      payload: {
        name,
        description,
        gamemode: options.gamemode ?? null,
        steps: source.chains.map(normalizeChainStep),
        ...(source.setup?.trim() ? { setup: source.setup } : {}),
        ...(source.config?.length ? { config: source.config } : {}),
      } satisfies SharedChain,
      plugins: await exportPlugins(source.chains.map((step) => step.scriptId), ctx, profileKey),
    };
  },
  preview: previewForProfile,
  describe(envelope) {
    const payload = envelope.payload as Partial<SharedChain> | undefined;
    const steps = Array.isArray(payload?.steps) ? payload.steps : [];
    const outcome = (label: string, next?: ChainNext) =>
      next && next !== 'next' ? ` · ${label}: ${chainNextLabel(next, steps).toLowerCase()}` : '';
    return [
      {
        title: String(payload?.name ?? 'Chain'),
        rows: [
          ...(payload?.gamemode ? [{ label: 'Gamemode', value: String(payload.gamemode) }] : []),
          ...steps.map((step, index) => ({
            label: `Step ${index + 1}`,
            value: `${step.name}: runs ${pluginName(envelope, step.scriptId)}${outcome(
              'if it works',
              step.onSuccess,
            )}${outcome('if it fails', step.onFail)}`,
          })),
          { label: 'Runs on', value: 'Your alts — set the alt range in the chain settings' },
        ],
      },
      ...(typeof payload?.setup === 'string'
        ? [{ title: 'Setup code', rows: [], code: payload.setup }]
        : []),
    ];
  },
  async install(envelope, input, ctx) {
    const payload = envelope.payload as Partial<SharedChain> | undefined;
    const steps: unknown[] = Array.isArray(payload?.steps) ? payload.steps : [];
    if (
      !isText(payload?.name, 100) ||
      (payload.description !== undefined && !isText(payload.description, 300)) ||
      steps.length > 200 ||
      !steps.every(isSharedStep) ||
      (payload.setup !== undefined && !isText(payload.setup, MAX_SETUP_LENGTH)) ||
      (payload.config !== undefined && !Array.isArray(payload.config))
    ) {
      throw new Error('Invalid chain share.');
    }
    const scripts = profileSettings(ctx, input.profileKey).scripts ?? {};
    const { ids } = await installPlugins(envelope, input, ctx, [input.profileKey!]);
    const id = input.existingRef ?? randomUUID();
    const chainSteps = (steps as ChainStep[]).map((step) => ({
      ...normalizeChainStep(step),
      scriptId: ids.get(step.scriptId) ?? step.scriptId,
    }));
    ctx.settings.updateProfileSettings(input.profileKey!, [
      {
        path: ['scripts', 'chains', id],
        value: {
          id,
          name: payload.name,
          chains: chainSteps,
          ...(payload.setup ? { setup: payload.setup } : {}),
          ...(payload.config?.length ? { config: payload.config } : {}),
        },
      },
      {
        path: ['scripts', id],
        // An update keeps your own options (alt range, tags, gamemode).
        value: {
          ...(isText(payload.gamemode) ? { gamemode: payload.gamemode } : {}),
          ...(input.existingRef ? scripts[id] : {}),
          name: payload.name,
          ...(payload.description ? { description: payload.description } : {}),
        },
      },
    ]);
    return id;
  },
};

/**
 * Rebuilds an action from known fields only. Webhooks and file paths are
 * secrets / machine specific, so they are never shared.
 */
function sanitizeAction(action: TriggerAction): TriggerAction {
  switch (action.type) {
    case 'discord':
      return { type: 'discord', webhook: '' };
    case 'log':
      return { type: 'log', directory: '' };
    case 'chat':
      return { type: 'chat', message: String(action.message ?? '').slice(0, 256) };
    case 'scriptAction':
      return { type: 'scriptAction', id: String(action.id ?? '') };
    default:
      return { type: 'notification' };
  }
}

function actionText(action: TriggerAction, envelope: Envelope): string {
  const name = TRIGGER_ACTION_TYPES[action.type].name;
  switch (action.type) {
    case 'chat':
      return `${name}: "${action.message}"`;
    case 'scriptAction':
      return `${name}: ${pluginName(envelope, action.id)}`;
    case 'discord':
      return `${name} (add your own webhook)`;
    case 'log':
      return `${name} (choose your own folder)`;
    default:
      return name;
  }
}

const trigger: ShareKindHandler = {
  async build(triggerId, ctx, profileKey) {
    const source = (profileSettings(ctx, profileKey).triggers ?? []).find(
      (item: Trigger) => item.id === triggerId,
    ) as Trigger | undefined;
    if (!source) throw new Error('Trigger not found.');
    const stripped = [
      ...(source.actions.some((action) => action.type === 'discord') ? ['Discord webhook'] : []),
      ...(source.actions.some((action) => action.type === 'log') ? ['Log directory'] : []),
      ...(source.alts?.length || source.tags?.length ? ['Selected alts and tags'] : []),
    ];
    const { id: _id, alts: _alts, tags: _tags, ...rest } = source;
    const name = describeTrigger(source).slice(0, 100);
    return {
      meta: {
        title: name,
        description: '',
        items: [
          {
            name,
            type: TRIGGER_EVENTS[source.event]?.name ?? source.event,
            description: `Then: ${source.actions.map((action) => TRIGGER_ACTION_TYPES[action.type]?.name ?? action.type).join(', ')}`.slice(0, 300),
          },
        ],
        stripped,
      },
      payload: { triggers: [{ ...rest, actions: source.actions.map(sanitizeAction) }] },
      plugins: await exportPlugins(
        source.actions.flatMap((action) => (action.type === 'scriptAction' ? [action.id] : [])),
        ctx,
        profileKey,
      ),
    };
  },
  preview: previewForProfile,
  describe(envelope) {
    const incoming = (envelope.payload as { triggers?: Trigger[] })?.triggers;
    return (Array.isArray(incoming) ? incoming : []).map((item) => {
      const event = TRIGGER_EVENTS[item.event];
      const actions = (Array.isArray(item.actions) ? item.actions : []).map(sanitizeAction);
      return {
        title: describeTrigger(item),
        rows: [
          { label: 'When', value: event ? `${event.name} — ${event.description}` : String(item.event) },
          ...(item.filter && event?.filter ? [{ label: event.filter.label, value: String(item.filter) }] : []),
          ...(item.cooldown ? [{ label: 'Cooldown', value: `${item.cooldown}s per bot` }] : []),
          ...actions.map((action, index) => ({
            label: actions.length > 1 ? `Action ${index + 1}` : 'Action',
            value: actionText(action, envelope),
          })),
          { label: 'Runs on', value: 'All bots — on as soon as it is installed' },
        ],
      };
    });
  },
  async install(envelope, input, ctx) {
    const incoming = (envelope.payload as { triggers?: unknown })?.triggers;
    const item = Array.isArray(incoming) && incoming.length === 1 ? (incoming[0] as Trigger) : undefined;
    if (!item || !Object.hasOwn(TRIGGER_EVENTS, item.event) || !Array.isArray(item.actions) || item.actions.length > 20) {
      throw new Error('Invalid trigger share.');
    }
    const current: Trigger[] = profileSettings(ctx, input.profileKey).triggers ?? [];
    const previous = current.find((existing) => existing.id === input.existingRef);
    const { ids } = await installPlugins(envelope, input, ctx, [input.profileKey!]);
    // An update keeps your own state, alts, tags, webhooks and log folders.
    const next: Trigger = {
      id: previous?.id ?? randomUUID(),
      event: item.event,
      enabled: previous?.enabled ?? true,
      actions: item.actions.map((raw, index) => {
        const action = sanitizeAction(raw);
        if (action.type === 'scriptAction') return { ...action, id: ids.get(action.id) ?? action.id };
        const kept = previous?.actions[index];
        return (action.type === 'discord' || action.type === 'log') && kept?.type === action.type ? kept : action;
      }),
      ...(isText(item.filter, 1000) ? { filter: item.filter } : {}),
      ...(Number.isFinite(item.cooldown) ? { cooldown: item.cooldown } : {}),
      ...(isText(item.name, 100) ? { name: item.name } : {}),
      ...(previous?.alts ? { alts: previous.alts } : {}),
      ...(previous?.tags ? { tags: previous.tags } : {}),
    };
    ctx.settings.updateProfileSettings(input.profileKey!, {
      path: ['triggers'],
      value: previous ? current.map((existing) => (existing === previous ? next : existing)) : [...current, next],
    });
    return next.id;
  },
};

export const SHARE_KIND_HANDLERS: Record<ShareKind, ShareKindHandler> = {
  plugin,
  bundle,
  profile,
  chain,
  trigger,
};
