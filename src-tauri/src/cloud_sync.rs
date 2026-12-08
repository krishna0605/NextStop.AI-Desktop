//! Two-way meeting sync between this PC and the shared web Library.
//!
//! Pull (cloud -> desktop): reads `web_meetings` and their findings straight
//! from Supabase with the signed-in user's session (RLS limits rows to that
//! user), and keeps a local copy of each meeting so it opens in the full
//! review screen and works offline. It does not need the Railway backend.
//!
//! Push (desktop -> cloud): handled by `workspace_sync`'s queue through the
//! Railway backend. A meeting with queued, not-yet-uploaded changes is never
//! overwritten by a pull; otherwise the newer cloud version wins.

use crate::db::Database;
use reqwest::StatusCode;
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};

static SYNC_RUNNING: AtomicBool = AtomicBool::new(false);
const LAST_PULL_AT_KEY: &str = "cloud_sync_last_pull_at";
const LAST_PULL_ERROR_KEY: &str = "cloud_sync_last_pull_error";
const WORKSPACE_SYNC_LAST_ERROR_KEY: &str = "workspace_sync_last_error";
const PAGE_SIZE: usize = 200;
pub const SYNC_INTERVAL_SECS: u64 = 300;

const MEETING_COLUMNS: &str = "id,title,source_type,status,tags,started_at,ended_at,created_at,updated_at,origin_platform,external_local_id,transcript_storage,meeting_findings(summary_short,summary_full,executive_bullets_json,decisions_json,action_items_json,risks_json,follow_ups_json,email_draft,source_model,updated_at),meeting_artifacts(artifact_type,payload_json,updated_at)";

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullOutcome {
    pub imported: usize,
    pub updated: usize,
    pub removed: usize,
    pub skipped_pending: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudSyncStatus {
    pub signed_in: bool,
    pub running: bool,
    pub last_pull_at: Option<String>,
    pub last_pull_error: Option<String>,
    pub pending_uploads: i64,
    pub failed_uploads: i64,
    pub last_upload_error: Option<String>,
}

/// Findings normalized from either `meeting_findings` or the canonical artifact.
#[derive(Debug, Default)]
struct Findings {
    summary_short: Option<String>,
    summary_full: Option<String>,
    executive_bullets: Vec<String>,
    decisions: Vec<String>,
    action_items: Vec<String>,
    risks: Vec<String>,
    follow_ups: Vec<String>,
    email_draft: Option<String>,
    source_model: Option<String>,
}

impl Findings {
    fn is_empty(&self) -> bool {
        self.summary_short.is_none()
            && self.summary_full.is_none()
            && self.executive_bullets.is_empty()
            && self.decisions.is_empty()
            && self.action_items.is_empty()
            && self.risks.is_empty()
            && self.follow_ups.is_empty()
            && self.email_draft.is_none()
    }
}

fn text(value: Option<&serde_json::Value>) -> Option<String> {
    value
        .and_then(|item| item.as_str())
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
}

/// Lists are stored as string arrays; tolerate objects with a text-like field.
fn text_list(value: Option<&serde_json::Value>) -> Vec<String> {
    let Some(items) = value.and_then(|item| item.as_array()) else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| match item {
            serde_json::Value::String(value) => Some(value.trim().to_string()),
            serde_json::Value::Object(map) => ["text", "description", "task", "title", "content"]
                .iter()
                .find_map(|key| map.get(*key).and_then(|v| v.as_str()))
                .map(|value| value.trim().to_string()),
            _ => None,
        })
        .filter(|item| !item.is_empty())
        .collect()
}

/// PostgREST returns a one-to-one embed as an object, others as arrays.
fn first_embedded(value: Option<&serde_json::Value>) -> Option<&serde_json::Value> {
    match value? {
        serde_json::Value::Array(items) => items.first(),
        serde_json::Value::Null => None,
        other => Some(other),
    }
}

fn canonical_artifact(meeting: &serde_json::Value) -> Option<&serde_json::Value> {
    meeting
        .get("meeting_artifacts")
        .and_then(|value| value.as_array())?
        .iter()
        .find(|item| item.get("artifact_type").and_then(|v| v.as_str()) == Some("canonical_json"))
}

fn normalize_findings(meeting: &serde_json::Value) -> Findings {
    let row = first_embedded(meeting.get("meeting_findings"));
    let canonical = canonical_artifact(meeting).and_then(|item| item.get("payload_json"));
    let pick_text = |row_key: &str, canonical_key: &str| {
        text(row.and_then(|r| r.get(row_key))).or_else(|| text(canonical.and_then(|c| c.get(canonical_key))))
    };
    let pick_list = |row_key: &str, canonical_key: &str| {
        let from_row = text_list(row.and_then(|r| r.get(row_key)));
        if from_row.is_empty() {
            text_list(canonical.and_then(|c| c.get(canonical_key)))
        } else {
            from_row
        }
    };
    Findings {
        summary_short: pick_text("summary_short", "summaryShort"),
        summary_full: pick_text("summary_full", "summaryFull"),
        executive_bullets: pick_list("executive_bullets_json", "executiveBullets"),
        decisions: pick_list("decisions_json", "decisions"),
        action_items: pick_list("action_items_json", "actionItems"),
        risks: pick_list("risks_json", "risks"),
        follow_ups: pick_list("follow_ups_json", "followUps"),
        email_draft: pick_text("email_draft", "emailDraft"),
        source_model: pick_text("source_model", "sourceModel"),
    }
}

/// The newest timestamp across the meeting row and its findings/artifacts.
fn remote_version(meeting: &serde_json::Value) -> String {
    let mut versions = vec![text(meeting.get("updated_at"))];
    versions.push(text(first_embedded(meeting.get("meeting_findings")).and_then(|f| f.get("updated_at"))));
    versions.push(text(canonical_artifact(meeting).and_then(|a| a.get("updated_at"))));
    versions
        .into_iter()
        .flatten()
        .filter_map(|value| chrono::DateTime::parse_from_rfc3339(&value).ok())
        .max()
        .map(|value| value.with_timezone(&chrono::Utc).to_rfc3339())
        .unwrap_or_default()
}

/// Splits "Subject: X\n\nbody" drafts into the local subject/body fields.
fn split_email(title: &str, draft: Option<&str>) -> (Option<String>, Option<String>) {
    let Some(draft) = draft else {
        return (None, None);
    };
    if let Some(rest) = draft.strip_prefix("Subject:") {
        let (subject, body) = rest.split_once('\n').unwrap_or((rest, ""));
        return (
            Some(subject.trim().to_string()),
            Some(body.trim().to_string()),
        );
    }
    (Some(format!("{title} recap")), Some(draft.to_string()))
}

/// Maps the web status vocabulary onto the desktop list's AI state.
fn local_ai_status(remote_status: &str, has_findings: bool) -> &'static str {
    match remote_status {
        "ready" if has_findings => "completed",
        "partial_success" => "partial_failure",
        "queued" | "transcribing" | "analyzing" | "finalizing_upload" | "processing" => "processing",
        "failed" | "canceled" | "cancel_requested" => "failed",
        _ if has_findings => "completed",
        _ => "not_started",
    }
}

fn has_pending_jobs(conn: &rusqlite::Connection, meeting_id: &str) -> rusqlite::Result<bool> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_queue
         WHERE record_id = ?1 AND state IN ('pending', 'processing', 'failed')",
        params![meeting_id],
        |row| row.get(0),
    )?;
    Ok(count > 0)
}

enum ApplyResult {
    Imported,
    Updated,
    Unchanged,
    SkippedPending,
}

fn apply_remote_meeting(
    db: &Database,
    user_id: &str,
    meeting: &serde_json::Value,
) -> Result<ApplyResult, String> {
    let remote_id = text(meeting.get("id")).ok_or("Cloud meeting is missing its id.")?;
    let origin_platform = text(meeting.get("origin_platform")).unwrap_or_else(|| "web".into());
    let external_local_id = text(meeting.get("external_local_id"))
        .filter(|_| origin_platform == "desktop");
    let version = remote_version(meeting);

    let mut conn = db.conn.lock().unwrap();
    let tombstoned: bool = conn
        .query_row(
            "SELECT 1 FROM cloud_tombstones WHERE remote_meeting_id = ?1",
            params![remote_id],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or(false);
    if tombstoned {
        return Ok(ApplyResult::Unchanged);
    }

    // Prefer the explicit link; fall back to the desktop id this PC uploaded.
    let local: Option<(String, String, Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT id, origin, remote_meeting_id, remote_updated_at FROM meetings
             WHERE remote_meeting_id = ?1 OR id = ?1 OR (?2 IS NOT NULL AND id = ?2)
             ORDER BY CASE WHEN remote_meeting_id = ?1 THEN 0 ELSE 1 END
             LIMIT 1",
            params![remote_id, external_local_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    if let Some((local_id, origin, linked_remote, _)) = &local {
        if origin != "cloud" {
            // Recorded on this PC: the local copy is the source of truth.
            if linked_remote.is_none() {
                conn.execute(
                    "UPDATE meetings SET remote_meeting_id = ?2, sync_state = 'synced' WHERE id = ?1",
                    params![local_id, remote_id],
                )
                .map_err(|e| e.to_string())?;
            }
            return Ok(ApplyResult::Unchanged);
        }
        if has_pending_jobs(&conn, local_id).map_err(|e| e.to_string())? {
            return Ok(ApplyResult::SkippedPending);
        }
    }
    if let Some((_, _, _, Some(local_version))) = &local {
        if !version.is_empty() && local_version.as_str() >= version.as_str() {
            return Ok(ApplyResult::Unchanged);
        }
    }

    let local_id = local
        .as_ref()
        .map(|(id, ..)| id.clone())
        .unwrap_or_else(|| remote_id.clone());
    let title = text(meeting.get("title")).unwrap_or_else(|| "Untitled meeting".into());
    let remote_status = text(meeting.get("status")).unwrap_or_else(|| "draft".into());
    let findings = normalize_findings(meeting);
    let has_findings = !findings.is_empty();
    let ai_status = local_ai_status(&remote_status, has_findings);
    let local_status = if ai_status == "completed" || ai_status == "partial_failure" {
        "completed".to_string()
    } else {
        remote_status.clone()
    };
    let created_at = text(meeting.get("created_at")).unwrap_or_else(|| chrono::Utc::now().to_rfc3339());
    let start_time = text(meeting.get("started_at")).unwrap_or_else(|| created_at.clone());
    let tags = meeting
        .get("tags")
        .filter(|value| value.is_array())
        .map(|value| value.to_string())
        .unwrap_or_else(|| "[]".into());
    let now = chrono::Utc::now().to_rfc3339();
    let summary = findings.summary_short.clone().or_else(|| findings.summary_full.clone());

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO meetings (
            id, title, start_time, end_time, status, summary, tags_json, source_type, owner_user_id,
            remote_meeting_id, sync_state, last_synced_at, last_sync_error, created_at, updated_at,
            origin, remote_updated_at, remote_transcript_storage
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'synced', ?11, NULL, ?12, ?11, 'cloud', ?13, ?14)
         ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            start_time = excluded.start_time,
            end_time = excluded.end_time,
            status = excluded.status,
            summary = excluded.summary,
            tags_json = excluded.tags_json,
            source_type = excluded.source_type,
            owner_user_id = excluded.owner_user_id,
            remote_meeting_id = excluded.remote_meeting_id,
            sync_state = 'synced',
            last_synced_at = excluded.last_synced_at,
            last_sync_error = NULL,
            updated_at = excluded.updated_at,
            origin = 'cloud',
            remote_updated_at = excluded.remote_updated_at,
            remote_transcript_storage = excluded.remote_transcript_storage",
        params![
            local_id,
            title,
            start_time,
            text(meeting.get("ended_at")),
            local_status,
            summary,
            tags,
            text(meeting.get("source_type")).unwrap_or_else(|| "browser_tab".into()),
            user_id,
            remote_id,
            now,
            created_at,
            version,
            text(meeting.get("transcript_storage")),
        ],
    )
    .map_err(|e| e.to_string())?;

    // Action items: the web stores plain text, so keep each item's local
    // status (done/pending) when the same text comes back from the cloud.
    let mut previous_status = std::collections::HashMap::new();
    {
        let mut stmt = tx
            .prepare("SELECT description, status, assignee, due_date FROM action_items WHERE meeting_id = ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![local_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    (
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, Option<String>>(3)?,
                    ),
                ))
            })
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            previous_status.insert(row.0, row.1);
        }
    }
    tx.execute("DELETE FROM action_items WHERE meeting_id = ?1", params![local_id])
        .map_err(|e| e.to_string())?;
    for description in &findings.action_items {
        let (status, assignee, due_date) = previous_status
            .get(description)
            .cloned()
            .unwrap_or_else(|| ("pending".into(), None, None));
        tx.execute(
            "INSERT INTO action_items (id, meeting_id, description, assignee, due_date, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
            params![uuid::Uuid::new_v4().to_string(), local_id, description, assignee, due_date, status, now],
        )
        .map_err(|e| e.to_string())?;
    }

    for (table, items) in [
        ("meeting_decisions", &findings.decisions),
        ("meeting_risks", &findings.risks),
        ("meeting_follow_ups", &findings.follow_ups),
    ] {
        tx.execute(&format!("DELETE FROM {table} WHERE meeting_id = ?1"), params![local_id])
            .map_err(|e| e.to_string())?;
        for content in items {
            tx.execute(
                &format!(
                    "INSERT INTO {table} (id, meeting_id, content, confidence, created_at) VALUES (?1, ?2, ?3, 1.0, ?4)"
                ),
                params![uuid::Uuid::new_v4().to_string(), local_id, content, now],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    if has_findings {
        let (email_subject, email_body) = split_email(&title, findings.email_draft.as_deref());
        let short = findings
            .summary_short
            .clone()
            .or_else(|| findings.summary_full.clone())
            .unwrap_or_default();
        let full = findings.summary_full.clone().unwrap_or_else(|| short.clone());
        tx.execute(
            "INSERT INTO meeting_synthesis (
                meeting_id, summary_short, summary_full, executive_bullets_json, email_subject, email_body,
                synthesis_model, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(meeting_id) DO UPDATE SET
                summary_short = excluded.summary_short,
                summary_full = excluded.summary_full,
                executive_bullets_json = excluded.executive_bullets_json,
                email_subject = excluded.email_subject,
                email_body = excluded.email_body,
                synthesis_model = excluded.synthesis_model,
                created_at = excluded.created_at",
            params![
                local_id,
                short,
                full,
                serde_json::to_string(&findings.executive_bullets).unwrap_or_else(|_| "[]".into()),
                email_subject,
                email_body,
                findings.source_model,
                now,
            ],
        )
        .map_err(|e| e.to_string())?;

        for target in ["summary", "action_items", "email_draft"] {
            tx.execute(
                "INSERT INTO meeting_ai_targets (id, meeting_id, target, status, artifact_state, updated_at)
                 VALUES (?1, ?2, ?3, 'completed', 'ready', ?4)
                 ON CONFLICT(meeting_id, target) DO UPDATE SET
                    status = 'completed', artifact_state = 'ready', updated_at = excluded.updated_at,
                    error_code = NULL, error_message = NULL",
                params![uuid::Uuid::new_v4().to_string(), local_id, target, now],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    tx.execute(
        "INSERT INTO meeting_ai_state (meeting_id, overall_status, model_synthesis, user_message, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(meeting_id) DO UPDATE SET
            overall_status = excluded.overall_status,
            model_synthesis = excluded.model_synthesis,
            user_message = excluded.user_message,
            updated_at = excluded.updated_at",
        params![
            local_id,
            ai_status,
            findings.source_model,
            "Synced from your NextStop web Library.",
            now
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;

    Ok(if local.is_some() {
        ApplyResult::Updated
    } else {
        ApplyResult::Imported
    })
}

async fn fetch_page(
    token: &str,
    user_id: &str,
    offset: usize,
) -> Result<Result<Vec<serde_json::Value>, StatusCode>, String> {
    let base = crate::auth::supabase::supabase_url()
        .ok_or("Supabase URL is not configured. Set NEXTSTOP_SUPABASE_URL.")?;
    let anon = crate::auth::supabase::supabase_anon_key()
        .ok_or("Supabase anon key is not configured. Set NEXTSTOP_SUPABASE_ANON_KEY.")?;
    let client = reqwest::Client::builder()
        .user_agent("NextStop-AI-Desktop")
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .get(format!("{base}/rest/v1/web_meetings"))
        .query(&[
            ("select", MEETING_COLUMNS.to_string()),
            ("user_id", format!("eq.{user_id}")),
            ("meeting_artifacts.artifact_type", "eq.canonical_json".to_string()),
            ("order", "created_at.desc,id.desc".to_string()),
            ("limit", PAGE_SIZE.to_string()),
            ("offset", offset.to_string()),
        ])
        .header("apikey", anon)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "Could not reach your cloud Library. Check your connection.".to_string())?;
    let status = response.status();
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        return Ok(Err(status));
    }
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(format!("Cloud Library request failed ({status}): {body}"));
    }
    response
        .json::<Vec<serde_json::Value>>()
        .await
        .map(Ok)
        .map_err(|e| format!("Could not read the cloud Library response: {e}"))
}

async fn fetch_all_remote_meetings(db: &Database, user_id: &str) -> Result<Vec<serde_json::Value>, String> {
    const SIGN_IN_AGAIN: &str = "Sign in again with Google to sync your meetings.";
    // No saved session (e.g. first run after an upgrade, or a cleared
    // credential store) means the user has to sign in once more.
    let mut token = match crate::workspace_sync::load_access_token() {
        Ok(token) => token,
        Err(_) => {
            crate::auth::supabase::refresh_auth_session(db)
                .await
                .map_err(|_| SIGN_IN_AGAIN.to_string())?;
            crate::workspace_sync::load_access_token().map_err(|_| SIGN_IN_AGAIN.to_string())?
        }
    };
    let mut refreshed = false;
    let mut rows = Vec::new();
    let mut offset = 0;
    loop {
        match fetch_page(&token, user_id, offset).await? {
            Ok(page) => {
                let count = page.len();
                rows.extend(page);
                if count < PAGE_SIZE {
                    return Ok(rows);
                }
                offset += count;
            }
            Err(_) if !refreshed => {
                refreshed = true;
                crate::auth::supabase::refresh_auth_session(db)
                    .await
                    .map_err(|_| SIGN_IN_AGAIN.to_string())?;
                token = crate::workspace_sync::load_access_token().map_err(|_| SIGN_IN_AGAIN.to_string())?;
            }
            Err(_) => return Err(SIGN_IN_AGAIN.into()),
        }
    }
}

fn current_user_id(db: &Database) -> Option<String> {
    db.get_setting("auth_user_id".into())
        .ok()
        .flatten()
        .filter(|value| !value.trim().is_empty())
}

/// Copies the signed-in user's cloud meetings into the local database.
pub async fn pull_cloud_meetings(db: &Database) -> Result<PullOutcome, String> {
    let user_id = current_user_id(db).ok_or("Sign in to sync your cloud meetings.")?;
    let remote = fetch_all_remote_meetings(db, &user_id).await?;
    let mut outcome = PullOutcome::default();
    let mut seen = HashSet::new();
    for meeting in &remote {
        if let Some(id) = text(meeting.get("id")) {
            seen.insert(id);
        }
        match apply_remote_meeting(db, &user_id, meeting)? {
            ApplyResult::Imported => outcome.imported += 1,
            ApplyResult::Updated => outcome.updated += 1,
            ApplyResult::SkippedPending => outcome.skipped_pending += 1,
            ApplyResult::Unchanged => {}
        }
    }

    // A cloud copy whose meeting is gone from the Library is removed here too,
    // unless it still has local changes waiting to upload.
    let vanished: Vec<String> = {
        let conn = db.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT id, remote_meeting_id FROM meetings WHERE origin = 'cloud' AND owner_user_id = ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![user_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
            })
            .map_err(|e| e.to_string())?;
        let mut ids = Vec::new();
        for (local_id, remote_id) in rows.flatten() {
            let gone = remote_id.map(|id| !seen.contains(&id)).unwrap_or(false);
            if gone && !has_pending_jobs(&conn, &local_id).unwrap_or(true) {
                ids.push(local_id);
            }
        }
        ids
    };
    for local_id in vanished {
        db.delete_meeting_permanently(local_id).map_err(|e| e.to_string())?;
        outcome.removed += 1;
    }

    let _ = db.set_setting(LAST_PULL_AT_KEY.into(), chrono::Utc::now().to_rfc3339());
    let _ = db.set_setting(LAST_PULL_ERROR_KEY.into(), String::new());
    Ok(outcome)
}

/// Remembers a deleted synced meeting so the next pull does not bring it back.
pub fn record_tombstone(db: &Database, meeting_id: &str) -> Result<(), String> {
    let conn = db.conn.lock().unwrap();
    let linked: Option<(Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT remote_meeting_id, owner_user_id FROM meetings WHERE id = ?1",
            params![meeting_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    conn.execute(
        "DELETE FROM sync_queue WHERE record_id = ?1",
        params![meeting_id],
    )
    .map_err(|e| e.to_string())?;
    if let Some((Some(remote_id), owner)) = linked {
        conn.execute(
            "INSERT OR REPLACE INTO cloud_tombstones (remote_meeting_id, user_id, deleted_at) VALUES (?1, ?2, ?3)",
            params![remote_id, owner, chrono::Utc::now().to_rfc3339()],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn read_status(db: &Database) -> CloudSyncStatus {
    let setting = |key: &str| {
        db.get_setting(key.into())
            .ok()
            .flatten()
            .filter(|value| !value.trim().is_empty())
    };
    let (pending, failed) = {
        let conn = db.conn.lock().unwrap();
        let count = |states: &str| -> i64 {
            conn.query_row(
                &format!("SELECT COUNT(*) FROM sync_queue WHERE state IN ({states})"),
                [],
                |row| row.get(0),
            )
            .unwrap_or(0)
        };
        (count("'pending', 'processing'"), count("'failed'"))
    };
    CloudSyncStatus {
        signed_in: current_user_id(db).is_some(),
        running: SYNC_RUNNING.load(Ordering::SeqCst),
        last_pull_at: setting(LAST_PULL_AT_KEY),
        last_pull_error: setting(LAST_PULL_ERROR_KEY),
        pending_uploads: pending,
        failed_uploads: failed,
        last_upload_error: setting(WORKSPACE_SYNC_LAST_ERROR_KEY),
    }
}

/// Pull, then upload anything queued. Runs one at a time.
pub async fn run_full_sync(app: &AppHandle) -> CloudSyncStatus {
    let db = app.state::<Database>();
    if current_user_id(&db).is_none() {
        return read_status(&db);
    }
    if SYNC_RUNNING.swap(true, Ordering::SeqCst) {
        return read_status(&db);
    }
    let _ = app.emit("cloud_sync_status", read_status(&db));

    let pulled = pull_cloud_meetings(&db).await;
    match &pulled {
        Ok(outcome) if outcome.imported + outcome.updated + outcome.removed > 0 => {
            let _ = app.emit(
                "meetings_changed",
                serde_json::json!({ "reason": "cloud_sync" }),
            );
        }
        Ok(_) => {}
        Err(error) => {
            let _ = db.set_setting(LAST_PULL_ERROR_KEY.into(), error.clone());
        }
    }
    let _ = crate::workspace_sync::process_sync_queue(&db).await;

    SYNC_RUNNING.store(false, Ordering::SeqCst);
    let status = read_status(&db);
    let _ = app.emit("cloud_sync_status", &status);
    let _ = app.emit("meetings_changed", serde_json::json!({ "reason": "cloud_sync_status" }));
    status
}

/// Queues an upload of a synced meeting's findings after an edit on this PC.
pub fn queue_edit_upload(app: &AppHandle, meeting_id: &str) {
    let db = app.state::<Database>();
    let linked = db
        .get_meeting_detail(meeting_id.to_string())
        .ok()
        .and_then(|detail| text(detail["meeting"].get("remoteMeetingId")))
        .is_some();
    if !linked {
        return;
    }
    if crate::workspace_sync::enqueue_meeting_outputs(&db, meeting_id).is_ok() {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            run_full_sync(&app).await;
        });
    }
}

pub fn start_background_sync(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(8)).await;
        loop {
            run_full_sync(&app).await;
            tokio::time::sleep(std::time::Duration::from_secs(SYNC_INTERVAL_SECS)).await;
        }
    });
}

#[tauri::command]
pub async fn sync_cloud_meetings_now(app: AppHandle) -> Result<CloudSyncStatus, String> {
    Ok(run_full_sync(&app).await)
}

#[tauri::command]
pub fn get_cloud_sync_status(db: tauri::State<'_, Database>) -> CloudSyncStatus {
    read_status(&db)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_findings_from_row_then_canonical_artifact() {
        let meeting = serde_json::json!({
            "meeting_findings": { "summary_short": "Short", "decisions_json": ["Hold rollout"], "action_items_json": [] },
            "meeting_artifacts": [{ "artifact_type": "canonical_json", "payload_json": {
                "actionItems": [{ "description": "Fix invites" }], "emailDraft": "Subject: Recap\n\nHello"
            }}]
        });
        let findings = normalize_findings(&meeting);
        assert_eq!(findings.summary_short.as_deref(), Some("Short"));
        assert_eq!(findings.decisions, vec!["Hold rollout"]);
        assert_eq!(findings.action_items, vec!["Fix invites"]);
        assert_eq!(
            split_email("T", findings.email_draft.as_deref()),
            (Some("Recap".into()), Some("Hello".into()))
        );
    }

    #[test]
    fn remote_version_takes_newest_timestamp() {
        let meeting = serde_json::json!({
            "updated_at": "2026-12-01T00:00:00+00:00",
            "meeting_findings": [{ "updated_at": "2026-12-05T10:00:00.5+00:00" }]
        });
        assert!(remote_version(&meeting).starts_with("2026-12-05T10:00:00.5"));
    }

    #[test]
    fn maps_web_status_to_local_ai_state() {
        assert_eq!(local_ai_status("ready", true), "completed");
        assert_eq!(local_ai_status("analyzing", false), "processing");
        assert_eq!(local_ai_status("draft", false), "not_started");
        assert_eq!(local_ai_status("draft", true), "completed");
    }
}
