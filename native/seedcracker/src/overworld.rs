//! Overworld bedrock (1.18+): its floor (y -63 to -60) comes from a Xoroshiro positional random seeded
//! with the full 64-bit seed. That cannot be reversed, but once the low 48 bits are known it picks the
//! top 16 out of 65,536 in milliseconds: for servers that hide or fake the hashed seed.
//!
//! The chain, from RandomState and SurfaceRules.VerticalGradientConditionSource:
//!   XoroshiroRandomSource(seed).forkPositional().fromHashOf("minecraft:bedrock_floor").forkPositional()
//!     .at(x, y, z).nextFloat() < (-59 - y) / 5

use crate::java::position_seed;

const GOLDEN: u64 = 0x9E37_79B9_7F4A_7C15;
const SILVER: u64 = 0x6A09_E667_F3BC_C909;
/// MD5 of "minecraft:bedrock_floor", as RandomSupport.seedFromHashOf splits it.
const FLOOR_HASH: (u64, u64) = (0xbbf7_928b_7bf1_d285, 0xc4dc_7cf9_0e1b_3b94);

fn mix_stafford(mut z: u64) -> u64 {
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// Xoroshiro128++ as Minecraft's XoroshiroRandomSource.
pub(crate) struct Xoroshiro(u64, u64);

impl Xoroshiro {
    #[inline]
    pub(crate) fn new(lo: u64, hi: u64) -> Self {
        if lo == 0 && hi == 0 {
            Xoroshiro(GOLDEN, SILVER)
        } else {
            Xoroshiro(lo, hi)
        }
    }

    #[inline]
    pub(crate) fn from_seed(seed: u64) -> Self {
        let lo = seed ^ SILVER;
        Xoroshiro::new(mix_stafford(lo), mix_stafford(lo.wrapping_add(GOLDEN)))
    }

    #[inline]
    pub(crate) fn next_long(&mut self) -> u64 {
        let (lo, mut hi) = (self.0, self.1);
        let out = lo.wrapping_add(hi).rotate_left(17).wrapping_add(lo);
        hi ^= lo;
        self.0 = lo.rotate_left(49) ^ hi ^ (hi << 21);
        self.1 = hi.rotate_left(28);
        out
    }

    #[inline]
    pub(crate) fn fork(&mut self) -> (u64, u64) {
        (self.next_long(), self.next_long())
    }

    #[inline]
    pub(crate) fn next_float(&mut self) -> f32 {
        (self.next_long() >> 40) as f32 * 5.960_464_5e-8
    }

    #[inline]
    pub(crate) fn next_double(&mut self) -> f64 {
        (self.next_long() >> 11) as f64 * (1.0 / (1u64 << 53) as f64)
    }

    #[inline]
    pub(crate) fn next_int(&mut self, bound: u32) -> u32 {
        let b = bound as u64;
        let prod = (self.next_long() as u32 as u64) * b;
        if (prod as u32) < bound {
            return self.next_int_slow(bound, prod);
        }
        (prod >> 32) as u32
    }

    #[cold]
    #[inline(never)]
    fn next_int_slow(&mut self, bound: u32, mut prod: u64) -> u32 {
        let b = bound as u64;
        let thresh = bound.wrapping_neg() % bound;
        while (prod as u32) < thresh {
            prod = (self.next_long() as u32 as u64) * b;
        }
        (prod >> 32) as u32
    }
}

/// The bedrock floor's positional factory (seedLo, seedHi) for a full seed.
fn floor_factory(seed: u64) -> (u64, u64) {
    let mut world = Xoroshiro::from_seed(seed);
    let (lo, hi) = (world.next_long(), world.next_long());
    let mut named = Xoroshiro::new(FLOOR_HASH.0 ^ lo, FLOOR_HASH.1 ^ hi);
    (named.next_long(), named.next_long())
}

/// One floor block the bot saw: bedrock or a natural block (deepslate) at y -63 to -60.
#[derive(Clone, Copy)]
pub struct Check {
    position: i64,
    threshold: f64,
    bedrock: bool,
}

impl Check {
    pub fn new(x: i32, y: i32, z: i32, bedrock: bool) -> Option<Check> {
        if !(-63..=-60).contains(&y) {
            return None;
        }
        // Mth.map(y, -64, -59, 1, 0)
        let threshold = 1.0 + (y + 64) as f64 / 5.0 * -1.0;
        Some(Check { position: position_seed(x, y, z), threshold, bedrock })
    }

    fn holds(&self, (lo, hi): (u64, u64)) -> bool {
        let below = (Xoroshiro::new(self.position as u64 ^ lo, hi).next_float() as f64) < self.threshold;
        below == self.bedrock
    }

    /// Information in this block, in bits.
    pub fn bits(&self) -> f64 {
        let p = if self.bedrock { self.threshold } else { 1.0 - self.threshold };
        -p.log2()
    }
}

/// The full seeds with these low 48 bits whose bedrock floor matches every check.
pub fn seeds_matching(low48: u64, checks: &[Check]) -> Vec<i64> {
    if checks.is_empty() {
        return Vec::new();
    }
    let low = low48 & ((1 << 48) - 1);
    (0..1u64 << 16)
        .map(|high| (high << 48) | low)
        .filter(|&seed| {
            let factory = floor_factory(seed);
            checks.iter().all(|c| c.holds(factory))
        })
        .map(|seed| seed as i64)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Pattern of x 0-7 at z 3, y -63 to -60, from Minecraft's own classes (1.21.11).
    fn pattern(seed: i64) -> String {
        let factory = floor_factory(seed as u64);
        let mut s = String::new();
        for y in -63..=-60 {
            for x in 0..8 {
                let check = Check::new(x, y, 3, true).unwrap();
                s.push(if check.holds(factory) { '#' } else { '.' });
            }
        }
        s
    }

    #[test]
    fn matches_minecraft() {
        assert_eq!(Xoroshiro::from_seed(0).next_long(), 3_038_984_756_725_240_190);
        assert_eq!(pattern(-42), "##.###.###.#.#..#..#....#.......");
        assert_eq!(pattern(765_906_787_396_911_863), ".#.#####.#.####..#.##...........");
    }

    #[test]
    fn picks_the_top_bits() {
        let seed = 765_906_787_396_911_863i64;
        let factory = floor_factory(seed as u64);
        let checks: Vec<Check> = (0..12)
            .flat_map(|x| (0..4).map(move |z| (x, z)))
            .flat_map(|(x, z)| (-63..=-60).map(move |y| (x, y, z)))
            .map(|(x, y, z)| {
                let probe = Check::new(x, y, z, true).unwrap();
                Check::new(x, y, z, probe.holds(factory)).unwrap()
            })
            .collect();
        assert_eq!(seeds_matching(seed as u64 & ((1 << 48) - 1), &checks), vec![seed]);
    }

    #[test]
    fn bedrock_only_picks_full_seed() {
        let seed = 6_608_149_111_735_331_168i64;
        let low48 = seed as u64 & ((1 << 48) - 1);
        let factory = floor_factory(seed as u64);
        // One chunk of bedrock-only floor blocks (y -60..-63) uniquely picks the full 64-bit seed
        // and rejects wrong low48s even against Xoroshiro near-twins.
        let checks: Vec<Check> = (-63..=-60)
            .rev()
            .flat_map(|y| (0..16).flat_map(move |x| (0..16).map(move |z| (x, y, z))))
            .filter_map(|(x, y, z)| {
                let c = Check::new(x, y, z, true)?;
                c.holds(factory).then_some(c)
            })
            .collect();
        assert_eq!(seeds_matching(low48, &checks), vec![seed]);
        assert_eq!(seeds_matching(low48 ^ 1, &checks), Vec::<i64>::new());
    }
}
