//! Overworld biomes (1.18+): once the low 48 bits of the seed are known, the biomes a bot sees pick
//! the top 16 out of 65,536. For servers that hide or fake the hashed seed and flatten bedrock.
//!
//! The biome at a quart (4×4×4 blocks) comes from Minecraft's climate noises, which use all 64 seed
//! bits: temperature, humidity, continentalness, erosion and weirdness (all 2D, at coordinates moved
//! by the shift noise), plus a depth that grows below the terrain. Samples are read high above the
//! terrain, where depth is negative: the biome there is the surface box of the vanilla parameter
//! list (biome_table.rs) that holds the climate point, so the check is exact.
//!
//! Each candidate first computes only temperature (shift + 4 Perlin tables), which already rules out
//! nearly all of them; the few left compute every noise and classify each sample.

use crate::biome_table::{BOXES, NAMES, NONE};
use crate::overworld::Xoroshiro;

/// MD5 of the noise names, as RandomSupport.seedFromHashOf splits them.
const HASH_TEMPERATURE: (u64, u64) = (0x5c7e_6b29_735f_0d7f, 0xf7d8_6f1b_bc73_4988);
const HASH_VEGETATION: (u64, u64) = (0x81bb_4d22_e8dc_168e, 0xf1c8_b4be_a163_03cd);
const HASH_CONTINENTALNESS: (u64, u64) = (0x8388_6c9d_0ae3_a662, 0xafa6_38a6_1b42_e8ad);
const HASH_EROSION: (u64, u64) = (0xd024_91e6_058f_6fd8, 0x4792_512c_94c1_7a80);
const HASH_RIDGE: (u64, u64) = (0xefc8_ef4d_3610_2b34, 0x1bee_eb32_4a0f_24ea);
const HASH_OFFSET: (u64, u64) = (0x0805_18cf_6af2_5384, 0x3f3d_fb40_a54f_ebd5);

/// MD5 of "octave_-10" .. "octave_-1", indexed by octave + 10.
const OCTAVE_HASH: [(u64, u64); 10] = [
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

#[inline]
fn fade(t: f64) -> f64 {
    t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
}

#[inline]
fn lerp(t: f64, a: f64, b: f64) -> f64 {
    a + t * (b - a)
}

#[inline]
fn wrap(d: f64) -> f64 {
    d - (d / 33_554_432.0 + 0.5).floor() * 33_554_432.0
}

#[inline]
fn grad_dot(hash: u8, x: f64, y: f64, z: f64) -> f64 {
    match hash & 15 {
        0 | 12 => x + y,
        1 | 14 => -x + y,
        2 => x - y,
        3 => -x - y,
        4 => x + z,
        5 => -x + z,
        6 => x - z,
        7 => -x - z,
        8 => y + z,
        9 | 13 => -y + z,
        10 => y - z,
        _ => -y - z,
    }
}

/// Minecraft's ImprovedNoise.
struct ImprovedNoise {
    xo: f64,
    yo: f64,
    zo: f64,
    p: [u8; 256],
}

impl ImprovedNoise {
    fn new(rng: &mut Xoroshiro) -> Self {
        let xo = rng.next_double() * 256.0;
        let yo = rng.next_double() * 256.0;
        let zo = rng.next_double() * 256.0;
        let mut p: [u8; 256] = std::array::from_fn(|i| i as u8);
        for i in 0..256 {
            let j = rng.next_int(256 - i as u32) as usize;
            p.swap(i, i + j);
        }
        ImprovedNoise { xo, yo, zo, p }
    }

    #[inline]
    fn noise(&self, x: f64, y: f64, z: f64) -> f64 {
        let (px, py, pz) = (x + self.xo, y + self.yo, z + self.zo);
        let (fx, fy, fz) = (px.floor(), py.floor(), pz.floor());
        let (dx, dy, dz) = (px - fx, py - fy, pz - fz);
        let (fx, fy, fz) = (fx as i32, fy as i32, fz as i32);
        let p = |i: i32| self.p[(i & 255) as usize] as i32;
        let a = p(fx) + fy;
        let b = p(fx + 1) + fy;
        let (aa, ab, ba, bb) = (p(a) + fz, p(a + 1) + fz, p(b) + fz, p(b + 1) + fz);
        let g = |i: i32, x: f64, y: f64, z: f64| grad_dot(p(i) as u8, x, y, z);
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
}

struct Octave {
    noise: ImprovedNoise,
    freq: f64,
    amp: f64,
}

/// Minecraft's NormalNoise (two PerlinNoise of N active octaves each).
struct NormalNoise<const N: usize> {
    a: [Octave; N],
    b: [Octave; N],
    scale: f64,
}

impl<const N: usize> NormalNoise<N> {
    fn new(base: (u64, u64), hash: (u64, u64), first_octave: i32, amps: &[f64]) -> Self {
        let mut rng = Xoroshiro::new(hash.0 ^ base.0, hash.1 ^ base.1);
        let len = amps.len() as i32;
        let low_value = (1u64 << (len - 1)) as f64 / ((1u64 << len) - 1) as f64;
        let first = amps.iter().position(|&a| a != 0.0).unwrap();
        let last = amps.iter().rposition(|&a| a != 0.0).unwrap();
        let scale = (1.0 / 6.0) / (0.1 * (1.0 + 1.0 / (last - first + 1) as f64));
        let mut perlin = || {
            let factory = rng.fork();
            let mut active = amps.iter().enumerate().filter(|(_, &a)| a != 0.0);
            std::array::from_fn(|_| {
                let (j, &amp) = active.next().expect("N matches the active octaves");
                let octave = first_octave + j as i32;
                let h = OCTAVE_HASH[(octave + 10) as usize];
                Octave {
                    noise: ImprovedNoise::new(&mut Xoroshiro::new(h.0 ^ factory.0, h.1 ^ factory.1)),
                    freq: 2f64.powi(octave),
                    amp: amp * low_value / (1u64 << j) as f64,
                }
            })
        };
        let a = perlin();
        let b = perlin();
        NormalNoise { a, b, scale }
    }

    #[inline]
    fn sample(&self, x: f64, y: f64, z: f64) -> f64 {
        let at = |octaves: &[Octave], x: f64, y: f64, z: f64| -> f64 {
            octaves.iter().map(|o| o.amp * o.noise.noise(wrap(x * o.freq), wrap(y * o.freq), wrap(z * o.freq))).sum()
        };
        (at(&self.a, x, y, z) + at(&self.b, x * INPUT_FACTOR, y * INPUT_FACTOR, z * INPUT_FACTOR)) * self.scale
    }
}

/// Climate.quantizeCoord of a density function's value.
#[inline]
fn quantize(value: f64) -> i32 {
    ((value as f32) * 10_000.0) as i32
}

/// The noises of one full seed, built in the order the check needs them.
struct Climate {
    base: (u64, u64),
    shift: NormalNoise<3>,
    temperature: NormalNoise<2>,
}

impl Climate {
    fn new(seed: u64) -> Self {
        let base = Xoroshiro::from_seed(seed).fork();
        Self::with(base, Self::temperature(base))
    }

    fn temperature(base: (u64, u64)) -> NormalNoise<2> {
        NormalNoise::new(base, HASH_TEMPERATURE, -10, &[1.5, 0.0, 1.0, 0.0, 0.0, 0.0])
    }

    fn with(base: (u64, u64), temperature: NormalNoise<2>) -> Self {
        Climate { base, shift: NormalNoise::new(base, HASH_OFFSET, -3, &[1.0, 1.0, 1.0, 0.0]), temperature }
    }

    /// Where the climate noises are read for a quart: shift_x/shift_z of the noise router.
    #[inline]
    fn shifted(&self, qx: i32, qz: i32) -> (f64, f64) {
        let (x, z) = (qx as f64, qz as f64);
        (x + self.shift.sample(x, 0.0, z) * 4.0, z + self.shift.sample(z, x, 0.0) * 4.0)
    }

    fn rest(&self) -> Rest {
        let base = self.base;
        Rest {
            vegetation: NormalNoise::new(base, HASH_VEGETATION, -8, &[1.0, 1.0, 0.0, 0.0, 0.0, 0.0]),
            continentalness: NormalNoise::new(base, HASH_CONTINENTALNESS, -9, &[1.0, 1.0, 2.0, 2.0, 2.0, 1.0, 1.0, 1.0, 1.0]),
            erosion: NormalNoise::new(base, HASH_EROSION, -9, &[1.0, 1.0, 0.0, 1.0, 1.0]),
            ridge: NormalNoise::new(base, HASH_RIDGE, -7, &[1.0, 2.0, 1.0, 0.0, 0.0, 0.0]),
        }
    }
}

struct Rest {
    vegetation: NormalNoise<2>,
    continentalness: NormalNoise<9>,
    erosion: NormalNoise<4>,
    ridge: NormalNoise<3>,
}

/// The quantized (temperature, humidity, continentalness, erosion, weirdness) at a shifted point.
fn point(climate: &Climate, rest: &Rest, (x, z): (f64, f64)) -> [i32; 5] {
    [
        quantize(climate.temperature.sample(x, 0.0, z)),
        quantize(rest.vegetation.sample(x, 0.0, z)),
        quantize(rest.continentalness.sample(x, 0.0, z)),
        quantize(rest.erosion.sample(x, 0.0, z)),
        quantize(rest.ridge.sample(x, 0.0, z)),
    ]
}

/// Whether a biome is the one at a climate point: that of the nearest surface box (the box holding
/// it, in the vanilla list). On a border two boxes are as near; Minecraft's R-tree picks one, so
/// either counts.
fn explains(point: [i32; 5], biome: u8) -> bool {
    let mut best = i64::MAX;
    let mut found = false;
    for (b, id, alt) in BOXES.iter() {
        let d: i64 = (0..5)
            .map(|i| {
                let (lo, hi, v) = (b[2 * i] as i64, b[2 * i + 1] as i64, point[i] as i64);
                let d = (lo - v).max(v - hi).max(0);
                d * d
            })
            .sum();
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

/// Checks full seeds against the biomes the bot saw; built once per search.
pub struct Check {
    samples: Vec<Sample>,
    /// Temperature ranges each biome's boxes allow (as biome or alt), merged.
    temperatures: Vec<Vec<(i32, i32)>>,
    /// Samples that may disagree: a custom-painted area, chunks from an older version.
    misses: usize,
}

/// Most the shift moves a quantized temperature, with room to spare.
const SHIFT_ROOM: i32 = 400;

/// More full seeds than this means the biomes are too few to tell them apart.
const MAX_RESULTS: usize = 4;

impl Check {
    /// Samples of biomes outside the table (modded, nether) are left out.
    pub fn new(samples: Vec<Sample>) -> Check {
        let mut temperatures = vec![Vec::new(); NAMES.len()];
        for (b, biome, alt) in BOXES.iter() {
            for id in [*biome, *alt] {
                if id != NONE {
                    temperatures[id as usize].push((b[0] as i32, b[1] as i32));
                }
            }
        }
        for ranges in &mut temperatures {
            ranges.sort();
            let mut merged: Vec<(i32, i32)> = Vec::new();
            for &(lo, hi) in ranges.iter() {
                match merged.last_mut() {
                    Some(last) if lo <= last.1 => last.1 = last.1.max(hi),
                    _ => merged.push((lo, hi)),
                }
            }
            *ranges = merged;
        }
        let width = |s: &Sample| temperatures[s.biome as usize].iter().map(|(lo, hi)| hi - lo).sum::<i32>();
        let mut samples: Vec<Sample> = samples.into_iter().filter(|s| (s.biome as usize) < NAMES.len()).collect();
        // The rarest temperatures first: they rule out the most.
        samples.sort_by_key(width);
        let misses = samples.len() / 10;
        Check { samples, temperatures, misses }
    }

    pub fn len(&self) -> usize {
        self.samples.len()
    }

    pub fn is_empty(&self) -> bool {
        self.samples.is_empty()
    }

    #[inline]
    fn temperature_holds(&self, s: &Sample, t: i32) -> bool {
        self.temperatures[s.biome as usize].iter().any(|&(lo, hi)| lo <= t && t <= hi)
    }

    /// Samples whose biome differs with this seed, or None once more than `limit` do.
    fn misses(&self, seed: u64, limit: usize) -> Option<usize> {
        // The temperature barely moves within the shift (at most ~150 of 10000 in tests): read it
        // unshifted first, with room to spare, so most seeds never build the other noises.
        let base = Xoroshiro::from_seed(seed).fork();
        let temperature = Climate::temperature(base);
        let mut misses = 0;
        for s in &self.samples {
            let t = quantize(temperature.sample(s.qx as f64, 0.0, s.qz as f64));
            if !self.temperatures[s.biome as usize].iter().any(|&(lo, hi)| lo - SHIFT_ROOM <= t && t <= hi + SHIFT_ROOM) {
                misses += 1;
                if misses > limit {
                    return None;
                }
            }
        }
        let climate = Climate::with(base, temperature);
        misses = 0;
        let mut shifted = Vec::with_capacity(self.samples.len());
        for s in &self.samples {
            let at = climate.shifted(s.qx, s.qz);
            shifted.push(at);
            if !self.temperature_holds(s, quantize(climate.temperature.sample(at.0, 0.0, at.1))) {
                misses += 1;
                if misses > limit {
                    return None;
                }
            }
        }
        let rest = climate.rest();
        misses = 0;
        for (s, &at) in self.samples.iter().zip(&shifted) {
            if !explains(point(&climate, &rest, at), s.biome) {
                misses += 1;
                if misses > limit {
                    return None;
                }
            }
        }
        Some(misses)
    }

    /// Full seeds with these low 48 bits that explain the biomes best (empty when too many do).
    pub fn seeds(&self, low48: u64) -> Vec<i64> {
        if self.samples.is_empty() {
            return Vec::new();
        }
        let low = low48 & ((1 << 48) - 1);
        let mut limit = self.misses;
        let mut best = Vec::new();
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
            let climate = Climate::new(seed as u64);
            let rest = climate.rest();
            for s in samples(csv) {
                let at = point(&climate, &rest, climate.shifted(s.qx, s.qz));
                assert!(explains(at, s.biome), "seed {seed} at {} {}: not {}", s.qx, s.qz, NAMES[s.biome as usize]);
            }
        }
    }

    #[test]
    fn picks_the_top_bits() {
        let samples: Vec<Sample> = truth().into_iter().step_by(53).collect();
        let check = Check::new(samples.clone());
        let started = std::time::Instant::now();
        assert_eq!(check.seeds(DONUT as u64 & ((1 << 48) - 1)), vec![DONUT]);
        eprintln!("{} samples: {:?}", samples.len(), started.elapsed());
        // Wrong low bits explain nothing.
        assert!(check.seeds(255_857_806_551_392).is_empty());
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
