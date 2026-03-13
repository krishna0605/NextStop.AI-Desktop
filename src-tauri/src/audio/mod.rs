pub mod buffer;
/// NextStop AI — Audio Pipeline Module
///
/// Provides audio capture (mic + WASAPI loopback), processing,
/// and encoding for both Local (Whisper) and Gemini modes.
/// Mic and loopback audio are stored in SEPARATE ring buffers
/// for speaker-aware transcription.
pub mod capture;
pub mod disk_writer;
pub mod encoder;
pub mod manifest;
pub mod mixer;
pub mod resampler;
pub mod vad;
pub mod wasapi_loopback;

use crossbeam_channel::{bounded, Receiver, Sender};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{AppHandle, Emitter, Manager};

use crate::audio::buffer::RingBuffer;
use crate::audio::disk_writer::DiskWriter;
use crate::audio::resampler::AudioResampler;
use crate::audio::vad::VoiceActivityDetector;

/// Audio sample type (f32 mono)
pub type AudioSample = f32;

/// Audio source label
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum AudioSource {
    Mic,      // Your voice (interviewee / Krishna)
    Loopback, // System audio (interviewer's voice)
}

/// A chunk of audio samples with metadata
#[derive(Debug, Clone)]
pub struct AudioChunk {
    pub samples: Vec<AudioSample>,
    pub sample_rate: u32,
    pub channels: u16,
    #[allow(dead_code)]
    pub timestamp_ms: u64,
    /// Which source this chunk came from
    pub source: AudioSource,
}

/// Audio pipeline configuration
#[derive(Debug, Clone)]
pub struct AudioConfig {
    pub target_sample_rate: u32,
    pub buffer_duration_secs: u32,
    pub vad_threshold: f32,
    pub vad_speech_ms: u32,
    pub vad_silence_ms: u32,
}

impl Default for AudioConfig {
    fn default() -> Self {
        Self {
            target_sample_rate: 16000,
            buffer_duration_secs: 30,
            vad_threshold: 0.02,
            vad_speech_ms: 300,
            vad_silence_ms: 500,
        }
    }
}

/// The main audio pipeline — manages capture, processing, and buffering.
/// Maintains SEPARATE ring buffers for mic and loopback audio.
/// This struct is Send + Sync safe (no cpal Stream stored directly).
pub struct AudioPipeline {
    config: AudioConfig,
    /// Mic audio buffer (your voice / Krishna)
    mic_buffer: Arc<RingBuffer>,
    /// Loopback audio buffer (interviewer's voice / system audio)
    loopback_buffer: Arc<RingBuffer>,
    /// Combined buffer for backward compatibility (Ask AI uses this)
    combined_buffer: Arc<RingBuffer>,
    /// Raw un-gated mic buffer for Syncing to Stereo Deepgram
    raw_mic_buffer: Arc<RingBuffer>,
    /// Raw un-gated loopback buffer for Syncing to Stereo Deepgram
    raw_loopback_buffer: Arc<RingBuffer>,

    is_running: Arc<AtomicBool>,
    is_paused: Arc<AtomicBool>,
    /// Channel to signal the capture thread to stop
    stop_tx: Option<Sender<()>>,
    pub disk_writer: Arc<DiskWriter>,
}

// AudioPipeline is Send + Sync because it doesn't hold cpal::Stream
unsafe impl Send for AudioPipeline {}
unsafe impl Sync for AudioPipeline {}

impl AudioPipeline {
    pub fn new(config: AudioConfig) -> Self {
        let buffer_samples = config.target_sample_rate * config.buffer_duration_secs;
        let mic_buffer = Arc::new(RingBuffer::new(buffer_samples as usize));
        let loopback_buffer = Arc::new(RingBuffer::new(buffer_samples as usize));
        let combined_buffer = Arc::new(RingBuffer::new(buffer_samples as usize));
        let raw_mic_buffer = Arc::new(RingBuffer::new(buffer_samples as usize));
        let raw_loopback_buffer = Arc::new(RingBuffer::new(buffer_samples as usize));

        let target_sample_rate = config.target_sample_rate;
        Self {
            config,
            mic_buffer,
            loopback_buffer,
            combined_buffer,
            raw_mic_buffer,
            raw_loopback_buffer,
            is_running: Arc::new(AtomicBool::new(false)),
            is_paused: Arc::new(AtomicBool::new(false)),
            stop_tx: None,
            disk_writer: Arc::new(DiskWriter::new(target_sample_rate, 2)), // 2 Channels for Stereo!
        }
    }

    /// Start the audio pipeline
    pub fn start(
        &mut self,
        app: AppHandle,
        meeting_id: Option<String>,
        preferred_input_device: Option<String>,
    ) -> Result<(), String> {
        if self.is_running.load(Ordering::SeqCst) {
            return Err("Audio pipeline already running".to_string());
        }

        let (mic_tx, mic_rx): (Sender<AudioChunk>, Receiver<AudioChunk>) = bounded(128);
        let (loopback_tx, loopback_rx): (Sender<AudioChunk>, Receiver<AudioChunk>) = bounded(128);
        let (stop_tx, stop_rx): (Sender<()>, Receiver<()>) = bounded(1);

        self.stop_tx = Some(stop_tx);
        self.is_running.store(true, Ordering::SeqCst);

        // Start disk writer if a meeting ID is provided
        if let Some(ref mid) = meeting_id {
            if let Err(e) = self.disk_writer.start(&app, mid) {
                eprintln!("[NextStop Audio] Failed to start disk writer: {}", e);
            }
        }

        // Spawn capture thread — cpal::Stream lives here (it's !Send, so it
        // must be created and dropped on the same thread)
        std::thread::Builder::new()
            .name("audio-capture".to_string())
            .spawn(move || {
                match capture::AudioCapture::start(mic_tx, loopback_tx, preferred_input_device) {
                    Ok(_capture) => {
                        eprintln!("[NextStop Audio] Capture started (mic + loopback)");
                        // Block until stop signal
                        let _ = stop_rx.recv();
                        eprintln!("[NextStop Audio] Capture stopped");
                        // _capture drops here, stopping streams
                    }
                    Err(e) => {
                        eprintln!("[NextStop Audio] Capture failed: {}", e);
                    }
                }
            })
            .map_err(|e| format!("Failed to spawn capture thread: {}", e))?;

        // Spawn processing thread — routes audio to correct buffer based on source
        let config = self.config.clone();
        let mic_buffer = self.mic_buffer.clone();
        let loopback_buffer = self.loopback_buffer.clone();
        let combined_buffer = self.combined_buffer.clone();
        let raw_mic_buffer = self.raw_mic_buffer.clone();
        let raw_loopback_buffer = self.raw_loopback_buffer.clone();
        let is_running = self.is_running.clone();
        let is_paused = self.is_paused.clone();
        let app_em = app.clone();

        std::thread::Builder::new()
            .name("audio-processor".to_string())
            .spawn(move || {
                let mut mic_resampler = AudioResampler::new(config.target_sample_rate);
                let mut loopback_resampler = AudioResampler::new(config.target_sample_rate);
                let mut mic_vad = VoiceActivityDetector::new(
                    config.vad_threshold,
                    config.vad_speech_ms,
                    config.vad_silence_ms,
                    config.target_sample_rate,
                );
                let _loopback_vad = VoiceActivityDetector::new(
                    config.vad_threshold,
                    config.vad_speech_ms,
                    config.vad_silence_ms,
                    config.target_sample_rate,
                );

                let mut mic_log_counter: u32 = 0;
                let mut lb_log_counter: u32 = 0;

                while is_running.load(Ordering::SeqCst) {
                    crossbeam_channel::select! {
                        recv(mic_rx) -> msg => {
                            if let Ok(chunk) = msg {
                                if is_paused.load(Ordering::SeqCst) { continue; }
                                let resampled = mic_resampler.resample(&chunk);
                                let rms = calculate_rms(&resampled);
                                let _ = app_em.emit("audio_level_mic", rms);

                                // Log mic peaks periodically
                                mic_log_counter += 1;
                                if mic_log_counter % 10 == 0 {
                                    let peak = resampled.iter().map(|s| s.abs()).fold(0.0f32, f32::max);
                                    if peak > 0.001 {
                                        eprintln!("[NextStop Audio] 🎤 Mic capture peak: {:.4}", peak);
                                    }
                                }

                                combined_buffer.write(&resampled);
                                raw_mic_buffer.write(&resampled);

                                if mic_vad.process(&resampled) {
                                    mic_buffer.write(&resampled);
                                }
                            } else {
                                break;
                            }
                        },
                        recv(loopback_rx) -> msg => {
                            if let Ok(chunk) = msg {
                                if is_paused.load(Ordering::SeqCst) { continue; }
                                let resampled = loopback_resampler.resample(&chunk);
                                let rms = calculate_rms(&resampled);
                                let _ = app_em.emit("audio_level_loopback", rms);

                                // Log loopback peaks periodically  
                                lb_log_counter += 1;
                                if lb_log_counter % 10 == 0 {
                                    let peak = resampled.iter().map(|s| s.abs()).fold(0.0f32, f32::max);
                                    if peak > 0.001 {
                                        eprintln!("[NextStop Audio] 🔊 Loopback(proc) peak: {:.4}", peak);
                                    }
                                }

                                loopback_buffer.write(&resampled);
                                combined_buffer.write(&resampled);
                                raw_loopback_buffer.write(&resampled);
                            } else {
                                break;
                            }
                        },
                        default(std::time::Duration::from_millis(100)) => {
                            // No data on either channel, just loop back
                        }
                    }
                }
                eprintln!("[NextStop Audio] Processing thread stopped");
            })
            .map_err(|e| format!("Failed to spawn audio processor: {}", e))?;

        // Spawn syncer thread — pulls raw buffers, interleaves as stereo, and sends to DiskWriter/Deepgram
        let syncer_is_running = self.is_running.clone();
        let syncer_is_paused = self.is_paused.clone();
        let syncer_mic = self.raw_mic_buffer.clone();
        let syncer_loopback = self.raw_loopback_buffer.clone();
        let syncer_app = app.clone();
        let syncer_disk = self.disk_writer.clone();

        std::thread::Builder::new()
            .name("audio-syncer".to_string())
            .spawn(move || {
                while syncer_is_running.load(Ordering::SeqCst) {
                    std::thread::sleep(std::time::Duration::from_millis(100));
                    if syncer_is_paused.load(Ordering::SeqCst) {
                        continue;
                    }

                    // Pull unread chunks
                    let mic_samples = syncer_mic.read_new();
                    let loopback_samples = syncer_loopback.read_new();

                    let max_len = mic_samples.len().max(loopback_samples.len());
                    if max_len == 0 {
                        continue;
                    }

                    // Interleave as Stereo: L = Mic, R = Loopback
                    let mut interleaved = Vec::with_capacity(max_len * 2);
                    for i in 0..max_len {
                        let l = if i < mic_samples.len() {
                            mic_samples[i]
                        } else {
                            0.0
                        };
                        let r = if i < loopback_samples.len() {
                            loopback_samples[i]
                        } else {
                            0.0
                        };
                        interleaved.push(l);
                        interleaved.push(r);
                    }

                    // Forward stereo interleaved stream to Disk
                    syncer_disk.write_chunk(&interleaved);

                    // Forward stereo interleaved stream to Deepgram
                    if let Some(dg_state) = syncer_app
                        .try_state::<std::sync::Mutex<crate::api::deepgram::DeepgramClient>>()
                    {
                        if let Ok(dg) = dg_state.lock() {
                            dg.send_audio(&interleaved);
                        }
                    }
                }
                eprintln!("[NextStop Audio] Sync thread stopped");
            })
            .map_err(|e| format!("Failed to spawn audio syncer: {}", e))?;

        eprintln!("[NextStop Audio] Pipeline started (separate mic/loopback buffers)");
        Ok(())
    }

    /// Stop the audio pipeline
    pub fn stop(&mut self) {
        self.is_running.store(false, Ordering::SeqCst);
        // Send stop signal to capture thread
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(());
        }
        self.disk_writer.stop();
        eprintln!("[NextStop Audio] Pipeline stopped");
    }

    pub fn pause(&self) {
        self.is_paused.store(true, Ordering::SeqCst);
    }

    pub fn resume(&self) {
        self.is_paused.store(false, Ordering::SeqCst);
    }

    /// Get the last N seconds of combined audio (for "Ask AI" / backward compat)
    pub fn get_audio(&self, duration_secs: f32) -> Vec<AudioSample> {
        let num_samples = (self.config.target_sample_rate as f32 * duration_secs) as usize;
        self.combined_buffer.read_last(num_samples)
    }

    /// Get NEW (unread) mic audio since last call (for transcription)
    #[allow(dead_code)]
    pub fn get_new_mic_audio(&self) -> Vec<AudioSample> {
        self.mic_buffer.read_new()
    }

    /// Get NEW (unread) loopback audio since last call (for transcription)
    #[allow(dead_code)]
    pub fn get_new_loopback_audio(&self) -> Vec<AudioSample> {
        self.loopback_buffer.read_new()
    }

    /// Get NEW (unread) combined audio since last call (for transcription)
    /// This buffer always has audio — not VAD-gated — so the transcriber
    /// never misses the start of speech.
    #[allow(dead_code)]
    pub fn get_new_combined_audio(&self) -> Vec<AudioSample> {
        self.combined_buffer.read_new()
    }

    pub fn is_running(&self) -> bool {
        self.is_running.load(Ordering::SeqCst)
    }
}

fn calculate_rms(samples: &[AudioSample]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum_squares: f32 = samples.iter().map(|s| s * s).sum();
    (sum_squares / samples.len() as f32).sqrt()
}
