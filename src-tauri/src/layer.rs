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
    DefWindowProcW, GetClassNameW, GetForegroundWindow, GetWindow, IsWindowVisible, SetWindowPos, GW_HWNDPREV, HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    SWP_NOZORDER, WM_NCACTIVATE,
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
    /// How often it was opened.
    times: AtomicU64,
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
    clean_up_later(app);
    Ok(())
}

/// Gone for good if nothing asks for it before KEEP is over.
fn clean_up_later(app: &AppHandle) {
    let mine = app.state::<Layer>().uses.fetch_add(1, SeqCst) + 1;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(KEEP).await;
        let state = app.state::<Layer>();
        let _one = state.making.lock().await;
        if state.uses.load(SeqCst) == mine && !state.open.load(SeqCst) {
            destroy(&app);
            crate::tray::trace("layer cleaned up");
        }
    });
}

fn destroy(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(NAME) {
        let _ = w.destroy();
    }
}

/// Something else on this monitor is in front (alt-tab): then the picture goes behind that, like any
/// window. Otherwise it's over everything, the taskbar as well.
fn keep_order(app: &AppHandle, lowered: &mut bool) {
    let (Some(layer), Some(main)) = (app.get_webview_window(NAME), app.get_webview_window("main")) else { return };
    let (Ok(l), Ok(m)) = (layer.hwnd(), main.hwnd()) else { return };
    let (l, m) = (l.0 as HWND, m.0 as HWND);
    const STAY: u32 = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
    unsafe {
        let front = GetForegroundWindow();
        if front.is_null() {
            return; // Between two windows.
        }
        let other = front != l && front != m && MonitorFromWindow(front, MONITOR_DEFAULTTONEAREST) == MonitorFromWindow(l, MONITOR_DEFAULTTONEAREST);
        if other {
            if !*lowered {
                SetWindowPos(l, HWND_NOTOPMOST, 0, 0, 0, 0, STAY);
                SetWindowPos(l, front, 0, 0, 0, 0, STAY);
                *lowered = true;
            }
        } else if (*lowered && front == l) || (!*lowered && taskbar_over(l)) {
            SetWindowPos(l, HWND_TOPMOST, 0, 0, 0, 0, STAY);
            *lowered = false;
        }
    }
}

/// A taskbar on its monitor is drawn over it.
unsafe fn taskbar_over(layer: HWND) -> bool {
    let here = MonitorFromWindow(layer, MONITOR_DEFAULTTONEAREST);
    let mut h = GetWindow(layer, GW_HWNDPREV);
    while !h.is_null() {
        let mut name = [0u16; 32];
        let n = GetClassNameW(h, name.as_mut_ptr(), name.len() as i32).max(0) as usize;
        if matches!(String::from_utf16_lossy(&name[..n]).as_str(), "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") && IsWindowVisible(h) != 0 && MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST) == here {
            return true;
        }
        h = GetWindow(h, GW_HWNDPREV);
    }
    false
}

/// Over the whole screen, still empty. Where the app's page is on that monitor (x, y), and the monitor's size.
async fn open(app: &AppHandle) -> Result<[i32; 4], String> {
    prepare(app).await?;
    app.state::<Layer>().uses.fetch_add(1, SeqCst);
    crate::tray::trace("layer opens");
    let at = on_main(app, |app| {
        let (main, layer) = (app.get_webview_window("main")?, app.get_webview_window(NAME)?);
        let (page, h) = (main.inner_position().ok()?, layer.hwnd().ok()?.0 as isize);
        KEEP_ACTIVE.store(true, SeqCst);
        app.state::<Layer>().open.store(true, SeqCst);
        // Full screen as Windows knows it, so the taskbar goes under it.
        let _ = layer.set_fullscreen(true);
        let m = place(&main, &layer)?;
        let _ = layer.show();
        unsafe { SetWindowPos(h as _, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE) };
        let _ = layer.set_focus();
        if crate::amd::present() {
            crate::amd::enter(h, m[0], m[1], m[2], m[3]);
        }
        Some([page.x - m[0], page.y - m[1], m[2], m[3]])
    })
    .await
    .flatten()
    .ok_or("couldn't show it")?;
    crate::tray::trace("layer up");
    let (app, mine) = (app.clone(), app.state::<Layer>().times.fetch_add(1, SeqCst) + 1);
    tauri::async_runtime::spawn(async move {
        let mut lowered = false;
        for i in 0u32.. {
            tokio::time::sleep(Duration::from_millis(if i < 40 { 25 } else { 120 })).await;
            let state = app.state::<Layer>();
            if !state.open.load(SeqCst) || state.times.load(SeqCst) != mine {
                break;
            }
            lowered = on_main(&app, move |app| {
                if app.state::<Layer>().open.load(SeqCst) {
                    keep_order(&app, &mut lowered);
                }
                lowered
            })
            .await
            .unwrap_or(lowered);
        }
    });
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
    clean_up_later(app);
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
