use tauri::{State, AppHandle};
use std::sync::Mutex;
use crate::db::Database;
use crate::audio::AudioPipeline;
use crate::engine::intelligence::IntelligenceEngine;
use cpal::traits::{DeviceTrait, HostTrait};

// Legacy type stubs for backward-compatibility with engine::router and engine::transcriber
pub struct AuthState;
pub struct AudioState {
    pub pipeline: Mutex<AudioPipeline>,
}
pub struct SessionManagerState {
    pub manager: crate::engine::session::SessionManager,
}

#[tauri::command]
pub fn create_meeting(
    db: State<'_, Database>,
    id: String,
    title: String,
) -> Result<(), String> {
    db.create_meeting(id, title).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn append_transcript_chunk(
    db: State<'_, Database>,
    id: String,
    meeting_id: String,
    start_time_ms: f64,
    end_time_ms: f64,
    speaker_id: String,
    content: String,
) -> Result<(), String> {
    db.append_transcript_chunk(id, meeting_id, start_time_ms, end_time_ms, speaker_id, content)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_action_items(
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<Vec<serde_json::Value>, String> {
    db.get_action_items(meeting_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_api_key(
    db: State<'_, Database>,
    provider: String,
    key: String,
) -> Result<(), String> {
    db.set_setting(format!("{}_api_key", provider), key).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_api_key(
    db: State<'_, Database>,
    provider: String,
) -> Result<Option<String>, String> {
    db.get_setting(format!("{}_api_key", provider)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_audio_input_device(
    db: State<'_, Database>,
    name: String,
) -> Result<(), String> {
    db.set_setting("audio_input_device".to_string(), name)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_audio_input_device(
    db: State<'_, Database>,
) -> Result<Option<String>, String> {
    db.get_setting("audio_input_device".to_string())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn start_audio_capture_to_disk(
    app: AppHandle,
    db: State<'_, Database>,
    audio_state: State<'_, Mutex<AudioPipeline>>,
    deepgram_state: State<'_, Mutex<crate::api::deepgram::DeepgramClient>>,
    intel_state: State<'_, Mutex<IntelligenceEngine>>,
    meeting_id: String,
) -> Result<(), String> {
    let mut api_key_for_intel: Option<String> = None;

    // Try to start Deepgram if we have an API key
    if let Ok(Some(api_key)) = db.get_setting("deepgram_api_key".to_string()) {
        api_key_for_intel = Some(api_key.clone());
        let mut d_client = deepgram_state.lock().map_err(|e| e.to_string())?;
        if let Err(e) = d_client.start(app.clone(), meeting_id.clone(), api_key) {
            eprintln!("[NextStop] Failed to start Deepgram: {}", e);
        }
    } else {
        eprintln!("[NextStop] No Deepgram API key found, skipping live transcription.");
    }

    // Start Intelligence Engine
    if let Some(api_key) = api_key_for_intel {
        let mut engine = intel_state.lock().map_err(|e| e.to_string())?;
        engine.start(app.clone(), meeting_id.clone(), api_key);
    }

    let preferred_input_device = db
        .get_setting("audio_input_device".to_string())
        .map_err(|e| e.to_string())?;

    let mut pipeline = audio_state.lock().map_err(|e| format!("Lock error: {}", e))?;
    pipeline.start(app, Some(meeting_id), preferred_input_device)
}

#[tauri::command]
pub fn stop_audio_capture_to_disk(
    audio_state: State<'_, Mutex<AudioPipeline>>,
    deepgram_state: State<'_, Mutex<crate::api::deepgram::DeepgramClient>>,
    intel_state: State<'_, Mutex<IntelligenceEngine>>,
) -> Result<(), String> {
    if let Ok(mut d_client) = deepgram_state.lock() {
        d_client.stop();
    }

    // Stop Intelligence Engine
    if let Ok(mut engine) = intel_state.lock() {
        engine.stop();
    }
    
    let mut pipeline = audio_state.lock().map_err(|e| format!("Lock error: {}", e))?;
    pipeline.stop();
    Ok(())
}

#[derive(serde::Serialize)]
pub struct AudioDeviceInfo {
    pub name: String,
    pub is_default: bool,
}

#[tauri::command]
pub fn get_audio_devices() -> Result<Vec<AudioDeviceInfo>, String> {
    let host = cpal::default_host();
    let mut devices_info = Vec::new();
    
    // Attempt to list input devices
    if let Ok(devices) = host.input_devices() {
        let default_device_name = host.default_input_device()
            .and_then(|d| d.name().ok())
            .unwrap_or_default();
            
        for device in devices {
            if let Ok(name) = device.name() {
                devices_info.push(AudioDeviceInfo {
                    is_default: name == default_device_name,
                    name,
                });
            }
        }
    }
    Ok(devices_info)
}

// ── Intelligence Engine Commands ──

#[tauri::command]
pub fn get_meeting_insights(
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<serde_json::Value, String> {
    let summaries = db.get_summaries(meeting_id.clone()).map_err(|e| e.to_string())?;
    let highlights = db.get_highlights(meeting_id.clone()).map_err(|e| e.to_string())?;
    let action_items = db.get_action_items(meeting_id).map_err(|e| e.to_string())?;

    Ok(serde_json::json!({
        "summaries": summaries,
        "highlights": highlights,
        "action_items": action_items,
    }))
}

#[tauri::command]
pub fn update_action_item(
    db: State<'_, Database>,
    id: String,
    status: String,
) -> Result<(), String> {
    db.update_action_item_status(id, status).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_manual_highlight(
    db: State<'_, Database>,
    meeting_id: String,
    content: String,
) -> Result<(), String> {
    let id = uuid::Uuid::new_v4().to_string();
    db.insert_highlight(id, meeting_id, content, None)
        .map_err(|e| e.to_string())
}

// ── Phase 6: Dashboard Commands ──

#[tauri::command]
pub fn get_all_meetings(
    db: State<'_, Database>,
) -> Result<Vec<serde_json::Value>, String> {
    db.get_all_meetings().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_meetings(
    db: State<'_, Database>,
    query: String,
) -> Result<Vec<serde_json::Value>, String> {
    db.search_meetings(query).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_meeting_detail(
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<serde_json::Value, String> {
    db.get_meeting_detail(meeting_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_meeting_summary_cmd(
    db: State<'_, Database>,
    meeting_id: String,
    summary: String,
) -> Result<(), String> {
    db.update_meeting_summary(meeting_id, summary).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn end_meeting(
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<(), String> {
    db.end_meeting(meeting_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_meeting_audio_path(
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<Option<String>, String> {
    db.get_meeting_audio_path(meeting_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn export_meeting_markdown(
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<String, String> {
    db.export_meeting_markdown(meeting_id).map_err(|e| e.to_string())
}

// ── Phase 7: Integration Commands ──

#[tauri::command]
pub fn get_integration_status(
    db: State<'_, Database>,
) -> Result<Vec<serde_json::Value>, String> {
    let mut statuses = Vec::new();
    
    // Check Notion
    let notion_connected = db.get_setting("notion_access_token".to_string())
        .map_err(|e| e.to_string())?
        .is_some();
    let notion_workspace = db.get_setting("notion_workspace_name".to_string())
        .map_err(|e| e.to_string())?;
    
    statuses.push(serde_json::json!({
        "provider": "notion",
        "connected": notion_connected,
        "workspaceName": notion_workspace,
    }));

    // Check Google
    let google_connected = db.get_setting("google_access_token".to_string())
        .map_err(|e| e.to_string())?
        .is_some();
    
    statuses.push(serde_json::json!({
        "provider": "google_calendar",
        "connected": google_connected,
    }));

    Ok(statuses)
}

#[tauri::command]
pub fn save_integration_credentials(
    db: State<'_, Database>,
    provider: String,
    client_id: String,
    client_secret: String,
) -> Result<(), String> {
    db.set_setting(format!("{}_client_id", provider), client_id)
        .map_err(|e| e.to_string())?;
    db.set_setting(format!("{}_client_secret", provider), client_secret)
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_notion_oauth_url(
    db: State<'_, Database>,
) -> Result<String, String> {
    let client_id = db.get_setting("notion_client_id".to_string())
        .map_err(|e| e.to_string())?
        .ok_or("Notion client ID not configured")?;
    let redirect_uri = "http://localhost:1420/oauth/notion/callback";
    Ok(crate::integrations::notion::build_notion_oauth_url(&client_id, redirect_uri))
}

#[tauri::command]
pub async fn notion_oauth_callback(
    db: State<'_, Database>,
    code: String,
) -> Result<serde_json::Value, String> {
    let client_id = db.get_setting("notion_client_id".to_string())
        .map_err(|e| e.to_string())?
        .ok_or("Notion client ID not configured")?;
    let client_secret = db.get_setting("notion_client_secret".to_string())
        .map_err(|e| e.to_string())?
        .ok_or("Notion client secret not configured")?;
    let redirect_uri = "http://localhost:1420/oauth/notion/callback";

    let token = crate::integrations::notion::exchange_notion_code(
        &client_id, &client_secret, &code, redirect_uri
    ).await?;

    db.set_setting("notion_access_token".to_string(), token.access_token.clone())
        .map_err(|e| e.to_string())?;
    if let Some(ws) = &token.workspace_name {
        db.set_setting("notion_workspace_name".to_string(), ws.clone())
            .map_err(|e| e.to_string())?;
    }

    Ok(serde_json::json!({
        "success": true,
        "workspaceName": token.workspace_name,
    }))
}

#[tauri::command]
pub async fn get_notion_databases(
    db: State<'_, Database>,
) -> Result<Vec<serde_json::Value>, String> {
    let token = db.get_setting("notion_access_token".to_string())
        .map_err(|e| e.to_string())?
        .ok_or("Notion not connected")?;

    let databases = crate::integrations::notion::list_notion_databases(&token).await?;
    
    Ok(databases.into_iter().map(|d| serde_json::json!({
        "id": d.id,
        "title": d.title,
    })).collect())
}

#[tauri::command]
pub fn set_notion_config(
    db: State<'_, Database>,
    meeting_db_id: String,
    tasks_db_id: String,
) -> Result<(), String> {
    db.set_setting("notion_meeting_db".to_string(), meeting_db_id)
        .map_err(|e| e.to_string())?;
    db.set_setting("notion_tasks_db".to_string(), tasks_db_id)
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn export_to_notion(
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<serde_json::Value, String> {
    let token = db.get_setting("notion_access_token".to_string())
        .map_err(|e| e.to_string())?
        .ok_or("Notion not connected")?;
    let meeting_db = db.get_setting("notion_meeting_db".to_string())
        .map_err(|e| e.to_string())?
        .ok_or("Notion meeting database not configured")?;
    let tasks_db = db.get_setting("notion_tasks_db".to_string())
        .map_err(|e| e.to_string())?
        .ok_or("Notion tasks database not configured")?;

    let result = crate::integrations::notion::export_to_notion(
        &token, &meeting_db, &tasks_db, &db, meeting_id
    ).await?;

    Ok(serde_json::json!({
        "success": result.success,
        "externalId": result.external_id,
        "message": result.message,
    }))
}

#[tauri::command]
pub fn get_google_oauth_url(
    db: State<'_, Database>,
) -> Result<String, String> {
    let client_id = db.get_setting("google_client_id".to_string())
        .map_err(|e| e.to_string())?
        .ok_or("Google client ID not configured")?;
    let redirect_uri = "http://localhost:1420/oauth/google/callback";
    Ok(crate::integrations::calendar::build_google_oauth_url(&client_id, redirect_uri))
}

#[tauri::command]
pub async fn google_oauth_callback(
    db: State<'_, Database>,
    code: String,
) -> Result<serde_json::Value, String> {
    let client_id = db.get_setting("google_client_id".to_string())
        .map_err(|e| e.to_string())?
        .ok_or("Google client ID not configured")?;
    let client_secret = db.get_setting("google_client_secret".to_string())
        .map_err(|e| e.to_string())?
        .ok_or("Google client secret not configured")?;
    let redirect_uri = "http://localhost:1420/oauth/google/callback";

    let token = crate::integrations::calendar::exchange_google_code(
        &client_id, &client_secret, &code, redirect_uri
    ).await?;

    db.set_setting("google_access_token".to_string(), token.access_token.clone())
        .map_err(|e| e.to_string())?;
    if let Some(rt) = &token.refresh_token {
        db.set_setting("google_refresh_token".to_string(), rt.clone())
            .map_err(|e| e.to_string())?;
    }

    Ok(serde_json::json!({ "success": true }))
}

#[tauri::command]
pub async fn create_calendar_event(
    db: State<'_, Database>,
    title: String,
    description: String,
    start_datetime: String,
    end_datetime: String,
    attendees: Option<Vec<String>>,
) -> Result<serde_json::Value, String> {
    let token = db.get_setting("google_access_token".to_string())
        .map_err(|e| e.to_string())?
        .ok_or("Google Calendar not connected")?;
    let calendar_id = db.get_setting("google_calendar_id".to_string())
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| "primary".to_string());

    let result = crate::integrations::calendar::create_event(
        &token, &calendar_id, &title, &description, &start_datetime, &end_datetime, attendees
    ).await?;

    Ok(serde_json::json!({
        "success": result.success,
        "externalId": result.external_id,
        "message": result.message,
    }))
}

#[tauri::command]
pub fn schedule_reminder(
    app: AppHandle,
    title: String,
    message: String,
    delay_seconds: u64,
) -> Result<String, String> {
    let id = uuid::Uuid::new_v4().to_string();
    crate::integrations::notifier::schedule_reminder(
        app, id.clone(), message, title, delay_seconds
    );
    Ok(id)
}

#[tauri::command]
pub fn generate_email_draft(
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<serde_json::Value, String> {
    let sender = db.get_setting("user_name".to_string())
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| "Meeting Organizer".to_string());

    let draft = crate::integrations::email::generate_email_draft(&db, meeting_id, &sender)
        .map_err(|e| e.to_string())?;

    Ok(serde_json::json!({
        "subject": draft.subject,
        "body": draft.body,
        "suggestedRecipients": draft.suggested_recipients,
    }))
}

#[tauri::command]
pub fn open_mailto(
    recipients: Vec<String>,
    subject: String,
    body: String,
) -> Result<(), String> {
    let uri = crate::integrations::email::build_mailto_uri(&recipients, &subject, &body);
    open::that(&uri).map_err(|e| format!("Failed to open email client: {}", e))
}

#[tauri::command]
pub fn disconnect_integration(
    db: State<'_, Database>,
    provider: String,
) -> Result<(), String> {
    let keys = match provider.as_str() {
        "notion" => vec![
            "notion_access_token", "notion_workspace_name",
            "notion_client_id", "notion_client_secret",
            "notion_meeting_db", "notion_tasks_db",
        ],
        "google_calendar" => vec![
            "google_access_token", "google_refresh_token",
            "google_client_id", "google_client_secret",
            "google_calendar_id",
        ],
        _ => return Err(format!("Unknown provider: {}", provider)),
    };

    for key in keys {
        // Delete by setting empty — or we could add a delete method
        let _ = db.set_setting(key.to_string(), String::new());
    }
    Ok(())
}
