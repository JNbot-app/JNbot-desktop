//! java.util.Random (Minecraft's LegacyRandomSource) and the hashes the game feeds into it.

pub const MULT: u64 = 0x5DEE_CE66D;
pub const ADD: u64 = 0xB;
pub const MASK: u64 = (1 << 48) - 1;
/// MULT⁻¹ mod 2⁴⁸, for stepping the generator backwards.
pub const MULT_INV: u64 = inverse(MULT);

const fn inverse(a: u64) -> u64 {
    // Newton's iteration doubles the correct low bits each step.
    let mut x = a;
    let mut i = 0;
    while i < 6 {
        x = x.wrapping_mul(2u64.wrapping_sub(a.wrapping_mul(x)));
        i += 1;
    }
    x & MASK
}

#[inline]
pub fn step(state: u64) -> u64 {
    state.wrapping_mul(MULT).wrapping_add(ADD) & MASK
}

#[inline]
pub fn step_back(state: u64) -> u64 {
    state.wrapping_sub(ADD).wrapping_mul(MULT_INV) & MASK
}

/// The internal state `new Random(seed)` starts from.
#[inline]
pub fn scramble(seed: u64) -> u64 {
    (seed ^ MULT) & MASK
}

#[derive(Clone)]
pub struct Random {
    pub state: u64,
}

impl Random {
    pub fn new(seed: i64) -> Self {
        Random { state: scramble(seed as u64) }
    }

    #[inline]
    pub fn next(&mut self, bits: u32) -> i32 {
        self.state = step(self.state);
        (self.state >> (48 - bits)) as u32 as i32
    }

    pub fn next_int(&mut self, bound: i32) -> i32 {
        if bound & bound.wrapping_neg() == bound {
            return ((bound as i64 * self.next(31) as i64) >> 31) as i32;
        }
        loop {
            let bits = self.next(31);
            let value = bits % bound;
            if bits.wrapping_sub(value).wrapping_add(bound - 1) >= 0 {
                return value;
            }
        }
    }

    pub fn next_long(&mut self) -> i64 {
        ((self.next(32) as i64) << 32).wrapping_add(self.next(32) as i64)
    }
}

/// Every seed (low 48 bits) whose `new Random(seed).nextLong()` has these low 48 bits.
pub fn seeds_for_long(low48: u64) -> Vec<u64> {
    let low48 = low48 & MASK;
    let mut found = Vec::new();
    let b = low48 as u32 as i32;
    for low in 0..1u64 << 16 {
        let second = ((low48 & 0xFFFF_FFFF) << 16) | low;
        let first = step_back(second);
        let a = (first >> 16) as u32 as i32;
        let long = ((a as i64) << 32).wrapping_add(b as i64);
        if long as u64 & MASK == low48 {
            found.push(step_back(first) ^ MULT);
        }
    }
    found
}

/// String.hashCode, sign-extended the way Minecraft xors it into a long.
pub fn string_hash(text: &str) -> i64 {
    text.encode_utf16().fold(0i32, |h, c| h.wrapping_mul(31).wrapping_add(c as i32)) as i64
}

/// Mth.getSeed: the per-block seed used by positional randoms (1.13+).
#[inline]
pub fn position_seed(x: i32, y: i32, z: i32) -> i64 {
    let mut l = (x.wrapping_mul(3_129_871) as i64) ^ (z as i64).wrapping_mul(116_129_781) ^ y as i64;
    l = l.wrapping_mul(l).wrapping_mul(42_317_861).wrapping_add(l.wrapping_mul(11));
    l >> 16
}

/// What the server sends as hashedSeed: the first 8 bytes of SHA-256 over the seed (both little-endian).
pub fn hashed_seed(seed: i64) -> i64 {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(seed.to_le_bytes());
    i64::from_le_bytes(digest[..8].try_into().unwrap())
}

/// The full seeds whose low 48 bits are `low48` and whose hash matches.
pub fn seeds_matching_hash(low48: u64, hashed: i64) -> Vec<i64> {
    (0..1u64 << 16)
        .map(|high| ((high << 48) | (low48 & MASK)) as i64)
        .filter(|&seed| hashed_seed(seed) == hashed)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inverse_steps_back() {
        assert_eq!(MULT.wrapping_mul(MULT_INV) & MASK, 1);
        assert_eq!(step_back(step(123_456_789)), 123_456_789);
    }

    #[test]
    fn matches_java_random() {
        // new Random(42): nextInt() = -1170105035, nextInt(10) = 3 (after), nextLong from a fresh Random(42) = -5025562857975149833.
        let mut r = Random::new(42);
        assert_eq!(r.next(32), -1_170_105_035);
        assert_eq!(Random::new(42).next_long(), -5_025_562_857_975_149_833);
        let mut r = Random::new(42);
        assert_eq!(r.next_int(10), 0);
        assert_eq!(r.next_int(10), 3);
    }

    #[test]
    fn reverses_next_long() {
        for seed in [0i64, 42, -7, 765_906_787_396_911_863] {
            let long = Random::new(seed).next_long();
            assert!(seeds_for_long(long as u64).contains(&(seed as u64 & MASK)));
        }
    }
}
