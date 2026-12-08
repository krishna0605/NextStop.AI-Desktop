use futures_util::{SinkExt, StreamExt};
use reqwest::header::{HeaderValue, AUTHORIZATION};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::Manager;
use tauri::{AppHandle, Emitter};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;
use uuid::Uuid;

#[derive(Serialize)]
pub struct DeepgramKeepAlive {
    #[serde(rename = "type")]
    pub msg_type: String,
}

#[derive(Deserialize, Debug)]
pub struct DeepgramResponse {
    #[serde(rename = "type")]
    pub msg_type: String,
    pub channel_index: Option<Vec<u16>>,
    pub channel: Option<DeepgramChannel>,
    pub is_final: Option<bool>,
}

#[derive(Deserialize, Debug)]
pub struct DeepgramChannel {
    pub alternatives: Vec<DeepgramAlternative>,
}

#[derive(Deserialize, Debug)]
pub struct DeepgramAlternative {
    pub transcript: String,
    pub words: Vec<DeepgramWord>,
}

#[derive(Deserialize, Debug)]
pub struct DeepgramWord {
    pub word: String,
    pub start: f64,
    pub end: f64,
    pub speaker: Option<i32>,
}

#[derive(Clone, Debug)]
struct TranscriptSegment {
    speaker_key: String,
    transcript: String,
    start_time_ms: f64,
    end_time_ms: f64,
}

const REMOTE_FALLBACK_SPEAKER_KEY: &str = "dg:remote:fallback";

fn remote_speaker_key(speaker: Option<i32>) -> String {
    match speaker {
        Some(id) => format!("dg:remote:{}", id),
        None => REMOTE_FALLBACK_SPEAKER_KEY.to_string(),
    }
}

fn safe_speaker_label(participant: Option<&serde_json::Value>, speaker_key: &str) -> String {
    if let Some(participant) = participant {
        if let Some(label) = participant["displayName"]
            .as_str()
            .or_else(|| participant["defaultLabel"].as_str())
        {
            return label.to_string();
        }
    }

    if speaker_key == "You" {
        "Person 1".to_string()
    } else {
        "Person".to_string()
    }
}

fn words_to_transcript(words: &[DeepgramWord]) -> String {
    let mut transcript = String::new();

    for word in words {
        let token = word.word.trim();
        if token.is_empty() {
            continue;
        }

        if !transcript.is_empty()
            && !matches!(token, "." | "," | "!" | "?" | ";" | ":")
            && !token.starts_with('\'')
        {
            transcript.push(' ');
        }

        transcript.push_str(token);
    }

    transcript
}

fn dominant_remote_speaker(words: &[DeepgramWord]) -> String {
    let mut speaker_counts = std::collections::BTreeMap::<String, usize>::new();
    for word in words {
        let key = remote_speaker_key(word.speaker);
        *speaker_counts.entry(key).or_default() += 1;
    }

    speaker_counts
        .into_iter()
        .max_by_key(|(_, count)| *count)
        .map(|(speaker_key, _)| speaker_key)
        .unwrap_or_else(|| REMOTE_FALLBACK_SPEAKER_KEY.to_string())
}

fn build_segments(
    channel_index: u16,
    alt: &DeepgramAlternative,
    is_final: bool,
) -> Vec<TranscriptSegment> {
    let transcript = alt.transcript.trim().to_string();

    if transcript.is_empty() && alt.words.is_empty() {
        return Vec::new();
    }

    if channel_index == 0 {
        return vec![TranscriptSegment {
            speaker_key: "You".to_string(),
            transcript: if transcript.is_empty() {
                words_to_transcript(&alt.words)
            } else {
                transcript
            },
            start_time_ms: alt
                .words
                .first()
                .map(|word| word.start * 1000.0)
                .unwrap_or(0.0),
            end_time_ms: alt
                .words
                .last()
                .map(|word| word.end * 1000.0)
                .unwrap_or(0.0),
        }];
    }

    if alt.words.is_empty() || !is_final {
        return vec![TranscriptSegment {
            speaker_key: dominant_remote_speaker(&alt.words),
            transcript,
            start_time_ms: alt
                .words
                .first()
                .map(|word| word.start * 1000.0)
                .unwrap_or(0.0),
            end_time_ms: alt
                .words
                .last()
                .map(|word| word.end * 1000.0)
                .unwrap_or(0.0),
        }];
    }

    let mut segments = Vec::new();
    let mut current_key: Option<String> = None;
    let mut current_words: Vec<DeepgramWord> = Vec::new();

    for word in &alt.words {
        let next_key = remote_speaker_key(word.speaker);

        if current_key.as_deref() == Some(next_key.as_str()) || current_key.is_none() {
            current_key = Some(next_key);
            current_words.push(DeepgramWord {
                word: word.word.clone(),
                start: word.start,
                end: word.end,
                speaker: word.speaker,
            });
            continue;
        }

        if let Some(speaker_key) = current_key.take() {
            let segment_transcript = words_to_transcript(&current_words);
            if !segment_transcript.trim().is_empty() {
                segments.push(TranscriptSegment {
                    speaker_key,
                    transcript: segment_transcript,
                    start_time_ms: current_words
                        .first()
                        .map(|item| item.start * 1000.0)
                        .unwrap_or(0.0),
                    end_time_ms: current_words
                        .last()
                        .map(|item| item.end * 1000.0)
                        .unwrap_or(0.0),
                });
            }
        }

        current_key = Some(next_key);
        current_words.clear();
        current_words.push(DeepgramWord {
            word: word.word.clone(),
            start: word.start,
            end: word.end,
            speaker: word.speaker,
        });
    }

    if let Some(speaker_key) = current_key {
        let segment_transcript = words_to_transcript(&current_words);
        if !segment_transcript.trim().is_empty() {
            segments.push(TranscriptSegment {
                speaker_key,
                transcript: segment_transcript,
                start_time_ms: current_words
                    .first()
                    .map(|item| item.start * 1000.0)
                    .unwrap_or(0.0),
                end_time_ms: current_words
                    .last()
                    .map(|item| item.end * 1000.0)
                    .unwrap_or(0.0),
            });
        }
    }

    if segments.is_empty() && !transcript.is_empty() {
        return vec![TranscriptSegment {
            speaker_key: dominant_remote_speaker(&alt.words),
            transcript,
            start_time_ms: alt
                .words
                .first()
                .map(|word| word.start * 1000.0)
                .unwrap_or(0.0),
            end_time_ms: alt
                .words
                .last()
                .map(|word| word.end * 1000.0)
                .unwrap_or(0.0),
        }];
    }

    segments
}

pub struct DeepgramClient {
    tx: Option<tokio::sync::mpsc::Sender<Vec<f32>>>,
    is_running: Arc<AtomicBool>,
}

impl DeepgramClient {
    pub fn new() -> Self {
        Self {
            tx: None,
            is_running: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn start(
        &mut self,
        app: AppHandle,
        meeting_id: String,
        api_key: String,
    ) -> Result<(), String> {
        if self.is_running.load(Ordering::SeqCst) {
            return Err("Deepgram client already running".to_string());
        }

        let url = "wss://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&diarize=true&multichannel=true&encoding=linear16&sample_rate=16000&channels=2";
        let mut request = url.into_client_request().map_err(|e| e.to_string())?;

        let headers = request.headers_mut();
        headers.insert(
            AUTHORIZATION,
            HeaderValue::from_str(&format!("Token {}", api_key)).map_err(|e| e.to_string())?,
        );

        let (tx, mut rx) = tokio::sync::mpsc::channel::<Vec<f32>>(100);

        self.tx = Some(tx);
        self.is_running.store(true, Ordering::SeqCst);

        let is_running_read = self.is_running.clone();
        let is_running_write = self.is_running.clone();
        let app_em = app.clone();
        let m_id = meeting_id.clone();

        tauri::async_runtime::spawn(async move {
            match connect_async(request).await {
                Ok((ws_stream, _)) => {
                    let (mut write, mut read) = ws_stream.split();

                    // Write Task
                    tauri::async_runtime::spawn(async move {
                        let mut keepalive_interval =
                            tokio::time::interval(std::time::Duration::from_secs(10));
                        while is_running_write.load(Ordering::SeqCst) {
                            tokio::select! {
                                Some(samples) = rx.recv() => {
                                    // Convert f32 to i16 bytes
                                    let mut pcm_bytes = Vec::with_capacity(samples.len() * 2);
                                    for sample in samples {
                                        let pcm = (sample * 32767.0).clamp(-32768.0, 32767.0) as i16;
                                        pcm_bytes.extend_from_slice(&pcm.to_le_bytes());
                                    }
                                    if write.send(Message::Binary(pcm_bytes.into())).await.is_err() {
                                        break;
                                    }
                                }
                                _ = keepalive_interval.tick() => {
                                    let keepalive = DeepgramKeepAlive { msg_type: "KeepAlive".to_string() };
                                    if let Ok(json) = serde_json::to_string(&keepalive) {
                                        if write.send(Message::Text(json.into())).await.is_err() {
                                            break;
                                        }
                                    }
                                }
                            }
                        }
                        // Send CloseStream
                        let _ = write
                            .send(Message::Text(
                                "{\"type\": \"CloseStream\"}".to_string().into(),
                            ))
                            .await;
                    });

                    // Read Task
                    tauri::async_runtime::spawn(async move {
                        while is_running_read.load(Ordering::SeqCst) {
                            if let Some(msg) = read.next().await {
                                match msg {
                                    Ok(Message::Text(text)) => {
                                        // VERBOSE LOGGING
                                        eprintln!("[NextStop Deepgram] Raw: {}", text);

                                        match serde_json::from_str::<DeepgramResponse>(&text) {
                                            Ok(response) => {
                                                if response.msg_type == "Results" {
                                                    let is_final =
                                                        response.is_final.unwrap_or(false);

                                                    if let Some(channel) = response.channel {
                                                        if let Some(alt) =
                                                            channel.alternatives.first()
                                                        {
                                                            let ch_idx = response
                                                                .channel_index
                                                                .as_ref()
                                                                .and_then(|v| v.first())
                                                                .copied()
                                                                .unwrap_or(0);
                                                            let db = app_em
                                                                .state::<crate::db::Database>();

                                                            for segment in build_segments(
                                                                ch_idx, alt, is_final,
                                                            ) {
                                                                if segment
                                                                    .transcript
                                                                    .trim()
                                                                    .is_empty()
                                                                {
                                                                    continue;
                                                                }

                                                                let participant = db
                                                                    .ensure_participant_for_speaker(
                                                                        m_id.clone(),
                                                                        segment.speaker_key.clone(),
                                                                    )
                                                                    .ok();
                                                                let participant_id = participant
                                                                    .as_ref()
                                                                    .and_then(|value| {
                                                                        value["id"].as_str()
                                                                    })
                                                                    .map(|value| value.to_string());
                                                                let speaker_label =
                                                                    safe_speaker_label(
                                                                        participant.as_ref(),
                                                                        &segment.speaker_key,
                                                                    );

                                                                let chunk_id =
                                                                    Uuid::new_v4().to_string();

                                                                let payload = serde_json::json!({
                                                                    "id": chunk_id,
                                                                    "meeting_id": m_id.clone(),
                                                                    "speaker_id": segment.speaker_key,
                                                                    "participant_id": participant_id,
                                                                    "speaker_label": speaker_label,
                                                                    "content": segment.transcript,
                                                                    "is_final": is_final
                                                                });

                                                                let emit_res = app_em.emit(
                                                                    "live_transcript_update",
                                                                    &payload,
                                                                );
                                                                if let Err(e) = emit_res {
                                                                    eprintln!(
                                                                        "[NextStop Deepgram] Emit failed: {}",
                                                                        e
                                                                    );
                                                                }

                                                                if is_final {
                                                                    let speaker_key = payload["speaker_id"]
                                                                        .as_str()
                                                                        .unwrap_or(REMOTE_FALLBACK_SPEAKER_KEY)
                                                                        .to_string();
                                                                    let transcript = payload
                                                                        ["content"]
                                                                        .as_str()
                                                                        .unwrap_or_default()
                                                                        .to_string();

                                                                    let _ = db
                                                                        .append_transcript_chunk(
                                                                            chunk_id,
                                                                            m_id.clone(),
                                                                            segment.start_time_ms,
                                                                            segment.end_time_ms,
                                                                            speaker_key,
                                                                            transcript.clone(),
                                                                        );

                                                                    let intel_ref = app_em.state::<std::sync::Mutex<crate::engine::intelligence::IntelligenceEngine>>();
                                                                    let speaker_clone = payload
                                                                        ["speaker_label"]
                                                                        .as_str()
                                                                        .unwrap_or("Person")
                                                                        .to_string();
                                                                    drop(intel_ref.lock().map(
                                                                        |engine| {
                                                                            engine.feed(
                                                                                speaker_clone,
                                                                                transcript,
                                                                            );
                                                                        },
                                                                    ));
                                                                }
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                            Err(e) => {
                                                eprintln!(
                                                    "[NextStop Deepgram] JSON parse error: {}",
                                                    e
                                                );
                                            }
                                        }
                                    }
                                    _ => {}
                                }
                            } else {
                                break;
                            }
                        }
                    });
                }
                Err(e) => {
                    eprintln!("Failed to connect to Deepgram: {}", e);
                }
            }
        });

        eprintln!(
            "[NextStop Deepgram] WebSocket connected for meeting {}",
            meeting_id
        );
        Ok(())
    }

    pub fn send_audio(&self, samples: &[f32]) {
        if let Some(tx) = &self.tx {
            let _ = tx.try_send(samples.to_vec());
        }
    }

    pub fn stop(&mut self) {
        self.is_running.store(false, Ordering::SeqCst);
        self.tx = None;
        eprintln!("[NextStop Deepgram] Pipeline stopped");
    }
}
