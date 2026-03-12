// NextStop AI — Application Entry Point
//
// Phase 1: Clean slate for basic SQLite storage.

pub mod db;
pub mod commands;
pub mod audio;
pub mod api;
pub mod engine;
pub mod integrations;
pub mod local;
pub mod screen;
pub mod auth;
pub mod gemini;
pub mod stealth;
pub mod overlay;
pub mod setup;
pub mod tray;
pub mod config;

use std::sync::Mutex;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            
            // Initialize SQLite DB in AppData
            let database = db::Database::new(&handle).expect("Failed to initialize SQLite database");
            
            // Initialize Audio Pipeline
            let audio_pipeline = audio::AudioPipeline::new(audio::AudioConfig::default());
            
            // Initialize API Clients
            let deepgram_client = api::deepgram::DeepgramClient::new();
            
            // Initialize Intelligence Engine
            let intelligence_engine = engine::intelligence::IntelligenceEngine::new();

            use tauri::Manager;
            app.manage(database);
            app.manage(Mutex::new(audio_pipeline));
            app.manage(Mutex::new(deepgram_client));
            app.manage(Mutex::new(intelligence_engine));

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::create_meeting,
            commands::append_transcript_chunk,
            commands::get_action_items,
            commands::set_api_key,
            commands::get_api_key,
            commands::set_audio_input_device,
            commands::get_audio_input_device,
            commands::start_audio_capture_to_disk,
            commands::stop_audio_capture_to_disk,
            commands::get_audio_devices,
            commands::get_meeting_insights,
            commands::update_action_item,
            commands::add_manual_highlight,
            commands::get_all_meetings,
            commands::search_meetings,
            commands::get_meeting_detail,
            commands::update_meeting_summary_cmd,
            commands::end_meeting,
            commands::get_meeting_audio_path,
            commands::export_meeting_markdown,
            commands::get_integration_status,
            commands::save_integration_credentials,
            commands::get_notion_oauth_url,
            commands::notion_oauth_callback,
            commands::get_notion_databases,
            commands::set_notion_config,
            commands::export_to_notion,
            commands::get_google_oauth_url,
            commands::google_oauth_callback,
            commands::create_calendar_event,
            commands::schedule_reminder,
            commands::generate_email_draft,
            commands::open_mailto,
            commands::disconnect_integration,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NextStop AI");
}
