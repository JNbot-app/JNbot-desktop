/**
 * Structure clues for the seed finder: where structures start says something about the low 48 bits
 * of the seed (see native/seedcracker/src/structures.rs).
 *
 * Finding a structure's exact start chunk is hard once players have built around it, so each
 * structure is told by blocks players cannot get or seldom place (trial spawners, reinforced
 * deepslate, bells, ...). Those blocks form a cluster; the start chunk lies within a known offset of
 * the cluster's center, measured on real worlds (StructureCaptureTest in the Fabric mod). A clue
 * keeps every chunk in that range, so a moved bell or a broken block costs a little information
 * instead of giving a wrong answer.
 */
import { Vec3 } from 'vec3';

export interface StructureDetector {
  /** Structure set (placement) id, as structures.rs names it. */
  set: string;
  /** Telltale blocks; the cluster is made of these. */
  blocks: string[];
  /** The cluster's box must hold one of these too (another structure may share the telltale blocks). */
  requireAny?: string[];
  /** Every one of these blocks must also appear near the cluster. */
  requireAll?: string[];
  /** Each group must have at least one block near the cluster. */
  requireGroups?: string[][];
  /** No cluster whose box holds one of these. */
  exclude?: string[];
  /** Blocks closer than this (on x and z) belong to one structure. */
  link: number;
  /** Columns (x, z) holding telltale blocks. */
  minColumns: number;
  /** Clusters wider than this on x or z are terrain or a build, not this structure. */
  maxSize: number;
  /** Clusters narrower than this on x or z are a part of it, whose center says little. */
  minSize?: number;
  minY?: number;
  maxY?: number;
  /**
   * Cluster center minus the start chunk's corner per axis, as [min, max] ranges measured on real
   * worlds (mirrored templates give two).
   */
  offsetX: [number, number][];
  offsetZ: [number, number][];
}

const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak'];
const TERRACOTTA = ['blue', 'orange', 'yellow', 'light_blue', 'red', 'cyan', 'purple', 'brown', 'green', 'gray', 'light_gray', 'white']
  .map((color) => `${color}_terracotta`);

export const DETECTORS: StructureDetector[] = [
  // Trial spawners and vaults cannot be picked up; a whole chamber is one cluster.
  { set: 'trial_chambers', blocks: ['trial_spawner', 'vault'], link: 64, minColumns: 6, maxSize: 160, offsetX: [[-48, 44]], offsetZ: [[-44, 36]] },
  // Suspicious gravel cannot be picked up either; trail ruins mix it with terracotta.
  { set: 'trail_ruins', blocks: ['suspicious_gravel'], requireAny: TERRACOTTA, link: 16, minColumns: 6, maxSize: 64, offsetX: [[-24, 24]], offsetZ: [[-24, 24]] },
  {
    set: 'ocean_ruin',
    blocks: ['suspicious_gravel', 'suspicious_sand'],
    requireAny: ['mossy_stone_bricks', 'cracked_stone_bricks', 'chiseled_sandstone', 'cut_sandstone'],
    exclude: TERRACOTTA,
    link: 40,
    minColumns: 2,
    maxSize: 96,
    maxY: 60,
    offsetX: [[-20, 10]],
    offsetZ: [[-16, 10]],
  },
  {
    set: 'shipwreck',
    blocks: WOODS.flatMap((wood) => ['planks', 'stairs', 'slab', 'fence', 'log', 'trapdoor'].map((part) => `${wood}_${part}`)),
    // Real shipwrecks always contain planks, stairs, and trapdoors (rules out trees and simple wooden builds).
    requireGroups: ['planks', 'stairs', 'trapdoor'].map((part) => WOODS.map((wood) => `${wood}_${part}`)),
    // Mineshafts are wooden too, but always have rails and cobwebs.
    exclude: ['rail', 'cobweb'],
    link: 4,
    minColumns: 25,
    maxSize: 26,
    maxY: 58,
    offsetX: [[-5, 14]],
    offsetZ: [[6, 24]],
  },
  // Player portals are lit; ruined ones never are, and come with netherrack plus crying obsidian or gold.
  {
    set: 'ruined_portal',
    blocks: ['obsidian', 'crying_obsidian'],
    requireAny: ['crying_obsidian', 'gold_block'],
    requireAll: ['netherrack'],
    exclude: ['nether_portal'],
    link: 6,
    minColumns: 3,
    maxSize: 20,
    offsetX: [[-8, -3], [2, 13], [19, 23]],
    offsetZ: [[-7, -3], [1, 7], [10, 14]],
  },
  { set: 'village', blocks: ['bell'], link: 4, minColumns: 1, maxSize: 2, offsetX: [[-16, 16]], offsetZ: [[-16, 16]] },
  // A monument's box is centered on its start chunk's corner. Players drain monuments for farms:
  // only a whole one (58 wide) says where it started.
  {
    set: 'monument',
    blocks: ['prismarine_bricks', 'dark_prismarine'],
    requireAny: ['sea_lantern'],
    link: 8,
    minColumns: 500,
    maxSize: 60,
    minSize: 54,
    maxY: 64,
    offsetX: [[-2, 1]],
    offsetZ: [[-2, 1]],
  },
  // The blue terracotta in the middle of a desert pyramid sits above its TNT trap.
  {
    set: 'desert_pyramid',
    blocks: ['blue_terracotta'],
    requireAny: ['tnt'],
    link: 6,
    minColumns: 1,
    maxSize: 8,
    offsetX: [[10, 15]],
    offsetZ: [[7, 15]],
  },
  // A jungle temple's traps: pistons, levers, dispensers and tripwire hooks among mossy cobblestone.
  {
    set: 'jungle_temple',
    blocks: ['sticky_piston', 'tripwire_hook', 'dispenser', 'lever'],
    requireAny: ['mossy_cobblestone'],
    link: 12,
    minColumns: 3,
    maxSize: 16,
    minY: 50,
    offsetX: [[4, 10]],
    offsetZ: [[4, 10]],
  },
  { set: 'swamp_hut', blocks: ['potted_red_mushroom'], requireAny: ['cauldron'], link: 4, minColumns: 1, maxSize: 2, offsetX: [[-1, 4]], offsetZ: [[-1, 6]] },
  {
    set: 'igloo',
    blocks: ['white_carpet', 'light_gray_carpet'],
    requireAny: ['snow_block'],
    link: 4,
    minColumns: 3,
    maxSize: 8,
    offsetX: [[1, 6]],
    offsetZ: [[3, 8]],
  },
  // The outpost's watchtower has birch floors on dark oak.
  {
    set: 'pillager_outpost',
    blocks: ['birch_planks'],
    requireAny: ['dark_oak_log'],
    link: 6,
    minColumns: 20,
    maxSize: 24,
    offsetX: [[-10, -5], [5, 10]],
    offsetZ: [[-10, -5], [5, 10]],
  },
  // Reinforced deepslate cannot be obtained in survival.
  {
    set: 'ancient_city',
    blocks: ['reinforced_deepslate'],
    link: 16,
    minColumns: 10,
    maxSize: 48,
    maxY: -20,
    offsetX: [[-2, 3]],
    offsetZ: [[-2, 3]],
  },
];

export interface StructureClue {
  set: string;
  placement: Placement;
  dimension: string;
  x: number;
  z: number;
  /** Chunks the structure can start in. */
  chunks: [number, number][];
  /** Added by the user. */
  manual?: boolean;
}

/** How a structure set picks one start chunk per region of spacing × spacing chunks. */
export interface Placement {
  spacing: number;
  separation: number;
  salt: number;
  triangular?: boolean;
}

export interface Version {
  '>=': (version: string) => boolean;
}

/**
 * The structure sets a version places, from data/minecraft/worldgen/structure_set (1.18+) and the
 * older generators' settings. Before 1.13 all temples shared one salt.
 */
export function placements(version: Version): Record<string, Placement> {
  const at = (v: string) => version['>='](v);
  const temple = (salt: number): Placement => ({ spacing: 32, separation: 8, salt: at('1.13') ? salt : 14_357_617 });
  const sets: Record<string, Placement> = {
    village: { spacing: at('1.18') ? 34 : 32, separation: 8, salt: 10_387_312 },
    desert_pyramid: temple(14_357_617),
    jungle_temple: temple(14_357_619),
    swamp_hut: temple(14_357_620),
    monument: { spacing: 32, separation: 5, salt: 10_387_313, triangular: true },
  };
  if (at('1.9')) sets.igloo = temple(14_357_618);
  if (at('1.13')) {
    sets.ocean_ruin = { spacing: at('1.16') ? 20 : 16, separation: 8, salt: 14_357_621 };
    sets.shipwreck = at('1.16') ? { spacing: 24, separation: 4, salt: 165_745_295 } : { spacing: 16, separation: 8, salt: 165_745_295 };
  }
  if (at('1.14')) sets.pillager_outpost = { spacing: 32, separation: 8, salt: 165_745_296 };
  if (at('1.16')) sets.ruined_portal = { spacing: 40, separation: 15, salt: 34_222_645 };
  if (at('1.19')) sets.ancient_city = { spacing: 24, separation: 8, salt: 20_083_232 };
  if (at('1.20')) sets.trail_ruins = { spacing: 34, separation: 8, salt: 83_469_867 };
  if (at('1.21')) sets.trial_chambers = { spacing: 34, separation: 12, salt: 94_251_327 };
  return sets;
}

/** Telltale blocks before 1.13, which named them by block and metadata. */
const LEGACY: Record<string, [string, number?]> = {
  blue_terracotta: ['stained_hardened_clay', 11],
  white_carpet: ['carpet', 0],
  light_gray_carpet: ['carpet', 8],
  snow_block: ['snow'],
  prismarine_bricks: ['prismarine', 1],
  dark_prismarine: ['prismarine', 2],
  // The mushroom is in the pot's block entity.
  potted_red_mushroom: ['flower_pot'],
};

/** Longest search the bar calls ready, in seconds (the estimate is rough: a few times either way). */
const MAX_SECONDS = 300;
/** Seconds per seed in fallback full-scan mode, per thread (WASM). */
const CHECK_SECONDS = 25e-9;
const THREADS = 6;
/** Seconds per low part in B-space mode (32,768 h_lo values), fitted to runs on an Apple M1 (CPU: all threads). */
const GPU_LOW_SECONDS = 6e-5;
const CPU_LOW_SECONDS = 1.5e-4;
/** Seconds per Stage-2 full check(seed) call when few clues share a modulus. */
const GPU_YCHECK_SECONDS = 1.4e-8;
const CPU_YCHECK_SECONDS = 1e-7;
/** Seconds per seed in fallback GPU scan mode (triangular clues only). */
const GPU_SCAN_SECONDS = 1e-9;

/**
 * How far the clues are from a search, 0-1. They need enough bits overall, fewer with the hashed
 * seed, which checks each candidate (see structures.rs for the search this estimates):
 *   - the low 20 bits are narrowed by clues whose offset count has a power of two factor,
 *   - for each low part left, the 15 middle bits (h_lo) are swept while intersecting bitmasks of
 *     the shared top-13-bit shifts y and z across all linear clues, solving h_hi in O(1) when
 *     enough clues share a modulus (or via CRT across coprime moduli).
 */
export function structureBits(clues: StructureClue[], { hashed, gpu }: { hashed: boolean; gpu: boolean }) {
  let total = 0;
  let strongest = 0;
  let lifted = 0;
  const groups = new Map<number, { width: number; prod: number }>();
  const has25 = clues.some(({ placement: { spacing, separation, triangular } }) => {
    const r = spacing - separation;
    return !triangular && r / (r & -r) === 25;
  });
  for (const clue of clues) {
    const { spacing, separation, triangular } = clue.placement;
    const range = spacing - separation;
    const options = Math.max(1, clue.chunks.length);
    const bits = 2 * (Math.log2(range) - (triangular ? 0.5 : 0)) - Math.log2(options);
    total += bits;
    strongest = Math.max(strongest, bits);
    const twos = range & -range;
    const odd = range / twos;
    if (triangular) continue;
    if (odd > 1) lifted += Math.max(0, 2 * Math.log2(twos) - Math.log2(options));
    const key = odd === 5 && has25 ? 25 : odd > 1 && odd <= 31 ? odd : odd === 1 && range >= 2 && range <= 16 ? 0 : -1;
    if (key < 0) continue;
    const width = key === 0 ? 16 : odd;
    const perAxis = Math.min(width, 2 * Math.sqrt(options));
    const g = groups.get(key) ?? { width: key === 0 ? 16 : key, prod: 1 };
    g.prod *= Math.min(1, perAxis / width);
    groups.set(key, g);
  }
  const lows = 2 ** Math.max(0, 20 - lifted);
  let seconds: number;
  if (groups.size) {
    // Stage 1 sweeps 32,768 h_lo values; Stage 2 checks surviving (h_lo, y) pairs across the top two groups.
    const ranked = [...groups.values()].sort((a, b) => a.prod ** 2 - b.prod ** 2 || b.width - a.width);
    const g0 = ranked[0];
    const g1 = ranked[1];
    const yChecksPerLow = 2 ** 28 * g0.prod ** 2 * (g1 ? g1.prod ** 2 : 1);
    seconds = lows * ((gpu ? GPU_LOW_SECONDS : CPU_LOW_SECONDS) + yChecksPerLow * (gpu ? GPU_YCHECK_SECONDS : CPU_YCHECK_SECONDS / THREADS));
  } else {
    seconds = lows * 2 ** 28 * (gpu ? GPU_SCAN_SECONDS : CHECK_SECONDS / THREADS);
  }
  // Each doubling of the time halves the way to ready, on a log scale.
  const fast = Math.min(1, Math.max(0, 1 - Math.log2(seconds / MAX_SECONDS) / 20));
  // Without the hash the clues alone must leave only a handful of the 2^48 low parts.
  const needed = hashed ? 40 : 54;
  // Ready once any one structure may be wrong (a build, a misread one): the rest must still pin the
  // seed down to a few low parts, which the hash, bedrock or biomes then check one by one.
  const robust = (total - strongest) / (hashed ? ROBUST_HASHED : ROBUST);
  return { total, seconds, enough: total >= needed, ready: Math.min(robust, total / needed, fast) };
}

/** Bits left without the strongest structure for a search that one wrong structure cannot spoil. */
const ROBUST_HASHED = 44;
const ROBUST = 54;

/** Most searches a find tries, each on a different set of clues. */
const MAX_TRIES = 48;
/** A set of clues stops growing once its search takes about this long, in seconds. */
const QUICK_SECONDS = 1;
/** Chance that a structure is wrong (a build, a mined or misread one), for ordering the searches. */
const WRONG = 0.1;
/** Clues up to which every pair of them may be the wrong ones; beyond, pairs within the first set. */
const ALL_PAIRS = 12;

/**
 * Sets of clues to search, one after the other, until one gives a seed. Each grows from the clue
 * that speeds the search up most until it is quick. Some clues may be wrong (a player's bell or
 * portal, a mined structure) or a whole structure set may be noisy/custom, and a set only finds the
 * seed when it holds none of them. So the sets cover the ways clues can be wrong: none, one, a
 * whole structure set, or two. The next set is always the one that covers the most likely ways
 * not covered yet per second of search.
 */
export function clueSets(clues: StructureClue[], options: { hashed: boolean; gpu: boolean }): StructureClue[][] {
  const pick = (left: StructureClue[]) => {
    const set: StructureClue[] = [];
    const rest = clues.filter((clue) => !left.includes(clue));
    let bits = structureBits(set, options);
    while (rest.length && !(bits.enough && bits.seconds <= QUICK_SECONDS)) {
      const scored = rest.map((clue) => ({ clue, bits: structureBits([...set, clue], options) }));
      const best = scored.reduce((a, b) => (b.bits.seconds < a.bits.seconds || (b.bits.seconds === a.bits.seconds && b.bits.total > a.bits.total) ? b : a));
      set.push(best.clue);
      rest.splice(rest.indexOf(best.clue), 1);
      bits = best.bits;
    }
    return bits.enough ? { set, seconds: bits.seconds } : null;
  };
  const first = pick([]);
  if (!first) return [];
  const n = clues.length;
  const chance = (wrong: number) => WRONG ** wrong * (1 - WRONG) ** (n - wrong);
  const ways: { wrong: StructureClue[]; chance: number }[] = clues.map((clue) => ({ wrong: [clue], chance: chance(1) }));
  const types = [...new Set(clues.map((clue) => clue.set))];
  for (const type of types) {
    const wrong = clues.filter((clue) => clue.set === type);
    if (types.length > 1 && wrong.length > 1) ways.push({ wrong, chance: WRONG * (1 - WRONG) ** (n - wrong.length) });
  }
  const paired = n <= ALL_PAIRS ? clues : first.set;
  paired.forEach((a, i) => paired.slice(i + 1).forEach((b) => ways.push({ wrong: [a, b], chance: chance(2) })));

  const key = (set: StructureClue[]) => set.map((clue) => clues.indexOf(clue)).sort((a, b) => a - b).join();
  const candidates = new Map<string, { set: StructureClue[]; seconds: number }>();
  for (const { wrong } of ways) {
    const p = pick(wrong);
    if (p) candidates.set(key(p.set), p);
  }
  candidates.delete(key(first.set));
  const sets = [first.set];
  let open = ways.filter(({ wrong }) => wrong.some((clue) => first.set.includes(clue)));
  while (sets.length < MAX_TRIES && open.length) {
    let best: { set: StructureClue[]; seconds: number } | undefined;
    let bestScore = 0;
    for (const candidate of candidates.values()) {
      const covered = open.reduce((sum, way) => (way.wrong.some((clue) => candidate.set.includes(clue)) ? sum : sum + way.chance), 0);
      const score = covered / Math.max(candidate.seconds, 0.05);
      if (score > bestScore) [best, bestScore] = [candidate, score];
    }
    if (!best) break;
    const { set } = best;
    sets.push(set);
    candidates.delete(key(set));
    open = open.filter(({ wrong }) => wrong.some((clue) => set.includes(clue)));
  }
  return sets;
}

/** Extra blocks on each side of the measured offsets, for clusters players changed a little. */
const MARGIN = 2;
/** Recorded telltale blocks are capped, so a huge build cannot fill memory. */
const MAX_POINTS = 200_000;

interface Point {
  block: number;
  x: number;
  y: number;
  z: number;
}

interface Registry {
  version: Version;
  blocksByName: Record<string, { id: number; minStateId?: number; maxStateId?: number }>;
  blocksArray: { maxStateId?: number }[];
}

/**
 * Whether a column's blocks are in: light for a column not loaded yet makes an empty one, whose
 * blocks come next (1.14-1.17 send light first, later versions send light updates).
 */
export function hasBlocks(column: any): boolean {
  return !column.sections || column.sections.some((section: any) => section && section.solidBlockCount !== 0);
}

export class StructureClues {
  /** Block state id → telltale block index + 1 (0: not telltale). */
  readonly #kinds: Uint16Array;
  readonly #names: string[];
  /** Per telltale block, the highest y a detector clusters it at (-Infinity: none does): so trees are not kept. */
  readonly #top: number[];
  /** Per telltale block, whether a detector looks for it near a cluster. */
  readonly #marked: boolean[];
  readonly #placements: Record<string, Placement>;
  /** 1.18+: sections give block states (and copy their container's palette, which must not be applied again). */
  readonly #states: boolean;
  readonly #detectors: StructureDetector[];
  /** Per dimension, the recorded telltale blocks of each kind. */
  readonly #points = new Map<string, Point[][]>();
  readonly #loaded = new Map<string, Set<string>>();
  readonly #manual: StructureClue[] = [];
  /** Per column, the blocks looked for near clusters it holds: common ones (netherrack) would fill the points. */
  readonly #marks = new Map<string, Map<string, Set<number>>>();
  #count = 0;
  /** Bumped by anything that can change the clues, which are kept until then. */
  #version = 0;
  #cached: { version: number; clues: StructureClue[] } | null = null;

  constructor(registry: Registry) {
    this.#placements = placements(registry.version);
    this.#states = registry.version['>=']('1.18');
    this.#detectors = DETECTORS.filter((d) => this.#placements[d.set]);
    const near = (d: StructureDetector) => [...(d.requireAny ?? []), ...(d.requireAll ?? []), ...(d.requireGroups?.flat() ?? []), ...(d.exclude ?? [])];
    this.#names = [...new Set(this.#detectors.flatMap((d) => [...d.blocks, ...near(d)]))];
    this.#top = this.#names.map((name) => Math.max(...this.#detectors.filter((d) => d.blocks.includes(name)).map((d) => d.maxY ?? Infinity)));
    this.#marked = this.#names.map((name) => this.#detectors.some((d) => near(d).includes(name)));
    this.#kinds = new Uint16Array((registry.blocksArray.at(-1)?.maxStateId ?? 0) + 1);
    this.#names.forEach((name, index) => {
      const [legacy, meta] = registry.blocksByName[name] ? [name] : (LEGACY[name] ?? []);
      const block = legacy ? registry.blocksByName[legacy] : undefined;
      if (block?.minStateId === undefined) return;
      if (meta !== undefined) this.#kinds[(block.id << 4) | meta] = index + 1;
      else this.#kinds.fill(index + 1, block.minStateId, (block.maxStateId ?? block.minStateId) + 1);
    });
  }

  /** Records the telltale blocks of a loaded chunk column; false when it was read before. */
  scan(dimension: string, cx: number, cz: number, column: any): boolean {
    if (!hasBlocks(column)) return false;
    const loaded = this.#loaded.get(dimension) ?? new Set<string>();
    this.#loaded.set(dimension, loaded);
    const key = `${cx},${cz}`;
    if (loaded.has(key)) return false;
    loaded.add(key);
    this.#version++;
    const points = this.#points.get(dimension) ?? this.#names.map((): Point[] => []);
    this.#points.set(dimension, points);
    const sectionsMap = this.#marks.get(dimension) ?? new Map<string, Set<number>>();
    this.#marks.set(dimension, sectionsMap);
    const kinds = this.#kinds;
    const minY: number = column.minY ?? 0;
    const [top, marked] = [this.#top, this.#marked];
    // 1.8 chunks only take a Vec3.
    const pos = new Vec3(0, 0, 0);
    const sections: any[] = column.sections ?? Array(16).fill({});
    sections.forEach((section, index) => {
      if (!section) return;
      const y0 = minY + index * 16;
      // 1.18+ sections hold block states; 1.9-1.17 ones indexes into their own palette (null:
      // global ids); 1.8 ones a buffer of states. All in y, z, x order.
      const data = section.data;
      const indexed = !this.#states && 'palette' in section;
      const palette: number[] | undefined = indexed ? (section.palette ?? undefined) : (data?.palette ?? (data?.value !== undefined ? [data.value] : undefined));
      // Most sections hold no telltale block: their palette says so without reading blocks.
      if (palette && !palette.some((state) => kinds[state])) return;
      const marks = new Set<number>();
      const add = (kind: number, i: number) => {
        if (!kind) return;
        if (marked[kind - 1]) marks.add(kind - 1);
        const y = y0 + (i >> 8);
        if (y > top[kind - 1] || this.#count >= MAX_POINTS) return;
        points[kind - 1].push({ block: kind - 1, x: cx * 16 + (i & 15), y, z: cz * 16 + ((i >> 4) & 15) });
        this.#count++;
      };
      if (indexed) {
        for (let i = 0; i < 4096; i++) add(kinds[palette ? palette[data.get(i)] : data.get(i)], i);
      } else if (data instanceof Uint8Array) {
        for (let i = 0; i < 4096; i++) add(kinds[data[2 * i] | (data[2 * i + 1] << 8)], i);
      } else if (data?.get) {
        for (let i = 0; i < 4096; i++) add(kinds[data.get(i)], i);
      } else {
        for (let i = 0; i < 4096; i++) {
          pos.set(i & 15, y0 + (i >> 8), (i >> 4) & 15);
          add(kinds[column.getBlockStateId(pos)], i);
        }
      }
      if (marks.size) sectionsMap.set(`${cx},${y0 >> 4},${cz}`, marks);
    });
    return true;
  }

  /** The blocks looked for near clusters in the 3D sections a box (x0, y0, z0, x1, y1, z1), widened, touches. */
  #marksNear(dimension: string, [x0, y0, z0, x1, y1, z1]: number[]) {
    const marks = new Set<number>();
    const sections = this.#marks.get(dimension);
    if (!sections) return marks;
    for (let cx = (x0 - 4) >> 4; cx <= (x1 + 4) >> 4; cx++) {
      for (let sy = (y0 - 16) >> 4; sy <= (y1 + 16) >> 4; sy++) {
        for (let cz = (z0 - 4) >> 4; cz <= (z1 + 4) >> 4; cz++) {
          sections.get(`${cx},${sy},${cz}`)?.forEach((kind) => marks.add(kind));
        }
      }
    }
    return marks;
  }

  /** Structure sets that can be added by hand. */
  get sets(): string[] {
    return this.#detectors.map((d) => d.set);
  }

  /**
   * Adds a structure the user knows about, at a block (x, z) anywhere in it, or at its `middle` as
   * the finder lists found ones (a pasted list), which says as much as finding it.
   */
  add(set: string, dimension: string, x: number, z: number, middle = false) {
    const detector = this.#detectors.find((d) => d.set === set);
    if (!detector) throw new Error(`Unknown structure: ${set}`);
    // Anywhere in it: its middle can be half the structure away.
    const chunks = startChunks(detector, this.#placements[set], x, z, middle ? MARGIN : detector.maxSize / 2 + 8);
    this.#manual.push({ set, placement: this.#placements[set], dimension, x: Math.round(x), z: Math.round(z), chunks, manual: true });
    this.#version++;
  }

  remove(set: string, x: number, z: number) {
    const index = this.#manual.findIndex((clue) => clue.set === set && clue.x === x && clue.z === z);
    if (index >= 0) this.#manual.splice(index, 1);
    this.#version++;
  }

  /**
   * Structures added by hand and found so far (with their surroundings loaded). Kept until a chunk
   * or structure is added or removed: callers must not change them.
   */
  clues(): StructureClue[] {
    if (this.#cached?.version !== this.#version) this.#cached = { version: this.#version, clues: this.#find() };
    return this.#cached.clues;
  }

  #find(): StructureClue[] {
    const clues: StructureClue[] = this.#manual.map((clue) => ({ ...clue, chunks: [...clue.chunks] }));
    const index = (names: string[] | undefined) => (names ?? []).map((name) => this.#names.indexOf(name));
    for (const [dimension, points] of this.#points) {
      const loaded = this.#loaded.get(dimension)!;
      for (const detector of this.#detectors) {
        const [minY, maxY] = [detector.minY ?? -Infinity, detector.maxY ?? Infinity];
        const own = index(detector.blocks).flatMap((kind) => points[kind].filter((p) => p.y >= minY && p.y <= maxY));
        const [requireAny, requireAll, exclude] = [index(detector.requireAny), index(detector.requireAll), index(detector.exclude)];
        const requireGroups = detector.requireGroups?.map(index) ?? [];
        for (const cluster of clusters(own, detector.link)) {
          const clue = toClue(detector, this.#placements[detector.set], dimension, cluster, loaded);
          if (!clue) continue;
          const near = this.#marksNear(dimension, clue.box);
          if (requireAny.length && !requireAny.some((kind) => near.has(kind))) continue;
          if (!requireAll.every((kind) => near.has(kind))) continue;
          if (!requireGroups.every((group) => group.some((kind) => near.has(kind)))) continue;
          if (exclude.some((kind) => near.has(kind))) continue;
          merge(clues, clue);
        }
      }
    }
    return clues;
  }
}

/** Groups points that are within `link` blocks of each other on x and z, one point per column. */
function clusters(all: Point[], link: number): Point[][] {
  // Numeric keys: block and cell coordinates stay far below 2^26.
  const key = (x: number, z: number) => x * 0x4000000 + z;
  const points = [...new Map(all.map((p) => [key(p.x, p.z), p])).values()];
  const parent = points.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const cells = new Map<number, number[]>();
  // Points in one cell are within `link` of each other: a cell is joined once, through any of its points.
  points.forEach((p, i) => {
    const cx = Math.floor(p.x / link);
    const cz = Math.floor(p.z / link);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const cell = cells.get(key(cx + dx, cz + dz));
        if (!cell || find(cell[0]) === find(i)) continue;
        if (cell.some((j) => Math.abs(p.x - points[j].x) <= link && Math.abs(p.z - points[j].z) <= link)) parent[find(i)] = find(cell[0]);
      }
    }
    const cell = cells.get(key(cx, cz));
    if (cell) cell.push(i);
    else cells.set(key(cx, cz), [i]);
  });
  const groups = new Map<number, Point[]>();
  points.forEach((p, i) => {
    const root = find(i);
    const group = groups.get(root);
    if (group) group.push(p);
    else groups.set(root, [p]);
  });
  return [...groups.values()];
}

/**
 * Adds a clue, or joins it to one of the same structure. Two starts of one set are at least
 * `separation` chunks apart, so closer clues are one structure:
 *   - overlapping start chunks (the scattered parts of a big ocean ruin): only the overlap is possible,
 *   - apart (a village's second bell): either one may be right.
 */
function merge(clues: StructureClue[], clue: StructureClue) {
  const key = (chunk: [number, number]) => `${chunk[0]},${chunk[1]}`;
  const { separation } = clue.placement;
  const near = (a: [number, number], b: [number, number]) => Math.abs(a[0] - b[0]) < separation && Math.abs(a[1] - b[1]) < separation;
  const same = clues.find(
    (other) => other.set === clue.set && other.dimension === clue.dimension && other.chunks.some((a) => clue.chunks.some((b) => near(a, b))),
  );
  if (!same) {
    clues.push(clue);
    return;
  }
  const chunks = new Set(clue.chunks.map(key));
  const overlap = same.chunks.filter((chunk) => chunks.has(key(chunk)));
  if (overlap.length) same.chunks = overlap;
  else same.chunks.push(...clue.chunks);
}

function toClue(
  detector: StructureDetector,
  placement: Placement,
  dimension: string,
  cluster: Point[],
  loaded: Set<string>,
): (StructureClue & { box: number[] }) | null {
  if (cluster.length < detector.minColumns) return null;
  const xs = cluster.map((p) => p.x);
  const ys = cluster.map((p) => p.y);
  const zs = cluster.map((p) => p.z);
  const box = [Math.min(...xs), Math.min(...ys), Math.min(...zs), Math.max(...xs), Math.max(...ys), Math.max(...zs)];
  const [width, depth] = [box[3] - box[0], box[5] - box[2]];
  if (width > detector.maxSize || depth > detector.maxSize) return null;
  if (Math.min(width, depth) < (detector.minSize ?? 0)) return null;
  // A cluster at the edge of what the bot saw may be cut off, which moves its center.
  for (let cx = (box[0] - detector.link) >> 4; cx <= (box[3] + detector.link) >> 4; cx++) {
    for (let cz = (box[2] - detector.link) >> 4; cz <= (box[5] + detector.link) >> 4; cz++) {
      if (!loaded.has(`${cx},${cz}`)) return null;
    }
  }
  const x = (box[0] + box[3]) / 2;
  const z = (box[2] + box[5]) / 2;
  const chunks = startChunks(detector, placement, x, z);
  if (!chunks.length) return null;
  return { set: detector.set, placement, dimension, x: Math.round(x), z: Math.round(z), chunks, box };
}

/** Chunks a structure whose middle is at (x, z), give or take `margin` blocks, can start in. */
function startChunks(detector: StructureDetector, placement: Placement, x: number, z: number, margin = MARGIN): [number, number][] {
  // A start never uses the last `separation` chunks of its region.
  const { spacing, separation } = placement;
  const usable = (c: number) => ((c % spacing) + spacing) % spacing < spacing - separation;
  const chunksZ = chunkRange(z, detector.offsetZ, margin).filter(usable);
  return chunkRange(x, detector.offsetX, margin)
    .filter(usable)
    .flatMap((cx) => chunksZ.map((cz): [number, number] => [cx, cz]));
}

/** Chunks whose corner is `center - offset` for an offset in one of the ranges, give or take `margin`. */
function chunkRange(center: number, ranges: [number, number][], margin: number): number[] {
  const chunks = new Set<number>();
  for (const [min, max] of ranges) {
    for (let c = Math.floor((center - max - margin) / 16); c <= Math.floor((center - min + margin) / 16); c++) chunks.add(c);
  }
  return [...chunks].sort((a, b) => a - b);
}
