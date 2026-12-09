import {
  SHARE_KIND_LABELS,
  defaultPluginAction,
  isProfileShareKind,
  previewBlocked,
  previewNeedsCheck,
  type MarketEntry,
  type ShareInstallInput,
  type ShareKind,
  type SharePreview,
} from '../../../../common/share';
import type ShareService from '../share/ShareService';

/** Code per plugin in an item view; ask for one pluginId to get all of it. */
const CODE_PREVIEW_CHARS = 6_000;
const FULL_CODE_CHARS = 100_000;

export interface MarketSearchArgs {
  query?: string;
  kind?: ShareKind;
  /** Only items made for this profile (or for every profile). */
  profileKey?: string;
  limit?: number;
}

const clip = (text: string | undefined, max: number) =>
  text && text.length > max ? `${text.slice(0, max)}…` : text ?? '';

const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

const searchText = ({ listing }: MarketEntry) =>
  [
    listing.title,
    listing.description,
    listing.publisherName,
    ...listing.items.flatMap((item) => [item.name, item.type, item.description]),
  ].join(' ').toLowerCase();

/** Why a share cannot be installed, in words for the user. */
const blockedReason = (preview: SharePreview) => {
  if (!preview.canInstall) return `It needs JNbot ${preview.meta.minAppVersion} or newer.`;
  if (preview.ownerChanged) return 'It is now signed by a different publisher than the copy you have.';
  return 'Some of its plugins are invalid.';
};

/** Marketplace search, item views (with code, for examples) and installs for assistants. */
export default class McpMarketplace {
  constructor(private readonly shares: () => ShareService) {}

  async search(args: MarketSearchArgs) {
    const service = this.shares();
    const { installed: installs, owned } = service.state();
    const installed = new Set(Object.values(installs).map((share) => share.id));
    const query = words(args.query ?? '');
    const scored = (await service.marketplace())
      .filter((entry) => !args.kind || entry.kind === args.kind)
      .filter(({ listing }) => !args.profileKey || !listing.servers.length || listing.servers.includes(args.profileKey))
      .map((entry) => {
        const text = searchText(entry);
        const title = entry.listing.title.toLowerCase();
        const matches = query.every((word) => text.includes(word));
        return { entry, matches, score: query.filter((word) => title.includes(word)).length };
      })
      .filter(({ matches }) => matches)
      .sort((a, b) => b.score - a.score || b.entry.updatedAt - a.entry.updatedAt);
    const limit = args.limit ?? 20;
    return {
      total: scored.length,
      items: scored.slice(0, limit).map(({ entry }) => ({
        id: entry.id,
        kind: entry.kind,
        title: entry.listing.title,
        description: clip(entry.listing.description, 300),
        contents: entry.listing.items.slice(0, 10).map((item) => item.name),
        publisher: entry.publisher.name,
        official: entry.publisher.official,
        ...(entry.listing.servers.length ? { forProfiles: entry.listing.servers } : {}),
        // The publisher keeps the original, so their own items count as installed.
        installed: installed.has(entry.id) || !!owned[entry.id],
        ...(owned[entry.id] ? { yours: true } : {}),
        ...(entry.canInstall ? {} : { needsAppUpdate: true }),
        updatedAt: new Date(entry.updatedAt).toISOString(),
      })),
    };
  }

  /** One share as the install review shows it, with its plugins' code. */
  async view(id: string, profileKey?: string, pluginId?: string) {
    const preview = await this.shares().preview({ link: id, profileKey });
    const plugins = pluginId ? preview.plugins.filter((plugin) => plugin.pluginId === pluginId) : preview.plugins;
    if (pluginId && !plugins.length) throw new Error(`This item has no plugin ${pluginId}.`);
    const max = pluginId ? FULL_CODE_CHARS : CODE_PREVIEW_CHARS;
    const yours = !!this.shares().state().owned[preview.id];
    return {
      id: preview.id,
      kind: SHARE_KIND_LABELS[preview.kind],
      title: preview.meta.title,
      description: preview.meta.description,
      publisher: preview.publisher.name,
      official: preview.publisher.official,
      reviewed: preview.reviewed,
      contents: preview.meta.items,
      ...(preview.meta.servers.length ? { forProfiles: preview.meta.servers } : {}),
      ...(preview.meta.stripped?.length ? { removedBeforeSharing: preview.meta.stripped } : {}),
      details: preview.details,
      plugins: plugins.map((plugin) => ({
        pluginId: plugin.pluginId,
        name: plugin.name,
        description: plugin.description,
        scriptType: plugin.scriptType,
        state: plugin.state,
        code: clip(plugin.code, max),
        ...(plugin.code.length > max ? { codeTruncated: 'Call again with this pluginId for the full code.' } : {}),
      })),
      installed: !!preview.installed || yours,
      ...(yours ? { yours } : {}),
      ...(previewBlocked(preview) ? { cannotInstall: blockedReason(preview) } : {}),
    };
  }

  /**
   * Downloads a share and prepares its install with the defaults the review
   * panel uses. `needsReview` is set when the user should look at it first:
   * not reviewed by the JNbot team, a new publisher, or plugins they already have.
   */
  async prepare(id: string, profileKey?: string) {
    const preview = await this.shares().preview({ link: id, profileKey });
    if (previewBlocked(preview)) throw new Error(`This cannot be installed: ${blockedReason(preview)}`);
    if (isProfileShareKind(preview.kind) && !profileKey) {
      throw new Error(`A ${preview.kind} installs into a profile: give profileKey.`);
    }
    const input: ShareInstallInput = {
      id: preview.id,
      decisions: preview.plugins.map((plugin) => ({
        ownerId: plugin.ownerId,
        pluginId: plugin.pluginId,
        revision: plugin.revision,
        action: defaultPluginAction(plugin),
        acceptUnverified: true,
      })),
      ...(isProfileShareKind(preview.kind) ? { profileKey } : {}),
    };
    return {
      kind: preview.kind,
      title: preview.meta.title,
      input,
      needsReview: !preview.reviewed || previewNeedsCheck(preview),
      install: async () => {
        const { localRef } = await this.shares().install(input);
        return { installed: preview.meta.title, kind: preview.kind, localRef };
      },
    };
  }
}
