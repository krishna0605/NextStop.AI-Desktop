/// NextStop AI — Unified Context Builder
///
/// Assembles all inputs (audio, screen, history, mode)
/// into a single context object that works identically
/// for both Local and Gemini engines.

use serde::{Deserialize, Serialize};

/// Unified context for AI generation
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnifiedContext {
    /// Transcript text from audio (Whisper or Gemini STT)
    pub transcript: String,
    /// Text extracted from screen (OCR or Gemini Vision)
    pub screen_text: String,
    /// Session Q&A history (previous answers)
    pub history: String,
    /// Interview mode (coding, behavioral, system_design, technical)
    pub interview_mode: String,
    /// Detected programming language
    pub detected_language: String,
    /// Raw audio WAV bytes (for Gemini multimodal)
    #[serde(skip)]
    pub audio_wav_bytes: Option<Vec<u8>>,
    /// Raw screenshot PNG bytes (for Gemini multimodal)
    #[serde(skip)]
    pub screenshot_png_bytes: Option<Vec<u8>>,
    /// Contextual code snippets retrieved from local project files
    pub project_file_snippets: String,
    /// Tree map of the repository structure
    pub repo_map: String,
}

impl Default for UnifiedContext {
    fn default() -> Self {
        Self {
            transcript: String::new(),
            screen_text: String::new(),
            history: String::new(),
            interview_mode: "coding".to_string(),
            detected_language: String::new(),
            audio_wav_bytes: None,
            screenshot_png_bytes: None,
            project_file_snippets: String::new(),
            repo_map: String::new(),
        }
    }
}

/// Context builder (fluent API)
pub struct ContextBuilder {
    ctx: UnifiedContext,
}

impl ContextBuilder {
    pub fn new() -> Self {
        Self {
            ctx: UnifiedContext::default(),
        }
    }

    pub fn transcript(mut self, text: &str) -> Self {
        self.ctx.transcript = text.to_string();
        self
    }

    pub fn screen_text(mut self, text: &str) -> Self {
        self.ctx.screen_text = text.to_string();
        self
    }

    #[allow(dead_code)]
    pub fn history(mut self, history: &str) -> Self {
        self.ctx.history = history.to_string();
        self
    }

    pub fn interview_mode(mut self, mode: &str) -> Self {
        self.ctx.interview_mode = mode.to_string();
        self
    }

    pub fn detected_language(mut self, lang: &str) -> Self {
        self.ctx.detected_language = lang.to_string();
        self
    }

    pub fn audio_wav(mut self, bytes: Vec<u8>) -> Self {
        self.ctx.audio_wav_bytes = Some(bytes);
        self
    }

    pub fn screenshot_png(mut self, bytes: Vec<u8>) -> Self {
        self.ctx.screenshot_png_bytes = Some(bytes);
        self
    }

    pub fn project_file_snippets(mut self, text: &str) -> Self {
        self.ctx.project_file_snippets = text.to_string();
        self
    }

    pub fn repo_map(mut self, text: &str) -> Self {
        self.ctx.repo_map = text.to_string();
        self
    }

    pub fn build(self) -> UnifiedContext {
        self.ctx
    }
}
