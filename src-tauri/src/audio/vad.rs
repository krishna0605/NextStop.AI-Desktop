/// NextStop AI — Voice Activity Detection (VAD)
///
/// Energy-based VAD that filters silence to save processing.
/// State machine: Silence → SpeechDetected → Speaking → SpeechEnding → Silence

use super::AudioSample;

/// VAD states
#[derive(Debug, Clone, PartialEq)]
enum VadState {
    Silence,
    SpeechDetected,
    Speaking,
    SpeechEnding,
}

/// Energy-based Voice Activity Detector
pub struct VoiceActivityDetector {
    state: VadState,
    threshold: f32,
    speech_frames_needed: u32,   // Frames to confirm speech (300ms)
    silence_frames_needed: u32,  // Frames to confirm silence (500ms)
    speech_frame_count: u32,
    silence_frame_count: u32,
    #[allow(dead_code)]
    frame_size: u32,              // Samples per analysis frame
}

impl VoiceActivityDetector {
    /// Create a new VAD
    ///
    /// * `threshold` — RMS energy threshold (0.02 is a good start)
    /// * `speech_ms` — Sustained speech duration to confirm (300ms)
    /// * `silence_ms` — Sustained silence duration to confirm (500ms)
    /// * `sample_rate` — Audio sample rate (16000)
    pub fn new(threshold: f32, speech_ms: u32, silence_ms: u32, sample_rate: u32) -> Self {
        // Analyze in 30ms frames
        let frame_size = sample_rate * 30 / 1000;

        // How many frames needed for speech/silence confirmation
        let speech_frames_needed = speech_ms / 30;
        let silence_frames_needed = silence_ms / 30;

        Self {
            state: VadState::Silence,
            threshold,
            speech_frames_needed,
            silence_frames_needed,
            speech_frame_count: 0,
            silence_frame_count: 0,
            frame_size,
        }
    }

    /// Process audio samples and return true if speech is detected
    /// (i.e., data should be written to the ring buffer)
    pub fn process(&mut self, samples: &[AudioSample]) -> bool {
        if samples.is_empty() {
            return false;
        }

        // Calculate RMS energy for the entire chunk
        let rms = self.calculate_rms(samples);
        let is_speech = rms > self.threshold;

        // State machine
        match self.state {
            VadState::Silence => {
                if is_speech {
                    self.speech_frame_count += 1;
                    self.state = VadState::SpeechDetected;
                }
                false // Don't buffer silence
            }

            VadState::SpeechDetected => {
                if is_speech {
                    self.speech_frame_count += 1;
                    if self.speech_frame_count >= self.speech_frames_needed {
                        self.state = VadState::Speaking;
                        self.speech_frame_count = 0;
                        true // Start buffering
                    } else {
                        false
                    }
                } else {
                    // False alarm — back to silence
                    self.speech_frame_count = 0;
                    self.state = VadState::Silence;
                    false
                }
            }

            VadState::Speaking => {
                if !is_speech {
                    self.silence_frame_count = 1;
                    self.state = VadState::SpeechEnding;
                }
                true // Keep buffering
            }

            VadState::SpeechEnding => {
                if is_speech {
                    // Speech resumed
                    self.silence_frame_count = 0;
                    self.state = VadState::Speaking;
                    true
                } else {
                    self.silence_frame_count += 1;
                    if self.silence_frame_count >= self.silence_frames_needed {
                        // Confirmed silence
                        self.silence_frame_count = 0;
                        self.state = VadState::Silence;
                        false
                    } else {
                        true // Still buffering during grace period
                    }
                }
            }
        }
    }

    /// Calculate Root Mean Square energy
    fn calculate_rms(&self, samples: &[AudioSample]) -> f32 {
        if samples.is_empty() {
            return 0.0;
        }
        let sum_sq: f32 = samples.iter().map(|s| s * s).sum();
        (sum_sq / samples.len() as f32).sqrt()
    }

    /// Get current VAD state as string (for debugging)
    #[allow(dead_code)]
    pub fn state_label(&self) -> &str {
        match self.state {
            VadState::Silence => "silence",
            VadState::SpeechDetected => "speech_detected",
            VadState::Speaking => "speaking",
            VadState::SpeechEnding => "speech_ending",
        }
    }
}
