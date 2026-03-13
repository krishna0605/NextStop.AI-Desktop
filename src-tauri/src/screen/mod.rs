pub mod auto;
/// NextStop AI — Screen Capture Module
///
/// Provides screenshot capture, change detection, preprocessing,
/// compression, and context extraction for both Local and Gemini modes.
pub mod capture;
pub mod compress;
pub mod context;
pub mod diff;
pub mod preprocess;

use serde::{Deserialize, Serialize};

/// Capture mode
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum CaptureMode {
    ActiveWindow,
    FullScreen,
    Region {
        x: i32,
        y: i32,
        width: u32,
        height: u32,
    },
}

impl Default for CaptureMode {
    fn default() -> Self {
        Self::FullScreen
    }
}

/// Screen capture configuration
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaptureConfig {
    pub mode: CaptureMode,
    pub auto_interval_ms: u64,
    pub diff_threshold: f32,
    pub max_width: u32,
    pub quality: u8,
}

impl Default for CaptureConfig {
    fn default() -> Self {
        Self {
            mode: CaptureMode::FullScreen,
            auto_interval_ms: 5000, // 5 seconds
            diff_threshold: 0.05,   // 5% pixel change threshold
            max_width: 2048,
            quality: 85,
        }
    }
}
