/// NextStop AI — Stealth Self-Test
///
/// Verifies all 5 stealth checks are passing.
/// Run after stealth_init() to confirm defenses are active.
use super::StealthReport;

/// Run all stealth verification checks
#[cfg(target_os = "windows")]
pub fn run_stealth_test(hwnd_raw: isize) -> StealthReport {
    let mut report = StealthReport::new();

    // Test 1: Capture exclusion
    let capture_ok = super::capture_exclusion::is_active(hwnd_raw);
    report.add(
        "Display Affinity (WDA_EXCLUDEFROMCAPTURE)",
        capture_ok,
        if capture_ok {
            "Active — invisible to screen capture"
        } else {
            "NOT SET — window visible in recordings!"
        },
    );

    // Test 2: Alt+Tab hidden
    let alt_tab_ok = super::window_flags::is_hidden_from_alt_tab(hwnd_raw);
    report.add(
        "Alt+Tab Hidden (WS_EX_TOOLWINDOW)",
        alt_tab_ok,
        if alt_tab_ok {
            "Hidden from Alt+Tab and taskbar"
        } else {
            "VISIBLE in Alt+Tab!"
        },
    );

    // Test 3: Window title empty
    let title_ok = super::window_flags::is_title_empty(hwnd_raw);
    report.add(
        "Window Title Empty",
        title_ok,
        if title_ok {
            "No title — won't appear in window enumerators"
        } else {
            "Title is set — may be detected!"
        },
    );

    // Test 4: Process name disguised
    let process_name = super::process::get_process_name();
    let disguised = super::process::is_disguised();
    report.add(
        "Process Name Disguised",
        disguised,
        &format!(
            "Current: {} ({})",
            process_name,
            if disguised {
                "looks like system process"
            } else {
                "dev mode — will be RuntimeBroker.exe in production"
            }
        ),
    );

    // Test 5: Single instance
    let single = super::process::is_single_instance();
    report.add(
        "Single Instance Lock",
        single,
        if single {
            "Mutex held — no duplicate instances"
        } else {
            "Mutex not acquired"
        },
    );

    // Summary
    let passed = report.checks.iter().filter(|c| c.passed).count();
    let total = report.checks.len();
    eprintln!(
        "[NextStop Self-Test] {}/{} stealth checks passed",
        passed, total
    );

    report
}

#[cfg(not(target_os = "windows"))]
pub fn run_stealth_test(_hwnd_raw: isize) -> StealthReport {
    let mut report = StealthReport::new();
    report.add("Platform", false, "Stealth tests only available on Windows");
    report
}
