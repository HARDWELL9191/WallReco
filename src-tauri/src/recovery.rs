//! Two copies of WallReco in a row (the window's, then the tray's) share one web engine, and it ends with
//! the copy that started it. So a new copy waits with its window until the one before is really gone.
//! Should the engine die anyway (a crash, another program's overlay), the window would stay an empty
//! white frame: then WallReco starts itself again.

use crate::tray;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

/// Set for a new copy: the process it takes over from.
pub const BEFORE: &str = "WALLRECO_BEFORE";

fn before() -> Option<u32> {
    std::env::var(BEFORE).ok()?.parse().ok()
}

fn up_file(data: &Path) -> PathBuf {
    data.join("copy-up")
}

/// The new copy has its tray icon and takes calls: the one before may go.
pub fn say_up(data: &Path) {
    if let Some(pid) = before() {
        let _ = std::fs::write(up_file(data), pid.to_string());
    }
}

pub fn forget_up(data: &Path) {
    let _ = std::fs::remove_file(up_file(data));
}

/// Whether the copy this process started has said so.
pub fn copy_is_up(data: &Path) -> bool {
    std::fs::read_to_string(up_file(data)).is_ok_and(|t| t.trim() == std::process::id().to_string())
}

#[cfg(windows)]
fn wait_for(pid: u32, longest: Duration) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE};
    unsafe {
        let h = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
        if !h.is_null() {
            WaitForSingleObject(h, longest.as_millis() as u32);
            CloseHandle(h);
        }
    }
}

#[cfg(not(windows))]
fn wait_for(pid: u32, longest: Duration) {
    let start = Instant::now();
    while Path::new(&format!("/proc/{pid}")).exists() && start.elapsed() < longest {
        std::thread::sleep(Duration::from_millis(30));
    }
}

/// The copy before this one has ended, if there was one.
pub fn wait_for_its_end() {
    if let Some(pid) = before() {
        wait_for(pid, Duration::from_secs(10));
    }
}

/// Before the first window: the copy before this one, and its web engine, are gone.
pub fn wait_for_the_one_before(app: &AppHandle) {
    static DONE: AtomicBool = AtomicBool::new(false);
    let (Some(pid), false) = (before(), DONE.swap(true, SeqCst)) else { return };
    wait_for(pid, Duration::from_secs(10));
    // The engine holds this file open as long as it runs, so until then it can't be removed.
    #[cfg(windows)]
    if let Ok(dir) = app.path().app_local_data_dir() {
        let (lock, start) = (dir.join("EBWebView").join("lockfile"), Instant::now());
        while lock.exists() && std::fs::remove_file(&lock).is_err() && start.elapsed() < Duration::from_secs(6) {
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    #[cfg(not(windows))]
    let _ = app;
    tray::trace("the one before is gone");
}

/// At most this many restarts within WINDOW seconds.
const MOST: usize = 3;
const WINDOW: u64 = 10 * 60;

/// The restarts to remember if one more is allowed now; None when there were too many lately.
fn allow(earlier: &[u64], now: u64) -> Option<Vec<u64>> {
    let mut recent: Vec<u64> = earlier.iter().copied().filter(|t| *t <= now && now - t < WINDOW).collect();
    if recent.len() >= MOST {
        return None;
    }
    recent.push(now);
    Some(recent)
}

/// Counts this restart. Not allowed either when it can't be written down: it could repeat forever.
fn count(file: &Path) -> bool {
    let earlier: Vec<u64> = std::fs::read_to_string(file).unwrap_or_default().lines().filter_map(|l| l.trim().parse().ok()).collect();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let Some(times) = allow(&earlier, now) else { return false };
    std::fs::write(file, times.iter().map(|t| format!("{t}\n")).collect::<String>()).is_ok()
}

fn page_lost(app: &AppHandle, why: String) {
    // One crash can be told more than once.
    static HANDLING: AtomicBool = AtomicBool::new(false);
    tray::trace(&why);
    if tray::closing(app) || HANDLING.swap(true, SeqCst) {
        return;
    }
    #[cfg(windows)]
    if unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetSystemMetrics(windows_sys::Win32::UI::WindowsAndMessaging::SM_SHUTTINGDOWN) } != 0 {
        return; // Windows is ending everything itself.
    }
    let app = app.clone();
    // Off the main thread: this comes from inside the web view's own event.
    std::thread::spawn(move || {
        let counted = app.path().app_data_dir().is_ok_and(|d| {
            let _ = std::fs::write(d.join("web-view-problem.txt"), &why);
            count(&d.join("web-view-restarts.txt"))
        });
        if counted {
            tauri::async_runtime::block_on(tray::start_over(&app));
            return;
        }
        app.dialog()
            .message("The part of WallReco that draws its window keeps crashing, so it has to close. Overlay and tuning tools (RivaTuner, for example) can cause this.")
            .title("WallReco")
            .kind(MessageDialogKind::Error)
            .blocking_show();
        app.exit(1);
    });
}

/// Watches the window's web engine from now on.
#[cfg(windows)]
pub fn watch(window: &WebviewWindow) {
    let (app, layer) = (window.app_handle().clone(), window.label() == crate::layer::NAME);
    let _ = window.with_webview(move |view| {
        use webview2_com::Microsoft::Web::WebView2::Win32::*;
        use webview2_com::ProcessFailedEventHandler;
        let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            unsafe { args.ProcessFailedKind(&mut kind)? };
            // WebView2 brings its other processes back by itself.
            if layer && kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                // Off this event: the window can't go from inside it.
                let app = app.clone();
                std::thread::spawn(move || {
                    let a = app.clone();
                    let _ = app.run_on_main_thread(move || crate::layer::lost(&a));
                });
            } else if matches!(kind, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED | COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) {
                page_lost(&app, format!("web view process ended, kind {}", kind.0));
            }
            Ok(())
        }));
        let mut token = 0i64;
        let _ = unsafe { view.controller().CoreWebView2().and_then(|core| core.add_ProcessFailed(&handler, &mut token)) };
    });
}

/// Watches the window's web engine from now on.
#[cfg(target_os = "linux")]
pub fn watch(window: &WebviewWindow) {
    let (app, layer) = (window.app_handle().clone(), window.label() == crate::layer::NAME);
    let _ = window.with_webview(move |view| {
        use webkit2gtk::WebViewExt;
        crate::pace::full_speed(&view.inner());
        view.inner().connect_web_process_terminated(move |_, reason| {
            if layer {
                // Off this event: the window can't go from inside it.
                let app = app.clone();
                gtk::glib::idle_add_local_once(move || crate::layer::lost(&app));
            } else {
                page_lost(&app, format!("web process ended: {reason:?}"));
            }
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn three_restarts_then_no_more() {
        let mut times = Vec::new();
        for now in [1_000, 1_010, 1_020] {
            times = allow(&times, now).expect("allowed");
        }
        assert_eq!(allow(&times, 1_030), None);
        // Old ones, and ones from before the clock was set back, are forgotten.
        assert_eq!(allow(&times, 1_000 + WINDOW), Some(vec![1_010, 1_020, 1_000 + WINDOW]));
        assert_eq!(allow(&[9_000, 9_001, 9_002], 1_000), Some(vec![1_000]));
    }
}
