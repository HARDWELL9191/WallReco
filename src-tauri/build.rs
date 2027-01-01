fn main() {
    // `pace.rs` has these for WebKit to find.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("linux") {
        for name in ["nanosleep", "drmWaitVBlank"] {
            println!("cargo:rustc-link-arg-bins=-Wl,--export-dynamic-symbol={name}");
        }
    }
    tauri_build::build()
}
