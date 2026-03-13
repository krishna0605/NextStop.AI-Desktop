/// NextStop AI — User Configuration
///
/// Persistent user preferences saved to AppData.
/// Includes overlay position, opacity, default modes, etc.
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

/// User configuration (persisted to disk)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    /// Overlay window position
    pub x: i32,
    pub y: i32,
    /// Overlay window size
    pub width: u32,
    pub height: u32,
    /// Overlay opacity (0-255, default 220 ≈ 86%)
    pub opacity: u8,
    /// Default AI mode ("local" or "gemini")
    pub default_ai_mode: String,
    /// Default interview mode
    pub default_interview_mode: String,
    /// Auto-capture interval in ms (3000-10000)
    pub auto_capture_interval_ms: u32,
    /// Preferred Ollama model
    pub preferred_model: String,
    /// Enable auto-fallback to local on Gemini failure
    pub fallback_enabled: bool,
    /// User's display name (for personalization)
    pub user_name: String,
    /// Paths to user's project folders (for AI context)
    pub project_paths: Vec<String>,
    /// Path to user's resume (PDF/TXT)
    pub resume_path: Option<String>,
    /// Path to user's cover letter
    pub cover_letter_path: Option<String>,
    /// Job description text (pasted by user)
    pub job_description_text: Option<String>,
    /// OpenAI API Key for GPT-4o usage
    pub openai_api_key: Option<String>,
    /// Deepgram API Key for audio transcription
    pub deepgram_api_key: Option<String>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            x: 50,
            y: 50,
            width: 420,
            height: 680,
            opacity: 220,
            default_ai_mode: "local".to_string(),
            default_interview_mode: "coding".to_string(),
            auto_capture_interval_ms: 5000,
            preferred_model: "qwen2.5-coder:7b".to_string(),
            fallback_enabled: true,
            user_name: "Krishna".to_string(),
            project_paths: vec![],
            resume_path: None,
            cover_letter_path: None,
            job_description_text: None,
            openai_api_key: None,
            deepgram_api_key: Some("3b952640e830d2baf91e7490539ae53ed3d00339".to_string()),
        }
    }
}

impl AppConfig {
    /// Get the config file path
    fn config_path() -> PathBuf {
        dirs::data_local_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("nextstop-ai")
            .join("config.json")
    }

    /// Load config from disk, or return defaults
    pub fn load() -> Self {
        let path = Self::config_path();
        if path.exists() {
            if let Ok(content) = fs::read_to_string(&path) {
                if let Ok(mut config) = serde_json::from_str::<AppConfig>(&content) {
                    // Backwards compatibility for existing config files
                    if config.deepgram_api_key.is_none() {
                        config.deepgram_api_key =
                            Some("3b952640e830d2baf91e7490539ae53ed3d00339".to_string());
                    }
                    return config;
                }
            }
        }
        Self::default()
    }

    /// Save config to disk
    pub fn save(&self) -> Result<(), String> {
        let path = Self::config_path();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create config dir: {}", e))?;
        }
        let json = serde_json::to_string_pretty(self)
            .map_err(|e| format!("Failed to serialize config: {}", e))?;
        fs::write(&path, json).map_err(|e| format!("Failed to write config: {}", e))?;
        Ok(())
    }

    /// Update a single config key
    pub fn set(&mut self, key: &str, value: &str) -> Result<(), String> {
        match key {
            "opacity" => self.opacity = value.parse().map_err(|_| "Invalid opacity")?,
            "x" => self.x = value.parse().map_err(|_| "Invalid x")?,
            "y" => self.y = value.parse().map_err(|_| "Invalid y")?,
            "width" => self.width = value.parse().map_err(|_| "Invalid width")?,
            "height" => self.height = value.parse().map_err(|_| "Invalid height")?,
            "default_ai_mode" => self.default_ai_mode = value.to_string(),
            "default_interview_mode" => self.default_interview_mode = value.to_string(),
            "auto_capture_interval_ms" => {
                self.auto_capture_interval_ms = value.parse().map_err(|_| "Invalid interval")?
            }
            "preferred_model" => self.preferred_model = value.to_string(),
            "fallback_enabled" => {
                self.fallback_enabled = value.parse().map_err(|_| "Invalid bool")?
            }
            "user_name" => self.user_name = value.to_string(),
            "resume_path" => {
                self.resume_path = if value.is_empty() {
                    None
                } else {
                    Some(value.to_string())
                }
            }
            "cover_letter_path" => {
                self.cover_letter_path = if value.is_empty() {
                    None
                } else {
                    Some(value.to_string())
                }
            }
            "job_description_text" => {
                self.job_description_text = if value.is_empty() {
                    None
                } else {
                    Some(value.to_string())
                }
            }
            "openai_api_key" => {
                self.openai_api_key = if value.is_empty() {
                    None
                } else {
                    Some(value.to_string())
                }
            }
            "deepgram_api_key" => {
                self.deepgram_api_key = if value.is_empty() {
                    None
                } else {
                    Some(value.to_string())
                }
            }
            "project_paths_json" => {
                self.project_paths = serde_json::from_str(value)
                    .map_err(|e| format!("Invalid JSON for project_paths: {}", e))?;
            }
            _ => return Err(format!("Unknown config key: {}", key)),
        }
        self.save()
    }
}
