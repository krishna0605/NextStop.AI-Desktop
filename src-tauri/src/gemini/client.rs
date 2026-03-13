use futures::StreamExt;
/// NextStop AI — Gemini Code Assist API Client
///
/// Communicates with cloudcode-pa.googleapis.com using
/// Bearer token auth from the OAuth flow.
use reqwest::Client;
use serde::{Deserialize, Serialize};

use crate::auth::constants;
use crate::auth::state::TokenState;

use super::multimodal::GeminiRequest;

/// Gemini API client
pub struct GeminiClient {
    client: Client,
}

/// Code Assist API wraps responses in: {"response": {"candidates": [...]}}
#[derive(Debug, Deserialize)]
pub struct CodeAssistResponse {
    pub response: Option<GeminiResponseChunk>,
}

/// A single response chunk from Gemini streaming
#[derive(Debug, Deserialize)]
pub struct GeminiResponseChunk {
    pub candidates: Option<Vec<Candidate>>,
}

#[derive(Debug, Deserialize)]
pub struct Candidate {
    pub content: Option<Content>,
    #[allow(dead_code)]
    #[serde(default)]
    pub finish_reason: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Content {
    pub parts: Vec<Part>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Part {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

impl GeminiClient {
    pub fn new() -> Self {
        Self {
            client: Client::new(),
        }
    }

    /// Discover or auto-provision a GCP project via Code Assist onboarding
    async fn discover_project(&self, access_token: &str) -> Result<String, String> {
        // Step 1: Try loadCodeAssist to find an existing managed project
        let load_url = format!(
            "{}/v1internal:loadCodeAssist",
            constants::GEMINI_CODE_ASSIST_ENDPOINT
        );

        let metadata = serde_json::json!({
            "ideType": "IDE_UNSPECIFIED",
            "platform": "PLATFORM_UNSPECIFIED",
            "pluginType": "GEMINI"
        });

        let load_body = serde_json::json!({ "metadata": metadata });

        let mut req = self
            .client
            .post(&load_url)
            .bearer_auth(access_token)
            .json(&load_body);
        for (key, value) in constants::CODE_ASSIST_HEADERS {
            req = req.header(*key, *value);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| format!("loadCodeAssist failed: {}", e))?;

        if resp.status().is_success() {
            let payload: serde_json::Value = resp
                .json()
                .await
                .map_err(|e| format!("Failed to parse loadCodeAssist: {}", e))?;

            // Check if there's an existing managed project
            if let Some(project_id) = Self::extract_project_id(&payload) {
                return Ok(project_id);
            }

            // No existing project — need to onboard
            // Pick the tier (prefer free-tier)
            let tier_id = if let Some(tiers) = payload["allowedTiers"].as_array() {
                tiers
                    .iter()
                    .find(|t| t["isDefault"].as_bool().unwrap_or(false))
                    .and_then(|t| t["id"].as_str())
                    .unwrap_or("free-tier")
                    .to_string()
            } else {
                "free-tier".to_string()
            };

            // Step 2: Onboard user to auto-provision a project
            return self.onboard_project(access_token, &tier_id).await;
        }

        // loadCodeAssist failed — try onboarding directly with free-tier
        self.onboard_project(access_token, "free-tier").await
    }

    /// Auto-provision a managed project via Code Assist onboarding
    async fn onboard_project(&self, access_token: &str, tier_id: &str) -> Result<String, String> {
        let onboard_url = format!(
            "{}/v1internal:onboardUser",
            constants::GEMINI_CODE_ASSIST_ENDPOINT
        );

        let metadata = serde_json::json!({
            "ideType": "IDE_UNSPECIFIED",
            "platform": "PLATFORM_UNSPECIFIED",
            "pluginType": "GEMINI"
        });

        let onboard_body = serde_json::json!({
            "tierId": tier_id,
            "metadata": metadata
        });

        let mut req = self
            .client
            .post(&onboard_url)
            .bearer_auth(access_token)
            .json(&onboard_body);
        for (key, value) in constants::CODE_ASSIST_HEADERS {
            req = req.header(*key, *value);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| format!("onboardUser failed: {}", e))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("Onboarding failed ({}): {}", status, body));
        }

        let mut payload: serde_json::Value = resp
            .json()
            .await
            .map_err(|e| format!("Failed to parse onboard response: {}", e))?;

        // Poll the operation until done (up to 10 attempts, 5s apart)
        if !payload["done"].as_bool().unwrap_or(false) {
            if let Some(op_name) = payload["name"].as_str() {
                let op_url = format!(
                    "{}/v1internal/{}",
                    constants::GEMINI_CODE_ASSIST_ENDPOINT,
                    op_name
                );
                for _ in 0..10 {
                    tokio::time::sleep(std::time::Duration::from_secs(5)).await;

                    let mut poll_req = self.client.get(&op_url).bearer_auth(access_token);
                    for (key, value) in constants::CODE_ASSIST_HEADERS {
                        poll_req = poll_req.header(*key, *value);
                    }

                    let poll_resp = poll_req
                        .send()
                        .await
                        .map_err(|e| format!("Operation poll failed: {}", e))?;

                    if !poll_resp.status().is_success() {
                        return Err("Onboarding operation poll failed".into());
                    }

                    payload = poll_resp
                        .json()
                        .await
                        .map_err(|e| format!("Failed to parse poll response: {}", e))?;

                    if payload["done"].as_bool().unwrap_or(false) {
                        break;
                    }
                }
            }
        }

        // Extract the managed project ID from the operation result
        if let Some(id) = payload["response"]["cloudaicompanionProject"]["id"].as_str() {
            return Ok(id.to_string());
        }

        Err("Failed to auto-provision a Gemini project. Please visit console.cloud.google.com to create one.".into())
    }

    /// Extract project ID from loadCodeAssist payload
    fn extract_project_id(payload: &serde_json::Value) -> Option<String> {
        // cloudaicompanionProject can be a string or an object with .id
        match &payload["cloudaicompanionProject"] {
            serde_json::Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
            serde_json::Value::Object(obj) => obj
                .get("id")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.trim().to_string()),
            _ => None,
        }
    }

    /// Public wrapper for diagnostic use
    pub async fn discover_project_public(&self, access_token: &str) -> Result<String, String> {
        self.discover_project(access_token).await
    }

    /// Discover project using TokenState (handles token refresh automatically)
    /// Used by the transcriber to cache the project ID
    #[allow(dead_code)]
    pub async fn discover_project_cached(
        &self,
        token_state: &TokenState,
    ) -> Result<String, String> {
        let access_token = token_state.get_valid_token().await?;
        self.discover_project(&access_token).await
    }

    /// Send a streaming generate request with a PRE-RESOLVED project ID.
    /// This skips the expensive discover_project() call on every request.
    /// Used by the transcriber for low-latency repeated calls.
    #[allow(dead_code)]
    pub async fn generate_stream_with_project<F>(
        &self,
        project_id: &str,
        token_state: &TokenState,
        model: &str,
        request: &GeminiRequest,
        mut on_token: F,
    ) -> Result<String, String>
    where
        F: FnMut(&str),
    {
        let access_token = token_state.get_valid_token().await?;

        // Code Assist v1internal URL
        let url = format!(
            "{}/v1internal:streamGenerateContent?alt=sse",
            constants::GEMINI_CODE_ASSIST_ENDPOINT
        );

        // Wrap the original request with project/model metadata
        let prompt_id = format!("{:032x}", rand::random::<u128>());
        let wrapped_body = serde_json::json!({
            "project": project_id,
            "model": model,
            "user_prompt_id": prompt_id,
            "request": request
        });

        let user_agent = format!("GeminiCLI/0.30.0/{} (windows; x64)", model);

        let mut req_builder = self
            .client
            .post(&url)
            .bearer_auth(&access_token)
            .header("User-Agent", &user_agent)
            .header("Accept", "text/event-stream")
            .header("x-activity-request-id", &prompt_id)
            .json(&wrapped_body);

        for (key, value) in constants::CODE_ASSIST_HEADERS {
            req_builder = req_builder.header(*key, *value);
        }

        let resp = req_builder
            .send()
            .await
            .map_err(|e| format!("Gemini request failed: {}", e))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("Gemini API error ({}): {}", status, body));
        }

        let mut full_response = String::new();
        let mut stream = resp.bytes_stream();
        let mut buffer = String::new();

        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|e| format!("Stream error: {}", e))?;
            buffer.push_str(&String::from_utf8_lossy(&bytes));

            while let Some(newline_pos) = buffer.find('\n') {
                let line = buffer[..newline_pos].trim().to_string();
                buffer = buffer[newline_pos + 1..].to_string();

                if line.is_empty() {
                    continue;
                }

                let json_str = if line.starts_with("data: ") {
                    &line[6..]
                } else if line.starts_with('[') || line.starts_with('{') {
                    &line
                } else {
                    continue;
                };

                if json_str == "[DONE]" {
                    continue;
                }

                let candidates = if let Ok(wrapped) =
                    serde_json::from_str::<CodeAssistResponse>(json_str)
                {
                    wrapped.response.and_then(|r| r.candidates)
                } else if let Ok(chunk) = serde_json::from_str::<GeminiResponseChunk>(json_str) {
                    chunk.candidates
                } else {
                    None
                };

                if let Some(candidates) = candidates {
                    for candidate in &candidates {
                        if let Some(content) = &candidate.content {
                            for part in &content.parts {
                                if let Some(t) = &part.text {
                                    full_response.push_str(t);
                                    on_token(t);
                                }
                            }
                        }
                    }
                }
            }
        }

        Ok(full_response)
    }

    /// Send a streaming generate request to Gemini via Code Assist (v1internal)
    pub async fn generate_stream<F>(
        &self,
        token_state: &TokenState,
        model: &str,
        request: &GeminiRequest,
        mut on_token: F,
    ) -> Result<String, String>
    where
        F: FnMut(&str),
    {
        let access_token = token_state.get_valid_token().await?;

        // Discover project ID
        eprintln!("[NextStop Gemini] Discovering project...");
        let project_id = self.discover_project(&access_token).await?;
        eprintln!("[NextStop Gemini] Using project: {}", project_id);

        // Code Assist v1internal URL (NOT /v1beta/models/)
        let url = format!(
            "{}/v1internal:streamGenerateContent?alt=sse",
            constants::GEMINI_CODE_ASSIST_ENDPOINT
        );
        eprintln!("[NextStop Gemini] Model: {} | URL: {}", model, url);

        // Wrap the original request with project/model metadata
        let prompt_id = format!("{:032x}", rand::random::<u128>());
        let wrapped_body = serde_json::json!({
            "project": project_id,
            "model": model,
            "user_prompt_id": prompt_id,
            "request": request
        });

        // Build User-Agent matching Gemini CLI format
        let user_agent = format!("GeminiCLI/0.30.0/{} (windows; x64)", model);

        let mut req_builder = self
            .client
            .post(&url)
            .bearer_auth(&access_token)
            .header("User-Agent", &user_agent)
            .header("Accept", "text/event-stream")
            .header("x-activity-request-id", &prompt_id)
            .json(&wrapped_body);

        // Add Code Assist headers
        for (key, value) in constants::CODE_ASSIST_HEADERS {
            req_builder = req_builder.header(*key, *value);
        }

        let resp = req_builder
            .send()
            .await
            .map_err(|e| format!("Gemini request failed: {}", e))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            eprintln!(
                "[NextStop Gemini] API ERROR ({}): {}",
                status,
                &body[..body.len().min(500)]
            );
            return Err(format!("Gemini API error ({}): {}", status, body));
        }

        eprintln!("[NextStop Gemini] Streaming response started...");

        let mut full_response = String::new();
        let mut stream = resp.bytes_stream();
        let mut buffer = String::new();

        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|e| format!("Stream error: {}", e))?;
            buffer.push_str(&String::from_utf8_lossy(&bytes));

            // Parse SSE data lines
            while let Some(newline_pos) = buffer.find('\n') {
                let line = buffer[..newline_pos].trim().to_string();
                buffer = buffer[newline_pos + 1..].to_string();

                if line.is_empty() {
                    continue;
                }

                // SSE format: "data: {...json...}"
                let json_str = if line.starts_with("data: ") {
                    &line[6..]
                } else if line.starts_with('[') || line.starts_with('{') {
                    &line
                } else {
                    continue;
                };

                if json_str == "[DONE]" {
                    continue;
                }

                // Try parse as Code Assist wrapped response first: {"response": {"candidates": [...]}}
                // Then fall back to unwrapped format: {"candidates": [...]}
                let candidates = if let Ok(wrapped) =
                    serde_json::from_str::<CodeAssistResponse>(json_str)
                {
                    wrapped.response.and_then(|r| r.candidates)
                } else if let Ok(chunk) = serde_json::from_str::<GeminiResponseChunk>(json_str) {
                    chunk.candidates
                } else {
                    None
                };

                if let Some(candidates) = candidates {
                    for candidate in &candidates {
                        if let Some(content) = &candidate.content {
                            for part in &content.parts {
                                if let Some(t) = &part.text {
                                    full_response.push_str(t);
                                    on_token(t);
                                }
                            }
                        }
                    }
                }
            }
        }

        Ok(full_response)
    }

    /// Non-streaming generate
    #[allow(dead_code)]
    pub async fn generate(
        &self,
        token_state: &TokenState,
        model: &str,
        request: &GeminiRequest,
    ) -> Result<String, String> {
        let access_token = token_state.get_valid_token().await?;

        let url = format!(
            "{}/v1beta/models/{}:generateContent",
            constants::GEMINI_CODE_ASSIST_ENDPOINT,
            model
        );

        let mut req_builder = self
            .client
            .post(&url)
            .bearer_auth(&access_token)
            .json(request);

        for (key, value) in constants::CODE_ASSIST_HEADERS {
            req_builder = req_builder.header(*key, *value);
        }

        let resp = req_builder
            .send()
            .await
            .map_err(|e| format!("Gemini request failed: {}", e))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("Gemini API error ({}): {}", status, body));
        }

        let chunk: GeminiResponseChunk = resp
            .json()
            .await
            .map_err(|e| format!("Failed to parse response: {}", e))?;

        let mut result = String::new();
        if let Some(candidates) = &chunk.candidates {
            for candidate in candidates {
                if let Some(content) = &candidate.content {
                    for part in &content.parts {
                        if let Some(t) = &part.text {
                            result.push_str(t);
                        }
                    }
                }
            }
        }

        Ok(result)
    }
}
