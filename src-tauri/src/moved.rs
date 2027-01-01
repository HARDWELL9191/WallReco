//! Before 1.0.32 the app had another identifier, and its data folder is named after that. The first start
//! after the update takes the folder along: favorites, settings, sign-in and what the AI has seen.

use std::path::{Path, PathBuf};

const STATE: &str = "wallreco.json";

/// The folder from before: a neighbor named `com.<someone>.wallreco`.
fn before(data: &Path) -> Option<PathBuf> {
    std::fs::read_dir(data.parent()?).ok()?.flatten().map(|e| e.path()).find(|p| {
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or_default();
        p != data && name.starts_with("com.") && name.ends_with(".wallreco") && p.join(STATE).is_file()
    })
}

/// Before anything reads or writes there. `wait` is for the version before this one to have ended.
pub fn take_along(data: &Path, wait: impl FnOnce()) -> Option<&'static str> {
    if data.join(STATE).exists() {
        return None;
    }
    let old = before(data)?;
    wait();
    // (Only goes if it's empty.)
    let _ = std::fs::remove_dir(data);
    if !data.exists() && std::fs::rename(&old, data).is_ok() {
        return Some("data folder moved");
    }
    // Something still has a file open in it: a copy then, with the one that says it's complete last.
    std::fs::create_dir_all(data).ok()?;
    for file in std::fs::read_dir(&old).ok()?.flatten().filter(|f| f.path().is_file() && f.file_name() != STATE) {
        let _ = std::fs::copy(file.path(), data.join(file.file_name()));
    }
    let part = data.join("wallreco.json.tmp");
    std::fs::copy(old.join(STATE), &part).and_then(|_| std::fs::rename(&part, data.join(STATE))).ok()?;
    Some("data folder copied")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("wallreco-moved-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let old = dir.join("com.someone.wallreco");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join(STATE), "mine").unwrap();
        std::fs::write(old.join("seen.bin"), "seen").unwrap();
        std::fs::create_dir_all(dir.join("com.someone.else")).unwrap();
        dir
    }

    fn read(p: PathBuf) -> String {
        std::fs::read_to_string(p).unwrap()
    }

    #[test]
    fn moves_everything_once() {
        let dir = place("all");
        let new = dir.join("app.new");
        assert_eq!(take_along(&new, || ()), Some("data folder moved"));
        assert_eq!((read(new.join(STATE)), read(new.join("seen.bin"))), ("mine".into(), "seen".into()));
        assert!(!dir.join("com.someone.wallreco").exists());
        assert_eq!(take_along(&new, || panic!("nothing to wait for")), None);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn copies_if_the_new_one_has_something_already() {
        let dir = place("some");
        let new = dir.join("app.new");
        std::fs::create_dir_all(&new).unwrap();
        std::fs::write(new.join("other.txt"), "x").unwrap();
        assert_eq!(take_along(&new, || ()), Some("data folder copied"));
        assert_eq!((read(new.join(STATE)), read(new.join("seen.bin")), read(new.join("other.txt"))), ("mine".into(), "seen".into(), "x".into()));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn leaves_newer_data_alone() {
        let dir = place("newer");
        let new = dir.join("app.new");
        std::fs::create_dir_all(&new).unwrap();
        std::fs::write(new.join(STATE), "newer").unwrap();
        assert_eq!(take_along(&new, || ()), None);
        assert_eq!(read(new.join(STATE)), "newer");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
