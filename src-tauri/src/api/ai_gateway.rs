use crate::auth::store;
use crate::db::Database;
use chrono::{DateTime, Duration, Utc};
use reqwest::header::{AUTHORIZATION, CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

pub const AI_GATEWAY_URL_SETTING: &str = "ai_gateway_url";
pub const AI_GATEWAY_DEVICE_ID_SETTING: &str = "ai_gateway_device_id";
const AI_GATEWAY_REFRESH_TOKEN_KEY: &str = "ai_gateway_refresh_token";

#[derive(Debug, Default)]
pub struct GatewaySessionState {
    pub access_token: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub struct GatewaySessionInfo {
    pub device_id: String,
    pub gateway_url: String,
    pub expires_at: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct GatewayPolicy {
    pub mode: String,
    pub provider: String,
    pub post_meeting_only: bool,
    pub allowed_chat_models: Vec<String>,
    pub allowed_embedding_models: Vec<String>,
    pub features: Vec<String>,
    pub cost_mode: String,
    pub regenerate_enabled: bool,
    #[serde(default)]
    pub gateway_status: Option<String>,
    #[serde(default)]
    pub memory_enabled: bool,
    #[serde(default)]
    pub embedding_model: Option<String>,
    #[serde(default)]
    pub memory_ui_surface: Option<String>,
    #[serde(default)]
    pub backfill_mode: Option<String>,
    #[serde(default)]
    pub allowed_regenerate_targets: Vec<String>,
    #[serde(default)]
    pub default_extraction_model: Option<String>,
    #[serde(default)]
    pub default_synthesis_model: Option<String>,
    #[serde(default)]
    pub escalation_model: Option<String>,
    #[serde(default)]
    pub partial_output_behavior: Option<String>,
    #[serde(default)]
    pub ui_capabilities: Option<serde_json::Value>,
    #[serde(default)]
    pub gateway_health: Option<String>,
    #[serde(default)]
    pub rollout_mode: Option<String>,
    #[serde(default)]
    pub capabilities: Option<serde_json::Value>,
    #[serde(default)]
    pub diagnostics_summary: Option<serde_json::Value>,
    #[serde(default)]
    pub rate_limit_policy: Option<serde_json::Value>,
    #[serde(default)]
    pub idempotency_enabled: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct GatewayAuthResponse {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: i64,
}

#[derive(Debug, Deserialize)]
pub struct GatewayAnalyzeResponse {
    pub job_id: String,
    pub status: String,
    pub stage: String,
    pub accepted_at: String,
    pub cache_hit: bool,
    #[serde(default)]
    pub correlation_id: Option<String>,
    #[serde(default)]
    pub idempotent_reuse: Option<bool>,
    #[serde(default)]
    pub accepted_policy_state: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
pub struct GatewayJobStatusResponse {
    pub job_id: String,
    pub meeting_id: String,
    pub status: String,
    #[serde(default)]
    pub overall_status: Option<String>,
    #[serde(default)]
    pub requested_target: Option<String>,
    pub stage: String,
    pub updated_at: String,
    pub accepted_at: String,
    pub cache_hit: bool,
    #[serde(default)]
    pub summary_status: Option<String>,
    #[serde(default)]
    pub tasks_status: Option<String>,
    #[serde(default)]
    pub draft_status: Option<String>,
    #[serde(default)]
    pub memory_status: Option<String>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    #[serde(default)]
    pub failed_stage: Option<String>,
    #[serde(default)]
    pub failed_target: Option<String>,
    #[serde(default)]
    pub partial_output_available: Option<bool>,
    pub extraction_model: Option<String>,
    pub synthesis_model: Option<String>,
    pub token_estimate: Option<u32>,
    pub extraction_token_estimate: Option<u32>,
    pub synthesis_token_estimate: Option<u32>,
    pub cost_estimate: Option<f64>,
    #[serde(default)]
    pub correlation_id: Option<String>,
    #[serde(default)]
    pub retryable: Option<bool>,
    #[serde(default)]
    pub user_message: Option<String>,
    #[serde(default)]
    pub gateway_health: Option<String>,
    #[serde(default)]
    pub rollout_mode: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiSectionSummary {
    pub index: i32,
    pub heading: String,
    pub summary: String,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiHighlight {
    pub text: String,
    pub label: String,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiDecision {
    pub text: String,
    pub confidence: f64,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiActionItem {
    pub description: String,
    pub assignee: Option<String>,
    #[serde(rename = "due_date")]
    pub due_date: Option<String>,
    pub confidence: f64,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiRisk {
    pub text: String,
    pub confidence: f64,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiFollowUp {
    pub text: String,
    pub confidence: f64,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiArtifactMeta {
    pub extraction_model: String,
    pub synthesis_model: String,
    pub prompt_version: String,
    pub cache_hit: bool,
    pub created_at: String,
    pub token_estimate: Option<u32>,
    pub extraction_token_estimate: Option<u32>,
    pub synthesis_token_estimate: Option<u32>,
    pub cost_estimate: Option<f64>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiTargetState {
    pub target: String,
    pub status: String,
    #[serde(rename = "artifactState")]
    pub artifact_state: String,
    #[serde(rename = "updatedAt")]
    pub updated_at: String,
    #[serde(rename = "errorCode")]
    pub error_code: Option<String>,
    #[serde(rename = "errorMessage")]
    pub error_message: Option<String>,
    #[serde(rename = "lastRegeneratedAt")]
    pub last_regenerated_at: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiFailureState {
    #[serde(rename = "failedStage")]
    pub failed_stage: Option<String>,
    #[serde(rename = "failedTarget")]
    pub failed_target: Option<String>,
    #[serde(rename = "errorCode")]
    pub error_code: Option<String>,
    #[serde(rename = "errorMessage")]
    pub error_message: Option<String>,
    #[serde(rename = "partialOutputAvailable")]
    pub partial_output_available: bool,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiCostSnapshot {
    #[serde(rename = "approximateTotalCost")]
    pub approximate_total_cost: f64,
    #[serde(rename = "cacheHit")]
    pub cache_hit: bool,
    #[serde(rename = "extractionModel")]
    pub extraction_model: Option<String>,
    #[serde(rename = "synthesisModel")]
    pub synthesis_model: Option<String>,
    #[serde(rename = "embeddingModel")]
    pub embedding_model: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiLastRun {
    #[serde(rename = "requestedTarget")]
    pub requested_target: String,
    #[serde(rename = "startedAt")]
    pub started_at: String,
    #[serde(rename = "completedAt")]
    pub completed_at: Option<String>,
    #[serde(rename = "updatedAt")]
    pub updated_at: String,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiRelatedMeeting {
    pub meeting_id: String,
    pub title: String,
    pub start_time: Option<String>,
    pub similarity_score: f64,
    pub match_reason: String,
    pub snippet_summary: String,
    #[serde(default)]
    pub snippet_decisions: Vec<String>,
    #[serde(default)]
    pub snippet_risks: Vec<String>,
    #[serde(default)]
    pub snippet_follow_ups: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiArtifactBundle {
    pub meeting_id: String,
    #[serde(default)]
    pub overall_status: Option<String>,
    #[serde(default)]
    pub requested_target: Option<String>,
    #[serde(default)]
    pub target_states: std::collections::HashMap<String, AiTargetState>,
    #[serde(default)]
    pub failure: Option<AiFailureState>,
    #[serde(default)]
    pub cost_snapshot: Option<AiCostSnapshot>,
    #[serde(default)]
    pub last_run: Option<AiLastRun>,
    #[serde(default)]
    pub gateway_health: Option<String>,
    #[serde(default)]
    pub rollout_mode: Option<String>,
    #[serde(default)]
    pub capabilities: Option<serde_json::Value>,
    #[serde(default)]
    pub diagnostics_summary: Option<serde_json::Value>,
    #[serde(default)]
    pub rate_limit_policy: Option<serde_json::Value>,
    #[serde(default)]
    pub idempotency_enabled: Option<bool>,
    #[serde(default)]
    pub diagnostics: Option<serde_json::Value>,
    pub summary_short: String,
    pub summary_full: String,
    pub executive_bullets: Vec<String>,
    pub section_summaries: Vec<AiSectionSummary>,
    pub highlights: Vec<AiHighlight>,
    pub decisions: Vec<AiDecision>,
    pub action_items: Vec<AiActionItem>,
    pub risks: Vec<AiRisk>,
    pub follow_ups: Vec<AiFollowUp>,
    pub email_draft: Option<AiEmailDraft>,
    pub memory_status: Option<String>,
    pub embedding_model: Option<String>,
    pub embedding_version: Option<String>,
    pub memory_last_updated_at: Option<String>,
    #[serde(default)]
    pub related_meetings: Vec<AiRelatedMeeting>,
    pub memory_context_used_count: Option<u32>,
    pub meta: AiArtifactMeta,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiEmailDraft {
    pub subject: String,
    pub body: String,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct AiRelatedMeetingsResponse {
    pub meeting_id: String,
    pub memory_status: Option<String>,
    pub embedding_model: Option<String>,
    pub embedding_version: Option<String>,
    pub memory_last_updated_at: Option<String>,
    #[serde(default)]
    pub related_meetings: Vec<AiRelatedMeeting>,
    pub memory_context_used_count: Option<u32>,
    #[serde(default)]
    pub gateway_health: Option<String>,
    #[serde(default)]
    pub rollout_mode: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GatewayErrorResponse {
    #[serde(default)]
    error_code: Option<String>,
    #[serde(default)]
    user_message: Option<String>,
    #[serde(default)]
    retryable: Option<bool>,
    #[serde(default)]
    failed_target: Option<String>,
    #[serde(default)]
    failed_stage: Option<String>,
    #[serde(default)]
    correlation_id: Option<String>,
    #[serde(default)]
    error: Option<String>,
}

#[derive(Debug, Serialize)]
struct RegisterRequest<'a> {
    device_id: &'a str,
    app_version: &'a str,
    platform: &'a str,
}

#[derive(Debug, Serialize)]
struct RefreshRequest<'a> {
    refresh_token: &'a str,
}

#[derive(Debug, Serialize)]
struct LinkedMeetingContext {
    meeting_id: String,
    title: String,
    start_time: Option<String>,
    similarity_score: f64,
    match_reason: String,
    snippet_summary: String,
    snippet_decisions: Vec<String>,
    snippet_risks: Vec<String>,
    snippet_follow_ups: Vec<String>,
}

#[derive(Debug, Serialize)]
struct AnalyzeMeetingRequest {
    meeting_id: String,
    title: String,
    tags: Vec<String>,
    participants: Vec<String>,
    start_time: Option<String>,
    end_time: Option<String>,
    transcript_text: String,
    transcript_hash: String,
    chunk_count: usize,
    speaker_count: usize,
    linked_meetings: Vec<LinkedMeetingContext>,
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .expect("Failed to build AI gateway client")
}

async fn gateway_error_message(response: reqwest::Response, context: &str) -> String {
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if let Ok(parsed) = serde_json::from_str::<GatewayErrorResponse>(&text) {
        let mut pieces = Vec::new();
        if let Some(message) = parsed.user_message.filter(|value| !value.trim().is_empty()) {
            pieces.push(message);
        } else if let Some(code) = parsed.error_code.clone() {
            pieces.push(code.replace('_', " "));
        } else if let Some(error) = parsed.error.filter(|value| !value.trim().is_empty()) {
            pieces.push(error);
        }

        if let Some(target) = parsed
            .failed_target
            .filter(|value| !value.trim().is_empty())
        {
            pieces.push(format!("Target: {target}"));
        }
        if let Some(stage) = parsed.failed_stage.filter(|value| !value.trim().is_empty()) {
            pieces.push(format!("Stage: {stage}"));
        }
        if let Some(correlation) = parsed
            .correlation_id
            .filter(|value| !value.trim().is_empty())
        {
            pieces.push(format!("Ref: {correlation}"));
        }
        if let Some(retryable) = parsed.retryable {
            pieces.push(if retryable {
                "Retry later.".to_string()
            } else {
                "No retry suggested.".to_string()
            });
        }

        let detail = pieces
            .into_iter()
            .filter(|value| !value.trim().is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        if !detail.is_empty() {
            return format!("{context}: {detail}");
        }
    }

    if !text.trim().is_empty() {
        return format!("{context}: {}", text.trim());
    }

    format!("{context} ({status})")
}

pub fn gateway_url(db: &Database) -> String {
    db.get_setting(AI_GATEWAY_URL_SETTING.to_string())
        .ok()
        .flatten()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:8787".to_string())
}

fn device_id(db: &Database) -> Result<String, String> {
    if let Some(existing) = db
        .get_setting(AI_GATEWAY_DEVICE_ID_SETTING.to_string())
        .map_err(|e| e.to_string())?
        .filter(|value| !value.trim().is_empty())
    {
        return Ok(existing);
    }

    let generated = Uuid::new_v4().to_string();
    db.set_setting(AI_GATEWAY_DEVICE_ID_SETTING.to_string(), generated.clone())
        .map_err(|e| e.to_string())?;
    Ok(generated)
}

fn session_is_valid(session: &GatewaySessionState) -> bool {
    match (&session.access_token, session.expires_at) {
        (Some(token), Some(expires_at)) if !token.trim().is_empty() => {
            expires_at > Utc::now() + Duration::seconds(30)
        }
        _ => false,
    }
}

fn store_session(session_state: &mut GatewaySessionState, response: &GatewayAuthResponse) {
    session_state.access_token = Some(response.access_token.clone());
    session_state.expires_at = Some(Utc::now() + Duration::seconds(response.expires_in.max(60)));
}

pub async fn register_device_session(
    db: &Database,
    session_state: &std::sync::Mutex<GatewaySessionState>,
) -> Result<GatewaySessionInfo, String> {
    let gateway = gateway_url(db);
    let device_id = device_id(db)?;
    let response = client()
        .post(format!("{gateway}/v1/device/register"))
        .header(CONTENT_TYPE, "application/json")
        .json(&RegisterRequest {
            device_id: &device_id,
            app_version: env!("CARGO_PKG_VERSION"),
            platform: std::env::consts::OS,
        })
        .send()
        .await
        .map_err(|e| format!("Failed to register AI device session: {e}"))?;

    if !response.status().is_success() {
        return Err(gateway_error_message(response, "AI gateway registration failed").await);
    }

    let auth = response
        .json::<GatewayAuthResponse>()
        .await
        .map_err(|e| format!("Failed to parse AI gateway registration response: {e}"))?;

    if let Some(refresh_token) = auth.refresh_token.as_deref() {
        store::save_secret(AI_GATEWAY_REFRESH_TOKEN_KEY, refresh_token)?;
    }

    let mut session = session_state.lock().map_err(|e| e.to_string())?;
    store_session(&mut session, &auth);

    Ok(GatewaySessionInfo {
        device_id,
        gateway_url: gateway,
        expires_at: session.expires_at.map(|value| value.to_rfc3339()),
    })
}

pub async fn refresh_device_session(
    db: &Database,
    session_state: &std::sync::Mutex<GatewaySessionState>,
) -> Result<GatewaySessionInfo, String> {
    let gateway = gateway_url(db);
    let device_id = device_id(db)?;
    let refresh_token = match store::load_secret(AI_GATEWAY_REFRESH_TOKEN_KEY) {
        Ok(token) => token,
        Err(_) => return register_device_session(db, session_state).await,
    };

    let response = client()
        .post(format!("{gateway}/v1/device/refresh"))
        .header(CONTENT_TYPE, "application/json")
        .json(&RefreshRequest {
            refresh_token: &refresh_token,
        })
        .send()
        .await
        .map_err(|e| format!("Failed to refresh AI device session: {e}"))?;

    if response.status().as_u16() == 401 {
        let _ = store::delete_secret(AI_GATEWAY_REFRESH_TOKEN_KEY);
        return register_device_session(db, session_state).await;
    }

    if !response.status().is_success() {
        return Err(gateway_error_message(response, "AI gateway refresh failed").await);
    }

    let auth = response
        .json::<GatewayAuthResponse>()
        .await
        .map_err(|e| format!("Failed to parse AI gateway refresh response: {e}"))?;

    if let Some(rotated) = auth.refresh_token.as_deref() {
        store::save_secret(AI_GATEWAY_REFRESH_TOKEN_KEY, rotated)?;
    }

    let mut session = session_state.lock().map_err(|e| e.to_string())?;
    store_session(&mut session, &auth);

    Ok(GatewaySessionInfo {
        device_id,
        gateway_url: gateway,
        expires_at: session.expires_at.map(|value| value.to_rfc3339()),
    })
}

pub async fn ensure_access_token(
    db: &Database,
    session_state: &std::sync::Mutex<GatewaySessionState>,
) -> Result<String, String> {
    {
        let session = session_state.lock().map_err(|e| e.to_string())?;
        if session_is_valid(&session) {
            if let Some(token) = session.access_token.clone() {
                return Ok(token);
            }
        }
    }

    refresh_device_session(db, session_state).await?;
    let session = session_state.lock().map_err(|e| e.to_string())?;
    session
        .access_token
        .clone()
        .ok_or_else(|| "AI gateway session is not available".to_string())
}

pub async fn fetch_policy(
    db: &Database,
    session_state: &std::sync::Mutex<GatewaySessionState>,
) -> Result<GatewayPolicy, String> {
    let gateway = gateway_url(db);
    let token = ensure_access_token(db, session_state).await?;
    let response = client()
        .get(format!("{gateway}/v1/ai/policy"))
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .send()
        .await
        .map_err(|e| format!("Failed to fetch AI gateway policy: {e}"))?;

    if !response.status().is_success() {
        return Err(gateway_error_message(response, "Failed to load AI gateway policy").await);
    }

    response
        .json::<GatewayPolicy>()
        .await
        .map_err(|e| format!("Failed to parse AI gateway policy: {e}"))
}

fn collect_transcript_text(detail: &serde_json::Value) -> String {
    let participants = detail["participants"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|entry| {
            let participant_id = entry["id"].as_str()?.to_string();
            let label = entry["label"]
                .as_str()
                .or_else(|| entry["displayName"].as_str())
                .or_else(|| entry["defaultLabel"].as_str())
                .unwrap_or("Speaker")
                .to_string();
            Some((participant_id, label))
        })
        .collect::<std::collections::HashMap<_, _>>();

    detail["transcriptChunks"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|chunk| {
            let content = chunk["content"].as_str()?.trim().to_string();
            if content.is_empty() {
                return None;
            }

            let speaker = chunk["participantId"]
                .as_str()
                .and_then(|id| participants.get(id))
                .cloned()
                .or_else(|| chunk["speakerId"].as_str().map(|value| value.to_string()))
                .unwrap_or_else(|| "Speaker".to_string());

            Some(format!("{speaker}: {content}"))
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub async fn queue_meeting_analysis(
    db: &Database,
    session_state: &std::sync::Mutex<GatewaySessionState>,
    meeting_id: &str,
) -> Result<GatewayAnalyzeResponse, String> {
    let detail = db
        .get_meeting_detail(meeting_id.to_string())
        .map_err(|e| e.to_string())?;
    let meeting = &detail["meeting"];
    let transcript_text = collect_transcript_text(&detail);
    if transcript_text.trim().is_empty() {
        return Err("No transcript is available for AI analysis yet.".to_string());
    }

    let mut hasher = Sha256::new();
    hasher.update(transcript_text.as_bytes());
    let transcript_hash = format!("{:x}", hasher.finalize());

    let linked_meetings = detail["linkedMeetings"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|linked| {
            let linked_id = linked["id"].as_str()?.to_string();
            let linked_detail = db.get_meeting_detail(linked_id.clone()).ok()?;
            Some(LinkedMeetingContext {
                meeting_id: linked_id,
                title: linked["title"]
                    .as_str()
                    .unwrap_or("Linked Meeting")
                    .to_string(),
                start_time: linked["startTime"].as_str().map(|item| item.to_string()),
                similarity_score: 1.0,
                match_reason: "Explicitly linked before recording".to_string(),
                snippet_summary: linked_detail["synthesis"]["summaryShort"]
                    .as_str()
                    .or_else(|| linked_detail["meeting"]["summary"].as_str())
                    .unwrap_or_default()
                    .to_string(),
                snippet_decisions: linked_detail["decisions"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
                    .into_iter()
                    .filter_map(|item| item["content"].as_str().map(|value| value.to_string()))
                    .take(3)
                    .collect(),
                snippet_risks: linked_detail["risks"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
                    .into_iter()
                    .filter_map(|item| item["content"].as_str().map(|value| value.to_string()))
                    .take(3)
                    .collect(),
                snippet_follow_ups: linked_detail["followUps"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
                    .into_iter()
                    .filter_map(|item| item["content"].as_str().map(|value| value.to_string()))
                    .take(3)
                    .collect(),
            })
        })
        .collect();

    let request = AnalyzeMeetingRequest {
        meeting_id: meeting_id.to_string(),
        title: meeting["title"].as_str().unwrap_or("Meeting").to_string(),
        tags: meeting["tags"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|value| value.as_str().map(|item| item.to_string()))
            .collect(),
        participants: detail["participants"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|value| {
                value["label"]
                    .as_str()
                    .or_else(|| value["defaultLabel"].as_str())
                    .map(|item| item.to_string())
            })
            .collect(),
        start_time: meeting["startTime"].as_str().map(|item| item.to_string()),
        end_time: meeting["endTime"].as_str().map(|item| item.to_string()),
        transcript_text,
        transcript_hash,
        chunk_count: detail["transcriptChunks"]
            .as_array()
            .map(|items| items.len())
            .unwrap_or(0),
        speaker_count: detail["participants"]
            .as_array()
            .map(|items| items.len())
            .unwrap_or(0),
        linked_meetings,
    };

    let token = ensure_access_token(db, session_state).await?;
    let gateway = gateway_url(db);
    let response = client()
        .post(format!("{gateway}/v1/meetings/analyze"))
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header(CONTENT_TYPE, "application/json")
        .json(&request)
        .send()
        .await
        .map_err(|e| format!("Failed to queue post-meeting AI analysis: {e}"))?;

    if !response.status().is_success() {
        return Err(
            gateway_error_message(response, "Failed to queue post-meeting AI analysis").await,
        );
    }

    response
        .json::<GatewayAnalyzeResponse>()
        .await
        .map_err(|e| format!("Failed to parse AI analysis queue response: {e}"))
}

pub async fn fetch_job_status(
    db: &Database,
    session_state: &std::sync::Mutex<GatewaySessionState>,
    job_id: &str,
) -> Result<GatewayJobStatusResponse, String> {
    let token = ensure_access_token(db, session_state).await?;
    let gateway = gateway_url(db);
    let response = client()
        .get(format!("{gateway}/v1/meetings/analyze/{job_id}"))
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .send()
        .await
        .map_err(|e| format!("Failed to fetch AI job status: {e}"))?;

    if !response.status().is_success() {
        return Err(gateway_error_message(response, "Failed to fetch AI job status").await);
    }

    response
        .json::<GatewayJobStatusResponse>()
        .await
        .map_err(|e| format!("Failed to parse AI job status: {e}"))
}

pub async fn fetch_ai_artifacts(
    db: &Database,
    session_state: &std::sync::Mutex<GatewaySessionState>,
    meeting_id: &str,
) -> Result<AiArtifactBundle, String> {
    let token = ensure_access_token(db, session_state).await?;
    let gateway = gateway_url(db);
    let response = client()
        .get(format!("{gateway}/v1/meetings/{meeting_id}/artifacts"))
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .send()
        .await
        .map_err(|e| format!("Failed to fetch AI artifacts: {e}"))?;

    if !response.status().is_success() {
        return Err(gateway_error_message(response, "Failed to fetch AI artifacts").await);
    }

    response
        .json::<AiArtifactBundle>()
        .await
        .map_err(|e| format!("Failed to parse AI artifacts: {e}"))
}

pub async fn regenerate_ai_artifacts(
    db: &Database,
    session_state: &std::sync::Mutex<GatewaySessionState>,
    meeting_id: &str,
    target: &str,
) -> Result<GatewayAnalyzeResponse, String> {
    let token = ensure_access_token(db, session_state).await?;
    let gateway = gateway_url(db);
    let response = client()
        .post(format!("{gateway}/v1/meetings/{meeting_id}/regenerate"))
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header(CONTENT_TYPE, "application/json")
        .json(&serde_json::json!({ "target": target }))
        .send()
        .await
        .map_err(|e| format!("Failed to regenerate AI artifacts: {e}"))?;

    if !response.status().is_success() {
        return Err(gateway_error_message(response, "Failed to regenerate AI artifacts").await);
    }

    response
        .json::<GatewayAnalyzeResponse>()
        .await
        .map_err(|e| format!("Failed to parse regenerate response: {e}"))
}

pub async fn fetch_ai_email_draft(
    db: &Database,
    session_state: &std::sync::Mutex<GatewaySessionState>,
    meeting_id: &str,
) -> Result<serde_json::Value, String> {
    let token = ensure_access_token(db, session_state).await?;
    let gateway = gateway_url(db);
    let response = client()
        .post(format!("{gateway}/v1/meetings/{meeting_id}/email-draft"))
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header(CONTENT_TYPE, "application/json")
        .json(&serde_json::json!({}))
        .send()
        .await
        .map_err(|e| format!("Failed to fetch AI email draft: {e}"))?;

    if !response.status().is_success() {
        return Err(gateway_error_message(response, "Failed to fetch AI email draft").await);
    }

    response
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Failed to parse AI email draft: {e}"))
}

pub async fn rebuild_meeting_memory(
    db: &Database,
    session_state: &std::sync::Mutex<GatewaySessionState>,
    meeting_id: &str,
) -> Result<AiRelatedMeetingsResponse, String> {
    let token = ensure_access_token(db, session_state).await?;
    let gateway = gateway_url(db);
    let response = client()
        .post(format!("{gateway}/v1/meetings/{meeting_id}/embed"))
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header(CONTENT_TYPE, "application/json")
        .json(&serde_json::json!({}))
        .send()
        .await
        .map_err(|e| format!("Failed to rebuild meeting memory: {e}"))?;

    if !response.status().is_success() {
        return Err(gateway_error_message(response, "Failed to rebuild meeting memory").await);
    }

    response
        .json::<AiRelatedMeetingsResponse>()
        .await
        .map_err(|e| format!("Failed to parse rebuild memory response: {e}"))
}

pub async fn fetch_related_meetings(
    db: &Database,
    session_state: &std::sync::Mutex<GatewaySessionState>,
    meeting_id: &str,
) -> Result<AiRelatedMeetingsResponse, String> {
    let token = ensure_access_token(db, session_state).await?;
    let gateway = gateway_url(db);
    let response = client()
        .get(format!("{gateway}/v1/meetings/{meeting_id}/related"))
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .send()
        .await
        .map_err(|e| format!("Failed to fetch related meetings: {e}"))?;

    if !response.status().is_success() {
        return Err(gateway_error_message(response, "Failed to fetch related meetings").await);
    }

    response
        .json::<AiRelatedMeetingsResponse>()
        .await
        .map_err(|e| format!("Failed to parse related meetings response: {e}"))
}

#[cfg(test)]
mod tests {
    use super::{queue_meeting_analysis, GatewaySessionState};
    use crate::db::Database;
    use std::path::PathBuf;
    use std::sync::Mutex;

    fn test_db_path() -> PathBuf {
        std::env::temp_dir().join(format!(
            "nextstop-ai-gateway-test-{}.sqlite",
            uuid::Uuid::new_v4()
        ))
    }

    #[tokio::test]
    async fn queue_meeting_analysis_rejects_empty_transcripts_before_network() {
        let db = Database::from_path(test_db_path()).expect("db should initialize");
        db.create_meeting("meeting-empty".to_string(), "Silent Meeting".to_string())
            .expect("meeting should be created");
        db.end_meeting("meeting-empty".to_string())
            .expect("meeting should complete");

        let session = Mutex::new(GatewaySessionState::default());
        let error = queue_meeting_analysis(&db, &session, "meeting-empty")
            .await
            .expect_err("empty transcript should be rejected");

        assert!(error.contains("No transcript is available for AI analysis yet."));
    }
}
