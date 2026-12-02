/** Engine primitives: sparse block grid, directions, seeded randomness, palettes. */
import { stateString, type BlockProps } from '../blueprint';
import { hasAxis } from '../materials';
import type { Pattern, PatternType, Role, Side, Weighted } from '../spec';

// --- Grid ----------------------------------------------------------------------

const OFF = 1024;
const SPAN = 2048;
export const key = (x: number, y: number, z: number) => ((x + OFF) * SPAN + (y + OFF)) * SPAN + (z + OFF);
export const unkey = (k: number): [number, number, number] => [
  Math.floor(k / (SPAN * SPAN)) - OFF,
  (Math.floor(k / SPAN) % SPAN) - OFF,
  (k % SPAN) - OFF,
];

/** Sparse block grid in world coordinates while building. */
export class Grid {
  readonly cells = new Map<number, string>();
  get(x: number, y: number, z: number) {
    return this.cells.get(key(x, y, z));
  }
  set(x: number, y: number, z: number, state: string) {
    this.cells.set(key(x, y, z), state);
  }
  delete(x: number, y: number, z: number) {
    this.cells.delete(key(x, y, z));
  }
}

// --- Directions ------------------------------------------------------------------

export type Dir = 'north' | 'south' | 'east' | 'west';
export const DIRS: Record<Dir, [number, number]> = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
export const DIR_LIST = Object.keys(DIRS) as Dir[];
export const SIDE_DIR: Record<Side, Dir> = { n: 'north', s: 'south', e: 'east', w: 'west' };
export const DIR_SIDE: Record<Dir, Side> = { north: 'n', south: 's', east: 'e', west: 'w' };
export const opposite = (d: Dir): Dir => ({ north: 'south', south: 'north', east: 'west', west: 'east' } as const)[d];
export const ccw = (d: Dir): Dir => ({ north: 'west', west: 'south', south: 'east', east: 'north' } as const)[d];
export const cw = (d: Dir): Dir => opposite(ccw(d));
export const axisOf = (d: Dir) => (d === 'east' || d === 'west' ? 'x' : 'z');

// --- Randomness ------------------------------------------------------------------

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic hash of integer coordinates to [0, 1). */
export function hash3(x: number, y: number, z: number, seed: number) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Smooth 3D value noise in [0, 1), so material patches clump naturally. */
export function noise3(x: number, y: number, z: number, seed: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = smooth(x - ix), fy = smooth(y - iy), fz = smooth(z - iz);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(ix + dx, iy + dy, iz + dz, seed);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), fx), lerp(c(0, 1, 0), c(1, 1, 0), fx), fy),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), fx), lerp(c(0, 1, 1), c(1, 1, 1), fx), fy),
    fz,
  );
}

// --- Materials ---------------------------------------------------------------------

/**
 * Picks a role's material per block. The first entry is the main material;
 * the others appear in noise-shaped patches, scaled by `weathering`.
 */
export class Materials {
  private readonly lists: Record<string, [string, number][]> = {};

  constructor(palette: Record<Role, Weighted>, private readonly seed: number, weathering = 1) {
    for (const [role, value] of Object.entries(palette)) {
      const list = typeof value === 'string' ? [[value, 1] as [string, number]] : value;
      this.lists[role] = list.map(([name, w], i) => [name, i ? w * weathering : w]);
    }
  }

  main(role: Role) {
    return this.lists[role][0][0];
  }

  pick(role: Role, x: number, y: number, z: number) {
    return pickWeighted(this.lists[role], x, y, z, this.seed + role.length * 7919 + role.charCodeAt(0) * 104729);
  }
}

const choose = (list: [string, number][], u: number) => {
  const total = list.reduce((sum, [, w]) => sum + w, 0);
  let at = u * total;
  for (const [name, w] of list) {
    if ((at -= w) < 0) return name;
  }
  return list[list.length - 1][0];
};
/** Value noise bunches around 0.5; spread it back out to roughly uniform. */
const spread = (v: number) => 1 / (1 + Math.exp(-(v - 0.5) / 0.09));

/**
 * One of weighted materials per block, laid out in a pattern. Without one:
 * small clumps mixed with speckle.
 */
export function pickPattern(list: [string, number][], x: number, y: number, z: number, salt: number, pattern?: Pattern) {
  if (list.length === 1 || !pattern) return pickWeighted(list, x, y, z, salt);
  const { type, size: rawSize, axis = 'y' } = typeof pattern === 'string' ? { type: pattern } : pattern;
  const size = Math.max(1, rawSize ?? DEFAULT_SIZE[type] ?? 4);
  const along = axis === 'x' ? x : axis === 'z' ? z : y;
  switch (type) {
    case 'speckle':
      return choose(list, hash3(x, y, z, salt));
    case 'patches':
      // Soft blobs: two octaves, so edges are irregular.
      return choose(list, spread(noise3(x / size, y / size, z / size, salt) * 0.75 + noise3(x / 2, y / 2, z / 2, salt + 1) * 0.25));
    case 'layers': {
      // Wavy strata of random materials.
      const wobble = (noise3(x / 9, 0, z / 9, salt) - 0.5) * size * 2;
      return choose(list, hash3(Math.floor((y + wobble) / size), 0, 0, salt));
    }
    case 'stripes': {
      // In order, each as wide as size × its weight.
      const cycle = list.reduce((sum, [, w]) => sum + Math.max(1, Math.round(w)) * size, 0);
      let at = (((Math.floor(along) % cycle) + cycle) % cycle);
      for (const [name, w] of list) if ((at -= Math.max(1, Math.round(w)) * size) < 0) return name;
      return list[0][0];
    }
    case 'checker':
      return list[(((Math.floor(x / size) + Math.floor(y / size) + Math.floor(z / size)) % list.length) + list.length) % list.length][0];
    case 'veins': {
      // Thin winding lines of the other materials through the first.
      const ridge = Math.abs(noise3(x / size, y / size, z / size, salt) - 0.5);
      return ridge < 0.04 ? choose(list.slice(1), hash3(x, y, z, salt)) : list[0][0];
    }
    default:
      return pickWeighted(list, x, y, z, salt);
  }
}
const DEFAULT_SIZE: Partial<Record<PatternType, number>> = { patches: 5, layers: 2, stripes: 1, checker: 1, veins: 6 };

/** One of weighted materials per block, in coherent noise-shaped patches. */
export function pickWeighted(list: [string, number][], x: number, y: number, z: number, salt: number) {
  if (list.length === 1) return list[0][0];
  // Coherent noise + white noise, flattened to roughly uniform.
  const v = (noise3(x / 2.5, y / 2.5, z / 2.5, salt) + hash3(x, y, z, salt)) / 2;
  const u = v < 0.5 ? 2 * v * v : 1 - 2 * (1 - v) * (1 - v);
  const total = list.reduce((sum, [, w]) => sum + w, 0);
  let at = u * total;
  for (const [name, w] of list) {
    if ((at -= w) < 0) return name;
  }
  return list[0][0];
}

/** A pillar/log-like block oriented along an axis (other blocks unchanged). */
export const oriented = (name: string, axis: 'x' | 'y' | 'z') =>
  hasAxis(name) ? stateString(name, { axis }) : name;

export const state = (name: string, props?: BlockProps) => stateString(name, props);
