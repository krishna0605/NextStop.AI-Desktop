/// NextStop AI — Model Router (Pro vs Flash)
///
/// Selects the optimal Gemini model based on task complexity.
use serde::{Deserialize, Serialize};

/// Available Gemini models
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum GeminiModel {
    Pro,
    Flash,
}

impl GeminiModel {
    pub fn api_name(&self) -> &str {
        match self {
            GeminiModel::Pro => "gemini-2.5-pro",
            GeminiModel::Flash => "gemini-2.5-flash",
        }
    }
}

/// Route to the best model based on interview mode and task
pub fn select_model(interview_mode: &str, is_complex: bool) -> GeminiModel {
    match interview_mode {
        "coding" => {
            if is_complex {
                GeminiModel::Pro
            } else {
                GeminiModel::Flash
            }
        }
        "system_design" => GeminiModel::Pro, // Always needs deep reasoning
        "behavioral" => GeminiModel::Flash,  // Simpler, speed matters
        "technical" => {
            if is_complex {
                GeminiModel::Pro
            } else {
                GeminiModel::Flash
            }
        }
        _ => GeminiModel::Flash, // Default to faster model
    }
}

/// Estimate if a task is complex based on context length
pub fn is_complex_task(transcript: &str, screen_text: &str) -> bool {
    let total_chars = transcript.len() + screen_text.len();
    // Long context = likely complex problem
    total_chars > 1000
}
