/// NextStop AI — Auto-Capture Timer
///
/// Manages periodic screen capture with configurable interval.
/// Uses change detection to skip redundant captures.

use std::sync::{Arc, atomic::{AtomicBool, Ordering}};
use crossbeam_channel::{Sender, bounded};

use super::capture;
use super::compress;
use super::diff::DiffDetector;
use super::context::{self, ScreenContext};
use super::CaptureConfig;

/// Auto-capture manager
pub struct AutoCapture {
    is_running: Arc<AtomicBool>,
    stop_tx: Option<Sender<()>>,
}

impl AutoCapture {
    /// Start auto-capture with the given config
    pub fn start(
        config: CaptureConfig,
        context_tx: Sender<ScreenContext>,
    ) -> Self {
        let is_running = Arc::new(AtomicBool::new(true));
        let is_running_clone = is_running.clone();
        let (stop_tx, stop_rx) = bounded(1);

        std::thread::Builder::new()
            .name("auto-capture".to_string())
            .spawn(move || {
                let mut diff_detector = DiffDetector::new(config.diff_threshold);

                while is_running_clone.load(Ordering::SeqCst) {
                    // Check for stop signal
                    if stop_rx.try_recv().is_ok() {
                        break;
                    }

                    // Take screenshot
                    match capture::take_screenshot(&config.mode) {
                        Ok(result) => {
                            let has_changed = diff_detector.check(&result.image);

                            if has_changed {
                                // Compress for API
                                match compress::compress_for_api(&result.image, config.max_width) {
                                    Ok(png_bytes) => {
                                        let ctx = context::build_context(
                                            &result.window_title,
                                            result.width,
                                            result.height,
                                            true,
                                            png_bytes,
                                        );
                                        let _ = context_tx.try_send(ctx);
                                    }
                                    Err(e) => {
                                        eprintln!("[NextStop Screen] Compress error: {}", e);
                                    }
                                }
                            }
                        }
                        Err(e) => {
                            eprintln!("[NextStop Screen] Capture error: {}", e);
                        }
                    }

                    // Wait for the interval
                    std::thread::sleep(std::time::Duration::from_millis(config.auto_interval_ms));
                }

                eprintln!("[NextStop Screen] Auto-capture stopped");
            })
            .expect("Failed to spawn auto-capture thread");

        Self {
            is_running,
            stop_tx: Some(stop_tx),
        }
    }

    /// Stop auto-capture
    pub fn stop(&mut self) {
        self.is_running.store(false, Ordering::SeqCst);
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(());
        }
    }

    pub fn is_running(&self) -> bool {
        self.is_running.load(Ordering::SeqCst)
    }
}
