//! In-app updates from the "WallReco (latest build)" release on GitHub. latest.json there names the
//! version and each file's SHA-256; a download that doesn't match it is thrown away. Windows runs the new
//! installer over this one; on Linux the AppImage replaces itself. Settings and favorites stay.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;

const RELEASE: &str = "https://github.com/HARDWELL9191/WallReco/releases/download/wallreco-latest";

#[derive(Clone, Deserialize)]
struct File {
    name: String,
    sha256: String,
}

#[derive(Deserialize)]
struct Latest {
    version: String,
    files: HashMap<String, File>,
}

#[derive(Clone, Serialize)]
pub struct Update {
    pub version: String,
    #[serde(skip)]
    name: String,
    #[serde(skip)]
    sha256: String,
}

const PLATFORM: &str = if cfg!(target_os = "linux") {
    "linux-x64"
} else if cfg!(target_arch = "aarch64") {
    "windows-arm64"
} else {
    "windows-x64"
};

fn newer(new: &str, old: &str) -> bool {
    let parts = |v: &str| v.split('.').map(|p| p.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    parts(new) > parts(old)
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("WallReco")
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())
}

const OFFLINE: &str = "Couldn't reach GitHub. Check your internet connection.";

/// The newer version, if there is one.
pub async fn check(current: &str) -> Result<Option<Update>, String> {
    let r = client()?.get(format!("{RELEASE}/latest.json")).send().await.map_err(|_| OFFLINE)?;
    if !r.status().is_success() {
        return Err("GitHub has no update information right now. A new build may be going up; try again in a few minutes.".into());
    }
    let latest: Latest = r.json().await.map_err(|_| "The update information couldn't be read.")?;
    if !newer(&latest.version, current) {
        return Ok(None);
    }
    let file = latest.files.get(PLATFORM).ok_or("The new version has no build for this PC.")?;
    if file.name.contains(['/', '\\']) {
        return Err("The update information couldn't be read.".into());
    }
    Ok(Some(Update { version: latest.version, name: file.name.clone(), sha256: file.sha256.clone() }))
}

/// Downloads to `to`, and keeps it only if it's exactly the published file.
pub async fn fetch(update: &Update, to: &Path, progress: impl Fn(u64, u64)) -> Result<(), String> {
    let result = async {
        let mut r = client()?.get(format!("{RELEASE}/{}", update.name)).send().await.map_err(|_| OFFLINE)?;
        if !r.status().is_success() {
            return Err(format!("The download failed (error {}). Check for updates again.", r.status().as_u16()));
        }
        let total = r.content_length().unwrap_or(0);
        let save = |e: std::io::Error| format!("Couldn't save the update to {}: {e}", to.display());
        let mut file = tokio::fs::File::create(to).await.map_err(save)?;
        let (mut hash, mut got, mut told) = (Sha256::new(), 0u64, Instant::now());
        while let Some(chunk) = r.chunk().await.map_err(|_| "The download was cut off. Try again.")? {
            hash.update(&chunk);
            file.write_all(&chunk).await.map_err(save)?;
            got += chunk.len() as u64;
            if told.elapsed() > Duration::from_millis(150) {
                told = Instant::now();
                progress(got, total);
            }
        }
        file.flush().await.map_err(save)?;
        file.sync_all().await.map_err(save)?;
        let sum: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if !sum.eq_ignore_ascii_case(&update.sha256) {
            return Err("The download didn't match the published file, so it wasn't installed. Check for updates again.".into());
        }
        Ok(())
    }
    .await;
    if result.is_err() {
        let _ = tokio::fs::remove_file(to).await;
    }
    result
}

/// Puts the new AppImage where the old one is (same name, so launchers keep working).
#[cfg_attr(windows, allow(dead_code))]
pub async fn replace(update: &Update, app: &Path, progress: impl Fn(u64, u64)) -> Result<(), String> {
    let part = PathBuf::from(format!("{}.update", app.display()));
    fetch(update, &part, progress).await?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&part, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    }
    std::fs::rename(&part, app).map_err(|e| format!("Couldn't replace {}: {e}", app.display()))
}

/// Installs and restarts. Only comes back if something went wrong.
pub async fn install(app: tauri::AppHandle, update: Update, progress: impl Fn(u64, u64)) -> Result<(), String> {
    #[cfg(windows)]
    {
        let setup = std::env::temp_dir().join(format!("WallReco-{}-setup.exe", update.version));
        fetch(&update, &setup, progress).await?;
        // Passive (a progress bar, no questions), then start the app again.
        std::process::Command::new(&setup).args(["/P", "/UPDATE", "/R"]).spawn().map_err(|e| format!("The installer didn't start: {e}"))?;
        app.exit(0);
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let image = std::env::var_os("APPIMAGE").ok_or("Updates work in the AppImage. This copy isn't one.")?;
        replace(&update, Path::new(&image), progress).await?;
        // (Tauri's own restart would repeat this start's "--tray", and come back without a window.)
        crate::tray::start_over(&app).await;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn versions() {
        assert!(super::newer("1.0.10", "1.0.9"));
        assert!(!super::newer("1.0.9", "1.0.9"));
        assert!(!super::newer("1.0.9", "1.1.0"));
    }

    #[test]
    fn reads_what_the_build_writes() {
        let l: super::Latest = serde_json::from_str(r#"{"version":"1.0.4","files":{"linux-x64":{"name":"a","sha256":"b"},"windows-x64":{"name":"a","sha256":"b"},"windows-arm64":{"name":"a","sha256":"b"}}}"#).unwrap();
        assert!(l.files.contains_key(super::PLATFORM));
    }
}
