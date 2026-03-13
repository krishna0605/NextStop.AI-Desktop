use serde::{Deserialize, Serialize};
/// NextStop AI — Session Manager
///
/// Records and saves interview sessions:
/// - Transcript, Q&A pairs, screenshots
/// - Export to JSON (machine-readable) and Markdown (human-readable)
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

/// Session state
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub enum SessionState {
    Idle,
    Recording,
    Paused,
}

/// A single Q&A pair in the session
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QAPair {
    pub question: String,
    pub answer: String,
    pub mode: String, // "local" or "gemini"
    pub timestamp_ms: u64,
    pub duration_ms: u64,
}

/// A session record
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionRecord {
    pub id: String,
    pub started_at: u64,
    pub ended_at: Option<u64>,
    pub interview_mode: String,
    pub ai_mode: String,
    pub transcript: Vec<String>,
    pub qa_pairs: Vec<QAPair>,
    pub screenshot_paths: Vec<String>,
    pub state: SessionState,
}

/// Session Manager
pub struct SessionManager {
    inner: Mutex<SessionInner>,
}

struct SessionInner {
    current: Option<SessionRecord>,
    sessions_dir: String,
}

impl SessionManager {
    pub fn new() -> Self {
        // Store sessions in AppData
        let sessions_dir = dirs::data_local_dir()
            .map(|p| p.join("nextstop-ai").join("sessions"))
            .unwrap_or_else(|| std::path::PathBuf::from("sessions"))
            .to_string_lossy()
            .to_string();

        Self {
            inner: Mutex::new(SessionInner {
                current: None,
                sessions_dir,
            }),
        }
    }

    /// Start a new session
    pub fn start(&self, interview_mode: &str, ai_mode: &str) -> Result<String, String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|e| format!("Lock error: {}", e))?;

        let now = now_ms();
        let id = format!("session_{}", now);

        let record = SessionRecord {
            id: id.clone(),
            started_at: now,
            ended_at: None,
            interview_mode: interview_mode.to_string(),
            ai_mode: ai_mode.to_string(),
            transcript: vec![],
            qa_pairs: vec![],
            screenshot_paths: vec![],
            state: SessionState::Recording,
        };

        inner.current = Some(record);
        eprintln!("[NextStop Session] Started: {}", id);
        Ok(id)
    }

    /// Pause the current session
    pub fn pause(&self) -> Result<(), String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|e| format!("Lock error: {}", e))?;
        if let Some(session) = inner.current.as_mut() {
            session.state = SessionState::Paused;
            Ok(())
        } else {
            Err("No active session".to_string())
        }
    }

    /// Resume the current session
    pub fn resume(&self) -> Result<(), String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|e| format!("Lock error: {}", e))?;
        if let Some(session) = inner.current.as_mut() {
            session.state = SessionState::Recording;
            Ok(())
        } else {
            Err("No active session".to_string())
        }
    }

    /// Add a transcript line
    #[allow(dead_code)]
    pub fn add_transcript(&self, text: &str) -> Result<(), String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|e| format!("Lock error: {}", e))?;
        if let Some(session) = inner.current.as_mut() {
            session.transcript.push(text.to_string());
            Ok(())
        } else {
            Err("No active session".to_string())
        }
    }

    /// Add a Q&A pair
    pub fn add_qa(
        &self,
        question: &str,
        answer: &str,
        mode: &str,
        duration_ms: u64,
    ) -> Result<(), String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|e| format!("Lock error: {}", e))?;
        if let Some(session) = inner.current.as_mut() {
            session.qa_pairs.push(QAPair {
                question: question.to_string(),
                answer: answer.to_string(),
                mode: mode.to_string(),
                timestamp_ms: now_ms(),
                duration_ms,
            });
            Ok(())
        } else {
            Err("No active session".to_string())
        }
    }

    /// End and save the current session
    pub fn end(&self) -> Result<SessionRecord, String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|e| format!("Lock error: {}", e))?;

        let mut session = inner.current.take().ok_or("No active session")?;

        session.ended_at = Some(now_ms());
        session.state = SessionState::Idle;

        // Ensure sessions directory exists
        std::fs::create_dir_all(&inner.sessions_dir).ok();

        let session_dir = format!("{}/{}", inner.sessions_dir, session.id);
        std::fs::create_dir_all(&session_dir).ok();

        // Save JSON
        let json_path = format!("{}/session.json", session_dir);
        if let Ok(json) = serde_json::to_string_pretty(&session) {
            std::fs::write(&json_path, json).ok();
        }

        // Save Markdown
        let md_path = format!("{}/session.md", session_dir);
        let markdown = export_markdown(&session);
        std::fs::write(&md_path, markdown).ok();

        eprintln!("[NextStop Session] Saved: {}", session.id);
        Ok(session)
    }

    /// Get current session state
    pub fn get_state(&self) -> SessionState {
        self.inner
            .lock()
            .ok()
            .and_then(|inner| inner.current.as_ref().map(|s| s.state))
            .unwrap_or(SessionState::Idle)
    }

    /// Get sessions directory path
    pub fn sessions_dir(&self) -> String {
        self.inner
            .lock()
            .ok()
            .map(|inner| inner.sessions_dir.clone())
            .unwrap_or_default()
    }
}

/// Export session as readable Markdown
fn export_markdown(session: &SessionRecord) -> String {
    let mut md = String::new();

    md.push_str(&format!("# Interview Session: {}\n\n", session.id));
    md.push_str(&format!(
        "- **Mode:** {} ({})\n",
        session.interview_mode, session.ai_mode
    ));
    md.push_str(&format!(
        "- **Started:** {}\n",
        format_timestamp(session.started_at)
    ));
    if let Some(ended) = session.ended_at {
        let duration = (ended - session.started_at) / 1000;
        md.push_str(&format!(
            "- **Duration:** {}m {}s\n",
            duration / 60,
            duration % 60
        ));
    }
    md.push_str(&format!("- **Q&A Pairs:** {}\n\n", session.qa_pairs.len()));

    md.push_str("---\n\n");

    // Transcript
    if !session.transcript.is_empty() {
        md.push_str("## Transcript\n\n");
        for line in &session.transcript {
            md.push_str(&format!("> {}\n", line));
        }
        md.push_str("\n---\n\n");
    }

    // Q&A pairs
    if !session.qa_pairs.is_empty() {
        md.push_str("## Questions & Answers\n\n");
        for (i, qa) in session.qa_pairs.iter().enumerate() {
            md.push_str(&format!("### Q{}: {}\n\n", i + 1, qa.question));
            md.push_str(&format!("{}\n\n", qa.answer));
            md.push_str(&format!(
                "*Mode: {} | Time: {:.1}s*\n\n",
                qa.mode,
                qa.duration_ms as f64 / 1000.0
            ));
        }
    }

    md
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn format_timestamp(ms: u64) -> String {
    let secs = ms / 1000;
    let hours = (secs / 3600) % 24;
    let mins = (secs / 60) % 60;
    format!("{:02}:{:02}", hours, mins)
}
