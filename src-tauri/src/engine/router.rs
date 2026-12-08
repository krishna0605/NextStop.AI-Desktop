/// NextStop AI — Engine Router
///
/// Hot-switches between Local and OpenAI engines.
/// Auto-fallback: OpenAI failure → Local mode.
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::{Emitter, Manager};

use super::context::UnifiedContext;
use super::AiMode;
use crate::local::prompts::{self, InterviewMode};

/// Engine error types
#[allow(dead_code)]
#[derive(Debug)]
pub enum EngineError {
    NotReady(String),
    GenerationFailed(String),
    AuthRequired,
}

impl std::fmt::Display for EngineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            EngineError::NotReady(msg) => write!(f, "Engine not ready: {}", msg),
            EngineError::GenerationFailed(msg) => write!(f, "Generation failed: {}", msg),
            EngineError::AuthRequired => write!(f, "API key required for OpenAI mode"),
        }
    }
}

/// Engine Router state
pub struct EngineRouter {
    current_mode: Mutex<AiMode>,
    fallback_enabled: AtomicBool,
}

impl EngineRouter {
    pub fn new() -> Self {
        Self {
            current_mode: Mutex::new(AiMode::OpenAI),
            fallback_enabled: AtomicBool::new(true),
        }
    }

    /// Get current AI mode
    pub fn current_mode(&self) -> AiMode {
        *self.current_mode.lock().unwrap()
    }

    /// Switch between Local and OpenAI
    pub fn switch_mode(&self) -> AiMode {
        let mut mode = self.current_mode.lock().unwrap();
        *mode = mode.toggle();
        *mode
    }

    /// Force set mode (used by auto-fallback)
    pub fn set_mode(&self, mode: AiMode) {
        *self.current_mode.lock().unwrap() = mode;
    }

    /// Enable/disable auto-fallback
    #[allow(dead_code)]
    pub fn set_fallback(&self, enabled: bool) {
        self.fallback_enabled.store(enabled, Ordering::SeqCst);
    }

    /// Check if fallback is enabled
    pub fn is_fallback_enabled(&self) -> bool {
        self.fallback_enabled.load(Ordering::SeqCst)
    }

    /// Route a generation request to the appropriate engine
    /// Returns the response text. On OpenAI failure with fallback enabled,
    /// auto-switches to Local mode.
    pub async fn generate(
        &self,
        app: &tauri::AppHandle,
        context: &UnifiedContext,
        request_id: &str,
        _auth_state: &crate::commands::AuthState,
    ) -> Result<String, String> {
        let mode = self.current_mode();

        match mode {
            AiMode::Local => self.generate_local(app, context, request_id).await,
            AiMode::OpenAI => match self.generate_openai(app, context, request_id).await {
                Ok(response) => Ok(response),
                Err(e) => {
                    if self.is_fallback_enabled() {
                        eprintln!(
                            "[NextStop Router] OpenAI failed: {}, falling back to Local",
                            e
                        );
                        self.set_mode(AiMode::Local);
                        let _ = app.emit("mode_switched", "local");
                        let _ = app.emit("fallback_triggered", &e);
                        self.generate_local(app, context, request_id).await
                    } else {
                        Err(e)
                    }
                }
            },
        }
    }

    /// Generate via Local engine (Ollama)
    async fn generate_local(
        &self,
        app: &tauri::AppHandle,
        context: &UnifiedContext,
        request_id: &str,
    ) -> Result<String, String> {
        let model_config = crate::local::recommended_model(&context.interview_mode);

        let mode = parse_interview_mode(&context.interview_mode);
        let has_screenshot = context
            .screenshot_png_bytes
            .as_ref()
            .map_or(false, |b| !b.is_empty());
        let assembled = prompts::assemble_prompt(
            &mode,
            &context.transcript,
            &context.screen_text,
            &context.detected_language,
            &model_config.name,
            has_screenshot,
            &context.project_file_snippets,
            &context.repo_map,
        );

        let request = crate::local::ollama::GenerateRequest {
            model: assembled.model,
            prompt: assembled.user,
            system: Some(assembled.system),
            stream: true,
            options: Some(crate::local::ollama::GenerateOptions {
                temperature: Some(0.3),
                top_p: Some(0.9),
                num_predict: Some(2048),
                num_ctx: Some(8192),
            }),
        };

        let client = crate::local::ollama::OllamaClient::new();
        let app_clone = app.clone();

        let full_response = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
        let resp_clone = full_response.clone();

        let req_id = request_id.to_string();
        client
            .generate_stream(&request, move |token| {
                resp_clone.lock().unwrap().push_str(&token);
                let payload = serde_json::json!({
                    "id": req_id,
                    "text": token
                });
                let _ = app_clone.emit("ai_token", payload);
            })
            .await?;

        let result = full_response.lock().unwrap().clone();
        Ok(result)
    }

    /// Generate via OpenAI engine (gpt-4o)
    async fn generate_openai(
        &self,
        app: &tauri::AppHandle,
        context: &UnifiedContext,
        request_id: &str,
    ) -> Result<String, String> {
        let client = super::openai::OpenAIClient::new();
        let database = app.state::<crate::db::Database>();
        let api_key = crate::auth::store::load_provider_api_key_for_runtime("openai", database.inner())?
            .ok_or_else(|| {
                "OpenAI API key is missing on this device. Add it in Settings; it will be stored securely."
                    .to_string()
            })?;

        // Determine the system prompt based heavily on the selected mode
        let system_prompt_base = match &context.interview_mode[..] {
            "coding" => {
                format!(
                    "You are an expert pair-programmer. The interviewer is asking an algorithmic or debugging question. \
                    Review the context of the currently parsed Workspace. Provide the exact syntax, logic hints, and code snippets in the requested language.\n\n\
                    WORKSPACE CONTEXT:\n{}", context.screen_text
                )
            }
            "behavioral" => {
                format!(
                    "You are a career coach. The interviewer is asking behavioral questions (e.g., STAR method). \
                    Frame your generated suggestions based strictly on the experiences listed in the user's provided resume.\n\n\
                    KNOWLEDGE BASE / RESUME DATA:\n{}", context.screen_text
                )
            }
            _ => {
                // tech or conceptual
                format!(
                    "You are an expert technical interviewer. Based on the user's provided resume and project context, answer theoretical questions regarding system design, architecture, and technology stacks precisely and concisely.\n\n\
                    KNOWLEDGE BASE DATA:\n{}", context.screen_text
                )
            }
        };

        let mut system_prompt = system_prompt_base;
        if !context.project_file_snippets.is_empty() || !context.repo_map.is_empty() {
            system_prompt.push_str("\n\nIMPORTANT LOCAL PROJECT CONTEXT:\nUse the exact code logic, variable names, and patterns from these files to answer specific questions. DO NOT give generic textbook answers when the local code provides the exact implementation.\n\n");

            if !context.repo_map.is_empty() {
                system_prompt
                    .push_str(&format!("--- REPOSITORY MAP ---\n{}\n\n", context.repo_map));
            }

            if !context.project_file_snippets.is_empty() {
                system_prompt.push_str(&context.project_file_snippets);
            }
        }

        let dummy_history = std::collections::VecDeque::new();
        let question_text = &context.transcript;

        let image_b64 = context.screenshot_png_bytes.as_ref().map(|bytes| {
            use base64::Engine;
            base64::engine::general_purpose::STANDARD.encode(bytes)
        });

        let full_response = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
        let resp_clone = full_response.clone();
        let app_clone = app.clone();

        let req_id = request_id.to_string();
        client
            .stream_completion(
                &api_key,
                "gpt-4o",
                &system_prompt,
                &dummy_history,
                question_text,
                image_b64.as_deref(),
                move |token| {
                    resp_clone.lock().unwrap().push_str(&token);
                    let payload = serde_json::json!({
                        "id": req_id,
                        "text": token
                    });
                    let _ = app_clone.emit("ai_token", payload);
                },
            )
            .await?;

        let result = full_response.lock().unwrap().clone();
        Ok(result)
    }
}

fn parse_interview_mode(mode_str: &str) -> InterviewMode {
    match mode_str {
        "coding" => InterviewMode::Coding,
        "behavioral" => InterviewMode::Behavioral,
        "system_design" => InterviewMode::SystemDesign,
        "technical" => InterviewMode::Technical,
        _ => InterviewMode::Coding,
    }
}
