/// NextStop AI — Local AI Engine Module
///
/// Implements the fully offline AI stack:
/// - Ollama LLM (localhost:11434)
/// - Prompt templates for 4 interview modes
/// - STT interface (for Whisper.cpp integration)
/// - OCR interface (for Tesseract integration)
/// - Speaker diarization

pub mod ollama;
pub mod manager;
pub mod prompts;
// Whisper has been removed in favor of OpenAI API
pub mod ocr;
pub mod diarization;

use serde::{Deserialize, Serialize};

/// Model recommendation based on interview mode
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelConfig {
    pub name: String,
    pub size_gb: f32,
    pub vram_gb: f32,
}

/// Get recommended model for each interview mode
pub fn recommended_model(mode: &str) -> ModelConfig {
    match mode {
        "coding" => ModelConfig {
            name: "qwen2.5-coder:7b".to_string(),
            size_gb: 4.4,
            vram_gb: 6.0,
        },
        "behavioral" => ModelConfig {
            name: "llama3.1:8b".to_string(),
            size_gb: 4.7,
            vram_gb: 6.0,
        },
        "system_design" => ModelConfig {
            name: "deepseek-v2:16b".to_string(),
            size_gb: 9.0,
            vram_gb: 12.0,
        },
        "technical" => ModelConfig {
            name: "mistral:7b".to_string(),
            size_gb: 4.1,
            vram_gb: 6.0,
        },
        _ => ModelConfig {
            name: "qwen2.5-coder:7b".to_string(),
            size_gb: 4.4,
            vram_gb: 6.0,
        },
    }
}
