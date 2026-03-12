/// NextStop AI — First-Run Setup
///
/// Handles first-run detection, Ollama status check,
/// model download guidance, and setup state tracking.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Setup state for the first-run wizard
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SetupState {
    pub first_run_complete: bool,
    pub ollama_installed: bool,
    pub ollama_model_pulled: bool,
    pub whisper_model_ready: bool,
    pub gemini_authenticated: bool,
    pub selected_mode: String,
}

impl Default for SetupState {
    fn default() -> Self {
        Self {
            first_run_complete: false,
            ollama_installed: false,
            ollama_model_pulled: false,
            whisper_model_ready: false,
            gemini_authenticated: false,
            selected_mode: "local".to_string(),
        }
    }
}

impl SetupState {
    fn state_path() -> PathBuf {
        dirs::data_local_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("nextstop-ai")
            .join("setup_state.json")
    }

    /// Load setup state from disk
    pub fn load() -> Self {
        let path = Self::state_path();
        if path.exists() {
            if let Ok(content) = std::fs::read_to_string(&path) {
                if let Ok(state) = serde_json::from_str(&content) {
                    return state;
                }
            }
        }
        Self::default()
    }

    /// Save setup state to disk
    pub fn save(&self) -> Result<(), String> {
        let path = Self::state_path();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create setup dir: {}", e))?;
        }
        let json = serde_json::to_string_pretty(self)
            .map_err(|e| format!("Failed to serialize: {}", e))?;
        std::fs::write(&path, json)
            .map_err(|e| format!("Failed to write: {}", e))?;
        Ok(())
    }

    /// Check if this is the first run
    pub fn is_first_run(&self) -> bool {
        !self.first_run_complete
    }

    /// Mark first run as complete
    pub fn complete_setup(&mut self) -> Result<(), String> {
        self.first_run_complete = true;
        self.save()
    }
}

/// Check all system dependencies and return a setup status report
pub async fn check_dependencies() -> SetupState {
    let mut state = SetupState::load();

    // Check Ollama
    state.ollama_installed = check_ollama_installed().await;

    // Check if model is available (only if Ollama is installed)
    if state.ollama_installed {
        state.ollama_model_pulled = check_ollama_model().await;
    }

    // Check Whisper model
    state.whisper_model_ready = check_whisper_model();

    // Check Gemini auth
    state.gemini_authenticated = check_gemini_auth();

    let _ = state.save();
    state
}

/// Check if Ollama is installed and running
async fn check_ollama_installed() -> bool {
    crate::local::ollama::OllamaClient::new().is_running().await
}

/// Check if the recommended LLM model is pulled
async fn check_ollama_model() -> bool {
    match crate::local::ollama::OllamaClient::new()
        .list_models()
        .await
    {
        Ok(models) => {
            let recommended = crate::local::recommended_model("coding");
            models.iter().any(|m| m.name.starts_with(&recommended.name))
        }
        Err(_) => false,
    }
}

/// Check if Whisper model exists locally
fn check_whisper_model() -> bool {
    let model_path = dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("nextstop-ai")
        .join("models")
        .join("ggml-small.en.bin");
    model_path.exists()
}

/// Check if Gemini OAuth credentials exist
fn check_gemini_auth() -> bool {
    crate::auth::store::has_credentials()
}

/// Get system info for diagnostics
pub fn get_system_info() -> SystemInfo {
    SystemInfo {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        data_dir: dirs::data_local_dir()
            .map(|p| p.join("nextstop-ai").to_string_lossy().to_string())
            .unwrap_or_else(|| "unknown".to_string()),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemInfo {
    pub os: String,
    pub arch: String,
    pub app_version: String,
    pub data_dir: String,
}
