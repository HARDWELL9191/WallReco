//! WallReco's native side: talks to Wallhaven (within its 45 calls a minute), saves wallpapers,
//! sets the desktop background, and keeps settings, favorites and downloads in one file.

mod wallhaven;
mod wallpaper;

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, State};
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
async fn api_get(client: State<'_, Wallhaven>, path: String, query: Vec<(String, String)>) -> Res<serde_json::Value> {
    client.get(&path, &query).await
}

/// Saves the full-size file and returns where it is. Progress goes out as "download" events.
#[tauri::command]
async fn download(app: AppHandle, client: State<'_, Wallhaven>, id: String, url: String, dir: Option<String>) -> Res<String> {
    let dir = download_dir(&app, dir)?;
    let path = client
        .download(&url, &dir, |got, total| {
            let _ = app.emit("download", serde_json::json!({ "id": id, "got": got, "total": total }));
        })
        .await?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
async fn set_wallpaper(path: String) -> Res<()> {
    let path = PathBuf::from(path);
    if !path.is_file() {
        return Err("That file isn't there any more. Download it again.".into());
    }
    tauri::async_runtime::spawn_blocking(move || wallpaper::set(&path)).await.map_err(|e| e.to_string())?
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

fn state_file(app: &AppHandle) -> Res<PathBuf> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("wallreco.json"))
}

#[tauri::command]
fn state_load(app: AppHandle) -> Res<Option<String>> {
    match std::fs::read_to_string(state_file(&app)?) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Written next to the old file and swapped in, so a crash can't leave half a file.
#[tauri::command]
fn state_save(app: AppHandle, data: String) -> Res<()> {
    let file = state_file(&app)?;
    let tmp = file.with_extension("json.tmp");
    std::fs::write(&tmp, data).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &file).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Wallhaven::new())
        .invoke_handler(tauri::generate_handler![
            api_get, download, set_wallpaper, default_dir, files_exist, open_folder, state_load, state_save
        ])
        .run(tauri::generate_context!())
        .expect("WallReco couldn't start");
}
