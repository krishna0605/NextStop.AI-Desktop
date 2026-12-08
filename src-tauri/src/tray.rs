/// NextStop AI — System Tray Module
///
/// Keeps the desktop app alive in the Windows tray and exposes quick actions.
use serde_json::json;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager,
};

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn emit_tray_action(app: &AppHandle, action: &str) {
    let _ = app.emit("tray_action", json!({ "action": action }));
}

pub fn create_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let show_main = MenuItem::with_id(app, "show_main", "Show NextStop AI", true, None::<&str>)?;
    let start_session =
        MenuItem::with_id(app, "start_session", "Start Session", true, None::<&str>)?;
    let start_instant_google_meet = MenuItem::with_id(
        app,
        "start_instant_google_meet",
        "Instant Google Meet",
        true,
        None::<&str>,
    )?;
    let open_review_latest = MenuItem::with_id(
        app,
        "open_review_latest",
        "Open Meeting Review",
        true,
        None::<&str>,
    )?;
    let open_google = MenuItem::with_id(
        app,
        "open_google",
        "Open Google Workspace",
        true,
        None::<&str>,
    )?;
    let open_notion = MenuItem::with_id(app, "open_notion", "Open Notion", true, None::<&str>)?;
    let open_settings = MenuItem::with_id(app, "open_settings", "Settings", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit NextStop AI", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &show_main,
            &start_session,
            &start_instant_google_meet,
            &open_review_latest,
            &open_google,
            &open_notion,
            &open_settings,
            &quit,
        ],
    )?;

    let mut tray_builder = TrayIconBuilder::new().menu(&menu).tooltip("NextStop AI");

    // Explicitly bind the bundled app icon so Windows doesn't fall back to a stale/dev icon.
    if let Some(icon) = app.default_window_icon().cloned() {
        tray_builder = tray_builder.icon(icon);
    }

    tray_builder
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "show_main" => show_main_window(app),
            "start_session" => {
                show_main_window(app);
                emit_tray_action(app, "start_session");
            }
            "start_instant_google_meet" => {
                show_main_window(app);
                emit_tray_action(app, "start_instant_google_meet");
            }
            "open_review_latest" => {
                show_main_window(app);
                emit_tray_action(app, "open_review_latest");
            }
            "open_google" => {
                show_main_window(app);
                emit_tray_action(app, "open_google");
            }
            "open_notion" => {
                show_main_window(app);
                emit_tray_action(app, "open_notion");
            }
            "open_settings" => {
                show_main_window(app);
                emit_tray_action(app, "open_settings");
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(&tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}
