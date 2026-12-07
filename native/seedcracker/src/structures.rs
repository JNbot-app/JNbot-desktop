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
///
/// A mask holds both halves of y (or z) in one u64: bits 0..32 for values below 4096, bits 32..64
/// for the rest. Each filter's rotated masks are tabulated once per plan, so one filter costs a
/// multiply, a modulo by a constant and one AND; the per-y tests are table lookups.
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

    /// One filter for one low part: the B-space constants and where its tables start.
    #[derive(Clone, Copy)]
    struct Prepared {
        q_lo: u32,
        c1: u32,
        c2: u32,
        base: u32,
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
        inv18: u32,
        pow18: u32,
        halves: bool,
        filters: Vec<Filter>,
        score: f64,
        /// Per filter, `stride` masks for x (then z) indexed by `index(f)` (see `Ix`).
        tab_x: Vec<u64>,
        tab_z: Vec<u64>,
        /// Per y: the mask bit that tests it on x, and on its z.
        bit_y: Vec<u8>,
        bit_z: Vec<u8>,
    }

    pub struct Plan {
        primary: Group,
        secondary: Option<Group>,
        /// Additional modulus groups beyond primary & secondary (e.g. m=3 alongside m=25 and m=13).
        extras: Vec<Group>,
        /// CRT parameters when both primary and secondary are coprime odd moduli.
        crt: Option<(u32, u32, u32)>,
    }

    /// Table index of a filter value f (31 bits): residue mod M plus M for the upper half of f, or
    /// f's top 4 bits for Top16 (M = 0), or a residue mod a modulus known only at run time.
    trait Ix: Copy {
        fn ix(self, f: u32) -> u32;
    }

    #[derive(Clone, Copy)]
    struct Const<const M: u32>;
    impl<const M: u32> Ix for Const<M> {
        #[inline(always)]
        fn ix(self, f: u32) -> u32 {
            if M == 0 {
                f >> 27
            } else {
                f % M + M * (f >> 30)
            }
        }
    }

    #[derive(Clone, Copy)]
    struct Runtime(u32);
    impl Ix for Runtime {
        #[inline(always)]
        fn ix(self, f: u32) -> u32 {
            f % self.0 + self.0 * (f >> 30)
        }
    }

    /// Calls `$body` with `$ix` bound to the fastest `Ix` for this kind.
    macro_rules! with_ix {
        ($kind:expr, $ix:ident => $body:expr) => {
            match $kind {
                Kind::Odd(25) => { let $ix = Const::<25>; $body }
                Kind::Odd(13) => { let $ix = Const::<13>; $body }
                Kind::Odd(11) => { let $ix = Const::<11>; $body }
                Kind::Odd(5) => { let $ix = Const::<5>; $body }
                Kind::Odd(3) => { let $ix = Const::<3>; $body }
                Kind::Odd(m) => { let $ix = Runtime(m); $body }
                Kind::Top16 => { let $ix = Const::<0>; $body }
            }
        };
    }

    fn gcd(a: u32, b: u32) -> u32 {
        if b == 0 { a } else { gcd(b, a % b) }
    }

    fn mod_inv(a: u32, m: u32) -> u32 {
        (1..m).find(|&x| (a as u64 * x as u64) % m as u64 == 1).unwrap_or(1)
    }

    #[inline(always)]
    fn rot_right(mask: u32, r: u32, m: u32) -> u32 {
        (mask >> r) | (mask << (m - r))
    }

    #[inline(always)]
    fn both(lo: u32, hi: u32) -> u64 {
        lo as u64 | (hi as u64) << 32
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

    impl Group {
        fn new(kind: Kind, filters: Vec<Filter>) -> Group {
            let (inv18, pow18) = match kind {
                Kind::Odd(m) => {
                    let p18 = ((1u64 << 18) % m as u64) as u32;
                    (mod_inv(p18, m), p18)
                }
                Kind::Top16 => (1, 1),
            };
            Group { kind, inv18, pow18, halves: false, filters, score: 1.0, tab_x: Vec::new(), tab_z: Vec::new(), bit_y: Vec::new(), bit_z: Vec::new() }
        }

        /// The rotated masks of every filter and the per-y bit tables, once `halves` is known.
        fn tabulate(&mut self) {
            let (mut tab_x, mut tab_z) = (Vec::new(), Vec::new());
            for f in &self.filters {
                match self.kind {
                    Kind::Odd(m) => {
                        let all = (1u32 << m) - 1;
                        let rot = |mask: u32, r: u32| rot_right(mask, r, m) & all;
                        for (tab, (o0, o1, ob)) in [(&mut tab_x, (f.ox0, f.ox1, f.ox_both)), (&mut tab_z, (f.oz0, f.oz1, f.oz_both))] {
                            // Index r: the filter value is below 2^30; index m + r: above.
                            for upper in [false, true] {
                                for r in 0..m {
                                    tab.push(match (self.halves, upper) {
                                        (false, _) => both(rot(ob, r), rot(ob, r)),
                                        (true, false) => both(rot(o0, r), rot(ob, r)),
                                        (true, true) => both(rot(ob, r), rot(o1, r)),
                                    });
                                }
                            }
                        }
                    }
                    Kind::Top16 => {
                        for (tab, ob) in [(&mut tab_x, f.ox_both), (&mut tab_z, f.oz_both)] {
                            for top in 0..16 {
                                let m = ((ob >> top) | (ob << (16 - top))) & 0xFFFF;
                                tab.push(both(m, m));
                            }
                        }
                    }
                }
            }
            let bit = |v: u32| -> u8 {
                let within = match self.kind {
                    Kind::Odd(m) => (v * self.pow18) % m,
                    Kind::Top16 => v >> 9,
                };
                (within + if v < 4096 { 0 } else { 32 }) as u8
            };
            self.bit_y = (0..8192).map(bit).collect();
            self.bit_z = (0..8192u32).map(|y| bit(y.wrapping_mul(M_13) & 0x1FFF)).collect();
            self.tab_x = tab_x;
            self.tab_z = tab_z;
        }

        fn stride(&self) -> u32 {
            match self.kind {
                Kind::Odd(m) => 2 * m,
                Kind::Top16 => 16,
            }
        }

        fn prepare(&self, low: u64) -> Vec<Prepared> {
            let stride = self.stride();
            self.filters
                .iter()
                .enumerate()
                .map(|(i, f)| {
                    let t = low.wrapping_add(f.k) & MASK;
                    let l = t & LOW_MASK;
                    let q = t >> LOW_BITS;
                    let q_lo = (q & 0x7FFF) as u32;
                    let q_hi = (q >> 15) as u32;
                    let s1 = ((l ^ M_LO20).wrapping_mul(MULT).wrapping_add(ADD)) & MASK;
                    let s2 = (s1.wrapping_mul(MULT).wrapping_add(ADD)) & MASK;
                    let c1 = (((s1 >> 17) as u32).wrapping_add((q_hi.wrapping_mul(M_13) & 0x1FFF) << 18)) & 0x7FFF_FFFF;
                    let c2 = (((s2 >> 17) as u32).wrapping_add((q_hi.wrapping_mul(M2_13) & 0x1FFF) << 18)) & 0x7FFF_FFFF;
                    Prepared { q_lo, c1, c2, base: i as u32 * stride }
                })
                .collect()
        }

        /// The allowed y (Z = false) or z (Z = true) values of this group's filters at h_lo; 0 when none.
        #[inline(always)]
        fn eval_with<const Z: bool>(&self, ix: impl Ix, prep: &[Prepared], h_lo: u32) -> u64 {
            let tab = if Z { &self.tab_z } else { &self.tab_x };
            let mut mask = u64::MAX;
            for f in prep {
                mask &= tab[(f.base + ix.ix(value::<Z>(f, h_lo))) as usize];
                if mask == 0 {
                    return 0;
                }
            }
            mask
        }

        #[inline]
        fn eval<const Z: bool>(&self, prep: &[Prepared], h_lo: u32) -> u64 {
            with_ix!(self.kind, ix => self.eval_with::<Z>(ix, prep, h_lo))
        }
    }

    /// The filter's 31-bit LCG output for x (Z = false) or z (Z = true) at h_lo.
    #[inline(always)]
    fn value<const Z: bool>(f: &Prepared, h_lo: u32) -> u32 {
        let (c, delta, mult) = if Z { (f.c2, DELTA2, M31_2) } else { (f.c1, DELTA1, M31_1) };
        let s = h_lo + f.q_lo;
        let u = (s & 0x7FFF) ^ M_MID15;
        let carry = if s >= 0x8000 { delta } else { 0 };
        c.wrapping_add(carry).wrapping_add(u.wrapping_mul(mult)) & 0x7FFF_FFFF
    }

    #[inline(always)]
    fn has(mask: u64, bit: u8) -> bool {
        (mask >> bit) & 1 != 0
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
                let mask_all = match kind {
                    Kind::Odd(m) => (1u32 << m) - 1,
                    Kind::Top16 => 0xFFFF,
                };
                // Skip filters that accept every residue on both axes (e.g. 3×3 chunks mod 3).
                if (f.ox0 & mask_all) == mask_all
                    && (f.ox1 & mask_all) == mask_all
                    && (f.oz0 & mask_all) == mask_all
                    && (f.oz1 & mask_all) == mask_all
                {
                    return;
                }
                match groups.iter_mut().find(|g| g.kind == kind) {
                    Some(g) => g.filters.push(f),
                    None => groups.push(Group::new(kind, vec![f])),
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
                // Use 2-half splitting when the 1-mask leaves > 0.5 surviving residues per h_lo on average.
                if let Kind::Odd(m) = g.kind {
                    let prod_x_both: f64 = g.filters.iter().map(|f| f.ox_both.count_ones() as f64 / m as f64).product();
                    g.halves = (m as f64) * prod_x_both > 0.5;
                }
                let x_density = |f: &Filter| {
                    if g.halves {
                        (f.ox0.count_ones() + f.ox1.count_ones() + 2 * f.ox_both.count_ones()) as f64 / (4.0 * width)
                    } else {
                        f.ox_both.count_ones() as f64 / width
                    }
                };
                let z_density = |f: &Filter| {
                    if g.halves {
                        (f.oz0.count_ones() + f.oz1.count_ones() + 2 * f.oz_both.count_ones()) as f64 / (4.0 * width)
                    } else {
                        f.oz_both.count_ones() as f64 / width
                    }
                };
                let prod_x: f64 = g.filters.iter().map(x_density).product();
                let prod_z: f64 = g.filters.iter().map(z_density).product();
                let h_surv = 1.0 - (1.0 - prod_x).clamp(0.0, 1.0).powf(width);
                g.score = prod_x * prod_z * (0.25 + 0.75 * h_surv) * (1.0 / width.sqrt());
                g.tabulate();
            }

            groups.sort_by(|a, b| a.score.total_cmp(&b.score));
            let primary = groups.remove(0);
            // Secondary: strongest remaining group coprime to primary (for CRT).
            let sec_idx = groups.iter().position(|g| match (primary.kind, g.kind) {
                (Kind::Odd(m0), Kind::Odd(m1)) => gcd(m0, m1) == 1,
                _ => true,
            });
            let secondary = sec_idx.map(|i| groups.remove(i));
            // Only the first four extra groups filter; every clue is checked in full at the end anyway.
            groups.truncate(4);
            let extras = groups;
            let crt = match (primary.kind, secondary.as_ref().map(|g| g.kind)) {
                (Kind::Odd(m0), Some(Kind::Odd(m1))) => {
                    let m01 = m0 * m1;
                    let c0 = m1 * mod_inv(m1 % m0, m0);
                    let c1 = m0 * mod_inv(m0 % m1, m1);
                    Some((m01, c0, c1))
                }
                _ => None,
            };

            Some(Plan { primary, secondary, extras, crt })
        }

        #[inline(never)]
        #[allow(clippy::too_many_arguments)]
        fn finish_hlo(
            &self,
            low: u64,
            h_lo: u32,
            x0: u64,
            p0: &[Prepared],
            p1: Option<&[Prepared]>,
            p_ex: &[Vec<Prepared>],
            emit: &mut impl FnMut(u64),
        ) {
            let (x1, z1) = match (&self.secondary, p1) {
                (Some(g1), Some(pr1)) => {
                    let x1 = g1.eval::<false>(pr1, h_lo);
                    if x1 == 0 {
                        return;
                    }
                    let z1 = g1.eval::<true>(pr1, h_lo);
                    if z1 == 0 {
                        return;
                    }
                    (x1, z1)
                }
                _ => (0, 0),
            };
            let z0 = self.primary.eval::<true>(p0, h_lo);
            if z0 == 0 {
                return;
            }
            let mut ex = [(0u64, 0u64); 4];
            for (i, g) in self.extras.iter().enumerate() {
                let x = g.eval::<false>(&p_ex[i], h_lo);
                if x == 0 {
                    return;
                }
                let z = g.eval::<true>(&p_ex[i], h_lo);
                if z == 0 {
                    return;
                }
                ex[i] = (x, z);
            }
            let ex = &ex[..self.extras.len()];

            let (g0, g1) = (&self.primary, self.secondary.as_ref());
            let mut test_y = |y: u32| {
                let yi = y as usize;
                if !has(z0, g0.bit_z[yi]) {
                    return;
                }
                if let Some(g1) = g1 {
                    if !has(z1, g1.bit_z[yi]) {
                        return;
                    }
                }
                for (g, &(x, z)) in self.extras.iter().zip(ex) {
                    if !has(x, g.bit_y[yi]) || !has(z, g.bit_z[yi]) {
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
                let m0 = (x0 >> (32 * half)) as u32;
                if m0 == 0 {
                    continue;
                }
                match (g0.kind, g1.map(|g| g.kind)) {
                    (Kind::Odd(m_a), Some(Kind::Odd(m_b))) => {
                        let m1 = (x1 >> (32 * half)) as u32;
                        if m1 == 0 {
                            continue;
                        }
                        let (m01, c0, c1) = self.crt.unwrap();
                        let (inv0, inv1) = (g0.inv18, g1.unwrap().inv18);
                        let y_start_mod = y_start % m01;
                        let mut t1s = [0u32; 32];
                        let mut n1 = 0usize;
                        let mut b1 = m1;
                        while b1 != 0 {
                            let v1 = b1.trailing_zeros();
                            b1 &= b1 - 1;
                            t1s[n1] = ((v1 * inv1) % m_b * c1) % m01;
                            n1 += 1;
                        }
                        let mut b0 = m0;
                        while b0 != 0 {
                            let v0 = b0.trailing_zeros();
                            b0 &= b0 - 1;
                            let t0 = ((v0 * inv0) % m_a * c0) % m01;
                            for &t1 in &t1s[..n1] {
                                let mut y_crt = t0 + t1;
                                if y_crt >= m01 {
                                    y_crt -= m01;
                                }
                                let rem = if y_crt >= y_start_mod { y_crt - y_start_mod } else { y_crt + m01 - y_start_mod };
                                let mut y = y_start + rem;
                                while y < y_end {
                                    test_y(y);
                                    y += m01;
                                }
                            }
                        }
                    }
                    (Kind::Odd(m_a), Some(Kind::Top16)) => {
                        let top = x1 as u32;
                        let inv0 = g0.inv18;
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
                        let inv0 = g0.inv18;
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
                        let m1 = (x1 >> (32 * half)) as u32;
                        if m1 == 0 {
                            continue;
                        }
                        let inv1 = g1.unwrap().inv18;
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

        /// Sweeps h_lo with the primary group's x filters in blocks: the first two filters for a
        /// whole block without a branch (most h_lo fail there), then the rest on the survivors.
        #[inline(never)]
        fn sweep(
            &self,
            ix: impl Ix,
            low: u64,
            p0: &[Prepared],
            p1: Option<&[Prepared]>,
            p_ex: &[Vec<Prepared>],
            emit: &mut impl FnMut(u64),
        ) {
            const BLOCK: usize = 256;
            let tab = &self.primary.tab_x[..];
            let (a, b, rest) = match p0 {
                [a] => (a, a, &[][..]),
                [a, b, rest @ ..] => (a, b, rest),
                [] => return,
            };
            let mut ia = [0u32; BLOCK];
            let mut ib = [0u32; BLOCK];
            let mut alive = [(0u32, 0u64); BLOCK];
            for start in (0..32_768u32).step_by(BLOCK) {
                for (i, (ia, ib)) in ia.iter_mut().zip(ib.iter_mut()).enumerate() {
                    let h_lo = start + i as u32;
                    *ia = a.base + ix.ix(value::<false>(a, h_lo));
                    *ib = b.base + ix.ix(value::<false>(b, h_lo));
                }
                let mut n = 0;
                for i in 0..BLOCK {
                    let x0 = tab[ia[i] as usize] & tab[ib[i] as usize];
                    alive[n] = (start + i as u32, x0);
                    n += (x0 != 0) as usize;
                }
                'h: for &(h_lo, mut x0) in &alive[..n] {
                    for f in rest {
                        x0 &= tab[(f.base + ix.ix(value::<false>(f, h_lo))) as usize];
                        if x0 == 0 {
                            continue 'h;
                        }
                    }
                    self.finish_hlo(low, h_lo, x0, p0, p1, p_ex, emit);
                }
            }
        }

        pub fn search_low(&self, low: u64, mut emit: impl FnMut(u64)) {
            let p0 = self.primary.prepare(low);
            let p1 = self.secondary.as_ref().map(|g| g.prepare(low));
            let p_ex: Vec<Vec<Prepared>> = self.extras.iter().map(|g| g.prepare(low)).collect();
            with_ix!(self.primary.kind, ix => self.sweep(ix, low, &p0, p1.as_deref(), &p_ex, &mut emit));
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
            (
                "three_coprime_moduli",
                vec![
                    make("ruined_portal", 3, -2, true),
                    make("village", -1, 2, true),
                    make("igloo", -2, 4, true),
                    make("pillager_outpost", 4, -3, true),
                ],
            ),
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
