//! The full-screen picture's own window, over the app, for Linux (layer.rs is the Windows one). On Wayland
//! that's a layer surface, what desktops make their panels and pop-ups with (KDE, COSMIC, Hyprland, Sway):
//! it covers one whole screen, nothing animates it, and the app stays the active window. Its page
//! (src/layer.tsx) is the same as on Windows. Elsewhere (GNOME, X11) the app's own window goes full screen.
//!
//! Wayland tells no window where it is. But the pointer is over the app when it clicks, and over the layer
//! right after: the difference between its places in the two is where the app is on the screen.

use gtk::prelude::*;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const NAME: &str = "layer";

/// Unused this long, it's closed for good, with the memory its page takes.
const KEEP: Duration = Duration::from_secs(120);

/// Closed, it stays on the screen this long: empty, and the pointer goes through it. Making its surface anew
/// for every look is hundreds of megabytes each time (at 4K), and the whole desktop stops for that.
const STAY: Duration = Duration::from_secs(20);

#[derive(Default)]
pub struct Layer {
    making: tokio::sync::Mutex<()>,
    /// Its page is up and listening.
    ready: AtomicBool,
    /// It's over the screen.
    open: AtomicBool,
    uses: AtomicU64,
    /// How often it was closed.
    stays: AtomicU64,
    /// The monitor it's on, as the desktop names it, while it's up.
    on: Mutex<Option<usize>>,
    /// Where the pointer was last over the app's page, and when.
    pointer: Mutex<Option<([f64; 2], Instant)>>,
    /// Told where the pointer is over the layer, once it is.
    entered: Mutex<Option<tokio::sync::oneshot::Sender<([f64; 2], Instant)>>>,
    /// The pointer is over the layer now.
    inside: AtomicBool,
    /// When the layer was last clicked.
    pressed: Mutex<Option<Instant>>,
    /// Off the screen for another program, for now.
    aside: AtomicBool,
    /// Where the app's page was on the screen when the pointer lay still.
    place: Mutex<Option<[f64; 2]>>,
}

type Window = *mut gtk::ffi::GtkWindow;

/// gtk-layer-shell, loaded at run time: the AppImage has it, and without it nothing breaks.
struct Shell {
    supported: unsafe extern "C" fn() -> i32,
    init: unsafe extern "C" fn(Window),
    namespace: unsafe extern "C" fn(Window, *const std::ffi::c_char),
    layer: unsafe extern "C" fn(Window, i32),
    monitor: unsafe extern "C" fn(Window, *mut gtk::gdk::ffi::GdkMonitor),
    anchor: unsafe extern "C" fn(Window, i32, i32),
    zone: unsafe extern "C" fn(Window, i32),
    keyboard: unsafe extern "C" fn(Window, i32),
}

const OVERLAY: i32 = 3;

fn shell() -> Option<&'static Shell> {
    static SHELL: OnceLock<Option<Shell>> = OnceLock::new();
    SHELL
        .get_or_init(|| {
            // SAFETY: the library's documented functions, with their documented signatures.
            unsafe {
                let l = libloading::Library::new("libgtk-layer-shell.so.0").ok()?;
                let s = Shell {
                    supported: *l.get(b"gtk_layer_is_supported\0").ok()?,
                    init: *l.get(b"gtk_layer_init_for_window\0").ok()?,
                    namespace: *l.get(b"gtk_layer_set_namespace\0").ok()?,
                    layer: *l.get(b"gtk_layer_set_layer\0").ok()?,
                    monitor: *l.get(b"gtk_layer_set_monitor\0").ok()?,
                    anchor: *l.get(b"gtk_layer_set_anchor\0").ok()?,
                    zone: *l.get(b"gtk_layer_set_exclusive_zone\0").ok()?,
                    keyboard: *l.get(b"gtk_layer_set_keyboard_mode\0").ok()?,
                };
                std::mem::forget(l);
                Some(s)
            }
        })
        .as_ref()
}

/// Main thread.
fn supported(main: &WebviewWindow) -> bool {
    main.gtk_window().is_ok_and(|w| w.display().backend().is_wayland()) && shell().is_some_and(|s| unsafe { (s.supported)() } != 0)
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

/// Follows the pointer over the app's page (once, from the start).
pub fn follow_pointer(main: &WebviewWindow) {
    let app = main.app_handle().clone();
    let _ = main.with_webview(move |view| {
        let view = view.inner();
        view.add_events(gtk::gdk::EventMask::POINTER_MOTION_MASK | gtk::gdk::EventMask::BUTTON_RELEASE_MASK);
        let at = move |app: &AppHandle, (x, y): (f64, f64)| *app.state::<Layer>().pointer.lock().unwrap() = Some(([x, y], Instant::now()));
        let a = app.clone();
        view.connect_motion_notify_event(move |_, e| {
            at(&a, e.position());
            gtk::glib::Propagation::Proceed
        });
        // Coming back from the layer it's here without having moved.
        let a = app.clone();
        // (And the window may have come from another monitor.)
        view.connect_map(crate::pace::follow);
        crate::pace::keep_following(&view);
        crate::pace::no_gtk_limit(&view);
        crate::wheel::smooth(&view);
        crate::pace::nothing_under(&view);
        view.connect_enter_notify_event(move |view, e| {
            crate::pace::follow(view);
            at(&a, e.position());
            gtk::glib::Propagation::Proceed
        });
        let a = app.clone();
        view.connect_leave_notify_event(move |_, _| {
            // Gone from the app, unless it's the layer that took it.
            let state = a.state::<Layer>();
            if !state.open.load(SeqCst) {
                *state.pointer.lock().unwrap() = None;
            }
            gtk::glib::Propagation::Proceed
        });
    });
}

/// Ok(false): not on this desktop.
async fn prepare(app: &AppHandle) -> Result<bool, String> {
    let state = app.state::<Layer>();
    let _one = state.making.lock().await;
    if app.get_webview_window(NAME).is_none() {
        let main = app.get_webview_window("main").ok_or("no window")?;
        if !on_main(app, move |_| supported(&main)).await.unwrap_or(false) {
            return Ok(false);
        }
        state.ready.store(false, SeqCst);
        let layer = WebviewWindowBuilder::new(app, NAME, WebviewUrl::App("index.html".into()))
            .title("WallReco full screen")
            .visible(false)
            .focused(false)
            .decorations(false)
            .transparent(true)
            .skip_taskbar(true)
            .build()
            .map_err(|e| e.to_string())?;
        crate::recovery::watch(&layer);
        let made = on_main(app, move |app| {
            let (window, s) = (layer.gtk_window().ok()?, shell()?);
            // It was made as an ordinary window, with room for a shadow.
            window.unrealize();
            window.set_titlebar(None::<&gtk::Widget>);
            let raw: Window = window.upcast_ref::<gtk::Window>().as_ptr();
            // SAFETY: a window that isn't on the screen yet, on the main thread.
            unsafe {
                (s.init)(raw);
                // KDE's name for what it doesn't animate.
                (s.namespace)(raw, c"on-screen-display".as_ptr());
                (s.layer)(raw, OVERLAY);
                (0..4).for_each(|edge| (s.anchor)(raw, edge, 1));
                // Over the panels as well.
                (s.zone)(raw, -1);
                // The keyboard stays with the app, which stays the active window.
                (s.keyboard)(raw, 0);
            }
            layer
                .with_webview(move |view| {
                    let view = view.inner();
                    crate::pace::nothing_under(&view);
                    crate::pace::no_gtk_limit(&view);
                    view.add_events(gtk::gdk::EventMask::BUTTON_PRESS_MASK | gtk::gdk::EventMask::ENTER_NOTIFY_MASK | gtk::gdk::EventMask::LEAVE_NOTIFY_MASK | gtk::gdk::EventMask::POINTER_MOTION_MASK);
                    let here = |app: &AppHandle, (x, y): (f64, f64)| {
                        let state = app.state::<Layer>();
                        state.inside.store(true, SeqCst);
                        let waiting = state.entered.lock().unwrap().take();
                        if let Some(tell) = waiting {
                            let _ = tell.send(([x, y], Instant::now()));
                        }
                    };
                    let a = app.clone();
                    view.connect_enter_notify_event(move |_, e| {
                        here(&a, e.position());
                        gtk::glib::Propagation::Proceed
                    });
                    let a = app.clone();
                    view.connect_motion_notify_event(move |_, e| {
                        here(&a, e.position());
                        gtk::glib::Propagation::Proceed
                    });
                    let a = app.clone();
                    view.connect_button_press_event(move |_, _| {
                        *a.state::<Layer>().pressed.lock().unwrap() = Some(Instant::now());
                        gtk::glib::Propagation::Proceed
                    });
                    let a = app.clone();
                    view.connect_leave_notify_event(move |_, _| {
                        a.state::<Layer>().inside.store(false, SeqCst);
                        gtk::glib::Propagation::Proceed
                    });
                })
                .ok()
        })
        .await
        .flatten();
        if made.is_none() {
            destroy(app);
            return Ok(false);
        }
    }
    let start = Instant::now();
    while !state.ready.load(SeqCst) {
        if start.elapsed() > Duration::from_secs(6) {
            return Err("its page didn't come up".into());
        }
        tokio::time::sleep(Duration::from_millis(8)).await;
    }
    clean_up_later(app);
    Ok(true)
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
    *app.state::<Layer>().on.lock().unwrap() = None;
    if let Some(w) = app.get_webview_window(NAME) {
        let _ = w.destroy();
    }
}

/// Where the app's page is on the screen. A pointer on the move is a little further along when the layer
/// gets it: then the place it had when the pointer lay still counts, if that's close.
fn page_place(over_app: ([f64; 2], Instant), over_layer: ([f64; 2], Instant), still: &mut Option<[f64; 2]>) -> [f64; 2] {
    let now = [over_layer.0[0] - over_app.0[0], over_layer.0[1] - over_app.0[1]];
    if over_layer.1.duration_since(over_app.1) > Duration::from_millis(50) {
        *still = Some(now);
        return now;
    }
    still.filter(|s| (s[0] - now[0]).abs().max((s[1] - now[1]).abs()) < 24.0).unwrap_or(now)
}

/// Over the whole screen, still empty: the page's place on that screen (none: not known) and its size.
type Place = (Option<f64>, Option<f64>, f64, f64);

async fn open(app: &AppHandle) -> Result<Option<Place>, String> {
    if !prepare(app).await? {
        return Ok(None);
    }
    let state = app.state::<Layer>();
    state.uses.fetch_add(1, SeqCst);
    let (tell, entered) = tokio::sync::oneshot::channel();
    *state.entered.lock().unwrap() = Some(tell);
    crate::tray::trace("layer opens");
    let screen = on_main(app, |app| {
        let (main, layer) = (app.get_webview_window("main")?.gtk_window().ok()?, app.get_webview_window(NAME)?.gtk_window().ok()?);
        let monitor = main.display().monitor_at_window(&main.window()?)?;
        let (size, scale) = (monitor.geometry(), main.scale_factor() as f64);
        app.state::<Layer>().open.store(true, SeqCst);
        let state = app.state::<Layer>();
        let (this, before) = (monitor.as_ptr() as usize, *state.on.lock().unwrap());
        if before.is_some_and(|b| b != this) {
            layer.hide();
        }
        if before != Some(this) || !layer.is_visible() {
            unsafe { (shell()?.monitor)(layer.upcast_ref::<gtk::Window>().as_ptr(), monitor.as_ptr()) };
            layer.show_all();
            *state.on.lock().unwrap() = Some(this);
        }
        solid(&layer, true);
        Some((size.width() as f64, size.height() as f64, scale))
    })
    .await
    .flatten()
    .ok_or("couldn't show it")?;
    let over_app = *state.pointer.lock().unwrap();
    look_again(app).await;
    let over_layer = tokio::time::timeout(Duration::from_millis(400), entered).await.ok().and_then(Result::ok);
    let place = over_app.zip(over_layer).map(|(a, l)| page_place(a, l, &mut state.place.lock().unwrap()));
    crate::tray::trace(&format!("layer up, app's page at {place:?}"));
    let (w, h, scale) = screen;
    Ok(Some((place.map(|p| p[0] * scale), place.map(|p| p[1] * scale), w * scale, h * scale)))
}

/// Main thread. Off the screen.
pub fn hide(app: &AppHandle) {
    let state = app.state::<Layer>();
    if !state.open.swap(false, SeqCst) {
        return;
    }
    state.inside.store(false, SeqCst);
    state.aside.store(false, SeqCst);
    let main = app.get_webview_window("main").and_then(|m| m.gtk_window().ok()).is_some_and(|w| w.is_active());
    if !main {
        off(app);
    } else if let Some(w) = app.get_webview_window(NAME).and_then(|l| l.gtk_window().ok()) {
        solid(&w, false);
        let (app, mine) = (app.clone(), state.stays.fetch_add(1, SeqCst) + 1);
        tauri::async_runtime::spawn(async move {
            look_again(&app).await;
            tokio::time::sleep(STAY).await;
            on_main(&app, move |app| {
                let state = app.state::<Layer>();
                if state.stays.load(SeqCst) == mine && !state.open.load(SeqCst) {
                    off(&app);
                }
            })
            .await;
        });
    }
    crate::tray::trace("layer closed");
}

/// Main thread. The pointer lands on it, or goes through.
fn solid(layer: &gtk::ApplicationWindow, on: bool) {
    if let Some(w) = layer.window() {
        let all = gtk::cairo::RectangleInt::new(0, 0, i16::MAX as i32, i16::MAX as i32);
        let region = if on { gtk::cairo::Region::create_rectangle(&all) } else { gtk::cairo::Region::create() };
        w.input_shape_combine_region(&region, 0, 0);
        // It counts from the next picture on.
        layer.queue_draw();
    }
}

thread_local! {
    /// One see-through pixel. A desktop looks again at what's under the pointer when a surface comes or
    /// goes, but not when one starts taking the pointer.
    static SPECK: std::cell::RefCell<Option<gtk::Window>> = const { std::cell::RefCell::new(None) };
}

/// Main thread.
fn speck(on: bool) {
    SPECK.with(|speck| {
        let mut speck = speck.borrow_mut();
        if speck.is_none() {
            let Some(s) = shell() else { return };
            let w = gtk::Window::new(gtk::WindowType::Toplevel);
            w.set_app_paintable(true);
            w.set_visual(gtk::prelude::WidgetExt::screen(&w).and_then(|s| s.rgba_visual()).as_ref());
            w.set_size_request(1, 1);
            w.set_accept_focus(false);
            let raw: Window = w.as_ptr();
            // SAFETY: as in `prepare`.
            unsafe {
                (s.init)(raw);
                (s.namespace)(raw, c"on-screen-display".as_ptr());
                (s.layer)(raw, OVERLAY);
                (s.anchor)(raw, 0, 1);
                (s.anchor)(raw, 2, 1);
                (s.zone)(raw, -1);
                (s.keyboard)(raw, 0);
            }
            *speck = Some(w);
        }
        if let Some(w) = speck.as_ref() {
            if on { w.show_all() } else { w.hide() }
        }
    });
}

/// The layer's new shape is on the screen by the next picture: then the desktop looks again.
async fn look_again(app: &AppHandle) {
    tokio::time::sleep(Duration::from_millis(24)).await;
    on_main(app, |app| speck(app.state::<Layer>().open.load(SeqCst))).await;
}

/// Main thread. Its surface goes, and with it the memory.
fn off(app: &AppHandle) {
    if app.state::<Layer>().on.lock().unwrap().take().is_none() {
        return;
    }
    if let Some(w) = app.get_webview_window(NAME).and_then(|l| l.gtk_window().ok()) {
        w.hide();
    }
    speck(false);
    crate::tray::trace("layer off the screen");
    clean_up_later(app);
}

/// Another program was brought to the front on this screen: the picture makes way until the app is back.
/// (The pointer on another screen means it's that one that's being used.) A click on the picture takes the
/// keyboard from the app as well, on some desktops: then it's given back, for Esc.
pub fn main_focused(app: &AppHandle, on: bool) {
    let state = app.state::<Layer>();
    if !state.open.load(SeqCst) {
        // Empty, it has no business over another program.
        if !on {
            off(app);
        }
        return;
    }
    if on {
        if state.aside.swap(false, SeqCst) {
            if let Some(w) = app.get_webview_window(NAME).and_then(|l| l.gtk_window().ok()) {
                w.show_all();
            }
        }
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // The click itself can come a little after this.
        for last in [false, false, false, false, true] {
            tokio::time::sleep(Duration::from_millis(40)).await;
            let settled = on_main(&app, move |app| {
                let state = app.state::<Layer>();
                let (Some(main), Some(layer)) = (app.get_webview_window("main").and_then(|w| w.gtk_window().ok()), app.get_webview_window(NAME).and_then(|l| l.gtk_window().ok())) else { return true };
                if !state.open.load(SeqCst) || main.is_active() {
                    return true;
                }
                if state.pressed.lock().unwrap().is_some_and(|p| p.elapsed() < Duration::from_millis(900)) {
                    crate::tray::trace("the picture was clicked");
                    main.present();
                    return true;
                }
                if last && state.inside.load(SeqCst) {
                    crate::tray::trace("the picture makes way");
                    state.aside.store(true, SeqCst);
                    layer.hide();
                }
                last
            })
            .await;
            if settled != Some(false) {
                break;
            }
        }
    });
}

/// Its page's process ended: without it, the app carries on.
pub fn lost(app: &AppHandle) {
    hide(app);
    destroy(app);
    let _ = app.emit_to("main", "to-main", serde_json::json!({ "t": "closed" }));
}

#[tauri::command]
pub async fn layer_prepare(app: AppHandle) -> Result<bool, String> {
    prepare(&app).await
}
#[tauri::command]
pub async fn layer_open(app: AppHandle) -> Result<Option<Place>, String> {
    open(&app).await
}
#[tauri::command]
pub async fn layer_close(app: AppHandle) {
    on_main(&app, |app| hide(&app)).await;
}
#[tauri::command]
pub fn layer_ready(app: AppHandle) {
    app.state::<Layer>().ready.store(true, SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn where_the_app_is() {
        let (t, ms) = (Instant::now(), Duration::from_millis);
        let mut still = None;
        // The mouse on the move, nothing known yet: as good as it gets.
        assert_eq!(page_place(([100.0, 50.0], t), ([303.0, 170.0], t + ms(5)), &mut still), [203.0, 120.0]);
        assert_eq!(page_place(([100.0, 50.0], t), ([300.0, 170.0], t + ms(90)), &mut still), [200.0, 120.0]);
        assert_eq!(page_place(([100.0, 50.0], t), ([306.0, 171.0], t + ms(5)), &mut still), [200.0, 120.0]);
        // The window was moved since.
        assert_eq!(page_place(([100.0, 50.0], t), ([500.0, 171.0], t + ms(5)), &mut still), [400.0, 121.0]);
    }
}
