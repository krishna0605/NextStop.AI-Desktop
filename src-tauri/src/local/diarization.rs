#![allow(dead_code)]
/// NextStop AI — Speaker Diarization
///
/// Simple speaker labeling based on audio source:
/// - Microphone input → "you" (the interviewee)
/// - WASAPI loopback → "interviewer" (system audio from meeting app)
use serde::{Deserialize, Serialize};

/// Speaker identity
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum Speaker {
    You,         // From microphone
    Interviewer, // From WASAPI loopback
    Unknown,
}

impl Speaker {
    pub fn label(&self) -> &str {
        match self {
            Speaker::You => "you",
            Speaker::Interviewer => "interviewer",
            Speaker::Unknown => "unknown",
        }
    }
}

/// A labeled transcript entry
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LabeledSegment {
    pub speaker: Speaker,
    pub text: String,
    pub start_ms: u64,
    pub end_ms: u64,
}

/// Label a transcript with speaker identity based on audio source
pub fn label_transcript(
    text: &str,
    start_ms: u64,
    end_ms: u64,
    is_from_mic: bool,
) -> LabeledSegment {
    LabeledSegment {
        speaker: if is_from_mic {
            Speaker::You
        } else {
            Speaker::Interviewer
        },
        text: text.to_string(),
        start_ms,
        end_ms,
    }
}

/// Format labeled segments into a readable transcript
pub fn format_transcript(segments: &[LabeledSegment]) -> String {
    segments
        .iter()
        .map(|s| format!("[{}] {}", s.speaker.label(), s.text))
        .collect::<Vec<_>>()
        .join("\n")
}
