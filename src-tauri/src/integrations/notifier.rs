use std::collections::HashMap;
use std::sync::Mutex;
use tokio::sync::oneshot;

/// State for managing scheduled reminders
pub struct NotifierState {
    pub pending: Mutex<HashMap<String, oneshot::Sender<()>>>,
}

impl NotifierState {
    pub fn new() -> Self {
        Self {
            pending: Mutex::new(HashMap::new()),
        }
    }
}

/// Schedule an OS notification after a delay
pub fn schedule_reminder(
    app_handle: tauri::AppHandle,
    reminder_id: String,
    message: String,
    title: String,
    delay_seconds: u64,
) {
    let id = reminder_id.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(tokio::time::Duration::from_secs(delay_seconds)).await;

        // Fire OS notification using the app handle
        // Note: We use a simple approach — emit an event to the frontend
        // which will show a notification toast
        use tauri::Emitter;
        let _ = app_handle.emit(
            "reminder_fired",
            serde_json::json!({
                "id": id,
                "title": title,
                "message": message,
            }),
        );

        eprintln!("[Notifier] Reminder fired: {} — {}", title, message);
    });
}
