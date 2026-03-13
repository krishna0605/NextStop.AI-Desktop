use image::{ImageBuffer, RgbaImage};
/// NextStop AI — Screen Capture (Win32)
///
/// Uses win-screenshot crate for Windows screen capture.
/// Supports active window, full screen, and region capture.
use win_screenshot::prelude::*;

use super::CaptureMode;

/// Capture result
pub struct CaptureResult {
    pub image: RgbaImage,
    pub window_title: String,
    pub width: u32,
    pub height: u32,
}

/// Take a screenshot based on the capture mode
pub fn take_screenshot(mode: &CaptureMode) -> Result<CaptureResult, String> {
    match mode {
        CaptureMode::ActiveWindow => capture_active_window(),
        CaptureMode::FullScreen => capture_full_screen(),
        CaptureMode::Region {
            x,
            y,
            width,
            height,
        } => capture_region(*x, *y, *width, *height),
    }
}

/// Capture the active/foreground window
fn capture_active_window() -> Result<CaptureResult, String> {
    let hwnd = get_foreground_window();
    let title = get_window_title(hwnd);

    let buf =
        capture_window(hwnd).map_err(|e| format!("Failed to capture active window: {:?}", e))?;

    let image: RgbaImage = ImageBuffer::from_raw(buf.width, buf.height, buf.pixels)
        .ok_or("Failed to create image from capture buffer")?;

    Ok(CaptureResult {
        width: buf.width,
        height: buf.height,
        image,
        window_title: title,
    })
}

/// Capture the full primary screen
fn capture_full_screen() -> Result<CaptureResult, String> {
    let buf = capture_display().map_err(|e| format!("Failed to capture screen: {:?}", e))?;

    let image: RgbaImage = ImageBuffer::from_raw(buf.width, buf.height, buf.pixels)
        .ok_or("Failed to create image from capture buffer")?;

    Ok(CaptureResult {
        width: buf.width,
        height: buf.height,
        image,
        window_title: "Full Screen".to_string(),
    })
}

/// Capture a specific screen region (capture full screen then crop)
fn capture_region(x: i32, y: i32, width: u32, height: u32) -> Result<CaptureResult, String> {
    // Capture full screen, then crop to the region
    let buf =
        capture_display().map_err(|e| format!("Failed to capture display for region: {:?}", e))?;

    let full_image: RgbaImage = ImageBuffer::from_raw(buf.width, buf.height, buf.pixels)
        .ok_or("Failed to create image from capture buffer")?;

    let crop_x = x.max(0) as u32;
    let crop_y = y.max(0) as u32;
    let crop_w = width.min(buf.width.saturating_sub(crop_x));
    let crop_h = height.min(buf.height.saturating_sub(crop_y));

    let cropped = image::imageops::crop_imm(&full_image, crop_x, crop_y, crop_w, crop_h).to_image();

    Ok(CaptureResult {
        width: crop_w,
        height: crop_h,
        image: cropped,
        window_title: "Region".to_string(),
    })
}

/// Get the foreground window handle
fn get_foreground_window() -> isize {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    unsafe {
        let hwnd = GetForegroundWindow();
        hwnd.0 as isize
    }
}

/// Get the title of a window by its handle
fn get_window_title(hwnd: isize) -> String {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::GetWindowTextW;

    let mut title = [0u16; 256];
    unsafe {
        let len = GetWindowTextW(HWND(hwnd as *mut _), &mut title);
        String::from_utf16_lossy(&title[..len as usize])
    }
}
