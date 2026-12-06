//! Ground truth from real worlds, captured by the JNbot mod's client game test
//! (minecraft-mods/jnbot-fabric/src/gametest/java/com/jnbot/gametest/SeedCaptureTest.java).

use seedcracker::bedrock::{surface_seed, Check, Search, Surface};
use seedcracker::java::{hashed_seed, scramble, seeds_matching_hash, MASK};
use seedcracker::structures::{self, placement, Clue};
use serde_json::Value;
use std::fs;

struct Fixture {
    name: String,
    seed: i64,
    hashed: i64,
    checks: Vec<Check>,
    structures: Vec<(String, i32, i32)>,
}

fn fixtures() -> Vec<Fixture> {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/real");
    let mut list: Vec<Fixture> = fs::read_dir(dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .map(|e| {
            let json: Value = serde_json::from_str(&fs::read_to_string(e.path()).unwrap()).unwrap();
            let nether = &json["nether"];
            let (x0, z0) = (nether["x"].as_i64().unwrap() as i32, nether["z"].as_i64().unwrap() as i32);
            let mut checks = Vec::new();
            for (y, rows) in nether["layers"].as_object().unwrap() {
                let y: i32 = y.parse().unwrap();
                for (dz, row) in rows.as_array().unwrap().iter().enumerate() {
                    for (i, digit) in row.as_str().unwrap().chars().enumerate() {
                        let digit = digit.to_digit(16).unwrap();
                        for bit in 0..4 {
                            let dx = (i * 4 + bit) as i32;
                            checks.extend(Check::new(x0 + dx, y, z0 + dz as i32, digit & (8 >> bit) != 0));
                        }
                    }
                }
            }
            let structures = json["structures"]
                .as_array()
                .unwrap()
                .iter()
                .map(|s| (set_of(s["type"].as_str().unwrap()), s["chunkX"].as_i64().unwrap() as i32, s["chunkZ"].as_i64().unwrap() as i32))
                .collect();
            Fixture {
                name: e.file_name().to_string_lossy().into_owned(),
                seed: json["seed"].as_str().unwrap().parse().unwrap(),
                hashed: json["hashedSeed"].as_str().unwrap().parse().unwrap(),
                checks,
                structures,
            }
        })
        .collect();
    list.sort_by(|a, b| a.name.cmp(&b.name));
    assert!(!list.is_empty(), "run the mod's client game test to capture fixtures");
    list
}

/// The structure set a structure type belongs to.
fn set_of(kind: &str) -> String {
    let kind = kind.trim_start_matches("minecraft:");
    let set = match kind {
        k if k.starts_with("village_") => "village",
        k if k.starts_with("ocean_ruin_") => "ocean_ruin",
        k if k.starts_with("shipwreck") => "shipwreck",
        k if k.starts_with("ruined_portal") => "ruined_portal",
        "jungle_pyramid" => "jungle_temple",
        k => k,
    };
    set.to_string()
}

#[test]
fn hashed_seed_matches_the_server() {
    for f in fixtures() {
        assert_eq!(hashed_seed(f.seed), f.hashed, "{}", f.name);
        assert_eq!(seeds_matching_hash(f.seed as u64 & MASK, f.hashed), vec![f.seed], "{}", f.name);
    }
}

#[test]
fn every_bedrock_block_matches_the_generator() {
    for f in fixtures() {
        let keys = [Surface::Floor, Surface::Roof].map(|s| scramble(surface_seed(f.seed, s) as u64));
        let wrong = f.checks.iter().filter(|c| !c.holds(keys[(c.surface == Surface::Roof) as usize])).count();
        assert_eq!(wrong, 0, "{}: {wrong} of {} blocks disagree", f.name, f.checks.len());
    }
}

#[test]
fn bedrock_finds_the_seed_near_its_key() {
    for f in fixtures().iter().filter(|f| f.name.starts_with("1.21.11")) {
        // A bot rarely sees one surface whole: try each one alone, and both.
        for surfaces in [&[Surface::Floor][..], &[Surface::Roof], &[Surface::Floor, Surface::Roof]] {
            let checks: Vec<Check> = f.checks.iter().copied().filter(|c| surfaces.contains(&c.surface)).collect();
            let search = Search::new(checks);
            let key = scramble(surface_seed(f.seed, search.surface()) as u64);
            let unit = search.unit_of(key);
            let found = search.search(unit.saturating_sub(300), unit + 300);
            // One surface can fit a few seed bases; the hashed seed the server sends settles it.
            let seeds: Vec<i64> = found.iter().flat_map(|&low| seeds_matching_hash(low, f.hashed)).collect();
            assert_eq!(seeds, vec![f.seed], "{} {surfaces:?}: {found:?}", f.name);
        }
    }
}

#[test]
fn structures_are_where_the_placement_says() {
    for f in fixtures() {
        for (set, cx, cz) in &f.structures {
            let Some(p) = placement(set) else { continue };
            let (rx, rz) = (cx.div_euclid(p.spacing), cz.div_euclid(p.spacing));
            assert_eq!(p.chunk(f.seed as u64 & MASK, rx, rz), (*cx, *cz), "{}: {set}", f.name);
        }
    }
}

#[test]
fn structures_find_the_seed() {
    for f in fixtures().iter().filter(|f| f.name.starts_with("1.21.11")) {
        let clues: Vec<Clue> = f
            .structures
            .iter()
            .filter_map(|(set, cx, cz)| placement(set).map(|p| Clue::new(p, &[(*cx, *cz)])))
            .collect();
        let search = structures::Search::new(clues);
        let found = search.search(0, search.units());
        assert_eq!(found, vec![f.seed as u64 & seedcracker::java::MASK], "{}: {} lows", f.name, search.low_count());
    }
}
