/// NextStop AI — Intelligence Engine (Context Accumulator)
///
/// Buffers finalized transcript chunks and triggers LLM analysis
/// every ~500 words or ~120 seconds, whichever comes first.
/// Extracts summaries, action items, and highlights.
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::mpsc;
use uuid::Uuid;

/// A finalized transcript line to be accumulated
#[derive(Debug, Clone)]
pub struct TranscriptLine {
    pub speaker: String,
    pub text: String,
}

/// Result from LLM analysis
#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
pub struct InsightResult {
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub action_items: Vec<ActionItemResult>,
    #[serde(default)]
    pub highlights: Vec<String>,
}

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
pub struct ActionItemResult {
    pub description: String,
    #[serde(default)]
    pub assignee: Option<String>,
    #[serde(default)]
    pub priority: Option<String>,
    #[serde(default)]
    pub due_date: Option<String>,
}

/// Thresholds for triggering analysis
const WORD_THRESHOLD: usize = 500;
const TIME_THRESHOLD_SECS: u64 = 120;

/// The Intelligence Engine that accumulates transcript and triggers analysis
pub struct IntelligenceEngine {
    tx: Option<mpsc::Sender<TranscriptLine>>,
}

impl IntelligenceEngine {
    pub fn new() -> Self {
        Self { tx: None }
    }

    /// Start the intelligence engine background task
    pub fn start(&mut self, app: AppHandle, meeting_id: String, api_key: String) {
        let (tx, rx) = mpsc::channel::<TranscriptLine>(256);
        self.tx = Some(tx);

        tauri::async_runtime::spawn(async move {
            Self::accumulator_loop(rx, app, meeting_id, api_key).await;
        });

        eprintln!("[NextStop Intelligence] Engine started");
    }

    /// Send a finalized transcript line to be accumulated
    pub fn feed(&self, speaker: String, text: String) {
        if let Some(tx) = &self.tx {
            let _ = tx.try_send(TranscriptLine { speaker, text });
        }
    }

    /// Stop the intelligence engine
    pub fn stop(&mut self) {
        self.tx = None;
        eprintln!("[NextStop Intelligence] Engine stopped");
    }

    /// Main accumulator loop
    async fn accumulator_loop(
        mut rx: mpsc::Receiver<TranscriptLine>,
        app: AppHandle,
        meeting_id: String,
        api_key: String,
    ) {
        let mut buffer = String::new();
        let mut word_count: usize = 0;
        let mut last_flush = Instant::now();
        let mut chunk_index: i32 = 0;

        // Running summary that persists across flushes
        let mut running_summary = String::new();

        loop {
            // Wait for next line or timeout
            let result = tokio::time::timeout(std::time::Duration::from_secs(5), rx.recv()).await;

            match result {
                Ok(Some(line)) => {
                    let formatted = format!("{}: {}\n", line.speaker, line.text);
                    let words = line.text.split_whitespace().count();
                    word_count += words;
                    buffer.push_str(&formatted);
                }
                Ok(None) => {
                    // Channel closed, flush remaining and exit
                    if !buffer.is_empty() {
                        Self::flush(
                            &app,
                            &meeting_id,
                            &api_key,
                            &buffer,
                            &running_summary,
                            &mut chunk_index,
                        )
                        .await;
                    }
                    break;
                }
                Err(_) => {
                    // Timeout — check if time threshold exceeded
                }
            }

            // Check thresholds
            let elapsed = last_flush.elapsed().as_secs();
            if !buffer.is_empty()
                && (word_count >= WORD_THRESHOLD || elapsed >= TIME_THRESHOLD_SECS)
            {
                if let Some(result) = Self::flush(
                    &app,
                    &meeting_id,
                    &api_key,
                    &buffer,
                    &running_summary,
                    &mut chunk_index,
                )
                .await
                {
                    running_summary = result.summary.clone();
                }

                buffer.clear();
                word_count = 0;
                last_flush = Instant::now();
            }
        }

        eprintln!("[NextStop Intelligence] Accumulator loop exited");
    }

    /// Flush the buffer: send to LLM and process results
    async fn flush(
        app: &AppHandle,
        meeting_id: &str,
        api_key: &str,
        transcript_buffer: &str,
        running_summary: &str,
        chunk_index: &mut i32,
    ) -> Option<InsightResult> {
        eprintln!(
            "[NextStop Intelligence] Flushing chunk {} ({} chars)",
            chunk_index,
            transcript_buffer.len()
        );

        let mut past_context = String::new();
        // Try to fetch past context from MemoryEngine (Phase 8 RAG)
        if let Some(db_state) = app.try_state::<crate::db::Database>() {
            if let Some(memory_state) =
                app.try_state::<std::sync::Mutex<crate::engine::memory::MemoryEngine>>()
            {
                if let Ok(mut memory) = memory_state.lock() {
                    let contexts = memory.retrieve_context(&db_state, transcript_buffer, 3);
                    if !contexts.is_empty() {
                        past_context = format!(
                            "MEMORY CONTEXT (from past relevant meetings):\n- {}\n\n",
                            contexts.join("\n- ")
                        );
                        eprintln!(
                            "[NextStop Intelligence] RAG: Injected {} past memories into prompt",
                            contexts.len()
                        );
                    }
                }
            }
        }

        let _system_prompt = format!(
            r#"You are an executive meeting assistant. Analyze the following transcript segment from a live meeting.

{}{}Previous context summary from earlier in this meeting: {}

Current transcript segment:
{}

Return STRICT JSON (no markdown, no code blocks) matching this exact structure:
{{
  "summary": "A 2-3 sentence summary of what was discussed in this segment",
  "action_items": [
    {{
      "description": "What needs to be done",
      "assignee": "Person responsible (or null)",
      "priority": "High/Medium/Low",
      "due_date": "ISO date or null"
    }}
  ],
  "highlights": [
    "Important quote or decision from the meeting"
  ]
}}"#,
            past_context,
            if past_context.is_empty() { "" } else { "---\n" },
            if running_summary.is_empty() {
                "No previous context."
            } else {
                running_summary
            },
            transcript_buffer
        );

        // Use Deepgram's text intelligence or a lightweight HTTP API
        // For now, we'll use reqwest to call an AI endpoint
        let client = reqwest::Client::new();

        // Try Deepgram's /read endpoint for text analysis
        let response = client
            .post("https://api.deepgram.com/v1/read?language=en&summarize=v2&topics=true&intents=true")
            .header("Authorization", format!("Token {}", api_key))
            .header("Content-Type", "application/json")
            .json(&serde_json::json!({
                "text": transcript_buffer
            }))
            .send()
            .await;

        match response {
            Ok(resp) => {
                if let Ok(body) = resp.text().await {
                    eprintln!(
                        "[NextStop Intelligence] Deepgram /read response: {}",
                        &body[..body.len().min(500)]
                    );

                    // Try to extract summary from Deepgram's response
                    if let Ok(dg_response) = serde_json::from_str::<serde_json::Value>(&body) {
                        let mut result = InsightResult {
                            summary: String::new(),
                            action_items: Vec::new(),
                            highlights: Vec::new(),
                        };

                        // Extract Deepgram summary
                        if let Some(results) = dg_response.get("results") {
                            if let Some(summary) = results.get("summary") {
                                if let Some(short) = summary.get("short") {
                                    result.summary = short.as_str().unwrap_or("").to_string();
                                }
                            }

                            // Extract topics as highlights
                            if let Some(topics) = results.get("topics") {
                                if let Some(segments) = topics.get("segments") {
                                    if let Some(arr) = segments.as_array() {
                                        for seg in arr {
                                            if let Some(text) = seg.get("text") {
                                                result
                                                    .highlights
                                                    .push(text.as_str().unwrap_or("").to_string());
                                            }
                                        }
                                    }
                                }
                            }

                            // Extract intents as potential action items
                            if let Some(intents) = results.get("intents") {
                                if let Some(segments) = intents.get("segments") {
                                    if let Some(arr) = segments.as_array() {
                                        for seg in arr {
                                            if let Some(text) = seg.get("text") {
                                                result.action_items.push(ActionItemResult {
                                                    description: text
                                                        .as_str()
                                                        .unwrap_or("")
                                                        .to_string(),
                                                    assignee: None,
                                                    priority: Some("Medium".to_string()),
                                                    due_date: None,
                                                });
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        // If we got a meaningful summary, store and emit
                        if !result.summary.is_empty() || !result.highlights.is_empty() {
                            // Store in DB
                            let db = app.state::<crate::db::Database>();

                            // Save summary
                            if !result.summary.is_empty() {
                                let sum_id = Uuid::new_v4().to_string();
                                let _ = db.insert_summary(
                                    sum_id,
                                    meeting_id.to_string(),
                                    *chunk_index,
                                    result.summary.clone(),
                                );
                            }

                            // Save highlights
                            for highlight in &result.highlights {
                                let h_id = Uuid::new_v4().to_string();
                                let _ = db.insert_highlight(
                                    h_id,
                                    meeting_id.to_string(),
                                    highlight.clone(),
                                    None,
                                );
                            }

                            // Save action items
                            for item in &result.action_items {
                                let a_id = Uuid::new_v4().to_string();
                                let _ = db.insert_action_item(
                                    a_id,
                                    meeting_id.to_string(),
                                    item.description.clone(),
                                    item.assignee.clone(),
                                    item.due_date.clone(),
                                    item.priority.clone(),
                                );
                            }

                            // Emit to frontend
                            let payload = serde_json::json!({
                                "meeting_id": meeting_id,
                                "chunk_index": chunk_index,
                                "summary": result.summary,
                                "action_items": result.action_items,
                                "highlights": result.highlights,
                            });

                            let _ = app.emit("live_insights_update", &payload);
                            eprintln!(
                                "[NextStop Intelligence] Emitted insights for chunk {}",
                                chunk_index
                            );

                            *chunk_index += 1;
                            return Some(result);
                        }
                    }
                }
            }
            Err(e) => {
                eprintln!("[NextStop Intelligence] API call failed: {}", e);
            }
        }

        *chunk_index += 1;
        None
    }
}
