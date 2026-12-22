//! The full-screen picture's own window, over the app (Windows). The app's window never changes its size
//! or place for it: this one lies over the whole screen, see-through, before there's anything in it, and
//! goes again once there's nothing in it any more. Its page (src/layer.tsx) does the rest.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND};
use windows_sys::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONEAREST};
use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    DefWindowProcW, FindWindowExW, GetWindowLongPtrW, IsWindowVisible, SetWindowPos, GWL_EXSTYLE, SWP_NOACTIVATE, SWP_NOZORDER, WM_NCACTIVATE, WS_EX_TOPMOST,
};

pub const NAME: &str = "layer";

/// Unused this long, it's closed for good, with the memory its page takes.
const KEEP: Duration = Duration::from_secs(120);

#[derive(Default)]
pub struct Layer {
    making: tokio::sync::Mutex<()>,
    /// Its page is up and listening.
    ready: AtomicBool,
    /// It's over the screen.
    open: AtomicBool,
    uses: AtomicU64,
}

/// The app's title bar goes on looking like the active window's: it's still what one sees.
static KEEP_ACTIVE: AtomicBool = AtomicBool::new(false);

unsafe extern "system" fn title_bar(h: HWND, msg: u32, w: WPARAM, l: LPARAM, _: usize, _: usize) -> LRESULT {
    if msg == WM_NCACTIVATE && w == 0 && KEEP_ACTIVE.load(SeqCst) {
        return DefWindowProcW(h, msg, 1, l);
    }
    DefSubclassProc(h, msg, w, l)
}

/// Runs on the main thread, and waits for it.
async fn on_main<T: Send + 'static>(app: &AppHandle, f: impl FnOnce(AppHandle) -> T + Send + 'static) -> Option<T> {
    let (done, result) = tokio::sync::oneshot::channel();
    let a = app.clone();
    app.run_on_main_thread(move || {
        let _ = done.send(f(a));
    })
    .ok()?;
    result.await.ok()
}

/// Exactly over the monitor the app is on: that monitor's x, y, width and height.
fn place(main: &WebviewWindow, layer: &WebviewWindow) -> Option<[i32; 4]> {
    let m = main.current_monitor().ok()??;
    let at = [m.position().x, m.position().y, m.size().width as i32, m.size().height as i32];
    let h = layer.hwnd().ok()?.0 as HWND;
    // Twice: going to a monitor with another scale, it's resized for that in between.
    for _ in 0..2 {
        unsafe { SetWindowPos(h, std::ptr::null_mut(), at[0], at[1], at[2], at[3], SWP_NOACTIVATE | SWP_NOZORDER) };
    }
    Some(at)
}

async fn prepare(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<Layer>();
    let _one = state.making.lock().await;
    let mine = state.uses.fetch_add(1, SeqCst) + 1;
    if app.get_webview_window(NAME).is_none() {
        state.ready.store(false, SeqCst);
        let main = app.get_webview_window("main").ok_or("no window")?;
        let build = || -> tauri::Result<WebviewWindow> {
            WebviewWindowBuilder::new(app, NAME, WebviewUrl::App("index.html".into()))
                .title("WallReco full screen")
                .owner(&main)?
                .visible(false)
                .focused(false)
                .decorations(false)
                .shadow(false)
                .resizable(false)
                .skip_taskbar(true)
                .transparent(true)
                .no_redirection_bitmap(true)
                .build()
        };
        let layer = build().map_err(|e| e.to_string())?;
        crate::recovery::watch(&layer);
        on_main(app, move |_| {
            let (Ok(l), Ok(m)) = (layer.hwnd(), main.hwnd()) else { return };
            unsafe {
                // Windows' own opening and closing animation, and round corners, would show.
                let (off, square) = (1i32, DWMWCP_DONOTROUND);
                DwmSetWindowAttribute(l.0 as _, DWMWA_TRANSITIONS_FORCEDISABLED as u32, &off as *const _ as _, 4);
                DwmSetWindowAttribute(l.0 as _, DWMWA_WINDOW_CORNER_PREFERENCE as u32, &square as *const _ as _, 4);
                SetWindowSubclass(m.0 as _, Some(title_bar), 1, 0);
            }
            place(&main, &layer);
        })
        .await;
    }
    let start = Instant::now();
    while !state.ready.load(SeqCst) {
        if start.elapsed() > Duration::from_secs(6) {
            return Err("its page didn't come up".into());
        }
        tokio::time::sleep(Duration::from_millis(8)).await;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(KEEP).await;
        let state = app.state::<Layer>();
        let _one = state.making.lock().await;
        if state.uses.load(SeqCst) == mine && !state.open.load(SeqCst) {
            destroy(&app);
        }
    });
    Ok(())
}

fn destroy(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(NAME) {
        let _ = w.destroy();
    }
}

/// A taskbar on this monitor that would still be drawn over the picture.
fn taskbar_on_top(layer: isize) -> bool {
    unsafe {
        let here = MonitorFromWindow(layer as _, MONITOR_DEFAULTTONEAREST);
        ["Shell_TrayWnd\0", "Shell_SecondaryTrayWnd\0"].iter().any(|class| {
            let class: Vec<u16> = class.encode_utf16().collect();
            let mut h: HWND = std::ptr::null_mut();
            loop {
                h = FindWindowExW(std::ptr::null_mut(), h, class.as_ptr(), std::ptr::null());
                if h.is_null() {
                    return false;
                }
                if MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST) == here && IsWindowVisible(h) != 0 && GetWindowLongPtrW(h, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST != 0 {
                    return true;
                }
            }
        })
    }
}

/// Over the whole screen, still empty. Where the app's page is on that monitor (x, y), and the monitor's size.
async fn open(app: &AppHandle) -> Result<[i32; 4], String> {
    prepare(app).await?;
    app.state::<Layer>().uses.fetch_add(1, SeqCst);
    crate::tray::trace("layer opens");
    let (at, h) = on_main(app, |app| {
        let (main, layer) = (app.get_webview_window("main")?, app.get_webview_window(NAME)?);
        let (page, h) = (main.inner_position().ok()?, layer.hwnd().ok()?.0 as isize);
        KEEP_ACTIVE.store(true, SeqCst);
        app.state::<Layer>().open.store(true, SeqCst);
        // Full screen as Windows knows it, so the taskbar goes under it.
        let _ = layer.set_fullscreen(true);
        let m = place(&main, &layer)?;
        let _ = layer.show();
        let _ = layer.set_focus();
        if crate::amd::present() {
            crate::amd::enter(h, m[0], m[1], m[2], m[3]);
        }
        Some(([page.x - m[0], page.y - m[1], m[2], m[3]], h))
    })
    .await
    .flatten()
    .ok_or("couldn't show it")?;
    let start = Instant::now();
    while taskbar_on_top(h) && start.elapsed() < Duration::from_millis(250) {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    crate::tray::trace(&format!("layer up, taskbar on top {} after {} ms", taskbar_on_top(h), start.elapsed().as_millis()));
    Ok(at)
}

/// Main thread. Off the screen; the app is the active window again.
pub fn hide(app: &AppHandle) {
    let state = app.state::<Layer>();
    if !state.open.swap(false, SeqCst) {
        return;
    }
    crate::amd::leave();
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_focus();
    }
    if let Some(layer) = app.get_webview_window(NAME) {
        let _ = layer.hide();
    }
    KEEP_ACTIVE.store(false, SeqCst);
    crate::tray::trace("layer hidden");
}

/// The app's window was picked while the picture's over it (from the taskbar, say): that's what's in front.
pub fn main_focused(app: &AppHandle) {
    if app.state::<Layer>().open.load(SeqCst) {
        if let Some(layer) = app.get_webview_window(NAME) {
            let _ = layer.set_focus();
        }
    }
}

/// Alt+F4 on it: like Esc.
pub fn close_asked(app: &AppHandle) {
    let _ = app.emit_to(NAME, "to-layer", serde_json::json!({ "t": "close" }));
}

/// Its page's process ended: without it, the app carries on.
pub fn lost(app: &AppHandle) {
    hide(app);
    destroy(app);
    let _ = app.emit_to("main", "to-main", serde_json::json!({ "t": "closed" }));
}

#[tauri::command]
pub async fn layer_prepare(app: AppHandle) -> Result<bool, String> {
    prepare(&app).await.map(|_| true)
}
#[tauri::command]
pub async fn layer_open(app: AppHandle) -> Result<Option<[i32; 4]>, String> {
    open(&app).await.map(Some)
}
#[tauri::command]
pub async fn layer_close(app: AppHandle) {
    on_main(&app, |app| hide(&app)).await;
}
#[tauri::command]
pub fn layer_ready(app: AppHandle) {
    app.state::<Layer>().ready.store(true, SeqCst);
}
