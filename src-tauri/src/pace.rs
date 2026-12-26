//! How often WebKit draws. Left alone it's near 60 pictures a second whatever the monitor does, for two
//! reasons: it prefers that (55 on a 165 Hz monitor), and where it can't tell which of the graphics card's
//! outputs the monitor is, it goes by a clock of its own that knows only 60. It can't tell when the desktop
//! and the driver give the monitor's size in different millimeters, which KDE and the kernel often do. (WebKit
//! after 2.52 runs that clock at the monitor's rate too.)

use gtk::prelude::*;
use std::cell::{Cell, RefCell};
use std::sync::atomic::{AtomicU32, Ordering::Relaxed};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// The monitor's rate, in thousandths of a hertz; 0 if it isn't known.
static RATE: AtomicU32 = AtomicU32::new(0);

/// Main thread. The rate of the monitor this is on, from now on.
pub fn follow(widget: &impl IsA<gtk::Widget>) {
    let Some(window) = widget.window() else { return };
    let rate = window.display().monitor_at_window(&window).map_or(0, |m| m.refresh_rate());
    // Anything odd leaves WebKit's own.
    let rate = if (30_000..=1_000_000).contains(&rate) { rate as u32 } else { 0 };
    if RATE.swap(rate, Relaxed) != rate {
        crate::tray::trace(&format!("monitor at {} Hz", rate as f64 / 1000.0));
    }
}

/// How long the monitor shows a picture, in microseconds.
pub fn picture() -> i64 {
    match RATE.load(Relaxed) {
        0 => 16_667,
        rate => 1_000_000_000 / rate as i64,
    }
}

/// What WebKit calls its wish to stay near 60.
const NEAR_60: &std::ffi::CStr = c"PreferPageRenderingUpdatesNear60FPS";

/// Main thread. As many pictures as the monitor shows, not near 60.
pub fn full_speed(view: &webkit2gtk::WebView) {
    use gtk::glib::translate::ToGlibPtr;
    use webkit2gtk::WebViewExt;
    let Some(settings) = WebViewExt::settings(view) else { return };
    // SAFETY: the settings outlive the call.
    let near = unsafe { not_near_60(settings.to_glib_none().0) };
    crate::tray::trace(if near == Some(false) { "WebKit goes by the monitor" } else { "WebKit stays near 60 pictures a second" });
}

/// Whether WebKit still wants to stay near 60 afterwards; None if it doesn't know the wish by this name.
///
/// # Safety
/// The settings must be WebKit's, or null to only look for the name.
unsafe fn not_near_60(settings: *mut webkit2gtk_sys::WebKitSettings) -> Option<bool> {
    use webkit2gtk_sys::*;
    // The list is ours until it's let go, and its features live as long as it does.
    let all = webkit_settings_get_all_features();
    if all.is_null() {
        return None;
    }
    let mut still = None;
    for i in 0..webkit_feature_list_get_length(all) {
        let feature = webkit_feature_list_get(all, i);
        let name = webkit_feature_get_identifier(feature);
        if !name.is_null() && std::ffi::CStr::from_ptr(name) == NEAR_60 {
            still = Some(true);
            if !settings.is_null() {
                webkit_settings_set_feature_enabled(settings, feature, 0);
                still = Some(webkit_settings_get_feature_enabled(settings, feature) != 0);
            }
        }
    }
    webkit_feature_list_unref(all);
    still
}

/// GTK's own limit of 60 pictures a second. GTK lets the next one wait for a refresh interval, and learns
/// that interval only from windows it draws with the processor; for one drawn with OpenGL, as the page is,
/// it stays at a fixed 16.667 ms whatever the monitor does. Here it's told, for every picture. Half the
/// monitor's interval: WebKit already makes one picture per refresh, and GTK's share is to hand it over at
/// once, not to wait for a clock of its own that isn't in step with the monitor.
pub fn no_gtk_limit(view: &impl IsA<gtk::Widget>) {
    let done = Cell::new(false);
    view.connect_draw(move |v, _| {
        if !done.get() {
            if let Some(clock) = v.frame_clock() {
                done.set(true);
                clock.connect_after_paint(|clock| {
                    if RATE.load(Relaxed) > 0 {
                        if let Some(timings) = clock.current_timings() {
                            tell_interval(&timings, picture() / 2);
                        }
                    }
                });
            }
        }
        gtk::glib::Propagation::Proceed
    });
}

/// The start of GTK 3's GdkFrameTimings (gdkframeclockprivate.h; the same in all of 3.24).
#[repr(C)]
struct Timings {
    ref_count: u32,
    frame_counter: i64,
    cookie: u64,
    frame_time: i64,
    smoothed_frame_time: i64,
    drawn_time: i64,
    presentation_time: i64,
    refresh_interval: i64,
}

/// Fills in the interval GTK left at 0. Only where the fields are where they're expected: GTK's own
/// functions have to say the same as what's read here, before and after.
fn tell_interval(timings: &gtk::gdk::FrameTimings, interval: i64) -> bool {
    use gtk::glib::translate::ToGlibPtr;
    let raw: *mut gtk::gdk::ffi::GdkFrameTimings = timings.to_glib_none().0;
    // SAFETY: GTK's live timings, on its own thread; at least this long in GTK 3.24, and checked below.
    unsafe {
        use gtk::gdk::ffi::*;
        let t = raw as *mut Timings;
        let known = (*t).frame_counter == gdk_frame_timings_get_frame_counter(raw)
            && (*t).frame_time == gdk_frame_timings_get_frame_time(raw)
            && (*t).presentation_time == gdk_frame_timings_get_presentation_time(raw)
            && (*t).refresh_interval == gdk_frame_timings_get_refresh_interval(raw)
            && (*t).frame_time != 0;
        if !known || (*t).refresh_interval != 0 {
            return false; // (or GTK knows it itself)
        }
        (*t).refresh_interval = interval;
        if gdk_frame_timings_get_refresh_interval(raw) != interval {
            (*t).refresh_interval = 0;
            return false;
        }
        true
    }
}

/// Keeps `follow` up to date while the page draws: Wayland doesn't say so when a window moves to another
/// monitor. Looked up once a second at most.
pub fn keep_following(view: &impl IsA<gtk::Widget>) {
    let last = Cell::new(None::<std::time::Instant>);
    view.connect_draw(move |v, _| {
        if last.get().is_none_or(|t| t.elapsed().as_millis() >= 1000) {
            last.set(Some(std::time::Instant::now()));
            follow(v);
        }
        gtk::glib::Propagation::Proceed
    });
}

/// Watches whether the refreshes WebKit waits for are those of the monitor the window is on. WebKit
/// picks a monitor when the window opens, and on Wayland it can be another one: with a 60 Hz monitor
/// next to a 165 Hz one the page ran at 60 on the fast one. Then its own clock takes over, at the rate
/// of the window's monitor.
#[derive(Default)]
struct Check {
    /// The window's monitor when this began (thousandths of a hertz).
    rate: u32,
    last: Option<Instant>,
    /// Time between refreshes, added up, and how many.
    total: Duration,
    count: u32,
    /// Some: the refreshes are another monitor's, and the next one of our own is due then.
    own: Option<Instant>,
}

impl Check {
    /// The rate is this now: what was found out about another one doesn't count.
    fn begin(&mut self, rate: u32) {
        if self.rate != rate {
            *self = Self { rate, ..Self::default() };
        }
    }
    /// A refresh came. True: these can't be this monitor's.
    fn came(&mut self, now: Instant) -> bool {
        if let Some(last) = self.last.replace(now) {
            let gap = now - last;
            // (Longer: WebKit had stopped listening, or the screen was off.)
            if gap < Duration::from_millis(60) {
                self.total += gap;
                self.count += 1;
            }
        }
        if self.count < 24 {
            return false;
        }
        let hz = self.count as f64 / self.total.as_secs_f64().max(1e-6);
        (self.total, self.count) = (Duration::ZERO, 0);
        let wanted = self.rate as f64 / 1000.0;
        let wrong = !(wanted * 0.93..=wanted * 1.07).contains(&hz);
        if wrong {
            crate::tray::trace(&format!("WebKit goes by a {hz:.0} Hz monitor, the window's has {wanted:.0} Hz: going by the window's"));
        }
        wrong
    }
}
thread_local! {
    /// One for each of WebKit's clocks: each waits on a thread of its own, and for a while after the window
    /// moved to another monitor there are two.
    static CHECK: RefCell<Check> = RefCell::default();
}

/// When the next refresh is due (a stall doesn't cause a burst afterwards).
fn next_due(due: Instant, now: Instant, period: Duration) -> Instant {
    if due + period <= now { now + period } else { due + period }
}

/// drmVBlank: the request (kind, sequence, signal) and the reply share memory.
#[repr(C)]
pub struct VBlank {
    kind: u32,
    sequence: u32,
    signal_or_seconds: libc::c_ulong,
    microseconds: libc::c_long,
}

/// The program's own `drmWaitVBlank`, found by WebKit before libdrm's: the same, unless the refreshes it waits for
/// are another monitor's.
///
/// # Safety
/// As libdrm's.
#[no_mangle]
pub unsafe extern "C" fn drmWaitVBlank(fd: libc::c_int, vblank: *mut VBlank) -> libc::c_int {
    type Wait = unsafe extern "C" fn(libc::c_int, *mut VBlank) -> libc::c_int;
    static REAL: OnceLock<Option<Wait>> = OnceLock::new();
    // (Sequence 1 is WebKit's "wake me at the next refresh".)
    let (next, rate) = (vblank.as_ref().is_some_and(|v| v.sequence == 1), RATE.load(Relaxed));
    if next && rate > 0 {
        let wait = CHECK.with(|check| {
            let mut check = check.borrow_mut();
            check.begin(rate);
            let due = next_due(check.own?, Instant::now(), Duration::from_nanos(1_000_000_000_000 / rate as u64));
            check.own = Some(due);
            Some(due)
        });
        if let Some(due) = wait {
            std::thread::sleep(due.saturating_duration_since(Instant::now()));
            return 0;
        }
    }
    let real = REAL.get_or_init(|| std::mem::transmute(libc::dlsym(libc::RTLD_NEXT, c"drmWaitVBlank".as_ptr())));
    let result = real.map(|f| f(fd, vblank)).unwrap_or(-1);
    if next && rate > 0 && result == 0 {
        CHECK.with(|check| {
            let (mut check, now) = (check.borrow_mut(), Instant::now());
            if check.came(now) {
                check.own = Some(now);
            }
        });
    }
    result
}

type TexParameter = unsafe extern "C" fn(u32, i32, u32, *mut i32);

/// GTK's way of asking the graphics card about a picture, and what's there while the layer isn't being drawn.
static ASK: std::sync::OnceLock<Option<usize>> = std::sync::OnceLock::new();
static ASKED: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

unsafe extern "C" fn no_alpha(target: u32, level: i32, name: u32, value: *mut i32) {
    const GL_TEXTURE_ALPHA_SIZE: u32 = 0x805F;
    // SAFETY: what was there, called as it was going to be.
    // It has to be back in its place meanwhile: the first one ever looks up the real one, puts that there, and
    // calls whatever is there.
    let Some(place) = ASK.get().copied().flatten().map(|p| p as *mut usize) else { return };
    let ours = *place;
    *place = ASKED.load(Relaxed);
    let ask: TexParameter = std::mem::transmute(*place);
    ask(target, level, name, value);
    ASKED.store(*place, Relaxed);
    *place = ours;
    if name == GL_TEXTURE_ALPHA_SIZE && !value.is_null() {
        *value = 0;
    }
}

/// Main thread. For a page that has nothing of the window's own under it: puts its picture on the screen as it is.
/// GTK sees the picture could be see-through and, every time, first sends the graphics card a blank one of the
/// window's size to put under it, from ordinary memory: 92 MB each for a full screen at 4K, too slow for smooth
/// motion. Told that it isn't, GTK copies the picture alone, and its see-through parts still are.
pub fn nothing_under(view: &impl IsA<gtk::Widget>) {
    let place = *ASK.get_or_init(|| {
        // SAFETY: GTK has it loaded for as long as the program runs; it holds a function's address.
        unsafe {
            let lib = libloading::os::unix::Library::open(Some("libepoxy.so.0"), libc::RTLD_NOW | libc::RTLD_NOLOAD).ok()?;
            let place = *lib.get::<*mut usize>(b"epoxy_glGetTexLevelParameteriv\0").ok()? as usize;
            std::mem::forget(lib);
            Some(place)
        }
    });
    let Some(place) = place else { return };
    let ours = no_alpha as TexParameter as usize;
    // SAFETY: only GTK's drawing uses it, on this thread; it's put back as soon as the page is drawn.
    view.connect_draw(move |_, _| {
        let place = place as *mut usize;
        unsafe {
            if *place != ours {
                ASKED.store(*place, Relaxed);
                *place = ours;
            }
        }
        gtk::glib::Propagation::Proceed
    });
    view.connect_local("draw", true, move |_| {
        let place = place as *mut usize;
        unsafe {
            if *place == ours {
                *place = ASKED.load(Relaxed);
            }
        }
        Some(false.into())
    });
}

/// WebKit's clock waits this long, on a thread of this name.
const TICK: libc::c_long = 1_000_000_000 / 60 / 1_000_000 * 1_000_000;
const CLOCK: &std::ffi::CStr = c"VBlankMonitor";

thread_local! {
    static IS_CLOCK: Cell<Option<bool>> = const { Cell::new(None) };
    static NEXT: Cell<i128> = const { Cell::new(0) };
}

fn is_clock() -> bool {
    IS_CLOCK.with(|is| {
        is.get().unwrap_or_else(|| {
            let mut name = [0 as libc::c_char; 16];
            // SAFETY: 16 bytes is what it asks for, and it ends them with a zero.
            let known = unsafe { libc::pthread_getname_np(libc::pthread_self(), name.as_mut_ptr(), name.len()) } == 0;
            let yes = known && unsafe { std::ffi::CStr::from_ptr(name.as_ptr()) } == CLOCK;
            is.set(Some(yes));
            yes
        })
    })
}

/// When the next picture's due: one step on from the last, or from now after a pause.
fn due(last: i128, now: i128, rate: u32) -> i128 {
    let step = 1_000_000_000_000 / rate as i128;
    if last > now + step || now - last > step { now + step } else { last + step }
}

/// The program's own `nanosleep`, found by its libraries before the system's. It's the system's in all but one
/// case: WebKit's clock, which waits as the monitor needs it.
///
/// # Safety
/// As the system's.
#[no_mangle]
pub unsafe extern "C" fn nanosleep(time: *const libc::timespec, left: *mut libc::timespec) -> libc::c_int {
    let rate = RATE.load(Relaxed);
    let failed = if rate != 0 && !time.is_null() && (*time).tv_sec == 0 && (*time).tv_nsec == TICK && is_clock() {
        let mut t: libc::timespec = std::mem::zeroed();
        libc::clock_gettime(libc::CLOCK_MONOTONIC, &mut t);
        let next = due(NEXT.get(), t.tv_sec as i128 * 1_000_000_000 + t.tv_nsec as i128, rate);
        NEXT.set(next);
        t.tv_sec = (next / 1_000_000_000) as _;
        t.tv_nsec = (next % 1_000_000_000) as _;
        libc::clock_nanosleep(libc::CLOCK_MONOTONIC, libc::TIMER_ABSTIME, &t, std::ptr::null_mut())
    } else {
        libc::clock_nanosleep(libc::CLOCK_REALTIME, 0, time, left)
    };
    if failed == 0 {
        return 0;
    }
    *libc::__errno_location() = failed;
    -1
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Asks the WebKit that's here: a wrong name would do nothing, and nobody would see.
    #[test]
    fn webkit_knows_the_wish() {
        // SAFETY: only looks. (Settings of its own need a screen.)
        assert_eq!(unsafe { not_near_60(std::ptr::null_mut()) }, Some(true));
    }

    #[test]
    fn keeps_the_monitors_step() {
        let step = 6_060_606;
        assert_eq!(due(0, 1_000_000_000, 165_000), 1_000_000_000 + step);
        // A late wake-up doesn't move the ones after it.
        assert_eq!(due(1_000_000_000, 1_000_300_000, 165_000), 1_000_000_000 + step);
        // After a pause it starts over.
        assert_eq!(due(1_000_000_000, 1_100_000_000, 165_000), 1_100_000_000 + step);
        assert_eq!(TICK, 16_000_000);
    }

    #[test]
    fn another_monitors_refreshes_are_noticed() {
        let run = |hz: f64, rate: u32| {
            let (mut c, mut t) = (Check::default(), Instant::now());
            c.begin(rate);
            (0..60).any(|i| {
                // (a little uneven, and a pause in the middle)
                t += Duration::from_secs_f64(1.0 / hz + if i % 2 == 0 { 0.0004 } else { -0.0004 } + if i == 30 { 2.0 } else { 0.0 });
                c.came(t)
            })
        };
        assert!(run(60.0, 165_000)); // the slow monitor's clock on the fast one
        assert!(run(165.0, 60_000)); // and the other way round
        assert!(run(82.5, 165_000));
        assert!(!run(165.0, 164_998));
        assert!(!run(59.94, 60_000));
        assert!(!run(143.973, 143_973));
    }
}
