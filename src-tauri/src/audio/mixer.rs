/// NextStop AI — Audio Mixer
///
/// Merges or selects between mic and loopback audio streams.
/// For now, we keep them on the same channel and process sequentially.

use super::{AudioChunk, AudioSample};

/// Mix stereo/multi-channel audio down to mono
pub fn to_mono(samples: &[AudioSample], channels: u16) -> Vec<AudioSample> {
    if channels == 1 {
        return samples.to_vec();
    }

    let ch = channels as usize;
    samples
        .chunks(ch)
        .map(|frame| {
            let sum: f32 = frame.iter().sum();
            sum / ch as f32
        })
        .collect()
}

/// Mix two mono audio buffers together (additive mix with 0.5 gain each)
#[allow(dead_code)]
pub fn mix_streams(a: &[AudioSample], b: &[AudioSample]) -> Vec<AudioSample> {
    let len = a.len().max(b.len());
    let mut output = vec![0.0; len];

    for i in 0..len {
        let sa = if i < a.len() { a[i] } else { 0.0 };
        let sb = if i < b.len() { b[i] } else { 0.0 };
        output[i] = (sa + sb) * 0.5;
    }

    output
}

/// Pre-process an audio chunk: convert to mono
pub fn preprocess(chunk: &AudioChunk) -> Vec<AudioSample> {
    to_mono(&chunk.samples, chunk.channels)
}
