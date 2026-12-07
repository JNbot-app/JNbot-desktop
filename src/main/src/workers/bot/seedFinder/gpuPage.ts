/**
 * The GPU side of the structure search: a static multi-entry-point WebGPU compute shader and the
 * page code that drives it. It runs in a hidden window of the main process (functions/SeedGpu.ts),
 * while the bot worker builds the job (gpuJob.ts) and hands it ranges of low parts.
 *
 * Mirrors native/seedcracker/src/structures.rs (35-bit B-space solver): each workgroup precomputes
 * per-low constants into shared memory once, then sweeps h_lo in 0..32768 using constant-modulus
 * bitmask intersections on y = (h_hi·MULT) mod 2^13 and z = (y·MULT) mod 2^13.
 */

const MASK48 = (1n << 48n) - 1n;
const MULT = 0x5deece66dn;
const MULT2 = (MULT * MULT) & MASK48;

function modInvPow2(a: bigint, bits: bigint): bigint {
  const mask = (1n << bits) - 1n;
  let x = a & mask;
  for (let i = 0; i < 6; i++) x = (x * (2n - ((a * x) & mask))) & mask;
  return x & mask;
}

const M_13 = Number(MULT & 0x1fffn);
const M2_13 = Number(MULT2 & 0x1fffn);
const M_INV_13 = Number(modInvPow2(MULT, 13n));
const DELTA1 = (M_13 << 18) >>> 0;
const M31_1 = Number((8n * MULT) & 0x7fffffffn) >>> 0;
const DELTA2 = (M2_13 << 18) >>> 0;
const M31_2 = Number((8n * MULT2) & 0x7fffffffn) >>> 0;

/**
 * Generates one compute entry point around `primary`, the WGSL body that returns the primary group's
 * y-mask for `h_lo` (zero when it fails). Every lane tests one h_lo per round; survivors queue in
 * shared memory and the whole workgroup finishes them together once 128 are waiting, so the costly
 * finish_hlo runs on full SIMD groups instead of on the few lanes whose primary mask survived.
 */
function sweepKernel(name: string, primary: string): string {
  return /* wgsl */ `
fn prim_${name}(h_lo: u32) -> vec2<u32> {${primary}}

@compute @workgroup_size(128)
fn ${name}(@builtin(workgroup_id) wgid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let li = wgid.y;
  if (li >= p.lowCount) { return; }
  let low = lows[li];
  prepare_wg(low, lid.x);
  if (lid.x == 0u) { atomicStore(&q_n, 0u); }
  workgroupBarrier();

  let span = 32768u / p.groupsPerLow;
  let base = wgid.x * span;
  for (var off = 0u; off < span; off += 128u) {
    let h_lo = base + off + lid.x;
    let x = prim_${name}(h_lo);
    if ((x.x | x.y) != 0u) {
      let i = atomicAdd(&q_n, 1u);
      q_h[i] = h_lo;
      q_x[i] = x;
    }
    workgroupBarrier();
    if (lid.x == 0u) { q_count = atomicLoad(&q_n); }
    let n = workgroupUniformLoad(&q_count);
    if (n >= 128u || off + 128u >= span) {
      for (var i = lid.x; i < n; i += 128u) { finish_hlo(low, q_h[i], q_x[i]); }
      workgroupBarrier();
      if (lid.x == 0u) { atomicStore(&q_n, 0u); }
      workgroupBarrier();
    }
  }
}
`;
}

/** Primary y-mask of an odd-modulus group, with a compile-time modulus literal (fast %). */
function oddKernel(mExpr: string, maskAllExpr: string, name: string): string {
  return sweepKernel(
    name,
    /* wgsl */ `
  let m = ${mExpr};
  let maskAll = ${maskAllExpr};
  if ((p.flags & 1u) == 0u) {
    var mY = maskAll;
    for (var i = 0u; i < p.f0Count; i++) {
      let s = h_lo + wg_q[i];
      let f = (wg_c1[i] + select(0u, DELTA1, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu;
      let r = f % ${mExpr};
      let ox = wg_oxB[i];
      mY &= (ox >> r) | (ox << (m - r));
      if (mY == 0u) { break; }
    }
    return vec2(mY, mY);
  }
  var mY = vec2(maskAll, maskAll);
  for (var i = 0u; i < p.f0Count; i++) {
    let s = h_lo + wg_q[i];
    let f = (wg_c1[i] + select(0u, DELTA1, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu;
    let r = f % ${mExpr};
    let oxB = wg_oxB[i];
    let t = select(vec2(wg_ox0[i], oxB), vec2(oxB, wg_ox1[i]), f >= 0x40000000u);
    mY &= (t >> vec2(r)) | (t << vec2(m - r));
    if ((mY.x | mY.y) == 0u) { break; }
  }
  return mY;
`,
  );
}

const COMMON_SHADER = /* wgsl */ `
struct Params {
  lowCount: u32, groupsPerLow: u32, clueCount: u32, capacity: u32,
  f0Count: u32, f1Count: u32, m0: u32, m1: u32,
  flags: u32, inv18_0: u32, pow18_0: u32, inv18_1: u32,
  pow18_1: u32, m01: u32, crt0: u32, crt1: u32,
  f2Count: u32, m2: u32, pow18_2: u32, pad0: u32,
}
struct Filter {
  kLo: u32, kHi: u32, ox0: u32, ox1: u32,
  oz0: u32, oz1: u32, oxBoth: u32, ozBoth: u32,
}
struct Region {
  kLo: u32, kHi: u32, firstOff: u32, offCount: u32,
  xMaskLo: u32, xMaskHi: u32, pad0: u32, pad1: u32,
}

@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var<storage, read> lows: array<u32>;
@group(0) @binding(2) var<storage, read> filters: array<Filter>;
@group(0) @binding(3) var<storage, read> clues: array<vec4<u32>>;
@group(0) @binding(4) var<storage, read> regions: array<Region>;
@group(0) @binding(5) var<storage, read> offsets: array<vec2<u32>>;
@group(0) @binding(6) var<storage, read_write> found: array<atomic<u32>>;

const MULT_LO = 0xDEECE66Du;
const MULT_HI = 0x5u;
const M_13 = ${M_13}u;
const M2_13 = ${M2_13}u;
const M_INV_13 = ${M_INV_13}u;
const DELTA1 = ${DELTA1}u;
const M31_1 = ${M31_1}u;
const DELTA2 = ${DELTA2}u;
const M31_2 = ${M31_2}u;
const MAX_F = 32u;

var<workgroup> wg_q: array<u32, MAX_F>;
var<workgroup> wg_c1: array<u32, MAX_F>;
var<workgroup> wg_c2: array<u32, MAX_F>;
var<workgroup> wg_ox0: array<u32, MAX_F>;
var<workgroup> wg_ox1: array<u32, MAX_F>;
var<workgroup> wg_oxB: array<u32, MAX_F>;
var<workgroup> wg_oz0: array<u32, MAX_F>;
var<workgroup> wg_oz1: array<u32, MAX_F>;
var<workgroup> wg_ozB: array<u32, MAX_F>;
// Queue of h_lo whose primary mask survived, finished by the whole workgroup (see sweepKernel).
var<workgroup> q_h: array<u32, 256>;
var<workgroup> q_x: array<vec2<u32>, 256>;
var<workgroup> q_n: atomic<u32>;
var<workgroup> q_count: u32;

// 32 x 32 -> 64 bit product as (lo, hi).
fn mul32(a: u32, b: u32) -> vec2<u32> {
  let al = a & 0xFFFFu; let ah = a >> 16u; let bl = b & 0xFFFFu; let bh = b >> 16u;
  let ll = al * bl; let lh = al * bh; let hl = ah * bl;
  let mid = (ll >> 16u) + (lh & 0xFFFFu) + (hl & 0xFFFFu);
  return vec2((ll & 0xFFFFu) | (mid << 16u), ah * bh + (lh >> 16u) + (hl >> 16u) + (mid >> 16u));
}

// One LCG step on a 48-bit state (lo 32 bits, hi 16 bits).
fn lcg(s: vec2<u32>) -> vec2<u32> {
  let prod = mul32(s.x, MULT_LO);
  let lo = prod.x + 0xBu;
  let hi = prod.y + s.x * MULT_HI + s.y * MULT_LO + select(0u, 1u, lo < prod.x);
  return vec2(lo, hi & 0xFFFFu);
}

fn add48(a: vec2<u32>, b: vec2<u32>) -> vec2<u32> {
  let lo = a.x + b.x;
  return vec2(lo, (a.y + b.y + select(0u, 1u, lo < a.x)) & 0xFFFFu);
}

fn modM(x: u32, m: u32) -> u32 {
  switch (m) {
    case 25u: { return x % 25u; }
    case 13u: { return x % 13u; }
    case 11u: { return x % 11u; }
    case 5u: { return x % 5u; }
    case 3u: { return x % 3u; }
    default: { return x % m; }
  }
}

fn next31(s: ptr<function, vec2<u32>>) -> u32 {
  *s = lcg(*s);
  return ((*s).x >> 17u) | ((*s).y << 15u);
}

fn nextInt(s: ptr<function, vec2<u32>>, n: u32) -> u32 {
  if ((n & (n - 1u)) == 0u) {
    return next31(s) >> (31u - firstTrailingBit(n));
  }
  loop {
    let r = next31(s);
    let v = r % n;
    if (r - v + n - 1u < 0x80000000u) { return v; }
  }
}

fn spread(s: ptr<function, vec2<u32>>, n: u32, triangular: bool) -> u32 {
  if (triangular) { return (nextInt(s, n) + nextInt(s, n)) / 2u; }
  return nextInt(s, n);
}

fn holds(c: u32, seed: vec2<u32>) -> bool {
  let clue = clues[c];
  let n = clue.x & 0x7FFFFFFFu;
  let triangular = clue.x >= 0x80000000u;
  for (var r = clue.z; r < clue.z + clue.w; r++) {
    let region = regions[r];
    let start = add48(seed, vec2(region.kLo, region.kHi));
    var s = vec2(start.x ^ MULT_LO, start.y ^ MULT_HI);
    let x = spread(&s, n, triangular);
    if (n <= 64u) {
      let xBit = select(region.xMaskHi, region.xMaskLo, x < 32u) & (1u << (x & 31u));
      if (xBit == 0u) { continue; }
    } else {
      var near = false;
      for (var o = region.firstOff; o < region.firstOff + region.offCount; o++) {
        if (offsets[o].x == x) { near = true; break; }
      }
      if (!near) { continue; }
    }
    let z = spread(&s, n, triangular);
    for (var o = region.firstOff; o < region.firstOff + region.offCount; o++) {
      if (offsets[o].x == x && offsets[o].y == z) { return true; }
    }
  }
  return false;
}

fn check(seed: vec2<u32>) {
  for (var c = 0u; c < p.clueCount; c++) {
    if (!holds(c, seed)) { return; }
  }
  let i = atomicAdd(&found[0], 1u);
  if (i < p.capacity) {
    atomicStore(&found[1u + 2u * i], seed.x);
    atomicStore(&found[2u + 2u * i], seed.y);
  }
}

fn prepare_wg(low: u32, lid: u32) {
  let totalF = p.f0Count + p.f1Count + p.f2Count;
  if (lid < totalF) {
    let f = filters[lid];
    let t = add48(vec2(low, 0u), vec2(f.kLo, f.kHi));
    let l = t.x & 0xFFFFFu;
    let q = ((t.x >> 20u) | (t.y << 12u)) & 0x0FFFFFFFu;
    let s1 = lcg(vec2(l ^ (MULT_LO & 0xFFFFFu), 0u));
    let s2 = lcg(s1);
    let base1 = (s1.x >> 17u) | (s1.y << 15u);
    let base2 = (s2.x >> 17u) | (s2.y << 15u);
    let q_hi = q >> 15u;
    wg_q[lid] = q & 0x7FFFu;
    wg_c1[lid] = (base1 + (((q_hi * M_13) & 0x1FFFu) << 18u)) & 0x7FFFFFFFu;
    wg_c2[lid] = (base2 + (((q_hi * M2_13) & 0x1FFFu) << 18u)) & 0x7FFFFFFFu;
    wg_ox0[lid] = f.ox0; wg_ox1[lid] = f.ox1; wg_oxB[lid] = f.oxBoth;
    wg_oz0[lid] = f.oz0; wg_oz1[lid] = f.oz1; wg_ozB[lid] = f.ozBoth;
  }
}

fn eval_group_x(start: u32, count: u32, m: u32, halves: bool, h_lo: u32) -> vec2<u32> {
  if (m == 0u) {
    var mask = 0xFFFFu;
    for (var i = start; i < start + count; i++) {
      let s = h_lo + wg_q[i];
      let f1 = (wg_c1[i] + select(0u, DELTA1, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu;
      let top = f1 >> 27u;
      let ox = wg_oxB[i];
      mask &= ((ox >> top) | (ox << (16u - top))) & 0xFFFFu;
      if (mask == 0u) { return vec2(0u, 0u); }
    }
    return vec2(mask, mask);
  }
  let maskAll = (1u << m) - 1u;
  if (!halves) {
    var mask = maskAll;
    for (var i = start; i < start + count; i++) {
      let s = h_lo + wg_q[i];
      let f1 = (wg_c1[i] + select(0u, DELTA1, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu;
      let r = modM(f1, m);
      let ox = wg_oxB[i];
      mask &= (ox >> r) | (ox << (m - r));
      if (mask == 0u) { return vec2(0u, 0u); }
    }
    return vec2(mask, mask);
  }
  var mask = vec2(maskAll, maskAll);
  for (var i = start; i < start + count; i++) {
    let s = h_lo + wg_q[i];
    let f1 = (wg_c1[i] + select(0u, DELTA1, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu;
    let r = modM(f1, m);
    let oxB = wg_oxB[i];
    let t = select(vec2(wg_ox0[i], oxB), vec2(oxB, wg_ox1[i]), f1 >= 0x40000000u);
    mask &= (t >> vec2(r)) | (t << vec2(m - r));
    if ((mask.x | mask.y) == 0u) { return vec2(0u, 0u); }
  }
  return mask;
}

fn eval_group_z(start: u32, count: u32, m: u32, halves: bool, h_lo: u32) -> vec2<u32> {
  if (m == 0u) {
    var mask = 0xFFFFu;
    for (var i = start; i < start + count; i++) {
      let s = h_lo + wg_q[i];
      let f2 = (wg_c2[i] + select(0u, DELTA2, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_2) & 0x7FFFFFFFu;
      let top = f2 >> 27u;
      let oz = wg_ozB[i];
      mask &= ((oz >> top) | (oz << (16u - top))) & 0xFFFFu;
      if (mask == 0u) { return vec2(0u, 0u); }
    }
    return vec2(mask, mask);
  }
  let maskAll = (1u << m) - 1u;
  if (!halves) {
    var mask = maskAll;
    for (var i = start; i < start + count; i++) {
      let s = h_lo + wg_q[i];
      let f2 = (wg_c2[i] + select(0u, DELTA2, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_2) & 0x7FFFFFFFu;
      let r = modM(f2, m);
      let oz = wg_ozB[i];
      mask &= (oz >> r) | (oz << (m - r));
      if (mask == 0u) { return vec2(0u, 0u); }
    }
    return vec2(mask, mask);
  }
  var mask = vec2(maskAll, maskAll);
  for (var i = start; i < start + count; i++) {
    let s = h_lo + wg_q[i];
    let f2 = (wg_c2[i] + select(0u, DELTA2, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_2) & 0x7FFFFFFFu;
    let r = modM(f2, m);
    let ozB = wg_ozB[i];
    let t = select(vec2(wg_oz0[i], ozB), vec2(ozB, wg_oz1[i]), f2 >= 0x40000000u);
    mask &= (t >> vec2(r)) | (t << vec2(m - r));
    if ((mask.x | mask.y) == 0u) { return vec2(0u, 0u); }
  }
  return mask;
}

fn test_y(low: u32, h_lo: u32, y: u32, z0: vec2<u32>, z1: vec2<u32>, x2: vec2<u32>, z2: vec2<u32>) {
  let z = (y * M_13) & 0x1FFFu;
  let mZ0 = select(z0.y, z0.x, z < 4096u);
  if (p.m0 == 0u) {
    if (((mZ0 >> (z >> 9u)) & 1u) == 0u) { return; }
  } else {
    if (((mZ0 >> modM(z * p.pow18_0, p.m0)) & 1u) == 0u) { return; }
  }
  if (p.f1Count > 0u) {
    let mZ1 = select(z1.y, z1.x, z < 4096u);
    if (p.m1 == 0u) {
      if (((mZ1 >> (z >> 9u)) & 1u) == 0u) { return; }
    } else {
      if (((mZ1 >> modM(z * p.pow18_1, p.m1)) & 1u) == 0u) { return; }
    }
  }
  if (p.f2Count > 0u) {
    let mX2 = select(x2.y, x2.x, y < 4096u);
    if (p.m2 == 0u) {
      if (((mX2 >> (y >> 9u)) & 1u) == 0u) { return; }
    } else {
      if (((mX2 >> modM(y * p.pow18_2, p.m2)) & 1u) == 0u) { return; }
    }
    let mZ2 = select(z2.y, z2.x, z < 4096u);
    if (p.m2 == 0u) {
      if (((mZ2 >> (z >> 9u)) & 1u) == 0u) { return; }
    } else {
      if (((mZ2 >> modM(z * p.pow18_2, p.m2)) & 1u) == 0u) { return; }
    }
  }
  let h_hi = (y * M_INV_13) & 0x1FFFu;
  let h = (h_hi << 15u) | h_lo;
  check(vec2((h << 20u) | low, h >> 12u));
}

fn finish_hlo(low: u32, h_lo: u32, x0: vec2<u32>) {
  var x1 = vec2(0u, 0u);
  if (p.f1Count > 0u) {
    x1 = eval_group_x(p.f0Count, p.f1Count, p.m1, (p.flags & 2u) != 0u, h_lo);
    if ((x1.x | x1.y) == 0u) { return; }
  }
  let z0 = eval_group_z(0u, p.f0Count, p.m0, (p.flags & 1u) != 0u, h_lo);
  if ((z0.x | z0.y) == 0u) { return; }
  var z1 = vec2(0u, 0u);
  if (p.f1Count > 0u) {
    z1 = eval_group_z(p.f0Count, p.f1Count, p.m1, (p.flags & 2u) != 0u, h_lo);
    if ((z1.x | z1.y) == 0u) { return; }
  }
  var x2 = vec2(0u, 0u);
  var z2 = vec2(0u, 0u);
  if (p.f2Count > 0u) {
    let f2Start = p.f0Count + p.f1Count;
    x2 = eval_group_x(f2Start, p.f2Count, p.m2, (p.flags & 4u) != 0u, h_lo);
    if ((x2.x | x2.y) == 0u) { return; }
    z2 = eval_group_z(f2Start, p.f2Count, p.m2, (p.flags & 4u) != 0u, h_lo);
    if ((z2.x | z2.y) == 0u) { return; }
  }

  for (var half = 0u; half < 2u; half++) {
    let yStart = half * 4096u;
    let yEnd = yStart + 4096u;
    let m0Mask = select(x0.y, x0.x, half == 0u);
    if (m0Mask == 0u) { continue; }

    if (p.m0 > 0u) {
      let ma = p.m0;
      if (p.f1Count > 0u && p.m1 > 0u) {
        let mb = p.m1;
        let m1Mask = select(x1.y, x1.x, half == 0u);
        if (m1Mask == 0u) { continue; }
        let m01 = p.m01;
        var b0 = m0Mask;
        while (b0 != 0u) {
          let v0 = firstTrailingBit(b0);
          b0 &= b0 - 1u;
          let y0 = modM(v0 * p.inv18_0, ma);
          var b1 = m1Mask;
          while (b1 != 0u) {
            let v1 = firstTrailingBit(b1);
            b1 &= b1 - 1u;
            let y1 = modM(v1 * p.inv18_1, mb);
            let yCrt = (y0 * p.crt0 + y1 * p.crt1) % m01;
            var y = yStart + (yCrt + m01 - yStart % m01) % m01;
            for (; y < yEnd; y += m01) { test_y(low, h_lo, y, z0, z1, x2, z2); }
          }
        }
      } else {
        let hasTop = p.f1Count > 0u && p.m1 == 0u;
        var b0 = m0Mask;
        while (b0 != 0u) {
          let v0 = firstTrailingBit(b0);
          b0 &= b0 - 1u;
          let y0 = modM(v0 * p.inv18_0, ma);
          var y = yStart + (y0 + ma - yStart % ma) % ma;
          for (; y < yEnd; y += ma) {
            if (!hasTop || ((x1.x >> (y >> 9u)) & 1u) != 0u) {
              test_y(low, h_lo, y, z0, z1, x2, z2);
            }
          }
        }
      }
    } else {
      // Primary is Top16.
      let blockLo = half * 8u;
      var blocks = (m0Mask >> blockLo) & 0xFFu;
      if (p.f1Count > 0u && p.m1 > 0u) {
        let mb = p.m1;
        let m1Mask = select(x1.y, x1.x, half == 0u);
        if (m1Mask == 0u) { continue; }
        while (blocks != 0u) {
          let b = blockLo + firstTrailingBit(blocks);
          blocks &= blocks - 1u;
          let bStart = b << 9u;
          let bEnd = (b + 1u) << 9u;
          var b1 = m1Mask;
          while (b1 != 0u) {
            let v1 = firstTrailingBit(b1);
            b1 &= b1 - 1u;
            let y1 = modM(v1 * p.inv18_1, mb);
            var y = bStart + (y1 + mb - bStart % mb) % mb;
            for (; y < bEnd; y += mb) { test_y(low, h_lo, y, z0, z1, x2, z2); }
          }
        }
      } else {
        while (blocks != 0u) {
          let b = blockLo + firstTrailingBit(blocks);
          blocks &= blocks - 1u;
          for (var y = b << 9u; y < (b + 1u) << 9u; y++) { test_y(low, h_lo, y, z0, z1, x2, z2); }
        }
      }
    }
  }
}

`;

const ENTRY_SHADERS: Record<string, string> = {
  main_25: oddKernel('25u', '0x1FFFFFFu', 'main_25'),
  main_13: oddKernel('13u', '0x1FFFu', 'main_13'),
  main_11: oddKernel('11u', '0x7FFu', 'main_11'),
  main_5: oddKernel('5u', '0x1Fu', 'main_5'),
  main_3: oddKernel('3u', '0x7u', 'main_3'),
  main_odd: oddKernel('p.m0', '((1u << p.m0) - 1u)', 'main_odd'),
  main_top16: sweepKernel(
    'main_top16',
    /* wgsl */ `
  var mY = 0xFFFFu;
  for (var i = 0u; i < p.f0Count; i++) {
    let s = h_lo + wg_q[i];
    let t = ((wg_c1[i] + select(0u, DELTA1, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu) >> 27u;
    let ox = wg_oxB[i];
    mY &= (ox >> t) | (ox << (16u - t));
    if (mY == 0u) { break; }
  }
  return vec2(mY, mY);
`,
  ),
  main_scan: /* wgsl */ `
// Fallback scan when no linear filter clues exist (e.g. only triangular monuments).
@compute @workgroup_size(64)
fn main_scan(@builtin(global_invocation_id) gid: vec3<u32>) {
  let id = p.f0Count + gid.y * p.f1Count + gid.x;
  let slice = id % p.m0;
  let li = id / p.m0;
  if (li >= p.lowCount) { return; }
  let low = lows[li];
  let h0 = slice * p.m1;
  let end = min(h0 + p.m1, 0x10000000u);
  for (var h = h0; h < end; h++) {
    check(vec2((h << 20u) | low, h >> 12u));
  }
}
`,
};

const BIOME_SHADER = /* wgsl */ `
struct BiomeParams {
  lowCount: u32,
  numStages: u32,
  maxMisses: u32,
  capacity: u32,
}

@group(0) @binding(0) var<uniform> bp: BiomeParams;
@group(0) @binding(1) var<storage, read> lows: array<vec2<u32>>;
@group(0) @binding(2) var<storage, read> plan: array<u32>;
@group(0) @binding(3) var<storage, read_write> found: array<atomic<u32>>;

const GOLDEN = vec2<u32>(0x7F4A7C15u, 0x9E3779B9u);
const SILVER = vec2<u32>(0xF3BCC909u, 0x6A09E667u);
const STAF1  = vec2<u32>(0x1CE4E5B9u, 0xBF58476Du);
const STAF2  = vec2<u32>(0x133111EBu, 0x94D049BBu);
const INV_2P24 = 5.960464477539063e-8;

// 32 threads * 64 u32s (256 packed bytes per thread) = 8 KB SRAM, bank-conflict-free strided by lid.
var<workgroup> wg_perm: array<u32, 2048>;

fn mul32(a: u32, b: u32) -> vec2<u32> {
  let al = a & 0xFFFFu; let ah = a >> 16u; let bl = b & 0xFFFFu; let bh = b >> 16u;
  let ll = al * bl; let lh = al * bh; let hl = ah * bl;
  let mid = (ll >> 16u) + (lh & 0xFFFFu) + (hl & 0xFFFFu);
  return vec2((ll & 0xFFFFu) | (mid << 16u), ah * bh + (lh >> 16u) + (hl >> 16u) + (mid >> 16u));
}

fn u64_add(a: vec2<u32>, b: vec2<u32>) -> vec2<u32> {
  let lo = a.x + b.x;
  return vec2(lo, a.y + b.y + select(0u, 1u, lo < a.x));
}

fn u64_mul(a: vec2<u32>, b: vec2<u32>) -> vec2<u32> {
  let p = mul32(a.x, b.x);
  return vec2(p.x, p.y + a.x * b.y + a.y * b.x);
}

fn u64_rotl_lt32(v: vec2<u32>, k: u32) -> vec2<u32> {
  let r = 32u - k;
  return vec2((v.x << k) | (v.y >> r), (v.y << k) | (v.x >> r));
}

fn u64_rotl_49(v: vec2<u32>) -> vec2<u32> {
  return vec2((v.y << 17u) | (v.x >> 15u), (v.x << 17u) | (v.y >> 15u));
}

fn u64_shl21(v: vec2<u32>) -> vec2<u32> {
  return vec2(v.x << 21u, (v.y << 21u) | (v.x >> 11u));
}

fn u64_shr(v: vec2<u32>, k: u32) -> vec2<u32> {
  return vec2((v.x >> k) | (v.y << (32u - k)), v.y >> k);
}

fn mix_stafford(z0: vec2<u32>) -> vec2<u32> {
  var z = u64_mul(z0 ^ u64_shr(z0, 30u), STAF1);
  z = u64_mul(z ^ u64_shr(z, 27u), STAF2);
  return z ^ u64_shr(z, 31u);
}

struct Xoro { s0: vec2<u32>, s1: vec2<u32> }

fn xoro_new(lo: vec2<u32>, hi: vec2<u32>) -> Xoro {
  if ((lo.x | lo.y | hi.x | hi.y) == 0u) { return Xoro(GOLDEN, SILVER); }
  return Xoro(lo, hi);
}

fn xoro_from_seed(seed: vec2<u32>) -> Xoro {
  let lo = seed ^ SILVER;
  return xoro_new(mix_stafford(lo), mix_stafford(u64_add(lo, GOLDEN)));
}

fn xoro_next_long(r: ptr<function, Xoro>) -> vec2<u32> {
  let lo = (*r).s0;
  var hi = (*r).s1;
  let out = u64_add(u64_rotl_lt32(u64_add(lo, hi), 17u), lo);
  hi = hi ^ lo;
  (*r).s0 = u64_rotl_49(lo) ^ hi ^ u64_shl21(hi);
  (*r).s1 = u64_rotl_lt32(hi, 28u);
  return out;
}

fn xoro_next_int_small(r: ptr<function, Xoro>, bound: u32) -> u32 {
  var x = xoro_next_long(r).x;
  var lo = x * bound;
  if (lo < bound) {
    let thresh = (0u - bound) % bound;
    while (lo < thresh) {
      x = xoro_next_long(r).x;
      lo = x * bound;
    }
  }
  return (((x >> 16u) * bound) + (((x & 0xFFFFu) * bound) >> 16u)) >> 16u;
}

fn fade(t: f32) -> f32 {
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

fn grad_dot(hash: u32, x: f32, y: f32, z: f32) -> f32 {
  var h = hash & 15u;
  let hHi = select(select(0u, 9u, h == 13u), select(1u, 11u, h == 15u), h >= 14u);
  h = select(h, hHi, h >= 12u);
  let u = select(y, x, h < 8u);
  let v = select(z, y, h < 4u);
  return select(u, -u, (h & 1u) != 0u) + select(v, -v, (h & 2u) != 0u);
}

fn perm_get(lid: u32, idx: u32) -> u32 {
  let i = idx & 255u;
  return (wg_perm[(i >> 2u) * 32u + lid] >> ((i & 3u) * 8u)) & 0xFFu;
}

struct OctOff {
  xo_i: u32, xo_f: f32, fy: u32, dy: f32,
  dy1: f32, v: f32, zo_i: u32, zo_f: f32,
}

fn init_perm_wg(r: ptr<function, Xoro>, lid: u32) -> OctOff {
  let vx = xoro_next_long(r);
  let vy = xoro_next_long(r);
  let vz = xoro_next_long(r);
  let dy = f32(vy.y & 0x00FFFFFFu) * INV_2P24;
  for (var w = 0u; w < 64u; w++) {
    wg_perm[w * 32u + lid] = 0x03020100u + w * 0x04040404u;
  }
  for (var i = 0u; i < 255u; i++) {
    let j = xoro_next_int_small(r, 256u - i);
    let k = i + j;
    let wi = (i >> 2u) * 32u + lid;
    let wk = (k >> 2u) * 32u + lid;
    let si = (i & 3u) * 8u;
    let sk = (k & 3u) * 8u;
    let vi = (wg_perm[wi] >> si) & 0xFFu;
    let vk = (wg_perm[wk] >> sk) & 0xFFu;
    wg_perm[wi] = (wg_perm[wi] & ~(0xFFu << si)) | (vk << si);
    wg_perm[wk] = (wg_perm[wk] & ~(0xFFu << sk)) | (vi << sk);
  }
  return OctOff(
    vx.y >> 24u, f32(vx.y & 0x00FFFFFFu) * INV_2P24,
    vy.y >> 24u, dy, dy - 1.0, fade(dy),
    vz.y >> 24u, f32(vz.y & 0x00FFFFFFu) * INV_2P24,
  );
}

fn eval_perm_wg(lid: u32, off: OctOff, xi: u32, xf: f32, zi: u32, zf: f32) -> f32 {
  var dx = xf + off.xo_f;
  var fx = xi + off.xo_i;
  if (dx >= 1.0) { dx -= 1.0; fx += 1u; }
  var dz = zf + off.zo_f;
  var fz = zi + off.zo_i;
  if (dz >= 1.0) { dz -= 1.0; fz += 1u; }
  let a = perm_get(lid, fx) + off.fy;
  let b = perm_get(lid, fx + 1u) + off.fy;
  let aa = perm_get(lid, a) + fz;
  let ab = perm_get(lid, a + 1u) + fz;
  let ba = perm_get(lid, b) + fz;
  let bb = perm_get(lid, b + 1u) + fz;
  let u = fade(dx);
  let w = fade(dz);
  let dx1 = dx - 1.0;
  let dz1 = dz - 1.0;
  let dy = off.dy;
  let dy1 = off.dy1;
  let v = off.v;
  let x00 = mix(grad_dot(perm_get(lid, aa), dx, dy, dz), grad_dot(perm_get(lid, ba), dx1, dy, dz), u);
  let x10 = mix(grad_dot(perm_get(lid, ab), dx, dy1, dz), grad_dot(perm_get(lid, bb), dx1, dy1, dz), u);
  let x01 = mix(grad_dot(perm_get(lid, aa + 1u), dx, dy, dz1), grad_dot(perm_get(lid, ba + 1u), dx1, dy, dz1), u);
  let x11 = mix(grad_dot(perm_get(lid, ab + 1u), dx, dy1, dz1), grad_dot(perm_get(lid, bb + 1u), dx1, dy1, dz1), u);
  return mix(mix(x00, x10, v), mix(x01, x11, v), w);
}

fn sample_ok_gpu(boundsBase: u32, i: u32, q: i32, pad: i32, isRidge: bool) -> bool {
  let b = boundsBase + i * 8u;
  let lo0 = bitcast<i32>(plan[b]);
  let hi0 = bitcast<i32>(plan[b + 1u]);
  if (q >= lo0 - pad && q <= hi0 + pad) { return true; }
  if (!isRidge) { return false; }
  for (var j = 1u; j < 4u; j++) {
    let lo = bitcast<i32>(plan[b + j * 2u]);
    let hi = bitcast<i32>(plan[b + j * 2u + 1u]);
    if (lo > hi) { break; }
    if (q >= lo - pad && q <= hi + pad) { return true; }
  }
  return false;
}

@compute @workgroup_size(32)
fn main_biomes(@builtin(workgroup_id) wgid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let li = wgid.y;
  if (li >= bp.lowCount) { return; }
  let high16 = wgid.x * 32u + lid.x;
  let low = lows[li];
  let seed = vec2<u32>(low.x, (low.y & 0xFFFFu) | (high16 << 16u));

  var wr = xoro_from_seed(seed);
  let base0 = xoro_next_long(&wr);
  let base1 = xoro_next_long(&wr);

  var acc: array<f32, 64>;
  var pos = 4u;
  for (var si = 0u; si < bp.numStages; si++) {
    let dim = plan[pos];
    let h0 = vec2<u32>(plan[pos + 1u], plan[pos + 2u]);
    let h1 = vec2<u32>(plan[pos + 3u], plan[pos + 4u]);
    let numOct = plan[pos + 5u];
    let numAct = plan[pos + 6u];
    let shiftPad = i32(plan[pos + 7u]);
    let prefOcts = plan[pos + 8u];
    let prefRem = i32(plan[pos + 9u]);
    let isRidge = dim == 4u;

    let octBase = pos + 10u;
    let boundsBase = octBase + numOct * 6u;
    let coordsBase = boundsBase + numAct * 8u;

    var nr = xoro_new(h0 ^ base0, h1 ^ base1);
    let fa0 = xoro_next_long(&nr);
    let fa1 = xoro_next_long(&nr);
    let fb0 = xoro_next_long(&nr);
    let fb1 = xoro_next_long(&nr);

    for (var i = 0u; i < numAct; i++) { acc[i] = 0.0; }

    for (var k = 0u; k < numOct; k++) {
      let ob = octBase + k * 6u;
      let oh0 = vec2<u32>(plan[ob], plan[ob + 1u]);
      let oh1 = vec2<u32>(plan[ob + 2u], plan[ob + 3u]);
      let w = bitcast<f32>(plan[ob + 4u]);
      let rowBase = coordsBase + k * numAct * 8u;

      var ra = xoro_new(oh0 ^ fa0, oh1 ^ fa1);
      let offA = init_perm_wg(&ra, lid.x);
      for (var i = 0u; i < numAct; i++) {
        let cb = rowBase + i * 8u;
        acc[i] += w * eval_perm_wg(lid.x, offA, plan[cb], bitcast<f32>(plan[cb + 1u]), plan[cb + 2u], bitcast<f32>(plan[cb + 3u]));
      }

      var rb = xoro_new(oh0 ^ fb0, oh1 ^ fb1);
      let offB = init_perm_wg(&rb, lid.x);
      let checkNow = (prefOcts > 0u && k + 1u == prefOcts) || (k + 1u == numOct);
      if (checkNow) {
        let pad = select(shiftPad + prefRem, shiftPad, k + 1u == numOct);
        var misses = 0u;
        for (var i = 0u; i < numAct; i++) {
          let cb = rowBase + i * 8u + 4u;
          let val = acc[i] + w * eval_perm_wg(lid.x, offB, plan[cb], bitcast<f32>(plan[cb + 1u]), plan[cb + 2u], bitcast<f32>(plan[cb + 3u]));
          acc[i] = val;
          if (!sample_ok_gpu(boundsBase, i, i32(val * 10000.0), pad, isRidge)) {
            misses++;
            if (misses > bp.maxMisses) { return; }
          }
        }
      } else {
        for (var i = 0u; i < numAct; i++) {
          let cb = rowBase + i * 8u + 4u;
          acc[i] += w * eval_perm_wg(lid.x, offB, plan[cb], bitcast<f32>(plan[cb + 1u]), plan[cb + 2u], bitcast<f32>(plan[cb + 3u]));
        }
      }
    }
    pos = coordsBase + numOct * numAct * 8u;
  }

  let idx = atomicAdd(&found[0], 1u);
  if (idx < bp.capacity) {
    atomicStore(&found[1u + idx], (li << 16u) | high16);
  }
}
`;

/**
 * Page code: answers `seed-gpu` messages ({ id, job }) with ({ id, seeds/hits }) or ({ id, error }).
 * Pipelines and static job buffers are cached across batches to minimize overhead.
 */
export const GPU_PAGE = `
const { ipcRenderer } = require('electron');
const COMMON_SHADER = ${JSON.stringify(COMMON_SHADER)};
const ENTRY_SHADERS = ${JSON.stringify(ENTRY_SHADERS)};
const BIOME_SHADER = ${JSON.stringify(BIOME_SHADER)};
const CAPACITY = 1 << 16;
const BIOME_CAPACITY = CAPACITY * 2;
const MAX_Y_GROUPS = 32768;
const SCAN_PER_DISPATCH = 1 << 18;
let gpu;
let cached = null;
let cachedBiome = null;
let lowsBuf = null;
let lowsCap = 0;

async function setup() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;
  const device = await adapter.requestDevice();
  const S = GPUBufferUsage.STORAGE;
  const uniform = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const biomeUniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const found = device.createBuffer({ size: 4 + 8 * CAPACITY, usage: S | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  const read = device.createBuffer({ size: 4 + 8 * CAPACITY, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const info = adapter.info ?? {};
  return {
    device,
    pipelines: new Map(),
    uniform,
    biomeUniform,
    found,
    read,
    name: info.description || info.device || info.vendor || 'GPU',
  };
}

async function getPipeline(entry) {
  let pipe = gpu.pipelines.get(entry);
  if (!pipe) {
    const code = entry === 'main_biomes' ? BIOME_SHADER : COMMON_SHADER + ENTRY_SHADERS[entry];
    pipe = await gpu.device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module: gpu.device.createShaderModule({ code }), entryPoint: entry },
    });
    gpu.pipelines.set(entry, pipe);
  }
  return pipe;
}

function createStorage(data) {
  const { device } = gpu;
  const array = data.length ? (data instanceof Uint32Array ? data : Uint32Array.from(data)) : new Uint32Array(8);
  const buf = device.createBuffer({ size: Math.max(32, array.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(buf, 0, array);
  return buf;
}

function ensureJobBuffers(job) {
  if (cached && cached.id === job.id) return cached;
  if (cached) {
    cached.filters.destroy();
    cached.clues.destroy();
    cached.regions.destroy();
    cached.offsets.destroy();
  }
  cached = {
    id: job.id,
    filters: createStorage(job.filters),
    clues: createStorage(job.clues),
    regions: createStorage(job.regions),
    offsets: createStorage(job.offsets),
  };
  return cached;
}

function ensureBiomePlan(job) {
  if (cachedBiome && cachedBiome.id === job.id) return cachedBiome;
  cachedBiome?.plan.destroy();
  const planArr = job.plan instanceof Uint32Array ? job.plan : Uint32Array.from(job.plan);
  cachedBiome = {
    id: job.id,
    numStages: planArr[0] || 0,
    maxMisses: planArr[1] || 0,
    plan: createStorage(planArr),
  };
  return cachedBiome;
}

function ensureLowsBuffer(count) {
  if (lowsBuf && lowsCap >= count) return lowsBuf;
  lowsBuf?.destroy();
  lowsCap = Math.max(1024, 1 << Math.ceil(Math.log2(Math.max(1, count))));
  lowsBuf = gpu.device.createBuffer({ size: lowsCap * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  return lowsBuf;
}

async function runBiomes(job) {
  const lowsArr = job.lows instanceof Uint32Array ? job.lows : Uint32Array.from(job.lows);
  const lowCount = lowsArr.length >> 1;
  if (!lowCount) return { hits: [], overflow: false };
  const { device, biomeUniform, found, read } = gpu;
  const pipeline = await getPipeline('main_biomes');
  const bp = ensureBiomePlan(job);
  if (!bp.numStages) return { hits: [], overflow: true };
  const lBuf = ensureLowsBuffer(lowsArr.length);
  device.queue.writeBuffer(lBuf, 0, lowsArr);
  device.queue.writeBuffer(biomeUniform, 0, new Uint32Array([lowCount, bp.numStages, bp.maxMisses, BIOME_CAPACITY]));
  device.queue.writeBuffer(found, 0, new Uint32Array(1));
  const bind = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: biomeUniform } },
      { binding: 1, resource: { buffer: lBuf } },
      { binding: 2, resource: { buffer: bp.plan } },
      { binding: 3, resource: { buffer: found } },
    ],
  });
  const enc = device.createCommandEncoder();
  const pass = enc.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bind);
  pass.dispatchWorkgroups(2048, lowCount);
  pass.end();
  enc.copyBufferToBuffer(found, 0, read, 0, 4 + 4 * BIOME_CAPACITY);
  device.queue.submit([enc.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const out = new Uint32Array(read.getMappedRange().slice(0));
  read.unmap();
  const total = out[0];
  const count = Math.min(total, BIOME_CAPACITY);
  return { hits: Array.from(out.subarray(1, 1 + count)), overflow: total > BIOME_CAPACITY };
}

async function run(job) {
  if (!job.lows.length) return [];
  const { device, uniform, found, read } = gpu;
  const pipeline = await getPipeline(job.entry);
  const jb = ensureJobBuffers(job);
  const params = new Uint32Array(20);
  params.set(job.params);
  params[3] = CAPACITY;
  device.queue.writeBuffer(found, 0, new Uint32Array(1));

  if (job.entry === 'main_scan') {
    const lBuf = ensureLowsBuffer(job.lows.length);
    device.queue.writeBuffer(lBuf, 0, job.lows instanceof Uint32Array ? job.lows : Uint32Array.from(job.lows));
    const bind = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniform } },
        { binding: 1, resource: { buffer: lBuf } },
        { binding: 3, resource: { buffer: jb.clues } },
        { binding: 4, resource: { buffer: jb.regions } },
        { binding: 5, resource: { buffer: jb.offsets } },
        { binding: 6, resource: { buffer: found } },
      ],
    });
    params[0] = job.lows.length;
    const total = job.lows.length * params[6];
    for (let base = 0; base < total; base += SCAN_PER_DISPATCH) {
      const count = Math.min(SCAN_PER_DISPATCH, total - base);
      const groups = Math.ceil(count / 64);
      const x = Math.min(groups, 32768);
      params[4] = base;
      params[5] = x * 64;
      device.queue.writeBuffer(uniform, 0, params);
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bind);
      pass.dispatchWorkgroups(x, Math.ceil(groups / x));
      pass.end();
      device.queue.submit([enc.finish()]);
      if ((base / SCAN_PER_DISPATCH) % 8 === 7) await device.queue.onSubmittedWorkDone();
    }
  } else {
    const lBuf = ensureLowsBuffer(Math.min(job.lows.length, MAX_Y_GROUPS));
    const bind = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [uniform, lBuf, jb.filters, jb.clues, jb.regions, jb.offsets, found].map((b, binding) => ({ binding, resource: { buffer: b } })),
    });
    const groupsPerLow = params[1];
    for (let off = 0; off < job.lows.length; off += MAX_Y_GROUPS) {
      const slice = job.lows.subarray ? job.lows.subarray(off, off + MAX_Y_GROUPS) : Uint32Array.from(job.lows.slice(off, off + MAX_Y_GROUPS));
      params[0] = slice.length;
      device.queue.writeBuffer(lBuf, 0, slice);
      device.queue.writeBuffer(uniform, 0, params);
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bind);
      pass.dispatchWorkgroups(groupsPerLow, slice.length);
      pass.end();
      device.queue.submit([enc.finish()]);
      if (off + MAX_Y_GROUPS < job.lows.length) await device.queue.onSubmittedWorkDone();
    }
  }

  const enc = device.createCommandEncoder();
  enc.copyBufferToBuffer(found, 0, read, 0, 4 + 8 * CAPACITY);
  device.queue.submit([enc.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const out = new Uint32Array(read.getMappedRange().slice(0));
  read.unmap();
  const count = Math.min(out[0], CAPACITY);
  return Array.from(out.subarray(1, 1 + 2 * count));
}

ipcRenderer.on('seed-gpu', async (_event, { id, job }) => {
  try {
    gpu ??= await setup();
    if (!gpu) return ipcRenderer.send('seed-gpu', { id, error: 'No GPU' });
    if (!job) return ipcRenderer.send('seed-gpu', { id, name: gpu.name, seeds: [] });
    if (job.kind === 'biomes') {
      const res = await runBiomes(job);
      return ipcRenderer.send('seed-gpu', { id, name: gpu.name, ...res });
    }
    ipcRenderer.send('seed-gpu', { id, name: gpu.name, seeds: await run(job) });
  } catch (error) {
    ipcRenderer.send('seed-gpu', { id, error: String(error?.message ?? error) });
  }
});
`;
