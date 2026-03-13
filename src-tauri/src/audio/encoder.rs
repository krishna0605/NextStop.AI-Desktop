use super::AudioSample;
/// NextStop AI — Audio Encoder
///
/// Encodes audio samples from the ring buffer into:
/// - WAV (for Whisper.cpp — Local mode)
/// - Raw PCM bytes (for Gemini API — Gemini mode)
use hound::{SampleFormat as HoundSampleFormat, WavSpec, WavWriter};

/// Encode audio samples to WAV bytes (16-bit PCM, 16kHz, mono)
pub fn encode_wav(samples: &[AudioSample], sample_rate: u32) -> Result<Vec<u8>, String> {
    let spec = WavSpec {
        channels: 1,
        sample_rate,
        bits_per_sample: 16,
        sample_format: HoundSampleFormat::Int,
    };

    let mut cursor = std::io::Cursor::new(Vec::new());

    {
        let mut writer = WavWriter::new(&mut cursor, spec)
            .map_err(|e| format!("Failed to create WAV writer: {}", e))?;

        for &sample in samples {
            // Convert f32 [-1.0, 1.0] to i16
            let sample_i16 = (sample * 32767.0).clamp(-32768.0, 32767.0) as i16;
            writer
                .write_sample(sample_i16)
                .map_err(|e| format!("Failed to write WAV sample: {}", e))?;
        }

        writer
            .finalize()
            .map_err(|e| format!("Failed to finalize WAV: {}", e))?;
    }

    Ok(cursor.into_inner())
}

/// Encode audio samples to raw PCM bytes (16-bit LE, for Gemini API)
#[allow(dead_code)]
pub fn encode_pcm_bytes(samples: &[AudioSample]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(samples.len() * 2);

    for &sample in samples {
        let sample_i16 = (sample * 32767.0).clamp(-32768.0, 32767.0) as i16;
        bytes.extend_from_slice(&sample_i16.to_le_bytes());
    }

    bytes
}

/// Save WAV to a file path
#[allow(dead_code)]
pub fn save_wav_file(samples: &[AudioSample], sample_rate: u32, path: &str) -> Result<(), String> {
    let spec = WavSpec {
        channels: 1,
        sample_rate,
        bits_per_sample: 16,
        sample_format: HoundSampleFormat::Int,
    };

    let mut writer =
        WavWriter::create(path, spec).map_err(|e| format!("Failed to create WAV file: {}", e))?;

    for &sample in samples {
        let sample_i16 = (sample * 32767.0).clamp(-32768.0, 32767.0) as i16;
        writer
            .write_sample(sample_i16)
            .map_err(|e| format!("Failed to write sample: {}", e))?;
    }

    writer
        .finalize()
        .map_err(|e| format!("Failed to finalize WAV file: {}", e))?;

    Ok(())
}
