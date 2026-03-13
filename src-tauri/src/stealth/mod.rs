/// NextStop AI — Stealth Engine
///
/// Unified stealth module with 4 defense layers:
/// Layer 1: Visual (WDA_EXCLUDEFROMCAPTURE + window styles)
/// Layer 2: Process (RuntimeBroker.exe + single instance)
/// Layer 3: Network (Local = zero traffic, Gemini = googleapis.com)
/// Layer 4: Emergency (Panic mode <100ms kill)
pub mod capture_exclusion;
pub mod panic;
pub mod process;
pub mod self_test;
pub mod window_flags;

use serde::{Deserialize, Serialize};

/// Stealth status report
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StealthReport {
    pub checks: Vec<StealthCheck>,
    pub all_passed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StealthCheck {
    pub name: String,
    pub passed: bool,
    pub detail: String,
}

impl StealthReport {
    pub fn new() -> Self {
        Self {
            checks: vec![],
            all_passed: true,
        }
    }

    pub fn add(&mut self, name: &str, passed: bool, detail: &str) {
        if !passed {
            self.all_passed = false;
        }
        self.checks.push(StealthCheck {
            name: name.to_string(),
            passed,
            detail: detail.to_string(),
        });
    }
}

/// Initialize all stealth defenses for a given window handle.
/// Call this once after the WebView is fully loaded.
#[cfg(target_os = "windows")]
pub fn stealth_init(hwnd_raw: isize) -> Result<StealthReport, String> {
    // Apply capture exclusion
    capture_exclusion::apply(hwnd_raw)?;

    // Apply all window flags
    window_flags::apply_all(hwnd_raw)?;

    // Ensure single instance
    process::ensure_single_instance()?;

    // Run self-test
    let report = self_test::run_stealth_test(hwnd_raw);
    eprintln!(
        "[NextStop Stealth] Init complete — {} checks, all_passed: {}",
        report.checks.len(),
        report.all_passed
    );
    Ok(report)
}

#[cfg(not(target_os = "windows"))]
pub fn stealth_init(_hwnd_raw: isize) -> Result<StealthReport, String> {
    let mut report = StealthReport::new();
    report.add("Platform", false, "Stealth only supported on Windows");
    Ok(report)
}
