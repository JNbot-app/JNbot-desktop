//! Nether bedrock (1.18+). The nether uses the legacy random, so each floor (y 1-4) and roof
//! (y 123-126) block is decided by `new Random(getSeed(x, y, z) ^ P).nextFloat() < chance(y)`,
//! where P comes from the world seed:
//!
//!   R = new Random(worldSeed).nextLong()
//!   P = new Random("minecraft:bedrock_floor".hashCode() ^ R).nextLong()   (roof: "bedrock_roof")
//!
//! Only the low 48 bits of P matter. The search walks those bits from the top: with the low `j`
//! bits unknown, the block's float can only fall in a known window, and a window that misses
//! what was seen rules out all 2^j values at once.

use crate::java::{position_seed, scramble, seeds_for_long, step, string_hash, Random, MASK, MULT};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Surface {
    Floor,
    Roof,
}

impl Surface {
    pub fn hash(self) -> i64 {
        string_hash(match self {
            Surface::Floor => "minecraft:bedrock_floor",
            Surface::Roof => "minecraft:bedrock_roof",
        })
    }
}

/// One seen block, as a constraint on the 24-bit float `f = next(24)`: `lo <= f < hi`.
#[derive(Clone, Copy, Debug)]
pub struct Check {
    pub surface: Surface,
    seed: u64,
    lo: u32,
    hi: u32,
}

const FLOAT_STEPS: u32 = 1 << 24;

/// Mth.map(y, trueAt, falseAt, 1, 0) and the float count below it, exactly as the game compares.
fn threshold(y: i32, true_at: i32, false_at: i32) -> u32 {
    let delta = (y - true_at) as f64 / (false_at - true_at) as f64;
    let chance = 1.0 + delta * (0.0 - 1.0);
    // The first float count f with f / 2^24 >= chance (f / 2^24 is exact, so ceil is too).
    (chance * FLOAT_STEPS as f64).ceil().clamp(0.0, FLOAT_STEPS as f64) as u32
}

impl Check {
    /// None for y levels that carry no information (always or never bedrock).
    pub fn new(x: i32, y: i32, z: i32, bedrock: bool) -> Option<Check> {
        let (surface, below) = match y {
            1..=4 => (Surface::Floor, threshold(y, 0, 5)),
            123..=126 => (Surface::Roof, threshold(y, 122, 127)),
            _ => return None,
        };
        // Floor: bedrock when f < below. Roof: bedrock when the gradient is false, f >= below.
        let low_side = bedrock == (surface == Surface::Floor);
        let (lo, hi) = if low_side { (0, below) } else { (below, FLOAT_STEPS) };
        Some(Check { surface, seed: position_seed(x, y, z) as u64 & MASK, lo, hi })
    }

    fn width(&self) -> u32 {
        self.hi - self.lo
    }

    #[inline]
    pub fn holds(&self, key: u64) -> bool {
        let f = (step((self.seed ^ key) & MASK) >> 24) as u32;
        f >= self.lo && f < self.hi
    }

    /// Whether some key with these top bits (low `unknown` bits free) can satisfy the check.
    #[inline]
    fn possible(&self, key: u64, unknown: u32) -> bool {
        let low = (1u64 << unknown) - 1;
        let start = step((self.seed ^ key) & MASK & !low);
        let spread = low * MULT;
        if spread >= MASK {
            return true;
        }
        let first = (start >> 24) as u32;
        let end = start + spread;
        if end > MASK {
            // The window wraps past the top: it covers [first, 2^24) and [0, last].
            let last = ((end & MASK) >> 24) as u32;
            return self.hi > first || self.lo <= last;
        }
        let last = (end >> 24) as u32;
        first < self.hi && last >= self.lo
    }
}

/// The key the search is over: (P ^ MULT) & MASK, so that a block's state is `seed ^ key`.
fn key_of(p: i64) -> u64 {
    scramble(p as u64)
}

/// P for a surface from the world seed.
pub fn surface_seed(world: i64, surface: Surface) -> i64 {
    let r = Random::new(world).next_long();
    Random::new(surface.hash() ^ r).next_long()
}

/// Bits searched one by one at the bottom of the tree (tree mode).
const TREE_BITS: u32 = 12;
/// Checks used to steer the tree; candidates are then tested against every check.
const STEERING: usize = 64;
/// Largest group width (group mode keeps a table of 2^bits entries).
const MAX_GROUP_BITS: u32 = 18;

/// How the 48-bit key is searched.
enum Mode {
    /// Fix the top 36 bits, then walk the low 12 bit by bit while windows still fit.
    Tree { steer: Vec<Check> },
    /// Blocks whose position seeds share their low `bits` bits share the unknown low part `x` of
    /// their state, and their float is `(A + x·MULT) mod 2^48`: each block allows one arc of
    /// `x·MULT`, so for every top part the group's arcs are intersected and only `x` values in
    /// what is left are tried (looked up in a table of `x·MULT` sorted by value).
    Group { bits: u32, low: u64, group: Vec<Check>, table: Vec<(u64, u32)> },
}

pub struct Search {
    mode: Mode,
    surface: Surface,
    /// The searched surface's checks, most telling first.
    verify: Vec<Check>,
    checks: Vec<Check>,
}

impl Search {
    /// Searches the surface with the most information; the other one confirms candidates.
    pub fn new(checks: Vec<Check>) -> Search {
        let info = |s: Surface| checks.iter().filter(|c| c.surface == s).map(|c| bits(c.width())).sum::<f64>();
        let surface = if info(Surface::Floor) >= info(Surface::Roof) { Surface::Floor } else { Surface::Roof };
        let mut verify: Vec<Check> = checks.iter().copied().filter(|c| c.surface == surface).collect();
        verify.sort_by_key(|c| c.width());
        let mode = Self::group_mode(&verify).unwrap_or_else(|| Mode::Tree { steer: verify[..verify.len().min(STEERING)].to_vec() });
        Search { mode, surface, verify, checks }
    }

    /// The cheapest group width, if grouping beats the tree. Work is roughly one arc test per top
    /// part plus one full check per candidate pair left after the group's arcs.
    fn group_mode(verify: &[Check]) -> Option<Mode> {
        let tree_cost = (1u64 << (48 - TREE_BITS)) as f64 * 3.0;
        let mut best: Option<(f64, u32, u64)> = None;
        for width in 8..=MAX_GROUP_BITS {
            let mask = (1u64 << width) - 1;
            let mut info = std::collections::HashMap::<u64, f64>::new();
            for c in verify {
                *info.entry(c.seed & mask).or_default() += bits(c.width());
            }
            let (&low, &group_bits) = info.iter().max_by(|a, b| a.1.total_cmp(b.1))?;
            let cost = (1u64 << (48 - width)) as f64 * 4.0 + 2f64.powf(48.0 - group_bits) * 2.0;
            if cost < best.map_or(tree_cost, |b| b.0) {
                best = Some((cost, width, low));
            }
        }
        let (_, width, low) = best?;
        let mut group: Vec<Check> = verify.iter().copied().filter(|c| c.seed & ((1 << width) - 1) == low).collect();
        group.sort_by_key(|c| c.width());
        let mut table: Vec<(u64, u32)> = (0..1u32 << width).map(|x| ((x as u64).wrapping_mul(MULT) & MASK, x)).collect();
        table.sort_unstable();
        Some(Mode::Group { bits: width, low, group, table })
    }

    /// Search units; ranges given to `search` are in these.
    pub fn units(&self) -> u64 {
        match &self.mode {
            Mode::Tree { .. } => 1 << (48 - TREE_BITS),
            Mode::Group { bits, .. } => 1 << (48 - bits),
        }
    }

    /// The unit that holds a key of the searched surface (for tests).
    pub fn unit_of(&self, key: u64) -> u64 {
        match &self.mode {
            Mode::Tree { .. } => key >> TREE_BITS,
            Mode::Group { bits, .. } => key >> bits,
        }
    }

    /// The surface whose key is searched.
    pub fn surface(&self) -> Surface {
        self.surface
    }

    /// Information in the checks of the searched surface, in bits; under ~50 gives many seeds.
    pub fn bits(&self) -> f64 {
        self.verify.iter().map(|c| bits(c.width())).sum()
    }

    /// World seeds (low 48 bits) found in units `start..end`.
    pub fn search(&self, start: u64, end: u64) -> Vec<u64> {
        let mut keys = Vec::new();
        let end = end.min(self.units());
        match &self.mode {
            Mode::Tree { steer } => {
                for prefix in start..end {
                    descend(steer, prefix << TREE_BITS, TREE_BITS, &mut keys);
                }
            }
            Mode::Group { bits, low, group, table } => {
                for top in start..end {
                    if let Some(arcs) = group_arcs(group, top, *bits) {
                        for &(from, length) in arcs.iter() {
                            // Many keys pass the group; test each right away instead of keeping it.
                            for x in values_in(table, from, length) {
                                let key = top << bits | (x as u64 ^ low);
                                if self.verify.iter().all(|c| c.holds(key)) {
                                    keys.push(key);
                                }
                            }
                        }
                    }
                }
            }
        }
        keys.into_iter().flat_map(|key| self.world_seeds(key)).collect()
    }

    /// From a surface key back to world seeds that explain every check.
    fn world_seeds(&self, key: u64) -> Vec<u64> {
        let hash = self.surface.hash() as u64;
        let mut worlds = Vec::new();
        if !self.verify.iter().all(|c| c.holds(key)) {
            return worlds;
        }
        for mixed in seeds_for_long(key ^ MULT) {
            for world in seeds_for_long((mixed ^ hash) & MASK) {
                let keys = [Surface::Floor, Surface::Roof].map(|s| key_of(surface_seed(world as i64, s)));
                if self.checks.iter().all(|c| c.holds(keys[(c.surface == Surface::Roof) as usize])) && !worlds.contains(&world) {
                    worlds.push(world);
                }
            }
        }
        worlds
    }
}

fn descend(steer: &[Check], key: u64, unknown: u32, out: &mut Vec<u64>) {
    if !steer.iter().all(|c| c.possible(key, unknown)) {
        return;
    }
    if unknown == 0 {
        out.push(key);
        return;
    }
    descend(steer, key, unknown - 1, out);
    descend(steer, key | 1 << (unknown - 1), unknown - 1, out);
}

const CIRCLE: u64 = 1 << 48;

/// A few arcs (start, length) on the circle of 48-bit values.
#[derive(Clone, Copy)]
struct Arcs {
    count: usize,
    arcs: [(u64, u64); 4],
}

impl Arcs {
    fn iter(&self) -> impl Iterator<Item = &(u64, u64)> {
        self.arcs[..self.count].iter()
    }

    /// Keeps the parts inside (from, length). Too many pieces merge into a covering arc, which is
    /// still correct because every candidate is checked in full later.
    fn intersect(&mut self, from: u64, length: u64) {
        let mut out = Arcs { count: 0, arcs: [(0, 0); 4] };
        for &(start, len) in self.iter() {
            // Work relative to this piece: it is [0, len), the new arc is [d, d + length).
            let d = from.wrapping_sub(start) & MASK;
            let mut add = |a: u64, b: u64| {
                if b > a {
                    if out.count == out.arcs.len() {
                        let (s0, _) = out.arcs[0];
                        out.arcs[0] = (s0, (start + b).wrapping_sub(s0) & MASK);
                        out.count = 1;
                    } else {
                        out.arcs[out.count] = ((start + a) & MASK, b - a);
                        out.count += 1;
                    }
                }
            };
            if d < len {
                add(d, len.min(d + length));
            }
            if d + length > CIRCLE {
                add(0, len.min(d + length - CIRCLE));
            }
        }
        *self = out;
    }
}

/// The arc of `x·MULT` one check allows for this top part.
#[inline]
fn arc(c: &Check, top: u64, bits: u32) -> (u64, u64) {
    let base = step(((c.seed >> bits) ^ top) << bits);
    (((c.lo as u64) << 24).wrapping_sub(base) & MASK, ((c.hi - c.lo) as u64) << 24)
}

/// The arcs of `x·MULT` that satisfy every check in the group for this top part, if any.
/// Most top parts fail within a few checks, so the running intersection is kept as one arc
/// until a check splits it.
#[inline]
fn group_arcs(group: &[Check], top: u64, bits: u32) -> Option<Arcs> {
    let (mut start, mut len) = arc(&group[0], top, bits);
    for (i, c) in group.iter().enumerate().skip(1) {
        let (from, length) = arc(c, top, bits);
        let d = from.wrapping_sub(start) & MASK;
        let wraps = d + length > CIRCLE;
        if d < len {
            if wraps && d + length - CIRCLE > 0 {
                // Both ends of the new arc cut this one: continue with the general case.
                let mut arcs = Arcs { count: 1, arcs: [(start, len), (0, 0), (0, 0), (0, 0)] };
                for c in &group[i..] {
                    let (from, length) = arc(c, top, bits);
                    arcs.intersect(from, length);
                    if arcs.count == 0 {
                        return None;
                    }
                }
                return Some(arcs);
            }
            start = (start + d) & MASK;
            len = (len - d).min(length);
        } else if wraps && d + length - CIRCLE > 0 {
            len = len.min(d + length - CIRCLE);
        } else {
            return None;
        }
    }
    Some(Arcs { count: 1, arcs: [(start, len), (0, 0), (0, 0), (0, 0)] })
}

/// x values whose x·MULT lies in the arc.
fn values_in(table: &[(u64, u32)], from: u64, length: u64) -> impl Iterator<Item = u32> + '_ {
    let range = |a: u64, b: u64| {
        let i = table.partition_point(|e| e.0 < a);
        let j = table.partition_point(|e| e.0 < b);
        table[i..j].iter().map(|e| e.1)
    };
    let end = from + length;
    let (first, second) = if end <= CIRCLE { ((from, end), (0, 0)) } else { ((from, CIRCLE), (0, end - CIRCLE)) };
    range(first.0, first.1).chain(range(second.0, second.1))
}

fn bits(width: u32) -> f64 {
    -(width as f64 / FLOAT_STEPS as f64).log2()
}

#[cfg(test)]
mod tests {
    use super::*;

    const WORLD: i64 = 765_906_787_396_911_863;

    #[test]
    fn surface_seeds_match_the_known_values() {
        // From 19MisterX98/Nether_Bedrock_Cracker's tests.
        assert_eq!(surface_seed(WORLD, Surface::Roof) as u64 & MASK, 191_924_403_737_289);
        assert_eq!(surface_seed(WORLD, Surface::Floor) as u64 & MASK, 18_240_473_916_414);
    }

    #[test]
    fn thresholds_are_exact() {
        assert_eq!(threshold(1, 0, 5), 13_421_773); // 0.8 · 2^24 = 13421772.8
        assert_eq!(threshold(4, 0, 5), 3_355_444);
    }
}
