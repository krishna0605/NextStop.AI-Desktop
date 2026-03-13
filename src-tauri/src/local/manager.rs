#![allow(dead_code)]
/// NextStop AI — Ollama Process Manager
///
/// Auto-detects if Ollama is installed and running.
/// Can start the Ollama server and pull models automatically.
use std::process::Command;

/// Ollama server status
#[derive(Debug, Clone, serde::Serialize)]
pub struct OllamaStatus {
    pub installed: bool,
    pub running: bool,
    pub models_available: Vec<String>,
}

/// Check if Ollama is installed
pub fn is_installed() -> bool {
    Command::new("ollama")
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// Start Ollama server in the background
pub fn start_server() -> Result<(), String> {
    if !is_installed() {
        return Err(
            "Ollama is not installed. Install via: winget install Ollama.Ollama".to_string(),
        );
    }

    eprintln!("[NextStop Local] Starting Ollama server...");

    // Start ollama serve as a detached background process
    Command::new("cmd")
        .args(["/C", "start", "/B", "ollama", "serve"])
        .spawn()
        .map_err(|e| format!("Failed to start Ollama: {}", e))?;

    // Wait for server to become available
    std::thread::sleep(std::time::Duration::from_secs(3));

    eprintln!("[NextStop Local] Ollama server started");
    Ok(())
}

/// Pull a model via CLI (blocking)
pub fn pull_model_cli(model_name: &str) -> Result<(), String> {
    eprintln!("[NextStop Local] Pulling model via CLI: {}", model_name);

    let output = Command::new("ollama")
        .args(["pull", model_name])
        .output()
        .map_err(|e| format!("Failed to pull model: {}", e))?;

    if output.status.success() {
        eprintln!("[NextStop Local] Model {} ready", model_name);
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        Err(format!("Pull failed: {}", stderr))
    }
}

/// Get full Ollama status (installed, running, available models)
pub async fn get_status() -> OllamaStatus {
    let installed = is_installed();

    let client = super::ollama::OllamaClient::new();
    let running = client.is_running().await;

    let models_available = if running {
        match client.list_models().await {
            Ok(models) => models.iter().map(|m| m.name.clone()).collect(),
            Err(_) => vec![],
        }
    } else {
        vec![]
    };

    OllamaStatus {
        installed,
        running,
        models_available,
    }
}

/// Ensure Ollama is running with the required model
pub async fn ensure_ready(model_name: &str) -> Result<(), String> {
    // Check if installed
    if !is_installed() {
        return Err("Ollama not installed. Run: winget install Ollama.Ollama".to_string());
    }

    let client = super::ollama::OllamaClient::new();

    // Start server if not running
    if !client.is_running().await {
        start_server()?;

        // Wait and retry
        for _ in 0..10 {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            if client.is_running().await {
                break;
            }
        }

        if !client.is_running().await {
            return Err("Ollama server failed to start".to_string());
        }
    }

    // Check if model is available
    if !client.has_model(model_name).await {
        eprintln!(
            "[NextStop Local] Model {} not found, pulling...",
            model_name
        );
        client.pull_model(model_name).await?;
    }

    eprintln!("[NextStop Local] Ready with model: {}", model_name);
    Ok(())
}
