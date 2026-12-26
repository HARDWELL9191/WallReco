//! How often WebKit draws. Left alone it's near 60 pictures a second whatever the monitor does, for two
//! reasons: it prefers that (55 on a 165 Hz monitor), and where it can't tell which of the graphics card's
//! outputs the monitor is, it goes by a clock of its own that knows only 60. It can't tell when the desktop
//! and the driver give the monitor's size in different millimeters, which KDE and the kernel often do. (WebKit
//! after 2.52 runs that clock at the monitor's rate too.)

use gtk::prelude::*;
use std::cell::Cell;
use std::sync::atomic::{AtomicU32, Ordering::Relaxed};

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

/// Main thread. As many pictures as the monitor shows, not near 60.
pub fn full_speed(view: &webkit2gtk::WebView) {
    use gtk::glib::translate::ToGlibPtr;
    use webkit2gtk::WebViewExt;
    use webkit2gtk_sys::*;
    let Some(settings) = WebViewExt::settings(view) else { return };
    // SAFETY: the list is ours until it's let go, its features live as long as it does, and the settings outlive the call.
    unsafe {
        let all = webkit_settings_get_all_features();
        if all.is_null() {
            return;
        }
        for i in 0..webkit_feature_list_get_length(all) {
            let feature = webkit_feature_list_get(all, i);
            let name = webkit_feature_get_identifier(feature);
            if !name.is_null() && std::ffi::CStr::from_ptr(name) == c"PreferPageRenderingUpdatesNear60FPSEnabled" {
                webkit_settings_set_feature_enabled(settings.to_glib_none().0, feature, 0);
            }
        }
        webkit_feature_list_unref(all);
    }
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
}
