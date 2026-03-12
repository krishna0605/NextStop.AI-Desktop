/// NextStop AI — Window Flags
///
/// Applies all extended window styles for stealth:
/// - WS_EX_TOOLWINDOW: Removes from Alt+Tab and taskbar
/// - WS_EX_NOACTIVATE: Never steals focus from interview app
/// - WS_EX_LAYERED: Required for transparency
/// - WS_EX_TOPMOST: Always on top (set via Tauri config)
/// - Removes WS_EX_APPWINDOW: Ensures absolutely no taskbar entry

#[cfg(target_os = "windows")]
use windows::Win32::Foundation::HWND;
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowLongPtrW, SetWindowLongPtrW,
    GWL_EXSTYLE,
    WS_EX_TOOLWINDOW, WS_EX_NOACTIVATE, WS_EX_APPWINDOW,
    WS_EX_LAYERED, WS_EX_TRANSPARENT,
    GetWindowTextLengthW,
};

/// Apply all stealth window flags
#[cfg(target_os = "windows")]
pub fn apply_all(hwnd_raw: isize) -> Result<(), String> {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);

        let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);

        let new_style = (current
            | WS_EX_TOOLWINDOW.0 as isize    // Hide from Alt+Tab
            | WS_EX_NOACTIVATE.0 as isize    // Don't steal focus
            | WS_EX_LAYERED.0 as isize)      // Enable transparency
            & !(WS_EX_APPWINDOW.0 as isize); // Remove taskbar entry

        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
    }
    eprintln!("[NextStop Stealth] Window flags applied (TOOLWINDOW|NOACTIVATE|LAYERED)");
    Ok(())
}

/// Check if WS_EX_TOOLWINDOW is set (hidden from Alt+Tab)
#[cfg(target_os = "windows")]
pub fn is_hidden_from_alt_tab(hwnd_raw: isize) -> bool {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        (style & WS_EX_TOOLWINDOW.0 as isize) != 0
    }
}

/// Check if window title is empty (stealthy)
#[cfg(target_os = "windows")]
pub fn is_title_empty(hwnd_raw: isize) -> bool {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        GetWindowTextLengthW(hwnd) == 0
    }
}

/// Enable/disable click-through
#[cfg(target_os = "windows")]
#[allow(dead_code)]
pub fn set_click_through(hwnd_raw: isize, enabled: bool) -> Result<(), String> {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let new_style = if enabled {
            current | WS_EX_TRANSPARENT.0 as isize
        } else {
            current & !(WS_EX_TRANSPARENT.0 as isize)
        };
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn apply_all(_hwnd_raw: isize) -> Result<(), String> {
    Err("Window flags only supported on Windows".to_string())
}

#[cfg(not(target_os = "windows"))]
pub fn is_hidden_from_alt_tab(_hwnd_raw: isize) -> bool { false }

#[cfg(not(target_os = "windows"))]
pub fn is_title_empty(_hwnd_raw: isize) -> bool { false }

#[cfg(not(target_os = "windows"))]
pub fn set_click_through(_hwnd_raw: isize, _enabled: bool) -> Result<(), String> {
    Err("Click-through only supported on Windows".to_string())
}
