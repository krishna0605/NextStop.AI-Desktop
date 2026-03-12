/// NextStop AI — Win32 Overlay Stealth Module
///
/// Applies Windows API flags to make the overlay window:
/// - Invisible to ALL screen capture (WDA_EXCLUDEFROMCAPTURE)
/// - No taskbar entry (WS_EX_TOOLWINDOW)
/// - No focus steal (WS_EX_NOACTIVATE)
/// - Click-through capable (WS_EX_TRANSPARENT + WS_EX_LAYERED)

#[cfg(target_os = "windows")]
use windows::Win32::Foundation::HWND;
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowLongPtrW, SetWindowLongPtrW,
    SetWindowDisplayAffinity,
    GWL_EXSTYLE,
    WS_EX_TOOLWINDOW, WS_EX_NOACTIVATE, WS_EX_APPWINDOW,
    WS_EX_LAYERED, WS_EX_TRANSPARENT,
    WINDOW_DISPLAY_AFFINITY,
};

/// WDA_EXCLUDEFROMCAPTURE = 0x00000011
/// This makes the window completely invisible to screen recording,
/// screen sharing, and screenshot tools.
#[cfg(target_os = "windows")]
const WDA_EXCLUDEFROMCAPTURE: WINDOW_DISPLAY_AFFINITY = WINDOW_DISPLAY_AFFINITY(0x00000011);

/// Apply all stealth flags to make the overlay undetectable.
///
/// Flags applied:
/// - `WS_EX_TOOLWINDOW`: Removes from Alt+Tab and taskbar
/// - `WS_EX_NOACTIVATE`: Prevents the window from stealing focus
/// - `WS_EX_LAYERED`: Required for transparency and click-through
/// - Removes `WS_EX_APPWINDOW`: Ensures no taskbar entry
/// - `WDA_EXCLUDEFROMCAPTURE`: Invisible to all screen capture
#[cfg(target_os = "windows")]
pub fn apply_stealth_flags(hwnd_raw: isize) -> Result<(), String> {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);

        // Get current extended style
        let current_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);

        // Build new style: add stealth flags, remove APPWINDOW
        let new_style = (current_style
            | WS_EX_TOOLWINDOW.0 as isize    // Hide from Alt+Tab
            | WS_EX_NOACTIVATE.0 as isize    // Don't steal focus
            | WS_EX_LAYERED.0 as isize)      // Enable transparency
            & !(WS_EX_APPWINDOW.0 as isize); // Remove taskbar entry

        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);

        // Make invisible to screen capture
        SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)
            .map_err(|e| format!("Failed to set display affinity: {}", e))?;
    }
    Ok(())
}

/// Enable click-through mode: mouse events pass through to the window below.
#[cfg(target_os = "windows")]
pub fn set_click_through(hwnd_raw: isize, enabled: bool) -> Result<(), String> {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        let current_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);

        let new_style = if enabled {
            current_style | WS_EX_TRANSPARENT.0 as isize
        } else {
            current_style & !(WS_EX_TRANSPARENT.0 as isize)
        };

        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
    }
    Ok(())
}

/// Non-Windows stub
#[cfg(not(target_os = "windows"))]
pub fn apply_stealth_flags(_hwnd_raw: isize) -> Result<(), String> {
    Err("Stealth flags are only supported on Windows".to_string())
}

#[cfg(not(target_os = "windows"))]
pub fn set_click_through(_hwnd_raw: isize, _enabled: bool) -> Result<(), String> {
    Err("Click-through is only supported on Windows".to_string())
}
