//! Where a window can't be put over another one exactly (Wayland), the app's own window goes full screen.

#[tauri::command]
pub fn layer_prepare() -> bool {
    false
}
#[tauri::command]
pub fn layer_open() -> Option<[i32; 4]> {
    None
}
#[tauri::command]
pub fn layer_close() {}
#[tauri::command]
pub fn layer_ready() {}
