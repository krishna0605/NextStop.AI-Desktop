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

        let url = "wss://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&diarize=false&multichannel=true&encoding=linear16&sample_rate=16000&channels=2";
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
                                                            let transcript = &alt.transcript;
                                                            if !transcript.is_empty() {
                                                                let ch_idx = response
                                                                    .channel_index
                                                                    .as_ref()
                                                                    .and_then(|v| v.first())
                                                                    .copied()
                                                                    .unwrap_or(0);

                                                                // Speaker 0 (Left) = You, Speaker 1 (Right) = Others
                                                                let speaker_name = if ch_idx == 0 {
                                                                    "You".to_string()
                                                                } else {
                                                                    "Others".to_string()
                                                                };

                                                                let chunk_id =
                                                                    Uuid::new_v4().to_string();

                                                                let payload = serde_json::json!({
                                                                    "id": chunk_id,
                                                                    "meeting_id": m_id.clone(),
                                                                    "speaker_id": speaker_name,
                                                                    "content": transcript,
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
                                                                    // Save to DB
                                                                    let db = app_em.state::<crate::db::Database>();
                                                                    let start_time = alt
                                                                        .words
                                                                        .first()
                                                                        .map(|w| w.start * 1000.0)
                                                                        .unwrap_or(0.0);
                                                                    let end_time = alt
                                                                        .words
                                                                        .last()
                                                                        .map(|w| w.end * 1000.0)
                                                                        .unwrap_or(0.0);

                                                                    let _ = db
                                                                        .append_transcript_chunk(
                                                                            chunk_id,
                                                                            m_id.clone(),
                                                                            start_time,
                                                                            end_time,
                                                                            speaker_name.clone(),
                                                                            transcript.to_string(),
                                                                        );

                                                                    // Feed to Intelligence Engine
                                                                    let intel_ref = app_em.state::<std::sync::Mutex<crate::engine::intelligence::IntelligenceEngine>>();
                                                                    let speaker_clone =
                                                                        speaker_name;
                                                                    let text_clone =
                                                                        transcript.to_string();
                                                                    drop(intel_ref.lock().map(
                                                                        |engine| {
                                                                            engine.feed(
                                                                                speaker_clone,
                                                                                text_clone,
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
