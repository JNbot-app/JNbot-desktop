/**
 * Turns structure clues into the plain arrays the GPU search reads (gpuPage.ts). Mirrors
 * structures.rs: each clue keeps, per region, the offsets its start can have there.
 */
import type { Placement } from './structureClues';

export interface GpuClue {
  placement: Placement;
  chunks: [number, number][];
}

/** The parts of a job that stay the same for every range of low parts. */
export interface GpuJob {
  params: number[];
  pairs: number[];
  clues: number[];
  regions: number[];
  offsets: number[];
}

const MASK = (1n << 48n) - 1n;
const MULT = 0x5deece66dn;
/** High parts one invocation tries when there is no generator. */
const SLICE = 2048;

const range = ({ spacing, separation }: Placement) => spacing - separation;

/** Regions a clue's start can be in, with the offsets (x, z) it can have in each. */
function regionsOf({ placement, chunks }: GpuClue) {
  const s = placement.spacing;
  const regions = new Map<string, { rx: number; rz: number; offsets: [number, number][] }>();
  for (const [cx, cz] of chunks) {
    const [rx, rz] = [Math.floor(cx / s), Math.floor(cz / s)];
    const [ox, oz] = [cx - rx * s, cz - rz * s];
    if (ox >= range(placement) || oz >= range(placement)) continue;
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

function inverse(a: bigint, m: bigint) {
  let [r0, r1, s0, s1] = [m, a % m, 0n, 1n];
  while (r1) {
    const q = r0 / r1;
    [r0, r1, s0, s1] = [r1, r0 - q * r1, s1, s0 - q * s1];
  }
  return ((s0 % m) + m) % m;
}

/** The odd factor of a linear clue's range when it can generate candidates (see structures.rs). */
function oddFactor({ placement }: GpuClue) {
  const n = range(placement);
  const twos = n & -n;
  return placement.triangular || twos === n || twos > 8 ? 0 : n / twos;
}

function bits(clue: GpuClue) {
  return 2 * (Math.log2(range(clue.placement)) - (clue.placement.triangular ? 0.5 : 0)) - Math.log2(clue.chunks.length);
}

export function gpuJob(all: GpuClue[]): GpuJob {
  // The generator: the clue that leaves the fewest candidates (options / m² of all 2^28), if any
  // beats trying every high part.
  const options = (clue: GpuClue) => regionsOf(clue).reduce((sum, r) => sum + r.offsets.length, 0);
  const cost = (clue: GpuClue) => options(clue) / oddFactor(clue) ** 2;
  const generator = all
    .filter((clue) => oddFactor(clue) && options(clue) > 0)
    .sort((a, b) => cost(a) - cost(b))
    .find((clue) => cost(clue) < 0.25);
  const others = all.filter((clue) => clue !== generator).sort((a, b) => bits(b) - bits(a));

  const clues: number[] = [];
  const regions: number[] = [];
  const offsets: number[] = [];
  for (const clue of others) {
    const list = regionsOf(clue);
    clues.push(range(clue.placement) | (clue.placement.triangular ? 0x80000000 : 0), 0, regions.length / 4, list.length);
    for (const { rx, rz, offsets: own } of list) {
      regions.push(...regionConstant(rx, rz, clue.placement.salt), offsets.length / 2, own.length);
      offsets.push(...own.flat());
    }
  }
  const multInv = Number(inverse(MULT, 1n << 48n) & 0xfffffffn);
  if (!generator) {
    const slices = Math.ceil(2 ** 28 / SLICE);
    return { params: [1, 0, 1, 0, 0, 0, 1, slices, SLICE, 0, others.length, 0, multInv], pairs: [], clues, regions, offsets };
  }
  const n = range(generator.placement);
  const m = oddFactor(generator);
  const pairs = regionsOf(generator).flatMap(({ rx, rz, offsets: own }) =>
    own.flatMap(([ox, oz]) => [...regionConstant(rx, rz, generator.placement.salt), ox, oz]),
  );
  // The second value over j (w = alpha + m·j) is U0 + d·j (mod 2^31); per step of m in j it
  // moves by e (mod m·2^31), whose hits in a band of 2^31 are three-gap steps (see structures.rs).
  const d = Number((8n * (MULT & 0xfffffffn) * BigInt(m)) & 0x7fffffffn);
  const span = 2 ** 31 * m;
  const e = (d * m) % span;
  const steps = gapSteps(e, span, 2 ** 31);
  const sliceLen = 256 * m;
  const slices = Math.ceil((Math.ceil((2 ** 28 / m + 1) / m) + 1) / sliceLen);
  const params = [
    0,
    n,
    m,
    Number(inverse(8n, BigInt(m))),
    Math.floor(2 ** 31 / n) * n,
    (n & -n) - 1,
    (pairs.length / 4) * 2 * m,
    slices,
    sliceLen,
    0,
    others.length,
    2 ** 31 % m,
    multInv,
    0,
    0,
    0,
    d,
    Math.floor(e / 2 ** 31),
    e % 2 ** 31,
    Number(inverse(BigInt(2 ** 31 % m), BigInt(m))),
    ...(steps ?? [[0, 0], [0, 0], [0, 0]]).flat(),
    steps ? 0 : 1,
  ];
  return { params, pairs, clues, regions, offsets };
}

/**
 * From one hit of x ↦ x + e (mod span) in [0, band) to the next: the first of three steps (dk,
 * dx as u32) that stays in the band, by the three-gap theorem; null when they are not found soon.
 */
function gapSteps(e: number, span: number, band: number): [number, number][] | null {
  let a = 0;
  let b = 0;
  let [up, down] = [0, 0];
  let x = 0;
  for (let i = 1; i < 1 << 22 && !(a && b); i++) {
    x = (x + e) % span;
    if (x === 0) return null;
    if (!a && x < band) [a, up] = [i, x];
    if (!b && x > span - band) [b, down] = [i, span - x];
  }
  if (!a || !b) return null;
  const steps: [number, number][] = [[a, up], [b, -down], [a + b, up - down]];
  return steps.sort((p, q) => p[0] - q[0]).map(([dk, dx]) => [dk, dx >>> 0]);
}

/** Low 48 bits of the seeds a GPU range returned as (lo, hi) pairs. */
export function gpuSeeds(found: number[]): bigint[] {
  const seeds: bigint[] = [];
  for (let i = 0; i + 1 < found.length; i += 2) seeds.push((BigInt(found[i + 1]) << 32n) | BigInt(found[i] >>> 0));
  return seeds;
}
