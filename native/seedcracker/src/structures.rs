//! Structure placement (1.18+): each structure set picks one chunk per region with the legacy random,
//! seeded from the low 48 bits of the world seed, so a few found structures pin those bits down.
//!
//!   new Random(regionX * 341873128712 + regionZ * 132897987541 + seed + salt)
//!   chunk = region * spacing + spread(nextInt(spacing - separation))   (twice: x then z)
//!
//! When spacing - separation is divisible by 2^a, the low a bits of each offset only depend on the
//! low 17 + a bits of the seed, so the low 20 bits are found first and the other 28 after.
//!
//! For the other 28 the region's first two random values are linear in (a bijection of) the high
//! bits, so the high parts that put one structure where it was seen are enumerated (see `linear`)
//! instead of scanned: 1 / range² of them, where scanning would try all 2^28.

use crate::java::{Random, ADD, MASK, MULT, MULT_INV};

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

/// A structure the bot saw: its set and the chunks its start can be in.
#[derive(Clone, Debug)]
pub struct Clue {
    pub placement: Placement,
    /// Each region a start can be in, with the offsets (x, z) it can have there.
    regions: Vec<(i32, i32, Vec<(i32, i32)>)>,
    options: usize,
}

impl Clue {
    pub fn new(placement: Placement, chunks: &[(i32, i32)]) -> Clue {
        let s = placement.spacing;
        let mut regions: Vec<(i32, i32, Vec<(i32, i32)>)> = Vec::new();
        let mut options = 0;
        for &(cx, cz) in chunks {
            let (rx, rz, ox, oz) = (cx.div_euclid(s), cz.div_euclid(s), cx.rem_euclid(s), cz.rem_euclid(s));
            if ox >= placement.range() || oz >= placement.range() {
                continue;
            }
            options += 1;
            match regions.iter_mut().find(|r| r.0 == rx && r.1 == rz) {
                Some(region) => region.2.push((ox, oz)),
                None => regions.push((rx, rz, vec![(ox, oz)])),
            }
        }
        Clue { placement, regions, options }
    }

    /// Whether a start of this set is in one of the chunks, with these low 48 seed bits.
    pub fn holds(&self, seed: u64) -> bool {
        self.regions.iter().any(|(rx, rz, offsets)| {
            let mut random = Random::new(self.placement.region_seed(seed, *rx, *rz));
            let x = self.placement.spread(&mut random);
            offsets.iter().any(|o| o.0 == x) && {
                let z = self.placement.spread(&mut random);
                offsets.contains(&(x, z))
            }
        })
    }

    /// Whether the low bits of the seed allow this clue (only reads bits below 17 + lift_bits).
    fn low_holds(&self, low: u64) -> bool {
        let a = self.placement.lift_bits();
        if a == 0 {
            return true;
        }
        let mask = (1 << a) - 1;
        self.regions.iter().any(|(rx, rz, offsets)| {
            let mut random = Random::new(self.placement.region_seed(low, *rx, *rz));
            // next(31) & mask equals nextInt(n) & mask when 2^a divides n (barring a rare rejection).
            let (x, z) = (random.next(31) & mask, random.next(31) & mask);
            offsets.iter().any(|&(ox, oz)| ox & mask == x && oz & mask == z)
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
const HIGH_MASK: u64 = HIGH_BLOCKS - 1;

/// Low 20-bit values that every liftable clue allows.
pub fn search_low(clues: &[Clue]) -> Vec<u64> {
    (0..1u64 << LOW_BITS).filter(|&low| clues.iter().all(|c| c.low_holds(low))).collect()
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
    /// The clue whose high parts are enumerated per low part, when that beats scanning.
    generator: Option<usize>,
}

impl Search {
    pub fn new(clues: Vec<Clue>) -> Search {
        let lows = search_low(&clues);
        let generator = (0..clues.len())
            .filter(|&i| clues[i].enumerable())
            .min_by(|&a, &b| clues[a].enumerated().total_cmp(&clues[b].enumerated()))
            .filter(|&i| clues[i].enumerated() < HIGH_BLOCKS as f64 / 4.0);
        Search { clues, lows, generator }
    }

    /// Units for `search`: one per low part when enumerating, else blocks of high parts.
    pub fn units(&self) -> u64 {
        if self.generator.is_some() {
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
        let Some(g) = self.generator else {
            return search_high(&self.clues, &self.lows, start, end);
        };
        let order: Vec<&Clue> = by_strength(&self.clues).into_iter().filter(|c| !std::ptr::eq(*c, &self.clues[g])).collect();
        let mut found = Vec::new();
        for &low in &self.lows[start as usize..(end as usize).min(self.lows.len())] {
            self.clues[g].each_high(low, |high| {
                let seed = high << LOW_BITS | low;
                if order.iter().all(|c| c.holds(seed)) {
                    found.push(seed);
                }
            });
        }
        found
    }
}

impl Clue {
    /// Whether `each_high` works for this clue: a linear spread over a range with an odd factor.
    fn enumerable(&self) -> bool {
        let n = self.placement.range();
        !self.placement.triangular && n & (n - 1) != 0 && n.trailing_zeros() <= 3
    }

    /// High parts `each_high` yields per low part, about.
    fn enumerated(&self) -> f64 {
        let n = self.placement.range();
        let m = (n >> n.trailing_zeros()) as f64;
        self.options as f64 * HIGH_BLOCKS as f64 / (m * m)
    }

    /// Calls `f` with every high part (28 bits) that, with this low part, may put a start in one of
    /// the clue's chunks. Callers still check `holds`: a rare rejection in nextInt is not modelled.
    fn each_high(&self, low: u64, mut f: impl FnMut(u64)) {
        let p = &self.placement;
        let n = p.range() as u64;
        let a = n.trailing_zeros();
        let m = n >> a;
        let lift = (1u64 << a) - 1;
        let m_high = (MULT >> LOW_BITS) & HIGH_MASK;
        let mult_inv = MULT_INV & HIGH_MASK;
        for (rx, rz, offsets) in &self.regions {
            // Region seed = seed + k: the carry of low + k is a fixed part of the high bits.
            let t = (low.wrapping_add(p.region_seed(0, *rx, *rz) as u64)) & MASK;
            let (q, l) = (t >> LOW_BITS, t & LOW_MASK);
            // After the scramble the state is g·2^20 + l0 with g = (high + q) ^ m_high; one step
            // gives 2^20·w + c with w = g·MULT (mod 2^28), and the next 2^20·(MULT·w) + c2.
            let c = ((l ^ (MULT & LOW_MASK)).wrapping_mul(MULT).wrapping_add(ADD)) & MASK;
            let c2 = c.wrapping_mul(MULT).wrapping_add(ADD) & MASK;
            let (c1, c2) = (c >> 17, c2 >> 17);
            for &(ox, oz) in offsets {
                let (ox, oz) = (ox as u64, oz as u64);
                // next(31) = 8w + c1 (mod 2^31): its low a bits are fixed by the low part.
                if (c1 ^ ox) & lift != 0 || (c2 ^ oz) & lift != 0 {
                    continue;
                }
                linear::solutions(m, c1, ox, c2, oz, |w| {
                    let g = w.wrapping_mul(mult_inv) & HIGH_MASK;
                    f(((g ^ m_high).wrapping_sub(q)) & HIGH_MASK);
                });
            }
        }
    }
}

/// w in 0..2^28 with (8w + c1 mod 2^31) ≡ ox and (8·(MULT·w mod 2^28) + c2 mod 2^31) ≡ oz (mod m).
mod linear {
    use crate::java::MULT;

    const W: u64 = 1 << 28;
    const TOP: u64 = 1 << 31;

    pub fn solutions(m: u64, c1: u64, ox: u64, c2: u64, oz: u64, mut f: impl FnMut(u64)) {
        let inv8 = inverse(8 % m, m);
        let inv_w = inverse(W % m, m);
        // Below w0 the first value does not wrap past 2^31; at and above it, it does (same for v).
        let w0 = ((TOP - c1 + 7) / 8).min(W);
        let v0 = ((TOP - c2 + 7) / 8).min(W);
        let n = W * m;
        let step = (MULT as u128 * m as u128 % n as u128) as u64;
        for (wrap_w, w_lo, w_hi) in [(0, 0, w0), (1, w0, W)] {
            let alpha = residue(ox as i128 - c1 as i128 + wrap_w * TOP as i128, inv8, m);
            if w_hi <= w_lo {
                continue;
            }
            // w = alpha + m·k for k in k_lo..k_hi.
            let k_lo = (w_lo + m - 1 - alpha.min(w_lo + m - 1)) / m;
            let k_lo = if alpha + m * k_lo < w_lo { k_lo + 1 } else { k_lo };
            let k_hi = if w_hi > alpha { (w_hi - alpha + m - 1) / m } else { 0 };
            if k_hi <= k_lo {
                continue;
            }
            let base = (MULT as u128 * alpha as u128 % n as u128) as u64;
            for (wrap_v, v_lo, v_hi) in [(0, 0, v0), (1, v0, W)] {
                if v_hi <= v_lo {
                    continue;
                }
                let beta = residue(oz as i128 - c2 as i128 + wrap_v * TOP as i128, inv8, m);
                // MULT·w = v + 2^28·j with j ≡ (MULT·alpha - beta) / 2^28 (mod m) exactly when v ≡ beta.
                let gamma = residue(base as i128 - beta as i128, inv_w, m);
                let (lo, hi) = (gamma * W + v_lo, gamma * W + v_hi);
                let start = ((base as u128 + step as u128 * k_lo as u128) % n as u128) as u64;
                each_in_range(start, step, n, lo, hi, k_hi - k_lo, |k| f(alpha + m * (k_lo + k)));
            }
        }
    }

    /// (x · inv) mod m for a signed x.
    fn residue(x: i128, inv: u64, m: u64) -> u64 {
        (x.rem_euclid(m as i128) as u128 * inv as u128 % m as u128) as u64
    }

    fn inverse(a: u64, m: u64) -> u64 {
        (1..m).find(|&x| a * x % m == 1).unwrap_or(0)
    }

    /// Every k in 0..count with (start + step·k) mod n in lo..hi. By the three-gap theorem the next
    /// hit after one at value x is k + a, k + b or k + a + b, so each step after the first is O(1).
    pub fn each_in_range(start: u64, step: u64, n: u64, lo: u64, hi: u64, count: u64, mut f: impl FnMut(u64)) {
        let len = hi - lo;
        let Some(mut k) = first(start, step, n, lo, hi) else { return };
        if len < 2 {
            // Too narrow for the gaps below; hits are rare, so find each one afresh.
            while k < count {
                f(k);
                let at = ((start as u128 + step as u128 * (k + 1) as u128) % n as u128) as u64;
                let Some(d) = first(at, step, n, lo, hi) else { return };
                k += 1 + d;
            }
            return;
        }
        // a: first k > 0 moving the value up by less than len, b: down by less than len. The period
        // (back to the same value) counts as both, when it comes first.
        let period = n / gcd(step % n, n);
        let shift = |k: u64| (step as u128 * k as u128 % n as u128) as u64;
        let a = min_multiple(step, n, 1, len - 1).filter(|&a| a < period).unwrap_or(period);
        let b = min_multiple(step, n, n - len + 1, n - 1).filter(|&b| b < period).unwrap_or(period);
        let up = shift(a) as i64;
        let down = if b == period { 0 } else { (n - shift(b)) as i64 };
        let mut moves = [(a, up), (b, -down), (a + b, up - down)];
        moves.sort();
        let mut x = (((shift(k) + start) % n) as i64 - lo as i64).rem_euclid(n as i64);
        while k < count {
            f(k);
            let Some(&(dk, dx)) = moves.iter().find(|(_, dx)| (0..len as i64).contains(&(x + dx))) else { return };
            k += dk;
            x += dx;
        }
    }

    fn gcd(a: u64, b: u64) -> u64 {
        if b == 0 { a } else { gcd(b, a % b) }
    }

    /// Smallest d ≥ 0 with (at + step·d) mod n in lo..hi.
    fn first(at: u64, step: u64, n: u64, lo: u64, hi: u64) -> Option<u64> {
        if (lo..hi).contains(&at) {
            return Some(0);
        }
        // Shift so the target is (step·d) mod n in an interval, which may wrap around n.
        let l = (lo + n - at) % n;
        let r = (hi - 1 + n - at) % n;
        if l <= r {
            min_multiple(step, n, l, r)
        } else {
            [min_multiple(step, n, l, n - 1), min_multiple(step, n, 0, r)].into_iter().flatten().min()
        }
    }

    /// Smallest x ≥ 0 with l ≤ (a·x) mod m ≤ r, for 0 ≤ l ≤ r < m (Euclid-like recursion).
    fn min_multiple(a: u64, m: u64, l: u64, r: u64) -> Option<u64> {
        if l == 0 {
            return Some(0);
        }
        let a = a % m;
        if a == 0 {
            return None;
        }
        let k = l.div_ceil(a);
        if a as u128 * k as u128 <= r as u128 {
            return Some(k);
        }
        let y = min_multiple(m % a, a, (a - r % a) % a, (a - l % a) % a)?;
        Some(((m as u128 * y as u128 + l as u128).div_ceil(a as u128)) as u64)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn each_in_range_matches_a_scan() {
            let mut cases = vec![(5, 7, 100, 10, 20), (99, 37, 1000, 990, 1000), (0, 13 * 5, 13 * 64, 3, 9), (3, 11, 50, 7, 8)];
            let mut r = crate::java::Random::new(42);
            for _ in 0..300 {
                let n = 2 + r.next_int(5000) as u64;
                let lo = r.next_int(n as i32) as u64;
                let hi = lo + 1 + r.next_int((n - lo) as i32) as u64;
                cases.push((r.next_int(n as i32) as u64, r.next_int(n as i32) as u64, n, lo, hi));
            }
            for (start, step, n, lo, hi) in cases {
                let mut fast = Vec::new();
                each_in_range(start, step, n, lo, hi, 500, |k| fast.push(k));
                let slow: Vec<u64> = (0..500).filter(|k| (lo..hi).contains(&((start + step * k) % n))).collect();
                assert_eq!(fast, slow, "{start} {step} {n} {lo} {hi}");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// For one low part, the enumerated high parts are exactly those a full scan of all 2^28 finds.
    #[test]
    fn each_high_matches_a_full_scan() {
        let seed = 765_906_787_396_911_863u64 & MASK;
        let low = seed & LOW_MASK;
        for set in ["ruined_portal", "village", "desert_pyramid", "shipwreck"] {
            let p = placement(set).unwrap();
            let (cx, cz) = p.chunk(seed, 3, -2);
            let clue = Clue::new(p, &[(cx, cz), (cx + 1, cz)]);
            let mut fast = Vec::new();
            clue.each_high(low, |high| {
                if clue.holds(high << LOW_BITS | low) {
                    fast.push(high);
                }
            });
            fast.sort();
            let slow: Vec<u64> = (0..HIGH_BLOCKS).filter(|&h| clue.holds(h << LOW_BITS | low)).collect();
            assert_eq!(fast, slow, "{set}");
            assert!(fast.contains(&(seed >> LOW_BITS)), "{set}");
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
        let lows = search_low(&clues);
        assert!(lows.contains(&(seed & ((1 << LOW_BITS) - 1))));
        let high = seed >> LOW_BITS;
        assert!(search_high(&clues, &lows, high, high + 1).contains(&seed));
    }
}
