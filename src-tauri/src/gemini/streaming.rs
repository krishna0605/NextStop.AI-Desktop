#![allow(dead_code)]
/// NextStop AI — SSE Streaming Response Parser
///
/// Parses Server-Sent Events (SSE) from the Gemini API.
use super::client::GeminiResponseChunk;

/// Parse a raw SSE text line into response chunks
pub fn parse_sse_line(line: &str) -> Vec<String> {
    let line = line.trim();
    let mut tokens = Vec::new();

    if line.is_empty() || line == "[" || line == "]" || line == "," {
        return tokens;
    }

    // Try to parse as a JSON response chunk
    if let Ok(chunk) = serde_json::from_str::<GeminiResponseChunk>(line) {
        if let Some(candidates) = &chunk.candidates {
            for candidate in candidates {
                if let Some(content) = &candidate.content {
                    for part in &content.parts {
                        if let Some(text) = &part.text {
                            tokens.push(text.clone());
                        }
                    }
                }
            }
        }
    }

    tokens
}

/// Check if a response chunk indicates completion
pub fn is_done(chunk: &GeminiResponseChunk) -> bool {
    if let Some(candidates) = &chunk.candidates {
        candidates
            .iter()
            .any(|c| c.finish_reason.as_deref() == Some("STOP"))
    } else {
        false
    }
}
