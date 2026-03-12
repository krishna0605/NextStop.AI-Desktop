/// NextStop AI — Thread-safe Ring Buffer
///
/// A 30-second sliding window ring buffer for audio samples.
/// Uses a Mutex for thread-safe read/write from capture and consumer threads.
/// Supports both `read_last()` (re-reads same data) and `read_new()` (advances cursor).

use std::sync::Mutex;
use super::AudioSample;

/// Thread-safe ring buffer for audio samples
pub struct RingBuffer {
    inner: Mutex<RingBufferInner>,
}

struct RingBufferInner {
    buffer: Vec<AudioSample>,
    capacity: usize,
    write_pos: usize,
    total_written: usize,
    /// Read cursor for `read_new()` — tracks how many samples have been consumed
    read_total: usize,
}

impl RingBuffer {
    /// Create a new ring buffer with the given capacity (in samples)
    pub fn new(capacity: usize) -> Self {
        Self {
            inner: Mutex::new(RingBufferInner {
                buffer: vec![0.0; capacity],
                capacity,
                write_pos: 0,
                total_written: 0,
                read_total: 0,
            }),
        }
    }

    /// Write audio samples to the buffer (overwrites oldest data)
    pub fn write(&self, samples: &[AudioSample]) {
        let mut inner = self.inner.lock().unwrap();

        for &sample in samples {
            let pos = inner.write_pos;
            inner.buffer[pos] = sample;
            inner.write_pos = (pos + 1) % inner.capacity;
            inner.total_written += 1;
        }
    }

    /// Read the last N samples from the buffer (does NOT advance read cursor).
    /// Used by "Ask AI" and other non-streaming consumers.
    pub fn read_last(&self, num_samples: usize) -> Vec<AudioSample> {
        let inner = self.inner.lock().unwrap();

        let available = inner.total_written.min(inner.capacity);
        let read_count = num_samples.min(available);

        if read_count == 0 {
            return vec![];
        }

        let mut output = vec![0.0; read_count];
        let start_pos = if inner.write_pos >= read_count {
            inner.write_pos - read_count
        } else {
            inner.capacity - (read_count - inner.write_pos)
        };

        for i in 0..read_count {
            let idx = (start_pos + i) % inner.capacity;
            output[i] = inner.buffer[idx];
        }

        output
    }

    /// Read only NEW (unread) samples since the last call to `read_new()`.
    /// Advances the internal read cursor so the same audio is never returned twice.
    /// Returns an empty vec if no new audio is available.
    pub fn read_new(&self) -> Vec<AudioSample> {
        let mut inner = self.inner.lock().unwrap();

        // How many new samples are available?
        let new_count = inner.total_written.saturating_sub(inner.read_total);

        if new_count == 0 {
            return vec![];
        }

        // Cap at buffer capacity (if we fell behind, we lost old data)
        let readable = new_count.min(inner.capacity);

        let mut output = vec![0.0; readable];
        // The newest sample is at write_pos - 1, so start from write_pos - readable
        let start_pos = if inner.write_pos >= readable {
            inner.write_pos - readable
        } else {
            inner.capacity - (readable - inner.write_pos)
        };

        for i in 0..readable {
            let idx = (start_pos + i) % inner.capacity;
            output[i] = inner.buffer[idx];
        }

        // Advance read cursor
        inner.read_total = inner.total_written;

        output
    }

    /// Get the total number of samples written (for diagnostics)
    #[allow(dead_code)]
    pub fn total_written(&self) -> usize {
        self.inner.lock().unwrap().total_written
    }

    /// Clear the buffer
    #[allow(dead_code)]
    pub fn clear(&self) {
        let mut inner = self.inner.lock().unwrap();
        inner.buffer.fill(0.0);
        inner.write_pos = 0;
        inner.total_written = 0;
        inner.read_total = 0;
    }
}
