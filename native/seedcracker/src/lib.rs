//! Finds a Minecraft Java world seed from what a bot sees. Searches run in ranges so the caller can
//! spread them over workers, show progress and stop early.

pub mod bedrock;
pub mod biome_table;
pub mod biomes;
pub mod java;
pub mod overworld;
pub mod structures;

#[cfg(target_arch = "wasm32")]
mod wasm {
    use crate::{bedrock, biomes, java, overworld, structures};
    use wasm_bindgen::prelude::*;

    /// A nether bedrock search, built once per worker.
    #[wasm_bindgen]
    pub struct BedrockSearch(bedrock::Search);

    #[wasm_bindgen]
    impl BedrockSearch {
        /// Blocks as flat (x, y, z, isBedrock) quads; other y levels are ignored.
        #[wasm_bindgen(constructor)]
        pub fn new(blocks: &[i32]) -> BedrockSearch {
            let checks = blocks.chunks_exact(4).filter_map(|b| bedrock::Check::new(b[0], b[1], b[2], b[3] != 0)).collect();
            BedrockSearch(bedrock::Search::new(checks))
        }

        /// Search units; give `search` ranges within 0..units.
        pub fn units(&self) -> f64 {
            self.0.units() as f64
        }

        /// Information in the searched surface, in bits.
        pub fn bits(&self) -> f64 {
            self.0.bits()
        }

        /// World seeds (low 48 bits) whose bedrock matches, from units start..end.
        pub fn search(&self, start: f64, end: f64) -> Vec<u64> {
            self.0.search(start as u64, end as u64)
        }
    }

    /// (spacing, separation, salt, triangular) per clue, as the version places that set;
    /// `chunks` holds (count, x0, z0, x1, z1, …) for each clue in order.
    fn clues(placements: &[i32], chunks: &[i32]) -> Vec<structures::Clue> {
        let mut at = 0;
        let mut clues = Vec::new();
        for p in placements.chunks_exact(4) {
            let count = chunks[at] as usize;
            let list: Vec<(i32, i32)> = chunks[at + 1..at + 1 + 2 * count].chunks_exact(2).map(|c| (c[0], c[1])).collect();
            at += 1 + 2 * count;
            let placement = structures::Placement { spacing: p[0], separation: p[1], salt: p[2], triangular: p[3] != 0 };
            clues.push(structures::Clue::new(placement, &list));
        }
        clues
    }

    /// A structure search, built once per worker.
    #[wasm_bindgen]
    pub struct StructureSearch(structures::Search);

    /// Every structure the bot saw, to score what a search over some of them found.
    #[wasm_bindgen]
    pub struct Clues(Vec<structures::Clue>);

    #[wasm_bindgen]
    impl Clues {
        /// Same layout as StructureSearch.
        #[wasm_bindgen(constructor)]
        pub fn new(placements: &[i32], chunks: &[i32]) -> Clues {
            Clues(clues(placements, chunks))
        }

        /// How many of the structures these low 48 seed bits explain.
        pub fn hits(&self, low48: u64) -> u32 {
            self.0.iter().filter(|c| c.holds(low48)).count() as u32
        }

        /// Information in the structures these low 48 seed bits explain, in bits.
        pub fn explained(&self, low48: u64) -> f64 {
            self.0.iter().filter(|c| c.holds(low48)).map(|c| c.bits()).sum()
        }
    }

    #[wasm_bindgen]
    impl StructureSearch {
        #[wasm_bindgen(constructor)]
        pub fn new(placements: &[i32], chunks: &[i32]) -> StructureSearch {
            StructureSearch(structures::Search::new(clues(placements, chunks)))
        }

        pub fn units(&self) -> f64 {
            self.0.units() as f64
        }

        pub fn bits(&self) -> f64 {
            self.0.bits()
        }

        /// Low 20-bit parts left after the liftable clues.
        #[wasm_bindgen(js_name = lowCount)]
        pub fn low_count(&self) -> f64 {
            self.0.low_count() as f64
        }

        /// The low 20-bit parts left, for the GPU search.
        pub fn lows(&self) -> Vec<u32> {
            self.0.lows().iter().map(|&low| low as u32).collect()
        }

        pub fn search(&self, start: f64, end: f64) -> Vec<u64> {
            self.0.search(start as u64, end as u64)
        }
    }

    /// Full seeds with these low 48 bits whose overworld bedrock floor matches: blocks as flat
    /// (x, y, z, isBedrock) quads, other y levels ignored.
    #[wasm_bindgen(js_name = matchOverworldBedrock)]
    pub fn match_overworld_bedrock(low48: u64, blocks: &[i32]) -> Vec<i64> {
        let checks: Vec<_> = blocks.chunks_exact(4).filter_map(|b| overworld::Check::new(b[0], b[1], b[2], b[3] != 0)).collect();
        overworld::seeds_matching(low48, &checks)
    }

    /// Overworld biomes (1.18+) seen high above the terrain, built once per worker.
    #[wasm_bindgen]
    pub struct BiomeCheck(biomes::Check);

    #[wasm_bindgen]
    impl BiomeCheck {
        /// Quarts as flat (qx, qz) pairs and the biome seen at each, comma separated; biomes the
        /// vanilla overworld does not have are left out.
        #[wasm_bindgen(constructor)]
        pub fn new(quarts: &[i32], names: &str) -> BiomeCheck {
            let samples = quarts
                .chunks_exact(2)
                .zip(names.split(','))
                .filter_map(|(q, name)| Some(biomes::Sample { qx: q[0], qz: q[1], biome: biomes::biome_index(name)? }))
                .collect();
            BiomeCheck(biomes::Check::new(samples))
        }

        /// Full seeds with these low 48 bits whose biomes match (empty when too many do).
        pub fn seeds(&self, low48: u64) -> Vec<i64> {
            self.0.seeds(low48)
        }

        /// Exact verification of GPU-filtered candidate top 16-bit values for this low 48-bit seed.
        pub fn verify(&self, low48: u64, highs: &[u32]) -> Vec<i64> {
            self.0.verify(low48, highs)
        }

        /// Precomputed unshifted biome pre-filter stages for the WebGPU compute kernel.
        #[wasm_bindgen(js_name = gpuPlan)]
        pub fn gpu_plan(&self) -> Vec<u32> {
            self.0.gpu_plan()
        }
    }

    /// Full seeds with these low 48 bits whose hash is the one the server sent.
    #[wasm_bindgen(js_name = matchHashedSeed)]
    pub fn match_hashed_seed(low48: u64, hashed: i64) -> Vec<i64> {
        java::seeds_matching_hash(low48, hashed)
    }
}
