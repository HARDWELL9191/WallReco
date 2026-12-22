//! CI: an old version finds the release just published and replaces a stand-in AppImage with it.
//! cargo run --example update_check -- <file to replace> <expected version>
use wallreco_lib::update;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let found = update::check("1.0.0").await.expect("check").expect("an update");
    assert_eq!(found.version, args[2]);
    assert!(update::check(&args[2]).await.expect("check").is_none(), "up to date, but offered an update");
    update::replace(&found, std::path::Path::new(&args[1]), |_, _| {}).await.expect("replace");
    println!("replaced with {}", found.version);
}
