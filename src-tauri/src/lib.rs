// NextStop AI — Application Entry Point
//
// Phase 1: Clean slate for basic SQLite storage.

pub mod api;
pub mod audio;
pub mod auth;
pub mod capture_diagnostics;
pub mod cloud_sync;
pub mod commands;
pub mod config;
pub mod db;
pub mod engine;
pub mod gemini;
pub mod integrations;
pub mod local;
pub mod screen;
pub mod setup;
pub mod tray;
pub mod workspace_sync;

use std::sync::Mutex;
use tauri::{Emitter, Manager, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be registered first: a second launch (including Windows opening
        // a nextstop:// link after sign-in) hands off to this instance and
        // exits, instead of starting another copy that would contend for the
        // OAuth callback port and miss the in-flight sign-in.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .setup(|app| {
            let handle = app.handle().clone();

            // Initialize SQLite DB in AppData
            let database =
                db::Database::new(&handle).expect("Failed to initialize SQLite database");

            if let Err(error) = crate::auth::store::migrate_legacy_provider_api_keys(&database) {
                eprintln!(
                    "[Secrets] Failed to evaluate secure-storage migration at startup: {}",
                    error
                );
            }
            if let Err(error) =
                crate::integrations::google_auth::migrate_legacy_google_refresh_token(&database)
            {
                eprintln!(
                    "[Google OAuth] Failed to evaluate refresh-token migration at startup: {}",
                    error
                );
            }

            // Initialize Audio Pipeline
            let audio_pipeline = audio::AudioPipeline::new(audio::AudioConfig::default());

            // Initialize API Clients
            let deepgram_client = api::deepgram::DeepgramClient::new();
            let ai_gateway_session = api::ai_gateway::GatewaySessionState::default();

            // Initialize Intelligence Engine
            let intelligence_engine = engine::intelligence::IntelligenceEngine::new();

            // Initialize Memory Engine (Phase 8 - fastembed)
            let memory_engine = engine::memory::MemoryEngine::new();

            app.manage(database);
            app.manage(Mutex::new(audio_pipeline));
            app.manage(Mutex::new(deepgram_client));
            app.manage(Mutex::new(ai_gateway_session));
            app.manage(Mutex::new(intelligence_engine));
            app.manage(engine::oauth::OAuthFlowStore::default());
            if let Some(me) = memory_engine {
                app.manage(Mutex::new(me));
            }

            crate::tray::create_tray(&handle)?;

            // Two-way meeting sync with the web Library (pull + upload queue).
            crate::cloud_sync::start_background_sync(handle.clone());

            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_content_protected(false);
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }

            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
                let _ = window.app_handle().emit("tray_hidden_to_background", ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_auth_status,
            commands::get_auth_session_health,
            commands::get_billing_status,
            commands::get_entitlement_snapshot,
            commands::sign_up_with_password,
            commands::request_password_reset,
            commands::resend_verification_email,
            commands::sign_in_with_password,
            commands::start_google_sign_in,
            commands::refresh_auth_session,
            commands::refresh_entitlements,
            commands::sign_out,
            commands::get_account_profile,
            commands::create_meeting,
            commands::append_transcript_chunk,
            commands::get_action_items,
            commands::get_meeting_participants,
            commands::rename_meeting_participant,
            commands::has_api_key,
            commands::set_api_key,
            commands::get_api_key,
            commands::clear_api_key,
            commands::register_ai_device_session,
            commands::refresh_ai_device_session,
            commands::get_ai_pipeline_policy,
            commands::queue_post_meeting_analysis,
            commands::get_ai_job_status,
            commands::get_ai_artifacts,
            commands::apply_ai_artifacts_to_meeting,
            commands::get_related_meetings,
            commands::rebuild_meeting_memory,
            commands::regenerate_ai_artifacts,
            commands::set_app_preference,
            commands::get_app_preference,
            commands::set_audio_input_device,
            commands::get_audio_input_device,
            commands::start_audio_capture_to_disk,
            commands::stop_audio_capture_to_disk,
            commands::get_audio_devices,
            commands::get_meeting_insights,
            commands::update_action_item,
            commands::add_manual_highlight,
            commands::get_all_meetings,
            cloud_sync::sync_cloud_meetings_now,
            cloud_sync::get_cloud_sync_status,
            commands::search_meetings,
            commands::get_meeting_detail,
            commands::update_meeting_summary_cmd,
            commands::update_meeting_tags,
            commands::delete_meeting_permanently,
            commands::end_meeting,
            commands::get_meeting_audio_path,
            commands::export_meeting_markdown,
            commands::export_meeting_pdf,
            commands::set_meeting_context_links,
            commands::get_meeting_context_links,
            commands::get_recording_dashboard_stats,
            commands::get_integration_status,
            commands::save_integration_credentials,
            commands::is_notion_connected,
            commands::is_google_connected,
            commands::connect_notion,
            commands::connect_google,
            commands::disconnect_notion,
            commands::disconnect_google,
            commands::list_notion_databases,
            commands::list_notion_destinations,
            commands::get_notion_oauth_url,
            commands::get_notion_databases,
            commands::set_notion_config,
            commands::get_notion_config,
            commands::preview_notion_export,
            commands::get_notion_sync_history,
            commands::export_to_notion,
            commands::retry_notion_export,
            commands::get_google_oauth_url,
            commands::create_calendar_event,
            commands::list_google_calendars,
            commands::set_google_calendar_id,
            commands::get_google_calendar_id,
            commands::create_google_meet_event,
            commands::get_scheduled_meetings,
            commands::open_website_billing_page,
            commands::open_external_url,
            commands::schedule_reminder,
            commands::generate_email_draft,
            commands::open_mailto,
            commands::disconnect_integration,
            commands::get_capture_diagnostics,
            commands::open_capture_lab_window,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NextStop AI");
}
