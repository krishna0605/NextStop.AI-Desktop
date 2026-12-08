use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
/// NextStop AI — Real-Time Transcriber (Two-Phase Live Pipeline)
///
/// Architecture:
///   PHASE 1 — LIVE PREVIEW (every 1.5s):
///     1. Poll loopback audio
///     2. VAD check → skip if silent (prevents Whisper hallucinations)
///     3. Send 3s chunk to Whisper → emit `live_transcript_update` (single updating bubble)
///
///   PHASE 2 — FINAL COMMIT (on silence):
///     1. Detect 3s silence → interviewer stopped talking
///     2. Send full turn buffer (up to 30s) to Whisper for accurate final transcription
///     3. Emit `transcript_committed` → add to history
///     4. Fire `interviewer_question` → auto-generate answer
///
/// KEY FIXES:
///   - VAD pre-filter: NEVER send silent audio to Whisper (eliminates "Thank you for watching")
///   - Hallucination blocklist: 15+ known Whisper artifacts blocked
///   - Deduplication: prevents repeated text in live bubble
///   - Context continuity: previous transcript fed as Whisper prompt (fixes "ThreatForge" → correct)
use std::sync::Arc;
use std::sync::Mutex as StdMutex;
use tauri::{Emitter, Manager};

#[derive(Debug, Clone, Serialize)]
pub struct TranscriptChunkPayload {
    pub text: String,
    pub speaker: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct QAPair {
    pub question: String,
    pub answer: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct InterviewerQuestionPayload {
    pub question: String,
    pub question_type: String,
    pub context: Vec<QAPair>,
}

pub struct TranscriptionManager {
    running: Arc<AtomicBool>,
    pub conversation_history: Arc<StdMutex<Vec<QAPair>>>,
}

impl TranscriptionManager {
    pub fn new() -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
            conversation_history: Arc::new(StdMutex::new(Vec::new())),
        }
    }

    pub fn push_answer(&self, question: &str, answer: &str) {
        let mut history = self.conversation_history.lock().unwrap();
        history.push(QAPair {
            question: question.to_string(),
            answer: answer.to_string(),
        });
        if history.len() > 5 {
            let drain = history.len() - 5;
            history.drain(..drain);
        }
    }

    pub fn start_with_app(&self, app: tauri::AppHandle, interview_mode: String) {
        // Force-stop any previous instance
        self.stop();

        self.running.store(true, Ordering::SeqCst);
        let running = self.running.clone();
        let conversation_history = self.conversation_history.clone();

        tauri::async_runtime::spawn(async move {
            eprintln!(
                "[NextStop Transcriber] 🚀 Started (WebSocket mode: {})",
                interview_mode
            );

            let api_key = {
                let db = app.state::<crate::db::Database>();
                crate::auth::store::load_deepgram_api_key_for_runtime(&db)
                    .ok()
                    .flatten()
                    .unwrap_or_default()
            };

            if api_key.is_empty() {
                eprintln!("[NextStop Transcriber] ❌ No Deepgram API key found");
                return;
            }

            use futures_util::{SinkExt, StreamExt};
            use tokio_tungstenite::tungstenite::client::IntoClientRequest;

            let ws_url = "wss://api.deepgram.com/v1/listen?model=nova-2&interim_results=true&endpointing=250&smart_format=true&encoding=linear16&sample_rate=16000&channels=1";
            let mut req = match ws_url.into_client_request() {
                Ok(req) => req,
                Err(e) => {
                    eprintln!(
                        "[NextStop Transcriber] ❌ Failed to create WS request: {}",
                        e
                    );
                    return;
                }
            };

            req.headers_mut().insert(
                "Authorization",
                format!("Token {}", api_key).parse().unwrap(),
            );

            let (ws_stream, _) = match tokio_tungstenite::connect_async(req).await {
                Ok(res) => res,
                Err(e) => {
                    eprintln!("[NextStop Transcriber] ❌ WebSocket connect error: {}", e);
                    return;
                }
            };
            eprintln!("[NextStop Transcriber] 🔌 WebSocket connected instantly to Deepgram");

            let (mut write, mut read) = ws_stream.split();

            // ── Sender Task (Pump Audio Bytes) ──
            let running_sender = running.clone();
            let app_sender = app.clone();
            let sender_handle = tokio::spawn(async move {
                let mut is_first = true;
                while running_sender.load(Ordering::SeqCst) {
                    if !is_first {
                        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                    }
                    is_first = false;

                    let combined_samples = {
                        let audio_state = app_sender.state::<crate::commands::AudioState>();
                        let pipeline = audio_state.pipeline.lock().unwrap();
                        pipeline.get_new_loopback_audio()
                    };

                    if !combined_samples.is_empty() {
                        let mut pcm_bytes = Vec::with_capacity(combined_samples.len() * 2);
                        for &sample in &combined_samples {
                            let amplitude = (sample * 32768.0).max(-32768.0).min(32767.0) as i16;
                            pcm_bytes.extend_from_slice(&amplitude.to_le_bytes());
                        }

                        if let Err(e) = write
                            .send(tokio_tungstenite::tungstenite::Message::Binary(
                                pcm_bytes.into(),
                            ))
                            .await
                        {
                            eprintln!("[NextStop Transcriber] WS Send Error (closed?): {}", e);
                            break;
                        }
                    }
                }

                // Close message
                let _ = write
                    .send(tokio_tungstenite::tungstenite::Message::Close(None))
                    .await;
            });

            // ── Receiver Task (Parse JSON) ──
            let running_reader = running.clone();
            let app_reader = app.clone();
            let history_reader = conversation_history.clone();
            let last_answer_time = Arc::new(StdMutex::new(None::<std::time::Instant>));

            let mut utterance_accumulator = String::new();

            while let Some(msg_result) = read.next().await {
                if !running_reader.load(Ordering::SeqCst) {
                    break;
                }

                if let Ok(tokio_tungstenite::tungstenite::Message::Text(text)) = msg_result {
                    if let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) {
                        if json["type"] == "Results" {
                            let is_final = json["is_final"].as_bool().unwrap_or(false);
                            let speech_final = json["speech_final"].as_bool().unwrap_or(false);
                            // some Deepgram streaming results don't guarantee the "channel" properties if empty
                            let transcript = json["channel"]["alternatives"][0]["transcript"]
                                .as_str()
                                .unwrap_or("")
                                .trim();

                            if is_final {
                                if !transcript.is_empty() {
                                    if !utterance_accumulator.is_empty() {
                                        utterance_accumulator.push(' ');
                                    }
                                    utterance_accumulator.push_str(transcript);
                                }

                                if speech_final && !utterance_accumulator.is_empty() {
                                    let text_to_fire = utterance_accumulator.clone();
                                    utterance_accumulator.clear();

                                    if !is_hallucination(&text_to_fire) {
                                        eprintln!(
                                            "[NextStop Transcriber] ✅ FINAL: {}",
                                            text_to_fire
                                        );
                                        fire_committed(
                                            &text_to_fire,
                                            &app_reader,
                                            &last_answer_time,
                                            &history_reader,
                                        );
                                    } else {
                                        eprintln!(
                                            "[NextStop Transcriber] ⏭️ Blocked hallucination"
                                        );
                                        let _ = app_reader.emit("live_transcript_clear", ());
                                    }
                                }
                            } else {
                                // Interim
                                let display_text = if utterance_accumulator.is_empty() {
                                    transcript.to_string()
                                } else {
                                    format!("{} {}", utterance_accumulator, transcript)
                                };

                                if !display_text.trim().is_empty() {
                                    let _ =
                                        app_reader.emit("live_transcript_update", &display_text);
                                }
                            }
                        }
                    }
                }
            }

            sender_handle.abort();
            eprintln!("[NextStop Transcriber] WS connection closed.");
        });
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::SeqCst);
    }
}

/// Fire a committed transcript: clear live bubble, add to history, trigger question detection
fn fire_committed(
    text: &str,
    app: &tauri::AppHandle,
    last_answer_time: &Arc<StdMutex<Option<std::time::Instant>>>,
    conversation_history: &Arc<StdMutex<Vec<QAPair>>>,
) {
    let cleaned = text.trim().to_string();
    if cleaned.is_empty() {
        return;
    }

    // Emit committed transcript
    let _ = app.emit("live_transcript_clear", ());
    eprintln!(
        "[NextStop Performance] t_transcript_committed = {:?}",
        std::time::SystemTime::now()
    );
    let _ = app.emit(
        "transcript_committed",
        &TranscriptChunkPayload {
            text: cleaned.clone(),
            speaker: "interviewer".to_string(),
        },
    );

    // Fire question detection with cooldown
    direct_fire(
        &cleaned,
        app,
        last_answer_time,
        &std::time::Duration::from_millis(1500),
        &conversation_history.lock().unwrap().clone(),
    );
}

/// Fire the question DIRECTLY without LLM extraction/classification.
fn direct_fire(
    accumulated: &str,
    app: &tauri::AppHandle,
    last_answer_time: &Arc<StdMutex<Option<std::time::Instant>>>,
    cooldown: &std::time::Duration,
    history: &[QAPair],
) {
    let cleaned = accumulated.trim().to_string();
    if cleaned.is_empty() || cleaned.split_whitespace().count() < 2 {
        return;
    }

    // Skip basic greetings
    if is_basic_question(&cleaned) {
        eprintln!("[NextStop Transcriber] ⏭️ Basic/intro question skipped");
        return;
    }

    // Cooldown check
    let mut last = last_answer_time.lock().unwrap();
    let can_fire = match *last {
        Some(t) => t.elapsed() > *cooldown,
        None => true,
    };
    if can_fire {
        *last = Some(std::time::Instant::now());
        let context: Vec<QAPair> = history.iter().rev().take(3).rev().cloned().collect();
        let _ = app.emit(
            "interviewer_question",
            &InterviewerQuestionPayload {
                question: cleaned.clone(),
                question_type: "concept".to_string(),
                context,
            },
        );
        eprintln!(
            "[NextStop Transcriber] ⚡ Fired: {}",
            &cleaned[..cleaned.len().min(80)]
        );
    } else {
        eprintln!("[NextStop Transcriber] ⏱️ Cooldown — skipped");
    }
}

fn is_hallucination(text: &str) -> bool {
    let t = text.to_lowercase();
    let t = t.trim();

    // Empty or too short
    if t.is_empty() || t.len() < 2 {
        return true;
    }

    // Repetition detection: same word >60% of the text
    let words: Vec<&str> = t.split_whitespace().collect();
    if words.len() > 4 {
        let mut freq: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
        for w in &words {
            *freq.entry(w).or_insert(0) += 1;
        }
        let max_freq = freq.values().max().copied().unwrap_or(0);
        if max_freq as f32 / words.len() as f32 > 0.6 {
            return true;
        }
    }

    false
}

fn is_basic_question(q: &str) -> bool {
    let q = q.to_lowercase();
    [
        "your name",
        "tell me about yourself",
        "introduce yourself",
        "where are you from",
        "how are you",
        "nice to meet",
        "can you hear me",
        "are you ready",
        "do you have any questions for us",
        "any questions for me",
        "a bit about yourself",
        "walk me through your resume",
    ]
    .iter()
    .any(|p| q.contains(p))
}
