//! Works around AMD's Windows driver (github.com/GPUOpen-Drivers/AMD-Gfx-Drivers/issues/123): when a
//! window alone covers a whole screen, Windows can leave its picture to the graphics card, and the
//! driver then stops updating the mouse pointer on that screen. It stays frozen there, or doesn't come
//! back from the other one. A second, all but invisible window on top makes Windows put the picture
//! together itself, as it does for windows that aren't full screen. Clicks go through it.

use std::sync::atomic::{AtomicIsize, Ordering::SeqCst};
use std::sync::OnceLock;
use windows_sys::Win32::Graphics::Gdi::{EnumDisplayDevicesW, DISPLAY_DEVICEW, DISPLAY_DEVICE_ATTACHED_TO_DESKTOP};
use windows_sys::Win32::System::SystemServices::SS_BLACKRECT;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, SetLayeredWindowAttributes, ShowWindow, LWA_ALPHA, SW_SHOWNOACTIVATE, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP,
};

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

static VEIL: AtomicIsize = AtomicIsize::new(0);

/// Over the whole screen, at 1/255 black. It belongs to `window`, so it goes wherever that goes.
pub fn enter(window: isize, x: i32, y: i32, width: i32, height: i32) {
    leave();
    let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
    unsafe {
        let veil = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, class.as_ptr(), std::ptr::null(), WS_POPUP | SS_BLACKRECT,
            x, y, width, height, window as _, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null(),
        );
        if !veil.is_null() {
            SetLayeredWindowAttributes(veil, 0, 1, LWA_ALPHA);
            ShowWindow(veil, SW_SHOWNOACTIVATE);
            VEIL.store(veil as isize, SeqCst);
        }
    }
}

pub fn leave() {
    let veil = VEIL.swap(0, SeqCst);
    if veil != 0 {
        unsafe { DestroyWindow(veil as _) };
    }
}
