#![allow(dead_code)]
use futures::StreamExt;
/// NextStop AI — Ollama HTTP Client
///
/// Communicates with the local Ollama server (localhost:11434)
/// for LLM inference. Supports streaming token-by-token responses.
use reqwest::Client;
use serde::{Deserialize, Serialize};

const OLLAMA_BASE_URL: &str = "http://localhost:11434";

/// Ollama generate request
#[derive(Debug, Serialize)]
pub struct GenerateRequest {
    pub model: String,
    pub prompt: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub system: Option<String>,
    pub stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<GenerateOptions>,
}

/// Ollama generation options
#[derive(Debug, Serialize)]
pub struct GenerateOptions {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top_p: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub num_predict: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub num_ctx: Option<i32>,
}

/// A single streamed response chunk from Ollama
#[derive(Debug, Deserialize)]
pub struct GenerateResponse {
    pub model: String,
    pub response: String,
    pub done: bool,
    #[serde(default)]
    pub total_duration: Option<u64>,
    #[serde(default)]
    pub eval_count: Option<u32>,
}

/// Ollama model info
#[derive(Debug, Deserialize)]
pub struct ModelInfo {
    pub name: String,
    pub size: u64,
}

/// List of models response
#[derive(Debug, Deserialize)]
pub struct ModelListResponse {
    pub models: Vec<ModelInfo>,
}

/// Ollama client
pub struct OllamaClient {
    client: Client,
    base_url: String,
}

impl OllamaClient {
    pub fn new() -> Self {
        Self {
            client: Client::new(),
            base_url: OLLAMA_BASE_URL.to_string(),
        }
    }

    /// Check if Ollama server is running
    pub async fn is_running(&self) -> bool {
        self.client
            .get(&self.base_url)
            .timeout(std::time::Duration::from_secs(2))
            .send()
            .await
            .is_ok()
    }

    /// List available models
    pub async fn list_models(&self) -> Result<Vec<ModelInfo>, String> {
        let url = format!("{}/api/tags", self.base_url);
        let resp = self
            .client
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("Failed to list models: {}", e))?;

        let list: ModelListResponse = resp
            .json()
            .await
            .map_err(|e| format!("Failed to parse model list: {}", e))?;

        Ok(list.models)
    }

    /// Check if a specific model is available
    pub async fn has_model(&self, model_name: &str) -> bool {
        match self.list_models().await {
            Ok(models) => models.iter().any(|m| m.name.starts_with(model_name)),
            Err(_) => false,
        }
    }

    /// Generate a complete (non-streaming) response
    pub async fn generate(&self, request: &GenerateRequest) -> Result<String, String> {
        let url = format!("{}/api/generate", self.base_url);

        let non_streaming = GenerateRequest {
            model: request.model.clone(),
            prompt: request.prompt.clone(),
            system: request.system.clone(),
            stream: false,
            options: None,
        };

        let resp = self
            .client
            .post(&url)
            .json(&non_streaming)
            .timeout(std::time::Duration::from_secs(120))
            .send()
            .await
            .map_err(|e| format!("Ollama request failed: {}", e))?;

        let gen_resp: GenerateResponse = resp
            .json()
            .await
            .map_err(|e| format!("Failed to parse response: {}", e))?;

        Ok(gen_resp.response)
    }

    /// Generate with streaming — returns tokens via callback
    pub async fn generate_stream<F>(
        &self,
        request: &GenerateRequest,
        mut on_token: F,
    ) -> Result<String, String>
    where
        F: FnMut(&str),
    {
        let url = format!("{}/api/generate", self.base_url);

        let resp = self
            .client
            .post(&url)
            .json(request)
            .send()
            .await
            .map_err(|e| format!("Ollama stream request failed: {}", e))?;

        let mut full_response = String::new();
        let mut stream = resp.bytes_stream();

        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|e| format!("Stream error: {}", e))?;
            let text = String::from_utf8_lossy(&bytes);

            // Each line is a JSON object
            for line in text.lines() {
                if line.trim().is_empty() {
                    continue;
                }

                if let Ok(gen_resp) = serde_json::from_str::<GenerateResponse>(line) {
                    full_response.push_str(&gen_resp.response);
                    on_token(&gen_resp.response);

                    if gen_resp.done {
                        return Ok(full_response);
                    }
                }
            }
        }

        Ok(full_response)
    }

    /// Pull (download) a model
    pub async fn pull_model(&self, model_name: &str) -> Result<(), String> {
        let url = format!("{}/api/pull", self.base_url);

        let body = serde_json::json!({
            "name": model_name,
            "stream": false,
        });

        eprintln!("[NextStop Local] Pulling model: {}", model_name);

        let resp = self
            .client
            .post(&url)
            .json(&body)
            .timeout(std::time::Duration::from_secs(3600)) // 1 hour for large models
            .send()
            .await
            .map_err(|e| format!("Failed to pull model: {}", e))?;

        if resp.status().is_success() {
            eprintln!("[NextStop Local] Model {} pulled successfully", model_name);
            Ok(())
        } else {
            Err(format!("Pull failed with status: {}", resp.status()))
        }
    }
}
