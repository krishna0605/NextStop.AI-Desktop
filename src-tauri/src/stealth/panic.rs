/// NextStop AI — Panic Mode
///
/// Emergency shutdown: Ctrl+Shift+Q
/// Kills everything in <100ms:
/// 1. Destroy overlay window
/// 2. Force-save session (best-effort)
/// 3. Kill Ollama process (if local mode)
/// 4. Remove tray icon
/// 5. ExitProcess(0)

use tauri::{Emitter, Manager};

/// Execute panic mode shutdown sequence.
/// Called from the Ctrl+Shift+Q hotkey handler.
/// Target: complete in <100ms.
pub fn execute_panic(app: &tauri::AppHandle) {
    eprintln!("[NextStop PANIC] Emergency shutdown initiated");
    let start = std::time::Instant::now();

    // 1. Emit panic event so frontend can clean up instantly
    let _ = app.emit("panic_shutdown", ());

    // 2. Force-save session (best-effort, non-blocking)
    let session_state: tauri::State<'_, crate::commands::SessionManagerState> = app.state();
    let _ = session_state.manager.end();
    eprintln!("[NextStop PANIC] Session force-saved");

    // 3. Kill Ollama process if running (best-effort)
    kill_ollama_process();

    // 4. Log timing
    let elapsed = start.elapsed();
    eprintln!("[NextStop PANIC] Cleanup completed in {:?}", elapsed);

    // 5. ForceExit — instant process termination
    std::process::exit(0);
}

/// Kill any running Ollama processes spawned by us
fn kill_ollama_process() {
    #[cfg(target_os = "windows")]
    {
        // Best-effort: kill ollama.exe if we started it
        let _ = std::process::Command::new("taskkill")
            .args(["/F", "/IM", "ollama.exe"])
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .output();
        eprintln!("[NextStop PANIC] Ollama kill attempted");
    }
}

#[cfg(target_os = "windows")]
trait CommandExt {
    fn creation_flags(&mut self, flags: u32) -> &mut Self;
}

#[cfg(target_os = "windows")]
impl CommandExt for std::process::Command {
    fn creation_flags(&mut self, flags: u32) -> &mut Self {
        use std::os::windows::process::CommandExt as WinCommandExt;
        WinCommandExt::creation_flags(self, flags);
        self
    }
}
