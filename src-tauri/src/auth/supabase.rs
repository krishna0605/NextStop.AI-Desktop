use crate::db::Database;
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};

const SUPABASE_REFRESH_KEY: &str = "supabase_refresh_token";
const DEFAULT_REDIRECT_URI: &str = "http://127.0.0.1:3456/auth/callback";
const DEFAULT_RECOVERY_REDIRECT_URI: &str = "http://127.0.0.1:3456/auth/recovery";
const AUTH_REAUTH_REQUIRED_KEY: &str = "auth_reauth_required";
const AUTH_SESSION_HEALTH_STATE_KEY: &str = "auth_session_health_state";
const AUTH_LAST_RECOVERY_EMAIL_KEY: &str = "auth_last_recovery_email";
const AUTH_LAST_PASSWORD_RESET_REQUESTED_AT_KEY: &str = "auth_last_password_reset_requested_at";
const AUTH_LAST_VERIFICATION_RESENT_AT_KEY: &str = "auth_last_verification_resent_at";

const AUTH_CACHE_KEYS: [&str; 11] = [
    "auth_user_id",
    "auth_user_email",
    "auth_display_name",
    "auth_plan_tier",
    "auth_account_status",
    "auth_plan_code",
    "auth_access_state",
    "auth_email_verified",
    "auth_last_sync_at",
    "auth_billing_renewal_at",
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthActionResult {
    pub email: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AuthSessionHealthState {
    Healthy,
    CachedOffline,
    RefreshFailedReauthRequired,
    SignedOut,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthSessionHealth {
    pub state: AuthSessionHealthState,
    pub last_sync_at: Option<String>,
    pub email_verified: bool,
    pub source: String,
    pub reauth_required: bool,
    pub email: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BillingStatus {
    pub email: Option<String>,
    pub plan_tier: String,
    pub billing_status: String,
    pub billing_source: String,
    pub renewal_at: Option<String>,
    pub manage_url: Option<String>,
    pub upgrade_url: Option<String>,
    pub last_entitlement_sync_at: Option<String>,
    pub source: String,
    pub stale: bool,
    pub sync_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureEntitlement {
    pub allowed: bool,
    pub state: String,
    pub user_message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntitlementSnapshot {
    pub plan_tier: String,
    pub billing_status: String,
    pub billing_source: String,
    pub last_sync_at: Option<String>,
    pub manage_url: Option<String>,
    pub upgrade_url: Option<String>,
    pub source: String,
    pub stale: bool,
    pub sync_error: Option<String>,
    pub ai_analysis: FeatureEntitlement,
    pub notion_export: FeatureEntitlement,
    pub email_export: FeatureEntitlement,
    pub pdf_export: FeatureEntitlement,
    pub meeting_memory: FeatureEntitlement,
    pub advanced_integrations: FeatureEntitlement,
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
    billing_email: Option<String>,
    full_name: Option<String>,
    plan_code: Option<String>,
    access_state: Option<String>,
    current_period_end: Option<String>,
}

pub fn load_env_value(keys: &[&str]) -> Option<String> {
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

fn recovery_redirect_uri() -> String {
    load_env_value(&[
        "NEXTSTOP_SUPABASE_RECOVERY_REDIRECT_URI",
        "SUPABASE_RECOVERY_REDIRECT_URI",
    ])
    .unwrap_or_else(|| DEFAULT_RECOVERY_REDIRECT_URI.to_string())
}

fn website_root_url() -> Option<String> {
    load_env_value(&["NEXTSTOP_WEBSITE_URL", "NEXTSTOP_APP_WEBSITE_URL"])
        .map(|value| value.trim_end_matches('/').to_string())
}

pub fn website_account_url() -> Option<String> {
    load_env_value(&["NEXTSTOP_WEBSITE_ACCOUNT_URL"])
        .or_else(|| website_root_url().map(|root| format!("{root}/account")))
}

pub fn website_billing_url() -> Option<String> {
    load_env_value(&["NEXTSTOP_WEBSITE_BILLING_URL"])
        .or_else(|| website_root_url().map(|root| format!("{root}/account/billing")))
}

fn normalize_plan_tier(plan_tier: &str) -> String {
    match plan_tier.trim().to_ascii_lowercase().as_str() {
        "premium" => "premium".to_string(),
        "business" => "business".to_string(),
        _ => "free".to_string(),
    }
}

fn plan_code_to_plan_tier(plan_code: &str) -> String {
    match plan_code.trim().to_ascii_lowercase().as_str() {
        "pro_trial" | "pro_monthly" => "premium".to_string(),
        _ => "free".to_string(),
    }
}

fn access_state_to_account_status(access_state: &str) -> String {
    match access_state.trim().to_ascii_lowercase().as_str() {
        "trialing" => "trialing".to_string(),
        "active" => "active".to_string(),
        "past_due" => "past_due".to_string(),
        _ => "inactive".to_string(),
    }
}

fn normalize_account_status(account_status: &str) -> String {
    match account_status.trim().to_ascii_lowercase().as_str() {
        "trialing" => "trialing".to_string(),
        "past_due" => "past_due".to_string(),
        "active" => "active".to_string(),
        _ => "inactive".to_string(),
    }
}

fn normalize_billing_status(plan_tier: &str, account_status: &str) -> String {
    let normalized_plan = normalize_plan_tier(plan_tier);
    if normalized_plan == "free" {
        return "free".to_string();
    }

    match normalize_account_status(account_status).as_str() {
        "trialing" => "trialing".to_string(),
        "past_due" => "past_due".to_string(),
        "active" => "active".to_string(),
        _ => "expired".to_string(),
    }
}

fn paid_access_allowed(billing_status: &str) -> bool {
    matches!(
        billing_status,
        "active" | "trialing" | "canceled_active_until_end"
    )
}

fn locked_feature_message(label: &str) -> String {
    format!(
        "{label} is managed through your website plan. Upgrade on the website and refresh entitlements here."
    )
}

fn build_feature_entitlement(
    label: &str,
    allowed: bool,
    stale: bool,
    sync_error: Option<String>,
) -> FeatureEntitlement {
    if allowed {
        return FeatureEntitlement {
            allowed: true,
            state: if stale && sync_error.is_some() {
                "sync_error".to_string()
            } else {
                "allowed".to_string()
            },
            user_message: sync_error.unwrap_or_else(|| {
                format!("{label} is included in your current website-managed plan.")
            }),
        };
    }

    FeatureEntitlement {
        allowed: false,
        state: "locked".to_string(),
        user_message: locked_feature_message(label),
    }
}

fn auth_base_url() -> Result<String, String> {
    let base = supabase_url()
        .ok_or("Supabase URL is not configured. Set NEXTSTOP_SUPABASE_URL.".to_string())?;
    Ok(format!("{}/auth/v1", base))
}

fn rest_base_url() -> Result<String, String> {
    let base = supabase_url()
        .ok_or("Supabase URL is not configured. Set NEXTSTOP_SUPABASE_URL.".to_string())?;
    Ok(format!("{}/rest/v1", base))
}

fn anon_key() -> Result<String, String> {
    supabase_anon_key()
        .ok_or("Supabase anon key is not configured. Set NEXTSTOP_SUPABASE_ANON_KEY.".to_string())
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
        .or_else(|| {
            user.user_metadata
                .get("full_name")
                .and_then(|value| value.as_str())
        })
        .or_else(|| {
            user.user_metadata
                .get("name")
                .and_then(|value| value.as_str())
        })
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
                let normalized = trimmed.to_ascii_lowercase();
                if normalized.contains("email not confirmed")
                    || normalized.contains("email not verified")
                    || normalized.contains("verify your email")
                {
                    return "Verify your email before signing in to the desktop app.".to_string();
                }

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
    Ok(builder
        .header("apikey", key.clone())
        .header("Authorization", format!("Bearer {key}")))
}

fn bearer_headers(
    builder: reqwest::RequestBuilder,
    access_token: &str,
) -> Result<reqwest::RequestBuilder, String> {
    let key = anon_key()?;
    Ok(builder
        .header("apikey", key)
        .header("Authorization", format!("Bearer {access_token}")))
}

async fn fetch_profile(
    access_token: &str,
    user: &SupabaseUser,
) -> Result<Option<ProfileRow>, String> {
    let client = build_client()?;
    let base = rest_base_url()?;
    let url = format!(
        "{}/profiles?id=eq.{}&select=id,billing_email,full_name,plan_code,access_state,current_period_end",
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
        "billing_email": user.email.clone().unwrap_or_default(),
        "full_name": display_name,
        "plan_code": "none",
        "access_state": "no_plan",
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
        user.and_then(|item| item.display_name.clone())
            .unwrap_or_default(),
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
    db.set_setting(AUTH_REAUTH_REQUIRED_KEY.to_string(), "false".to_string())
        .map_err(|error| error.to_string())?;
    db.set_setting(
        AUTH_SESSION_HEALTH_STATE_KEY.to_string(),
        "healthy".to_string(),
    )
    .map_err(|error| error.to_string())?;

    Ok(())
}

fn get_setting_value(db: &Database, key: &str) -> Result<Option<String>, String> {
    db.get_setting(key.to_string())
        .map(as_non_empty)
        .map_err(|error| error.to_string())
}

fn set_setting_value(db: &Database, key: &str, value: Option<&str>) -> Result<(), String> {
    db.set_setting(key.to_string(), value.unwrap_or_default().to_string())
        .map_err(|error| error.to_string())
}

pub fn set_auth_session_health_state(
    db: &Database,
    state: AuthSessionHealthState,
    reauth_required: bool,
) -> Result<(), String> {
    let state_value = match state {
        AuthSessionHealthState::Healthy => "healthy",
        AuthSessionHealthState::CachedOffline => "cached_offline",
        AuthSessionHealthState::RefreshFailedReauthRequired => "refresh_failed_reauth_required",
        AuthSessionHealthState::SignedOut => "signed_out",
    };

    set_setting_value(db, AUTH_SESSION_HEALTH_STATE_KEY, Some(state_value))?;
    set_setting_value(
        db,
        AUTH_REAUTH_REQUIRED_KEY,
        Some(if reauth_required { "true" } else { "false" }),
    )
}

pub fn load_auth_session_health(db: &Database) -> Result<AuthSessionHealth, String> {
    let cached = load_cached_auth_status(db)?;
    let reauth_required = get_setting_value(db, AUTH_REAUTH_REQUIRED_KEY)?
        .map(|value| value == "true")
        .unwrap_or(false);
    let state = match get_setting_value(db, AUTH_SESSION_HEALTH_STATE_KEY)?.as_deref() {
        Some("healthy") => AuthSessionHealthState::Healthy,
        Some("cached_offline") => AuthSessionHealthState::CachedOffline,
        Some("refresh_failed_reauth_required") => {
            AuthSessionHealthState::RefreshFailedReauthRequired
        }
        Some("signed_out") => AuthSessionHealthState::SignedOut,
        _ if cached.is_none() => AuthSessionHealthState::SignedOut,
        _ if reauth_required => AuthSessionHealthState::RefreshFailedReauthRequired,
        _ => AuthSessionHealthState::Healthy,
    };

    Ok(AuthSessionHealth {
        state: state.clone(),
        last_sync_at: get_setting_value(db, "auth_last_sync_at")?,
        email_verified: cached
            .as_ref()
            .map(|status| status.email_verified)
            .unwrap_or(false),
        source: match state {
            AuthSessionHealthState::Healthy => "live".to_string(),
            AuthSessionHealthState::SignedOut => "signed_out".to_string(),
            _ => "cached".to_string(),
        },
        reauth_required,
        email: cached.and_then(|status| status.user.map(|user| user.email)),
    })
}

pub fn load_billing_status(db: &Database) -> Result<BillingStatus, String> {
    let cached = load_cached_auth_status(db)?;
    let session_health = load_auth_session_health(db)?;
    let plan_tier = cached
        .as_ref()
        .map(|status| normalize_plan_tier(&status.plan_tier))
        .unwrap_or_else(|| "free".to_string());
    let account_status = cached
        .as_ref()
        .map(|status| normalize_account_status(&status.account_status))
        .unwrap_or_else(|| "inactive".to_string());
    let billing_status = normalize_billing_status(&plan_tier, &account_status);
    let sync_error = match session_health.state {
        AuthSessionHealthState::CachedOffline => Some(
            "Using cached website plan state because the latest entitlement refresh could not reach the network."
                .to_string(),
        ),
        AuthSessionHealthState::RefreshFailedReauthRequired => Some(
            "Reauthenticate this device to refresh the latest website billing state.".to_string(),
        ),
        _ => None,
    };

    Ok(BillingStatus {
        email: cached
            .as_ref()
            .and_then(|status| status.user.as_ref().map(|user| user.email.clone())),
        plan_tier,
        billing_status,
        billing_source: "website_managed".to_string(),
        renewal_at: get_setting_value(db, "auth_billing_renewal_at")?,
        manage_url: website_account_url(),
        upgrade_url: website_billing_url(),
        last_entitlement_sync_at: get_setting_value(db, "auth_last_sync_at")?,
        source: session_health.source.clone(),
        stale: session_health.state != AuthSessionHealthState::Healthy,
        sync_error,
    })
}

pub fn load_entitlement_snapshot(db: &Database) -> Result<EntitlementSnapshot, String> {
    let billing = load_billing_status(db)?;
    let paid_allowed = paid_access_allowed(&billing.billing_status);
    let premium_plan = matches!(billing.plan_tier.as_str(), "premium" | "business");
    let paid_features_allowed = premium_plan && paid_allowed;
    let sync_error = billing.sync_error.clone();

    Ok(EntitlementSnapshot {
        plan_tier: billing.plan_tier.clone(),
        billing_status: billing.billing_status.clone(),
        billing_source: billing.billing_source.clone(),
        last_sync_at: billing.last_entitlement_sync_at.clone(),
        manage_url: billing.manage_url.clone(),
        upgrade_url: billing.upgrade_url.clone(),
        source: billing.source.clone(),
        stale: billing.stale,
        sync_error: billing.sync_error.clone(),
        ai_analysis: build_feature_entitlement(
            "AI analysis",
            paid_features_allowed,
            billing.stale,
            sync_error.clone(),
        ),
        notion_export: build_feature_entitlement(
            "Notion export",
            paid_features_allowed,
            billing.stale,
            sync_error.clone(),
        ),
        email_export: build_feature_entitlement(
            "Email export",
            paid_features_allowed,
            billing.stale,
            sync_error.clone(),
        ),
        pdf_export: build_feature_entitlement(
            "PDF export",
            paid_features_allowed,
            billing.stale,
            sync_error.clone(),
        ),
        meeting_memory: build_feature_entitlement(
            "Meeting memory",
            paid_features_allowed,
            billing.stale,
            sync_error.clone(),
        ),
        advanced_integrations: build_feature_entitlement(
            "Premium integrations",
            paid_features_allowed,
            billing.stale,
            sync_error,
        ),
    })
}

pub fn remember_recovery_email(db: &Database, email: &str) -> Result<(), String> {
    set_setting_value(db, AUTH_LAST_RECOVERY_EMAIL_KEY, Some(email.trim()))?;
    set_setting_value(
        db,
        AUTH_LAST_PASSWORD_RESET_REQUESTED_AT_KEY,
        Some(&chrono::Utc::now().to_rfc3339()),
    )
}

pub fn load_last_recovery_email(db: &Database) -> Result<Option<String>, String> {
    get_setting_value(db, AUTH_LAST_RECOVERY_EMAIL_KEY)
}

pub fn remember_verification_email(db: &Database, email: &str) -> Result<(), String> {
    set_setting_value(db, AUTH_LAST_RECOVERY_EMAIL_KEY, Some(email.trim()))?;
    set_setting_value(
        db,
        AUTH_LAST_VERIFICATION_RESENT_AT_KEY,
        Some(&chrono::Utc::now().to_rfc3339()),
    )
}

pub fn clear_refresh_token_only() {
    let _ = crate::auth::store::delete_secret(SUPABASE_REFRESH_KEY);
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
    clear_refresh_token_only();
    crate::workspace_sync::clear_access_token();

    for key in AUTH_CACHE_KEYS {
        db.set_setting(key.to_string(), String::new())
            .map_err(|error| error.to_string())?;
    }

    set_auth_session_health_state(db, AuthSessionHealthState::SignedOut, false)?;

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

    crate::workspace_sync::save_access_token(&access_token)?;

    let bootstrap = match crate::workspace_sync::refresh_bootstrap(db).await {
        Ok(snapshot) => Some(snapshot),
        Err(error) => {
            let _ = db.set_setting("workspace_sync_last_error".to_string(), error);
            None
        }
    };
    let live_display_name = bootstrap
        .as_ref()
        .and_then(|snapshot| snapshot.user.display_name.clone())
        .or_else(|| profile.as_ref().and_then(|row| row.full_name.clone()))
        .or(display_name);
    let plan_code = bootstrap
        .as_ref()
        .and_then(|snapshot| snapshot.profile.plan_code.clone())
        .or_else(|| profile.as_ref().and_then(|row| row.plan_code.clone()))
        .unwrap_or_else(|| "none".to_string());
    let access_state = bootstrap
        .as_ref()
        .and_then(|snapshot| snapshot.profile.access_state.clone())
        .or_else(|| profile.as_ref().and_then(|row| row.access_state.clone()))
        .unwrap_or_else(|| "no_plan".to_string());
    let renewal_at = bootstrap
        .as_ref()
        .and_then(|snapshot| snapshot.profile.current_period_end.clone())
        .or_else(|| {
            profile
                .as_ref()
                .and_then(|row| row.current_period_end.clone())
        });

    let status = AuthStatus {
        authenticated: true,
        user: Some(AuthUser {
            id: user.id.clone(),
            email: email.clone(),
            display_name: live_display_name,
        }),
        plan_tier: plan_code_to_plan_tier(&plan_code),
        account_status: access_state_to_account_status(&access_state),
        email_verified,
        source: "live".to_string(),
    };

    crate::auth::store::save_secret(SUPABASE_REFRESH_KEY, &refresh_token)?;
    cache_auth_status(db, &status)?;
    db.set_setting("auth_plan_code".to_string(), plan_code)
        .map_err(|error| error.to_string())?;
    db.set_setting("auth_access_state".to_string(), access_state)
        .map_err(|error| error.to_string())?;
    db.set_setting(
        "auth_billing_renewal_at".to_string(),
        renewal_at.unwrap_or_default(),
    )
    .map_err(|error| error.to_string())?;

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

pub async fn request_password_reset(
    db: &Database,
    email: &str,
) -> Result<AuthActionResult, String> {
    let trimmed_email = email.trim();
    if trimmed_email.is_empty() {
        return Err("Enter your email before requesting a password reset.".to_string());
    }

    let client = build_client()?;
    let url = format!("{}{}", auth_base_url()?, "/recover");

    let response = auth_headers(client.post(url))?
        .json(&serde_json::json!({
            "email": trimmed_email,
            "redirect_to": recovery_redirect_uri(),
        }))
        .send()
        .await
        .map_err(|error| format!("Failed to request password reset: {error}"))?;

    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|error| format!("Failed to read password reset response: {error}"))?;

    if !status.is_success() {
        return Err(parse_error_text(status, body));
    }

    remember_recovery_email(db, trimmed_email)?;

    Ok(AuthActionResult {
        email: trimmed_email.to_string(),
        message: "Check your email for a password reset link. Keep NextStop AI running while you open the recovery page.".to_string(),
    })
}

pub async fn resend_verification_email(
    db: &Database,
    email: &str,
) -> Result<AuthActionResult, String> {
    let trimmed_email = email.trim();
    if trimmed_email.is_empty() {
        return Err("Enter your email before resending verification.".to_string());
    }

    let client = build_client()?;
    let url = format!("{}{}", auth_base_url()?, "/resend");

    let response = auth_headers(client.post(url))?
        .json(&serde_json::json!({
            "type": "signup",
            "email": trimmed_email,
        }))
        .send()
        .await
        .map_err(|error| format!("Failed to resend verification email: {error}"))?;

    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|error| format!("Failed to read verification resend response: {error}"))?;

    if !status.is_success() {
        return Err(parse_error_text(status, body));
    }

    remember_verification_email(db, trimmed_email)?;

    Ok(AuthActionResult {
        email: trimmed_email.to_string(),
        message:
            "Verification email sent. Open your inbox and confirm the account before signing in."
                .to_string(),
    })
}

pub async fn update_password_with_recovery(
    db: &Database,
    access_token: &str,
    new_password: &str,
) -> Result<AuthActionResult, String> {
    if new_password.trim().len() < 8 {
        return Err("Use at least 8 characters for your new password.".to_string());
    }

    let client = build_client()?;
    let url = format!("{}{}", auth_base_url()?, "/user");

    let response = bearer_headers(client.put(url), access_token)?
        .json(&serde_json::json!({
            "password": new_password,
        }))
        .send()
        .await
        .map_err(|error| format!("Failed to update password: {error}"))?;

    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|error| format!("Failed to read password update response: {error}"))?;

    if !status.is_success() {
        return Err(parse_error_text(status, body));
    }

    let email = load_last_recovery_email(db)?.unwrap_or_default();
    clear_auth_session(db)?;

    Ok(AuthActionResult {
        email,
        message: "Password updated successfully. Sign in with your new password.".to_string(),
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

#[cfg(test)]
mod tests {
    use super::{
        build_feature_entitlement, normalize_billing_status, parse_error_text,
        AuthSessionHealthState,
    };
    use reqwest::StatusCode;

    #[test]
    fn auth_errors_normalize_unverified_email_message() {
        let message = parse_error_text(
            StatusCode::BAD_REQUEST,
            r#"{"message":"Email not confirmed"}"#.to_string(),
        );

        assert_eq!(
            message,
            "Verify your email before signing in to the desktop app."
        );
    }

    #[test]
    fn session_health_state_serializes_as_snake_case() {
        let serialized = serde_json::to_string(&AuthSessionHealthState::CachedOffline).unwrap();
        assert_eq!(serialized, "\"cached_offline\"");
    }

    #[test]
    fn free_plan_maps_to_free_billing_state() {
        assert_eq!(normalize_billing_status("free", "active"), "free");
    }

    #[test]
    fn locked_entitlement_uses_upgrade_message_when_sync_is_healthy() {
        let entitlement = build_feature_entitlement("Notion export", false, false, None);

        assert!(!entitlement.allowed);
        assert_eq!(entitlement.state, "locked");
        assert_eq!(
            entitlement.user_message,
            "Notion export is managed through your website plan. Upgrade on the website and refresh entitlements here."
        );
    }
}
