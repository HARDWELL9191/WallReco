//! Works around AMD's Windows driver (since 26.9.2, github.com/GPUOpen-Drivers/AMD-Gfx-Drivers/issues/123):
//! once a still picture covers a whole screen, the driver shows it without Windows composing it and
//! stops updating the mouse pointer there. It stays frozen on the picture, or doesn't come back from
//! the other screen. So on AMD cards the picture always goes through Windows' own composing.

use std::sync::atomic::{AtomicIsize, Ordering::SeqCst};
use std::sync::OnceLock;
use windows_sys::Win32::Graphics::Gdi::{EnumDisplayDevicesW, DISPLAY_DEVICEW, DISPLAY_DEVICE_ATTACHED_TO_DESKTOP};
use windows_sys::Win32::System::SystemServices::SS_BLACKRECT;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, SetWindowPos, ShowWindow, SWP_NOACTIVATE, SWP_NOSENDCHANGING, SWP_NOZORDER, SW_SHOWNOACTIVATE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
};

/// Wry's own defaults (setting any replaces them), and no DirectComposition: the web page then can't
/// be handed to the driver directly.
pub const BROWSER: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-direct-composition";

/// A screen is connected to an AMD card. (WALLRECO_AMD=1: as if, for the build's check.)
pub fn present() -> bool {
    static FOUND: OnceLock<bool> = OnceLock::new();
    *FOUND.get_or_init(|| {
        if std::env::var_os("WALLRECO_AMD").is_some() {
            return true;
        }
        (0..32).any(|i| unsafe {
            let mut d: DISPLAY_DEVICEW = std::mem::zeroed();
            d.cb = std::mem::size_of::<DISPLAY_DEVICEW>() as u32;
            if EnumDisplayDevicesW(std::ptr::null(), i, &mut d, 0) == 0 || d.StateFlags & DISPLAY_DEVICE_ATTACHED_TO_DESKTOP == 0 {
                return false;
            }
            let name = String::from_utf16_lossy(&d.DeviceString).to_ascii_uppercase();
            name.contains("AMD") || name.contains("RADEON")
        })
    })
}

static LINE: AtomicIsize = AtomicIsize::new(0);

/// Full screen, but one row short of covering it, with a black line of its own over the bottom two.
/// The line belongs to the window, so it goes wherever that goes.
pub fn enter(window: isize, x: i32, y: i32, width: i32, height: i32) {
    leave();
    let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
    unsafe {
        SetWindowPos(window as _, std::ptr::null_mut(), x, y, width, height - 1, SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING);
        let line = CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, class.as_ptr(), std::ptr::null(), WS_POPUP | SS_BLACKRECT,
            x, y + height - 2, width, 2, window as _, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null(),
        );
        if !line.is_null() {
            ShowWindow(line, SW_SHOWNOACTIVATE);
            LINE.store(line as isize, SeqCst);
        }
    }
}

pub fn leave() {
    let line = LINE.swap(0, SeqCst);
    if line != 0 {
        unsafe { DestroyWindow(line as _) };
    }
}
