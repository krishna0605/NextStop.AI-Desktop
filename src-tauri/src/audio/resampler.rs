use super::mixer;
use super::{AudioChunk, AudioSample};
/// NextStop AI — Audio Resampler
///
/// Resamples audio from arbitrary sample rates to 16kHz mono
/// using the rubato crate (high-quality sinc interpolation).
///
/// Uses an internal accumulation buffer so the SincFixedIn resampler
/// is initialized ONCE with a fixed chunk size, avoiding thrashing.
use rubato::{
    Resampler, SincFixedIn, SincInterpolationParameters, SincInterpolationType, WindowFunction,
};

/// Fixed processing block size (in mono samples at the SOURCE rate).
/// 480 samples at 48kHz = 10ms blocks. Small enough for low latency.
const FIXED_BLOCK_SIZE: usize = 480;

/// Resamples audio chunks to the target sample rate (16kHz)
pub struct AudioResampler {
    target_rate: u32,
    resampler: Option<SincFixedIn<f64>>,
    current_source_rate: u32,
    /// Accumulation buffer: collects variable-length chunks until we have
    /// at least FIXED_BLOCK_SIZE samples, then processes in fixed blocks.
    accum: Vec<AudioSample>,
}

impl AudioResampler {
    pub fn new(target_rate: u32) -> Self {
        Self {
            target_rate,
            resampler: None,
            current_source_rate: 0,
            accum: Vec::with_capacity(FIXED_BLOCK_SIZE * 4),
        }
    }

    /// Initialize (or re-initialize if source rate changed) the resampler
    fn ensure_resampler(&mut self, source_rate: u32) {
        if self.resampler.is_some() && self.current_source_rate == source_rate {
            return; // Already initialized for this rate
        }

        let ratio = self.target_rate as f64 / source_rate as f64;
        let params = SincInterpolationParameters {
            sinc_len: 256,
            f_cutoff: 0.95,
            interpolation: SincInterpolationType::Linear,
            oversampling_factor: 128,
            window: WindowFunction::BlackmanHarris2,
        };

        match SincFixedIn::<f64>::new(
            ratio,
            2.0,
            params,
            FIXED_BLOCK_SIZE,
            1, // mono
        ) {
            Ok(r) => {
                self.resampler = Some(r);
                self.current_source_rate = source_rate;
                self.accum.clear();
                eprintln!(
                    "[NextStop Audio] Resampler initialized: {}Hz -> {}Hz (block={})",
                    source_rate, self.target_rate, FIXED_BLOCK_SIZE
                );
            }
            Err(e) => {
                eprintln!("[NextStop Audio] Resampler init failed: {}", e);
            }
        }
    }

    /// Resample an audio chunk to the target sample rate.
    /// Returns mono f32 samples at the target rate.
    pub fn resample(&mut self, chunk: &AudioChunk) -> Vec<AudioSample> {
        // First, mix to mono
        let mono = mixer::preprocess(chunk);

        // If already at target rate, return as-is
        if chunk.sample_rate == self.target_rate {
            return mono;
        }

        if mono.is_empty() {
            return vec![];
        }

        // Ensure resampler is ready
        self.ensure_resampler(chunk.sample_rate);

        // Append incoming mono data to accumulation buffer
        self.accum.extend_from_slice(&mono);

        let mut output = Vec::new();

        // Process in fixed-size blocks
        if let Some(resampler) = &mut self.resampler {
            while self.accum.len() >= FIXED_BLOCK_SIZE {
                // Take exactly FIXED_BLOCK_SIZE samples
                let block: Vec<f64> = self
                    .accum
                    .drain(..FIXED_BLOCK_SIZE)
                    .map(|s| s as f64)
                    .collect();

                let input_channels = vec![block];

                match resampler.process(&input_channels, None) {
                    Ok(resampled) => {
                        if let Some(channel) = resampled.first() {
                            output.extend(channel.iter().map(|s| *s as f32));
                        }
                    }
                    Err(e) => {
                        eprintln!("[NextStop Audio] Resample block failed: {}", e);
                    }
                }
            }
        }

        output
    }
}
