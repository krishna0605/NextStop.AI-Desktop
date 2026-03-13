use hound::{SampleFormat, WavSpec, WavWriter};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;
use tauri::Manager;

pub struct DiskWriter {
    writer: Mutex<Option<WavWriter<std::io::BufWriter<fs::File>>>>,
    file_path: Mutex<Option<PathBuf>>,
    sample_rate: u32,
    channels: u16,
}

impl DiskWriter {
    pub fn new(sample_rate: u32, channels: u16) -> Self {
        Self {
            writer: Mutex::new(None),
            file_path: Mutex::new(None),
            sample_rate,
            channels,
        }
    }

    pub fn start(&self, app: &AppHandle, meeting_id: &str) -> std::io::Result<()> {
        let app_dir = app
            .path()
            .app_data_dir()
            .expect("Failed to get app_data_dir");
        let temp_dir = app_dir.join("temp");
        fs::create_dir_all(&temp_dir)?;

        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();

        // Save raw interleaved file
        let path = temp_dir.join(format!("{}_{}.wav", meeting_id, timestamp));

        let spec = WavSpec {
            channels: self.channels,
            sample_rate: self.sample_rate,
            bits_per_sample: 16,
            sample_format: SampleFormat::Int,
        };

        let wav_writer = WavWriter::create(&path, spec)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;

        *self.writer.lock().unwrap() = Some(wav_writer);
        *self.file_path.lock().unwrap() = Some(path.clone());

        // Also create the manifest
        let manifest_path = temp_dir.join(format!("{}_{}.json", meeting_id, timestamp));
        let manifest_content = serde_json::json!({
            "meeting_id": meeting_id,
            "start_time": timestamp,
            "status": "recording",
            "wav_file": path.to_string_lossy()
        });
        fs::write(manifest_path, manifest_content.to_string())?;

        eprintln!("[NextStop DiskWriter] Started writing to {:?}", path);
        Ok(())
    }

    pub fn write_chunk(&self, samples: &[f32]) {
        let mut writer_guard = self.writer.lock().unwrap();
        if let Some(writer) = writer_guard.as_mut() {
            for &sample in samples {
                // Convert f32 to i16 for compact WAV storage
                let pcm = (sample * 32767.0).clamp(-32768.0, 32767.0) as i16;
                let _ = writer.write_sample(pcm);
            }
        }
    }

    pub fn stop(&self) {
        let mut writer_guard = self.writer.lock().unwrap();
        if let Some(mut writer) = writer_guard.take() {
            let _ = writer.flush();
            let _ = writer.finalize();

            let path_guard = self.file_path.lock().unwrap();
            if let Some(path) = path_guard.as_ref() {
                eprintln!("[NextStop DiskWriter] Stopped writing to {:?}", path);

                // Update manifest
                let manifest_path = path.with_extension("json");
                if let Ok(manifest_str) = fs::read_to_string(&manifest_path) {
                    if let Ok(mut manifest) =
                        serde_json::from_str::<serde_json::Value>(&manifest_str)
                    {
                        manifest["status"] = serde_json::json!("completed");
                        manifest["end_time"] = serde_json::json!(SystemTime::now()
                            .duration_since(UNIX_EPOCH)
                            .unwrap()
                            .as_secs());
                        let _ = fs::write(manifest_path, manifest.to_string());
                    }
                }
            }
        }
    }
}
