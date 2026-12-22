//! The icon by the clock, and what closing the window does: by default WallReco stays there. It does
//! that as a fresh, small copy of itself without a window, so the web page, the AI and their memory
//! are really gone, not just hidden.

use crate::switch::{self, Switcher, BUSY};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewWindowBuilder, WindowEvent};

pub const FLAG: &str = "--tray";

/// WALLRECO_TRACE=<file>: what happens when, for the build's check.
pub fn trace(step: &str) {
    let Some(file) = std::env::var_os("WALLRECO_TRACE") else { return };
    use std::io::Write;
    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
        let _ = writeln!(f, "{ms} {} {step}", std::process::id());
    }
}

#[derive(Default)]
pub struct Closing {
    /// Goes up each time the window's opened: a close that was still finishing up stops.
    opened: AtomicU64,
    /// The window has saved everything.
    saved: AtomicBool,
    /// This desktop has a tray at all.
    tray: AtomicBool,
    /// One window, however often the icon is clicked while it opens.
    opening: Mutex<()>,
}

pub fn window(app: &AppHandle) -> tauri::Result<()> {
    WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?.build().map(|_| ())
}

pub fn open(app: &AppHandle) {
    app.state::<Closing>().opened.fetch_add(1, SeqCst);
    // Off the event loop: Windows can't make a web view from inside one of its own events.
    let app = app.clone();
    std::thread::spawn(move || {
        let closing = app.state::<Closing>();
        let _one = closing.opening.lock();
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.show();
            let _ = w.unminimize();
            let _ = w.set_focus();
        } else if let Err(e) = window(&app) {
            eprintln!("Couldn't open the window: {e}");
        }
    });
}

pub fn setup(app: &AppHandle) {
    let build = || -> tauri::Result<()> {
        let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
        let menu = Menu::with_items(app, &[&item("open", "Open WallReco")?, &item("next", "Next wallpaper")?, &PredefinedMenuItem::separator(app)?, &item("quit", "Quit")?])?;
        let mut tray = TrayIconBuilder::with_id("main").tooltip("WallReco").menu(&menu).show_menu_on_left_click(false);
        if let Some(icon) = app.default_window_icon() {
            tray = tray.icon(icon.clone());
        }
        tray.on_menu_event(|app, e| match e.id.as_ref() {
            "open" => open(app),
            "next" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = switch::change(&app).await;
                });
            }
            "quit" => close(app, false),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                open(tray.app_handle());
            }
        })
        .build(app)
        .map(|_| ())
    };
    // On Linux the tray's library panics when it isn't there: then closing just closes.
    let ok = std::panic::catch_unwind(std::panic::AssertUnwindSafe(build)).is_ok_and(|r| r.is_ok());
    app.state::<Closing>().tray.store(ok, SeqCst);
}

pub fn on_window(window: &tauri::Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        trace("close asked");
        api.prevent_close();
        let app = window.app_handle();
        close(app, app.state::<Switcher>().to_tray() && app.state::<Closing>().tray.load(SeqCst));
    }
}

#[tauri::command]
pub fn closed(state: tauri::State<'_, Closing>) {
    trace("page saved");
    state.saved.store(true, SeqCst);
}

/// The window goes at once; its last changes and running downloads get to finish first.
fn close(app: &AppHandle, to_tray: bool) {
    let state = app.state::<Closing>();
    let mine = state.opened.load(SeqCst);
    let window = app.get_webview_window("main");
    state.saved.store(window.is_none(), SeqCst);
    if let Some(w) = &window {
        let _ = w.hide();
        trace("hidden");
        let _ = app.emit("closing", ());
        trace("page told");
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<Closing>();
        let start = Instant::now();
        loop {
            // Opened again in the meantime.
            if state.opened.load(SeqCst) != mine {
                return;
            }
            let waited = start.elapsed().as_secs();
            if (state.saved.load(SeqCst) || waited > 8) && (BUSY.load(SeqCst) == 0 || waited > 600) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        trace(&format!("done waiting, saved {}, busy {}", state.saved.load(SeqCst), BUSY.load(SeqCst)));
        if to_tray {
            // The new copy mustn't find this one and hand over to it.
            let (done, released) = tokio::sync::oneshot::channel();
            let lock = app.clone();
            let _ = app.run_on_main_thread(move || {
                tauri_plugin_single_instance::destroy(&lock);
                let _ = done.send(());
            });
            let _ = released.await;
            trace("lock released");
            relaunch(&app).await;
            trace("copy running");
        }
        app.exit(0);
    });
}

/// Starts the copy that stays in the tray, and only lets go once it's surely running.
async fn relaunch(app: &AppHandle) {
    let Some(exe) = std::env::var_os("APPIMAGE").map(Into::into).or_else(|| std::env::current_exe().ok()) else { return };
    let mut notes = vec![];
    for _ in 0..4 {
        let mut c = std::process::Command::new(&exe);
        c.arg(FLAG);
        #[cfg(not(windows))]
        crate::wallpaper::clean(&mut c);
        match c.spawn() {
            Ok(mut copy) => {
                tokio::time::sleep(Duration::from_millis(2000)).await;
                match copy.try_wait() {
                    Ok(Some(code)) => notes.push(format!("it closed by itself: {code}")),
                    _ => break,
                }
            }
            Err(e) => notes.push(format!("it didn't start: {e}")),
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    // For finding out why, if it ever needs more than one try.
    if let (false, Ok(dir)) = (notes.is_empty(), app.path().app_data_dir()) {
        let _ = std::fs::write(dir.join("tray-problem.txt"), notes.join("\n"));
    }
}
