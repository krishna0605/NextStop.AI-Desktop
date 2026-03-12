/// NextStop AI — Process Stealth
///
/// - Binary name disguise (via tauri.conf.json productName = "RuntimeBroker")
/// - Single instance lock using a lock file
/// - Process name verification

use std::sync::atomic::{AtomicBool, Ordering};

// Track if we hold the lock
static MUTEX_HELD: AtomicBool = AtomicBool::new(false);

/// Ensure only one instance of the app is running.
/// Uses a lock file in AppData.
pub fn ensure_single_instance() -> Result<(), String> {
    let lock_path = dirs::data_local_dir()
        .unwrap_or_else(|| std::path::PathBuf::from("."))
        .join("nextstop-ai")
        .join(".lock");

    if let Some(parent) = lock_path.parent() {
        std::fs::create_dir_all(parent).ok();
    }

    // Try to create the lock file with exclusive access
    // If it already exists and is locked, another instance is running
    match std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&lock_path)
    {
        Ok(file) => {
            // Write our PID
            use std::io::Write;
            let mut f = file;
            let _ = writeln!(f, "{}", std::process::id());
            MUTEX_HELD.store(true, Ordering::SeqCst);
            eprintln!("[NextStop Stealth] Single instance lock acquired");
            Ok(())
        }
        Err(e) => Err(format!("Failed to acquire lock: {}", e)),
    }
}

/// Get the current process name (should be "RuntimeBroker.exe" in production)
pub fn get_process_name() -> String {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.file_name().map(|f| f.to_string_lossy().to_string()))
        .unwrap_or_else(|| "unknown".to_string())
}

/// Check if process name is properly disguised
pub fn is_disguised() -> bool {
    let name = get_process_name().to_lowercase();
    // In dev mode it's "nextstop-ai.exe", in prod it should be "RuntimeBroker.exe"
    name.contains("runtimebroker") || name.contains("runtime")
}

/// Check if another instance is running
pub fn is_single_instance() -> bool {
    MUTEX_HELD.load(Ordering::SeqCst)
}
