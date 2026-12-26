fn main() {
    // `pace.rs` has one for WebKit to find.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("linux") {
        println!("cargo:rustc-link-arg-bins=-Wl,--export-dynamic-symbol=nanosleep");
    }
    tauri_build::build()
}
