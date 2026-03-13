use crossbeam_channel::Sender;
use std::sync::atomic::{AtomicBool, Ordering};
/// NextStop AI — Native WASAPI Loopback Capture
///
/// Uses the Windows Audio Session API (WASAPI) directly to capture
/// system audio output (loopback). This is the ONLY reliable way
/// to capture "what you hear" on Windows.
///
/// The key flag is `AUDCLNT_STREAMFLAGS_LOOPBACK` which tells WASAPI
/// to capture the audio being rendered to the output device.
use std::sync::Arc;

use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::*;

use super::{AudioChunk, AudioSample, AudioSource};

// WAVE_FORMAT constants
const WAVE_FORMAT_IEEE_FLOAT: u16 = 3;
const WAVE_FORMAT_EXTENSIBLE_TAG: u16 = 0xFFFE;

// KSDATAFORMAT_SUBTYPE_IEEE_FLOAT GUID: {00000003-0000-0010-8000-00aa00389b71}
const KSDATAFORMAT_SUBTYPE_IEEE_FLOAT_GUID: windows::core::GUID =
    windows::core::GUID::from_u128(0x00000003_0000_0010_8000_00aa00389b71);

/// Holds the loopback capture thread handle
pub struct WasapiLoopback {
    running: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl WasapiLoopback {
    /// Start WASAPI loopback capture on the default render device.
    /// Sends captured audio as `AudioChunk` with `AudioSource::Loopback`.
    pub fn start(sender: Sender<AudioChunk>) -> Result<Self, String> {
        let running = Arc::new(AtomicBool::new(true));
        let running_clone = running.clone();

        let thread = std::thread::Builder::new()
            .name("wasapi-loopback".to_string())
            .spawn(move || {
                if let Err(e) = Self::capture_loop(sender, running_clone) {
                    eprintln!("[NextStop Audio] ❌ WASAPI loopback error: {}", e);
                }
            })
            .map_err(|e| format!("Failed to spawn WASAPI loopback thread: {}", e))?;

        Ok(Self {
            running,
            thread: Some(thread),
        })
    }

    /// The main WASAPI loopback capture loop
    fn capture_loop(sender: Sender<AudioChunk>, running: Arc<AtomicBool>) -> Result<(), String> {
        unsafe {
            // Initialize COM for this thread
            CoInitializeEx(None, COINIT_MULTITHREADED)
                .ok()
                .map_err(|e| format!("COM init failed: {}", e))?;

            // Get the default audio render (output) device
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("Failed to create device enumerator: {}", e))?;

            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .map_err(|e| format!("Failed to get default render device: {}", e))?;

            // Log the device ID
            if let Ok(id) = device.GetId() {
                eprintln!(
                    "[NextStop Audio] 🔊 WASAPI Loopback device ID: {:?}",
                    id.to_string()
                );
            }

            // Get the audio client
            let audio_client: IAudioClient = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Failed to activate audio client: {}", e))?;

            // Get the device's mix format
            let mix_format_ptr = audio_client
                .GetMixFormat()
                .map_err(|e| format!("Failed to get mix format: {}", e))?;
            let mix_format = &*mix_format_ptr;

            let sample_rate = mix_format.nSamplesPerSec;
            let channels = mix_format.nChannels;
            let bits_per_sample = mix_format.wBitsPerSample;
            let block_align = mix_format.nBlockAlign;

            eprintln!(
                "[NextStop Audio] 🎧 WASAPI format: {}Hz, {}ch, {}bit, block_align={}",
                sample_rate, channels, bits_per_sample, block_align
            );

            // Determine if format is float or integer
            let is_float = if mix_format.wFormatTag == WAVE_FORMAT_EXTENSIBLE_TAG {
                let ext = &*(mix_format_ptr as *const _ as *const WAVEFORMATEXTENSIBLE);
                let sub_fmt = std::ptr::read_unaligned(std::ptr::addr_of!(ext.SubFormat));
                sub_fmt == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT_GUID
            } else {
                mix_format.wFormatTag == WAVE_FORMAT_IEEE_FLOAT
            };

            let format_tag_val = mix_format.wFormatTag;
            eprintln!(
                "[NextStop Audio] 🎧 Format is {} (tag={})",
                if is_float { "FLOAT" } else { "PCM" },
                format_tag_val
            );

            // Initialize in LOOPBACK mode
            // Buffer duration: 20ms in 100-nanosecond units
            let buffer_duration = 200_000i64; // 20ms
            audio_client
                .Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    AUDCLNT_STREAMFLAGS_LOOPBACK,
                    buffer_duration,
                    0,
                    mix_format_ptr,
                    None,
                )
                .map_err(|e| format!("Failed to initialize loopback: {}", e))?;

            // Get the capture client
            let capture_client: IAudioCaptureClient = audio_client
                .GetService()
                .map_err(|e| format!("Failed to get capture client: {}", e))?;

            // Start capturing
            audio_client
                .Start()
                .map_err(|e| format!("Failed to start loopback capture: {}", e))?;

            eprintln!(
                "[NextStop Audio] ✅ WASAPI Loopback started ({}Hz, {}ch)",
                sample_rate, channels
            );

            // Capture loop
            while running.load(Ordering::SeqCst) {
                // Sleep briefly to let buffer fill (~10ms)
                std::thread::sleep(std::time::Duration::from_millis(10));

                loop {
                    let mut buffer_ptr = std::ptr::null_mut();
                    let mut frames_available = 0u32;
                    let mut flags = 0u32;

                    let hr = capture_client.GetBuffer(
                        &mut buffer_ptr,
                        &mut frames_available,
                        &mut flags,
                        None,
                        None,
                    );

                    if hr.is_err() || frames_available == 0 {
                        break;
                    }

                    let total_samples = (frames_available * channels as u32) as usize;
                    let is_silent = (flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)) != 0;

                    let samples: Vec<AudioSample> = if is_silent {
                        vec![0.0f32; total_samples]
                    } else if is_float && bits_per_sample == 32 {
                        // Float32 format (most common on modern Windows)
                        let data =
                            std::slice::from_raw_parts(buffer_ptr as *const f32, total_samples);
                        data.to_vec()
                    } else if !is_float && bits_per_sample == 16 {
                        // PCM 16-bit
                        let data =
                            std::slice::from_raw_parts(buffer_ptr as *const i16, total_samples);
                        data.iter().map(|&s| s as f32 / 32768.0).collect()
                    } else if !is_float && bits_per_sample == 32 {
                        // PCM 32-bit
                        let data =
                            std::slice::from_raw_parts(buffer_ptr as *const i32, total_samples);
                        data.iter().map(|&s| s as f32 / 2147483648.0).collect()
                    } else {
                        // Unknown format — skip
                        let _ = capture_client.ReleaseBuffer(frames_available);
                        break;
                    };

                    let _ = capture_client.ReleaseBuffer(frames_available);

                    if !samples.is_empty() {
                        let now = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_millis() as u64;

                        let peak = samples.iter().map(|s| s.abs()).fold(0.0f32, f32::max);
                        if peak > 0.001 {
                            // Only print occasionally to avoid spam
                            if std::time::SystemTime::now()
                                .duration_since(std::time::UNIX_EPOCH)
                                .unwrap()
                                .as_millis()
                                % 100
                                < 20
                            {
                                eprintln!("[NextStop Audio] 🔊 Loopback capture peak: {:.4}", peak);
                            }
                        }

                        let chunk = AudioChunk {
                            samples,
                            sample_rate,
                            channels,
                            timestamp_ms: now,
                            source: AudioSource::Loopback,
                        };

                        let _ = sender.try_send(chunk);
                    }
                }
            }

            // Cleanup
            let _ = audio_client.Stop();
            CoUninitialize();
            eprintln!("[NextStop Audio] WASAPI Loopback stopped");
        }

        Ok(())
    }

    /// Stop the loopback capture
    pub fn stop(&mut self) {
        self.running.store(false, Ordering::SeqCst);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Drop for WasapiLoopback {
    fn drop(&mut self) {
        self.stop();
    }
}
