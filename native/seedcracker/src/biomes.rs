//! Overworld biomes (1.18+): once the low 48 bits of the seed are known, the biomes a bot sees pick
//! the top 16 out of 65,536. For servers that hide or fake the hashed seed and flatten bedrock.
//!
//! The biome at a quart (4×4×4 blocks) comes from Minecraft's climate noises, which use all 64 seed
//! bits: temperature, humidity, continentalness, erosion and weirdness (all 2D, at coordinates moved
//! by the shift noise), plus a depth that grows below the terrain. Samples are read high above the
//! terrain, where depth is negative: the biome there is the surface box of the vanilla parameter
//! list (biome_table.rs) that holds the climate point, so the check is exact.
//!
//! Optimization overview:
//!   1. Spatial-correlation-aware adaptive unshifted pre-filters: scores temperature, humidity,
//!      erosion and ridge by independent spatial cells + cost, running the strongest stages first.
//!   2. Exact partial-octave pruning with sample-by-sample early exit: because
//!      |ImprovedNoise::noise| <= 1.0364, the first 2 octaves of temperature (half the Fisher-Yates
//!      shuffles) bound the full temperature within ±3292 quantized units and exit on the first
//!      `limit + 1` misses.
//!   3. Branchless `grad_dot`, hoisted y=0 constants, precomputed wrapped coordinates, and
//!      zero-bounds-check Fisher-Yates shuffles.
//!   4. Lazy shifted evaluation in selectivity order + O(1) distance-0 own-box fast path in `explains`.

use crate::biome_table::{BOXES, NAMES, NONE};
use crate::overworld::Xoroshiro;

/// MD5 of the noise names, as RandomSupport.seedFromHashOf splits them.
pub(crate) const HASH_TEMPERATURE: (u64, u64) = (0x5c7e_6b29_735f_0d7f, 0xf7d8_6f1b_bc73_4988);
pub(crate) const HASH_VEGETATION: (u64, u64) = (0x81bb_4d22_e8dc_168e, 0xf1c8_b4be_a163_03cd);
pub(crate) const HASH_CONTINENTALNESS: (u64, u64) = (0x8388_6c9d_0ae3_a662, 0xafa6_38a6_1b42_e8ad);
pub(crate) const HASH_EROSION: (u64, u64) = (0xd024_91e6_058f_6fd8, 0x4792_512c_94c1_7a80);
pub(crate) const HASH_RIDGE: (u64, u64) = (0xefc8_ef4d_3610_2b34, 0x1bee_eb32_4a0f_24ea);
pub(crate) const HASH_OFFSET: (u64, u64) = (0x0805_18cf_6af2_5384, 0x3f3d_fb40_a54f_ebd5);

/// MD5 of "octave_-10" .. "octave_-1", indexed by octave + 10.
pub(crate) const OCTAVE_HASH: [(u64, u64); 10] = [
    (0x36d3_26ee_d40e_feb2, 0x5be9_ce18_223c_636a),
    (0x082f_e255_f8be_6631, 0x4e96_119e_22de_dc81),
    (0x0ef6_8ec6_8504_005e, 0x48b6_bf93_a278_9640),
    (0xf112_6812_8982_754f, 0x257a_1d67_0430_b0aa),
    (0xe51c_98ce_7d1d_e664, 0x5f94_78a7_3304_0c45),
    (0x6d7b_49e7_e429_850a, 0x2e30_63c6_22a2_4777),
    (0xbd90_d537_7ba1_b762, 0xc073_17d4_19a7_548d),
    (0x53d3_9c67_52da_c858, 0xbcd1_c5a8_0ab6_5b3e),
    (0xb4a2_4d7a_84e7_677b, 0x023f_f966_8e89_b5c4),
    (0xdffa_22b5_34c5_f608, 0xb9b6_7517_d366_5ca9),
];

const INPUT_FACTOR: f64 = 337.0 / 331.0;
const IDENTITY_256: [u8; 256] = {
    let mut a = [0u8; 256];
    let mut i = 0;
    while i < 256 {
        a[i] = i as u8;
        i += 1;
    }
    a
};

/// Branchless gradient tables matching Minecraft's ImprovedNoise.gradDot (eliminates 16-way branch mispredicts).
const GX: [f64; 16] = [1.0, -1.0, 1.0, -1.0, 1.0, -1.0, 1.0, -1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, -1.0, 0.0];
const GY: [f64; 16] = [1.0, 1.0, -1.0, -1.0, 0.0, 0.0, 0.0, 0.0, 1.0, -1.0, 1.0, -1.0, 1.0, -1.0, 1.0, -1.0];
const GZ: [f64; 16] = [0.0, 0.0, 0.0, 0.0, 1.0, 1.0, -1.0, -1.0, 1.0, 1.0, -1.0, -1.0, 0.0, 1.0, 0.0, -1.0];

/// Unbounded sentinel for intervals touching the global edge of BOXES.
const UNBOUNDED: i32 = 1_000_000;

/// Conservative unshifted shift tolerances (quantized units, >2x-3x the 100k-point empirical max).
const SHIFT_ROOM: [i32; 5] = [450, 1000, 2000, 1000, 2800];

/// Climate noise indices matching BOXES columns.
pub const DIM_TEMP: usize = 0;
pub const DIM_HUMID: usize = 1;
pub const DIM_CONT: usize = 2;
pub const DIM_EROS: usize = 3;
pub const DIM_RIDGE: usize = 4;

#[derive(Clone, Copy)]
struct OctaveSpec {
    octave: i32,
    freq: f64,
    amp: f64,
    /// `amp * scale`, used for direct partial-octave accumulation.
    scaled_amp: f64,
}

#[derive(Clone, Copy)]
struct NoiseSpec {
    hash: (u64, u64),
    scale: f64,
    octaves: &'static [OctaveSpec],
    /// After evaluating octaves `0..prefix_len`, remaining octaves contribute at most `rem_bound`
    /// quantized units (proven via |ImprovedNoise::noise| <= 1.0364).
    prefix_checks: &'static [(usize, i32)],
}

const TEMP_OCTAVES: [OctaveSpec; 2] = [
    OctaveSpec { octave: -10, freq: 1.0 / 1024.0, amp: 1.5 * (32.0 / 63.0), scaled_amp: 1.5 * (32.0 / 63.0) * 1.25 },
    OctaveSpec { octave: -8, freq: 1.0 / 256.0, amp: (32.0 / 63.0) / 4.0, scaled_amp: (32.0 / 63.0) / 4.0 * 1.25 },
];
const HUMID_OCTAVES: [OctaveSpec; 2] = [
    OctaveSpec {
        octave: -8,
        freq: 1.0 / 256.0,
        amp: 32.0 / 63.0,
        scaled_amp: (32.0 / 63.0) * ((1.0 / 6.0) / (0.1 * 1.5)),
    },
    OctaveSpec {
        octave: -7,
        freq: 1.0 / 128.0,
        amp: (32.0 / 63.0) / 2.0,
        scaled_amp: ((32.0 / 63.0) / 2.0) * ((1.0 / 6.0) / (0.1 * 1.5)),
    },
];
const CONT_SCALE: f64 = (1.0 / 6.0) / (0.1 * (1.0 + 1.0 / 9.0));
const CONT_LOW: f64 = 256.0 / 511.0;
const CONT_OCTAVES: [OctaveSpec; 9] = [
    OctaveSpec { octave: -9, freq: 1.0 / 512.0, amp: 1.0 * CONT_LOW / 1.0, scaled_amp: 1.0 * CONT_LOW / 1.0 * CONT_SCALE },
    OctaveSpec { octave: -8, freq: 1.0 / 256.0, amp: 1.0 * CONT_LOW / 2.0, scaled_amp: 1.0 * CONT_LOW / 2.0 * CONT_SCALE },
    OctaveSpec { octave: -7, freq: 1.0 / 128.0, amp: 2.0 * CONT_LOW / 4.0, scaled_amp: 2.0 * CONT_LOW / 4.0 * CONT_SCALE },
    OctaveSpec { octave: -6, freq: 1.0 / 64.0, amp: 2.0 * CONT_LOW / 8.0, scaled_amp: 2.0 * CONT_LOW / 8.0 * CONT_SCALE },
    OctaveSpec { octave: -5, freq: 1.0 / 32.0, amp: 2.0 * CONT_LOW / 16.0, scaled_amp: 2.0 * CONT_LOW / 16.0 * CONT_SCALE },
    OctaveSpec { octave: -4, freq: 1.0 / 16.0, amp: 1.0 * CONT_LOW / 32.0, scaled_amp: 1.0 * CONT_LOW / 32.0 * CONT_SCALE },
    OctaveSpec { octave: -3, freq: 1.0 / 8.0, amp: 1.0 * CONT_LOW / 64.0, scaled_amp: 1.0 * CONT_LOW / 64.0 * CONT_SCALE },
    OctaveSpec { octave: -2, freq: 1.0 / 4.0, amp: 1.0 * CONT_LOW / 128.0, scaled_amp: 1.0 * CONT_LOW / 128.0 * CONT_SCALE },
    OctaveSpec { octave: -1, freq: 1.0 / 2.0, amp: 1.0 * CONT_LOW / 256.0, scaled_amp: 1.0 * CONT_LOW / 256.0 * CONT_SCALE },
];
const EROS_SCALE: f64 = (1.0 / 6.0) / (0.1 * (1.0 + 1.0 / 5.0));
const EROS_LOW: f64 = 16.0 / 31.0;
const EROS_OCTAVES: [OctaveSpec; 4] = [
    OctaveSpec { octave: -9, freq: 1.0 / 512.0, amp: EROS_LOW / 1.0, scaled_amp: EROS_LOW / 1.0 * EROS_SCALE },
    OctaveSpec { octave: -8, freq: 1.0 / 256.0, amp: EROS_LOW / 2.0, scaled_amp: EROS_LOW / 2.0 * EROS_SCALE },
    OctaveSpec { octave: -6, freq: 1.0 / 64.0, amp: EROS_LOW / 8.0, scaled_amp: EROS_LOW / 8.0 * EROS_SCALE },
    OctaveSpec { octave: -5, freq: 1.0 / 32.0, amp: EROS_LOW / 16.0, scaled_amp: EROS_LOW / 16.0 * EROS_SCALE },
];
const RIDGE_SCALE: f64 = 1.25;
const RIDGE_LOW: f64 = 32.0 / 63.0;
const RIDGE_OCTAVES: [OctaveSpec; 3] = [
    OctaveSpec { octave: -7, freq: 1.0 / 128.0, amp: 1.0 * RIDGE_LOW / 1.0, scaled_amp: 1.0 * RIDGE_LOW / 1.0 * RIDGE_SCALE },
    OctaveSpec { octave: -6, freq: 1.0 / 64.0, amp: 2.0 * RIDGE_LOW / 2.0, scaled_amp: 2.0 * RIDGE_LOW / 2.0 * RIDGE_SCALE },
    OctaveSpec { octave: -5, freq: 1.0 / 32.0, amp: 1.0 * RIDGE_LOW / 4.0, scaled_amp: 1.0 * RIDGE_LOW / 4.0 * RIDGE_SCALE },
];
const SHIFT_SCALE: f64 = 1.25;
const SHIFT_LOW: f64 = 8.0 / 15.0;
const SHIFT_OCTAVES: [OctaveSpec; 3] = [
    OctaveSpec { octave: -3, freq: 1.0 / 8.0, amp: SHIFT_LOW / 1.0, scaled_amp: SHIFT_LOW / 1.0 * SHIFT_SCALE },
    OctaveSpec { octave: -2, freq: 1.0 / 4.0, amp: SHIFT_LOW / 2.0, scaled_amp: SHIFT_LOW / 2.0 * SHIFT_SCALE },
    OctaveSpec { octave: -1, freq: 1.0 / 2.0, amp: SHIFT_LOW / 4.0, scaled_amp: SHIFT_LOW / 4.0 * SHIFT_SCALE },
];

const SPECS: [NoiseSpec; 5] = [
    NoiseSpec { hash: HASH_TEMPERATURE, scale: 1.25, octaves: &TEMP_OCTAVES, prefix_checks: &[(1, 3292)] },
    NoiseSpec { hash: HASH_VEGETATION, scale: (1.0 / 6.0) / (0.1 * 1.5), octaves: &HUMID_OCTAVES, prefix_checks: &[(1, 5852)] },
    NoiseSpec { hash: HASH_CONTINENTALNESS, scale: CONT_SCALE, octaves: &CONT_OCTAVES, prefix_checks: &[(3, 6756), (4, 2863), (5, 916)] },
    NoiseSpec { hash: HASH_EROSION, scale: EROS_SCALE, octaves: &EROS_OCTAVES, prefix_checks: &[(2, 2789), (3, 932)] },
    NoiseSpec { hash: HASH_RIDGE, scale: RIDGE_SCALE, octaves: &RIDGE_OCTAVES, prefix_checks: &[(2, 3292)] },
];

#[inline(always)]
fn fade(t: f64) -> f64 {
    t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
}

#[inline(always)]
fn lerp(t: f64, a: f64, b: f64) -> f64 {
    a + t * (b - a)
}

#[inline(always)]
fn wrap(d: f64) -> f64 {
    d - (d / 33_554_432.0 + 0.5).floor() * 33_554_432.0
}

#[inline(always)]
fn grad_dot(hash: u8, x: f64, y: f64, z: f64) -> f64 {
    let i = (hash & 15) as usize;
    GX[i] * x + GY[i] * y + GZ[i] * z
}

/// One Perlin octave prepared for fast y=0 evaluation.
struct PermY0 {
    p: [u8; 256],
    xo_i: i32,
    xo_f: f64,
    fy: i32,
    dy: f64,
    dy1: f64,
    v: f64,
    zo_i: i32,
    zo_f: f64,
}

impl PermY0 {
    #[inline]
    fn from_parts(p: [u8; 256], xo: f64, yo: f64, zo: f64) -> Self {
        let (xo_fl, yo_fl, zo_fl) = (xo.floor(), yo.floor(), zo.floor());
        let dy = yo - yo_fl;
        PermY0 {
            p,
            xo_i: xo_fl as i32,
            xo_f: xo - xo_fl,
            fy: yo_fl as i32,
            dy,
            dy1: dy - 1.0,
            v: fade(dy),
            zo_i: zo_fl as i32,
            zo_f: zo - zo_fl,
        }
    }

    /// Builds two independent Perlin octaves interleaved in one loop to expose 2x ILP across
    /// the two independent Xoroshiro state chains and L1 permutation arrays.
    #[inline(never)]
    fn new_pair(rng_a: &mut Xoroshiro, rng_b: &mut Xoroshiro) -> (Self, Self) {
        let (xoa, yoa, zoa) = (rng_a.next_double() * 256.0, rng_a.next_double() * 256.0, rng_a.next_double() * 256.0);
        let (xob, yob, zob) = (rng_b.next_double() * 256.0, rng_b.next_double() * 256.0, rng_b.next_double() * 256.0);
        let mut pa = IDENTITY_256;
        let mut pb = IDENTITY_256;
        for i in 0..255usize {
            let bound = (256 - i) as u32;
            let ja = rng_a.next_int(bound) as usize;
            let jb = rng_b.next_int(bound) as usize;
            let ka = (i + ja) & 255;
            let kb = (i + jb) & 255;
            pa.swap(i, ka);
            pb.swap(i, kb);
        }
        (Self::from_parts(pa, xoa, yoa, zoa), Self::from_parts(pb, xob, yob, zob))
    }

    /// Builds four independent Perlin octaves interleaved (2 seeds × A/B) for 4x ILP on wide OOO cores.
    #[inline(never)]
    fn new_quad(r0: &mut Xoroshiro, r1: &mut Xoroshiro, r2: &mut Xoroshiro, r3: &mut Xoroshiro) -> (Self, Self, Self, Self) {
        let (x0, y0, z0) = (r0.next_double() * 256.0, r0.next_double() * 256.0, r0.next_double() * 256.0);
        let (x1, y1, z1) = (r1.next_double() * 256.0, r1.next_double() * 256.0, r1.next_double() * 256.0);
        let (x2, y2, z2) = (r2.next_double() * 256.0, r2.next_double() * 256.0, r2.next_double() * 256.0);
        let (x3, y3, z3) = (r3.next_double() * 256.0, r3.next_double() * 256.0, r3.next_double() * 256.0);
        let (mut p0, mut p1, mut p2, mut p3) = (IDENTITY_256, IDENTITY_256, IDENTITY_256, IDENTITY_256);
        for i in 0..255usize {
            let b = (256 - i) as u32;
            let k0 = (i + r0.next_int(b) as usize) & 255;
            let k1 = (i + r1.next_int(b) as usize) & 255;
            let k2 = (i + r2.next_int(b) as usize) & 255;
            let k3 = (i + r3.next_int(b) as usize) & 255;
            p0.swap(i, k0);
            p1.swap(i, k1);
            p2.swap(i, k2);
            p3.swap(i, k3);
        }
        (
            Self::from_parts(p0, x0, y0, z0),
            Self::from_parts(p1, x1, y1, z1),
            Self::from_parts(p2, x2, y2, z2),
            Self::from_parts(p3, x3, y3, z3),
        )
    }

    #[inline(always)]
    fn eval_pre(&self, c: PreCoord) -> f64 {
        let mut dx = c.xf + self.xo_f;
        let mut fx = c.xi + self.xo_i;
        if dx >= 1.0 {
            dx -= 1.0;
            fx += 1;
        }
        let mut dz = c.zf + self.zo_f;
        let mut fz = c.zi + self.zo_i;
        if dz >= 1.0 {
            dz -= 1.0;
            fz += 1;
        }
        let p = &self.p;
        let a = p[(fx & 255) as usize] as i32 + self.fy;
        let b = p[((fx + 1) & 255) as usize] as i32 + self.fy;
        let aa = p[(a & 255) as usize] as i32 + fz;
        let ab = p[((a + 1) & 255) as usize] as i32 + fz;
        let ba = p[(b & 255) as usize] as i32 + fz;
        let bb = p[((b + 1) & 255) as usize] as i32 + fz;
        let g = |i: i32, x: f64, y: f64, z: f64| grad_dot(p[(i & 255) as usize], x, y, z);
        let u = fade(dx);
        let w = fade(dz);
        let dx1 = dx - 1.0;
        let dz1 = dz - 1.0;
        let (dy, dy1, v) = (self.dy, self.dy1, self.v);
        lerp(
            w,
            lerp(v, lerp(u, g(aa, dx, dy, dz), g(ba, dx1, dy, dz)), lerp(u, g(ab, dx, dy1, dz), g(bb, dx1, dy1, dz))),
            lerp(v, lerp(u, g(aa + 1, dx, dy, dz1), g(ba + 1, dx1, dy, dz1)), lerp(u, g(ab + 1, dx, dy1, dz1), g(bb + 1, dx1, dy1, dz1))),
        )
    }
}

/// Initializes a single reusable permutation table + (xo, yo, zo) from an octave RNG.
#[inline]
fn init_perm(rng: &mut Xoroshiro, p: &mut [u8; 256]) -> (f64, f64, f64) {
    let xo = rng.next_double() * 256.0;
    let yo = rng.next_double() * 256.0;
    let zo = rng.next_double() * 256.0;
    *p = IDENTITY_256;
    for i in 0..255usize {
        let j = rng.next_int((256 - i) as u32) as usize;
        let k = (i + j) & 255;
        p.swap(i, k);
    }
    (xo, yo, zo)
}

/// Evaluates 3D Perlin noise at arbitrary (x, y, z) using `p` and `(xo, yo, zo)`.
#[inline]
fn eval_perm_3d(p: &[u8; 256], xo: f64, yo: f64, zo: f64, x: f64, y: f64, z: f64) -> f64 {
    let (px, py, pz) = (x + xo, y + yo, z + zo);
    let (fx, fy, fz) = (px.floor(), py.floor(), pz.floor());
    let (dx, dy, dz) = (px - fx, py - fy, pz - fz);
    let (fx, fy, fz) = (fx as i32, fy as i32, fz as i32);
    let at = |i: i32| p[(i & 255) as usize] as i32;
    let a = at(fx) + fy;
    let b = at(fx + 1) + fy;
    let (aa, ab, ba, bb) = (at(a) + fz, at(a + 1) + fz, at(b) + fz, at(b + 1) + fz);
    let g = |i: i32, x: f64, y: f64, z: f64| grad_dot(p[(i & 255) as usize], x, y, z);
    let (u, v, w) = (fade(dx), fade(dy), fade(dz));
    lerp(
        w,
        lerp(v, lerp(u, g(aa, dx, dy, dz), g(ba, dx - 1.0, dy, dz)), lerp(u, g(ab, dx, dy - 1.0, dz), g(bb, dx - 1.0, dy - 1.0, dz))),
        lerp(
            v,
            lerp(u, g(aa + 1, dx, dy, dz - 1.0), g(ba + 1, dx - 1.0, dy, dz - 1.0)),
            lerp(u, g(ab + 1, dx, dy - 1.0, dz - 1.0), g(bb + 1, dx - 1.0, dy - 1.0, dz - 1.0)),
        ),
    )
}

/// Precomputed integer+fractional wrapped coordinates for y=0 Perlin evaluation.
#[derive(Clone, Copy)]
struct PreCoord {
    xi: i32,
    xf: f64,
    zi: i32,
    zf: f64,
}

impl PreCoord {
    fn new(qx: i32, qz: i32, scale: f64) -> Self {
        let wx = wrap(qx as f64 * scale);
        let wz = wrap(qz as f64 * scale);
        let xi = wx.floor();
        let zi = wz.floor();
        PreCoord { xi: xi as i32, xf: wx - xi, zi: zi as i32, zf: wz - zi }
    }
}

/// Evaluates Perlin noise at y=0 for arbitrary shifted (x, z) with hoisted y-constants.
#[inline]
#[allow(clippy::too_many_arguments)]
fn eval_perm_y0(p: &[u8; 256], xo: f64, fy: i32, dy: f64, dy1: f64, v: f64, zo: f64, x: f64, z: f64) -> f64 {
    let px = x + xo;
    let pz = z + zo;
    let fx_f = px.floor();
    let fz_f = pz.floor();
    let dx = px - fx_f;
    let dz = pz - fz_f;
    let fx = fx_f as i32;
    let fz = fz_f as i32;
    let at = |i: i32| p[(i & 255) as usize] as i32;
    let a = at(fx) + fy;
    let b = at(fx + 1) + fy;
    let (aa, ab, ba, bb) = (at(a) + fz, at(a + 1) + fz, at(b) + fz, at(b + 1) + fz);
    let g = |i: i32, x: f64, y: f64, z: f64| grad_dot(p[(i & 255) as usize], x, y, z);
    let u = fade(dx);
    let w = fade(dz);
    let dx1 = dx - 1.0;
    let dz1 = dz - 1.0;
    lerp(
        w,
        lerp(v, lerp(u, g(aa, dx, dy, dz), g(ba, dx1, dy, dz)), lerp(u, g(ab, dx, dy1, dz), g(bb, dx1, dy1, dz))),
        lerp(v, lerp(u, g(aa + 1, dx, dy, dz1), g(ba + 1, dx1, dy, dz1)), lerp(u, g(ab + 1, dx, dy1, dz1), g(bb + 1, dx1, dy1, dz1))),
    )
}

/// Climate.quantizeCoord of a density function's value.
#[inline(always)]
fn quantize(value: f64) -> i32 {
    ((value as f32) * 10_000.0) as i32
}

#[inline(always)]
fn factories(base: (u64, u64), hash: (u64, u64)) -> ((u64, u64), (u64, u64)) {
    let mut rng = Xoroshiro::new(hash.0 ^ base.0, hash.1 ^ base.1);
    (rng.fork(), rng.fork())
}

/// Computes exact shifted (x, z) for every sample using one reusable permutation buffer.
fn compute_shifted(base: (u64, u64), samples: &[Sample], p: &mut [u8; 256], out: &mut [(f64, f64)]) {
    let (fa, fb) = factories(base, HASH_OFFSET);
    let n = samples.len();
    let mut sx = [0.0f64; 64];
    let mut sz = [0.0f64; 64];
    let mut sx_v = if n > 64 { vec![0.0f64; n] } else { Vec::new() };
    let mut sz_v = if n > 64 { vec![0.0f64; n] } else { Vec::new() };
    let (ax, az): (&mut [f64], &mut [f64]) = if n <= 64 { (&mut sx[..n], &mut sz[..n]) } else { (&mut sx_v, &mut sz_v) };

    for o in SHIFT_OCTAVES {
        let h = OCTAVE_HASH[(o.octave + 10) as usize];
        let freq_a = o.freq;
        let freq_b = o.freq * INPUT_FACTOR;
        let amp = o.amp;

        let (xo, yo, zo) = init_perm(&mut Xoroshiro::new(h.0 ^ fa.0, h.1 ^ fa.1), p);
        for (i, s) in samples.iter().enumerate() {
            let (x, z) = (s.qx as f64, s.qz as f64);
            ax[i] += amp * eval_perm_3d(p, xo, yo, zo, wrap(x * freq_a), 0.0, wrap(z * freq_a));
            az[i] += amp * eval_perm_3d(p, xo, yo, zo, wrap(z * freq_a), wrap(x * freq_a), 0.0);
        }

        let (xo, yo, zo) = init_perm(&mut Xoroshiro::new(h.0 ^ fb.0, h.1 ^ fb.1), p);
        for (i, s) in samples.iter().enumerate() {
            let (x, z) = (s.qx as f64, s.qz as f64);
            ax[i] += amp * eval_perm_3d(p, xo, yo, zo, wrap(x * freq_b), 0.0, wrap(z * freq_b));
            az[i] += amp * eval_perm_3d(p, xo, yo, zo, wrap(z * freq_b), wrap(x * freq_b), 0.0);
        }
    }

    for (i, s) in samples.iter().enumerate() {
        out[i] = (s.qx as f64 + ax[i] * SHIFT_SCALE * 4.0, s.qz as f64 + az[i] * SHIFT_SCALE * 4.0);
    }
}

/// Checks if a point lies inside any box of `own` (distance 0 fast-path), else falls back to nearest in BOXES.
fn explains_fast(point: [i32; 5], biome: u8, own_boxes: &[usize]) -> bool {
    for &idx in own_boxes {
        let b = &BOXES[idx].0;
        if (0..5).all(|i| point[i] >= b[2 * i] as i32 && point[i] <= b[2 * i + 1] as i32) {
            return true;
        }
    }
    explains_exact(point, biome)
}

/// Exact nearest-box check across all 854 vanilla surface boxes.
fn explains_exact(point: [i32; 5], biome: u8) -> bool {
    let mut best = i64::MAX;
    let mut found = false;
    for (b, id, alt) in BOXES.iter() {
        let mut d: i64 = 0;
        for i in 0..5 {
            let (lo, hi, v) = (b[2 * i] as i64, b[2 * i + 1] as i64, point[i] as i64);
            let diff = (lo - v).max(v - hi).max(0);
            d += diff * diff;
        }
        let own = *id == biome || *alt == biome;
        if d < best {
            best = d;
            found = own;
        } else if d == best {
            found |= own;
        }
    }
    found
}

pub fn biome_index(name: &str) -> Option<u8> {
    let name = name.strip_prefix("minecraft:").unwrap_or(name);
    NAMES.iter().position(|&n| n == name).map(|i| i as u8)
}

/// A biome the bot saw high above the terrain, at quart coordinates.
#[derive(Clone, Copy, Debug)]
pub struct Sample {
    pub qx: i32,
    pub qz: i32,
    pub biome: u8,
}

/// Precomputed unshifted pre-filter stage for one climate noise.
struct UnshiftedStage {
    dim: usize,
    /// Indices of samples that are actually constrained on this axis, tightest first.
    active: Vec<usize>,
    /// Per active sample: bounding interval (lo, hi) already including global-edge expansion (NOT shift room).
    bounds: Vec<(i32, i32)>,
    /// Per active sample: exact merged intervals for multi-interval axes (dim 4 / ridge).
    multi: Vec<Vec<(i32, i32)>>,
    /// Per octave `k`, `(coords_a[active_idx], coords_b[active_idx])`.
    coords: Vec<(Vec<PreCoord>, Vec<PreCoord>)>,
    /// Score used to order stages (lower = run earlier).
    cost_score: f64,
}

/// Checks full seeds against the biomes the bot saw; built once per search.
pub struct Check {
    samples: Vec<Sample>,
    /// Per dimension (0..5), per biome: merged allowed intervals with global-edge expansion.
    intervals: [Vec<Vec<(i32, i32)>>; 5],
    /// Per dimension (0..5), per biome: single bounding interval (lo, hi) with global-edge expansion.
    bbox: [Vec<(i32, i32)>; 5],
    /// Per biome: indices into `BOXES` that belong to this biome (as id or alt).
    own_boxes: Vec<Vec<usize>>,
    /// Unshifted pre-filter stages in optimal order (0..4 stages).
    unshifted: Vec<UnshiftedStage>,
    /// Order in which shifted dimensions (0..5) are evaluated (strongest per table first).
    shifted_order: [usize; 5],
    /// Samples that may disagree: a custom-painted area, chunks from an older version.
    misses: usize,
}

/// More full seeds than this means the biomes are too few to tell them apart.
const MAX_RESULTS: usize = 4;

/// Approximate probability that a zero-mean climate noise (stddev `sigma`) falls in `[lo, hi]`.
fn approx_pass_prob(intervals: &[(i32, i32)], pad: i32, sigma: f64) -> f64 {
    let cdf = |x: f64| -> f64 {
        let z = x / (sigma * std::f64::consts::SQRT_2);
        let sign = if z < 0.0 { -1.0 } else { 1.0 };
        let a = z.abs();
        let t = 1.0 / (1.0 + 0.3275911 * a);
        let poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
        let erf = sign * (1.0 - poly * (-a * a).exp());
        0.5 * (1.0 + erf)
    };
    let mut prob = 0.0;
    let mut prev_hi = f64::NEG_INFINITY;
    for &(lo, hi) in intervals {
        let a = if lo <= -UNBOUNDED / 2 { f64::NEG_INFINITY } else { (lo - pad) as f64 }.max(prev_hi);
        let b = if hi >= UNBOUNDED / 2 { f64::INFINITY } else { (hi + pad) as f64 };
        if b > a {
            let ca = if a.is_infinite() { 0.0 } else { cdf(a) };
            let cb = if b.is_infinite() { 1.0 } else { cdf(b) };
            prob += (cb - ca).max(0.0);
            prev_hi = b;
        }
    }
    prob.clamp(0.0, 1.0)
}

/// Estimates survival probability accounting for spatial correlation: samples within one
/// correlation cell of size `cell` quarts share nearly the same noise value, so we pick the
/// tightest representative per cell (and scale the effective miss allowance accordingly).
fn spatial_survival(samples: &[Sample], active: &[(usize, f64)], cell: i32, misses: usize) -> f64 {
    if active.len() <= misses {
        return 1.0;
    }
    let mut best_per_cell = std::collections::HashMap::<(i32, i32), f64>::new();
    for &(idx, p) in active {
        let s = samples[idx];
        let key = (s.qx.div_euclid(cell), s.qz.div_euclid(cell));
        best_per_cell.entry(key).and_modify(|v| *v = v.min(p)).or_insert(p);
    }
    let probs: Vec<f64> = best_per_cell.into_values().collect();
    // Scale miss budget proportionally to independent cell count (conservative).
    let eff_misses = (misses * probs.len() + active.len() - 1) / active.len();
    if probs.len() <= eff_misses {
        return 1.0;
    }
    let mut dp = vec![0.0f64; eff_misses + 1];
    dp[0] = 1.0;
    for p in probs {
        let q = 1.0 - p;
        for m in (1..=eff_misses).rev() {
            dp[m] = dp[m] * p + dp[m - 1] * q;
        }
        dp[0] *= p;
    }
    dp.iter().sum::<f64>().clamp(0.0, 1.0)
}

impl Check {
    /// Samples of biomes outside the table (modded, nether) are left out.
    pub fn new(samples: Vec<Sample>) -> Check {
        let mut global_min = [i32::MAX; 5];
        let mut global_max = [i32::MIN; 5];
        for (b, _, _) in BOXES.iter() {
            for d in 0..5 {
                global_min[d] = global_min[d].min(b[2 * d] as i32);
                global_max[d] = global_max[d].max(b[2 * d + 1] as i32);
            }
        }

        let mut intervals: [Vec<Vec<(i32, i32)>>; 5] = std::array::from_fn(|_| vec![Vec::new(); NAMES.len()]);
        let mut own_boxes = vec![Vec::new(); NAMES.len()];
        for (idx, (b, biome, alt)) in BOXES.iter().enumerate() {
            for id in [*biome, *alt] {
                if id != NONE {
                    own_boxes[id as usize].push(idx);
                    for d in 0..5 {
                        intervals[d][id as usize].push((b[2 * d] as i32, b[2 * d + 1] as i32));
                    }
                }
            }
        }

        let mut bbox: [Vec<(i32, i32)>; 5] = std::array::from_fn(|_| vec![(-UNBOUNDED, UNBOUNDED); NAMES.len()]);
        for d in 0..5 {
            for b in 0..NAMES.len() {
                let ranges = &mut intervals[d][b];
                ranges.sort();
                let mut merged: Vec<(i32, i32)> = Vec::new();
                for &(lo, hi) in ranges.iter() {
                    let lo = if lo <= global_min[d] { -UNBOUNDED } else { lo };
                    let hi = if hi >= global_max[d] { UNBOUNDED } else { hi };
                    match merged.last_mut() {
                        Some(last) if lo <= last.1 => last.1 = last.1.max(hi),
                        _ => merged.push((lo, hi)),
                    }
                }
                if !merged.is_empty() {
                    bbox[d][b] = (merged[0].0, merged.last().unwrap().1);
                }
                *ranges = merged;
            }
        }

        let samples: Vec<Sample> = samples.into_iter().filter(|s| (s.biome as usize) < NAMES.len()).collect();
        let misses = samples.len() / 10;

        // Empirical standard deviations and spatial correlation cell sizes (quarts) per noise.
        const SIGMA: [f64; 5] = [4400.0, 3500.0, 4800.0, 4200.0, 5200.0];
        const CORR_CELL: [i32; 5] = [256, 96, 128, 128, 48];

        // Build candidate unshifted pre-filter stages across all 5 climate noises (temp, humid, cont, eros, ridge).
        let mut unshifted = Vec::new();
        for dim in [DIM_TEMP, DIM_HUMID, DIM_CONT, DIM_EROS, DIM_RIDGE] {
            let spec = &SPECS[dim];
            let pad = SHIFT_ROOM[dim] + 2;
            let mut active: Vec<(usize, f64)> = samples
                .iter()
                .enumerate()
                .filter_map(|(i, s)| {
                    let p = approx_pass_prob(&intervals[dim][s.biome as usize], pad, SIGMA[dim]);
                    (p < 0.995).then_some((i, p))
                })
                .collect();
            if active.len() <= misses {
                continue;
            }
            // Sort active samples tightest-first for fastest sample-by-sample early exit!
            active.sort_by(|a, b| a.1.total_cmp(&b.1));
            let surv_est = spatial_survival(&samples, &active, CORR_CELL[dim], misses);
            if surv_est > 0.85 {
                continue;
            }

            // Expected number of tables for this stage (accounting for partial-octave early exit).
            let mut expected_tables = (spec.octaves.len() * 2) as f64;
            if let Some(&(pref_octs, rem_bound)) = spec.prefix_checks.first() {
                let active_pref: Vec<(usize, f64)> = active
                    .iter()
                    .map(|&(i, _)| (i, approx_pass_prob(&intervals[dim][samples[i].biome as usize], pad + rem_bound, SIGMA[dim])))
                    .collect();
                let surv_pref = spatial_survival(&samples, &active_pref, CORR_CELL[dim], misses);
                let pref_tables = (pref_octs * 2) as f64;
                expected_tables = pref_tables + surv_pref * (expected_tables - pref_tables);
            }

            let active_idx: Vec<usize> = active.iter().map(|&(i, _)| i).collect();
            let bounds: Vec<(i32, i32)> = active_idx.iter().map(|&i| bbox[dim][samples[i].biome as usize]).collect();
            let multi: Vec<Vec<(i32, i32)>> = if dim == DIM_RIDGE {
                active_idx.iter().map(|&i| intervals[dim][samples[i].biome as usize].clone()).collect()
            } else {
                Vec::new()
            };
            let coords: Vec<(Vec<PreCoord>, Vec<PreCoord>)> = spec
                .octaves
                .iter()
                .map(|o| {
                    let ca = active_idx.iter().map(|&i| PreCoord::new(samples[i].qx, samples[i].qz, o.freq)).collect();
                    let cb = active_idx.iter().map(|&i| PreCoord::new(samples[i].qx, samples[i].qz, o.freq * INPUT_FACTOR)).collect();
                    (ca, cb)
                })
                .collect();

            // Minimize expected_tables / (1 - surv_est) — the classic greedy filter ordering!
            let cost_score = expected_tables / (1.0 - surv_est).max(0.01);
            unshifted.push(UnshiftedStage { dim, active: active_idx, bounds, multi, coords, cost_score });
        }
        unshifted.sort_by(|a, b| a.cost_score.total_cmp(&b.cost_score));

        // Order shifted dimensions (0..5) by lowest cost / rejection ratio.
        let mut shifted_scores: [(usize, f64); 5] = std::array::from_fn(|dim| {
            let spec = &SPECS[dim];
            let active: Vec<(usize, f64)> = samples
                .iter()
                .enumerate()
                .map(|(i, s)| (i, approx_pass_prob(&intervals[dim][s.biome as usize], 2, SIGMA[dim])))
                .collect();
            let surv = spatial_survival(&samples, &active, CORR_CELL[dim], misses);
            let tables = (spec.octaves.len() * 2) as f64;
            let score = if surv > 0.99 { 1000.0 + tables } else { tables / (1.0 - surv).max(0.01) };
            (dim, score)
        });
        shifted_scores.sort_by(|a, b| a.1.total_cmp(&b.1));
        let shifted_order = shifted_scores.map(|(d, _)| d);

        Check { samples, intervals, bbox, own_boxes, unshifted, shifted_order, misses }
    }

    pub fn len(&self) -> usize {
        self.samples.len()
    }

    pub fn is_empty(&self) -> bool {
        self.samples.is_empty()
    }

    #[inline(always)]
    fn sample_ok(stage: &UnshiftedStage, i: usize, q: i32, pad: i32) -> bool {
        if stage.dim == DIM_RIDGE {
            stage.multi[i].iter().any(|&(lo, hi)| q >= lo - pad && q <= hi + pad)
        } else {
            let (lo, hi) = stage.bounds[i];
            q >= lo - pad && q <= hi + pad
        }
    }

    /// Evaluates one 2-octave unshifted stage (temp or humid) with sample-by-sample early exit on BOTH
    /// the 2-table prefix (a0+b0) and the 4-table full noise (a0+b0+a1+b1)!
    fn run_unshifted_2oct(base: (u64, u64), stage: &UnshiftedStage, limit: usize) -> bool {
        let spec = &SPECS[stage.dim];
        let (fa, fb) = factories(base, spec.hash);
        let shift_pad = SHIFT_ROOM[stage.dim] + 2;
        let n = stage.active.len();

        // Octave 0 (2 tables = 512 bytes on stack): evaluate sample-by-sample with immediate exit!
        let o0 = spec.octaves[0];
        let h0 = OCTAVE_HASH[(o0.octave + 10) as usize];
        let (p0a, p0b) = PermY0::new_pair(&mut Xoroshiro::new(h0.0 ^ fa.0, h0.1 ^ fa.1), &mut Xoroshiro::new(h0.0 ^ fb.0, h0.1 ^ fb.1));
        let w0 = o0.scaled_amp;
        let (ref c0a, ref c0b) = stage.coords[0];
        let pref_pad = shift_pad + spec.prefix_checks[0].1;

        let mut base_stack = [0.0f64; 64];
        let mut base_vec = if n > 64 { vec![0.0f64; n] } else { Vec::new() };
        let base_vals: &mut [f64] = if n <= 64 { &mut base_stack[..n] } else { &mut base_vec };

        let mut misses = 0usize;
        for i in 0..n {
            let v0 = w0 * (p0a.eval_pre(c0a[i]) + p0b.eval_pre(c0b[i]));
            base_vals[i] = v0;
            if !Self::sample_ok(stage, i, quantize(v0), pref_pad) {
                misses += 1;
                if misses > limit {
                    return false;
                }
            }
        }

        // Octave 1 (2 more tables): sample-by-sample with immediate exit!
        let o1 = spec.octaves[1];
        let h1 = OCTAVE_HASH[(o1.octave + 10) as usize];
        let (p1a, p1b) = PermY0::new_pair(&mut Xoroshiro::new(h1.0 ^ fa.0, h1.1 ^ fa.1), &mut Xoroshiro::new(h1.0 ^ fb.0, h1.1 ^ fb.1));
        let w1 = o1.scaled_amp;
        let (ref c1a, ref c1b) = stage.coords[1];

        misses = 0;
        for i in 0..n {
            let v = base_vals[i] + w1 * (p1a.eval_pre(c1a[i]) + p1b.eval_pre(c1b[i]));
            if !Self::sample_ok(stage, i, quantize(v), shift_pad) {
                misses += 1;
                if misses > limit {
                    return false;
                }
            }
        }
        true
    }

    /// Evaluates a general (3- or 4-octave: ridge or erosion) unshifted stage with partial-octave exit.
    fn run_unshifted_multi(base: (u64, u64), stage: &UnshiftedStage, limit: usize) -> bool {
        let spec = &SPECS[stage.dim];
        let (fa, fb) = factories(base, spec.hash);
        let n = stage.active.len();
        let mut acc_stack = [0.0f64; 64];
        let mut acc_vec = if n > 64 { vec![0.0f64; n] } else { Vec::new() };
        let acc: &mut [f64] = if n <= 64 { &mut acc_stack[..n] } else { &mut acc_vec };
        let shift_pad = SHIFT_ROOM[stage.dim] + 2;

        let mut next_pref = 0usize;
        for (k, o) in spec.octaves.iter().enumerate() {
            let h = OCTAVE_HASH[(o.octave + 10) as usize];
            let w = o.scaled_amp;
            let (ref ca, ref cb) = stage.coords[k];
            let (pa, pb) = PermY0::new_pair(&mut Xoroshiro::new(h.0 ^ fa.0, h.1 ^ fa.1), &mut Xoroshiro::new(h.0 ^ fb.0, h.1 ^ fb.1));

            let is_last = k + 1 == spec.octaves.len();
            let check_pad = if is_last {
                Some(shift_pad)
            } else if next_pref < spec.prefix_checks.len() && k + 1 == spec.prefix_checks[next_pref].0 {
                let p = shift_pad + spec.prefix_checks[next_pref].1;
                next_pref += 1;
                Some(p)
            } else {
                None
            };

            if let Some(pad) = check_pad {
                let mut misses = 0usize;
                for i in 0..n {
                    let v = acc[i] + w * (pa.eval_pre(ca[i]) + pb.eval_pre(cb[i]));
                    acc[i] = v;
                    if !Self::sample_ok(stage, i, quantize(v), pad) {
                        misses += 1;
                        if misses > limit {
                            return false;
                        }
                    }
                }
            } else {
                for i in 0..n {
                    acc[i] += w * (pa.eval_pre(ca[i]) + pb.eval_pre(cb[i]));
                }
            }
        }
        true
    }

    #[inline]
    fn run_unshifted_stage(base: (u64, u64), stage: &UnshiftedStage, limit: usize) -> bool {
        if SPECS[stage.dim].octaves.len() == 2 {
            Self::run_unshifted_2oct(base, stage, limit)
        } else {
            Self::run_unshifted_multi(base, stage, limit)
        }
    }

    /// Evaluates one shifted climate noise over all samples, checking exact bounds and partial octaves,
    /// and writes the exact quantized values into `out`.
    fn run_shifted_dim(
        &self,
        base: (u64, u64),
        dim: usize,
        shifted: &[(f64, f64)],
        limit: usize,
        p: &mut [u8; 256],
        out: &mut [i32],
    ) -> bool {
        let spec = &SPECS[dim];
        let (fa, fb) = factories(base, spec.hash);
        let n = self.samples.len();
        let mut a_stack = [0.0f64; 64];
        let mut b_stack = [0.0f64; 64];
        let mut a_vec = if n > 64 { vec![0.0f64; n] } else { Vec::new() };
        let mut b_vec = if n > 64 { vec![0.0f64; n] } else { Vec::new() };
        let (sum_a, sum_b): (&mut [f64], &mut [f64]) = if n <= 64 { (&mut a_stack[..n], &mut b_stack[..n]) } else { (&mut a_vec, &mut b_vec) };

        let mut next_pref = 0usize;
        for (k, o) in spec.octaves.iter().enumerate() {
            let h = OCTAVE_HASH[(o.octave + 10) as usize];
            let freq_a = o.freq;
            let freq_b = o.freq * INPUT_FACTOR;
            let amp = o.amp;

            let (xo, yo, zo) = init_perm(&mut Xoroshiro::new(h.0 ^ fa.0, h.1 ^ fa.1), p);
            let fy_f = yo.floor();
            let (fy, dy) = (fy_f as i32, yo - fy_f);
            let (dy1, v) = (dy - 1.0, fade(dy));
            for i in 0..n {
                let (sx, sz) = shifted[i];
                sum_a[i] += amp * eval_perm_y0(p, xo, fy, dy, dy1, v, zo, wrap(sx * freq_a), wrap(sz * freq_a));
            }

            let (xo, yo, zo) = init_perm(&mut Xoroshiro::new(h.0 ^ fb.0, h.1 ^ fb.1), p);
            let fy_f = yo.floor();
            let (fy, dy) = (fy_f as i32, yo - fy_f);
            let (dy1, v) = (dy - 1.0, fade(dy));
            for i in 0..n {
                let (sx, sz) = shifted[i];
                sum_b[i] += amp * eval_perm_y0(p, xo, fy, dy, dy1, v, zo, wrap(sx * freq_b), wrap(sz * freq_b));
            }

            if next_pref < spec.prefix_checks.len() && k + 1 == spec.prefix_checks[next_pref].0 {
                let pad = spec.prefix_checks[next_pref].1;
                next_pref += 1;
                let mut misses = 0usize;
                for i in 0..n {
                    let q = quantize((sum_a[i] + sum_b[i]) * spec.scale);
                    let b = self.samples[i].biome as usize;
                    let ok = if dim == DIM_RIDGE {
                        self.intervals[dim][b].iter().any(|&(lo, hi)| q >= lo - pad && q <= hi + pad)
                    } else {
                        let (lo, hi) = self.bbox[dim][b];
                        q >= lo - pad && q <= hi + pad
                    };
                    if !ok {
                        misses += 1;
                        if misses > limit {
                            return false;
                        }
                    }
                }
            }
        }

        let mut misses = 0usize;
        for i in 0..n {
            let q = quantize((sum_a[i] + sum_b[i]) * spec.scale);
            out[i] = q;
            let b = self.samples[i].biome as usize;
            let ok = if dim == DIM_RIDGE {
                self.intervals[dim][b].iter().any(|&(lo, hi)| q >= lo && q <= hi)
            } else {
                let (lo, hi) = self.bbox[dim][b];
                q >= lo && q <= hi
            };
            if !ok {
                misses += 1;
                if misses > limit {
                    return false;
                }
            }
        }
        true
    }

    /// Finishes checking a seed whose stage-0 octave-0 prefix already passed with values in `base_vals`.
    #[inline(never)]
    fn finish_after_s0_pref(
        &self,
        base: (u64, u64),
        fa: (u64, u64),
        fb: (u64, u64),
        base_vals: &[f64],
        limit: usize,
    ) -> Option<usize> {
        let stage0 = &self.unshifted[0];
        let spec0 = &SPECS[stage0.dim];
        let shift_pad = SHIFT_ROOM[stage0.dim] + 2;
        let n = stage0.active.len();
        let o1 = spec0.octaves[1];
        let h1 = OCTAVE_HASH[(o1.octave + 10) as usize];
        let (p1a, p1b) = PermY0::new_pair(&mut Xoroshiro::new(h1.0 ^ fa.0, h1.1 ^ fa.1), &mut Xoroshiro::new(h1.0 ^ fb.0, h1.1 ^ fb.1));
        let w1 = o1.scaled_amp;
        let (ref c1a, ref c1b) = stage0.coords[1];
        let mut misses = 0usize;
        for i in 0..n {
            let v = base_vals[i] + w1 * (p1a.eval_pre(c1a[i]) + p1b.eval_pre(c1b[i]));
            if !Self::sample_ok(stage0, i, quantize(v), shift_pad) {
                misses += 1;
                if misses > limit {
                    return None;
                }
            }
        }
        self.misses_from(base, 1, limit)
    }

    /// Runs remaining unshifted stages starting at `from_stage`, then shifted + exact 5D check.
    #[inline(never)]
    fn misses_from(&self, base: (u64, u64), from_stage: usize, limit: usize) -> Option<usize> {
        for stage in &self.unshifted[from_stage..] {
            if !Self::run_unshifted_stage(base, stage, limit) {
                return None;
            }
        }

        let mut p = [0u8; 256];
        let n = self.samples.len();
        let mut shifted_stack = [(0.0f64, 0.0f64); 64];
        let mut shifted_vec = if n > 64 { vec![(0.0f64, 0.0f64); n] } else { Vec::new() };
        let shifted: &mut [(f64, f64)] = if n <= 64 { &mut shifted_stack[..n] } else { &mut shifted_vec };
        compute_shifted(base, &self.samples, &mut p, shifted);

        let mut vals_stack = [[0i32; 64]; 5];
        let mut vals_vec = if n > 64 { vec![vec![0i32; n]; 5] } else { Vec::new() };
        for &dim in &self.shifted_order {
            let out: &mut [i32] = if n <= 64 { &mut vals_stack[dim][..n] } else { &mut vals_vec[dim] };
            if !self.run_shifted_dim(base, dim, shifted, limit, &mut p, out) {
                return None;
            }
        }

        let mut misses = 0usize;
        for i in 0..n {
            let pt = if n <= 64 {
                [vals_stack[0][i], vals_stack[1][i], vals_stack[2][i], vals_stack[3][i], vals_stack[4][i]]
            } else {
                [vals_vec[0][i], vals_vec[1][i], vals_vec[2][i], vals_vec[3][i], vals_vec[4][i]]
            };
            let biome = self.samples[i].biome;
            if !explains_fast(pt, biome, &self.own_boxes[biome as usize]) {
                misses += 1;
                if misses > limit {
                    return None;
                }
            }
        }
        Some(misses)
    }

    /// Samples whose biome differs with this seed, or None once more than `limit` do.
    fn misses(&self, seed: u64, limit: usize) -> Option<usize> {
        let base = Xoroshiro::from_seed(seed).fork();
        self.misses_from(base, 0, limit)
    }

    /// Exact verification of a candidate subset of `high16` values returned by the GPU pre-filter.
    /// Skips the unshifted stages the GPU already verified (re-checking only if `limit` tightened).
    pub fn verify(&self, low48: u64, highs: &[u32]) -> Vec<i64> {
        if self.samples.is_empty() || highs.is_empty() {
            return Vec::new();
        }
        let gpu_stages = self.unshifted.iter().take_while(|s| s.active.len() <= 64).count();
        let low = low48 & ((1 << 48) - 1);
        let mut limit = self.misses;
        let mut best = Vec::new();
        for &high in highs {
            let seed = ((high as u64) << 48) | low;
            let base = Xoroshiro::from_seed(seed).fork();
            // Once a better match tightens `limit`, run stage 0 again too; otherwise skip straight past GPU stages.
            let from = if limit == self.misses { gpu_stages } else { 0 };
            let Some(misses) = self.misses_from(base, from, limit) else { continue };
            if misses < limit {
                best.clear();
                limit = misses;
            }
            best.push(seed as i64);
            if best.len() > MAX_RESULTS && limit == 0 {
                return Vec::new();
            }
        }
        if best.len() <= MAX_RESULTS {
            best
        } else {
            Vec::new()
        }
    }

    /// Checks a sub-range `[start, end)` of `high16` values (must be even bounds). Kept as a
    /// separate chunked call so V8 WASM tiers up to TurboFan after the first 512 seeds instead of
    /// running an entire 65,536-seed first call in Liftoff.
    #[inline(never)]
    fn seeds_quad_chunk(&self, low: u64, start: u64, end: u64, limit: &mut usize, best: &mut Vec<i64>) -> bool {
        let stage0 = &self.unshifted[0];
        let spec0 = &SPECS[stage0.dim];
        let o0 = spec0.octaves[0];
        let h0 = OCTAVE_HASH[(o0.octave + 10) as usize];
        let w0 = o0.scaled_amp;
        let (ref c0a, ref c0b) = stage0.coords[0];
        let pref_pad = SHIFT_ROOM[stage0.dim] + 2 + spec0.prefix_checks[0].1;
        let n = stage0.active.len();
        let mut base_stack = [0.0f64; 64];
        let mut base_vec = if n > 64 { vec![0.0f64; n] } else { Vec::new() };
        let base_vals: &mut [f64] = if n <= 64 { &mut base_stack[..n] } else { &mut base_vec };

        let mut high = start;
        while high < end {
            let s0 = (high << 48) | low;
            let s1 = ((high + 1) << 48) | low;
            let b0 = Xoroshiro::from_seed(s0).fork();
            let b1 = Xoroshiro::from_seed(s1).fork();
            let (fa0, fb0) = factories(b0, spec0.hash);
            let (fa1, fb1) = factories(b1, spec0.hash);
            let (p0a, p0b, p1a, p1b) = PermY0::new_quad(
                &mut Xoroshiro::new(h0.0 ^ fa0.0, h0.1 ^ fa0.1),
                &mut Xoroshiro::new(h0.0 ^ fb0.0, h0.1 ^ fb0.1),
                &mut Xoroshiro::new(h0.0 ^ fa1.0, h0.1 ^ fa1.1),
                &mut Xoroshiro::new(h0.0 ^ fb1.0, h0.1 ^ fb1.1),
            );

            for (seed, base, fa, fb, pa, pb) in [(s0, b0, fa0, fb0, &p0a, &p0b), (s1, b1, fa1, fb1, &p1a, &p1b)] {
                let mut m = 0usize;
                let mut ok = true;
                for i in 0..n {
                    let v0 = w0 * (pa.eval_pre(c0a[i]) + pb.eval_pre(c0b[i]));
                    base_vals[i] = v0;
                    if !Self::sample_ok(stage0, i, quantize(v0), pref_pad) {
                        m += 1;
                        if m > *limit {
                            ok = false;
                            break;
                        }
                    }
                }
                if ok {
                    if let Some(misses) = self.finish_after_s0_pref(base, fa, fb, base_vals, *limit) {
                        if misses < *limit {
                            best.clear();
                            *limit = misses;
                        }
                        best.push(seed as i64);
                        if best.len() > MAX_RESULTS && *limit == 0 {
                            return false;
                        }
                    }
                }
            }
            high += 2;
        }
        true
    }

    /// Full seeds with these low 48 bits that explain the biomes best (empty when too many do).
    pub fn seeds(&self, low48: u64) -> Vec<i64> {
        if self.samples.is_empty() {
            return Vec::new();
        }
        let low = low48 & ((1 << 48) - 1);
        let mut limit = self.misses;
        let mut best = Vec::new();

        // Fast 4-way ILP path when the primary unshifted stage is a 2-octave noise (temp/humid).
        if self.unshifted.first().is_some_and(|s| SPECS[s.dim].octaves.len() == 2) {
            let mut start = 0u64;
            while start < (1u64 << 16) {
                let end = (start + 512).min(1u64 << 16);
                if !self.seeds_quad_chunk(low, start, end, &mut limit, &mut best) {
                    return Vec::new();
                }
                start = end;
            }
            return if best.len() <= MAX_RESULTS { best } else { Vec::new() };
        }

        for high in 0..1u64 << 16 {
            let seed = (high << 48) | low;
            let Some(misses) = self.misses(seed, limit) else { continue };
            if misses < limit {
                best.clear();
                limit = misses;
            }
            best.push(seed as i64);
            if best.len() > MAX_RESULTS && limit == 0 {
                return Vec::new();
            }
        }
        if best.len() <= MAX_RESULTS {
            best
        } else {
            Vec::new()
        }
    }

    /// Exports the precomputed unshifted stages for the WebGPU biome pre-filter kernel as a flat u32
    /// buffer (with f32 values stored via `to_bits()`), guaranteeing bit-exact coordinate wrapping
    /// and conservative bounds matching CPU.
    pub fn gpu_plan(&self) -> Vec<u32> {
        let mut out = Vec::new();
        let stages: Vec<&UnshiftedStage> = self.unshifted.iter().take_while(|s| s.active.len() <= 64).collect();
        out.extend_from_slice(&[stages.len() as u32, self.misses as u32, 0, 0]);
        for stage in stages {
            let spec = &SPECS[stage.dim];
            let (pref_octs, pref_rem) = spec
                .prefix_checks
                .iter()
                .copied()
                .find(|&(_, rem)| rem <= 3500)
                .or_else(|| spec.prefix_checks.first().copied())
                .unwrap_or((0, 0));
            // Add +12 quantized-unit safety margin for f32 rounding on GPU (actual error < 0.2).
            let shift_pad = (SHIFT_ROOM[stage.dim] + 12) as u32;
            out.extend_from_slice(&[
                stage.dim as u32,
                spec.hash.0 as u32,
                (spec.hash.0 >> 32) as u32,
                spec.hash.1 as u32,
                (spec.hash.1 >> 32) as u32,
                spec.octaves.len() as u32,
                stage.active.len() as u32,
                shift_pad,
                pref_octs as u32,
                pref_rem as u32,
            ]);
            for o in spec.octaves {
                let h = OCTAVE_HASH[(o.octave + 10) as usize];
                out.extend_from_slice(&[
                    h.0 as u32,
                    (h.0 >> 32) as u32,
                    h.1 as u32,
                    (h.1 >> 32) as u32,
                    (o.scaled_amp as f32).to_bits(),
                    0,
                ]);
            }
            for i in 0..stage.active.len() {
                let mut pairs = [(UNBOUNDED, -UNBOUNDED); 4];
                if stage.dim == DIM_RIDGE && stage.multi[i].len() <= 4 {
                    for (j, &iv) in stage.multi[i].iter().enumerate() {
                        pairs[j] = iv;
                    }
                } else {
                    pairs[0] = stage.bounds[i];
                }
                for (lo, hi) in pairs {
                    out.push(lo as u32);
                    out.push(hi as u32);
                }
            }
            for (ca, cb) in &stage.coords {
                for i in 0..stage.active.len() {
                    let (a, b) = (ca[i], cb[i]);
                    out.extend_from_slice(&[
                        (a.xi & 255) as u32,
                        (a.xf as f32).to_bits(),
                        (a.zi & 255) as u32,
                        (a.zf as f32).to_bits(),
                        (b.xi & 255) as u32,
                        (b.xf as f32).to_bits(),
                        (b.zi & 255) as u32,
                        (b.zf as f32).to_bits(),
                    ]);
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DONUT: i64 = 6_608_149_111_735_331_168;
    /// Biomes Minecraft 1.21.11 itself reports at y 316 (MultiNoiseBiomeSource.getNoiseBiome), as
    /// (qx, qz, biome) on a grid, per seed.
    const TRUTH: [(i64, &str); 3] = [
        (DONUT, include_str!("../tests/biomes/1.21.11_6608149111735331168.csv")),
        (-42, include_str!("../tests/biomes/1.21.11_-42.csv")),
        (765_906_787_396_911_863, include_str!("../tests/biomes/1.21.11_765906787396911863.csv")),
    ];

    fn samples(csv: &str) -> Vec<Sample> {
        csv.lines()
            .map(|line| {
                let v: Vec<&str> = line.split(',').collect();
                Sample { qx: v[0].parse().unwrap(), qz: v[1].parse().unwrap(), biome: biome_index(v[2]).unwrap() }
            })
            .collect()
    }

    fn truth() -> Vec<Sample> {
        samples(TRUTH[0].1)
    }

    #[test]
    fn matches_minecraft() {
        for (seed, csv) in TRUTH {
            let list = samples(csv);
            let check = Check::new(list);
            assert_eq!(check.misses(seed as u64, 0), Some(0), "seed {seed} had misses");
        }
    }

    #[test]
    fn picks_the_top_bits() {
        let samples: Vec<Sample> = truth().into_iter().step_by(53).collect();
        let check = Check::new(samples.clone());
        let started = std::time::Instant::now();
        assert_eq!(check.seeds(DONUT as u64 & ((1 << 48) - 1)), vec![DONUT]);
        eprintln!(
            "{} diverse samples (true): {:?}, stages={:?}",
            samples.len(),
            started.elapsed(),
            check.unshifted.iter().map(|u| (u.dim, u.active.len())).collect::<Vec<_>>()
        );
        let started = std::time::Instant::now();
        assert!(check.seeds(255_857_806_551_392).is_empty());
        eprintln!("{} diverse samples (wrong): {:?}", samples.len(), started.elapsed());
    }

    #[test]
    fn picks_the_top_bits_on_moderate_biomes() {
        let wanted = ["plains", "forest", "river", "birch_forest", "ocean", "beach"];
        let ids: Vec<u8> = wanted.iter().map(|n| biome_index(n).unwrap()).collect();
        let mod_samples: Vec<Sample> = truth().into_iter().filter(|s| ids.contains(&s.biome)).take(40).collect();
        let check = Check::new(mod_samples.clone());
        let started = std::time::Instant::now();
        assert_eq!(check.seeds(DONUT as u64 & ((1 << 48) - 1)), vec![DONUT]);
        eprintln!(
            "{} moderate samples (true): {:?}, stages={:?}",
            mod_samples.len(),
            started.elapsed(),
            check.unshifted.iter().map(|u| (u.dim, u.active.len())).collect::<Vec<_>>()
        );
        let started = std::time::Instant::now();
        assert!(check.seeds(255_857_806_551_392).is_empty());
        eprintln!("{} moderate samples (wrong): {:?}", mod_samples.len(), started.elapsed());
    }

    #[test]
    fn tolerates_a_few_wrong_biomes() {
        let mut samples: Vec<Sample> = truth().into_iter().step_by(53).collect();
        let desert = biome_index("desert").unwrap();
        for s in samples.iter_mut().step_by(12) {
            s.biome = if s.biome == desert { biome_index("plains").unwrap() } else { desert };
        }
        assert_eq!(Check::new(samples).seeds(DONUT as u64 & ((1 << 48) - 1)), vec![DONUT]);
    }
}
