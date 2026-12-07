/**
 * Turns structure clues into the plain arrays the GPU B-space search reads (gpuPage.ts). Mirrors
 * native/seedcracker/src/structures.rs: splits the 48-bit seed at bit 35 so every clue shares
 * y = (h_hi·MULT) mod 2^13 and z = (y·MULT) mod 2^13, then groups single-region linear clues by
 * modulus for fast bitmask filtering on h_lo (bits 20..34).
 */
import type { Placement } from './structureClues';

export interface GpuClue {
  placement: Placement;
  chunks: [number, number][];
}

/** The parts of a structure job that stay the same for every range of low parts. */
export interface GpuJob {
  kind?: 'structures';
  /** Monotonic job id so gpuPage.ts can cache static GPU buffers across low-part batches. */
  id: number;
  /** Compute shader entry point for this job's primary filter group. */
  entry: string;
  /** 20 u32 uniform parameters (lowCount, groupsPerLow, capacity are filled per batch). */
  params: number[];
  /** Primary, secondary, then tertiary filter clues: 8 u32s each (kLo, kHi, ox0, ox1, oz0, oz1, oxBoth, ozBoth). */
  filters: number[];
  /** All clues for full verification: 4 u32s each (range | tri<<31, 0, firstRegion, regionCount). */
  clues: number[];
  /** Regions: 8 u32s each (kLo, kHi, firstOffset, offsetCount, xMaskLo, xMaskHi, 0, 0). */
  regions: number[];
  /** Allowed chunk offsets: 2 u32s each (ox, oz). */
  offsets: number[];
}

/** A batch of candidate low 48-bit seeds to pre-filter against overworld biomes on the GPU. */
export interface BiomeGpuJob {
  kind: 'biomes';
  /** Monotonic job id so gpuPage.ts caches the biome plan buffer across low48 batches. */
  id: number;
  /** Flat u32 plan exported by Rust `BiomeCheck::gpuPlan()`. */
  plan: Uint32Array | number[];
  /** Candidate low 48-bit seeds packed as (lo32, hi16) u32 pairs. */
  lows: Uint32Array | number[];
}

export type GpuRequest = (GpuJob & { lows: Uint32Array | number[] }) | BiomeGpuJob;

const MASK = (1n << 48n) - 1n;
/** High parts one invocation checks in fallback scan mode (when no linear filter clues exist). */
const SCAN_SLICE = 2048;
const MAX_F0 = 16;
const MAX_F1 = 8;
const MAX_F2 = 8;
const SPECIALIZED_MODS = new Set([25, 13, 11, 5, 3]);

let nextJobId = 1;

export function nextGpuJobId(): number {
  return nextJobId++;
}

const range = ({ spacing, separation }: Placement) => spacing - separation;

function regionsOf({ placement, chunks }: GpuClue) {
  const s = placement.spacing;
  const r = range(placement);
  const regions = new Map<string, { rx: number; rz: number; offsets: [number, number][] }>();
  for (const [cx, cz] of chunks) {
    const [rx, rz] = [Math.floor(cx / s), Math.floor(cz / s)];
    const [ox, oz] = [cx - rx * s, cz - rz * s];
    if (ox >= r || oz >= r) continue;
    const key = `${rx},${rz}`;
    if (!regions.has(key)) regions.set(key, { rx, rz, offsets: [] });
    regions.get(key)!.offsets.push([ox, oz]);
  }
  return [...regions.values()];
}

/** rx · 341873128712 + rz · 132897987541 + salt, mod 2^48, as (lo, hi). */
function regionConstant(rx: number, rz: number, salt: number): [number, number] {
  const k = (BigInt(rx) * 341873128712n + BigInt(rz) * 132897987541n + BigInt(salt)) & MASK;
  return [Number(k & 0xffffffffn), Number(k >> 32n)];
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function modInv(a: number, m: number): number {
  const target = ((a % m) + m) % m;
  for (let x = 1; x < m; x++) {
    if ((target * x) % m === 1) return x;
  }
  return 1;
}

function popcount(x: number): number {
  let v = x >>> 0;
  let c = 0;
  while (v) {
    v &= v - 1;
    c++;
  }
  return c;
}

function bits(clue: GpuClue) {
  return 2 * (Math.log2(range(clue.placement)) - (clue.placement.triangular ? 0.5 : 0)) - Math.log2(Math.max(1, clue.chunks.length));
}

interface Filter {
  kLo: number;
  kHi: number;
  ox0: number;
  ox1: number;
  oz0: number;
  oz1: number;
  oxBoth: number;
  ozBoth: number;
}

interface Group {
  /** Odd modulus in 2..31, or 0 for Top16 (power-of-2 range in {2,4,8,16}). */
  m: number;
  inv18: number;
  pow18: number;
  halves: boolean;
  filters: Filter[];
  score: number;
}

function buildOddFilter(kLo: number, kHi: number, offsets: [number, number][], m: number, lift5To25: boolean): Filter {
  const wrap = Number((1n << 31n) % BigInt(m));
  let ox0 = 0;
  let ox1 = 0;
  let oz0 = 0;
  let oz1 = 0;
  for (const [ox, oz] of offsets) {
    const ux = ox % m;
    const uz = oz % m;
    ox0 |= 1 << ux;
    ox1 |= 1 << ((ux + wrap) % m);
    oz0 |= 1 << uz;
    oz1 |= 1 << ((uz + wrap) % m);
  }
  if (lift5To25) {
    const lift = 0x108421;
    ox0 = Math.imul(ox0, lift);
    ox1 = Math.imul(ox1, lift);
    oz0 = Math.imul(oz0, lift);
    oz1 = Math.imul(oz1, lift);
  }
  return {
    kLo,
    kHi,
    ox0: ox0 >>> 0,
    ox1: ox1 >>> 0,
    oz0: oz0 >>> 0,
    oz1: oz1 >>> 0,
    oxBoth: (ox0 | ox1) >>> 0,
    ozBoth: (oz0 | oz1) >>> 0,
  };
}

function buildTop16Filter(kLo: number, kHi: number, offsets: [number, number][], n: number): Filter {
  const step = 16 / n;
  let ox0 = 0;
  let oz0 = 0;
  for (const [ox, oz] of offsets) {
    for (let d = 0; d < step; d++) {
      ox0 |= 1 << (ox * step + d);
      oz0 |= 1 << (oz * step + d);
    }
  }
  const rot1 = (v: number) => (((v >>> 1) | ((v & 1) << 15)) & 0xffff) >>> 0;
  const oxBoth = (ox0 | rot1(ox0)) >>> 0;
  const ozBoth = (oz0 | rot1(oz0)) >>> 0;
  return { kLo, kHi, ox0: ox0 >>> 0, ox1: oxBoth, oz0: oz0 >>> 0, oz1: ozBoth, oxBoth, ozBoth };
}

export function gpuJob(all: GpuClue[]): GpuJob {
  const id = nextJobId++;
  const ordered = [...all].sort((a, b) => bits(b) - bits(a));

  // Build full verification tables (strongest clues first for fastest rejection in holds()).
  const clues: number[] = [];
  const regions: number[] = [];
  const offsets: number[] = [];
  for (const clue of ordered) {
    const list = regionsOf(clue);
    const n = range(clue.placement);
    clues.push((n | (clue.placement.triangular ? 0x80000000 : 0)) >>> 0, 0, regions.length / 8, list.length);
    for (const { rx, rz, offsets: own } of list) {
      const [kLo, kHi] = regionConstant(rx, rz, clue.placement.salt);
      let xMaskLo = 0;
      let xMaskHi = 0;
      for (const [ox] of own) {
        if (ox < 32) xMaskLo |= 1 << ox;
        else if (ox < 64) xMaskHi |= 1 << (ox - 32);
      }
      regions.push(kLo, kHi, offsets.length / 2, own.length, xMaskLo >>> 0, xMaskHi >>> 0, 0, 0);
      offsets.push(...own.flat());
    }
  }

  // Group single-region linear clues for B-space bitmask filtering.
  const has25 = ordered.some((clue) => {
    if (clue.placement.triangular) return false;
    const n = range(clue.placement);
    const odd = n / (n & -n);
    return odd === 25 && regionsOf(clue).length === 1;
  });

  const groups = new Map<number, Group>();
  const addFilter = (m: number, f: Filter) => {
    const maskAll = m > 0 ? ((1 << m) - 1) >>> 0 : 0xffff;
    if (
      (f.ox0 & maskAll) === maskAll &&
      (f.ox1 & maskAll) === maskAll &&
      (f.oz0 & maskAll) === maskAll &&
      (f.oz1 & maskAll) === maskAll
    ) {
      return;
    }
    let g = groups.get(m);
    if (!g) {
      const pow18 = m > 0 ? Number((1n << 18n) % BigInt(m)) : 1;
      const inv18 = m > 0 ? modInv(pow18, m) : 1;
      g = { m, inv18, pow18, halves: false, filters: [], score: 1 };
      groups.set(m, g);
    }
    g.filters.push(f);
  };

  for (const clue of ordered) {
    if (clue.placement.triangular) continue;
    const list = regionsOf(clue);
    if (list.length !== 1 || !list[0].offsets.length) continue;
    const [{ rx, rz, offsets: own }] = list;
    const [kLo, kHi] = regionConstant(rx, rz, clue.placement.salt);
    const n = range(clue.placement);
    const twos = n & -n;
    const odd = n / twos;
    if (odd > 1 && odd <= 31) {
      if (odd === 5 && has25) addFilter(25, buildOddFilter(kLo, kHi, own, 5, true));
      else addFilter(odd, buildOddFilter(kLo, kHi, own, odd, false));
    } else if (odd === 1 && n >= 2 && n <= 16) {
      addFilter(0, buildTop16Filter(kLo, kHi, own, n));
    }
  }

  if (!groups.size) {
    const slices = Math.ceil(2 ** 28 / SCAN_SLICE);
    const params = [0, 1, ordered.length, 0, 0, 0, slices, SCAN_SLICE, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    return { id, entry: 'main_scan', params, filters: [], clues, regions, offsets };
  }

  const ranked = [...groups.values()];
  for (const g of ranked) {
    const width = g.m > 0 ? g.m : 16;
    g.filters.sort(
      (a, b) => popcount(a.oxBoth) - popcount(b.oxBoth) || popcount(a.ox0) - popcount(b.ox0) || popcount(a.ozBoth) - popcount(b.ozBoth),
    );
    if (g.m > 0) {
      const prodXBoth = g.filters.reduce((p, f) => p * (popcount(f.oxBoth) / width), 1);
      g.halves = width * prodXBoth > 0.5;
    }
    let prodX = 1;
    let prodZ = 1;
    for (const f of g.filters.slice(0, MAX_F0)) {
      const dx = g.halves ? (popcount(f.ox0) + popcount(f.ox1) + 2 * popcount(f.oxBoth)) / (4 * width) : popcount(f.oxBoth) / width;
      const dz = g.halves ? (popcount(f.oz0) + popcount(f.oz1) + 2 * popcount(f.ozBoth)) / (4 * width) : popcount(f.ozBoth) / width;
      prodX *= dx;
      prodZ *= dz;
    }
    const hSurv = 1 - Math.max(0, Math.min(1, 1 - prodX)) ** width;
    g.score = prodX * prodZ * (0.25 + 0.75 * hSurv) * (1 / Math.sqrt(width));
  }
  ranked.sort((a, b) => a.score - b.score);

  const primary = ranked.shift()!;
  const secIdx = ranked.findIndex((g) => (primary.m > 0 && g.m > 0 ? gcd(primary.m, g.m) === 1 : true));
  const secondary = secIdx >= 0 ? ranked.splice(secIdx, 1)[0] : undefined;
  const tertiary = ranked[0];

  const f0 = primary.filters.slice(0, MAX_F0);
  const f1 = secondary ? secondary.filters.slice(0, MAX_F1) : [];
  const f2 = tertiary ? tertiary.filters.slice(0, MAX_F2) : [];
  const filters = [...f0, ...f1, ...f2].flatMap((f) => [f.kLo, f.kHi, f.ox0, f.ox1, f.oz0, f.oz1, f.oxBoth, f.ozBoth]);

  let m01 = 0;
  let crt0 = 0;
  let crt1 = 0;
  if (primary.m > 0 && secondary && secondary.m > 0) {
    m01 = primary.m * secondary.m;
    crt0 = secondary.m * modInv(secondary.m % primary.m, primary.m);
    crt1 = primary.m * modInv(primary.m % secondary.m, secondary.m);
  }

  const flags = (primary.halves ? 1 : 0) | (secondary?.halves ? 2 : 0) | (tertiary?.halves ? 4 : 0);
  const entry = primary.m === 0 ? 'main_top16' : SPECIALIZED_MODS.has(primary.m) ? `main_${primary.m}` : 'main_odd';
  const params = [
    0,
    4,
    ordered.length,
    0,
    f0.length,
    f1.length,
    primary.m,
    secondary ? secondary.m : 0xffffffff,
    flags,
    primary.inv18,
    primary.pow18,
    secondary?.inv18 ?? 1,
    secondary?.pow18 ?? 1,
    m01,
    crt0,
    crt1,
    f2.length,
    tertiary ? tertiary.m : 0xffffffff,
    tertiary?.pow18 ?? 1,
    0,
  ];
  return { id, entry, params, filters, clues, regions, offsets };
}

/** Low 48 bits of the seeds a GPU range returned as (lo, hi) pairs. */
export function gpuSeeds(found: number[]): bigint[] {
  const seeds: bigint[] = [];
  for (let i = 0; i + 1 < found.length; i += 2) seeds.push((BigInt(found[i + 1]) << 32n) | BigInt(found[i] >>> 0));
  return seeds;
}
