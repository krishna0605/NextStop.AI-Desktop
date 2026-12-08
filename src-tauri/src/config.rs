/// NextStop AI — User Configuration
///
/// Persistent user preferences saved to AppData.
/// Includes overlay position, opacity, default modes, etc.
use serde::{Deserialize, Serialize};
use serde_json::Value;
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
        }
    }
}

impl AppConfig {
    /// Get the config file path
    fn config_path() -> PathBuf {
        if let Ok(override_path) = std::env::var("NEXTSTOP_CONFIG_PATH_OVERRIDE") {
            let trimmed = override_path.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed);
            }
        }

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
                if let Ok(config) = serde_json::from_str::<AppConfig>(&content) {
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
            "project_paths_json" => {
                self.project_paths = serde_json::from_str(value)
                    .map_err(|e| format!("Invalid JSON for project_paths: {}", e))?;
            }
            _ => return Err(format!("Unknown config key: {}", key)),
        }
        self.save()
    }
}

fn legacy_provider_field(provider: &str) -> String {
    format!("{}_api_key", provider.trim().to_ascii_lowercase())
}

pub fn load_legacy_provider_api_key(provider: &str) -> Result<Option<String>, String> {
    let path = AppConfig::config_path();
    if !path.exists() {
        return Ok(None);
    }

    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read config for migration: {e}"))?;
    let parsed: Value = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse config for migration: {e}"))?;
    let field = legacy_provider_field(provider);

    Ok(parsed
        .get(&field)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string))
}

pub fn clear_legacy_provider_api_key(provider: &str) -> Result<(), String> {
    let path = AppConfig::config_path();
    if !path.exists() {
        return Ok(());
    }

    let content =
        fs::read_to_string(&path).map_err(|e| format!("Failed to read config for cleanup: {e}"))?;
    let mut parsed: Value = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse config for cleanup: {e}"))?;

    let Some(object) = parsed.as_object_mut() else {
        return Ok(());
    };
    let field = legacy_provider_field(provider);

    if object.remove(&field).is_none() {
        return Ok(());
    }

    let json = serde_json::to_string_pretty(&parsed)
        .map_err(|e| format!("Failed to serialize config cleanup: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Failed to write config cleanup: {e}"))?;
    Ok(())
}

pub fn load_legacy_deepgram_api_key() -> Result<Option<String>, String> {
    load_legacy_provider_api_key("deepgram")
}

pub fn clear_legacy_deepgram_api_key() -> Result<(), String> {
    clear_legacy_provider_api_key("deepgram")
}

#[cfg(test)]
mod tests {
    use super::{clear_legacy_provider_api_key, load_legacy_provider_api_key};
    use std::fs;
    use std::path::PathBuf;

    fn test_config_path() -> PathBuf {
        std::env::temp_dir().join(format!(
            "nextstop-config-test-{}.json",
            uuid::Uuid::new_v4()
        ))
    }

    #[test]
    fn legacy_provider_key_helpers_read_and_clear_plaintext_fields() {
        let _guard = crate::auth::test_env_lock().lock().unwrap();
        let path = test_config_path();
        std::env::set_var("NEXTSTOP_CONFIG_PATH_OVERRIDE", &path);

        fs::write(
            &path,
            r#"{
  "user_name": "Krishna",
  "deepgram_api_key": "dg-legacy-secret",
  "openai_api_key": "sk-legacy-openai"
}"#,
        )
        .unwrap();

        assert_eq!(
            load_legacy_provider_api_key("deepgram").unwrap(),
            Some("dg-legacy-secret".to_string())
        );
        assert_eq!(
            load_legacy_provider_api_key("openai").unwrap(),
            Some("sk-legacy-openai".to_string())
        );

        clear_legacy_provider_api_key("deepgram").unwrap();
        clear_legacy_provider_api_key("openai").unwrap();
        assert_eq!(load_legacy_provider_api_key("deepgram").unwrap(), None);
        assert_eq!(load_legacy_provider_api_key("openai").unwrap(), None);

        std::env::remove_var("NEXTSTOP_CONFIG_PATH_OVERRIDE");
        let _ = fs::remove_file(path);
    }
}
