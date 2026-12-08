use crate::db::Database;
use reqwest::Client;
use serde::{Deserialize, Serialize};

const SUPABASE_ACCESS_KEY: &str = "supabase_access_token";
// The refresh token restores the session on startup. Access JWTs can exceed
// the Windows credential blob limit, especially with Google profile claims.
static SESSION_ACCESS_TOKEN: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
const DEVICE_ID_SETTING: &str = "workspace_device_id";
const WORKSPACE_SYNC_LAST_ERROR_KEY: &str = "workspace_sync_last_error";
const WORKSPACE_SYNC_LAST_RECOVERY_AT_KEY: &str = "workspace_sync_last_recovery_at";
const BACKFILL_BATCH_SIZE: usize = 50;
const STALE_PROCESSING_WINDOW_MINUTES: i64 = 15;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct DesktopBootstrapResponse {
    pub user: DesktopBootstrapUser,
    pub profile: DesktopBootstrapProfile,
    #[serde(default)]
    pub entitlements: serde_json::Value,
    #[serde(default)]
    pub synced_at: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct DesktopBootstrapUser {
    pub id: String,
    pub email: Option<String>,
    pub display_name: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct DesktopBootstrapProfile {
    pub plan_code: Option<String>,
    pub access_state: Option<String>,
    pub current_period_end: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MeetingSyncResponse {
    #[serde(default)]
    remote_meeting_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RegisterDeviceRequest<'a> {
    device_id: &'a str,
    platform: &'a str,
    app_version: &'a str,
    metadata: serde_json::Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MeetingShellRequest {
    local_meeting_id: String,
    title: String,
    source_type: String,
    status: String,
    tags: Vec<String>,
    started_at: Option<String>,
    ended_at: Option<String>,
    origin_device_id: String,
    transcript_storage: String,
    session_metadata: serde_json::Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MeetingPatchRequest {
    status: String,
    tags: Vec<String>,
    started_at: Option<String>,
    ended_at: Option<String>,
    session_metadata: serde_json::Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MeetingOutputsRequest {
    local_meeting_id: String,
    status: String,
    started_at: Option<String>,
    ended_at: Option<String>,
    transcript_storage: String,
    findings: MeetingFindingsPayload,
    artifacts: MeetingArtifactsPayload,
    export_events: Vec<MeetingExportPayload>,
    metadata: serde_json::Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MeetingFindingsPayload {
    summary_short: String,
    summary_full: String,
    executive_bullets: Vec<String>,
    decisions: Vec<String>,
    action_items: Vec<String>,
    risks: Vec<String>,
    follow_ups: Vec<String>,
    email_draft: Option<String>,
    source_model: String,
    generated_at: String,
    output_version: i32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MeetingArtifactsPayload {
    canonical_json: serde_json::Value,
    canonical_markdown: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MeetingExportPayload {
    export_type: String,
    status: String,
    destination: Option<String>,
    external_id: Option<String>,
    created_at: String,
    metadata: serde_json::Value,
}

/// Public production API; an env var or .env value overrides it (e.g. local dev).
const DEFAULT_BACKEND_URL: &str = "https://nextstopai-web-backend-production.up.railway.app";

fn backend_base_url() -> Option<String> {
    crate::auth::supabase::load_env_value(&[
        "NEXTSTOP_BACKEND_URL",
        "NEXT_PUBLIC_BACKEND_URL",
        "BACKEND_URL",
    ])
    .or_else(|| Some(DEFAULT_BACKEND_URL.to_string()))
    .map(|value| value.trim_end_matches('/').to_string())
}

fn plan_code_to_plan_tier(plan_code: &str) -> String {
    match plan_code {
        "pro_trial" | "pro_monthly" => "premium".to_string(),
        _ => "free".to_string(),
    }
}

fn access_state_to_account_status(access_state: &str) -> String {
    match access_state {
        "trialing" => "trialing".to_string(),
        "active" => "active".to_string(),
        "past_due" => "past_due".to_string(),
        _ => "inactive".to_string(),
    }
}

fn build_client() -> Result<Client, String> {
    Client::builder()
        .user_agent("NextStop-AI-Desktop")
        .build()
        .map_err(|error| format!("Failed to initialize workspace sync client: {error}"))
}

fn require_backend_url() -> Result<String, String> {
    backend_base_url().ok_or("Shared backend URL is not configured.".to_string())
}

pub fn save_access_token(token: &str) -> Result<(), String> {
    *SESSION_ACCESS_TOKEN.lock().map_err(|_| "Account session unavailable.")? = Some(token.to_owned());
    Ok(())
}

pub fn load_access_token() -> Result<String, String> {
    if let Some(token) = SESSION_ACCESS_TOKEN.lock().map_err(|_| "Account session unavailable.")?.clone() {
        return Ok(token);
    }
    crate::auth::store::load_secret(SUPABASE_ACCESS_KEY)
}

pub fn clear_access_token() {
    if let Ok(mut token) = SESSION_ACCESS_TOKEN.lock() {
        *token = None;
    }
    let _ = crate::auth::store::delete_secret(SUPABASE_ACCESS_KEY);
}

fn get_or_create_device_id(db: &Database) -> Result<String, String> {
    if let Some(existing) = db
        .get_setting(DEVICE_ID_SETTING.to_string())
        .map_err(|error| error.to_string())?
        .filter(|value| !value.trim().is_empty())
    {
        return Ok(existing);
    }

    let device_id = uuid::Uuid::new_v4().to_string();
    db.set_setting(DEVICE_ID_SETTING.to_string(), device_id.clone())
        .map_err(|error| error.to_string())?;
    Ok(device_id)
}

fn as_string(value: Option<&serde_json::Value>) -> Option<String> {
    value
        .and_then(|item| item.as_str())
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
}

fn string_array(value: Option<&serde_json::Value>) -> Vec<String> {
    value
        .and_then(|item| item.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str())
                .map(|item| item.trim().to_string())
                .filter(|item| !item.is_empty())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
}

fn confidence_strings(value: Option<&serde_json::Value>, field: &str) -> Vec<String> {
    value
        .and_then(|item| item.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get(field).and_then(|entry| entry.as_str()))
                .map(|item| item.trim().to_string())
                .filter(|item| !item.is_empty())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
}

fn email_draft_from_synthesis(synthesis: &serde_json::Value) -> Option<String> {
    let subject = as_string(synthesis.get("emailSubject"));
    let body = as_string(synthesis.get("emailBody"));

    match (subject, body) {
        (Some(subject), Some(body)) => Some(format!("Subject: {subject}\n\n{body}")),
        (None, Some(body)) => Some(body),
        (Some(subject), None) => Some(format!("Subject: {subject}")),
        _ => None,
    }
}

fn canonical_markdown(title: &str, findings: &MeetingFindingsPayload) -> String {
    let mut lines = vec![
        format!("# {title}"),
        String::new(),
        "## Summary".to_string(),
        findings.summary_full.clone(),
        String::new(),
        "## Executive Bullets".to_string(),
    ];

    for item in &findings.executive_bullets {
        lines.push(format!("- {item}"));
    }

    lines.push(String::new());
    lines.push("## Decisions".to_string());
    for item in &findings.decisions {
        lines.push(format!("- {item}"));
    }

    lines.push(String::new());
    lines.push("## Action Items".to_string());
    for item in &findings.action_items {
        lines.push(format!("- {item}"));
    }

    lines.push(String::new());
    lines.push("## Risks".to_string());
    for item in &findings.risks {
        lines.push(format!("- {item}"));
    }

    lines.push(String::new());
    lines.push("## Follow Ups".to_string());
    for item in &findings.follow_ups {
        lines.push(format!("- {item}"));
    }

    lines.join("\n")
}

fn build_sync_metadata(detail: &serde_json::Value, transcript_storage: &str) -> serde_json::Value {
    serde_json::json!({
        "origin": "desktop",
        "transcriptStorage": transcript_storage,
        "linkedMeetingCount": detail["linkedMeetings"].as_array().map(|items| items.len()).unwrap_or(0),
        "relatedMeetingCount": detail["relatedMeetings"].as_array().map(|items| items.len()).unwrap_or(0),
    })
}

fn set_sync_error(db: &Database, message: &str) {
    let _ = db.set_setting(
        WORKSPACE_SYNC_LAST_ERROR_KEY.to_string(),
        message.trim().to_string(),
    );
}

fn clear_sync_error(db: &Database) {
    let _ = db.set_setting(WORKSPACE_SYNC_LAST_ERROR_KEY.to_string(), String::new());
}

async fn ensure_sync_authenticated(db: &Database) -> Result<(), String> {
    if load_access_token().is_ok() {
        return Ok(());
    }

    crate::auth::supabase::refresh_auth_session(db)
        .await
        .map(|_| ())
        .map_err(|error| format!("Desktop sync could not refresh the session: {error}"))
}

fn current_auth_user_id(db: &Database) -> Result<Option<String>, String> {
    db.get_setting("auth_user_id".to_string())
        .map_err(|error| error.to_string())
        .map(|value| value.filter(|item| !item.trim().is_empty()))
}

fn reconcile_legacy_meeting_sync(db: &Database, user_id: &str) -> Result<(), String> {
    db.claim_unowned_meetings_for_user(user_id.to_string())
        .map_err(|error| error.to_string())?;

    let output_candidates = db
        .list_legacy_output_candidate_meeting_ids(user_id.to_string(), BACKFILL_BATCH_SIZE)
        .map_err(|error| error.to_string())?;
    for meeting_id in output_candidates {
        let _ = enqueue_meeting_outputs(db, &meeting_id);
    }

    let shell_candidates = db
        .list_legacy_shell_candidate_meeting_ids(user_id.to_string(), BACKFILL_BATCH_SIZE)
        .map_err(|error| error.to_string())?;
    for meeting_id in shell_candidates {
        let detail = db
            .get_meeting_detail(meeting_id.clone())
            .map_err(|error| error.to_string())?;
        let source_type = as_string(detail["meeting"].get("sourceType"))
            .unwrap_or_else(|| "browser_tab".to_string());
        let _ = enqueue_meeting_upsert(db, &meeting_id, &source_type);
    }

    let _ = db.set_setting(
        WORKSPACE_SYNC_LAST_RECOVERY_AT_KEY.to_string(),
        chrono::Utc::now().to_rfc3339(),
    );

    Ok(())
}

fn local_status_to_shared(status: &str) -> String {
    match status {
        "active" => "capturing".to_string(),
        "completed" => "processing".to_string(),
        other => other.to_string(),
    }
}

async fn ensure_device_registered(db: &Database) -> Result<String, String> {
    let base_url = require_backend_url()?;
    let access_token = load_access_token()?;
    let device_id = get_or_create_device_id(db)?;
    let client = build_client()?;

    let response = client
        .post(format!("{base_url}/v1/desktop/devices/register"))
        .bearer_auth(access_token)
        .json(&RegisterDeviceRequest {
            device_id: &device_id,
            platform: std::env::consts::OS,
            app_version: env!("CARGO_PKG_VERSION"),
            metadata: serde_json::json!({
                "app": "nextstop-ai-desktop",
            }),
        })
        .send()
        .await
        .map_err(|error| format!("Failed to register desktop device: {error}"))?;

    if !response.status().is_success() {
        let body = response
            .text()
            .await
            .unwrap_or_else(|_| "Unknown device registration error".to_string());
        return Err(body);
    }

    Ok(device_id)
}

fn cache_bootstrap(db: &Database, bootstrap: &DesktopBootstrapResponse) -> Result<(), String> {
    let plan_code = bootstrap
        .profile
        .plan_code
        .clone()
        .unwrap_or_else(|| "none".to_string());
    let access_state = bootstrap
        .profile
        .access_state
        .clone()
        .unwrap_or_else(|| "no_plan".to_string());
    let synced_at = bootstrap
        .synced_at
        .clone()
        .unwrap_or_else(|| chrono::Utc::now().to_rfc3339());

    db.set_setting("auth_user_id".to_string(), bootstrap.user.id.clone())
        .map_err(|error| error.to_string())?;
    db.set_setting(
        "auth_user_email".to_string(),
        bootstrap.user.email.clone().unwrap_or_default(),
    )
    .map_err(|error| error.to_string())?;
    db.set_setting(
        "auth_display_name".to_string(),
        bootstrap.user.display_name.clone().unwrap_or_default(),
    )
    .map_err(|error| error.to_string())?;
    db.set_setting(
        "auth_plan_tier".to_string(),
        plan_code_to_plan_tier(&plan_code),
    )
    .map_err(|error| error.to_string())?;
    db.set_setting(
        "auth_account_status".to_string(),
        access_state_to_account_status(&access_state),
    )
    .map_err(|error| error.to_string())?;
    db.set_setting("auth_plan_code".to_string(), plan_code)
        .map_err(|error| error.to_string())?;
    db.set_setting("auth_access_state".to_string(), access_state)
        .map_err(|error| error.to_string())?;
    db.set_setting("auth_last_sync_at".to_string(), synced_at)
        .map_err(|error| error.to_string())?;
    db.set_setting(
        "auth_billing_renewal_at".to_string(),
        bootstrap
            .profile
            .current_period_end
            .clone()
            .unwrap_or_default(),
    )
    .map_err(|error| error.to_string())?;

    Ok(())
}

pub async fn refresh_bootstrap(db: &Database) -> Result<DesktopBootstrapResponse, String> {
    let base_url = require_backend_url()?;
    let access_token = load_access_token()?;
    let client = build_client()?;
    let response = client
        .get(format!("{base_url}/v1/desktop/bootstrap"))
        .bearer_auth(access_token)
        .send()
        .await
        .map_err(|error| format!("Failed to fetch desktop bootstrap: {error}"))?;

    if !response.status().is_success() {
        let body = response
            .text()
            .await
            .unwrap_or_else(|_| "Unable to fetch desktop bootstrap".to_string());
        return Err(body);
    }

    let bootstrap = response
        .json::<DesktopBootstrapResponse>()
        .await
        .map_err(|error| format!("Failed to parse desktop bootstrap: {error}"))?;
    cache_bootstrap(db, &bootstrap)?;
    ensure_device_registered(db).await?;
    reconcile_legacy_meeting_sync(db, &bootstrap.user.id)?;
    clear_sync_error(db);
    Ok(bootstrap)
}

pub fn enqueue_meeting_upsert(
    db: &Database,
    meeting_id: &str,
    source_type: &str,
) -> Result<(), String> {
    db.enqueue_sync_job(
        "meetings".to_string(),
        meeting_id.to_string(),
        "meeting_upsert".to_string(),
        Some(serde_json::json!({ "sourceType": source_type }).to_string()),
    )
    .map_err(|error| error.to_string())
}

pub fn enqueue_meeting_status(db: &Database, meeting_id: &str, status: &str) -> Result<(), String> {
    db.enqueue_sync_job(
        "meetings".to_string(),
        meeting_id.to_string(),
        "meeting_status".to_string(),
        Some(serde_json::json!({ "status": status }).to_string()),
    )
    .map_err(|error| error.to_string())
}

pub fn enqueue_meeting_outputs(db: &Database, meeting_id: &str) -> Result<(), String> {
    db.enqueue_sync_job(
        "meetings".to_string(),
        meeting_id.to_string(),
        "meeting_outputs".to_string(),
        None,
    )
    .map_err(|error| error.to_string())
}

pub fn enqueue_export_sync(db: &Database, meeting_id: &str, export_id: &str) -> Result<(), String> {
    db.enqueue_sync_job(
        "integration_exports".to_string(),
        meeting_id.to_string(),
        "meeting_export".to_string(),
        Some(serde_json::json!({ "exportId": export_id }).to_string()),
    )
    .map_err(|error| error.to_string())
}

fn remote_meeting_id(detail: &serde_json::Value) -> Option<String> {
    as_string(detail["meeting"].get("remoteMeetingId"))
}

fn build_meeting_shell_request(
    detail: &serde_json::Value,
    source_type_override: Option<String>,
    device_id: &str,
) -> Result<MeetingShellRequest, String> {
    let meeting = detail
        .get("meeting")
        .ok_or("Meeting detail is missing the meeting payload.".to_string())?;
    let local_meeting_id =
        as_string(meeting.get("id")).ok_or("Meeting id is missing.".to_string())?;
    let title = as_string(meeting.get("title")).ok_or("Meeting title is missing.".to_string())?;
    let source_type = source_type_override
        .or_else(|| as_string(meeting.get("sourceType")))
        .unwrap_or_else(|| "browser_tab".to_string());
    let status = as_string(meeting.get("status")).unwrap_or_else(|| "draft".to_string());

    Ok(MeetingShellRequest {
        local_meeting_id,
        title,
        source_type,
        status: local_status_to_shared(&status),
        tags: string_array(meeting.get("tags")),
        started_at: as_string(meeting.get("startTime")),
        ended_at: as_string(meeting.get("endTime")),
        origin_device_id: device_id.to_string(),
        transcript_storage: "local_only".to_string(),
        session_metadata: build_sync_metadata(detail, "local_only"),
    })
}

async fn sync_meeting_upsert_impl(
    db: &Database,
    meeting_id: &str,
    source_type_override: Option<String>,
) -> Result<String, String> {
    let base_url = require_backend_url()?;
    let access_token = load_access_token()?;
    let device_id = ensure_device_registered(db).await?;
    let detail = db
        .get_meeting_detail(meeting_id.to_string())
        .map_err(|error| error.to_string())?;
    let payload = build_meeting_shell_request(&detail, source_type_override, &device_id)?;
    let client = build_client()?;
    let response = client
        .post(format!("{base_url}/v1/desktop/meetings"))
        .bearer_auth(access_token)
        .json(&payload)
        .send()
        .await
        .map_err(|error| format!("Failed to sync meeting shell: {error}"))?;

    if !response.status().is_success() {
        let body = response
            .text()
            .await
            .unwrap_or_else(|_| "Unable to sync meeting shell".to_string());
        return Err(body);
    }

    let result = response
        .json::<MeetingSyncResponse>()
        .await
        .map_err(|error| format!("Failed to parse meeting sync response: {error}"))?;
    let remote_id = result
        .remote_meeting_id
        .or_else(|| remote_meeting_id(&detail))
        .ok_or("Shared backend did not return a remote meeting id.".to_string())?;

    db.update_meeting_sync_state(
        meeting_id.to_string(),
        "synced".to_string(),
        Some(remote_id.clone()),
        None,
    )
    .map_err(|error| error.to_string())?;

    Ok(remote_id)
}

async fn sync_meeting_status_impl(
    db: &Database,
    meeting_id: &str,
    status_override: Option<String>,
) -> Result<(), String> {
    let base_url = require_backend_url()?;
    let access_token = load_access_token()?;
    let detail = db
        .get_meeting_detail(meeting_id.to_string())
        .map_err(|error| error.to_string())?;
    let remote_id = match remote_meeting_id(&detail) {
        Some(value) => value,
        None => sync_meeting_upsert_impl(db, meeting_id, None).await?,
    };
    let meeting = &detail["meeting"];
    let payload = MeetingPatchRequest {
        status: local_status_to_shared(
            &status_override
                .or_else(|| as_string(meeting.get("status")))
                .unwrap_or_else(|| "processing".to_string()),
        ),
        tags: string_array(meeting.get("tags")),
        started_at: as_string(meeting.get("startTime")),
        ended_at: as_string(meeting.get("endTime")),
        session_metadata: build_sync_metadata(&detail, "local_only"),
    };
    let client = build_client()?;
    let response = client
        .patch(format!("{base_url}/v1/desktop/meetings/{remote_id}"))
        .bearer_auth(access_token)
        .json(&payload)
        .send()
        .await
        .map_err(|error| format!("Failed to sync meeting status: {error}"))?;

    if !response.status().is_success() {
        let body = response
            .text()
            .await
            .unwrap_or_else(|_| "Unable to sync meeting status".to_string());
        return Err(body);
    }

    db.update_meeting_sync_state(
        meeting_id.to_string(),
        "synced".to_string(),
        Some(remote_id),
        None,
    )
    .map_err(|error| error.to_string())?;

    Ok(())
}

fn build_meeting_findings(detail: &serde_json::Value) -> Result<MeetingFindingsPayload, String> {
    let meeting = &detail["meeting"];
    let synthesis = detail
        .get("synthesis")
        .cloned()
        .unwrap_or(serde_json::Value::Null);

    // `meeting.summary` holds the latest short summary, including manual edits
    // made on this PC; an edit also replaces the full summary sent upstream.
    let synthesis_short = as_string(synthesis.get("summaryShort"));
    let edited_summary = as_string(meeting.get("summary"));
    let summary_was_edited = edited_summary.is_some() && edited_summary != synthesis_short;
    let summary_short = edited_summary
        .or(synthesis_short)
        .unwrap_or_else(|| "Meeting findings are available for review.".to_string());
    let summary_full = if summary_was_edited {
        summary_short.clone()
    } else {
        as_string(synthesis.get("summaryFull")).unwrap_or_else(|| summary_short.clone())
    };
    let executive_bullets = string_array(synthesis.get("executiveBullets"));
    let decisions = confidence_strings(detail.get("decisions"), "content");
    let action_items = confidence_strings(detail.get("actionItems"), "description");
    let risks = confidence_strings(detail.get("risks"), "content");
    let follow_ups = confidence_strings(detail.get("followUps"), "content");
    let source_model = as_string(synthesis.get("synthesisModel"))
        .or_else(|| as_string(synthesis.get("extractionModel")))
        .unwrap_or_else(|| "desktop-local-analysis".to_string());
    let generated_at =
        as_string(synthesis.get("createdAt")).unwrap_or_else(|| chrono::Utc::now().to_rfc3339());

    Ok(MeetingFindingsPayload {
        summary_short,
        summary_full,
        executive_bullets,
        decisions,
        action_items,
        risks,
        follow_ups,
        email_draft: email_draft_from_synthesis(&synthesis),
        source_model,
        generated_at,
        output_version: 1,
    })
}

fn build_outputs_request(
    detail: &serde_json::Value,
    export_events: Vec<MeetingExportPayload>,
) -> Result<MeetingOutputsRequest, String> {
    let meeting = &detail["meeting"];
    let title = as_string(meeting.get("title")).ok_or("Meeting title is missing.".to_string())?;
    let local_meeting_id =
        as_string(meeting.get("id")).ok_or("Meeting id is missing.".to_string())?;
    let source_type =
        as_string(meeting.get("sourceType")).unwrap_or_else(|| "browser_tab".to_string());
    let findings = build_meeting_findings(detail)?;
    // Meetings pulled from the web keep the cloud's transcript setting; only
    // recordings made here are transcript-free ("local_only") upstream.
    let transcript_storage = if as_string(meeting.get("origin")).as_deref() == Some("cloud") {
        as_string(meeting.get("remoteTranscriptStorage")).unwrap_or_else(|| "none".to_string())
    } else {
        "local_only".to_string()
    };
    let canonical_json = serde_json::json!({
        "version": findings.output_version,
        "meetingId": local_meeting_id,
        "title": title,
        "sourceType": source_type,
        "generatedAt": findings.generated_at.clone(),
        "sourceModel": findings.source_model.clone(),
        "summaryShort": findings.summary_short.clone(),
        "summaryFull": findings.summary_full.clone(),
        "executiveBullets": findings.executive_bullets.clone(),
        "decisions": findings.decisions.clone(),
        "actionItems": findings.action_items.clone(),
        "risks": findings.risks.clone(),
        "followUps": findings.follow_ups.clone(),
        "emailDraft": findings.email_draft.clone(),
        "transcriptStorage": transcript_storage.clone(),
    });
    let canonical_markdown = canonical_markdown(&title, &findings);

    Ok(MeetingOutputsRequest {
        local_meeting_id,
        status: "ready".to_string(),
        started_at: as_string(meeting.get("startTime")),
        ended_at: as_string(meeting.get("endTime")),
        metadata: build_sync_metadata(detail, &transcript_storage),
        transcript_storage,
        findings,
        artifacts: MeetingArtifactsPayload {
            canonical_json,
            canonical_markdown,
        },
        export_events,
    })
}

fn build_export_event(
    db: &Database,
    export_id: &str,
) -> Result<Option<MeetingExportPayload>, String> {
    let export = db
        .get_integration_export_by_id(export_id.to_string())
        .map_err(|error| error.to_string())?;

    let Some(export) = export else {
        return Ok(None);
    };

    let payload = export
        .get("payload")
        .cloned()
        .unwrap_or_else(|| serde_json::json!({}));

    Ok(Some(MeetingExportPayload {
        export_type: as_string(export.get("provider")).unwrap_or_else(|| "notion".to_string()),
        status: as_string(export.get("status")).unwrap_or_else(|| "success".to_string()),
        destination: as_string(payload.get("destinationSummary"))
            .or_else(|| as_string(payload.get("pageTitle"))),
        external_id: as_string(export.get("externalId")),
        created_at: as_string(export.get("createdAt"))
            .unwrap_or_else(|| chrono::Utc::now().to_rfc3339()),
        metadata: serde_json::json!({
            "desktopExportId": as_string(export.get("id")),
            "payload": payload,
        }),
    }))
}

async fn sync_meeting_outputs_impl(
    db: &Database,
    meeting_id: &str,
    export_events: Vec<MeetingExportPayload>,
) -> Result<(), String> {
    let base_url = require_backend_url()?;
    let access_token = load_access_token()?;
    let detail = db
        .get_meeting_detail(meeting_id.to_string())
        .map_err(|error| error.to_string())?;
    let remote_id = match remote_meeting_id(&detail) {
        Some(value) => value,
        None => sync_meeting_upsert_impl(db, meeting_id, None).await?,
    };
    let payload = build_outputs_request(&detail, export_events)?;
    let client = build_client()?;
    let response = client
        .post(format!(
            "{base_url}/v1/desktop/meetings/{remote_id}/outputs"
        ))
        .bearer_auth(access_token)
        .json(&payload)
        .send()
        .await
        .map_err(|error| format!("Failed to sync meeting outputs: {error}"))?;

    if !response.status().is_success() {
        let body = response
            .text()
            .await
            .unwrap_or_else(|_| "Unable to sync meeting outputs".to_string());
        return Err(body);
    }

    db.update_meeting_sync_state(
        meeting_id.to_string(),
        "synced".to_string(),
        Some(remote_id),
        None,
    )
    .map_err(|error| error.to_string())?;

    Ok(())
}

pub async fn process_sync_queue(db: &Database) -> Result<(), String> {
    if backend_base_url().is_none() {
        let error = "Desktop sync is blocked because NEXTSTOP_BACKEND_URL is not configured.";
        set_sync_error(db, error);
        return Err(error.to_string());
    }

    ensure_sync_authenticated(db).await.inspect_err(|error| {
        set_sync_error(db, error);
    })?;

    if let Some(user_id) = current_auth_user_id(db)? {
        reconcile_legacy_meeting_sync(db, &user_id)?;
    }

    let stale_before = (chrono::Utc::now()
        - chrono::Duration::minutes(STALE_PROCESSING_WINDOW_MINUTES))
    .to_rfc3339();
    let _ = db.revive_stale_processing_jobs(stale_before);

    let jobs = db
        .list_pending_sync_jobs(20)
        .map_err(|error| error.to_string())?;

    for job in jobs {
        let Some(id) = job.get("id").and_then(|value| value.as_i64()) else {
            continue;
        };
        let record_id = as_string(job.get("recordId")).unwrap_or_default();
        let operation = as_string(job.get("operation")).unwrap_or_default();
        let payload = job
            .get("payload")
            .cloned()
            .unwrap_or(serde_json::Value::Null);

        db.mark_sync_job_processing(id)
            .map_err(|error| error.to_string())?;

        let result = match operation.as_str() {
            "meeting_upsert" => {
                let source_type = as_string(payload.get("sourceType"));
                sync_meeting_upsert_impl(db, &record_id, source_type)
                    .await
                    .map(|_| ())
            }
            "meeting_status" => {
                let status = as_string(payload.get("status"));
                sync_meeting_status_impl(db, &record_id, status).await
            }
            "meeting_outputs" => sync_meeting_outputs_impl(db, &record_id, Vec::new()).await,
            "meeting_export" => {
                let export_id = as_string(payload.get("exportId"));
                if let Some(export_id) = export_id {
                    let export_event = build_export_event(db, &export_id)?;
                    sync_meeting_outputs_impl(db, &record_id, export_event.into_iter().collect())
                        .await
                } else {
                    Ok(())
                }
            }
            _ => Ok(()),
        };

        match result {
            Ok(_) => {
                db.mark_sync_job_completed(id)
                    .map_err(|error| error.to_string())?;
                clear_sync_error(db);
            }
            Err(error) => {
                let _ = db.update_meeting_sync_state(
                    record_id.clone(),
                    "error".to_string(),
                    None,
                    Some(error.clone()),
                );
                set_sync_error(db, &error);
                db.mark_sync_job_failed(id, error)
                    .map_err(|db_error| db_error.to_string())?;
            }
        }
    }

    Ok(())
}
