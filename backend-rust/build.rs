use std::env;
use std::fs;
use std::path::PathBuf;

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR missing"));
    let candidates = [
        manifest_dir.join("../public/games/sambung-kata/words.txt"),
        manifest_dir.join("public/games/sambung-kata/words.txt"),
    ];

    let source = candidates
        .iter()
        .find(|p| p.exists())
        .unwrap_or_else(|| {
            panic!(
                "Could not locate public/games/sambung-kata/words.txt from {:?}",
                manifest_dir
            )
        });

    println!("cargo:rerun-if-changed={}", source.display());

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR missing"));
    let dest = out_dir.join("sambung_kata_words.txt");
    fs::copy(source, &dest).expect("Failed to copy sambung-kata words.txt into OUT_DIR");

    let snapshot_candidates = [
        manifest_dir.join("../public/games/sambung-kata/dictionary-snapshot.json"),
        manifest_dir.join("public/games/sambung-kata/dictionary-snapshot.json"),
    ];
    let snapshot_source = snapshot_candidates
        .iter()
        .find(|p| p.exists())
        .unwrap_or_else(|| {
            panic!(
                "Could not locate public/games/sambung-kata/dictionary-snapshot.json from {:?}",
                manifest_dir
            )
        });
    println!("cargo:rerun-if-changed={}", snapshot_source.display());
    let snapshot_dest = out_dir.join("sambung_kata_snapshot.json");
    fs::copy(snapshot_source, &snapshot_dest)
        .expect("Failed to copy sambung-kata dictionary-snapshot.json into OUT_DIR");
}
