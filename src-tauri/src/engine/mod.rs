pub mod context;
pub mod history;
pub mod intelligence;
pub mod memory;
pub mod oauth;
pub mod openai;
pub mod project_index;
/// NextStop AI — Engine Module
///
/// Hybrid AI Engine Router that hot-switches between
/// Local (Ollama) and OpenAI (Cloud) modes.
/// Includes session management and context building.
pub mod router;
pub mod session;
pub mod transcriber;

use serde::{Deserialize, Serialize};

/// AI Mode
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub enum AiMode {
    Local,
    OpenAI,
}

impl Default for AiMode {
    fn default() -> Self {
        Self::Local // App boots in Local mode by default
    }
}

impl AiMode {
    pub fn label(&self) -> &str {
        match self {
            AiMode::Local => "🟢 Local",
            AiMode::OpenAI => "🔵 OpenAI",
        }
    }

    pub fn toggle(&self) -> Self {
        match self {
            AiMode::Local => AiMode::OpenAI,
            AiMode::OpenAI => AiMode::Local,
        }
    }
}
