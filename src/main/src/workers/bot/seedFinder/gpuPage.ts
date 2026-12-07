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

/** Generates one odd-modulus compute entry point with a compile-time modulus literal (fast %). */
function oddKernel(mExpr: string, maskAllExpr: string, name: string): string {
  return /* wgsl */ `
@compute @workgroup_size(128)
fn ${name}(@builtin(workgroup_id) wgid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let li = wgid.y;
  if (li >= p.lowCount) { return; }
  let low = lows[li];
  prepare_wg(low, lid.x);
  workgroupBarrier();

  let n0 = p.f0Count;
  let m = ${mExpr};
  let maskAll = ${maskAllExpr};
  let totalThreads = p.groupsPerLow * 128u;
  let tid = wgid.x * 128u + lid.x;
  let perThread = 32768u / totalThreads;
  let hStart = tid * perThread;
  let hEnd = hStart + perThread;

  if ((p.flags & 1u) == 0u) {
    if (n0 >= 3u) {
      let q0 = wg_q[0]; let c0 = wg_c1[0]; let ox0 = wg_oxB[0];
      let q1 = wg_q[1]; let c1 = wg_c1[1]; let ox1 = wg_oxB[1];
      let q2 = wg_q[2]; let c2 = wg_c1[2]; let ox2 = wg_oxB[2];
      for (var h_lo = hStart; h_lo < hEnd; h_lo++) {
        let s0 = h_lo + q0;
        let f0 = (c0 + select(0u, DELTA1, s0 >= 0x8000u) + ((s0 & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu;
        let r0 = f0 % ${mExpr};
        var mY = ((ox0 >> r0) | (ox0 << (m - r0))) & maskAll;

        let s1 = h_lo + q1;
        let f1 = (c1 + select(0u, DELTA1, s1 >= 0x8000u) + ((s1 & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu;
        let r1 = f1 % ${mExpr};
        mY &= (ox1 >> r1) | (ox1 << (m - r1));
        if (mY == 0u) { continue; }

        let s2 = h_lo + q2;
        let f2 = (c2 + select(0u, DELTA1, s2 >= 0x8000u) + ((s2 & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu;
        let r2 = f2 % ${mExpr};
        mY &= (ox2 >> r2) | (ox2 << (m - r2));
        if (mY == 0u) { continue; }

        for (var i = 3u; i < n0; i++) {
          let s = h_lo + wg_q[i];
          let f = (wg_c1[i] + select(0u, DELTA1, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu;
          let r = f % ${mExpr};
          let ox = wg_oxB[i];
          mY &= (ox >> r) | (ox << (m - r));
          if (mY == 0u) { break; }
        }
        if (mY != 0u) { finish_hlo(low, h_lo, vec2(mY, mY)); }
      }
    } else {
      for (var h_lo = hStart; h_lo < hEnd; h_lo++) {
        var mY = maskAll;
        for (var i = 0u; i < n0; i++) {
          let s = h_lo + wg_q[i];
          let f = (wg_c1[i] + select(0u, DELTA1, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu;
          let r = f % ${mExpr};
          let ox = wg_oxB[i];
          mY &= (ox >> r) | (ox << (m - r));
          if (mY == 0u) { break; }
        }
        if (mY != 0u) { finish_hlo(low, h_lo, vec2(mY, mY)); }
      }
    }
  } else {
    for (var h_lo = hStart; h_lo < hEnd; h_lo++) {
      var mY = vec2(maskAll, maskAll);
      for (var i = 0u; i < n0; i++) {
        let s = h_lo + wg_q[i];
        let f = (wg_c1[i] + select(0u, DELTA1, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu;
        let r = f % ${mExpr};
        let oxB = wg_oxB[i];
        let t = select(vec2(wg_ox0[i], oxB), vec2(oxB, wg_ox1[i]), f >= 0x40000000u);
        mY &= (t >> vec2(r)) | (t << vec2(m - r));
        if ((mY.x | mY.y) == 0u) { break; }
      }
      if ((mY.x | mY.y) != 0u) { finish_hlo(low, h_lo, mY); }
    }
  }
}
`;
}

const COMMON_SHADER = /* wgsl */ `
struct Params {
  lowCount: u32, groupsPerLow: u32, clueCount: u32, capacity: u32,
  f0Count: u32, f1Count: u32, m0: u32, m1: u32,
  flags: u32, inv18_0: u32, pow18_0: u32, inv18_1: u32,
  pow18_1: u32, m01: u32, crt0: u32, crt1: u32,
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
const MAX_F = 24u;

var<workgroup> wg_q: array<u32, MAX_F>;
var<workgroup> wg_c1: array<u32, MAX_F>;
var<workgroup> wg_c2: array<u32, MAX_F>;
var<workgroup> wg_ox0: array<u32, MAX_F>;
var<workgroup> wg_ox1: array<u32, MAX_F>;
var<workgroup> wg_oxB: array<u32, MAX_F>;
var<workgroup> wg_oz0: array<u32, MAX_F>;
var<workgroup> wg_oz1: array<u32, MAX_F>;
var<workgroup> wg_ozB: array<u32, MAX_F>;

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
  let totalF = p.f0Count + p.f1Count;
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

fn test_y(low: u32, h_lo: u32, y: u32, z0: vec2<u32>, z1: vec2<u32>) {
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
            for (; y < yEnd; y += m01) { test_y(low, h_lo, y, z0, z1); }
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
              test_y(low, h_lo, y, z0, z1);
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
            for (; y < bEnd; y += mb) { test_y(low, h_lo, y, z0, z1); }
          }
        }
      } else {
        while (blocks != 0u) {
          let b = blockLo + firstTrailingBit(blocks);
          blocks &= blocks - 1u;
          for (var y = b << 9u; y < (b + 1u) << 9u; y++) { test_y(low, h_lo, y, z0, z1); }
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
  main_top16: /* wgsl */ `
@compute @workgroup_size(128)
fn main_top16(@builtin(workgroup_id) wgid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let li = wgid.y;
  if (li >= p.lowCount) { return; }
  let low = lows[li];
  prepare_wg(low, lid.x);
  workgroupBarrier();

  let n0 = p.f0Count;
  let totalThreads = p.groupsPerLow * 128u;
  let tid = wgid.x * 128u + lid.x;
  let perThread = 32768u / totalThreads;
  let hStart = tid * perThread;
  let hEnd = hStart + perThread;

  if (n0 >= 3u) {
    let q0 = wg_q[0]; let c0 = wg_c1[0]; let ox0 = wg_oxB[0];
    let q1 = wg_q[1]; let c1 = wg_c1[1]; let ox1 = wg_oxB[1];
    let q2 = wg_q[2]; let c2 = wg_c1[2]; let ox2 = wg_oxB[2];
    for (var h_lo = hStart; h_lo < hEnd; h_lo++) {
      let s0 = h_lo + q0;
      let t0 = ((c0 + select(0u, DELTA1, s0 >= 0x8000u) + ((s0 & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu) >> 27u;
      var mY = ((ox0 >> t0) | (ox0 << (16u - t0))) & 0xFFFFu;

      let s1 = h_lo + q1;
      let t1 = ((c1 + select(0u, DELTA1, s1 >= 0x8000u) + ((s1 & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu) >> 27u;
      mY &= (ox1 >> t1) | (ox1 << (16u - t1));
      if (mY == 0u) { continue; }

      let s2 = h_lo + q2;
      let t2 = ((c2 + select(0u, DELTA1, s2 >= 0x8000u) + ((s2 & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu) >> 27u;
      mY &= (ox2 >> t2) | (ox2 << (16u - t2));
      if (mY == 0u) { continue; }

      for (var i = 3u; i < n0; i++) {
        let s = h_lo + wg_q[i];
        let t = ((wg_c1[i] + select(0u, DELTA1, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu) >> 27u;
        let ox = wg_oxB[i];
        mY &= (ox >> t) | (ox << (16u - t));
        if (mY == 0u) { break; }
      }
      if (mY != 0u) { finish_hlo(low, h_lo, vec2(mY, mY)); }
    }
  } else {
    for (var h_lo = hStart; h_lo < hEnd; h_lo++) {
      var mY = 0xFFFFu;
      for (var i = 0u; i < n0; i++) {
        let s = h_lo + wg_q[i];
        let t = ((wg_c1[i] + select(0u, DELTA1, s >= 0x8000u) + ((s & 0x7FFFu) ^ 0x5DEEu) * M31_1) & 0x7FFFFFFFu) >> 27u;
        let ox = wg_oxB[i];
        mY &= (ox >> t) | (ox << (16u - t));
        if (mY == 0u) { break; }
      }
      if (mY != 0u) { finish_hlo(low, h_lo, vec2(mY, mY)); }
    }
  }
}
`,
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

/**
 * Page code: answers `seed-gpu` messages ({ id, job }) with ({ id, seeds }) or ({ id, error }).
 * Pipelines and static job buffers are cached across low-part batches to minimize overhead.
 */
export const GPU_PAGE = `
const { ipcRenderer } = require('electron');
const COMMON_SHADER = ${JSON.stringify(COMMON_SHADER)};
const ENTRY_SHADERS = ${JSON.stringify(ENTRY_SHADERS)};
const CAPACITY = 1 << 16;
const MAX_Y_GROUPS = 32768;
const SCAN_PER_DISPATCH = 1 << 18;
let gpu;
let cached = null;
let lowsBuf = null;
let lowsCap = 0;

async function setup() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;
  const device = await adapter.requestDevice();
  const S = GPUBufferUsage.STORAGE;
  const uniform = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const found = device.createBuffer({ size: 4 + 8 * CAPACITY, usage: S | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  const read = device.createBuffer({ size: 4 + 8 * CAPACITY, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const info = adapter.info ?? {};
  return {
    device,
    pipelines: new Map(),
    uniform,
    found,
    read,
    name: info.description || info.device || info.vendor || 'GPU',
  };
}

async function getPipeline(entry) {
  let pipe = gpu.pipelines.get(entry);
  if (!pipe) {
    const code = COMMON_SHADER + ENTRY_SHADERS[entry];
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
  const array = data.length ? Uint32Array.from(data) : new Uint32Array(8);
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

function ensureLowsBuffer(count) {
  if (lowsBuf && lowsCap >= count) return lowsBuf;
  lowsBuf?.destroy();
  lowsCap = Math.max(1024, 1 << Math.ceil(Math.log2(Math.max(1, count))));
  lowsBuf = gpu.device.createBuffer({ size: lowsCap * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  return lowsBuf;
}

async function run(job) {
  if (!job.lows.length) return [];
  const { device, uniform, found, read } = gpu;
  const pipeline = await getPipeline(job.entry);
  const jb = ensureJobBuffers(job);
  const params = new Uint32Array(16);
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
    ipcRenderer.send('seed-gpu', { id, name: gpu.name, seeds: job ? await run(job) : [] });
  } catch (error) {
    ipcRenderer.send('seed-gpu', { id, error: String(error?.message ?? error) });
  }
});
`;
