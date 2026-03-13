/// NextStop AI — Session History Browser
///
/// Browse and search past interview sessions.
use serde::{Deserialize, Serialize};
use std::fs;

use super::session::SessionRecord;

/// Session summary for the history list
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionSummary {
    pub id: String,
    pub interview_mode: String,
    pub ai_mode: String,
    pub started_at: u64,
    pub duration_secs: u64,
    pub qa_count: usize,
}

/// List all past sessions from the sessions directory
pub fn list_sessions(sessions_dir: &str) -> Vec<SessionSummary> {
    let mut summaries = Vec::new();

    let entries = match fs::read_dir(sessions_dir) {
        Ok(entries) => entries,
        Err(_) => return summaries,
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }

        let json_path = path.join("session.json");
        if !json_path.exists() {
            continue;
        }

        if let Ok(content) = fs::read_to_string(&json_path) {
            if let Ok(record) = serde_json::from_str::<SessionRecord>(&content) {
                let duration = record
                    .ended_at
                    .map(|e| (e - record.started_at) / 1000)
                    .unwrap_or(0);

                summaries.push(SessionSummary {
                    id: record.id,
                    interview_mode: record.interview_mode,
                    ai_mode: record.ai_mode,
                    started_at: record.started_at,
                    duration_secs: duration,
                    qa_count: record.qa_pairs.len(),
                });
            }
        }
    }

    // Sort by most recent first
    summaries.sort_by(|a, b| b.started_at.cmp(&a.started_at));
    summaries
}

/// Load a specific session by ID
pub fn load_session(sessions_dir: &str, session_id: &str) -> Result<SessionRecord, String> {
    let json_path = format!("{}/{}/session.json", sessions_dir, session_id);
    let content = fs::read_to_string(&json_path)
        .map_err(|e| format!("Failed to read session {}: {}", session_id, e))?;
    serde_json::from_str(&content).map_err(|e| format!("Failed to parse session: {}", e))
}

/// Delete a session
pub fn delete_session(sessions_dir: &str, session_id: &str) -> Result<(), String> {
    let session_dir = format!("{}/{}", sessions_dir, session_id);
    fs::remove_dir_all(&session_dir).map_err(|e| format!("Failed to delete session: {}", e))
}
