//! Structure placement (1.18+): each structure set picks one chunk per region with the legacy random,
//! seeded from the low 48 bits of the world seed, so a few found structures pin those bits down.
//!
//!   new Random(regionX * 341873128712 + regionZ * 132897987541 + seed + salt)
//!   chunk = region * spacing + spread(nextInt(spacing - separation))   (twice: x then z)
//!
//! When spacing - separation is divisible by 2^a, the low a bits of each offset only depend on the
//! low 17 + a bits of the seed, so the low 20 bits are found first.
//!
//! For the remaining 28 bits, split the seed at bit 35: seed = h_hi·2^35 + h_lo·2^20 + low.
//! Because MULT = 0x5DEECE66D < 2^35, XORing with MULT never touches h_hi (bits 35..47), so for
//! any fixed B = h_lo·2^20 + low EVERY structure shares the exact same linear shifts
//!   y = (h_hi · MULT) mod 2^13,   z = (y · MULT) mod 2^13
//!   r1 = (2^18 · y + F1(B)) mod 2^31,   r2 = (2^18 · z + F2(B)) mod 2^31.
//! Intersecting the allowed bitmasks of y and z across clues rejects almost every h_lo in O(1)
//! without scanning the 2^13 values of h_hi, and surviving h_lo values enumerate y via CRT / masks.

use crate::java::{Random, MASK};

#[derive(Clone, Copy, Debug)]
pub struct Placement {
    pub spacing: i32,
    pub separation: i32,
    pub salt: i32,
    pub triangular: bool,
}

/// Structure sets as 1.18 – 26.3 place them (data/minecraft/worldgen/structure_set), for tests and
/// benchmarks: the bot passes the numbers for its version (structureClues.ts).
pub fn placement(set: &str) -> Option<Placement> {
    let (spacing, separation, salt, triangular) = match set {
        "village" => (34, 8, 10_387_312, false),
        "desert_pyramid" => (32, 8, 14_357_617, false),
        "igloo" => (32, 8, 14_357_618, false),
        "jungle_temple" => (32, 8, 14_357_619, false),
        "swamp_hut" => (32, 8, 14_357_620, false),
        "pillager_outpost" => (32, 8, 165_745_296, false),
        "ocean_ruin" => (20, 8, 14_357_621, false),
        "shipwreck" => (24, 4, 165_745_295, false),
        "ruined_portal" => (40, 15, 34_222_645, false),
        "ancient_city" => (24, 8, 20_083_232, false),
        "trail_ruins" => (34, 8, 83_469_867, false),
        "trial_chambers" => (34, 12, 94_251_327, false),
        "monument" => (32, 5, 10_387_313, true),
        "mansion" => (80, 20, 10_387_319, true),
        "end_city" => (20, 11, 10_387_313, true),
        _ => return None,
    };
    Some(Placement { spacing, separation, salt, triangular })
}

impl Placement {
    fn range(&self) -> i32 {
        self.spacing - self.separation
    }

    fn spread(&self, random: &mut Random) -> i32 {
        let n = self.range();
        if self.triangular {
            (random.next_int(n) + random.next_int(n)) / 2
        } else {
            random.next_int(n)
        }
    }

    fn region_seed(&self, seed: u64, rx: i32, rz: i32) -> i64 {
        (rx as i64)
            .wrapping_mul(341_873_128_712)
            .wrapping_add((rz as i64).wrapping_mul(132_897_987_541))
            .wrapping_add(seed as i64)
            .wrapping_add(self.salt as i64)
    }

    /// The chunk this set uses in a region.
    pub fn chunk(&self, seed: u64, rx: i32, rz: i32) -> (i32, i32) {
        let mut random = Random::new(self.region_seed(seed, rx, rz));
        let x = self.spread(&mut random);
        let z = self.spread(&mut random);
        (rx * self.spacing + x, rz * self.spacing + z)
    }

    /// Low bits of the offsets that only depend on the low 17 + a seed bits (0 when none).
    fn lift_bits(&self) -> u32 {
        let n = self.range();
        if self.triangular || n & (n - 1) == 0 {
            0
        } else {
            n.trailing_zeros()
        }
    }
}

#[derive(Clone, Debug)]
struct Region {
    rx: i32,
    rz: i32,
    k: u64,
    x_mask: u64,
    offsets: Vec<(i32, i32)>,
}

/// A structure the bot saw: its set and the chunks its start can be in.
#[derive(Clone, Debug)]
pub struct Clue {
    pub placement: Placement,
    regions: Vec<Region>,
    options: usize,
}

impl Clue {
    pub fn new(placement: Placement, chunks: &[(i32, i32)]) -> Clue {
        let s = placement.spacing;
        let mut regions: Vec<Region> = Vec::new();
        let mut options = 0;
        for &(cx, cz) in chunks {
            let (rx, rz, ox, oz) = (cx.div_euclid(s), cz.div_euclid(s), cx.rem_euclid(s), cz.rem_euclid(s));
            if ox >= placement.range() || oz >= placement.range() {
                continue;
            }
            options += 1;
            let bit = if ox < 64 { 1u64 << ox } else { 0 };
            match regions.iter_mut().find(|r| r.rx == rx && r.rz == rz) {
                Some(region) => {
                    region.x_mask |= bit;
                    region.offsets.push((ox, oz));
                }
                None => regions.push(Region {
                    rx,
                    rz,
                    k: placement.region_seed(0, rx, rz) as u64 & MASK,
                    x_mask: bit,
                    offsets: vec![(ox, oz)],
                }),
            }
        }
        Clue { placement, regions, options }
    }

    /// Whether a start of this set is in one of the chunks, with these low 48 seed bits.
    pub fn holds(&self, seed: u64) -> bool {
        let fast_mask = self.placement.range() <= 64;
        self.regions.iter().any(|r| {
            let mut random = Random::new(seed.wrapping_add(r.k) as i64);
            let x = self.placement.spread(&mut random);
            if fast_mask && (r.x_mask >> x) & 1 == 0 {
                return false;
            }
            if !fast_mask && !r.offsets.iter().any(|o| o.0 == x) {
                return false;
            }
            let z = self.placement.spread(&mut random);
            r.offsets.contains(&(x, z))
        })
    }

    /// Whether the low bits of the seed allow this clue (only reads bits below 17 + lift_bits).
    fn low_holds(&self, low: u64) -> bool {
        let a = self.placement.lift_bits();
        if a == 0 {
            return true;
        }
        let mask = (1 << a) - 1;
        self.regions.iter().any(|r| {
            let mut random = Random::new(low.wrapping_add(r.k) as i64);
            let (x, z) = (random.next(31) & mask, random.next(31) & mask);
            r.offsets.iter().any(|&(ox, oz)| ox & mask == x && oz & mask == z)
        })
    }

    /// Information this clue gives, in bits.
    pub fn bits(&self) -> f64 {
        let n = self.placement.range() as f64;
        let per_axis = if self.placement.triangular { n.log2() - 0.5 } else { n.log2() };
        2.0 * per_axis - (self.options.max(1) as f64).log2()
    }
}

pub const LOW_BITS: u32 = 20;
/// High-bit blocks in the full search; ranges given to `search_high` are in these units.
pub const HIGH_BLOCKS: u64 = 1 << (48 - LOW_BITS);
const LOW_MASK: u64 = (1 << LOW_BITS) - 1;

/// Low 20-bit values that every liftable clue allows.
pub fn search_low(clues: &[Clue]) -> Vec<u64> {
    let liftable: Vec<&Clue> = clues.iter().filter(|c| c.placement.lift_bits() > 0).collect();
    if liftable.is_empty() {
        return (0..1u64 << LOW_BITS).collect();
    }
    (0..1u64 << LOW_BITS).filter(|&low| liftable.iter().all(|c| c.low_holds(low))).collect()
}

/// Seeds (low 48 bits) with one of these low parts and high part in `start..end` that explain every clue.
pub fn search_high(clues: &[Clue], lows: &[u64], start: u64, end: u64) -> Vec<u64> {
    let order = by_strength(clues);
    let mut found = Vec::new();
    for high in start..end.min(HIGH_BLOCKS) {
        for &low in lows {
            let seed = (high << LOW_BITS | low) & MASK;
            if order.iter().all(|c| c.holds(seed)) {
                found.push(seed);
            }
        }
    }
    found
}

fn by_strength(clues: &[Clue]) -> Vec<&Clue> {
    let mut order: Vec<&Clue> = clues.iter().collect();
    order.sort_by(|a, b| b.bits().total_cmp(&a.bits()));
    order
}

/// A structure search, built once and run in ranges of units.
pub struct Search {
    clues: Vec<Clue>,
    lows: Vec<u64>,
    plan: Option<bspace::Plan>,
}

impl Search {
    pub fn new(clues: Vec<Clue>) -> Search {
        let lows = search_low(&clues);
        let plan = bspace::Plan::build(&clues);
        Search { clues, lows, plan }
    }

    /// Units for `search`: one per low part when B-space filtering applies, else blocks of high parts.
    pub fn units(&self) -> u64 {
        if self.plan.is_some() {
            self.lows.len() as u64
        } else {
            HIGH_BLOCKS
        }
    }

    pub fn low_count(&self) -> usize {
        self.lows.len()
    }

    pub fn lows(&self) -> &[u64] {
        &self.lows
    }

    pub fn bits(&self) -> f64 {
        self.clues.iter().map(|c| c.bits()).sum()
    }

    /// Seeds (low 48 bits) explaining every clue, from units start..end.
    pub fn search(&self, start: u64, end: u64) -> Vec<u64> {
        let Some(plan) = &self.plan else {
            return search_high(&self.clues, &self.lows, start, end);
        };
        let order = by_strength(&self.clues);
        let mut found = Vec::new();
        for &low in &self.lows[start as usize..(end as usize).min(self.lows.len())] {
            plan.search_low(low, |seed| {
                if order.iter().all(|c| c.holds(seed)) {
                    found.push(seed);
                }
            });
        }
        found
    }
}

/// 35-bit B-space solver: iterates h_lo in 0..32768 and solves for h_hi (13 bits) across all clues
/// simultaneously using bitmasks on y = (h_hi·MULT) mod 2^13 and z = (y·MULT) mod 2^13.
mod bspace {
    use super::{Clue, LOW_BITS, LOW_MASK};
    use crate::java::{ADD, MASK, MULT, MULT_INV};

    const MULT2: u64 = MULT.wrapping_mul(MULT) & MASK;
    const M_13: u32 = (MULT & 0x1FFF) as u32;
    const M2_13: u32 = (MULT2 & 0x1FFF) as u32;
    const M_INV_13: u32 = (MULT_INV & 0x1FFF) as u32;
    const DELTA1: u32 = M_13 << 18;
    const M31_1: u32 = ((8 * MULT) & 0x7FFF_FFFF) as u32;
    const DELTA2: u32 = M2_13 << 18;
    const M31_2: u32 = ((8 * MULT2) & 0x7FFF_FFFF) as u32;
    const M_LO20: u64 = MULT & LOW_MASK;
    const M_MID15: u32 = ((MULT >> LOW_BITS) & 0x7FFF) as u32;

    #[derive(Clone, Copy)]
    struct Filter {
        k: u64,
        ox0: u32,
        ox1: u32,
        ox_both: u32,
        oz0: u32,
        oz1: u32,
        oz_both: u32,
    }

    #[derive(Clone, Copy)]
    struct Prepared {
        q_lo: u32,
        c1: u32,
        c2: u32,
        ox0: u32,
        ox1: u32,
        ox_both: u32,
        oz0: u32,
        oz1: u32,
        oz_both: u32,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Kind {
        /// Odd modulus m in 2..=31: bitmask of v = (2^18 · y) mod m.
        Odd(u32),
        /// Power-of-2 range (n in {2, 4, 8, 16}): 16-bit mask of y >> 9.
        Top16,
    }

    struct Group {
        kind: Kind,
        mask_all: u32,
        inv18: u32,
        pow18: u32,
        halves: bool,
        filters: Vec<Filter>,
        score: f64,
    }

    pub struct Plan {
        primary: Group,
        secondary: Option<Group>,
        /// CRT parameters when both primary and secondary are coprime odd moduli.
        crt: Option<(u32, u32, u32)>,
    }

    fn gcd(a: u32, b: u32) -> u32 {
        if b == 0 { a } else { gcd(b, a % b) }
    }

    fn mod_inv(a: u32, m: u32) -> u32 {
        (1..m).find(|&x| (a as u64 * x as u64) % m as u64 == 1).unwrap_or(1)
    }

    #[inline]
    fn rot_right(mask: u32, r: u32, m: u32) -> u32 {
        (mask >> r) | (mask << (m - r))
    }

    fn build_odd_filter(k: u64, offsets: &[(i32, i32)], m: u32, lift5_to_25: bool) -> Filter {
        let wrap = ((1u64 << 31) % m as u64) as u32;
        let mut ox0 = 0u32;
        let mut ox1 = 0u32;
        let mut oz0 = 0u32;
        let mut oz1 = 0u32;
        for &(ox, oz) in offsets {
            let (ux, uz) = (ox as u32 % m, oz as u32 % m);
            ox0 |= 1u32 << ux;
            ox1 |= 1u32 << ((ux + wrap) % m);
            oz0 |= 1u32 << uz;
            oz1 |= 1u32 << ((uz + wrap) % m);
        }
        if lift5_to_25 {
            const LIFT: u32 = 0x108421;
            ox0 *= LIFT;
            ox1 *= LIFT;
            oz0 *= LIFT;
            oz1 *= LIFT;
        }
        Filter { k, ox0, ox1, ox_both: ox0 | ox1, oz0, oz1, oz_both: oz0 | oz1 }
    }

    fn build_top16_filter(k: u64, offsets: &[(i32, i32)], n: u32) -> Filter {
        let step = 16 / n;
        let mut ox0 = 0u32;
        let mut oz0 = 0u32;
        for &(ox, oz) in offsets {
            for d in 0..step {
                ox0 |= 1u32 << (ox as u32 * step + d);
                oz0 |= 1u32 << (oz as u32 * step + d);
            }
        }
        let rot1 = |v: u32| ((v >> 1) | ((v & 1) << 15)) & 0xFFFF;
        let ox_both = ox0 | rot1(ox0);
        let oz_both = oz0 | rot1(oz0);
        Filter { k, ox0, ox1: ox_both, ox_both, oz0, oz1: oz_both, oz_both }
    }

    impl Plan {
        pub fn build(clues: &[Clue]) -> Option<Plan> {
            let has_25 = clues.iter().any(|c| {
                let n = c.placement.range() as u32;
                let m = n >> n.trailing_zeros();
                !c.placement.triangular && c.regions.len() == 1 && m == 25
            });

            let mut groups: Vec<Group> = Vec::new();
            let mut add = |kind: Kind, f: Filter| {
                if let Some(g) = groups.iter_mut().find(|g| g.kind == kind) {
                    g.filters.push(f);
                } else {
                    let (mask_all, inv18, pow18) = match kind {
                        Kind::Odd(m) => {
                            let p18 = ((1u64 << 18) % m as u64) as u32;
                            ((1u32 << m) - 1, mod_inv(p18, m), p18)
                        }
                        Kind::Top16 => (0xFFFF, 1, 1),
                    };
                    groups.push(Group { kind, mask_all, inv18, pow18, halves: false, filters: vec![f], score: 1.0 });
                }
            };

            for c in clues {
                if c.placement.triangular || c.regions.len() != 1 {
                    continue;
                }
                let r = &c.regions[0];
                if r.offsets.is_empty() {
                    continue;
                }
                let n = c.placement.range() as u32;
                let twos = 1u32 << n.trailing_zeros();
                let odd = n / twos;
                if odd > 1 && odd <= 31 {
                    if odd == 5 && has_25 {
                        add(Kind::Odd(25), build_odd_filter(r.k, &r.offsets, 5, true));
                    } else {
                        add(Kind::Odd(odd), build_odd_filter(r.k, &r.offsets, odd, false));
                    }
                } else if odd == 1 && n >= 2 && n <= 16 {
                    add(Kind::Top16, build_top16_filter(r.k, &r.offsets, n));
                }
            }

            if groups.is_empty() {
                return None;
            }

            for g in &mut groups {
                let width = match g.kind {
                    Kind::Odd(m) => m as f64,
                    Kind::Top16 => 16.0,
                };
                // Tightest filters first.
                g.filters.sort_by_key(|f| (f.ox_both.count_ones(), f.ox0.count_ones(), f.oz_both.count_ones()));
                // Use 2-half splitting when 1-mask is too dense (e.g. m=3 or wide manual m=5).
                if let Kind::Odd(m) = g.kind {
                    let avg_both = g.filters.iter().take(4).map(|f| f.ox_both.count_ones() as f64 / m as f64).sum::<f64>()
                        / g.filters.len().min(4) as f64;
                    g.halves = avg_both > 0.5;
                }
                let density = |f: &Filter| {
                    if g.halves {
                        (f.ox0.count_ones() + f.ox1.count_ones() + 2 * f.ox_both.count_ones()) as f64 / (4.0 * width)
                    } else {
                        f.ox_both.count_ones() as f64 / width
                    }
                };
                // Expected surviving y-fraction (smaller = stronger filter).
                let prod_x: f64 = g.filters.iter().map(density).product();
                let prod_z: f64 = g.filters.iter().map(|f| f.oz_both.count_ones() as f64 / width).product();
                let x_surv = (width * prod_x).min(1.0);
                let z_surv = (width * prod_z).min(1.0);
                // Prefer strong filtering, and among ties prefer larger modulus (fewer y iterations).
                g.score = x_surv * z_surv * (1.0 / width.sqrt());
            }

            groups.sort_by(|a, b| a.score.total_cmp(&b.score));
            let primary = groups.remove(0);
            let secondary = groups.into_iter().find(|g| match (primary.kind, g.kind) {
                (Kind::Odd(m0), Kind::Odd(m1)) => gcd(m0, m1) == 1,
                _ => true,
            });
            let crt = match (primary.kind, secondary.as_ref().map(|g| g.kind)) {
                (Kind::Odd(m0), Some(Kind::Odd(m1))) => {
                    let m01 = m0 * m1;
                    let c0 = m1 * mod_inv(m1 % m0, m0);
                    let c1 = m0 * mod_inv(m0 % m1, m1);
                    Some((m01, c0, c1))
                }
                _ => None,
            };

            Some(Plan { primary, secondary, crt })
        }

        fn prepare(group: &Group, low: u64) -> Vec<Prepared> {
            group
                .filters
                .iter()
                .map(|f| {
                    let t = low.wrapping_add(f.k) & MASK;
                    let l = t & LOW_MASK;
                    let q = t >> LOW_BITS;
                    let q_lo = (q & 0x7FFF) as u32;
                    let q_hi = (q >> 15) as u32;
                    let s1 = ((l ^ M_LO20).wrapping_mul(MULT).wrapping_add(ADD)) & MASK;
                    let s2 = (s1.wrapping_mul(MULT).wrapping_add(ADD)) & MASK;
                    let c1 = (((s1 >> 17) as u32).wrapping_add((q_hi.wrapping_mul(M_13) & 0x1FFF) << 18)) & 0x7FFF_FFFF;
                    let c2 = (((s2 >> 17) as u32).wrapping_add((q_hi.wrapping_mul(M2_13) & 0x1FFF) << 18)) & 0x7FFF_FFFF;
                    Prepared { q_lo, c1, c2, ox0: f.ox0, ox1: f.ox1, ox_both: f.ox_both, oz0: f.oz0, oz1: f.oz1, oz_both: f.oz_both }
                })
                .collect()
        }

        #[inline]
        fn eval_x(g: &Group, prep: &[Prepared], h_lo: u32) -> (u32, u32) {
            match g.kind {
                Kind::Odd(m) if !g.halves => {
                    let mut mask = g.mask_all;
                    for f in prep {
                        let s = h_lo + f.q_lo;
                        let u = (s & 0x7FFF) ^ M_MID15;
                        let c = if s >= 0x8000 { DELTA1 } else { 0 };
                        let f1 = f.c1.wrapping_add(c).wrapping_add(u.wrapping_mul(M31_1)) & 0x7FFF_FFFF;
                        mask &= rot_right(f.ox_both, f1 % m, m);
                        if mask == 0 {
                            return (0, 0);
                        }
                    }
                    (mask, mask)
                }
                Kind::Odd(m) => {
                    let (mut lo, mut hi) = (g.mask_all, g.mask_all);
                    for f in prep {
                        let s = h_lo + f.q_lo;
                        let u = (s & 0x7FFF) ^ M_MID15;
                        let c = if s >= 0x8000 { DELTA1 } else { 0 };
                        let f1 = f.c1.wrapping_add(c).wrapping_add(u.wrapping_mul(M31_1)) & 0x7FFF_FFFF;
                        let r = f1 % m;
                        if f1 < 0x4000_0000 {
                            lo &= rot_right(f.ox0, r, m);
                            hi &= rot_right(f.ox_both, r, m);
                        } else {
                            lo &= rot_right(f.ox_both, r, m);
                            hi &= rot_right(f.ox1, r, m);
                        }
                        if (lo | hi) == 0 {
                            return (0, 0);
                        }
                    }
                    (lo, hi)
                }
                Kind::Top16 => {
                    let mut mask = 0xFFFFu32;
                    for f in prep {
                        let s = h_lo + f.q_lo;
                        let u = (s & 0x7FFF) ^ M_MID15;
                        let c = if s >= 0x8000 { DELTA1 } else { 0 };
                        let f1 = f.c1.wrapping_add(c).wrapping_add(u.wrapping_mul(M31_1)) & 0x7FFF_FFFF;
                        let top = f1 >> 27;
                        mask &= ((f.ox_both >> top) | (f.ox_both << (16 - top))) & 0xFFFF;
                        if mask == 0 {
                            return (0, 0);
                        }
                    }
                    (mask, mask)
                }
            }
        }

        #[inline]
        fn eval_z(g: &Group, prep: &[Prepared], h_lo: u32) -> (u32, u32) {
            match g.kind {
                Kind::Odd(m) if !g.halves => {
                    let mut mask = g.mask_all;
                    for f in prep {
                        let s = h_lo + f.q_lo;
                        let u = (s & 0x7FFF) ^ M_MID15;
                        let c = if s >= 0x8000 { DELTA2 } else { 0 };
                        let f2 = f.c2.wrapping_add(c).wrapping_add(u.wrapping_mul(M31_2)) & 0x7FFF_FFFF;
                        mask &= rot_right(f.oz_both, f2 % m, m);
                        if mask == 0 {
                            return (0, 0);
                        }
                    }
                    (mask, mask)
                }
                Kind::Odd(m) => {
                    let (mut lo, mut hi) = (g.mask_all, g.mask_all);
                    for f in prep {
                        let s = h_lo + f.q_lo;
                        let u = (s & 0x7FFF) ^ M_MID15;
                        let c = if s >= 0x8000 { DELTA2 } else { 0 };
                        let f2 = f.c2.wrapping_add(c).wrapping_add(u.wrapping_mul(M31_2)) & 0x7FFF_FFFF;
                        let r = f2 % m;
                        if f2 < 0x4000_0000 {
                            lo &= rot_right(f.oz0, r, m);
                            hi &= rot_right(f.oz_both, r, m);
                        } else {
                            lo &= rot_right(f.oz_both, r, m);
                            hi &= rot_right(f.oz1, r, m);
                        }
                        if (lo | hi) == 0 {
                            return (0, 0);
                        }
                    }
                    (lo, hi)
                }
                Kind::Top16 => {
                    let mut mask = 0xFFFFu32;
                    for f in prep {
                        let s = h_lo + f.q_lo;
                        let u = (s & 0x7FFF) ^ M_MID15;
                        let c = if s >= 0x8000 { DELTA2 } else { 0 };
                        let f2 = f.c2.wrapping_add(c).wrapping_add(u.wrapping_mul(M31_2)) & 0x7FFF_FFFF;
                        let top = f2 >> 27;
                        mask &= ((f.oz_both >> top) | (f.oz_both << (16 - top))) & 0xFFFF;
                        if mask == 0 {
                            return (0, 0);
                        }
                    }
                    (mask, mask)
                }
            }
        }

        pub fn search_low(&self, low: u64, mut emit: impl FnMut(u64)) {
            let p0 = Self::prepare(&self.primary, low);
            let p1 = self.secondary.as_ref().map(|g| Self::prepare(g, low));

            for h_lo in 0..32_768u32 {
                let (x0_lo, x0_hi) = Self::eval_x(&self.primary, &p0, h_lo);
                if (x0_lo | x0_hi) == 0 {
                    continue;
                }
                let (x1_lo, x1_hi) = match (&self.secondary, &p1) {
                    (Some(g1), Some(pr1)) => {
                        let r = Self::eval_x(g1, pr1, h_lo);
                        if (r.0 | r.1) == 0 {
                            continue;
                        }
                        r
                    }
                    _ => (0, 0),
                };
                let (z0_lo, z0_hi) = Self::eval_z(&self.primary, &p0, h_lo);
                if (z0_lo | z0_hi) == 0 {
                    continue;
                }
                let (z1_lo, z1_hi) = match (&self.secondary, &p1) {
                    (Some(g1), Some(pr1)) => {
                        let r = Self::eval_z(g1, pr1, h_lo);
                        if (r.0 | r.1) == 0 {
                            continue;
                        }
                        r
                    }
                    _ => (0, 0),
                };

                let mut test_y = |y: u32| {
                    let z = y.wrapping_mul(M_13) & 0x1FFF;
                    let z0 = if z < 4096 { z0_lo } else { z0_hi };
                    let ok0 = match self.primary.kind {
                        Kind::Odd(m) => (z0 >> ((z * self.primary.pow18) % m)) & 1 != 0,
                        Kind::Top16 => (z0 >> (z >> 9)) & 1 != 0,
                    };
                    if !ok0 {
                        return;
                    }
                    if let Some(g1) = &self.secondary {
                        let z1 = if z < 4096 { z1_lo } else { z1_hi };
                        let ok1 = match g1.kind {
                            Kind::Odd(m) => (z1 >> ((z * g1.pow18) % m)) & 1 != 0,
                            Kind::Top16 => (z1 >> (z >> 9)) & 1 != 0,
                        };
                        if !ok1 {
                            return;
                        }
                    }
                    let h_hi = y.wrapping_mul(M_INV_13) & 0x1FFF;
                    let seed = ((h_hi as u64) << 35) | ((h_lo as u64) << LOW_BITS) | low;
                    emit(seed);
                };

                // Enumerate candidate y values in 0..8192 across the two halves [0, 4096) and [4096, 8192).
                for half in 0..2u32 {
                    let (y_start, y_end) = (half * 4096, (half + 1) * 4096);
                    let m0 = if half == 0 { x0_lo } else { x0_hi };
                    if m0 == 0 {
                        continue;
                    }
                    match (self.primary.kind, self.secondary.as_ref().map(|g| g.kind)) {
                        (Kind::Odd(m_a), Some(Kind::Odd(m_b))) => {
                            let m1 = if half == 0 { x1_lo } else { x1_hi };
                            if m1 == 0 {
                                continue;
                            }
                            let (m01, c0, c1) = self.crt.unwrap();
                            let inv0 = self.primary.inv18;
                            let inv1 = self.secondary.as_ref().unwrap().inv18;
                            let mut b0 = m0;
                            while b0 != 0 {
                                let v0 = b0.trailing_zeros();
                                b0 &= b0 - 1;
                                let y0 = (v0 * inv0) % m_a;
                                let mut b1 = m1;
                                while b1 != 0 {
                                    let v1 = b1.trailing_zeros();
                                    b1 &= b1 - 1;
                                    let y1 = (v1 * inv1) % m_b;
                                    let y_crt = (y0 * c0 + y1 * c1) % m01;
                                    let mut y = y_start + (y_crt + m01 - y_start % m01) % m01;
                                    while y < y_end {
                                        test_y(y);
                                        y += m01;
                                    }
                                }
                            }
                        }
                        (Kind::Odd(m_a), Some(Kind::Top16)) => {
                            let top = x1_lo; // Top16 mask covers all 16 blocks
                            let inv0 = self.primary.inv18;
                            let mut b0 = m0;
                            while b0 != 0 {
                                let v0 = b0.trailing_zeros();
                                b0 &= b0 - 1;
                                let y0 = (v0 * inv0) % m_a;
                                let mut y = y_start + (y0 + m_a - y_start % m_a) % m_a;
                                while y < y_end {
                                    if (top >> (y >> 9)) & 1 != 0 {
                                        test_y(y);
                                    }
                                    y += m_a;
                                }
                            }
                        }
                        (Kind::Odd(m_a), None) => {
                            let inv0 = self.primary.inv18;
                            let mut b0 = m0;
                            while b0 != 0 {
                                let v0 = b0.trailing_zeros();
                                b0 &= b0 - 1;
                                let y0 = (v0 * inv0) % m_a;
                                let mut y = y_start + (y0 + m_a - y_start % m_a) % m_a;
                                while y < y_end {
                                    test_y(y);
                                    y += m_a;
                                }
                            }
                        }
                        (Kind::Top16, Some(Kind::Odd(m_b))) => {
                            let m1 = if half == 0 { x1_lo } else { x1_hi };
                            if m1 == 0 {
                                continue;
                            }
                            let inv1 = self.secondary.as_ref().unwrap().inv18;
                            let block_lo = half * 8;
                            let mut blocks = (m0 >> block_lo) & 0xFF;
                            while blocks != 0 {
                                let b = block_lo + blocks.trailing_zeros();
                                blocks &= blocks - 1;
                                let (b_start, b_end) = (b << 9, (b + 1) << 9);
                                let mut b1 = m1;
                                while b1 != 0 {
                                    let v1 = b1.trailing_zeros();
                                    b1 &= b1 - 1;
                                    let y1 = (v1 * inv1) % m_b;
                                    let mut y = b_start + (y1 + m_b - b_start % m_b) % m_b;
                                    while y < b_end {
                                        test_y(y);
                                        y += m_b;
                                    }
                                }
                            }
                        }
                        (Kind::Top16, _) => {
                            let block_lo = half * 8;
                            let mut blocks = (m0 >> block_lo) & 0xFF;
                            while blocks != 0 {
                                let b = block_lo + blocks.trailing_zeros();
                                blocks &= blocks - 1;
                                for y in (b << 9)..((b + 1) << 9) {
                                    test_y(y);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// For one low part, the B-space solver finds the exact same seeds as a full 2^28 scan
    /// across single clues, pairs of same modulus, coprime pairs, and power-of-2 structures.
    #[test]
    fn bspace_matches_a_full_scan() {
        let seed = 765_906_787_396_911_863u64 & MASK;
        let low = seed & LOW_MASK;
        let make = |set: &str, rx: i32, rz: i32, extra: bool| {
            let p = placement(set).unwrap();
            let (cx, cz) = p.chunk(seed, rx, rz);
            let chunks = if extra { vec![(cx, cz), (cx + 1, cz), (cx, cz + 1)] } else { vec![(cx, cz)] };
            Clue::new(p, &chunks)
        };
        let cases: Vec<(&str, Vec<Clue>)> = vec![
            ("ruined_portal_pair", vec![make("ruined_portal", 3, -2, true), make("ruined_portal", -5, 4, true)]),
            ("village_and_portal", vec![make("ruined_portal", 3, -2, true), make("village", -1, 2, true)]),
            ("ancient_city_pair", vec![make("ancient_city", 2, -3, true), make("ancient_city", -4, 1, false)]),
            ("ancient_and_trial", vec![make("ancient_city", 2, -3, true), make("trial_chambers", 1, 1, true)]),
            ("desert_pyramid_halves", vec![make("desert_pyramid", 3, -2, true), make("igloo", -2, 4, true)]),
            ("portal_and_shipwreck", vec![make("ruined_portal", 3, -2, true), make("shipwreck", 2, 2, true)]),
            ("portal_and_monument", vec![make("ruined_portal", 3, -2, false), make("monument", 1, -1, false)]),
        ];
        for (name, clues) in cases {
            let plan = bspace::Plan::build(&clues).expect(name);
            let mut fast = Vec::new();
            plan.search_low(low, |s| {
                if clues.iter().all(|c| c.holds(s)) {
                    fast.push(s);
                }
            });
            fast.sort();
            let slow: Vec<u64> = (0..HIGH_BLOCKS)
                .map(|h| (h << LOW_BITS) | low)
                .filter(|&s| clues.iter().all(|c| c.holds(s)))
                .collect();
            assert_eq!(fast, slow, "{name}");
            assert!(fast.contains(&seed), "{name}");
        }
    }

    #[test]
    fn finds_a_seed_from_its_own_structures() {
        let seed = 765_906_787_396_911_863u64 & MASK;
        let sets = ["desert_pyramid", "igloo", "swamp_hut", "jungle_temple", "shipwreck", "ocean_ruin"];
        let clues: Vec<Clue> = sets
            .iter()
            .enumerate()
            .map(|(i, set)| {
                let p = placement(set).unwrap();
                Clue::new(p, &[p.chunk(seed, i as i32 - 2, 1 - i as i32)])
            })
            .collect();
        let search = Search::new(clues.clone());
        assert!(search.lows().contains(&(seed & LOW_MASK)));
        let found = search.search(0, search.units());
        assert!(found.contains(&seed));
        assert!(found.iter().all(|&s| clues.iter().all(|c| c.holds(s))));
    }
}
