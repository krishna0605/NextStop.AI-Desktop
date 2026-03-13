/// NextStop AI — PNG Compression + Resize
///
/// Compresses and resizes screenshots for Gemini Vision API
/// and session storage.
use image::{imageops::FilterType, DynamicImage, RgbaImage};
use std::io::Cursor;

/// Resize image to max width while maintaining aspect ratio
pub fn resize_for_api(img: &RgbaImage, max_width: u32) -> RgbaImage {
    let (w, h) = img.dimensions();

    if w <= max_width {
        return img.clone();
    }

    let ratio = max_width as f32 / w as f32;
    let new_height = (h as f32 * ratio) as u32;

    let dynamic = DynamicImage::ImageRgba8(img.clone());
    dynamic
        .resize(max_width, new_height, FilterType::Lanczos3)
        .to_rgba8()
}

/// Encode an RGBA image to PNG bytes
pub fn encode_png(img: &RgbaImage) -> Result<Vec<u8>, String> {
    let mut buf = Cursor::new(Vec::new());
    let dynamic = DynamicImage::ImageRgba8(img.clone());

    dynamic
        .write_to(&mut buf, image::ImageFormat::Png)
        .map_err(|e| format!("Failed to encode PNG: {}", e))?;

    Ok(buf.into_inner())
}

/// Compress and resize for API usage
pub fn compress_for_api(img: &RgbaImage, max_width: u32) -> Result<Vec<u8>, String> {
    let resized = resize_for_api(img, max_width);
    encode_png(&resized)
}
