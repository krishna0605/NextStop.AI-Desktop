/// NextStop AI — Audio Capture (Mic + WASAPI Loopback)
///
/// Uses the `cpal` crate for microphone (your voice) and
/// native WASAPI loopback for system audio (interviewer's voice).
///
/// Each AudioChunk is tagged with its source (Mic or Loopback)
/// so the processing thread can route to the correct buffer.
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat, SizedSample, Stream};
use crossbeam_channel::Sender;

use super::wasapi_loopback::WasapiLoopback;
use super::{AudioChunk, AudioSample, AudioSource};

/// Holds running audio streams
pub struct AudioCapture {
    _mic_stream: Option<Stream>,
    _loopback: Option<WasapiLoopback>,
}

impl AudioCapture {
    /// Start capturing from mic and loopback using SEPARATE channels
    pub fn start(
        mic_sender: Sender<AudioChunk>,
        loopback_sender: Sender<AudioChunk>,
        preferred_input_device: Option<String>,
    ) -> Result<Self, String> {
        let host = cpal::default_host();

        // ── Microphone Stream (your voice) ──
        let mic_stream = Self::start_input_stream(
            &host,
            mic_sender,
            AudioSource::Mic,
            "mic",
            preferred_input_device,
        )?;

        // ── Native WASAPI Loopback (interviewer's voice / system audio) ──
        let loopback = match WasapiLoopback::start(loopback_sender) {
            Ok(lb) => {
                eprintln!("[NextStop Audio] ✅ Native WASAPI Loopback active — interviewer audio via system output");
                Some(lb)
            }
            Err(e) => {
                eprintln!(
                    "[NextStop Audio] ⚠️ WASAPI Loopback unavailable ({}). Using mic-only mode.",
                    e
                );
                None
            }
        };

        Ok(Self {
            _mic_stream: Some(mic_stream),
            _loopback: loopback,
        })
    }

    /// Start an input stream from the default input device (microphone)
    fn start_input_stream(
        host: &cpal::Host,
        sender: Sender<AudioChunk>,
        source: AudioSource,
        label: &str,
        preferred_input_device: Option<String>,
    ) -> Result<Stream, String> {
        let device = Self::select_input_device(host, preferred_input_device)?;

        let config = device
            .default_input_config()
            .map_err(|e| format!("Failed to get input config: {}", e))?;

        let sample_rate = config.sample_rate().0;
        let channels = config.channels();

        eprintln!(
            "[NextStop Audio] {} device: {} ({}Hz, {}ch)",
            label,
            device.name().unwrap_or_default(),
            sample_rate,
            channels
        );

        let stream_config: cpal::StreamConfig = config.config();

        let stream = match config.sample_format() {
            SampleFormat::F32 => Self::build_stream::<f32>(
                &device,
                &stream_config,
                sender,
                sample_rate,
                channels,
                source,
                label,
            ),
            SampleFormat::I16 => Self::build_stream::<i16>(
                &device,
                &stream_config,
                sender,
                sample_rate,
                channels,
                source,
                label,
            ),
            SampleFormat::I32 => Self::build_stream::<i32>(
                &device,
                &stream_config,
                sender,
                sample_rate,
                channels,
                source,
                label,
            ),
            format => Err(format!("Unsupported sample format: {:?}", format)),
        }?;

        stream
            .play()
            .map_err(|e| format!("Failed to play {} stream: {}", label, e))?;
        Ok(stream)
    }

    fn select_input_device(
        host: &cpal::Host,
        preferred_input_device: Option<String>,
    ) -> Result<cpal::Device, String> {
        if let Some(preferred_name) = preferred_input_device {
            match host.input_devices() {
                Ok(mut devices) => {
                    if let Some(device) = devices.find(|device| {
                        device
                            .name()
                            .map(|name| name == preferred_name)
                            .unwrap_or(false)
                    }) {
                        eprintln!(
                            "[NextStop Audio] Using selected microphone: {}",
                            preferred_name
                        );
                        return Ok(device);
                    }

                    eprintln!(
                        "[NextStop Audio] Selected microphone '{}' not found, falling back to default input device",
                        preferred_name
                    );
                }
                Err(e) => {
                    eprintln!(
                        "[NextStop Audio] Failed to enumerate input devices ({}), falling back to default input device",
                        e
                    );
                }
            }
        }

        host.default_input_device()
            .ok_or("No input device found".to_string())
    }

    /// Build a typed input stream that converts samples to f32 and tags with source
    fn build_stream<T>(
        device: &cpal::Device,
        config: &cpal::StreamConfig,
        sender: Sender<AudioChunk>,
        sample_rate: u32,
        channels: u16,
        source: AudioSource,
        label: &str,
    ) -> Result<Stream, String>
    where
        T: Sample + SizedSample + Send + 'static,
        f32: FromSample<T>,
    {
        let label = label.to_string();

        device
            .build_input_stream(
                config,
                move |data: &[T], _: &cpal::InputCallbackInfo| {
                    let samples: Vec<AudioSample> =
                        data.iter().map(|s| f32::from_sample(*s)).collect();

                    let now = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_millis() as u64;

                    let chunk = AudioChunk {
                        samples,
                        sample_rate,
                        channels,
                        timestamp_ms: now,
                        source,
                    };

                    let _ = sender.try_send(chunk);
                },
                move |err| {
                    eprintln!("[NextStop Audio] {} stream error: {}", label, err);
                },
                None,
            )
            .map_err(|e| format!("Failed to build input stream: {}", e))
    }
}
