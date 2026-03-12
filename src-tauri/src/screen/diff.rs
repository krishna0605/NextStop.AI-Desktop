/// NextStop AI — Change Detection (Pixel Diff)
///
/// Compares two screenshots and determines if there's a meaningful
/// change (> threshold). Skips processing if nothing changed.

use image::RgbaImage;

/// Compare two images and return the percentage of changed pixels
pub fn pixel_diff_percentage(prev: &RgbaImage, curr: &RgbaImage) -> f32 {
    // If dimensions differ, consider it 100% changed
    if prev.width() != curr.width() || prev.height() != curr.height() {
        return 1.0;
    }

    let total_pixels = (prev.width() * prev.height()) as f32;
    if total_pixels == 0.0 {
        return 0.0;
    }

    let mut changed_pixels = 0u32;
    let diff_threshold: u8 = 30; // Per-channel tolerance

    for (p, c) in prev.pixels().zip(curr.pixels()) {
        let dr = (p[0] as i16 - c[0] as i16).unsigned_abs();
        let dg = (p[1] as i16 - c[1] as i16).unsigned_abs();
        let db = (p[2] as i16 - c[2] as i16).unsigned_abs();

        if dr > diff_threshold as u16 || dg > diff_threshold as u16 || db > diff_threshold as u16 {
            changed_pixels += 1;
        }
    }

    changed_pixels as f32 / total_pixels
}

/// Check if two images are meaningfully different
pub fn has_changed(prev: &RgbaImage, curr: &RgbaImage, threshold: f32) -> bool {
    pixel_diff_percentage(prev, curr) > threshold
}

/// Change detection state
pub struct DiffDetector {
    previous: Option<RgbaImage>,
    threshold: f32,
}

impl DiffDetector {
    pub fn new(threshold: f32) -> Self {
        Self {
            previous: None,
            threshold,
        }
    }

    /// Check if the new image is different from the previous one.
    /// Updates internal state. Returns true if changed (or first capture).
    pub fn check(&mut self, current: &RgbaImage) -> bool {
        let changed = match &self.previous {
            None => true, // First capture is always "changed"
            Some(prev) => has_changed(prev, current, self.threshold),
        };

        if changed {
            self.previous = Some(current.clone());
        }

        changed
    }
}
