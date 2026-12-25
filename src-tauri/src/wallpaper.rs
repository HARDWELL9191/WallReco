//! Sets the desktop background: Windows, KDE Plasma, GNOME and its relatives, Cinnamon, MATE, Xfce,
//! LXQt, and plain Wayland / X11 window managers through awww, swww or feh.

use std::path::Path;

#[cfg(windows)]
pub fn set(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::WindowsAndMessaging::{SystemParametersInfoW, SPIF_SENDCHANGE, SPIF_UPDATEINIFILE, SPI_SETDESKWALLPAPER};
    let mut wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let ok = unsafe { SystemParametersInfoW(SPI_SETDESKWALLPAPER, 0, wide.as_mut_ptr().cast(), SPIF_UPDATEINIFILE | SPIF_SENDCHANGE) };
    if ok == 0 {
        return Err(format!("Windows couldn't set the wallpaper: {}", std::io::Error::last_os_error()));
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn set(path: &Path) -> Result<(), String> {
    linux::set(path, &std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default())
}

/// Keeps what the AppImage set up for itself (its libraries, its plugins, its Python) from another
/// program: with those, KDE's tools and browsers don't start.
#[cfg(not(windows))]
pub fn clean(c: &mut std::process::Command) {
    // Its own to begin with, or meaning nothing without it.
    for k in ["LD_PRELOAD", "GTK_THEME", "GDK_BACKEND", "PYTHONDONTWRITEBYTECODE", "APPDIR", "APPIMAGE", "ARGV0", "OWD"] {
        c.env_remove(k);
    }
    let Some(app) = std::env::var("APPDIR").ok().filter(|a| a.len() > 1) else { return };
    // Any list of folders loses the AppImage's; what the PC had in it stays.
    for (k, v) in std::env::vars_os() {
        let Some(v) = v.to_str().filter(|v| v.contains(&app)) else { continue };
        match outside(v, &app) {
            Some(kept) => c.env(&k, kept),
            None => c.env_remove(&k),
        };
    }
    // It runs from inside the AppImage's folder, which is gone once WallReco closes.
    if let Some(home) = std::env::var_os("HOME").filter(|h| Path::new(h).is_dir()) {
        c.current_dir(home);
    }
}

#[cfg(not(windows))]
fn outside(list: &str, app: &str) -> Option<String> {
    let kept: Vec<&str> = list.split(':').filter(|d| !d.is_empty() && !d.starts_with(app)).collect();
    (!kept.is_empty()).then(|| kept.join(":"))
}

#[cfg(not(windows))]
mod linux {
    use std::path::Path;
    use std::process::Command;

    /// Runs a desktop tool with the system's libraries, not the ones packed in the AppImage.
    fn run(program: &str, args: &[&str]) -> Result<String, String> {
        let mut c = Command::new(program);
        c.args(args);
        super::clean(&mut c);
        let out = c.output().map_err(|e| format!("{program}: {e}"))?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).into_owned())
        } else {
            Err(format!("{program}: {}", String::from_utf8_lossy(&out.stderr).trim()))
        }
    }

    pub(super) fn file_uri(path: &str) -> String {
        let mut s = String::from("file://");
        for b in path.bytes() {
            match b {
                b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'/' | b'-' | b'_' | b'.' | b'~' => s.push(b as char),
                _ => s.push_str(&format!("%{b:02X}")),
            }
        }
        s
    }

    #[derive(Debug, PartialEq)]
    pub(super) enum Desktop { Kde, Gnome, Cinnamon, Mate, Xfce, Lxqt, Other }

    pub(super) fn detect(current: &str) -> Desktop {
        let d = current.to_ascii_lowercase();
        let has = |n: &str| d.split(':').any(|p| p.contains(n));
        if has("kde") { Desktop::Kde }
        else if has("cinnamon") { Desktop::Cinnamon }
        else if has("mate") { Desktop::Mate }
        else if has("xfce") { Desktop::Xfce }
        else if has("lxqt") { Desktop::Lxqt }
        else if has("gnome") || has("unity") || has("budgie") || has("pantheon") { Desktop::Gnome }
        else { Desktop::Other }
    }

    pub fn set(path: &Path, current: &str) -> Result<(), String> {
        let p = path.to_str().ok_or("The file's path has characters the desktop can't read")?;
        let uri = file_uri(p);
        let done = match detect(current) {
            Desktop::Kde => run("plasma-apply-wallpaperimage", &[p]).map(|_| ()),
            Desktop::Gnome => {
                let s = "org.gnome.desktop.background";
                run("gsettings", &["set", s, "picture-uri", &uri]).map(|_| {
                    // Older GNOME has no dark one.
                    let _ = run("gsettings", &["set", s, "picture-uri-dark", &uri]);
                    let _ = run("gsettings", &["set", s, "picture-options", "zoom"]);
                })
            }
            Desktop::Cinnamon => run("gsettings", &["set", "org.cinnamon.desktop.background", "picture-uri", &uri]).map(|_| ()),
            Desktop::Mate => run("gsettings", &["set", "org.mate.background", "picture-filename", p]).map(|_| ()),
            Desktop::Xfce => xfce(p),
            Desktop::Lxqt => run("pcmanfm-qt", &["--set-wallpaper", p, "--wallpaper-mode", "zoom"]).map(|_| ()),
            Desktop::Other => run("awww", &["img", p]).or_else(|_| run("swww", &["img", p])).or_else(|_| run("feh", &["--bg-fill", p])).map(|_| ())
                .map_err(|_| "no awww, swww or feh found".to_string()),
        };
        done.map_err(|e| format!("Couldn't set the wallpaper on this desktop ({e}). The file is saved, so you can set it yourself."))
    }

    /// Xfce keeps one setting per monitor and workspace.
    fn xfce(p: &str) -> Result<(), String> {
        let list = run("xfconf-query", &["-c", "xfce4-desktop", "-l"])?;
        let mut any = false;
        for prop in list.lines().filter(|l| l.ends_with("/last-image")) {
            run("xfconf-query", &["-c", "xfce4-desktop", "-p", prop, "-s", p])?;
            any = true;
        }
        if any { Ok(()) } else { Err("Xfce has no wallpaper setting yet".into()) }
    }
}

#[cfg(all(test, not(windows)))]
mod tests {
    use super::linux::*;

    #[test]
    fn desktops() {
        assert_eq!(detect("KDE"), Desktop::Kde);
        assert_eq!(detect("ubuntu:GNOME"), Desktop::Gnome);
        assert_eq!(detect("X-Cinnamon"), Desktop::Cinnamon);
        assert_eq!(detect("XFCE"), Desktop::Xfce);
        assert_eq!(detect("Hyprland"), Desktop::Other);
    }

    #[test]
    fn keeps_the_appimage_to_itself() {
        let app = "/tmp/.mount_WallReabc";
        assert_eq!(super::outside("/tmp/.mount_WallReabc/usr/bin/:/usr/bin:/home/tim/bin", app).unwrap(), "/usr/bin:/home/tim/bin");
        assert_eq!(super::outside("/tmp/.mount_WallReabc/usr/lib/:", app), None);
    }

    #[test]
    fn uris() {
        assert_eq!(file_uri("/home/tim/Slike ž/a.jpg"), "file:///home/tim/Slike%20%C5%BE/a.jpg");
    }
}
