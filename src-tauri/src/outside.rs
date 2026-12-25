//! Opens a web page or a folder in the program the PC uses for it.

/// The pages the app may open.
const PAGES: [&str; 2] = ["https://wallhaven.cc/", "https://github.com/login/device"];

#[tauri::command]
pub async fn open_page(app: tauri::AppHandle, url: String) -> Result<(), String> {
    if !PAGES.iter().any(|p| url.starts_with(p)) {
        return Err("WallReco doesn't open that page.".into());
    }
    open(&app, url.clone()).await.map_err(|e| format!("Couldn't open your browser ({e}). The page is {url}"))
}

#[cfg(windows)]
pub async fn open(app: &tauri::AppHandle, what: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    // A folder has to be a path, and a page an address.
    if what.starts_with("https://") { app.opener().open_url(what, None::<&str>) } else { app.opener().open_path(what, None::<&str>) }.map_err(|e| e.to_string())
}

/// The desktop's own tools, without the AppImage's libraries. The first one that doesn't say it failed.
#[cfg(not(windows))]
pub async fn open(_: &tauri::AppHandle, what: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut problems = vec![];
        for (program, args) in [("xdg-open", &[][..]), ("gio", &["open"][..]), ("kde-open", &[][..])] {
            let mut c = std::process::Command::new(program);
            c.args(args).arg(&what).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
            crate::wallpaper::clean(&mut c);
            match c.spawn() {
                Ok(child) => match ended(child) {
                    None => return Ok(()),
                    Some(s) if s.success() => return Ok(()),
                    Some(s) => problems.push(format!("{program}: {s}")),
                },
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => problems.push(format!("{program}: {e}")),
            }
        }
        Err(if problems.is_empty() { "xdg-open isn't installed".into() } else { problems.join(", ") })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// How it ended. None: still going after a few seconds, so it's the browser itself.
#[cfg(not(windows))]
fn ended(mut child: std::process::Child) -> Option<std::process::ExitStatus> {
    for _ in 0..80 {
        if let Ok(Some(s)) = child.try_wait() {
            return Some(s);
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    std::thread::spawn(move || child.wait());
    None
}
