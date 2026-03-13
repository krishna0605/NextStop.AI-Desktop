use std::fs;

use serde_json::Value;
use tauri::AppHandle;
use tauri::Manager;

pub fn recover_incomplete_manifests(app: &AppHandle) {
    let app_dir = app
        .path()
        .app_data_dir()
        .expect("Failed to get app_data_dir");
    let temp_dir = app_dir.join("temp");

    if !temp_dir.exists() {
        return;
    }

    if let Ok(entries) = fs::read_dir(&temp_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("json") {
                if let Ok(content) = fs::read_to_string(&path) {
                    if let Ok(mut manifest) = serde_json::from_str::<Value>(&content) {
                        if manifest["status"] == "recording" {
                            eprintln!(
                                "[NextStop Manifest] Recovering incomplete recording: {:?}",
                                path
                            );
                            // Mark as completed but notes it was recovered from crash
                            manifest["status"] = serde_json::json!("recovered");
                            let _ = fs::write(&path, manifest.to_string());

                            // In the future, this is where we would trigger the pipeline
                            // to process the orphaned .wav file.
                        }
                    }
                }
            }
        }
    }
}
