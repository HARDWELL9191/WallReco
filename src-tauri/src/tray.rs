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
    /// On its way out: the web engine ending is no surprise then.
    leaving: AtomicBool,
    /// The page is up: from here on it can have something to save.
    page: AtomicBool,
    /// The window has saved everything.
    saved: AtomicBool,
    /// This desktop has a tray at all.
    tray: AtomicBool,
    /// One window, however often the icon is clicked while it opens.
    opening: Mutex<()>,
}

pub fn window(app: &AppHandle) -> tauri::Result<()> {
    crate::recovery::wait_for_the_one_before(app);
    app.state::<Closing>().page.store(false, SeqCst);
    // Shown once its page is up (page_up). The first start can take the web engine seconds, and a window
    // closed in that time took the whole app with it, or the click got lost.
    let window = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?.visible(false);
    let window = window.background_color(tauri::window::Color(0, 0, 0, 255));
    let window = window.build()?;
    crate::recovery::watch(&window);
    #[cfg(not(windows))]
    crate::layer::follow_pointer(&window);
    // A page that never comes still gets a window, so there's something to see and close.
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(12));
        if !app.state::<Closing>().page.load(SeqCst) && !closing(&app) {
            show(&app);
        }
    });
    Ok(())
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn open(app: &AppHandle) {
    app.state::<Closing>().opened.fetch_add(1, SeqCst);
    app.state::<Closing>().leaving.store(false, SeqCst);
    // Off the event loop: Windows can't make a web view from inside one of its own events.
    let app = app.clone();
    std::thread::spawn(move || {
        let closing = app.state::<Closing>();
        let _one = closing.opening.lock();
        if app.get_webview_window("main").is_some() {
            // (Still loading: it shows itself in a moment.)
            if closing.page.load(SeqCst) {
                show(&app);
            }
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
    let app = window.app_handle();
    #[cfg(windows)]
    match event {
        WindowEvent::Focused(true) if window.label() == "main" => crate::layer::main_focused(app),
        WindowEvent::CloseRequested { api, .. } if window.label() == crate::layer::NAME => {
            api.prevent_close();
            crate::layer::close_asked(app);
            return;
        }
        _ => {}
    }
    #[cfg(not(windows))]
    if let (WindowEvent::Focused(on), "main") = (event, window.label()) {
        crate::layer::main_focused(app, *on);
    }
    if let WindowEvent::CloseRequested { api, .. } = event {
        trace("close asked");
        api.prevent_close();
        close(app, app.state::<Switcher>().to_tray() && app.state::<Closing>().tray.load(SeqCst));
    }
}

/// The page asked for its data (it listens for closing before that).
pub fn page_up(app: &AppHandle) {
    trace("page up");
    app.state::<Closing>().page.store(true, SeqCst);
    if !closing(app) {
        show(app);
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
    state.leaving.store(true, SeqCst);
    let window = app.get_webview_window("main");
    state.saved.store(window.is_none() || !state.page.load(SeqCst), SeqCst);
    if let Some(w) = &window {
        let a = app.clone();
        let _ = app.run_on_main_thread(move || crate::layer::hide(&a));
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
        state.leaving.store(true, SeqCst);
        if to_tray {
            relaunch(&app, true).await;
            trace("copy running");
        }
        app.exit(0);
    });
}

pub fn closing(app: &AppHandle) -> bool {
    app.state::<Closing>().leaving.load(SeqCst)
}

/// A new copy with a window takes over from this one.
pub async fn start_over(app: &AppHandle) {
    app.state::<Closing>().leaving.store(true, SeqCst);
    relaunch(app, false).await;
    app.exit(0);
}

/// Starts a new copy (`in_tray`: without a window), and only lets go once it's surely up.
async fn relaunch(app: &AppHandle, in_tray: bool) {
    // The new copy mustn't find this one and hand over to it.
    let (done, released) = tokio::sync::oneshot::channel();
    let lock = app.clone();
    let _ = app.run_on_main_thread(move || {
        tauri_plugin_single_instance::destroy(&lock);
        let _ = done.send(());
    });
    let _ = tokio::time::timeout(Duration::from_secs(5), released).await;
    trace("lock released");
    let Some(exe) = std::env::var_os("APPIMAGE").map(Into::into).or_else(|| std::env::current_exe().ok()) else { return };
    let Ok(data) = app.path().app_data_dir() else { return };
    let mut notes = vec![];
    for _ in 0..4 {
        crate::recovery::forget_up(&data);
        let mut c = std::process::Command::new(&exe);
        if in_tray {
            c.arg(FLAG);
        }
        #[cfg(not(windows))]
        crate::wallpaper::clean(&mut c);
        c.env(crate::recovery::BEFORE, std::process::id().to_string());
        match c.spawn() {
            Ok(mut copy) => {
                let start = Instant::now();
                // With a window it waits for this one to go, so being alive has to do.
                let enough = Duration::from_millis(if in_tray { 6000 } else { 600 });
                loop {
                    tokio::time::sleep(Duration::from_millis(30)).await;
                    if let Ok(Some(code)) = copy.try_wait() {
                        notes.push(format!("it closed by itself: {code}"));
                        break;
                    }
                    if (in_tray && crate::recovery::copy_is_up(&data)) || start.elapsed() > enough {
                        return tell_problem(&data, &notes);
                    }
                }
            }
            Err(e) => notes.push(format!("it didn't start: {e}")),
        }
        tokio::time::sleep(Duration::from_millis(400)).await;
    }
    tell_problem(&data, &notes);
}

/// For finding out why, if it ever needs more than one try.
fn tell_problem(data: &std::path::Path, notes: &[String]) {
    if !notes.is_empty() {
        let _ = std::fs::write(data.join("tray-problem.txt"), notes.join("\n"));
    }
}
