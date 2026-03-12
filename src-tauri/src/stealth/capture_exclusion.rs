/// NextStop AI — Capture Exclusion
///
/// Applies WDA_EXCLUDEFROMCAPTURE to make the overlay
/// completely invisible to ALL screen capture methods:
/// - BitBlt / StretchBlt (legacy GDI capture)
/// - DXGI Desktop Duplication (modern capture)
/// - PrintWindow
/// - Windows.Graphics.Capture (UWP)
/// - OBS, Discord, Zoom screen share, etc.

#[cfg(target_os = "windows")]
use windows::Win32::Foundation::HWND;
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    SetWindowDisplayAffinity, WINDOW_DISPLAY_AFFINITY,
};

/// WDA_EXCLUDEFROMCAPTURE = 0x00000011
/// Available since Windows 10 v2004 (Build 19041)
#[cfg(target_os = "windows")]
const WDA_EXCLUDEFROMCAPTURE: WINDOW_DISPLAY_AFFINITY = WINDOW_DISPLAY_AFFINITY(0x00000011);

/// Apply capture exclusion to the window.
/// After this, the window shows as black/transparent
/// in ALL screenshot and screen recording tools.
#[cfg(target_os = "windows")]
pub fn apply(hwnd_raw: isize) -> Result<(), String> {
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)
            .map_err(|e| format!("WDA_EXCLUDEFROMCAPTURE failed: {}", e))?;
    }
    eprintln!("[NextStop Stealth] Capture exclusion applied");
    Ok(())
}

/// Check if capture exclusion is currently active
#[cfg(target_os = "windows")]
pub fn is_active(hwnd_raw: isize) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::GetWindowDisplayAffinity;
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        let mut affinity: u32 = 0;
        if GetWindowDisplayAffinity(hwnd, &mut affinity as *mut u32).is_ok() {
            affinity == WDA_EXCLUDEFROMCAPTURE.0
        } else {
            false
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn apply(_hwnd_raw: isize) -> Result<(), String> {
    Err("Capture exclusion only supported on Windows".to_string())
}

#[cfg(not(target_os = "windows"))]
pub fn is_active(_hwnd_raw: isize) -> bool {
    false
}
