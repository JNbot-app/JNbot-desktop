//! Times the bedrock search on a captured world: cargo run --release --example bench [fixture]
use seedcracker::bedrock::*;
use serde_json::Value;
use std::time::Instant;

fn main() {
    let path = std::env::args().nth(1).unwrap_or("tests/real/1.21.11_jnbot.json".into());
    let json: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let n = &json["nether"];
    let (x0, z0) = (n["x"].as_i64().unwrap() as i32, n["z"].as_i64().unwrap() as i32);
    let mut checks = vec![];
    for (y, rows) in n["layers"].as_object().unwrap() {
        let y: i32 = y.parse().unwrap();
        for (dz, row) in rows.as_array().unwrap().iter().enumerate() {
            for (i, d) in row.as_str().unwrap().chars().enumerate() {
                let d = d.to_digit(16).unwrap();
                for bit in 0..4 {
                    checks.extend(Check::new(x0 + (i * 4 + bit) as i32, y, z0 + dz as i32, d & (8 >> bit) != 0));
                }
            }
        }
    }
    if std::env::args().nth(2).as_deref() == Some("full") {
        println!("seed {} → low 48 bits {}", json["seed"], json["seed"].as_str().unwrap().parse::<i64>().unwrap() as u64 & ((1 << 48) - 1));
        return full(checks);
    }
    if std::env::args().nth(2).as_deref() == Some("eighth") {
        let s = Search::new(checks);
        let t = Instant::now();
        let n = s.search(0, s.units() / 8).len();
        println!("one eighth on one thread: {:.1}s ({n})", t.elapsed().as_secs_f64());
        return;
    }
    if std::env::args().nth(2).as_deref() == Some("sample") {
        let s = Search::new(checks);
        let units = s.units();
        let slice = units / 4096;
        for k in 0..8u64 {
            let start = units / 8 * k + 777;
            let t = Instant::now();
            let found = s.search(start, start + slice);
            println!("slice {k}: {:.3}s ({} found) → full ≈ {:.0} s", t.elapsed().as_secs_f64(), found.len(), t.elapsed().as_secs_f64() * 4096.0);
        }
        return;
    }
    for roof_only in [false, true] {
        let list: Vec<Check> = checks.iter().copied().filter(|c| !roof_only || c.surface == Surface::Roof).collect();
        let t = Instant::now();
        let s = Search::new(list);
        let setup = t.elapsed().as_secs_f64();
        let count = (s.units() / 4096).max(1);
        let t = Instant::now();
        let found = s.search(12_345, 12_345 + count);
        let e = t.elapsed().as_secs_f64();
        println!(
            "{}: setup {setup:.2}s, {count} of {} units in {e:.2}s ({} found) → full search ≈ {:.0} s on one core",
            if roof_only { "roof only" } else { "both" },
            s.units(),
            found.len(),
            e / count as f64 * s.units() as f64
        );
    }
}

/// Full search over all cores: cargo run --release --example bench -- <fixture> full
#[allow(dead_code)]
pub fn full(checks: Vec<Check>) {
    let s = std::sync::Arc::new(Search::new(checks));
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get()) as u64;
    let t = Instant::now();
    let units = s.units();
    let handles: Vec<_> = (0..threads)
        .map(|i| {
            let s = s.clone();
            std::thread::spawn(move || {
                let t = Instant::now();
                let r = s.search(units * i / threads, units * (i + 1) / threads);
                eprintln!("thread {i}: {:.1}s", t.elapsed().as_secs_f64());
                r
            })
        })
        .collect();
    let found: Vec<u64> = handles.into_iter().flat_map(|h| h.join().unwrap()).collect();
    println!("full search on {threads} threads: {:.1}s, found {found:?}", t.elapsed().as_secs_f64());
}
