//! WallReco's native side: talks to Wallhaven (within its 45 calls a minute), saves wallpapers,
//! sets the desktop background, and keeps settings, favorites and downloads in one file.

pub mod ai;
#[cfg(windows)]
mod amd;
#[cfg(windows)]
mod curtain;
pub mod update;
mod recovery;
mod secure;
mod switch;
mod sync;
mod tray;
mod wallhaven;
mod wallpaper;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_opener::OpenerExt;
use wallhaven::Wallhaven;

type Res<T> = Result<T, String>;

fn download_dir(app: &AppHandle, dir: Option<String>) -> Res<PathBuf> {
    match dir.filter(|d| !d.trim().is_empty()) {
        Some(d) => Ok(PathBuf::from(d)),
        None => app
            .path()
            .picture_dir()
            .or_else(|_| app.path().home_dir().map(|h| h.join("Pictures")))
            .map(|p| p.join("WallReco"))
            .map_err(|e| format!("Couldn't find your Pictures folder: {e}")),
    }
}

#[tauri::command]
async fn api_get(client: State<'_, Wallhaven>, path: String, query: Vec<(String, String)>, background: bool) -> Res<serde_json::Value> {
    client.get(&path, &query, background).await
}

/// Saves the full-size file and returns where it is. Progress goes out as "download" events.
#[tauri::command]
async fn download(app: AppHandle, client: State<'_, Wallhaven>, id: String, url: String, dir: Option<String>) -> Res<String> {
    let _busy = switch::Busy::new();
    let dir = download_dir(&app, dir)?;
    let path = client
        .download(&url, &dir, |got, total| {
            let _ = app.emit("download", serde_json::json!({ "id": id, "got": got, "total": total }));
        })
        .await?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
async fn set_wallpaper(app: AppHandle, id: String, path: String) -> Res<()> {
    let path = PathBuf::from(path);
    if !path.is_file() {
        return Err("That file isn't there any more. Download it again.".into());
    }
    tauri::async_runtime::spawn_blocking(move || wallpaper::set(&path)).await.map_err(|e| e.to_string())??;
    app.state::<switch::Switcher>().set(&id);
    switch::tell(&app);
    Ok(())
}

#[tauri::command]
fn switch_status(s: State<'_, switch::Switcher>) -> switch::Status {
    s.status()
}
#[tauri::command]
async fn switch_now(app: AppHandle) -> Res<bool> {
    switch::change(&app).await
}

/// Starting with the PC (in the tray), as the system has it: it can be turned off there too.
#[tauri::command]
fn startup_get(app: AppHandle) -> Res<bool> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}
#[tauri::command]
fn startup_set(app: AppHandle, on: bool) -> Res<()> {
    let a = app.autolaunch();
    if on { a.enable() } else { a.disable() }.map_err(|e| format!("Couldn't change that: {e}"))
}

/// On from the first start, once. After that it's yours to change.
fn startup_default(app: &AppHandle, data: &Path) {
    if cfg!(debug_assertions) {
        return;
    }
    let (a, asked) = (app.autolaunch(), data.join("startup-set"));
    if !asked.exists() {
        if a.enable().is_ok() {
            let _ = std::fs::write(&asked, "");
        }
    } else if cfg!(target_os = "linux") && a.is_enabled().unwrap_or(false) {
        // The AppImage may have been moved.
        let _ = a.enable();
    }
}

/// Where the page is on the screen, in the screen's own pixels: x, y, width, height, and its monitor's x, y.
type Place = [i32; 6];

/// Covers the page's place on the screen with a still picture of it, for a change nobody should see.
/// `at`: that place, when the page isn't there right now (it's in full screen). None: not on this system.
#[tauri::command]
async fn curtain_up(window: tauri::WebviewWindow, at: Option<Place>) -> Res<Option<Place>> {
    #[cfg(windows)]
    {
        let place = match at {
            Some(at) => at,
            None => {
                let (Ok(p), Ok(s), Ok(Some(m))) = (window.inner_position(), window.inner_size(), window.current_monitor()) else { return Ok(None) };
                [p.x, p.y, s.width as i32, s.height as i32, m.position().x, m.position().y]
            }
        };
        let app = window.app_handle().clone();
        let (done, up) = tokio::sync::oneshot::channel();
        let _ = window.run_on_main_thread(move || {
            curtain::up(&app, place[0], place[1], place[2], place[3]);
            let _ = done.send(());
        });
        let _ = up.await;
        Ok(Some(place))
    }
    #[cfg(not(windows))]
    {
        let _ = (window, at);
        Ok(None)
    }
}

#[tauri::command]
fn curtain_down(app: AppHandle) {
    #[cfg(windows)]
    curtain::down(app);
    #[cfg(not(windows))]
    let _ = app;
}

/// Full screen for the viewer.
#[tauri::command]
async fn full_screen(window: tauri::WebviewWindow, on: bool) -> Res<()> {
    #[cfg(windows)]
    if !on {
        let _ = window.run_on_main_thread(amd::leave);
    }
    window.set_fullscreen(on).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    if on && amd::present() {
        let w = window.clone();
        let _ = window.run_on_main_thread(move || {
            if let (Ok(true), Ok(Some(m)), Ok(h)) = (w.is_fullscreen(), w.current_monitor(), w.hwnd()) {
                amd::enter(h.0 as _, m.position().x, m.position().y, m.size().width as i32, m.size().height as i32);
            }
        });
    }
    Ok(())
}

/// Moves a downloaded wallpaper to the trash. Already gone counts as done.
#[tauri::command]
async fn delete_file(path: String) -> Res<()> {
    let path = PathBuf::from(path);
    // Only files this app saved.
    if !path.is_absolute() || !path.file_name().is_some_and(|n| n.to_string_lossy().starts_with("wallhaven-")) {
        return Err("That isn't a wallpaper WallReco saved.".into());
    }
    if !path.is_file() {
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || trash::delete(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("Couldn't move it to the trash: {e}"))
}

#[tauri::command]
fn default_dir(app: AppHandle) -> Res<String> {
    Ok(download_dir(&app, None)?.to_string_lossy().into_owned())
}

#[tauri::command]
fn files_exist(paths: Vec<String>) -> Vec<bool> {
    paths.iter().map(|p| Path::new(p).is_file()).collect()
}

#[tauri::command]
fn open_folder(app: AppHandle, dir: Option<String>) -> Res<()> {
    let dir = download_dir(&app, dir)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

type Ai<'a> = State<'a, Arc<ai::Engine>>;

/// Off the UI thread: starting the model and embedding never block the window.
async fn off_thread<T: Send + 'static>(engine: &Arc<ai::Engine>, f: impl FnOnce(&ai::Engine) -> T + Send + 'static) -> Res<T> {
    let engine = engine.clone();
    tauri::async_runtime::spawn_blocking(move || f(&engine)).await.map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
struct Look {
    black: f32,
    white: f32,
    light: f32,
    /// What's in it, for the match (None: the AI can't run here).
    v: Option<Vec<f32>>,
}

/// Looks at wallpapers (id, preview address): what's in them and how dark they are. Each only once.
#[tauri::command]
async fn ai_look(items: Vec<(String, String)>, engine: Ai<'_>, client: State<'_, Wallhaven>) -> Res<HashMap<String, Look>> {
    let mut names = HashMap::new();
    let items: Vec<(i64, String)> = items
        .into_iter()
        .filter_map(|(id, url)| {
            let key = i64::from_str_radix(&id, 36).ok()?;
            names.insert(key, id);
            Some((key, url))
        })
        .collect();
    let mut seen = engine.known(&items.iter().map(|i| i.0).collect::<Vec<_>>());
    let new = items.into_iter().filter(|(k, _)| !seen.contains_key(k)).collect();
    let files = client.previews(new).await;
    let (dark, fresh) = off_thread(&engine, move |e| {
        let pictures: Vec<_> = files.into_iter().filter_map(|(k, b)| Some((k, ai::picture::read(&b).ok()?))).collect();
        let dark: Vec<_> = pictures.iter().map(|(k, p)| (*k, p.black, p.white, p.light)).collect();
        (dark, e.see(pictures))
    })
    .await?;
    seen.extend(fresh.unwrap_or_default());
    let mut out: HashMap<String, Look> = dark.into_iter().map(|(k, black, white, light)| (names[&k].clone(), Look { black, white, light, v: None })).collect();
    for (k, mut v) in seen {
        if let (Some(light), Some(white), Some(black)) = (v.pop(), v.pop(), v.pop()) {
            out.insert(names[&k].clone(), Look { black, white, light, v: Some(v) });
        }
    }
    Ok(out)
}

#[tauri::command]
async fn ai_available(engine: Ai<'_>) -> Res<ai::Available> {
    off_thread(&engine, |e| e.available()).await
}

#[tauri::command]
async fn ai_set_hardware(hardware: ai::Hardware, engine: Ai<'_>) -> Res<()> {
    off_thread(&engine, move |e| e.set_hardware(hardware)).await
}

/// Starts the model now, so Settings can show what it runs on.
#[tauri::command]
async fn ai_start(engine: Ai<'_>) -> Res<ai::Status> {
    off_thread(&engine, |e| e.start()).await
}

#[tauri::command]
async fn update_check(app: AppHandle) -> Res<Option<update::Update>> {
    update::check(&app.package_info().version.to_string()).await
}

/// Looks again (the newest build may have changed since), downloads, installs and restarts.
#[tauri::command]
async fn update_install(app: AppHandle) -> Res<()> {
    let found = update::check(&app.package_info().version.to_string()).await?.ok_or("You already have the latest version.")?;
    let window = app.clone();
    update::install(app, found, move |got, total| {
        let _ = window.emit("update", serde_json::json!({ "got": got, "total": total }));
    })
    .await
}

#[tauri::command]
async fn sync_who(s: State<'_, sync::Sync>) -> Res<Option<String>> {
    Ok(s.who().await)
}
#[tauri::command]
async fn sync_start(s: State<'_, sync::Sync>) -> Res<sync::Code> {
    s.start().await
}
#[tauri::command]
async fn sync_finish(s: State<'_, sync::Sync>, device: String) -> Res<Option<String>> {
    s.finish(&device).await
}
#[tauri::command]
async fn sync_pull(s: State<'_, sync::Sync>) -> Res<String> {
    s.pull().await
}
#[tauri::command]
async fn sync_push(s: State<'_, sync::Sync>, data: String) -> Res<()> {
    s.push(&data).await
}
#[tauri::command]
async fn sync_out(s: State<'_, sync::Sync>) -> Res<()> {
    s.sign_out().await
}

/// Windows keeps its own copy of an app's icon. After an update, have it look again.
fn refresh_icons(data: &Path, version: &str) {
    let file = data.join("last-version");
    if std::fs::read_to_string(&file).is_ok_and(|v| v == version) {
        return;
    }
    let _ = std::fs::write(&file, version);
    #[cfg(windows)]
    std::thread::spawn(|| {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
        let _ = std::process::Command::new("ie4uinit.exe").arg("-show").creation_flags(0x0800_0000).status();
        unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED as _, SHCNF_IDLIST, std::ptr::null(), std::ptr::null()) };
    });
}

fn state_file(app: &AppHandle) -> Res<PathBuf> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("wallreco.json"))
}

#[tauri::command]
fn state_load(app: AppHandle) -> Res<Option<String>> {
    tray::page_up(&app);
    match std::fs::read_to_string(state_file(&app)?) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Written next to the old file and swapped in, so a crash can't leave half a file.
#[tauri::command]
fn state_save(app: AppHandle, data: String) -> Res<()> {
    app.state::<switch::Switcher>().saved(&data);
    let file = state_file(&app)?;
    let tmp = file.with_extension("json.tmp");
    // On the disk for real before it takes the old one's place, or a power cut could leave it empty.
    let write = || -> std::io::Result<()> {
        let mut f = std::fs::File::create(&tmp)?;
        std::io::Write::write_all(&mut f, data.as_bytes())?;
        f.sync_all()
    };
    write().map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &file).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if !args.iter().any(|a| a == tray::FLAG) {
                tray::open(app);
            }
        }))
        .plugin(tauri_plugin_autostart::Builder::new().args([tray::FLAG]).app_name("WallReco").build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Wallhaven::new())
        .manage(tray::Closing::default())
        .on_window_event(tray::on_window)
        .setup(|app| {
            let resources = app.path().resource_dir()?.join("ai");
            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            refresh_icons(&data, &app.package_info().version.to_string());
            // Left by earlier versions of the AI.
            for old in ["embeddings-bge-small-v1.bin", "pictures-tinyclip-v1.bin"] {
                let _ = std::fs::remove_file(data.join(old));
            }
            tray::trace("started");
            startup_default(app.handle(), &data);
            app.manage(sync::Sync::new(&data));
            app.manage(switch::Switcher::new(&data));
            app.manage(Arc::new(ai::Engine::new(ai::Paths { resources, data })));
            tray::setup(app.handle());
            if !std::env::args().any(|a| a == tray::FLAG) {
                tray::window(app.handle())?;
            }
            tray::trace("window and tray up");
            recovery::say_up(&app.path().app_data_dir()?);
            switch::watch(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            api_get, download, delete_file, set_wallpaper, full_screen, curtain_up, curtain_down, default_dir, files_exist, open_folder, state_load, state_save,
            update_check, update_install, sync_who, sync_start, sync_finish, sync_pull, sync_push, sync_out, ai_look, ai_available, ai_set_hardware, ai_start,
            switch_status, switch_now, startup_get, startup_set, tray::closed
        ])
        .run(tauri::generate_context!())
        .expect("WallReco couldn't start");
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn deletes_only_its_own_files() {
        let dir = std::env::temp_dir().join(format!("wallreco-delete-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let other = dir.join("holiday.jpg");
        std::fs::write(&other, "x").unwrap();
        assert!(super::delete_file(other.to_string_lossy().into()).await.is_err());
        assert!(other.exists());
        assert!(super::delete_file("wallhaven-relative.jpg".into()).await.is_err());
        // Deleted outside the app already: nothing to do, not an error.
        assert!(super::delete_file(dir.join("wallhaven-gone.jpg").to_string_lossy().into()).await.is_ok());
        #[cfg(target_os = "linux")]
        {
            let mine = dir.join("wallhaven-abc123.jpg");
            std::fs::write(&mine, "x").unwrap();
            super::delete_file(mine.to_string_lossy().into()).await.unwrap();
            assert!(!mine.exists());
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
