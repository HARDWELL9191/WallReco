//! CI: runs the app's own engine on a picture and compares it with the reference vector made with
//! Python (tests/fixtures), then again on each kind of hardware this machine has.
//! cargo run --example embed_check -- <resources dir> <scratch dir>
use wallreco_lib::ai::{picture, Engine, Hardware, Paths};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let want: Vec<f32> = serde_json::from_str(include_str!("../../tests/fixtures/picture.json")).unwrap();
    let engine = Engine::new(Paths { resources: (&args[1]).into(), data: (&args[2]).into() });
    let same = |v: &[f32]| v.iter().zip(&want).map(|(a, b)| a * b).sum::<f32>();
    let mut notes = vec![];
    for (n, hw) in [Hardware::Auto, Hardware::Gpu, Hardware::Cpu].into_iter().enumerate() {
        engine.set_hardware(hw);
        let status = engine.start();
        let p = picture::read(include_bytes!("../../tests/fixtures/picture.png")).unwrap();
        let id = n as i64 + 1;
        let v = &engine.see(vec![(id, p)]).expect("the model didn't run")[&id];
        assert_eq!(v.len(), 514);
        let s = same(&v[..512]);
        notes.push(format!("{hw:?}: {} ({}), same as the reference {s:.4}", status.backend, status.detail));
        assert!(s > 0.985, "{notes:?}");
    }
    let again = Engine::new(Paths { resources: (&args[1]).into(), data: (&args[2]).into() });
    assert_eq!(again.known(&[1, 2, 3, 4]).len(), 3, "kept on disk");
    println!("::notice::Picture AI: {}", notes.join("; "));
}
