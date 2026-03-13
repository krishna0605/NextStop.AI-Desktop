/// NextStop AI — Screen Context Builder + Platform Detection
///
/// Builds a ScreenContext from captured screenshots with
/// platform detection based on window title heuristics.
use serde::{Deserialize, Serialize};

/// Detected coding platform
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum Platform {
    LeetCode,
    HackerRank,
    CodeSignal,
    CoderPad,
    VSCode,
    Browser,
    Unknown,
}

/// Screen context — metadata extracted from a screenshot
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenContext {
    pub platform: Platform,
    pub window_title: String,
    pub width: u32,
    pub height: u32,
    pub has_changed: bool,
    pub timestamp_ms: u64,
    /// PNG bytes of the (possibly resized) screenshot
    pub png_bytes: Vec<u8>,
}

/// Detect the coding platform from the window title
pub fn detect_platform(title: &str) -> Platform {
    let lower = title.to_lowercase();

    if lower.contains("leetcode") {
        Platform::LeetCode
    } else if lower.contains("hackerrank") {
        Platform::HackerRank
    } else if lower.contains("codesignal") || lower.contains("code signal") {
        Platform::CodeSignal
    } else if lower.contains("coderpad") {
        Platform::CoderPad
    } else if lower.contains("visual studio code") || lower.contains("- vscode") {
        Platform::VSCode
    } else if lower.contains("chrome")
        || lower.contains("firefox")
        || lower.contains("edge")
        || lower.contains("brave")
    {
        Platform::Browser
    } else {
        Platform::Unknown
    }
}

/// Build a ScreenContext from capture data
pub fn build_context(
    window_title: &str,
    width: u32,
    height: u32,
    has_changed: bool,
    png_bytes: Vec<u8>,
) -> ScreenContext {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;

    ScreenContext {
        platform: detect_platform(window_title),
        window_title: window_title.to_string(),
        width,
        height,
        has_changed,
        timestamp_ms: now,
        png_bytes,
    }
}
