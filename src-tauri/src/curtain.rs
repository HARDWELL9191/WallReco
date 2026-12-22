//! Going in and out of full screen without showing the change itself. Windows moves the window at once,
//! but the web page needs up to a quarter second to follow, and until then shows its old self in the
//! wrong size. So a still picture of the page covers its place until the page has caught up.

use std::sync::atomic::{AtomicIsize, Ordering::SeqCst};
use std::time::Duration;
use tauri::AppHandle;
use windows_sys::Win32::Foundation::{POINT, SIZE};
use windows_sys::Win32::Graphics::Dwm::DwmFlush;
use windows_sys::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject, AC_SRC_OVER, BLENDFUNCTION, SRCCOPY,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, ShowWindow, UpdateLayeredWindow, SW_SHOWNOACTIVATE, ULW_ALPHA, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
    WS_POPUP,
};

static CURTAIN: AtomicIsize = AtomicIsize::new(0);

fn blend(alpha: u8) -> BLENDFUNCTION {
    BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: alpha, AlphaFormat: 0 }
}

/// Main thread. This part of the screen as it is now, over itself; clicks go through.
pub fn up(app: &AppHandle, x: i32, y: i32, width: i32, height: i32) {
    drop_now();
    let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
    let shown = unsafe {
        let window = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST, class.as_ptr(), std::ptr::null(), WS_POPUP,
            x, y, width, height, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null(),
        );
        if window.is_null() {
            return;
        }
        let screen = GetDC(std::ptr::null_mut());
        let memory = CreateCompatibleDC(screen);
        let bitmap = CreateCompatibleBitmap(screen, width, height);
        let before = SelectObject(memory, bitmap as _);
        let copied = BitBlt(memory, 0, 0, width, height, screen, x, y, SRCCOPY) != 0
            && UpdateLayeredWindow(window, screen, &POINT { x, y }, &SIZE { cx: width, cy: height }, memory, &POINT { x: 0, y: 0 }, 0, &blend(255), ULW_ALPHA) != 0;
        SelectObject(memory, before);
        DeleteObject(bitmap as _);
        DeleteDC(memory);
        ReleaseDC(std::ptr::null_mut(), screen);
        if !copied {
            DestroyWindow(window);
            return;
        }
        ShowWindow(window, SW_SHOWNOACTIVATE);
        // On the screen for real before anything moves behind it.
        DwmFlush();
        window as isize
    };
    CURTAIN.store(shown, SeqCst);
    // Whatever happens to the page, it doesn't stay.
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1500));
        let _ = app.run_on_main_thread(move || {
            if CURTAIN.load(SeqCst) == shown {
                drop_now();
            }
        });
    });
}

fn drop_now() {
    let window = CURTAIN.swap(0, SeqCst);
    if window != 0 {
        unsafe { DestroyWindow(window as _) };
    }
}

/// The page looks the same again: gone, softly enough to hide the last differences.
pub fn down(app: AppHandle) {
    let window = CURTAIN.load(SeqCst);
    if window == 0 {
        return;
    }
    std::thread::spawn(move || {
        const STEPS: u32 = 5;
        for i in 1..=STEPS {
            let _ = app.run_on_main_thread(move || {
                if CURTAIN.load(SeqCst) != window {
                    return;
                }
                if i == STEPS {
                    drop_now();
                    return;
                }
                let alpha = 255 - 255 * i / STEPS;
                unsafe {
                    UpdateLayeredWindow(window as _, std::ptr::null_mut(), std::ptr::null(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null(), 0, &blend(alpha as u8), ULW_ALPHA)
                };
            });
            std::thread::sleep(Duration::from_millis(12));
        }
    });
}
