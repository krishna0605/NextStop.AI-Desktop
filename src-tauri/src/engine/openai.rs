use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

#[derive(Serialize)]
struct OpenAIMessage {
    role: String,
    content: serde_json::Value,
}

#[derive(Serialize)]
struct OpenAIRequest {
    model: String,
    messages: Vec<OpenAIMessage>,
    stream: bool,
}

#[derive(Deserialize)]
struct OpenAIChoiceDelta {
    content: Option<String>,
}

#[derive(Deserialize)]
struct OpenAIChoice {
    delta: OpenAIChoiceDelta,
}

#[derive(Deserialize)]
struct OpenAIStreamResponse {
    choices: Vec<OpenAIChoice>,
}

use std::sync::OnceLock;

static CLIENT: OnceLock<Client> = OnceLock::new();

pub struct OpenAIClient {}

impl OpenAIClient {
    pub fn new() -> Self {
        Self {}
    }

    fn client() -> &'static Client {
        CLIENT.get_or_init(|| Client::new())
    }

    pub async fn stream_completion<F>(
        &self,
        api_key: &str,
        model: &str,
        system_prompt: &str,
        history: &VecDeque<crate::engine::transcriber::QAPair>,
        new_question: &str,
        image_b64: Option<&str>,
        mut on_chunk: F,
    ) -> Result<(), String>
    where
        F: FnMut(String) + Send + 'static,
    {
        let mut messages = vec![OpenAIMessage {
            role: "system".to_string(),
            content: serde_json::json!(system_prompt),
        }];

        for pair in history {
            messages.push(OpenAIMessage {
                role: "user".to_string(),
                content: serde_json::json!(pair.question.clone()),
            });
            messages.push(OpenAIMessage {
                role: "assistant".to_string(),
                content: serde_json::json!(pair.answer.clone()),
            });
        }

        let mut user_content = vec![serde_json::json!({
            "type": "text",
            "text": new_question
        })];

        if let Some(b64) = image_b64 {
            user_content.push(serde_json::json!({
                "type": "image_url",
                "image_url": {
                    "url": format!("data:image/png;base64,{}", b64)
                }
            }));
        }

        messages.push(OpenAIMessage {
            role: "user".to_string(),
            content: serde_json::Value::Array(user_content),
        });

        let request = OpenAIRequest {
            model: model.to_string(),
            messages,
            stream: true,
        };

        let res = Self::client()
            .post("https://api.openai.com/v1/chat/completions")
            .header("Authorization", format!("Bearer {}", api_key))
            .json(&request)
            .send()
            .await
            .map_err(|e| e.to_string())?;

        if !res.status().is_success() {
            let error_text = res.text().await.unwrap_or_default();
            return Err(format!("OpenAI API error: {}", error_text));
        }

        use futures::stream::StreamExt;
        let mut byte_stream = res.bytes_stream();
        let mut buffer: Vec<u8> = Vec::new();

        while let Some(chunk) = byte_stream.next().await {
            let chunk = chunk.map_err(|e| e.to_string())?;
            buffer.extend_from_slice(&chunk);

            while let Some(pos) = buffer.iter().position(|&b| b == b'\n') {
                let line_bytes = buffer[..pos].to_vec();
                buffer.drain(..=pos); // Remove line and the newline char safely

                let line = String::from_utf8_lossy(&line_bytes);
                let trimmed = line.trim();
                if trimmed.starts_with("data: ") {
                    let data = &trimmed[6..];
                    if data == "[DONE]" {
                        break;
                    }
                    if let Ok(parsed) = serde_json::from_str::<OpenAIStreamResponse>(data) {
                        if let Some(choice) = parsed.choices.first() {
                            if let Some(content) = &choice.delta.content {
                                on_chunk(content.clone());
                            }
                        }
                    }
                }
            }
        }

        Ok(())
    }

    #[allow(dead_code)]
    pub async fn transcribe_audio(
        &self,
        api_key: &str,
        wav_bytes: Vec<u8>,
        previous_text: Option<&str>,
    ) -> Result<String, String> {
        let part = reqwest::multipart::Part::bytes(wav_bytes)
            .file_name("audio.wav")
            .mime_str("audio/wav")
            .map_err(|e| format!("Failed to create multipart from bytes: {}", e))?;

        // Build contextual prompt: gentle context + previous transcript for continuity.
        // We MUST NOT pack this with buzzwords (like "Kubernetes", "Docker") because Whisper
        // will aggressively try to pattern-match noise into those words, causing severe hallucinations.
        let prompt = if let Some(prev) = previous_text {
            let prev_trimmed = if prev.len() > 200 {
                &prev[prev.len() - 200..]
            } else {
                prev
            };
            format!(
                "The following is a technical job interview. Previous sentence: {}",
                prev_trimmed
            )
        } else {
            "The following is a software engineering job interview. Q&A about system design, code, and behavioral questions.".to_string()
        };

        let form = reqwest::multipart::Form::new()
            .text("model", "whisper-1")
            .text("language", "en")
            .text("temperature", "0") // Use 0 to prevent hallucination/creative filling
            .text("prompt", prompt)
            .part("file", part);

        let res = Self::client()
            .post("https://api.openai.com/v1/audio/transcriptions")
            .header("Authorization", format!("Bearer {}", api_key))
            .multipart(form)
            .send()
            .await
            .map_err(|e| format!("OpenAI send request failed: {}", e))?;

        if !res.status().is_success() {
            let error_text = res.text().await.unwrap_or_default();
            return Err(format!("OpenAI Audio API error: {}", error_text));
        }

        #[derive(Deserialize)]
        struct TranscriptionResponse {
            text: String,
        }

        let parsed: TranscriptionResponse = res
            .json()
            .await
            .map_err(|e| format!("Failed to parse OpenAI JSON: {}", e))?;
        Ok(parsed.text)
    }
}
