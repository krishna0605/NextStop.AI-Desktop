use crate::db::Database;
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};

const SUPABASE_REFRESH_KEY: &str = "supabase_refresh_token";
const DEFAULT_REDIRECT_URI: &str = "http://127.0.0.1:3456/auth/callback";

const AUTH_CACHE_KEYS: [&str; 8] = [
    "auth_user_id",
    "auth_user_email",
    "auth_display_name",
    "auth_plan_tier",
    "auth_account_status",
    "auth_email_verified",
    "auth_last_sync_at",
    "auth_access_token_expires_at",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthUser {
    pub id: String,
    pub email: String,
    pub display_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    pub authenticated: bool,
    pub user: Option<AuthUser>,
    pub plan_tier: String,
    pub account_status: String,
    pub email_verified: bool,
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignupResult {
    pub verification_required: bool,
    pub email: String,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
struct SessionResponse {
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_in: Option<i64>,
    user: Option<SupabaseUser>,
}

#[derive(Debug, Clone, Deserialize)]
struct SupabaseUser {
    id: String,
    email: Option<String>,
    #[serde(default)]
    email_confirmed_at: Option<String>,
    #[serde(default)]
    confirmed_at: Option<String>,
    #[serde(default)]
    user_metadata: serde_json::Value,
}

#[derive(Debug, Clone, Deserialize)]
struct ErrorResponse {
    message: Option<String>,
    error_description: Option<String>,
    error: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
struct ProfileRow {
    id: Option<String>,
    email: Option<String>,
    display_name: Option<String>,
    plan_tier: Option<String>,
    account_status: Option<String>,
}

fn load_env_value(keys: &[&str]) -> Option<String> {
    for key in keys {
        if let Ok(value) = std::env::var(key) {
            let trimmed = value.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }

    for key in keys {
        if let Some(value) = crate::engine::oauth::load_from_dotenv_files(key) {
            return Some(value);
        }
    }

    None
}

pub fn supabase_url() -> Option<String> {
    if let Some(url) = load_env_value(&["NEXTSTOP_SUPABASE_URL", "SUPABASE_URL"]) {
        return Some(url.trim_end_matches('/').to_string());
    }

    load_env_value(&["NEXTSTOP_SUPABASE_ID", "SUPABASE_PROJECT_ID"])
        .map(|project_id| format!("https://{}.supabase.co", project_id.trim()))
}

pub fn supabase_anon_key() -> Option<String> {
    load_env_value(&["NEXTSTOP_SUPABASE_ANON_KEY", "SUPABASE_ANON_KEY"])
}

pub fn supabase_redirect_uri() -> String {
    load_env_value(&["NEXTSTOP_SUPABASE_REDIRECT_URI", "SUPABASE_REDIRECT_URI"])
        .unwrap_or_else(|| DEFAULT_REDIRECT_URI.to_string())
}

fn auth_base_url() -> Result<String, String> {
    let base = supabase_url().ok_or("Supabase URL is not configured. Set NEXTSTOP_SUPABASE_URL.".to_string())?;
    Ok(format!("{}/auth/v1", base))
}

fn rest_base_url() -> Result<String, String> {
    let base = supabase_url().ok_or("Supabase URL is not configured. Set NEXTSTOP_SUPABASE_URL.".to_string())?;
    Ok(format!("{}/rest/v1", base))
}

fn anon_key() -> Result<String, String> {
    supabase_anon_key().ok_or("Supabase anon key is not configured. Set NEXTSTOP_SUPABASE_ANON_KEY.".to_string())
}

fn build_client() -> Result<Client, String> {
    Client::builder()
        .user_agent("NextStop-AI-Desktop")
        .build()
        .map_err(|error| format!("Failed to initialize HTTP client: {error}"))
}

fn google_display_name_from_metadata(user: &SupabaseUser) -> Option<String> {
    user.user_metadata
        .get("display_name")
        .and_then(|value| value.as_str())
        .or_else(|| user.user_metadata.get("full_name").and_then(|value| value.as_str()))
        .or_else(|| user.user_metadata.get("name").and_then(|value| value.as_str()))
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn is_email_verified(user: &SupabaseUser) -> bool {
    user.email_confirmed_at.as_deref().is_some() || user.confirmed_at.as_deref().is_some()
}

fn as_non_empty(value: Option<String>) -> Option<String> {
    value.and_then(|item| {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}

fn parse_error_text(status: StatusCode, body: String) -> String {
    if let Ok(parsed) = serde_json::from_str::<ErrorResponse>(&body) {
        if let Some(message) = parsed.message.or(parsed.error_description).or(parsed.error) {
            let trimmed = message.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
    }

    if !body.trim().is_empty() {
        return body;
    }

    format!("Supabase request failed with status {status}")
}

async fn parse_session_response(response: reqwest::Response) -> Result<SessionResponse, String> {
    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|error| format!("Failed to read Supabase response: {error}"))?;

    if !status.is_success() {
        return Err(parse_error_text(status, body));
    }

    serde_json::from_str::<SessionResponse>(&body)
        .map_err(|error| format!("Failed to parse Supabase session response: {error}"))
}

fn auth_headers(builder: reqwest::RequestBuilder) -> Result<reqwest::RequestBuilder, String> {
    let key = anon_key()?;
    Ok(builder.header("apikey", key.clone()).header("Authorization", format!("Bearer {key}")))
}

fn bearer_headers(
    builder: reqwest::RequestBuilder,
    access_token: &str,
) -> Result<reqwest::RequestBuilder, String> {
    let key = anon_key()?;
    Ok(builder.header("apikey", key).header("Authorization", format!("Bearer {access_token}")))
}

async fn fetch_profile(access_token: &str, user: &SupabaseUser) -> Result<Option<ProfileRow>, String> {
    let client = build_client()?;
    let base = rest_base_url()?;
    let url = format!(
        "{}/profiles?id=eq.{}&select=id,email,display_name,plan_tier,account_status",
        base, user.id
    );

    let response = bearer_headers(client.get(url), access_token)?
        .send()
        .await
        .map_err(|error| format!("Failed to fetch account profile: {error}"))?;

    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|error| format!("Failed to read account profile: {error}"))?;

    if !status.is_success() {
        return Err(parse_error_text(status, body));
    }

    let rows = serde_json::from_str::<Vec<ProfileRow>>(&body)
        .map_err(|error| format!("Failed to parse account profile: {error}"))?;

    Ok(rows.into_iter().next())
}

async fn try_upsert_profile(
    access_token: &str,
    user: &SupabaseUser,
    display_name: Option<&str>,
) -> Result<(), String> {
    let client = build_client()?;
    let base = rest_base_url()?;
    let url = format!("{}/profiles", base);

    let body = serde_json::json!({
        "id": user.id,
        "email": user.email.clone().unwrap_or_default(),
        "display_name": display_name,
        "plan_tier": "free",
        "account_status": "active",
    });

    let response = bearer_headers(client.post(url), access_token)?
        .header("Prefer", "resolution=merge-duplicates,return=minimal")
        .json(&body)
        .send()
        .await
        .map_err(|error| format!("Failed to create missing profile: {error}"))?;

    if response.status().is_success() {
        return Ok(());
    }

    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|error| format!("Failed to read profile upsert response: {error}"))?;

    Err(parse_error_text(status, body))
}

fn cache_auth_status(db: &Database, status: &AuthStatus) -> Result<(), String> {
    let user = status.user.as_ref();
    db.set_setting(
        "auth_user_id".to_string(),
        user.map(|item| item.id.clone()).unwrap_or_default(),
    )
    .map_err(|error| error.to_string())?;
    db.set_setting(
        "auth_user_email".to_string(),
        user.map(|item| item.email.clone()).unwrap_or_default(),
    )
    .map_err(|error| error.to_string())?;
    db.set_setting(
        "auth_display_name".to_string(),
        user.and_then(|item| item.display_name.clone()).unwrap_or_default(),
    )
    .map_err(|error| error.to_string())?;
    db.set_setting("auth_plan_tier".to_string(), status.plan_tier.clone())
        .map_err(|error| error.to_string())?;
    db.set_setting(
        "auth_account_status".to_string(),
        status.account_status.clone(),
    )
    .map_err(|error| error.to_string())?;
    db.set_setting(
        "auth_email_verified".to_string(),
        status.email_verified.to_string(),
    )
    .map_err(|error| error.to_string())?;
    db.set_setting(
        "auth_last_sync_at".to_string(),
        chrono::Utc::now().to_rfc3339(),
    )
    .map_err(|error| error.to_string())?;

    Ok(())
}

pub fn load_cached_auth_status(db: &Database) -> Result<Option<AuthStatus>, String> {
    let user_id = as_non_empty(
        db.get_setting("auth_user_id".to_string())
            .map_err(|error| error.to_string())?,
    );
    let email = as_non_empty(
        db.get_setting("auth_user_email".to_string())
            .map_err(|error| error.to_string())?,
    );

    let (Some(user_id), Some(email)) = (user_id, email) else {
        return Ok(None);
    };

    let display_name = as_non_empty(
        db.get_setting("auth_display_name".to_string())
            .map_err(|error| error.to_string())?,
    );
    let plan_tier = as_non_empty(
        db.get_setting("auth_plan_tier".to_string())
            .map_err(|error| error.to_string())?,
    )
    .unwrap_or_else(|| "free".to_string());
    let account_status = as_non_empty(
        db.get_setting("auth_account_status".to_string())
            .map_err(|error| error.to_string())?,
    )
    .unwrap_or_else(|| "active".to_string());
    let email_verified = as_non_empty(
        db.get_setting("auth_email_verified".to_string())
            .map_err(|error| error.to_string())?,
    )
    .map(|value| value == "true")
    .unwrap_or(false);

    Ok(Some(AuthStatus {
        authenticated: true,
        user: Some(AuthUser {
            id: user_id,
            email,
            display_name,
        }),
        plan_tier,
        account_status,
        email_verified,
        source: "cached".to_string(),
    }))
}

pub fn signed_out_status() -> AuthStatus {
    AuthStatus {
        authenticated: false,
        user: None,
        plan_tier: "free".to_string(),
        account_status: "inactive".to_string(),
        email_verified: false,
        source: "live".to_string(),
    }
}

pub fn clear_auth_session(db: &Database) -> Result<(), String> {
    let _ = crate::auth::store::delete_secret(SUPABASE_REFRESH_KEY);

    for key in AUTH_CACHE_KEYS {
        db.set_setting(key.to_string(), String::new())
            .map_err(|error| error.to_string())?;
    }

    Ok(())
}

async fn finalize_session(db: &Database, session: SessionResponse) -> Result<AuthStatus, String> {
    let access_token = session
        .access_token
        .ok_or("Supabase did not return an access token.".to_string())?;
    let refresh_token = session
        .refresh_token
        .ok_or("Supabase did not return a refresh token.".to_string())?;
    let user = session
        .user
        .ok_or("Supabase did not return a user record.".to_string())?;

    let display_name = google_display_name_from_metadata(&user);
    let email = user
        .email
        .clone()
        .ok_or("Supabase user did not include an email address.".to_string())?;
    let email_verified = is_email_verified(&user);

    if !email_verified {
        return Err("Verify your email before signing in to the desktop app.".to_string());
    }

    let _ = try_upsert_profile(&access_token, &user, display_name.as_deref()).await;
    let profile = fetch_profile(&access_token, &user).await.ok().flatten();

    let status = AuthStatus {
        authenticated: true,
        user: Some(AuthUser {
            id: user.id.clone(),
            email: email.clone(),
            display_name: profile
                .as_ref()
                .and_then(|row| row.display_name.clone())
                .or(display_name),
        }),
        plan_tier: profile
            .as_ref()
            .and_then(|row| row.plan_tier.clone())
            .unwrap_or_else(|| "free".to_string()),
        account_status: profile
            .as_ref()
            .and_then(|row| row.account_status.clone())
            .unwrap_or_else(|| "active".to_string()),
        email_verified,
        source: "live".to_string(),
    };

    crate::auth::store::save_secret(SUPABASE_REFRESH_KEY, &refresh_token)?;
    cache_auth_status(db, &status)?;

    if let Some(expires_in) = session.expires_in {
        db.set_setting(
            "auth_access_token_expires_at".to_string(),
            (chrono::Utc::now() + chrono::Duration::seconds(expires_in)).to_rfc3339(),
        )
        .map_err(|error| error.to_string())?;
    }

    Ok(status)
}

pub async fn sign_in_with_password(
    db: &Database,
    email: &str,
    password: &str,
) -> Result<AuthStatus, String> {
    let client = build_client()?;
    let url = format!("{}{}", auth_base_url()?, "/token?grant_type=password");

    let response = auth_headers(client.post(url))?
        .json(&serde_json::json!({
            "email": email,
            "password": password,
        }))
        .send()
        .await
        .map_err(|error| format!("Failed to sign in: {error}"))?;

    let session = parse_session_response(response).await?;
    finalize_session(db, session).await
}

pub async fn sign_up_with_password(
    name: &str,
    email: &str,
    password: &str,
) -> Result<SignupResult, String> {
    let client = build_client()?;
    let url = format!("{}{}", auth_base_url()?, "/signup");

    let response = auth_headers(client.post(url))?
        .json(&serde_json::json!({
            "email": email,
            "password": password,
            "data": {
                "display_name": name,
                "full_name": name,
                "name": name,
            }
        }))
        .send()
        .await
        .map_err(|error| format!("Failed to create account: {error}"))?;

    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|error| format!("Failed to read sign-up response: {error}"))?;

    if !status.is_success() {
        return Err(parse_error_text(status, body));
    }

    Ok(SignupResult {
        verification_required: true,
        email: email.to_string(),
        message: "Check your email to verify your account before signing in.".to_string(),
    })
}

pub fn build_google_oauth_url(flow_state: &str, code_challenge: &str) -> Result<String, String> {
    let base = auth_base_url()?;
    let mut redirect_uri = supabase_redirect_uri();
    let separator = if redirect_uri.contains('?') { "&" } else { "?" };
    redirect_uri.push_str(separator);
    redirect_uri.push_str("flow_state=");
    redirect_uri.push_str(flow_state);
    let redirect = urlencoding::encode(&redirect_uri);
    let challenge = urlencoding::encode(code_challenge);

    Ok(format!(
        "{base}/authorize?provider=google&redirect_to={redirect}&code_challenge={challenge}&code_challenge_method=s256"
    ))
}

pub async fn exchange_code_for_session(
    db: &Database,
    code: &str,
    code_verifier: &str,
) -> Result<AuthStatus, String> {
    let client = build_client()?;
    let url = format!("{}{}", auth_base_url()?, "/token?grant_type=pkce");

    let response = auth_headers(client.post(url))?
        .json(&serde_json::json!({
            "auth_code": code,
            "code_verifier": code_verifier,
        }))
        .send()
        .await
        .map_err(|error| format!("Failed to complete Google sign-in: {error}"))?;

    let session = parse_session_response(response).await?;
    finalize_session(db, session).await
}

pub async fn refresh_auth_session(db: &Database) -> Result<AuthStatus, String> {
    let refresh_token = crate::auth::store::load_secret(SUPABASE_REFRESH_KEY)?;
    let client = build_client()?;
    let url = format!("{}{}", auth_base_url()?, "/token?grant_type=refresh_token");

    let response = auth_headers(client.post(url))?
        .json(&serde_json::json!({
            "refresh_token": refresh_token,
        }))
        .send()
        .await
        .map_err(|error| format!("Failed to refresh session: {error}"))?;

    let session = parse_session_response(response).await?;
    finalize_session(db, session).await
}

pub fn is_network_error(message: &str) -> bool {
    let normalized = message.to_ascii_lowercase();
    normalized.contains("dns")
        || normalized.contains("timed out")
        || normalized.contains("connection")
        || normalized.contains("error sending request")
        || normalized.contains("network")
}
