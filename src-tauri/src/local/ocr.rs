#![allow(dead_code)]
/// NextStop AI — Tesseract OCR Interface
///
/// Stub module for Tesseract OCR integration via leptess.
/// Currently uses a placeholder — will integrate leptess
/// when the user has Tesseract 5.x installed locally.
///
/// To enable: Add `leptess = "0.14"` to Cargo.toml
/// and install Tesseract 5.x + eng.traineddata

/// OCR result
#[derive(Debug, Clone, serde::Serialize)]
pub struct OcrResult {
    pub text: String,
    pub confidence: f32,
    pub detected_language: String,
}

/// Run OCR on preprocessed image bytes (placeholder)
///
/// When leptess is available, this will:
/// 1. Initialize Tesseract with eng.traineddata
/// 2. Set the preprocessed (grayscale/thresholded) image
/// 3. Extract text with confidence scores
pub fn extract_text(_image_bytes: &[u8]) -> Result<OcrResult, String> {
    // TODO: Integrate leptess when Tesseract is installed
    // let mut api = leptess::LepTess::new(None, "eng")?;
    // api.set_image_from_mem(image_bytes)?;
    // let text = api.get_utf8_text()?;
    // let confidence = api.mean_text_conf();

    Ok(OcrResult {
        text: String::new(),
        confidence: 0.0,
        detected_language: String::new(),
    })
}

/// Detect programming language from code text
pub fn detect_language(text: &str) -> String {
    let lower = text.to_lowercase();

    if lower.contains("def ") && lower.contains("self") {
        "python".to_string()
    } else if lower.contains("function") && (lower.contains("const ") || lower.contains("let ")) {
        "javascript".to_string()
    } else if lower.contains("fn ") && lower.contains("let mut") {
        "rust".to_string()
    } else if lower.contains("public static") || lower.contains("System.out") {
        "java".to_string()
    } else if lower.contains("#include") && lower.contains("int main") {
        "cpp".to_string()
    } else if lower.contains("func ") && lower.contains("fmt.") {
        "go".to_string()
    } else if lower.contains("class ") && lower.contains("def ") {
        "python".to_string()
    } else {
        "unknown".to_string()
    }
}

/// Check if Tesseract is installed
pub fn is_tesseract_installed() -> bool {
    std::process::Command::new("tesseract")
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}
