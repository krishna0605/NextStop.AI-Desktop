/// NextStop AI — Multimodal Request Builder
///
/// Builds Gemini API requests with audio, image, and text parts.
/// One API call replaces three tools: STT + OCR + LLM.

use serde::Serialize;
use base64::Engine;

/// Gemini API request
#[derive(Debug, Serialize)]
pub struct GeminiRequest {
    pub contents: Vec<GeminiContent>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub system_instruction: Option<GeminiContent>,
}

#[derive(Debug, Serialize)]
pub struct GeminiContent {
    pub role: String,
    pub parts: Vec<GeminiPart>,
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum GeminiPart {
    Text { text: String },
    InlineData { inline_data: InlineData },
}

#[derive(Debug, Serialize)]
pub struct InlineData {
    pub mime_type: String,
    pub data: String, // base64 encoded
}

/// Build a multimodal request
pub struct RequestBuilder {
    system_prompt: Option<String>,
    parts: Vec<GeminiPart>,
}

impl RequestBuilder {
    pub fn new() -> Self {
        Self {
            system_prompt: None,
            parts: vec![],
        }
    }

    /// Set system instruction
    pub fn system(mut self, prompt: &str) -> Self {
        self.system_prompt = Some(prompt.to_string());
        self
    }

    /// Add text content
    pub fn text(mut self, text: &str) -> Self {
        self.parts.push(GeminiPart::Text {
            text: text.to_string(),
        });
        self
    }

    /// Add audio (PCM/WAV bytes → base64)
    pub fn audio(mut self, wav_bytes: &[u8]) -> Self {
        let b64 = base64::engine::general_purpose::STANDARD.encode(wav_bytes);
        self.parts.push(GeminiPart::InlineData {
            inline_data: InlineData {
                mime_type: "audio/wav".to_string(),
                data: b64,
            },
        });
        self
    }

    /// Add screenshot (PNG bytes → base64)
    pub fn image(mut self, png_bytes: &[u8]) -> Self {
        let b64 = base64::engine::general_purpose::STANDARD.encode(png_bytes);
        self.parts.push(GeminiPart::InlineData {
            inline_data: InlineData {
                mime_type: "image/png".to_string(),
                data: b64,
            },
        });
        self
    }

    /// Build the final request
    pub fn build(self) -> GeminiRequest {
        let system_instruction = self.system_prompt.map(|prompt| GeminiContent {
            role: "user".to_string(),
            parts: vec![GeminiPart::Text { text: prompt }],
        });

        GeminiRequest {
            contents: vec![GeminiContent {
                role: "user".to_string(),
                parts: self.parts,
            }],
            system_instruction,
        }
    }
}
