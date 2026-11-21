/** Block families: derive stairs/slab/wall/trapdoor/... names from one material. */

const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'bamboo', 'crimson', 'warped'];

export type Family = {
  full: string;
  stairs: string;
  slab: string;
  /** Wood only. */
  trapdoor?: string;
  fence?: string;
  door?: string;
  log?: string;
};

/**
 * Accepts a family base ("spruce", "stone_brick", "deepslate_tile") or a full
 * block ("spruce_planks", "stone_bricks").
 */
export function family(material: string): Family {
  const base = material.replace(/_planks$/, '').replace(/(brick|tile)s$/, '$1');
  if (WOODS.includes(base)) {
    const nether = base === 'crimson' || base === 'warped';
    return {
      full: `${base}_planks`,
      stairs: `${base}_stairs`,
      slab: `${base}_slab`,
      trapdoor: `${base}_trapdoor`,
      fence: `${base}_fence`,
      door: `${base}_door`,
      log: base === 'bamboo' ? 'bamboo_block' : `${base}_${nether ? 'stem' : 'log'}`,
    };
  }
  const full = /(brick|tile)$/.test(base) ? `${base}s` : base;
  return { full, stairs: `${base}_stairs`, slab: `${base}_slab` };
}

/** Blocks with an `axis` property. */
export const hasAxis = (name: string) =>
  name !== 'mushroom_stem' && /(_log|_wood|_stem|_hyphae|basalt|_pillar|bamboo_block|hay_block|^chain)$/.test(name);

const NOT_FULL = /(stairs|slab|pane|fence|_wall|door|lantern|ladder|campfire|torch|button|carpet|flower_pot|^fern$|bars|chain|sign|_bed)/;

/** Full, opaque cubes: what panes, fences and walls connect to. */
export const isFullCube = (name: string) => name !== 'air' && !NOT_FULL.test(name);

/** Same family for connections (panes ↔ panes/bars, fences ↔ fences/gates). */
export const connectsAs = (name: string) =>
  /pane$|^iron_bars$/.test(name) ? 'pane'
    : /_fence(_gate)?$/.test(name) ? (name.startsWith('nether_brick') ? 'nether_fence' : 'fence')
      : /_wall$/.test(name) ? 'wall'
        : undefined;
