#![allow(dead_code)]
/// NextStop AI — Image Preprocessing (for OCR)
///
/// Prepares screenshots for Tesseract OCR in Local mode:
/// - Grayscale conversion
/// - Contrast enhancement
/// - Sharpening
use image::{GrayImage, Luma, RgbaImage};

/// Convert RGBA image to grayscale
pub fn to_grayscale(img: &RgbaImage) -> GrayImage {
    image::imageops::grayscale(img)
}

/// Apply contrast enhancement (simple linear stretch)
pub fn enhance_contrast(img: &GrayImage, factor: f32) -> GrayImage {
    let (width, height) = img.dimensions();
    let mut output = GrayImage::new(width, height);

    // Find min/max for normalization
    let mut min_val = 255u8;
    let mut max_val = 0u8;

    for pixel in img.pixels() {
        let v = pixel[0];
        if v < min_val {
            min_val = v;
        }
        if v > max_val {
            max_val = v;
        }
    }

    let range = (max_val - min_val) as f32;
    if range < 1.0 {
        return img.clone();
    }

    for (x, y, pixel) in img.enumerate_pixels() {
        let normalized = (pixel[0] - min_val) as f32 / range;
        let enhanced = (normalized * factor).clamp(0.0, 1.0);
        let val = (enhanced * 255.0) as u8;
        output.put_pixel(x, y, Luma([val]));
    }

    output
}

/// Apply binary threshold (for clean text extraction)
pub fn threshold(img: &GrayImage, thresh: u8) -> GrayImage {
    let (width, height) = img.dimensions();
    let mut output = GrayImage::new(width, height);

    for (x, y, pixel) in img.enumerate_pixels() {
        let val = if pixel[0] > thresh { 255 } else { 0 };
        output.put_pixel(x, y, Luma([val]));
    }

    output
}

/// Full preprocessing pipeline for OCR
pub fn preprocess_for_ocr(img: &RgbaImage) -> GrayImage {
    let gray = to_grayscale(img);
    let contrasted = enhance_contrast(&gray, 1.3);
    threshold(&contrasted, 128)
}
