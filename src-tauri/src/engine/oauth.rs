use axum::{
    extract::{Json, Query, State},
    response::Html,
    routing::{get, post},
    Router,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};

use crate::db::Database;
use crate::integrations::{calendar, notion};

const GOOGLE_REDIRECT_URI: &str = "http://127.0.0.1:3456/google/callback";

#[derive(Clone)]
struct PendingOAuthFlow {
    provider: &'static str,
    code_verifier: Option<String>,
}

#[derive(Default)]
pub struct OAuthFlowStore {
    pending: Mutex<HashMap<String, PendingOAuthFlow>>,
}

impl OAuthFlowStore {
    pub fn register_google_flow(&self) -> (String, String) {
        let state = crate::auth::pkce::generate_state();
        let pkce = crate::auth::pkce::generate();

        self.pending.lock().unwrap().insert(
            state.clone(),
            PendingOAuthFlow {
                provider: "google",
                code_verifier: Some(pkce.code_verifier),
            },
        );

        (state, pkce.code_challenge)
    }

    pub fn register_notion_flow(&self) -> String {
        let state = crate::auth::pkce::generate_state();

        self.pending.lock().unwrap().insert(
            state.clone(),
            PendingOAuthFlow {
                provider: "notion",
                code_verifier: None,
            },
        );

        state
    }

    pub fn register_supabase_auth_flow(&self) -> (String, String) {
        let state = crate::auth::pkce::generate_state();
        let pkce = crate::auth::pkce::generate();

        self.pending.lock().unwrap().insert(
            state.clone(),
            PendingOAuthFlow {
                provider: "auth_google",
                code_verifier: Some(pkce.code_verifier),
            },
        );

        (state, pkce.code_challenge)
    }

    fn take_flow(&self, state: &str) -> Option<PendingOAuthFlow> {
        self.pending.lock().unwrap().remove(state)
    }
}

struct OAuthServerState {
    app_handle: AppHandle,
}

#[derive(Deserialize)]
struct CallbackQuery {
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    state: Option<String>,
    #[serde(default)]
    flow_state: Option<String>,
    #[serde(default)]
    error: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecoveryCompletionPayload {
    access_token: String,
    password: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RecoveryCompletionResponse {
    ok: bool,
    message: String,
    deep_link: String,
    email: Option<String>,
}

fn success_html(provider: &str) -> String {
    let provider_label = match provider {
        "google" => "Google Calendar",
        "auth_google" => "NextStop AI Account",
        _ => "Notion",
    };
    let deep_link = if provider == "auth_google" {
        "nextstop://auth/callback?provider=google&status=success".to_string()
    } else {
        format!("nextstop://oauth/callback?provider={provider}&status=success")
    };

    format!(
        r#"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{provider_label} Connected</title>
  <style>
    body {{
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background: radial-gradient(circle at top, #1e293b 0%, #020617 60%);
      color: #e2e8f0;
      font-family: "Segoe UI", system-ui, sans-serif;
    }}
    .card {{
      width: min(480px, calc(100vw - 32px));
      border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 20px;
      background: rgba(15, 23, 42, 0.9);
      box-shadow: 0 24px 80px rgba(15, 23, 42, 0.45);
      padding: 32px;
      text-align: center;
    }}
    .pill {{
      display: inline-flex;
      align-items: center;
      gap: 8px;
      border-radius: 999px;
      padding: 8px 14px;
      background: rgba(16, 185, 129, 0.12);
      color: #6ee7b7;
      font-size: 13px;
      font-weight: 600;
      margin-bottom: 16px;
    }}
    h1 {{
      margin: 0 0 12px;
      font-size: 28px;
      color: #f8fafc;
    }}
    p {{
      margin: 0;
      color: #cbd5e1;
      line-height: 1.6;
    }}
    .actions {{
      display: flex;
      justify-content: center;
      gap: 12px;
      margin-top: 24px;
      flex-wrap: wrap;
    }}
    a, button {{
      appearance: none;
      border: none;
      border-radius: 12px;
      padding: 12px 18px;
      font-size: 14px;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
    }}
    .primary {{
      background: #f8fafc;
      color: #0f172a;
    }}
    .secondary {{
      background: rgba(148, 163, 184, 0.12);
      color: #e2e8f0;
    }}
  </style>
</head>
<body>
  <div class="card">
    <div class="pill">Connection completed</div>
    <h1>{provider_label} is connected</h1>
    <p>Windows may show an “Open NextStop AI?” prompt next. Accept it to jump straight back into the desktop app.</p>
    <div class="actions">
      <a class="primary" href="{deep_link}">Open NextStop AI</a>
      <button class="secondary" onclick="window.close()">Close Tab</button>
    </div>
  </div>
  <script>
    setTimeout(function() {{
      window.location.href = "{deep_link}";
    }}, 250);
  </script>
</body>
</html>"#
    )
}

fn error_html(provider: &str, message: &str) -> String {
    let deep_link = if provider == "auth_google" {
        "nextstop://auth/callback?provider=google&status=error".to_string()
    } else {
        format!("nextstop://oauth/callback?provider={provider}&status=error")
    };
    let escaped_message = message
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");

    format!(
        r#"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Authentication Failed</title>
  <style>
    body {{
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background: radial-gradient(circle at top, #3f0d12 0%, #14090a 60%);
      color: #fee2e2;
      font-family: "Segoe UI", system-ui, sans-serif;
    }}
    .card {{
      width: min(480px, calc(100vw - 32px));
      border: 1px solid rgba(248, 113, 113, 0.25);
      border-radius: 20px;
      background: rgba(24, 9, 10, 0.92);
      box-shadow: 0 24px 80px rgba(20, 9, 10, 0.45);
      padding: 32px;
      text-align: center;
    }}
    h1 {{
      margin: 0 0 12px;
      font-size: 28px;
      color: #fecaca;
    }}
    p {{
      margin: 0;
      color: #fecdd3;
      line-height: 1.6;
    }}
    code {{
      display: block;
      margin-top: 16px;
      padding: 12px;
      border-radius: 12px;
      background: rgba(248, 113, 113, 0.08);
      color: #fecaca;
      word-break: break-word;
    }}
    a {{
      display: inline-block;
      margin-top: 24px;
      border-radius: 12px;
      padding: 12px 18px;
      background: rgba(248, 113, 113, 0.15);
      color: #fff1f2;
      font-size: 14px;
      font-weight: 600;
      text-decoration: none;
    }}
  </style>
</head>
<body>
  <div class="card">
    <h1>Authentication failed</h1>
    <p>NextStop AI could not finish the {provider} connection.</p>
    <code>{escaped_message}</code>
    <a href="{deep_link}">Return to NextStop AI</a>
  </div>
</body>
</html>"#
    )
}

fn recovery_html() -> String {
    r#"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Reset Password</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background: radial-gradient(circle at top, #1e293b 0%, #020617 60%);
      color: #e2e8f0;
      font-family: "Segoe UI", system-ui, sans-serif;
    }
    .card {
      width: min(520px, calc(100vw - 32px));
      border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 20px;
      background: rgba(15, 23, 42, 0.92);
      box-shadow: 0 24px 80px rgba(15, 23, 42, 0.45);
      padding: 32px;
    }
    h1 {
      margin: 0 0 12px;
      font-size: 28px;
      color: #f8fafc;
    }
    p {
      margin: 0;
      color: #cbd5e1;
      line-height: 1.6;
    }
    form {
      margin-top: 24px;
    }
    label {
      display: block;
      margin-bottom: 8px;
      color: #cbd5e1;
      font-size: 14px;
      font-weight: 600;
    }
    input {
      width: 100%;
      box-sizing: border-box;
      margin-bottom: 16px;
      border-radius: 12px;
      border: 1px solid rgba(148, 163, 184, 0.2);
      background: rgba(15, 23, 42, 0.4);
      color: #f8fafc;
      padding: 12px 14px;
      font-size: 14px;
    }
    input:focus {
      outline: none;
      border-color: rgba(96, 165, 250, 0.6);
      box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.2);
    }
    button {
      width: 100%;
      border: none;
      border-radius: 12px;
      background: #f8fafc;
      color: #0f172a;
      padding: 12px 18px;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
    }
    button:disabled {
      opacity: 0.6;
      cursor: progress;
    }
    .status {
      margin-top: 16px;
      min-height: 24px;
      font-size: 14px;
      line-height: 1.5;
      color: #cbd5e1;
    }
    .status.error {
      color: #fda4af;
    }
    .status.success {
      color: #86efac;
    }
    .hint {
      margin-top: 16px;
      font-size: 12px;
      color: #94a3b8;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>Reset your password</h1>
    <p>Choose a new password for your NextStop AI account, then return to the desktop app.</p>
    <form id="recovery-form">
      <label for="password">New password</label>
      <input id="password" type="password" autocomplete="new-password" placeholder="Use at least 8 characters" required />
      <label for="confirm-password">Confirm password</label>
      <input id="confirm-password" type="password" autocomplete="new-password" placeholder="Re-enter your password" required />
      <button id="submit-button" type="submit">Update password</button>
    </form>
    <div id="status" class="status"></div>
    <p class="hint">Keep NextStop AI running while you complete this recovery flow.</p>
  </div>
  <script>
    const form = document.getElementById('recovery-form');
    const passwordInput = document.getElementById('password');
    const confirmPasswordInput = document.getElementById('confirm-password');
    const submitButton = document.getElementById('submit-button');
    const status = document.getElementById('status');

    function setStatus(message, tone) {
      status.textContent = message || '';
      status.className = 'status' + (tone ? ' ' + tone : '');
    }

    function readRecoveryPayload() {
      const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const queryParams = new URLSearchParams(window.location.search);
      return {
        accessToken: params.get('access_token') || queryParams.get('access_token') || '',
        errorDescription: params.get('error_description') || queryParams.get('error_description') || '',
      };
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const { accessToken, errorDescription } = readRecoveryPayload();

      if (errorDescription) {
        setStatus(errorDescription, 'error');
        return;
      }

      if (!accessToken) {
        setStatus('This recovery link is missing the access token. Request a new password reset email from NextStop AI.', 'error');
        return;
      }

      const password = passwordInput.value.trim();
      const confirmPassword = confirmPasswordInput.value.trim();
      if (password.length < 8) {
        setStatus('Use at least 8 characters for your new password.', 'error');
        return;
      }

      if (password !== confirmPassword) {
        setStatus('Password and confirm password must match.', 'error');
        return;
      }

      submitButton.disabled = true;
      setStatus('Updating password...', '');

      try {
        const response = await fetch('/auth/recovery/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            accessToken,
            password,
          }),
        });
        const payload = await response.json();
        if (!response.ok || !payload.ok) {
          throw new Error(payload.message || 'Password update failed.');
        }

        setStatus(payload.message || 'Password updated successfully.', 'success');
        window.location.href = payload.deepLink || 'nextstop://auth/recovery?status=success';
      } catch (error) {
        setStatus(error.message || 'Password update failed.', 'error');
        submitButton.disabled = false;
      }
    });
  </script>
</body>
</html>"#
        .to_string()
}

fn notion_client_secret() -> Option<String> {
    for key in ["NEXTSTOP_NOTION_CLIENT_SECRET", "NOTION_CLIENT_SECRET"] {
        if let Ok(value) = std::env::var(key) {
            if !value.trim().is_empty() {
                return Some(value);
            }
        }
    }

    for key in ["NEXTSTOP_NOTION_CLIENT_SECRET", "NOTION_CLIENT_SECRET"] {
        if let Some(value) = load_from_dotenv_files(key) {
            return Some(value);
        }
    }

    None
}

pub fn google_client_secret() -> Option<String> {
    for key in ["NEXTSTOP_GOOGLE_CLIENT_SECRET", "GOOGLE_CLIENT_SECRET"] {
        if let Ok(value) = std::env::var(key) {
            if !value.trim().is_empty() {
                return Some(value);
            }
        }
    }

    for key in ["NEXTSTOP_GOOGLE_CLIENT_SECRET", "GOOGLE_CLIENT_SECRET"] {
        if let Some(value) = load_from_dotenv_files(key) {
            return Some(value);
        }
    }

    None
}

pub fn notion_redirect_uri() -> Option<String> {
    for key in ["NEXTSTOP_NOTION_REDIRECT_URI", "NOTION_REDIRECT_URI"] {
        if let Ok(value) = std::env::var(key) {
            let trimmed = value.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }

    for key in ["NEXTSTOP_NOTION_REDIRECT_URI", "NOTION_REDIRECT_URI"] {
        if let Some(value) = load_from_dotenv_files(key) {
            return Some(value);
        }
    }

    None
}

fn dotenv_candidate_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();

    if let Ok(current_dir) = std::env::current_dir() {
        paths.push(current_dir.join(".env"));
        paths.push(current_dir.join(".env.local"));
        paths.push(current_dir.join("src-tauri").join(".env"));
        paths.push(current_dir.join("src-tauri").join(".env.local"));

        // Also check parent directory (handles cargo running from src-tauri/)
        if let Some(parent) = current_dir.parent() {
            paths.push(parent.join(".env"));
            paths.push(parent.join(".env.local"));
        }
    }

    paths
}

pub fn load_from_dotenv_files(key: &str) -> Option<String> {
    for path in dotenv_candidate_paths() {
        let Ok(contents) = std::fs::read_to_string(&path) else {
            continue;
        };

        for raw_line in contents.lines() {
            let line = raw_line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }

            let Some((name, value)) = line.split_once('=') else {
                continue;
            };

            if name.trim() != key {
                continue;
            }

            let trimmed = value.trim().trim_matches('"').trim_matches('\'');
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }

    None
}

async fn handle_supabase_auth_callback(
    state: Arc<OAuthServerState>,
    code: String,
    flow_state: String,
) -> Html<String> {
    let oauth_state = state.app_handle.state::<OAuthFlowStore>();
    let Some(flow) = oauth_state.take_flow(&flow_state) else {
        return Html(error_html(
            "auth_google",
            "The account sign-in session expired or the state token was invalid.",
        ));
    };

    if flow.provider != "auth_google" {
        return Html(error_html(
            "auth_google",
            "The account authentication response was returned to the wrong flow.",
        ));
    }

    let Some(code_verifier) = flow.code_verifier else {
        return Html(error_html(
            "auth_google",
            "The PKCE verifier is missing for this account sign-in attempt.",
        ));
    };

    let db = state.app_handle.state::<Database>();

    match crate::auth::supabase::exchange_code_for_session(&db, &code, &code_verifier).await {
        Ok(status) => {
            let payload = serde_json::to_value(status).unwrap_or_else(|_| serde_json::json!({}));
            let _ = state.app_handle.emit("auth_connected", payload);
            Html(success_html("auth_google"))
        }
        Err(error) => {
            let _ = state.app_handle.emit(
                "auth_error",
                serde_json::json!({ "provider": "google", "message": error.clone() }),
            );
            Html(error_html("auth_google", &error))
        }
    }
}

async fn handle_notion_callback(
    state: Arc<OAuthServerState>,
    code: String,
    flow_state: String,
) -> Html<String> {
    let oauth_state = state.app_handle.state::<OAuthFlowStore>();
    let Some(flow) = oauth_state.take_flow(&flow_state) else {
        return Html(error_html(
            "notion",
            "The authorization session expired or the state token was invalid.",
        ));
    };

    if flow.provider != "notion" {
        return Html(error_html(
            "notion",
            "The authorization response was returned to the wrong integration.",
        ));
    }

    let Some(client_secret) = notion_client_secret() else {
        let message = "Notion OAuth is not fully configured yet. Set NEXTSTOP_NOTION_CLIENT_SECRET in the app environment before retrying.";
        let _ = state.app_handle.emit(
            "integration_oauth_error",
            serde_json::json!({ "provider": "notion", "message": message }),
        );
        return Html(error_html("notion", message));
    };

    let db = state.app_handle.state::<Database>();

    match notion::exchange_notion_code(&code, notion_redirect_uri().as_deref(), &client_secret)
        .await
    {
        Ok(token) => {
            let _ = db.set_setting(
                "notion_access_token".to_string(),
                token.access_token.clone(),
            );
            if let Some(ws) = &token.workspace_name {
                let _ = db.set_setting("notion_workspace_name".to_string(), ws.clone());
            }

            let _ = state.app_handle.emit("notion_connected", ());
            Html(success_html("notion"))
        }
        Err(error) => {
            let _ = state.app_handle.emit(
                "integration_oauth_error",
                serde_json::json!({ "provider": "notion", "message": error.clone() }),
            );
            Html(error_html("notion", &error))
        }
    }
}

async fn handle_google_callback(
    state: Arc<OAuthServerState>,
    code: String,
    flow_state: String,
) -> Html<String> {
    let oauth_state = state.app_handle.state::<OAuthFlowStore>();
    let Some(flow) = oauth_state.take_flow(&flow_state) else {
        return Html(error_html(
            "google",
            "The authorization session expired or the state token was invalid.",
        ));
    };

    if flow.provider != "google" {
        return Html(error_html(
            "google",
            "The authorization response was returned to the wrong integration.",
        ));
    }

    let Some(code_verifier) = flow.code_verifier else {
        return Html(error_html(
            "google",
            "The PKCE verifier is missing for this Google sign-in attempt.",
        ));
    };

    let db = state.app_handle.state::<Database>();

    let secret = google_client_secret();
    match calendar::exchange_google_code(
        &code,
        GOOGLE_REDIRECT_URI,
        &code_verifier,
        secret.as_deref(),
    )
    .await
    {
        Ok(token) => {
            eprintln!(
                "[Google OAuth] Token exchange succeeded. refresh_token_present={}",
                token
                    .refresh_token
                    .as_deref()
                    .map(|value| !value.trim().is_empty())
                    .unwrap_or(false)
            );
            let _ = db.set_setting(
                "google_access_token".to_string(),
                token.access_token.clone(),
            );

            if let Some(expires_in) = token.expires_in {
                let expires_at = chrono::Utc::now() + chrono::Duration::seconds(expires_in as i64);
                let _ = db.set_setting(
                    "google_access_token_expires_at".to_string(),
                    expires_at.to_rfc3339(),
                );
            }

            let warning = match token.refresh_token.as_deref() {
                Some(refresh_token) => {
                    match crate::integrations::google_auth::save_google_refresh_token(
                        &db,
                        refresh_token,
                    ) {
                        Ok(
                            crate::integrations::google_auth::GoogleRefreshTokenSaveOutcome::StoredSecurely,
                        ) => {
                            let _ = db.set_setting(
                                "google_connection_warning".to_string(),
                                String::new(),
                            );
                            None
                        }
                        Ok(
                            crate::integrations::google_auth::GoogleRefreshTokenSaveOutcome::TemporarySessionOnly,
                        ) => {
                            let warning =
                                crate::integrations::google_auth::temporary_session_warning()
                                    .to_string();
                            let _ = db.set_setting(
                                "google_connection_warning".to_string(),
                                warning.clone(),
                            );
                            Some(warning)
                        }
                        Err(error) => {
                            let warning = format!(
                                "Google connected, but the app could not evaluate long-term session storage. Reconnect Google before this session expires. {}",
                                error
                            );
                            let _ = db.set_setting(
                                "google_connection_warning".to_string(),
                                warning.clone(),
                            );
                            Some(warning)
                        }
                    }
                }
                None => {
                    let warning = "Google connected with a temporary access token, but no refresh token was returned by Google. Reconnect Google before this session expires.".to_string();
                    let _ =
                        db.set_setting("google_connection_warning".to_string(), warning.clone());
                    let _ = crate::integrations::google_auth::delete_google_refresh_token(&db);
                    Some(warning)
                }
            };

            let _ = state.app_handle.emit("google_connected", ());
            if let Some(message) = warning {
                let _ = state.app_handle.emit(
                    "integration_oauth_warning",
                    serde_json::json!({ "provider": "google", "message": message }),
                );
            }
            Html(success_html("google"))
        }
        Err(error) => {
            let _ = state.app_handle.emit(
                "integration_oauth_error",
                serde_json::json!({ "provider": "google", "message": error.clone() }),
            );
            Html(error_html("google", &error))
        }
    }
}

async fn notion_callback(
    State(state): State<Arc<OAuthServerState>>,
    Query(params): Query<CallbackQuery>,
) -> Html<String> {
    if let Some(error) = params.error {
        return Html(error_html("notion", &error));
    }

    let Some(code) = params.code.filter(|value| !value.is_empty()) else {
        return Html(error_html(
            "notion",
            "Missing authorization code in the callback.",
        ));
    };
    let Some(flow_state) = params.state.filter(|value| !value.is_empty()) else {
        return Html(error_html("notion", "Missing state value in the callback."));
    };

    handle_notion_callback(state, code, flow_state).await
}

async fn google_callback(
    State(state): State<Arc<OAuthServerState>>,
    Query(params): Query<CallbackQuery>,
) -> Html<String> {
    if let Some(error) = params.error {
        return Html(error_html("google", &error));
    }

    let Some(code) = params.code.filter(|value| !value.is_empty()) else {
        return Html(error_html(
            "google",
            "Missing authorization code in the callback.",
        ));
    };
    let Some(flow_state) = params.state.filter(|value| !value.is_empty()) else {
        return Html(error_html("google", "Missing state value in the callback."));
    };

    handle_google_callback(state, code, flow_state).await
}

async fn auth_callback(
    State(state): State<Arc<OAuthServerState>>,
    Query(params): Query<CallbackQuery>,
) -> Html<String> {
    if let Some(error) = params.error {
        return Html(error_html("auth_google", &error));
    }

    let Some(code) = params.code.filter(|value| !value.is_empty()) else {
        return Html(error_html(
            "auth_google",
            "Missing authorization code in the callback.",
        ));
    };
    let Some(flow_state) = params
        .flow_state
        .or(params.state)
        .filter(|value| !value.is_empty())
    else {
        return Html(error_html(
            "auth_google",
            "Missing flow state value in the callback.",
        ));
    };

    handle_supabase_auth_callback(state, code, flow_state).await
}

async fn auth_recovery_page() -> Html<String> {
    Html(recovery_html())
}

async fn complete_auth_recovery(
    State(state): State<Arc<OAuthServerState>>,
    Json(payload): Json<RecoveryCompletionPayload>,
) -> (axum::http::StatusCode, Json<RecoveryCompletionResponse>) {
    let db = state.app_handle.state::<Database>();

    match crate::auth::supabase::update_password_with_recovery(
        &db,
        &payload.access_token,
        &payload.password,
    )
    .await
    {
        Ok(result) => {
            if let Some(window) = state.app_handle.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }

            let _ = state.app_handle.emit(
                "auth_password_reset_completed",
                serde_json::to_value(&result).unwrap_or_default(),
            );

            (
                axum::http::StatusCode::OK,
                Json(RecoveryCompletionResponse {
                    ok: true,
                    message: result.message,
                    deep_link: "nextstop://auth/recovery?status=success".to_string(),
                    email: if result.email.trim().is_empty() {
                        None
                    } else {
                        Some(result.email)
                    },
                }),
            )
        }
        Err(error) => (
            axum::http::StatusCode::BAD_REQUEST,
            Json(RecoveryCompletionResponse {
                ok: false,
                message: error,
                deep_link: "nextstop://auth/recovery?status=error".to_string(),
                email: None,
            }),
        ),
    }
}

async fn root_callback(
    State(state): State<Arc<OAuthServerState>>,
    Query(params): Query<CallbackQuery>,
) -> Html<String> {
    if let Some(error) = params.error {
        return Html(error_html("integration", &error));
    }

    let Some(code) = params.code.filter(|value| !value.is_empty()) else {
        return Html(error_html(
            "integration",
            "Missing authorization code in the callback.",
        ));
    };
    let Some(flow_state) = params.state.filter(|value| !value.is_empty()) else {
        return Html(error_html(
            "integration",
            "Missing state value in the callback.",
        ));
    };

    let provider = {
        let oauth_state = state.app_handle.state::<OAuthFlowStore>();
        let provider = oauth_state
            .pending
            .lock()
            .unwrap()
            .get(&flow_state)
            .map(|flow| flow.provider);
        provider
    };

    match provider {
        Some("notion") => handle_notion_callback(state, code, flow_state).await,
        Some("google") => handle_google_callback(state, code, flow_state).await,
        Some("auth_google") => handle_supabase_auth_callback(state, code, flow_state).await,
        _ => Html(error_html(
            "integration",
            "This authorization session was not recognized by the app.",
        )),
    }
}

static SERVER_RUNNING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub async fn ensure_server_running(app_handle: AppHandle) {
    if SERVER_RUNNING.swap(true, std::sync::atomic::Ordering::Relaxed) {
        return;
    }

    let state = Arc::new(OAuthServerState { app_handle });

    let app = Router::new()
        .route("/notion/callback", get(notion_callback))
        .route("/google/callback", get(google_callback))
        .route("/auth/callback", get(auth_callback))
        .route("/auth/recovery", get(auth_recovery_page))
        .route("/auth/recovery/complete", post(complete_auth_recovery))
        .route("/", get(root_callback))
        .with_state(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], 3456));

    tauri::async_runtime::spawn(async move {
        eprintln!("[OAuth] Starting local loopback server on http://{}", addr);
        if let Ok(listener) = tokio::net::TcpListener::bind(addr).await {
            if let Err(error) = axum::serve(listener, app).await {
                eprintln!("[OAuth] Server error: {}", error);
            }
        } else {
            eprintln!("[OAuth] Failed to bind to port 3456. It might already be in use.");
        }
    });
}
