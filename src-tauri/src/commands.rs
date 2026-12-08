use crate::audio::AudioPipeline;
use crate::capture_diagnostics::CaptureDiagnosticsReport;
use crate::db::Database;
use crate::engine::intelligence::IntelligenceEngine;
use cpal::traits::{DeviceTrait, HostTrait};
use printpdf::{BuiltinFont, Mm, PdfDocument};
use std::fs;
use std::io::BufWriter;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

// Legacy type stubs for backward-compatibility with engine::router and engine::transcriber
pub struct AuthState;
pub struct AudioState {
    pub pipeline: Mutex<AudioPipeline>,
}
pub struct SessionManagerState {
    pub manager: crate::engine::session::SessionManager,
}

fn upsert_ai_job_record(
    db: &Database,
    meeting_id: &str,
    job_id: &str,
    status: &str,
    stage: &str,
    submitted_at: &str,
    updated_at: &str,
    completed_at: Option<String>,
    error_code: Option<String>,
    error_message: Option<String>,
    cache_hit: bool,
    extraction_model: Option<String>,
    synthesis_model: Option<String>,
    token_estimate: Option<i64>,
    extraction_token_estimate: Option<i64>,
    synthesis_token_estimate: Option<i64>,
    cost_estimate: Option<f64>,
) -> Result<(), String> {
    db.upsert_ai_job(
        uuid::Uuid::new_v4().to_string(),
        meeting_id.to_string(),
        job_id.to_string(),
        status.to_string(),
        stage.to_string(),
        submitted_at.to_string(),
        updated_at.to_string(),
        completed_at,
        error_code,
        error_message,
        cache_hit,
        "openai".to_string(),
        "server_managed".to_string(),
        extraction_model,
        synthesis_model,
        token_estimate,
        extraction_token_estimate,
        synthesis_token_estimate,
        cost_estimate,
    )
    .map_err(|e| e.to_string())
}

fn replace_meeting_ai_targets(
    db: &Database,
    meeting_id: &str,
    targets: Vec<(
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
    )>,
) -> Result<(), String> {
    db.replace_meeting_ai_targets(meeting_id.to_string(), targets)
        .map_err(|e| e.to_string())
}

fn upsert_meeting_ai_state(
    db: &Database,
    meeting_id: &str,
    overall_status: String,
    requested_target: Option<String>,
    last_run_started_at: Option<String>,
    last_run_completed_at: Option<String>,
    cache_hit: bool,
    cost_estimate: Option<f64>,
    model_extraction: Option<String>,
    model_synthesis: Option<String>,
    model_embedding: Option<String>,
    error_code: Option<String>,
    error_message: Option<String>,
    gateway_health: Option<String>,
    rollout_mode: Option<String>,
    retryable: bool,
    user_message: Option<String>,
    correlation_id: Option<String>,
    capabilities: Option<serde_json::Value>,
    diagnostics_summary: Option<serde_json::Value>,
) -> Result<(), String> {
    db.upsert_meeting_ai_state(
        meeting_id.to_string(),
        overall_status,
        requested_target,
        last_run_started_at,
        last_run_completed_at,
        cache_hit,
        cost_estimate,
        model_extraction,
        model_synthesis,
        model_embedding,
        error_code,
        error_message,
        gateway_health,
        rollout_mode,
        retryable,
        user_message,
        correlation_id,
        capabilities.and_then(|value| serde_json::to_string(&value).ok()),
        diagnostics_summary.and_then(|value| serde_json::to_string(&value).ok()),
    )
    .map_err(|e| e.to_string())
}

fn apply_ai_job_snapshot(
    db: &Database,
    meeting_id: &str,
    job: &crate::api::ai_gateway::GatewayJobStatusResponse,
) -> Result<(), String> {
    upsert_meeting_ai_state(
        db,
        meeting_id,
        job.overall_status
            .clone()
            .unwrap_or_else(|| job.status.clone()),
        job.requested_target.clone(),
        Some(job.accepted_at.clone()),
        if job.status == "completed" || job.status == "failed" {
            Some(job.updated_at.clone())
        } else {
            None
        },
        job.cache_hit,
        job.cost_estimate,
        job.extraction_model.clone(),
        job.synthesis_model.clone(),
        None,
        job.error_code.clone(),
        job.error_message.clone(),
        job.gateway_health.clone(),
        job.rollout_mode.clone(),
        job.retryable.unwrap_or(true),
        job.user_message.clone(),
        job.correlation_id.clone(),
        None,
        None,
    )?;

    replace_meeting_ai_targets(
        db,
        meeting_id,
        vec![
            (
                "summary".to_string(),
                job.summary_status
                    .clone()
                    .unwrap_or_else(|| "idle".to_string()),
                if job.summary_status.as_deref() == Some("failed") {
                    "failed".to_string()
                } else if job.cache_hit {
                    "cached".to_string()
                } else if job.summary_status.as_deref() == Some("ready") {
                    "ready".to_string()
                } else {
                    "not_generated".to_string()
                },
                job.updated_at.clone(),
                if job.failed_target.as_deref() == Some("summary") {
                    job.error_code.clone()
                } else {
                    None
                },
                if job.failed_target.as_deref() == Some("summary") {
                    job.error_message.clone()
                } else {
                    None
                },
                None,
            ),
            (
                "action_items".to_string(),
                job.tasks_status
                    .clone()
                    .unwrap_or_else(|| "idle".to_string()),
                if job.tasks_status.as_deref() == Some("failed") {
                    "failed".to_string()
                } else if job.cache_hit {
                    "cached".to_string()
                } else if job.tasks_status.as_deref() == Some("ready") {
                    "ready".to_string()
                } else {
                    "not_generated".to_string()
                },
                job.updated_at.clone(),
                if job.failed_target.as_deref() == Some("action_items") {
                    job.error_code.clone()
                } else {
                    None
                },
                if job.failed_target.as_deref() == Some("action_items") {
                    job.error_message.clone()
                } else {
                    None
                },
                None,
            ),
            (
                "email_draft".to_string(),
                job.draft_status
                    .clone()
                    .unwrap_or_else(|| "not_generated".to_string()),
                if job.draft_status.as_deref() == Some("failed") {
                    "failed".to_string()
                } else if job.cache_hit {
                    "cached".to_string()
                } else if job.draft_status.as_deref() == Some("ready") {
                    "ready".to_string()
                } else {
                    "not_generated".to_string()
                },
                job.updated_at.clone(),
                if job.failed_target.as_deref() == Some("email_draft") {
                    job.error_code.clone()
                } else {
                    None
                },
                if job.failed_target.as_deref() == Some("email_draft") {
                    job.error_message.clone()
                } else {
                    None
                },
                None,
            ),
            (
                "memory".to_string(),
                job.memory_status
                    .clone()
                    .unwrap_or_else(|| "not_generated".to_string()),
                if job.memory_status.as_deref() == Some("failed") {
                    "failed".to_string()
                } else if job.cache_hit {
                    "cached".to_string()
                } else if job.memory_status.as_deref() == Some("ready") {
                    "ready".to_string()
                } else {
                    "not_generated".to_string()
                },
                job.updated_at.clone(),
                if job.failed_target.as_deref() == Some("memory") {
                    job.error_code.clone()
                } else {
                    None
                },
                if job.failed_target.as_deref() == Some("memory") {
                    job.error_message.clone()
                } else {
                    None
                },
                None,
            ),
        ],
    )
}

fn apply_ai_artifact_bundle(
    db: &Database,
    meeting_id: &str,
    artifacts: &crate::api::ai_gateway::AiArtifactBundle,
) -> Result<(), String> {
    db.update_meeting_summary(meeting_id.to_string(), artifacts.summary_short.clone())
        .map_err(|e| e.to_string())?;
    db.upsert_meeting_synthesis(
        meeting_id.to_string(),
        artifacts.summary_short.clone(),
        artifacts.summary_full.clone(),
        artifacts.executive_bullets.clone(),
        artifacts
            .email_draft
            .as_ref()
            .map(|draft| draft.subject.clone()),
        artifacts
            .email_draft
            .as_ref()
            .map(|draft| draft.body.clone()),
        Some(artifacts.meta.extraction_model.clone()),
        Some(artifacts.meta.synthesis_model.clone()),
        Some(artifacts.meta.prompt_version.clone()),
        artifacts.meta.token_estimate.map(|value| value as i64),
        artifacts
            .meta
            .extraction_token_estimate
            .map(|value| value as i64),
        artifacts
            .meta
            .synthesis_token_estimate
            .map(|value| value as i64),
        artifacts.meta.cost_estimate,
    )
    .map_err(|e| e.to_string())?;
    db.replace_meeting_summaries(
        meeting_id.to_string(),
        artifacts
            .section_summaries
            .iter()
            .map(|item| (item.index, item.heading.clone(), item.summary.clone()))
            .collect(),
    )
    .map_err(|e| e.to_string())?;
    db.replace_highlights(
        meeting_id.to_string(),
        artifacts
            .highlights
            .iter()
            .map(|item| (item.text.clone(), item.label.clone()))
            .collect(),
    )
    .map_err(|e| e.to_string())?;
    db.replace_action_items(
        meeting_id.to_string(),
        artifacts
            .action_items
            .iter()
            .map(|item| {
                (
                    item.description.clone(),
                    item.assignee.clone(),
                    item.due_date.clone(),
                )
            })
            .collect(),
    )
    .map_err(|e| e.to_string())?;
    db.replace_meeting_decisions(
        meeting_id.to_string(),
        artifacts
            .decisions
            .iter()
            .map(|item| (item.text.clone(), item.confidence))
            .collect(),
    )
    .map_err(|e| e.to_string())?;
    db.replace_meeting_risks(
        meeting_id.to_string(),
        artifacts
            .risks
            .iter()
            .map(|item| (item.text.clone(), item.confidence))
            .collect(),
    )
    .map_err(|e| e.to_string())?;
    db.replace_meeting_follow_ups(
        meeting_id.to_string(),
        artifacts
            .follow_ups
            .iter()
            .map(|item| (item.text.clone(), item.confidence))
            .collect(),
    )
    .map_err(|e| e.to_string())?;

    db.upsert_meeting_memory(
        meeting_id.to_string(),
        artifacts
            .memory_status
            .clone()
            .unwrap_or_else(|| "missing".to_string()),
        artifacts.embedding_model.clone(),
        artifacts.embedding_version.clone(),
        None,
        artifacts.memory_last_updated_at.clone(),
        artifacts
            .memory_context_used_count
            .map(|value| value as i64),
    )
    .map_err(|e| e.to_string())?;
    db.replace_related_meetings(
        meeting_id.to_string(),
        artifacts
            .related_meetings
            .iter()
            .map(|item| {
                (
                    item.meeting_id.clone(),
                    item.title.clone(),
                    item.start_time.clone(),
                    item.similarity_score,
                    item.match_reason.clone(),
                    item.snippet_summary.clone(),
                    item.snippet_decisions.clone(),
                    item.snippet_risks.clone(),
                    item.snippet_follow_ups.clone(),
                )
            })
            .collect(),
    )
    .map_err(|e| e.to_string())?;

    upsert_meeting_ai_state(
        db,
        meeting_id,
        artifacts
            .overall_status
            .clone()
            .unwrap_or_else(|| "completed".to_string()),
        artifacts.requested_target.clone(),
        artifacts
            .last_run
            .as_ref()
            .map(|value| value.started_at.clone())
            .or_else(|| Some(artifacts.meta.created_at.clone())),
        artifacts
            .last_run
            .as_ref()
            .and_then(|value| value.completed_at.clone())
            .or_else(|| Some(artifacts.meta.created_at.clone())),
        artifacts.meta.cache_hit,
        artifacts
            .cost_snapshot
            .as_ref()
            .map(|value| value.approximate_total_cost)
            .or(artifacts.meta.cost_estimate),
        Some(artifacts.meta.extraction_model.clone()),
        Some(artifacts.meta.synthesis_model.clone()),
        artifacts.embedding_model.clone(),
        artifacts
            .failure
            .as_ref()
            .and_then(|failure| failure.error_code.clone()),
        artifacts
            .failure
            .as_ref()
            .and_then(|failure| failure.error_message.clone()),
        artifacts.gateway_health.clone(),
        artifacts.rollout_mode.clone(),
        artifacts
            .diagnostics
            .as_ref()
            .and_then(|value| value.get("retryable"))
            .and_then(|value| value.as_bool())
            .unwrap_or(true),
        artifacts
            .diagnostics
            .as_ref()
            .and_then(|value| {
                value
                    .get("userMessage")
                    .or_else(|| value.get("user_message"))
            })
            .and_then(|value| value.as_str().map(|item| item.to_string())),
        artifacts
            .diagnostics
            .as_ref()
            .and_then(|value| {
                value
                    .get("correlationId")
                    .or_else(|| value.get("correlation_id"))
            })
            .and_then(|value| value.as_str().map(|item| item.to_string())),
        artifacts.capabilities.clone(),
        artifacts.diagnostics_summary.clone(),
    )?;

    let target_rows = if artifacts.target_states.is_empty() {
        vec![
            (
                "summary".to_string(),
                "ready".to_string(),
                if artifacts.meta.cache_hit {
                    "cached".to_string()
                } else {
                    "ready".to_string()
                },
                artifacts.meta.created_at.clone(),
                None,
                None,
                None,
            ),
            (
                "action_items".to_string(),
                "ready".to_string(),
                if artifacts.meta.cache_hit {
                    "cached".to_string()
                } else {
                    "ready".to_string()
                },
                artifacts.meta.created_at.clone(),
                None,
                None,
                None,
            ),
            (
                "email_draft".to_string(),
                if artifacts.email_draft.is_some() {
                    "ready".to_string()
                } else {
                    "not_generated".to_string()
                },
                if artifacts.email_draft.is_some() {
                    if artifacts.meta.cache_hit {
                        "cached".to_string()
                    } else {
                        "ready".to_string()
                    }
                } else {
                    "not_generated".to_string()
                },
                artifacts.meta.created_at.clone(),
                None,
                None,
                None,
            ),
            (
                "memory".to_string(),
                artifacts
                    .memory_status
                    .clone()
                    .unwrap_or_else(|| "not_generated".to_string()),
                if artifacts.memory_status.as_deref() == Some("ready") {
                    "ready".to_string()
                } else {
                    "not_generated".to_string()
                },
                artifacts.meta.created_at.clone(),
                None,
                None,
                None,
            ),
        ]
    } else {
        artifacts
            .target_states
            .values()
            .map(|target| {
                (
                    target.target.clone(),
                    target.status.clone(),
                    target.artifact_state.clone(),
                    target.updated_at.clone(),
                    target.error_code.clone(),
                    target.error_message.clone(),
                    target.last_regenerated_at.clone(),
                )
            })
            .collect()
    };

    replace_meeting_ai_targets(db, meeting_id, target_rows)?;

    Ok(())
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

fn get_google_warning(db: &Database) -> Result<Option<String>, String> {
    Ok(as_non_empty(
        db.get_setting("google_connection_warning".to_string())
            .map_err(|e| e.to_string())?,
    ))
}

fn directory_size_bytes(path: &Path) -> u64 {
    let mut total = 0;

    if let Ok(entries) = std::fs::read_dir(path) {
        for entry in entries.flatten() {
            let entry_path = entry.path();
            if let Ok(metadata) = entry.metadata() {
                if metadata.is_file() {
                    total += metadata.len();
                } else if metadata.is_dir() {
                    total += directory_size_bytes(&entry_path);
                }
            }
        }
    }

    total
}

#[cfg(target_os = "windows")]
fn drive_space_bytes(path: &Path) -> Option<(u64, u64)> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

    let mut free_bytes_available = 0u64;
    let mut total_number_of_bytes = 0u64;
    let mut total_number_of_free_bytes = 0u64;
    let wide_path: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    unsafe {
        GetDiskFreeSpaceExW(
            PCWSTR(wide_path.as_ptr()),
            Some(&mut free_bytes_available),
            Some(&mut total_number_of_bytes),
            Some(&mut total_number_of_free_bytes),
        )
        .ok()?;
    }

    Some((total_number_of_bytes, total_number_of_free_bytes))
}

#[cfg(not(target_os = "windows"))]
fn drive_space_bytes(_path: &Path) -> Option<(u64, u64)> {
    None
}

fn set_google_warning(db: &Database, warning: Option<&str>) -> Result<(), String> {
    db.set_setting(
        "google_connection_warning".to_string(),
        warning.unwrap_or_default().to_string(),
    )
    .map_err(|e| e.to_string())
}

fn meeting_documents_root() -> Result<PathBuf, String> {
    if let Some(configured_root) = std::env::var_os("NEXTSTOP_MEETING_ARCHIVE_ROOT") {
        let root = PathBuf::from(configured_root);
        fs::create_dir_all(&root)
            .map_err(|e| format!("Failed to create configured meeting archive root: {e}"))?;
        return Ok(root);
    }

    let documents = dirs::document_dir()
        .ok_or_else(|| "Failed to resolve the user's Documents folder.".to_string())?;
    Ok(documents.join("NextStop AI").join("Meetings"))
}

fn ensure_meeting_archive_dir(meeting_id: &str) -> Result<PathBuf, String> {
    let archive_dir = meeting_documents_root()?.join(meeting_id);
    fs::create_dir_all(&archive_dir)
        .map_err(|e| format!("Failed to create meeting archive directory: {e}"))?;
    Ok(archive_dir)
}

fn wrap_pdf_text(text: &str, max_chars: usize) -> Vec<String> {
    if text.trim().is_empty() {
        return vec![String::new()];
    }

    let mut lines = Vec::new();
    let mut current = String::new();

    for word in text.split_whitespace() {
        let next = if current.is_empty() {
            word.to_string()
        } else {
            format!("{current} {word}")
        };

        if next.len() > max_chars && !current.is_empty() {
            lines.push(current);
            current = word.to_string();
        } else {
            current = next;
        }
    }

    if !current.is_empty() {
        lines.push(current);
    }

    if lines.is_empty() {
        lines.push(String::new());
    }

    lines
}

fn persist_meeting_archive(db: &Database, meeting_id: &str) -> Result<serde_json::Value, String> {
    let archive_dir = ensure_meeting_archive_dir(meeting_id)?;
    let detail = db
        .get_meeting_detail(meeting_id.to_string())
        .map_err(|e| e.to_string())?;

    let transcript_path = archive_dir.join("transcript.txt");
    let transcript_contents = detail["transcriptChunks"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|chunk| {
            let speaker = chunk["speakerLabel"]
                .as_str()
                .or_else(|| chunk["speakerId"].as_str())
                .unwrap_or("Speaker");
            let content = chunk["content"].as_str()?.trim();
            if content.is_empty() {
                None
            } else {
                Some(format!("{speaker}: {content}"))
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    fs::write(&transcript_path, transcript_contents)
        .map_err(|e| format!("Failed to write transcript archive: {e}"))?;

    let metadata_path = archive_dir.join("meeting.json");
    let metadata_pretty = serde_json::to_string_pretty(&detail)
        .map_err(|e| format!("Failed to serialize meeting metadata: {e}"))?;
    fs::write(&metadata_path, metadata_pretty)
        .map_err(|e| format!("Failed to write meeting metadata archive: {e}"))?;

    let audio_path = db
        .get_meeting_audio_path(meeting_id.to_string())
        .map_err(|e| e.to_string())?
        .and_then(|source| {
            let source_path = PathBuf::from(&source);
            if !source_path.exists() {
                return None;
            }

            let extension = source_path
                .extension()
                .and_then(|ext| ext.to_str())
                .unwrap_or("wav");
            let destination = archive_dir.join(format!("recording.{extension}"));
            match fs::copy(&source_path, &destination) {
                Ok(_) => Some(destination.to_string_lossy().to_string()),
                Err(_) => Some(source),
            }
        });

    db.upsert_meeting_file_registry(
        meeting_id.to_string(),
        Some(archive_dir.to_string_lossy().to_string()),
        Some(transcript_path.to_string_lossy().to_string()),
        audio_path.clone(),
        None,
        None,
        Some(metadata_path.to_string_lossy().to_string()),
    )
    .map_err(|e| e.to_string())?;

    db.get_meeting_file_registry(meeting_id.to_string())
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Failed to load saved meeting archive metadata.".to_string())
}

fn persist_markdown_export(db: &Database, meeting_id: &str) -> Result<(String, String), String> {
    let archive_dir = ensure_meeting_archive_dir(meeting_id)?;
    let markdown = db
        .export_meeting_markdown(meeting_id.to_string())
        .map_err(|e| e.to_string())?;
    let markdown_path = archive_dir.join("meeting.md");
    fs::write(&markdown_path, &markdown)
        .map_err(|e| format!("Failed to write markdown export: {e}"))?;

    db.upsert_meeting_file_registry(
        meeting_id.to_string(),
        Some(archive_dir.to_string_lossy().to_string()),
        None,
        None,
        Some(markdown_path.to_string_lossy().to_string()),
        None,
        None,
    )
    .map_err(|e| e.to_string())?;

    Ok((markdown, markdown_path.to_string_lossy().to_string()))
}

fn export_meeting_pdf_to_archive(db: &Database, meeting_id: &str) -> Result<String, String> {
    let archive_dir = ensure_meeting_archive_dir(meeting_id)?;
    let detail = db
        .get_meeting_detail(meeting_id.to_string())
        .map_err(|e| e.to_string())?;
    let export = crate::integrations::notion_formatter::build_structured_export(
        &detail,
        &crate::integrations::notion_formatter::NotionRenderOptions::default(),
    );

    let output_path = archive_dir.join("meeting.pdf");
    let (doc, first_page, first_layer) = PdfDocument::new(
        &export.meeting_title,
        Mm(210.0),
        Mm(297.0),
        "Meeting Export",
    );
    let font = doc
        .add_builtin_font(BuiltinFont::Helvetica)
        .map_err(|e| format!("Failed to load builtin PDF font: {e}"))?;

    let mut current_layer = doc.get_page(first_page).get_layer(first_layer);
    let mut page_index = 1usize;
    let mut y = 282.0f64;
    let left_margin = 16.0f64;
    let body_font = 10.5f64;
    let heading_font = 15.0f64;
    let section_font = 12.0f64;
    let line_step = 6.0f64;

    let mut write_line = |text: &str, size: f64, extra_gap: f64| {
        if y < 18.0 {
            page_index += 1;
            let (page, layer) = doc.add_page(Mm(210.0), Mm(297.0), "Meeting Export");
            current_layer = doc.get_page(page).get_layer(layer);
            y = 282.0;
        }
        current_layer.use_text(
            text,
            size as f32,
            Mm(left_margin as f32),
            Mm(y as f32),
            &font,
        );
        y -= extra_gap;
    };

    write_line(&export.meeting_title, heading_font, 10.0);
    write_line(
        &format!(
            "Generated by NextStop AI on {}",
            chrono::Local::now().format("%b %-d, %Y %-I:%M %p")
        ),
        body_font,
        9.0,
    );

    let sections: Vec<(&str, Vec<String>)> = vec![
        (
            "Meeting Metadata",
            export
                .metadata
                .iter()
                .map(|field| format!("{}: {}", field.label, field.value))
                .collect(),
        ),
        ("Tags", export.tags.clone()),
        ("AI Summary", vec![export.summary_text.clone()]),
        (
            "Discussion",
            export
                .highlights
                .iter()
                .map(|highlight| format!("{}: {}", highlight.label, highlight.content))
                .collect(),
        ),
        (
            "Smart Highlights",
            export
                .highlights
                .iter()
                .map(|highlight| format!("{}: {}", highlight.label, highlight.content))
                .collect(),
        ),
        (
            "Action Items",
            export
                .action_items
                .iter()
                .map(|item| {
                    let mut line = item.description.clone();
                    if let Some(assignee) = &item.assignee {
                        line.push_str(&format!(" | Owner: {assignee}"));
                    }
                    if let Some(due_date) = &item.due_date {
                        line.push_str(&format!(" | Due: {due_date}"));
                    }
                    line
                })
                .collect(),
        ),
        ("Risks / Blockers", export.risks_and_blockers.clone()),
        ("Follow-Up Context", export.follow_up_context.clone()),
        ("Transcript", export.transcript_lines.clone()),
    ];

    for (title, items) in sections {
        if items.is_empty() {
            continue;
        }

        write_line(title, section_font, 8.0);
        for item in items {
            for line in wrap_pdf_text(&item, 90) {
                write_line(&line, body_font, line_step);
            }
            write_line("", 1.0, 1.5);
        }
        write_line("", 1.0, 2.0);
    }

    let file = std::fs::File::create(&output_path)
        .map_err(|e| format!("Failed to create PDF export file: {e}"))?;
    doc.save(&mut BufWriter::new(file))
        .map_err(|e| format!("Failed to write PDF export: {e}"))?;

    db.upsert_meeting_file_registry(
        meeting_id.to_string(),
        Some(archive_dir.to_string_lossy().to_string()),
        None,
        None,
        None,
        Some(output_path.to_string_lossy().to_string()),
        None,
    )
    .map_err(|e| e.to_string())?;

    Ok(output_path.to_string_lossy().to_string())
}

fn append_transcript_line_to_archive(
    meeting_id: &str,
    speaker_label: &str,
    content: &str,
) -> Result<(), String> {
    if content.trim().is_empty() {
        return Ok(());
    }

    let archive_dir = ensure_meeting_archive_dir(meeting_id)?;
    let transcript_path = archive_dir.join("transcript.txt");
    let next_line = format!("{}: {}\n", speaker_label.trim(), content.trim());
    use std::io::Write;
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&transcript_path)
        .map_err(|e| format!("Failed to append transcript archive: {e}"))?;
    file.write_all(next_line.as_bytes())
        .map_err(|e| format!("Failed to write transcript archive: {e}"))?;
    Ok(())
}

fn clear_google_access_token_cache(db: &Database) -> Result<(), String> {
    db.set_setting("google_access_token".to_string(), String::new())
        .map_err(|e| e.to_string())?;
    db.set_setting("google_access_token_expires_at".to_string(), String::new())
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn has_valid_google_access_token(db: &Database) -> Result<bool, String> {
    let cached_token = as_non_empty(
        db.get_setting("google_access_token".to_string())
            .map_err(|e| e.to_string())?,
    );
    let Some(_) = cached_token else {
        return Ok(false);
    };

    let expires_at = as_non_empty(
        db.get_setting("google_access_token_expires_at".to_string())
            .map_err(|e| e.to_string())?,
    );

    let Some(expires_at) = expires_at else {
        return Ok(true);
    };

    let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(&expires_at) else {
        return Ok(true);
    };

    let needs_refresh_before = chrono::Utc::now() + chrono::Duration::minutes(2);
    Ok(parsed.with_timezone(&chrono::Utc) > needs_refresh_before)
}

fn get_notion_sync_config(
    db: &Database,
) -> Result<crate::integrations::notion::NotionSyncConfig, String> {
    fn parse_bool_setting(db: &Database, key: &str, default: bool) -> Result<bool, String> {
        let value = as_non_empty(db.get_setting(key.to_string()).map_err(|e| e.to_string())?);
        Ok(match value.as_deref() {
            Some("true") => true,
            Some("false") => false,
            _ => default,
        })
    }

    Ok(crate::integrations::notion::NotionSyncConfig {
        parent_page_id: as_non_empty(
            db.get_setting("notion_parent_page".to_string())
                .map_err(|e| e.to_string())?,
        ),
        parent_page_title: as_non_empty(
            db.get_setting("notion_parent_page_title".to_string())
                .map_err(|e| e.to_string())?,
        ),
        page_title_template: as_non_empty(
            db.get_setting("notion_page_title_template".to_string())
                .map_err(|e| e.to_string())?,
        )
        .unwrap_or_else(|| "{meeting_title} - {date}".to_string()),
        render_options: crate::integrations::notion_formatter::NotionRenderOptions {
            include_transcript: parse_bool_setting(db, "notion_include_transcript", true)?,
            include_summary: parse_bool_setting(db, "notion_include_summary", true)?,
            include_highlights: parse_bool_setting(db, "notion_include_highlights", true)?,
            include_decisions: parse_bool_setting(db, "notion_include_decisions", true)?,
            include_action_items: parse_bool_setting(db, "notion_include_action_items", true)?,
            include_risks: parse_bool_setting(db, "notion_include_risks", true)?,
            include_follow_up_context: parse_bool_setting(
                db,
                "notion_include_follow_up_context",
                true,
            )?,
            include_tags: parse_bool_setting(db, "notion_include_tags", true)?,
            auto_follow_up_detection: parse_bool_setting(
                db,
                "notion_auto_follow_up_detection",
                true,
            )?,
        },
    })
}

fn get_google_connection_state(db: &Database) -> Result<(bool, bool, Option<String>), String> {
    let has_refresh_token = crate::integrations::google_auth::has_google_refresh_token(db)?;
    let has_valid_access_token = has_valid_google_access_token(db)?;
    let warning = get_google_warning(db)?;
    let connected = has_refresh_token || has_valid_access_token;
    let needs_reconnect = connected && !has_refresh_token;

    Ok((connected, needs_reconnect, warning))
}

async fn get_google_access_token(db: &Database) -> Result<String, String> {
    let cached_token = as_non_empty(
        db.get_setting("google_access_token".to_string())
            .map_err(|e| e.to_string())?,
    );
    let expires_at = as_non_empty(
        db.get_setting("google_access_token_expires_at".to_string())
            .map_err(|e| e.to_string())?,
    );

    if let (Some(token), Some(expires_at)) = (cached_token, expires_at) {
        if let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(&expires_at) {
            let needs_refresh_before = chrono::Utc::now() + chrono::Duration::minutes(2);
            if parsed.with_timezone(&chrono::Utc) > needs_refresh_before {
                return Ok(token);
            }
        }
    }

    let refresh_token =
        crate::integrations::google_auth::load_google_refresh_token(db).map_err(|_| {
        let _ = clear_google_access_token_cache(db);
        "Google Calendar needs to be reconnected. The current Google session expired and no saved refresh token was found.".to_string()
    })?;
    let secret = crate::engine::oauth::google_client_secret();
    let refreshed =
        crate::integrations::calendar::refresh_google_token(&refresh_token, secret.as_deref())
            .await?;

    db.set_setting(
        "google_access_token".to_string(),
        refreshed.access_token.clone(),
    )
    .map_err(|e| e.to_string())?;

    if let Some(expires_in) = refreshed.expires_in {
        let expires_at = chrono::Utc::now() + chrono::Duration::seconds(expires_in as i64);
        db.set_setting(
            "google_access_token_expires_at".to_string(),
            expires_at.to_rfc3339(),
        )
        .map_err(|e| e.to_string())?;
    }

    if let Some(refresh_token) = refreshed.refresh_token.as_deref() {
        let _ = crate::integrations::google_auth::save_google_refresh_token(db, refresh_token);
    }
    let _ = set_google_warning(db, None);

    Ok(refreshed.access_token)
}

#[tauri::command]
pub async fn get_auth_status(
    db: State<'_, Database>,
) -> Result<crate::auth::supabase::AuthStatus, String> {
    let cached = crate::auth::supabase::load_cached_auth_status(&db).map_err(|e| e.to_string())?;
    let has_refresh_token = crate::auth::store::load_secret("supabase_refresh_token").is_ok();

    if !has_refresh_token {
        if let Some(status) = cached {
            let _ = crate::auth::supabase::set_auth_session_health_state(
                &db,
                crate::auth::supabase::AuthSessionHealthState::RefreshFailedReauthRequired,
                true,
            );
            return Ok(status);
        }

        let _ = crate::auth::supabase::set_auth_session_health_state(
            &db,
            crate::auth::supabase::AuthSessionHealthState::SignedOut,
            false,
        );
        return Ok(crate::auth::supabase::signed_out_status());
    }

    match crate::auth::supabase::refresh_auth_session(&db).await {
        Ok(status) => {
            let _ = crate::auth::supabase::set_auth_session_health_state(
                &db,
                crate::auth::supabase::AuthSessionHealthState::Healthy,
                false,
            );
            Ok(status)
        }
        Err(error) if crate::auth::supabase::is_network_error(&error) => {
            let _ = crate::auth::supabase::set_auth_session_health_state(
                &db,
                crate::auth::supabase::AuthSessionHealthState::CachedOffline,
                false,
            );
            Ok(cached.unwrap_or_else(crate::auth::supabase::signed_out_status))
        }
        Err(_) => {
            crate::auth::supabase::clear_refresh_token_only();
            if let Some(status) = cached {
                let _ = crate::auth::supabase::set_auth_session_health_state(
                    &db,
                    crate::auth::supabase::AuthSessionHealthState::RefreshFailedReauthRequired,
                    true,
                );
                return Ok(status);
            }

            let _ = crate::auth::supabase::clear_auth_session(&db);
            Ok(crate::auth::supabase::signed_out_status())
        }
    }
}

#[tauri::command]
pub fn get_auth_session_health(
    db: State<'_, Database>,
) -> Result<crate::auth::supabase::AuthSessionHealth, String> {
    crate::auth::supabase::load_auth_session_health(&db)
}

#[tauri::command]
pub fn get_billing_status(
    db: State<'_, Database>,
) -> Result<crate::auth::supabase::BillingStatus, String> {
    crate::auth::supabase::load_billing_status(&db)
}

#[tauri::command]
pub fn get_entitlement_snapshot(
    db: State<'_, Database>,
) -> Result<crate::auth::supabase::EntitlementSnapshot, String> {
    crate::auth::supabase::load_entitlement_snapshot(&db)
}

#[tauri::command]
pub async fn sign_up_with_password(
    name: String,
    email: String,
    password: String,
) -> Result<crate::auth::supabase::SignupResult, String> {
    crate::auth::supabase::sign_up_with_password(&name, &email, &password).await
}

#[tauri::command]
pub async fn request_password_reset(
    app: AppHandle,
    db: State<'_, Database>,
    email: String,
) -> Result<crate::auth::supabase::AuthActionResult, String> {
    crate::engine::oauth::ensure_server_running(app).await;
    crate::auth::supabase::request_password_reset(&db, &email).await
}

#[tauri::command]
pub async fn resend_verification_email(
    app: AppHandle,
    db: State<'_, Database>,
    email: String,
) -> Result<crate::auth::supabase::AuthActionResult, String> {
    let result = crate::auth::supabase::resend_verification_email(&db, &email).await?;
    let _ = app.emit(
        "auth_verification_resent",
        serde_json::to_value(&result).unwrap_or_default(),
    );
    Ok(result)
}

#[tauri::command]
pub async fn sign_in_with_password(
    app: AppHandle,
    db: State<'_, Database>,
    email: String,
    password: String,
) -> Result<crate::auth::supabase::AuthStatus, String> {
    let status = crate::auth::supabase::sign_in_with_password(&db, &email, &password).await?;
    let _ = crate::auth::supabase::set_auth_session_health_state(
        &db,
        crate::auth::supabase::AuthSessionHealthState::Healthy,
        false,
    );
    let _ = app.emit(
        "auth_connected",
        serde_json::to_value(&status).unwrap_or_default(),
    );
    Ok(status)
}

#[tauri::command]
pub async fn start_google_sign_in(app: AppHandle) -> Result<(), String> {
    crate::engine::oauth::ensure_server_running(app.clone()).await;
    let (state, code_challenge) = app
        .state::<crate::engine::oauth::OAuthFlowStore>()
        .register_supabase_auth_flow();
    let url = crate::auth::supabase::build_google_oauth_url(&state, &code_challenge)?;
    open::that(url).map_err(|e| format!("Failed to open browser: {}", e))?;
    Ok(())
}

#[tauri::command]
pub async fn refresh_auth_session(
    app: AppHandle,
    db: State<'_, Database>,
) -> Result<crate::auth::supabase::AuthStatus, String> {
    match crate::auth::supabase::refresh_auth_session(&db).await {
        Ok(status) => {
            let _ = crate::auth::supabase::set_auth_session_health_state(
                &db,
                crate::auth::supabase::AuthSessionHealthState::Healthy,
                false,
            );
            let _ = app.emit(
                "auth_connected",
                serde_json::to_value(&status).unwrap_or_default(),
            );
            Ok(status)
        }
        Err(error) if crate::auth::supabase::is_network_error(&error) => {
            let _ = crate::auth::supabase::set_auth_session_health_state(
                &db,
                crate::auth::supabase::AuthSessionHealthState::CachedOffline,
                false,
            );
            Err(error)
        }
        Err(error) => {
            crate::auth::supabase::clear_refresh_token_only();
            let _ = crate::auth::supabase::set_auth_session_health_state(
                &db,
                crate::auth::supabase::AuthSessionHealthState::RefreshFailedReauthRequired,
                true,
            );
            let _ = app.emit(
                "auth_reauthentication_required",
                serde_json::json!({ "message": error.clone() }),
            );
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn refresh_entitlements(
    app: AppHandle,
    db: State<'_, Database>,
) -> Result<crate::auth::supabase::EntitlementSnapshot, String> {
    let mut sync_error: Option<String> = None;

    match crate::auth::supabase::refresh_auth_session(&db).await {
        Ok(status) => {
            let _ = crate::auth::supabase::set_auth_session_health_state(
                &db,
                crate::auth::supabase::AuthSessionHealthState::Healthy,
                false,
            );
            let _ = app.emit(
                "auth_connected",
                serde_json::to_value(&status).unwrap_or_default(),
            );
        }
        Err(error) if crate::auth::supabase::is_network_error(&error) => {
            let _ = crate::auth::supabase::set_auth_session_health_state(
                &db,
                crate::auth::supabase::AuthSessionHealthState::CachedOffline,
                false,
            );
            sync_error = Some(
                "Using cached website plan state because the latest entitlement refresh could not reach the network."
                    .to_string(),
            );
        }
        Err(error) => {
            crate::auth::supabase::clear_refresh_token_only();
            let _ = crate::auth::supabase::set_auth_session_health_state(
                &db,
                crate::auth::supabase::AuthSessionHealthState::RefreshFailedReauthRequired,
                true,
            );
            let _ = app.emit(
                "auth_reauthentication_required",
                serde_json::json!({
                    "message": "Reauthenticate this device to refresh the latest website billing state.",
                }),
            );
            sync_error = Some(error);
        }
    }

    let mut snapshot = crate::auth::supabase::load_entitlement_snapshot(&db)?;
    if sync_error.is_some() {
        snapshot.sync_error = sync_error;
        snapshot.stale = true;
    }

    let _ = app.emit(
        "entitlements_changed",
        serde_json::to_value(&snapshot).unwrap_or_default(),
    );

    Ok(snapshot)
}

#[tauri::command]
pub fn sign_out(app: AppHandle, db: State<'_, Database>) -> Result<(), String> {
    crate::auth::supabase::clear_auth_session(&db)?;
    let _ = app.emit("auth_signed_out", ());
    Ok(())
}

#[tauri::command]
pub fn open_website_billing_page(section: Option<String>) -> Result<(), String> {
    let target = match section.as_deref() {
        Some("account") => crate::auth::supabase::website_account_url(),
        _ => crate::auth::supabase::website_billing_url(),
    }
    .ok_or_else(|| {
        "Website billing URL is not configured. Set NEXTSTOP_WEBSITE_BILLING_URL or NEXTSTOP_WEBSITE_URL."
            .to_string()
    })?;

    open::that(target).map_err(|e| format!("Failed to open billing page: {}", e))
}

#[tauri::command]
pub async fn get_account_profile(
    db: State<'_, Database>,
) -> Result<crate::auth::supabase::AuthStatus, String> {
    if let Ok(status) = crate::auth::supabase::refresh_auth_session(&db).await {
        return Ok(status);
    }

    Ok(crate::auth::supabase::load_cached_auth_status(&db)
        .map_err(|e| e.to_string())?
        .unwrap_or_else(crate::auth::supabase::signed_out_status))
}

#[tauri::command]
pub async fn create_meeting(
    app: AppHandle,
    db: State<'_, Database>,
    id: String,
    title: String,
    source_type: String,
) -> Result<(), String> {
    db.create_meeting_with_source(id.clone(), title, source_type.clone())
        .map_err(|e| e.to_string())?;
    let _ = crate::workspace_sync::enqueue_meeting_upsert(&db, &id, &source_type);
    let _ = crate::workspace_sync::process_sync_queue(&db).await;
    let _ = persist_meeting_archive(&db, &id);
    let _ = app.emit(
        "meetings_changed",
        serde_json::json!({
            "meetingId": id,
            "reason": "created",
        }),
    );
    Ok(())
}

#[tauri::command]
pub fn append_transcript_chunk(
    app: AppHandle,
    db: State<'_, Database>,
    id: String,
    meeting_id: String,
    start_time_ms: f64,
    end_time_ms: f64,
    speaker_id: String,
    content: String,
) -> Result<(), String> {
    db.append_transcript_chunk(
        id.clone(),
        meeting_id.clone(),
        start_time_ms,
        end_time_ms,
        speaker_id.clone(),
        content.clone(),
    )
    .map_err(|e| e.to_string())?;

    let _ = append_transcript_line_to_archive(&meeting_id, &speaker_id, &content);
    let _ = app.emit(
        "meetings_changed",
        serde_json::json!({
            "meetingId": meeting_id,
            "reason": "transcript_updated",
            "chunkId": id,
        }),
    );

    Ok(())
}

#[tauri::command]
pub fn get_action_items(
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<Vec<serde_json::Value>, String> {
    db.get_action_items(meeting_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_meeting_participants(
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<Vec<serde_json::Value>, String> {
    db.get_meeting_participants(meeting_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rename_meeting_participant(
    app: AppHandle,
    db: State<'_, Database>,
    meeting_id: String,
    participant_id: String,
    display_name: String,
) -> Result<(), String> {
    let trimmed = display_name.trim().to_string();
    let next_name = if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    };

    let resolved_label = db
        .rename_meeting_participant(meeting_id.clone(), participant_id.clone(), next_name)
        .map_err(|e| e.to_string())?;

    let _ = app.emit(
        "participants_changed",
        serde_json::json!({
            "meetingId": meeting_id.clone(),
            "participantId": participant_id,
            "label": resolved_label,
        }),
    );
    let _ = app.emit(
        "meetings_changed",
        serde_json::json!({
            "meetingId": meeting_id,
            "reason": "participants_updated",
        }),
    );

    Ok(())
}

#[tauri::command]
pub fn set_api_key(db: State<'_, Database>, provider: String, key: String) -> Result<(), String> {
    crate::auth::store::set_provider_api_key(&provider, &db, &key)
}

#[tauri::command]
pub fn has_api_key(db: State<'_, Database>, provider: String) -> Result<bool, String> {
    crate::auth::store::load_provider_api_key_for_runtime(&provider, &db).map(|value| value.is_some())
}

#[tauri::command]
pub fn get_api_key(_db: State<'_, Database>, _provider: String) -> Result<Option<String>, String> {
    // Provider keys are stored in OS-secure storage and must never be read back into the renderer.
    Ok(None)
}

#[tauri::command]
pub fn clear_api_key(db: State<'_, Database>, provider: String) -> Result<(), String> {
    crate::auth::store::clear_provider_api_key(&provider, &db)
}

#[tauri::command]
pub async fn register_ai_device_session(
    db: State<'_, Database>,
    gateway_session: State<'_, Mutex<crate::api::ai_gateway::GatewaySessionState>>,
) -> Result<crate::api::ai_gateway::GatewaySessionInfo, String> {
    crate::api::ai_gateway::register_device_session(&db, &gateway_session).await
}

#[tauri::command]
pub async fn refresh_ai_device_session(
    db: State<'_, Database>,
    gateway_session: State<'_, Mutex<crate::api::ai_gateway::GatewaySessionState>>,
) -> Result<crate::api::ai_gateway::GatewaySessionInfo, String> {
    crate::api::ai_gateway::refresh_device_session(&db, &gateway_session).await
}

#[tauri::command]
pub async fn get_ai_pipeline_policy(
    db: State<'_, Database>,
    gateway_session: State<'_, Mutex<crate::api::ai_gateway::GatewaySessionState>>,
) -> Result<crate::api::ai_gateway::GatewayPolicy, String> {
    let policy = crate::api::ai_gateway::fetch_policy(&db, &gateway_session).await?;
    let _ = db.set_setting(
        "ai_policy_last_sync".to_string(),
        chrono::Utc::now().to_rfc3339(),
    );
    Ok(policy)
}

#[tauri::command]
pub async fn queue_post_meeting_analysis(
    app: AppHandle,
    db: State<'_, Database>,
    gateway_session: State<'_, Mutex<crate::api::ai_gateway::GatewaySessionState>>,
    meeting_id: String,
) -> Result<serde_json::Value, String> {
    let queued =
        crate::api::ai_gateway::queue_meeting_analysis(&db, &gateway_session, &meeting_id).await?;
    let queued_job = crate::api::ai_gateway::GatewayJobStatusResponse {
        job_id: queued.job_id.clone(),
        meeting_id: meeting_id.clone(),
        status: queued.status.clone(),
        overall_status: Some(if queued.cache_hit {
            "cached_complete".to_string()
        } else {
            queued.status.clone()
        }),
        requested_target: Some("all".to_string()),
        stage: queued.stage.clone(),
        updated_at: queued.accepted_at.clone(),
        accepted_at: queued.accepted_at.clone(),
        cache_hit: queued.cache_hit,
        summary_status: Some("queued".to_string()),
        tasks_status: Some("queued".to_string()),
        draft_status: Some("not_generated".to_string()),
        memory_status: Some("queued".to_string()),
        error_code: None,
        error_message: None,
        failed_stage: None,
        failed_target: None,
        partial_output_available: Some(false),
        extraction_model: None,
        synthesis_model: None,
        token_estimate: None,
        extraction_token_estimate: None,
        synthesis_token_estimate: None,
        cost_estimate: None,
        correlation_id: queued.correlation_id.clone(),
        retryable: Some(true),
        user_message: None,
        gateway_health: queued
            .accepted_policy_state
            .as_ref()
            .and_then(|value| {
                value
                    .get("gatewayHealth")
                    .or_else(|| value.get("gateway_health"))
            })
            .and_then(|value| value.as_str().map(|item| item.to_string())),
        rollout_mode: queued
            .accepted_policy_state
            .as_ref()
            .and_then(|value| {
                value
                    .get("rolloutMode")
                    .or_else(|| value.get("rollout_mode"))
            })
            .and_then(|value| value.as_str().map(|item| item.to_string())),
    };

    upsert_ai_job_record(
        &db,
        &meeting_id,
        &queued.job_id,
        &queued.status,
        &queued.stage,
        &queued.accepted_at,
        &queued.accepted_at,
        None,
        None,
        None,
        queued.cache_hit,
        None,
        None,
        None,
        None,
        None,
        None,
    )?;
    apply_ai_job_snapshot(&db, &meeting_id, &queued_job)?;

    if queued.status == "completed" {
        let artifacts =
            crate::api::ai_gateway::fetch_ai_artifacts(&db, &gateway_session, &meeting_id).await?;
        apply_ai_artifact_bundle(&db, &meeting_id, &artifacts)?;
        let _ = crate::workspace_sync::enqueue_meeting_outputs(&db, &meeting_id);
        let _ = crate::workspace_sync::process_sync_queue(&db).await;
    }

    let payload = db
        .get_ai_job_by_meeting(meeting_id.clone())
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| {
            serde_json::json!({
                "meetingId": meeting_id,
                "jobId": queued.job_id,
                "status": queued.status,
                "stage": queued.stage,
                "submittedAt": queued.accepted_at,
                "updatedAt": queued.accepted_at,
                "cacheHit": queued.cache_hit,
                "provider": "openai",
                "mode": "server_managed",
            })
        });

    let _ = app.emit("ai_pipeline_status_update", &payload);
    let _ = app.emit(
        "meetings_changed",
        serde_json::json!({
            "meetingId": meeting_id,
            "reason": "ai_analysis_queued",
        }),
    );

    Ok(payload)
}

#[tauri::command]
pub async fn get_ai_job_status(
    app: AppHandle,
    db: State<'_, Database>,
    gateway_session: State<'_, Mutex<crate::api::ai_gateway::GatewaySessionState>>,
    meeting_id: String,
) -> Result<Option<serde_json::Value>, String> {
    let local = db
        .get_ai_job_by_meeting(meeting_id.clone())
        .map_err(|e| e.to_string())?;

    let Some(local_job) = local else {
        return Ok(None);
    };

    let current_status = local_job["status"].as_str().unwrap_or_default();
    if current_status == "completed" || current_status == "failed" {
        return Ok(Some(local_job));
    }

    let job_id = local_job["jobId"]
        .as_str()
        .ok_or_else(|| "AI job is missing its job id".to_string())?;

    let refreshed = crate::api::ai_gateway::fetch_job_status(&db, &gateway_session, job_id).await?;

    let completed_at = if refreshed.status == "completed" || refreshed.status == "failed" {
        Some(refreshed.updated_at.clone())
    } else {
        None
    };

    upsert_ai_job_record(
        &db,
        &meeting_id,
        &refreshed.job_id,
        &refreshed.status,
        &refreshed.stage,
        &refreshed.accepted_at,
        &refreshed.updated_at,
        completed_at,
        refreshed.error_code.clone(),
        refreshed.error_message.clone(),
        refreshed.cache_hit,
        refreshed.extraction_model.clone(),
        refreshed.synthesis_model.clone(),
        refreshed.token_estimate.map(|value| value as i64),
        refreshed
            .extraction_token_estimate
            .map(|value| value as i64),
        refreshed.synthesis_token_estimate.map(|value| value as i64),
        refreshed.cost_estimate,
    )?;
    apply_ai_job_snapshot(&db, &meeting_id, &refreshed)?;

    if refreshed.status == "completed" || refreshed.status == "failed" {
        let artifacts =
            crate::api::ai_gateway::fetch_ai_artifacts(&db, &gateway_session, &meeting_id).await;
        if let Ok(artifacts) = artifacts {
            apply_ai_artifact_bundle(&db, &meeting_id, &artifacts)?;
            let _ = crate::workspace_sync::enqueue_meeting_outputs(&db, &meeting_id);
            let _ = crate::workspace_sync::process_sync_queue(&db).await;
            let _ = app.emit(
                "meetings_changed",
                serde_json::json!({
                    "meetingId": meeting_id.clone(),
                    "reason": "ai_artifacts_applied",
                }),
            );
        }
    }

    let updated = db
        .get_ai_job_by_meeting(meeting_id.clone())
        .map_err(|e| e.to_string())?;

    if let Some(payload) = updated.as_ref() {
        let _ = app.emit("ai_pipeline_status_update", payload);
    }

    Ok(updated)
}

#[tauri::command]
pub async fn get_ai_artifacts(
    db: State<'_, Database>,
    gateway_session: State<'_, Mutex<crate::api::ai_gateway::GatewaySessionState>>,
    meeting_id: String,
) -> Result<crate::api::ai_gateway::AiArtifactBundle, String> {
    crate::api::ai_gateway::fetch_ai_artifacts(&db, &gateway_session, &meeting_id).await
}

#[tauri::command]
pub async fn apply_ai_artifacts_to_meeting(
    app: AppHandle,
    db: State<'_, Database>,
    gateway_session: State<'_, Mutex<crate::api::ai_gateway::GatewaySessionState>>,
    meeting_id: String,
) -> Result<serde_json::Value, String> {
    let artifacts =
        crate::api::ai_gateway::fetch_ai_artifacts(&db, &gateway_session, &meeting_id).await?;
    apply_ai_artifact_bundle(&db, &meeting_id, &artifacts)?;
    let _ = crate::workspace_sync::enqueue_meeting_outputs(&db, &meeting_id);
    let _ = crate::workspace_sync::process_sync_queue(&db).await;

    let _ = app.emit(
        "meetings_changed",
        serde_json::json!({
            "meetingId": meeting_id.clone(),
            "reason": "ai_artifacts_applied",
        }),
    );

    db.get_meeting_detail(meeting_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_related_meetings(
    app: AppHandle,
    db: State<'_, Database>,
    gateway_session: State<'_, Mutex<crate::api::ai_gateway::GatewaySessionState>>,
    meeting_id: String,
) -> Result<serde_json::Value, String> {
    let payload =
        crate::api::ai_gateway::fetch_related_meetings(&db, &gateway_session, &meeting_id).await?;

    db.upsert_meeting_memory(
        meeting_id.clone(),
        payload
            .memory_status
            .clone()
            .unwrap_or_else(|| "missing".to_string()),
        payload.embedding_model.clone(),
        payload.embedding_version.clone(),
        None,
        payload.memory_last_updated_at.clone(),
        payload.memory_context_used_count.map(|value| value as i64),
    )
    .map_err(|e| e.to_string())?;
    db.replace_related_meetings(
        meeting_id.clone(),
        payload
            .related_meetings
            .iter()
            .map(|item| {
                (
                    item.meeting_id.clone(),
                    item.title.clone(),
                    item.start_time.clone(),
                    item.similarity_score,
                    item.match_reason.clone(),
                    item.snippet_summary.clone(),
                    item.snippet_decisions.clone(),
                    item.snippet_risks.clone(),
                    item.snippet_follow_ups.clone(),
                )
            })
            .collect(),
    )
    .map_err(|e| e.to_string())?;

    let _ = app.emit(
        "meetings_changed",
        serde_json::json!({
            "meetingId": meeting_id.clone(),
            "reason": "meeting_memory_refreshed",
        }),
    );

    db.get_meeting_detail(meeting_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn rebuild_meeting_memory(
    app: AppHandle,
    db: State<'_, Database>,
    gateway_session: State<'_, Mutex<crate::api::ai_gateway::GatewaySessionState>>,
    meeting_id: String,
) -> Result<serde_json::Value, String> {
    let _ =
        crate::api::ai_gateway::rebuild_meeting_memory(&db, &gateway_session, &meeting_id).await?;
    let artifacts =
        crate::api::ai_gateway::fetch_ai_artifacts(&db, &gateway_session, &meeting_id).await?;
    apply_ai_artifact_bundle(&db, &meeting_id, &artifacts)?;

    let _ = app.emit(
        "meetings_changed",
        serde_json::json!({
            "meetingId": meeting_id.clone(),
            "reason": "meeting_memory_rebuilt",
        }),
    );

    db.get_meeting_detail(meeting_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn regenerate_ai_artifacts(
    app: AppHandle,
    db: State<'_, Database>,
    gateway_session: State<'_, Mutex<crate::api::ai_gateway::GatewaySessionState>>,
    meeting_id: String,
    target: Option<String>,
) -> Result<serde_json::Value, String> {
    let target = target.unwrap_or_else(|| "all".to_string());
    let queued = crate::api::ai_gateway::regenerate_ai_artifacts(
        &db,
        &gateway_session,
        &meeting_id,
        &target,
    )
    .await?;
    let requested_target = target.clone();
    let queued_job = crate::api::ai_gateway::GatewayJobStatusResponse {
        job_id: queued.job_id.clone(),
        meeting_id: meeting_id.clone(),
        status: queued.status.clone(),
        overall_status: Some(if queued.cache_hit {
            "cached_complete".to_string()
        } else {
            queued.status.clone()
        }),
        requested_target: Some(requested_target.clone()),
        stage: queued.stage.clone(),
        updated_at: queued.accepted_at.clone(),
        accepted_at: queued.accepted_at.clone(),
        cache_hit: queued.cache_hit,
        summary_status: Some(
            if requested_target == "summary" || requested_target == "all" {
                "queued".to_string()
            } else {
                "ready".to_string()
            },
        ),
        tasks_status: Some(
            if requested_target == "action_items" || requested_target == "all" {
                "queued".to_string()
            } else {
                "ready".to_string()
            },
        ),
        draft_status: Some(if requested_target == "email_draft" {
            "queued".to_string()
        } else {
            "not_generated".to_string()
        }),
        memory_status: Some(if requested_target == "all" {
            "queued".to_string()
        } else {
            "ready".to_string()
        }),
        error_code: None,
        error_message: None,
        failed_stage: None,
        failed_target: None,
        partial_output_available: Some(true),
        extraction_model: None,
        synthesis_model: None,
        token_estimate: None,
        extraction_token_estimate: None,
        synthesis_token_estimate: None,
        cost_estimate: None,
        correlation_id: queued.correlation_id.clone(),
        retryable: Some(true),
        user_message: None,
        gateway_health: queued
            .accepted_policy_state
            .as_ref()
            .and_then(|value| {
                value
                    .get("gatewayHealth")
                    .or_else(|| value.get("gateway_health"))
            })
            .and_then(|value| value.as_str().map(|item| item.to_string())),
        rollout_mode: queued
            .accepted_policy_state
            .as_ref()
            .and_then(|value| {
                value
                    .get("rolloutMode")
                    .or_else(|| value.get("rollout_mode"))
            })
            .and_then(|value| value.as_str().map(|item| item.to_string())),
    };

    upsert_ai_job_record(
        &db,
        &meeting_id,
        &queued.job_id,
        &queued.status,
        &queued.stage,
        &queued.accepted_at,
        &queued.accepted_at,
        None,
        None,
        None,
        queued.cache_hit,
        None,
        None,
        None,
        None,
        None,
        None,
    )?;
    apply_ai_job_snapshot(&db, &meeting_id, &queued_job)?;

    let payload = db
        .get_ai_job_by_meeting(meeting_id.clone())
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| {
            serde_json::json!({
                "meetingId": meeting_id,
                "jobId": queued.job_id,
                "status": queued.status,
                "stage": queued.stage,
                "submittedAt": queued.accepted_at,
                "updatedAt": queued.accepted_at,
                "cacheHit": queued.cache_hit,
                "provider": "openai",
                "mode": "server_managed",
            })
        });

    let _ = app.emit("ai_pipeline_status_update", &payload);
    let _ = app.emit(
        "meetings_changed",
        serde_json::json!({
            "meetingId": meeting_id,
            "reason": format!("ai_analysis_regenerated_{}", target),
        }),
    );

    Ok(payload)
}

#[tauri::command]
pub fn set_app_preference(
    db: State<'_, Database>,
    key: String,
    value: String,
) -> Result<(), String> {
    let trimmed_key = key.trim();
    if trimmed_key.is_empty() {
        return Err("Preference key is required".to_string());
    }

    db.set_setting(trimmed_key.to_string(), value)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_app_preference(db: State<'_, Database>, key: String) -> Result<Option<String>, String> {
    let trimmed_key = key.trim();
    if trimmed_key.is_empty() {
        return Err("Preference key is required".to_string());
    }

    db.get_setting(trimmed_key.to_string())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_audio_input_device(db: State<'_, Database>, name: String) -> Result<(), String> {
    db.set_setting("audio_input_device".to_string(), name)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_audio_input_device(db: State<'_, Database>) -> Result<Option<String>, String> {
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
    if let Some(api_key) = crate::auth::store::load_deepgram_api_key_for_runtime(&db)? {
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

    let mut pipeline = audio_state
        .lock()
        .map_err(|e| format!("Lock error: {}", e))?;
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

    let mut pipeline = audio_state
        .lock()
        .map_err(|e| format!("Lock error: {}", e))?;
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
        let default_device_name = host
            .default_input_device()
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
    let summaries = db
        .get_summaries(meeting_id.clone())
        .map_err(|e| e.to_string())?;
    let highlights = db
        .get_highlights(meeting_id.clone())
        .map_err(|e| e.to_string())?;
    let action_items = db.get_action_items(meeting_id).map_err(|e| e.to_string())?;

    Ok(serde_json::json!({
        "summaries": summaries,
        "highlights": highlights,
        "action_items": action_items,
    }))
}

#[tauri::command]
pub fn update_action_item(
    app: AppHandle,
    db: State<'_, Database>,
    id: String,
    status: String,
) -> Result<(), String> {
    db.update_action_item_status(id, status)
        .map_err(|e| e.to_string())?;
    let _ = app.emit(
        "meetings_changed",
        serde_json::json!({
            "reason": "action_item_updated",
        }),
    );
    Ok(())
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
pub fn get_all_meetings(db: State<'_, Database>) -> Result<Vec<serde_json::Value>, String> {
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
    app: AppHandle,
    db: State<'_, Database>,
    meeting_id: String,
    summary: String,
) -> Result<(), String> {
    db.update_meeting_summary(meeting_id.clone(), summary.clone())
        .map_err(|e| e.to_string())?;

    // Phase 8: Memorize the manually updated summary
    if let Some(memory_state) =
        app.try_state::<std::sync::Mutex<crate::engine::memory::MemoryEngine>>()
    {
        if let Ok(mut memory) = memory_state.lock() {
            memory.memorize_summary(&db, &meeting_id, &summary);
        }
    }

    let _ = app.emit(
        "meetings_changed",
        serde_json::json!({
            "meetingId": meeting_id,
            "reason": "summary_updated",
        }),
    );
    crate::cloud_sync::queue_edit_upload(&app, &meeting_id);

    Ok(())
}

#[tauri::command]
pub fn update_meeting_tags(
    app: AppHandle,
    db: State<'_, Database>,
    meeting_id: String,
    tags: Vec<String>,
) -> Result<(), String> {
    db.update_meeting_tags(meeting_id.clone(), tags)
        .map_err(|e| e.to_string())?;

    let _ = app.emit(
        "meetings_changed",
        serde_json::json!({
            "meetingId": meeting_id,
            "reason": "tags_updated",
        }),
    );

    Ok(())
}

#[tauri::command]
pub async fn end_meeting(
    app: AppHandle,
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<(), String> {
    db.end_meeting(meeting_id.clone())
        .map_err(|e| e.to_string())?;

    // Phase 8: Memorize the final combined meeting summary on end
    if let Ok(detail) = db.get_meeting_detail(meeting_id.clone()) {
        if let Some(summaries) = detail["summaries"].as_array() {
            let combined = summaries
                .iter()
                .filter_map(|s| s["summary"].as_str())
                .collect::<Vec<_>>()
                .join("\n\n");

            if !combined.is_empty() {
                if let Some(memory_state) =
                    app.try_state::<std::sync::Mutex<crate::engine::memory::MemoryEngine>>()
                {
                    if let Ok(mut memory) = memory_state.lock() {
                        memory.memorize_summary(&db, &meeting_id, &combined);
                    }
                }
            }
        }
    }

    let _ = persist_meeting_archive(&db, &meeting_id);
    let _ = crate::workspace_sync::enqueue_meeting_status(&db, &meeting_id, "processing");
    let _ = crate::workspace_sync::process_sync_queue(&db).await;

    let _ = app.emit(
        "meetings_changed",
        serde_json::json!({
            "meetingId": meeting_id,
            "reason": "completed",
        }),
    );

    Ok(())
}

#[tauri::command]
pub fn get_meeting_audio_path(
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<Option<String>, String> {
    db.get_meeting_audio_path(meeting_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn export_meeting_markdown(
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<String, String> {
    let (markdown, _) = persist_markdown_export(&db, &meeting_id)?;
    Ok(markdown)
}

#[tauri::command]
pub fn export_meeting_pdf(db: State<'_, Database>, meeting_id: String) -> Result<String, String> {
    export_meeting_pdf_to_archive(&db, &meeting_id)
}

#[tauri::command]
pub fn set_meeting_context_links(
    app: AppHandle,
    db: State<'_, Database>,
    meeting_id: String,
    linked_meeting_ids: Vec<String>,
) -> Result<Vec<serde_json::Value>, String> {
    db.replace_meeting_context_links(meeting_id.clone(), linked_meeting_ids)
        .map_err(|e| e.to_string())?;
    let links = db
        .get_meeting_context_links(meeting_id.clone())
        .map_err(|e| e.to_string())?;
    let _ = app.emit(
        "meetings_changed",
        serde_json::json!({
            "meetingId": meeting_id,
            "reason": "linked_meetings_updated",
        }),
    );
    Ok(links)
}

#[tauri::command]
pub fn get_meeting_context_links(
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<Vec<serde_json::Value>, String> {
    db.get_meeting_context_links(meeting_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_recording_dashboard_stats(
    app: AppHandle,
    db: State<'_, Database>,
) -> Result<serde_json::Value, String> {
    let meetings = db.get_all_meetings().map_err(|e| e.to_string())?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;
    let temp_dir = app_data_dir.join("temp");
    let export_dir = app_data_dir.join("exports");
    let notion_export_dir = export_dir.join("notion");
    let local_storage_bytes = directory_size_bytes(&app_data_dir);
    let audio_storage_bytes = directory_size_bytes(&temp_dir);
    let export_storage_bytes = directory_size_bytes(&export_dir);
    let notion_export_bytes = directory_size_bytes(&notion_export_dir);
    let database_bytes = app_data_dir
        .join("nextstop_ai.sqlite")
        .metadata()
        .map(|metadata| metadata.len())
        .unwrap_or(0);

    let total_duration_hours = meetings
        .iter()
        .map(|meeting| {
            let start = meeting["startTime"]
                .as_str()
                .and_then(|value| chrono::DateTime::parse_from_rfc3339(value).ok())
                .map(|value| value.with_timezone(&chrono::Utc));
            let end = meeting["endTime"]
                .as_str()
                .and_then(|value| chrono::DateTime::parse_from_rfc3339(value).ok())
                .map(|value| value.with_timezone(&chrono::Utc));

            match (start, end) {
                (Some(start), Some(end)) if end > start => {
                    (end - start).num_seconds() as f64 / 3600.0
                }
                _ => 0.0,
            }
        })
        .sum::<f64>();

    let latest_meeting_at = meetings
        .iter()
        .filter_map(|meeting| meeting["startTime"].as_str())
        .max()
        .map(|value| value.to_string());

    let notion_connected = as_non_empty(
        db.get_setting("notion_access_token".to_string())
            .map_err(|e| e.to_string())?,
    )
    .is_some();
    let (google_connected, _, _) = get_google_connection_state(&db)?;
    let connected_apps = usize::from(notion_connected) + usize::from(google_connected);
    let audio_input_device = as_non_empty(
        db.get_setting("audio_input_device".to_string())
            .map_err(|e| e.to_string())?,
    );
    let (total_storage_bytes, free_storage_bytes) = drive_space_bytes(&app_data_dir)
        .map(|(total, free)| (Some(total), Some(free)))
        .unwrap_or((None, None));

    Ok(serde_json::json!({
        "localStorageBytes": local_storage_bytes,
        "audioStorageBytes": audio_storage_bytes,
        "exportStorageBytes": export_storage_bytes,
        "notionExportBytes": notion_export_bytes,
        "databaseBytes": database_bytes,
        "totalStorageBytes": total_storage_bytes,
        "freeStorageBytes": free_storage_bytes,
        "recordingsStored": meetings.len(),
        "hoursCaptured": total_duration_hours,
        "lastSessionAt": latest_meeting_at,
        "connectedApps": connected_apps,
        "audioInputDevice": audio_input_device,
    }))
}

fn remove_meeting_local_files(app: &AppHandle, meeting_id: &str) -> Result<(), String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;

    let temp_dir = app_data_dir.join("temp");
    if let Ok(entries) = std::fs::read_dir(&temp_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            if name.starts_with(&format!("{}_", meeting_id))
                && (name.ends_with(".wav") || name.ends_with(".json"))
            {
                let _ = std::fs::remove_file(path);
            }
        }
    }

    let notion_export_dir = app_data_dir.join("exports").join("notion");
    if let Ok(entries) = std::fs::read_dir(&notion_export_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            if name.starts_with(&format!("{}-", meeting_id)) && name.ends_with(".md") {
                let _ = std::fs::remove_file(path);
            }
        }
    }

    if let Ok(archive_dir) = meeting_documents_root().map(|root| root.join(meeting_id)) {
        if archive_dir.exists() {
            let _ = std::fs::remove_dir_all(archive_dir);
        }
    }

    Ok(())
}

#[tauri::command]
pub fn delete_meeting_permanently(
    app: AppHandle,
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<(), String> {
    // A synced meeting stays in the web Library; remember it so the next
    // cloud pull does not copy it back onto this PC.
    crate::cloud_sync::record_tombstone(&db, &meeting_id)?;
    db.delete_meeting_permanently(meeting_id.clone())
        .map_err(|e| e.to_string())?;
    remove_meeting_local_files(&app, &meeting_id)?;
    let _ = app.emit("meetings_changed", ());
    let _ = app.emit("notion_sync_history_changed", ());
    Ok(())
}

// ── Phase 7: Integration Commands ──

#[tauri::command]
pub fn get_integration_status(db: State<'_, Database>) -> Result<Vec<serde_json::Value>, String> {
    let mut statuses = Vec::new();

    // Check Notion
    let notion_connected = as_non_empty(
        db.get_setting("notion_access_token".to_string())
            .map_err(|e| e.to_string())?,
    )
    .is_some();
    let notion_workspace = as_non_empty(
        db.get_setting("notion_workspace_name".to_string())
            .map_err(|e| e.to_string())?,
    );

    statuses.push(serde_json::json!({
        "provider": "notion",
        "connected": notion_connected,
        "workspaceName": notion_workspace,
    }));

    // Check Google
    let (google_connected, google_needs_reconnect, google_warning) =
        get_google_connection_state(&db)?;

    statuses.push(serde_json::json!({
        "provider": "google_calendar",
        "connected": google_connected,
        "needsReconnect": google_needs_reconnect,
        "warningMessage": google_warning,
    }));

    Ok(statuses)
}

#[tauri::command]
pub fn save_integration_credentials(
    _db: State<'_, Database>,
    _provider: String,
    _client_id: String,
    _client_secret: String,
) -> Result<(), String> {
    // No longer needed — credentials are embedded in the app
    // and secrets are stored in Supabase Edge Function env vars.
    Ok(())
}

#[tauri::command]
pub fn is_notion_connected(db: State<'_, Database>) -> Result<bool, String> {
    Ok(as_non_empty(
        db.get_setting("notion_access_token".to_string())
            .map_err(|e| e.to_string())?,
    )
    .is_some())
}

#[tauri::command]
pub fn is_google_connected(db: State<'_, Database>) -> Result<bool, String> {
    let (connected, _, _) = get_google_connection_state(&db)?;
    Ok(connected)
}

#[tauri::command]
pub async fn connect_notion(app: AppHandle) -> Result<(), String> {
    let url = get_notion_oauth_url(app).await?;
    open::that(url).map_err(|e| format!("Failed to open browser: {}", e))
}

#[tauri::command]
pub async fn connect_google(app: AppHandle) -> Result<(), String> {
    let url = get_google_oauth_url(app).await?;
    open::that(url).map_err(|e| format!("Failed to open browser: {}", e))
}

#[tauri::command]
pub fn disconnect_notion(db: State<'_, Database>) -> Result<(), String> {
    disconnect_integration(db, "notion".to_string())
}

#[tauri::command]
pub fn disconnect_google(db: State<'_, Database>) -> Result<(), String> {
    disconnect_integration(db, "google_calendar".to_string())
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    open::that(url).map_err(|e| format!("Failed to open URL: {}", e))
}

#[tauri::command]
pub fn get_capture_diagnostics(app: AppHandle) -> Result<CaptureDiagnosticsReport, String> {
    crate::capture_diagnostics::collect(&app)
}

#[tauri::command]
pub fn open_capture_lab_window(app: AppHandle) -> Result<(), String> {
    crate::capture_diagnostics::open_lab_window(&app)
}

#[tauri::command]
pub async fn list_notion_databases(
    db: State<'_, Database>,
) -> Result<Vec<serde_json::Value>, String> {
    get_notion_databases(db).await
}

#[tauri::command]
pub async fn list_notion_destinations(
    db: State<'_, Database>,
) -> Result<Vec<serde_json::Value>, String> {
    let token = as_non_empty(
        db.get_setting("notion_access_token".to_string())
            .map_err(|e| e.to_string())?,
    )
    .ok_or("Notion not connected")?;

    let destinations = crate::integrations::notion::list_notion_destinations(&token).await?;

    Ok(destinations
        .into_iter()
        .map(|destination| {
            serde_json::json!({
                "id": destination.id,
                "title": destination.title,
                "kind": destination.kind,
                "url": destination.url,
            })
        })
        .collect())
}

#[tauri::command]
pub async fn get_notion_oauth_url(app: AppHandle) -> Result<String, String> {
    crate::engine::oauth::ensure_server_running(app.clone()).await;
    let state = app
        .state::<crate::engine::oauth::OAuthFlowStore>()
        .register_notion_flow();
    Ok(crate::integrations::notion::build_notion_oauth_url(
        crate::engine::oauth::notion_redirect_uri().as_deref(),
        &state,
    ))
}

#[tauri::command]
pub async fn get_notion_databases(
    db: State<'_, Database>,
) -> Result<Vec<serde_json::Value>, String> {
    let token = as_non_empty(
        db.get_setting("notion_access_token".to_string())
            .map_err(|e| e.to_string())?,
    )
    .ok_or("Notion not connected")?;

    let databases = crate::integrations::notion::list_notion_databases(&token).await?;

    Ok(databases
        .into_iter()
        .map(|d| {
            serde_json::json!({
                "id": d.id,
                "title": d.title,
            })
        })
        .collect())
}

#[tauri::command]
pub fn set_notion_config(
    db: State<'_, Database>,
    parent_page_id: Option<String>,
    parent_page_title: Option<String>,
    page_title_template: Option<String>,
    include_transcript: bool,
    include_summary: bool,
    include_highlights: bool,
    include_decisions: bool,
    include_action_items: bool,
    include_risks: bool,
    include_follow_up_context: bool,
    include_tags: bool,
    auto_follow_up_detection: bool,
) -> Result<(), String> {
    let sanitized_parent_page_id = parent_page_id
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let sanitized_parent_page_title = parent_page_title
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());

    if let Some(title) = sanitized_parent_page_title.as_deref() {
        if !crate::integrations::notion::is_allowed_notion_parent_page(title) {
            return Err(format!(
                "Only Notion pages whose title starts with {} can be used as parent pages.",
                crate::integrations::notion::NEXTSTOP_PARENT_PREFIX
            ));
        }
    }

    db.set_setting(
        "notion_parent_page".to_string(),
        sanitized_parent_page_id.unwrap_or_default(),
    )
    .map_err(|e| e.to_string())?;
    db.set_setting(
        "notion_parent_page_title".to_string(),
        sanitized_parent_page_title.unwrap_or_default(),
    )
    .map_err(|e| e.to_string())?;
    db.set_setting(
        "notion_page_title_template".to_string(),
        page_title_template.unwrap_or_else(|| "{meeting_title} - {date}".to_string()),
    )
    .map_err(|e| e.to_string())?;
    db.set_setting(
        "notion_include_transcript".to_string(),
        include_transcript.to_string(),
    )
    .map_err(|e| e.to_string())?;
    db.set_setting(
        "notion_include_summary".to_string(),
        include_summary.to_string(),
    )
    .map_err(|e| e.to_string())?;
    db.set_setting(
        "notion_include_highlights".to_string(),
        include_highlights.to_string(),
    )
    .map_err(|e| e.to_string())?;
    db.set_setting(
        "notion_include_decisions".to_string(),
        include_decisions.to_string(),
    )
    .map_err(|e| e.to_string())?;
    db.set_setting(
        "notion_include_action_items".to_string(),
        include_action_items.to_string(),
    )
    .map_err(|e| e.to_string())?;
    db.set_setting(
        "notion_include_risks".to_string(),
        include_risks.to_string(),
    )
    .map_err(|e| e.to_string())?;
    db.set_setting(
        "notion_include_follow_up_context".to_string(),
        include_follow_up_context.to_string(),
    )
    .map_err(|e| e.to_string())?;
    db.set_setting("notion_include_tags".to_string(), include_tags.to_string())
        .map_err(|e| e.to_string())?;
    db.set_setting(
        "notion_auto_follow_up_detection".to_string(),
        auto_follow_up_detection.to_string(),
    )
    .map_err(|e| e.to_string())?;
    db.set_setting("notion_meeting_db".to_string(), String::new())
        .map_err(|e| e.to_string())?;
    db.set_setting("notion_meeting_db_title".to_string(), String::new())
        .map_err(|e| e.to_string())?;
    db.set_setting("notion_tasks_db".to_string(), String::new())
        .map_err(|e| e.to_string())?;
    db.set_setting("notion_tasks_db_title".to_string(), String::new())
        .map_err(|e| e.to_string())?;
    db.set_setting("notion_decisions_db".to_string(), String::new())
        .map_err(|e| e.to_string())?;
    db.set_setting("notion_decisions_db_title".to_string(), String::new())
        .map_err(|e| e.to_string())?;
    db.set_setting("notion_meeting_field_map".to_string(), "{}".to_string())
        .map_err(|e| e.to_string())?;
    db.set_setting("notion_task_field_map".to_string(), "{}".to_string())
        .map_err(|e| e.to_string())?;
    db.set_setting("notion_decision_field_map".to_string(), "{}".to_string())
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_notion_config(db: State<'_, Database>) -> Result<serde_json::Value, String> {
    let config = get_notion_sync_config(&db)?;

    Ok(serde_json::json!({
        "parentPageId": config.parent_page_id,
        "parentPageTitle": config.parent_page_title,
        "pageTitleTemplate": config.page_title_template,
        "includeTranscript": config.render_options.include_transcript,
        "includeSummary": config.render_options.include_summary,
        "includeHighlights": config.render_options.include_highlights,
        "includeDecisions": config.render_options.include_decisions,
        "includeActionItems": config.render_options.include_action_items,
        "includeRisks": config.render_options.include_risks,
        "includeFollowUpContext": config.render_options.include_follow_up_context,
        "includeTags": config.render_options.include_tags,
        "autoFollowUpDetection": config.render_options.auto_follow_up_detection,
    }))
}

#[tauri::command]
pub async fn preview_notion_export(
    app: AppHandle,
    db: State<'_, Database>,
    meeting_id: String,
    parent_page_id: Option<String>,
    parent_page_title: Option<String>,
    page_title: Option<String>,
) -> Result<serde_json::Value, String> {
    let token = as_non_empty(
        db.get_setting("notion_access_token".to_string())
            .map_err(|e| e.to_string())?,
    )
    .ok_or("Notion not connected")?;
    let config = get_notion_sync_config(&db)?;
    let overrides = crate::integrations::notion::NotionExportOverrides {
        parent_page_id,
        parent_page_title,
        page_title,
    };
    let preview = crate::integrations::notion::build_export_preview(
        &app,
        &db,
        &token,
        &meeting_id,
        &config,
        Some(&overrides),
    )
    .await?;
    Ok(serde_json::json!({
        "meetingTitle": preview.meeting_title,
        "pageTitle": preview.page_title,
        "markdown": preview.markdown,
        "markdownPath": preview.markdown_path,
        "destinationSummary": preview.destination_summary,
        "structuredSummary": preview.structured_summary,
        "stats": preview.stats,
        "sectionPresence": preview.section_presence,
        "warnings": preview.warnings,
        "readyToSync": preview.ready_to_sync,
        "tags": preview.tags,
    }))
}

#[tauri::command]
pub fn get_notion_sync_history(db: State<'_, Database>) -> Result<Vec<serde_json::Value>, String> {
    db.list_integration_exports("notion".to_string(), 12)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn export_to_notion(
    app: AppHandle,
    db: State<'_, Database>,
    meeting_id: String,
    parent_page_id: Option<String>,
    parent_page_title: Option<String>,
    page_title: Option<String>,
) -> Result<serde_json::Value, String> {
    let token = as_non_empty(
        db.get_setting("notion_access_token".to_string())
            .map_err(|e| e.to_string())?,
    )
    .ok_or("Notion not connected")?;
    let config = get_notion_sync_config(&db)?;
    let overrides = crate::integrations::notion::NotionExportOverrides {
        parent_page_id,
        parent_page_title,
        page_title,
    };
    let preview = crate::integrations::notion::build_export_preview(
        &app,
        &db,
        &token,
        &meeting_id,
        &config,
        Some(&overrides),
    )
    .await?;
    if !preview.ready_to_sync {
        return Err(preview
            .warnings
            .first()
            .cloned()
            .unwrap_or_else(|| "Notion export is not ready to sync.".to_string()));
    }
    let meeting_title = preview.meeting_title.clone();
    let page_title = preview.page_title.clone();
    let markdown_path = preview.markdown_path.clone();
    let export_id = uuid::Uuid::new_v4().to_string();
    match crate::integrations::notion::export_to_notion(
        &token,
        &config,
        &db,
        meeting_id.clone(),
        Some(&overrides),
    )
    .await
    {
        Ok(result) => {
            let payload = serde_json::json!({
                "meetingId": meeting_id,
                "meetingTitle": meeting_title,
                "pageTitle": page_title,
                "markdownPath": markdown_path,
                "destinationSummary": preview.destination_summary,
                "structuredSummary": preview.structured_summary,
                "stats": preview.stats,
                "sectionPresence": preview.section_presence,
                "tags": preview.tags,
                "externalUrl": result.external_url,
            });

            db.save_integration_export(
                export_id.clone(),
                meeting_id.clone(),
                "notion".to_string(),
                result.external_id.clone(),
                "success".to_string(),
                payload.to_string(),
            )
            .map_err(|e| e.to_string())?;
            let _ = crate::workspace_sync::enqueue_export_sync(&db, &meeting_id, &export_id);
            let _ = crate::workspace_sync::process_sync_queue(&db).await;

            let _ = app.emit("notion_sync_history_changed", ());

            Ok(serde_json::json!({
                "success": result.success,
                "externalId": result.external_id,
                "externalUrl": result.external_url,
                "message": result.message,
            }))
        }
        Err(error) => {
            let payload = serde_json::json!({
                "meetingId": meeting_id,
                "meetingTitle": meeting_title,
                "pageTitle": page_title,
                "markdownPath": markdown_path,
                "destinationSummary": preview.destination_summary,
                "structuredSummary": preview.structured_summary,
                "stats": preview.stats,
                "sectionPresence": preview.section_presence,
                "tags": preview.tags,
                "error": error,
            });

            db.save_integration_export(
                export_id.clone(),
                meeting_id.clone(),
                "notion".to_string(),
                None,
                "failed".to_string(),
                payload.to_string(),
            )
            .map_err(|e| e.to_string())?;
            let _ = crate::workspace_sync::enqueue_export_sync(&db, &meeting_id, &export_id);
            let _ = crate::workspace_sync::process_sync_queue(&db).await;

            let _ = app.emit("notion_sync_history_changed", ());
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn retry_notion_export(
    app: AppHandle,
    db: State<'_, Database>,
    meeting_id: String,
) -> Result<serde_json::Value, String> {
    export_to_notion(app, db, meeting_id, None, None, None).await
}

#[tauri::command]
pub async fn get_google_oauth_url(app: AppHandle) -> Result<String, String> {
    crate::engine::oauth::ensure_server_running(app.clone()).await;
    let (state, code_challenge) = app
        .state::<crate::engine::oauth::OAuthFlowStore>()
        .register_google_flow();
    Ok(crate::integrations::calendar::build_google_oauth_url(
        "http://127.0.0.1:3456/google/callback",
        &state,
        &code_challenge,
    ))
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
    let token = get_google_access_token(&db).await?;
    let calendar_id = as_non_empty(
        db.get_setting("google_calendar_id".to_string())
            .map_err(|e| e.to_string())?,
    )
    .unwrap_or_else(|| "primary".to_string());

    let result = crate::integrations::calendar::create_event(
        &token,
        &calendar_id,
        &title,
        &description,
        &start_datetime,
        &end_datetime,
        "UTC",
        attendees,
        false,
    )
    .await?;

    Ok(serde_json::json!({
        "success": result.success,
        "externalId": result.event_id,
        "message": result.message,
    }))
}

#[tauri::command]
pub async fn list_google_calendars(
    db: State<'_, Database>,
) -> Result<Vec<serde_json::Value>, String> {
    let token = get_google_access_token(&db).await?;
    let calendars = crate::integrations::calendar::list_calendars(&token).await?;

    Ok(calendars
        .into_iter()
        .map(|calendar| {
            serde_json::json!({
                "id": calendar.id,
                "summary": calendar.summary,
            })
        })
        .collect())
}

#[tauri::command]
pub fn set_google_calendar_id(db: State<'_, Database>, calendar_id: String) -> Result<(), String> {
    db.set_setting("google_calendar_id".to_string(), calendar_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_google_calendar_id(db: State<'_, Database>) -> Result<Option<String>, String> {
    db.get_setting("google_calendar_id".to_string())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn create_google_meet_event(
    app: AppHandle,
    db: State<'_, Database>,
    calendar_id: String,
    title: String,
    description: String,
    start_datetime: String,
    end_datetime: String,
    time_zone: String,
    attendees: Option<Vec<String>>,
) -> Result<serde_json::Value, String> {
    let token = get_google_access_token(&db).await?;
    let selected_calendar_id = if calendar_id.trim().is_empty() {
        "primary".to_string()
    } else {
        calendar_id.trim().to_string()
    };
    let title_for_response = title.clone();
    let description_for_response = description.clone();
    let start_for_response = start_datetime.clone();
    let end_for_response = end_datetime.clone();
    let time_zone_for_response = time_zone.clone();

    db.set_setting(
        "google_calendar_id".to_string(),
        selected_calendar_id.clone(),
    )
    .map_err(|e| e.to_string())?;

    let result = crate::integrations::calendar::create_event(
        &token,
        &selected_calendar_id,
        &title,
        &description,
        &start_datetime,
        &end_datetime,
        &time_zone,
        attendees.clone(),
        true,
    )
    .await?;

    let local_id = uuid::Uuid::new_v4().to_string();
    let attendees_json = attendees.and_then(|items| serde_json::to_string(&items).ok());
    let attendees_json_for_response = attendees_json.clone();

    db.insert_scheduled_meeting(
        local_id.clone(),
        "google_calendar".to_string(),
        selected_calendar_id.clone(),
        result.event_id.clone(),
        result.html_link.clone(),
        result.meet_link.clone(),
        title,
        if description.trim().is_empty() {
            None
        } else {
            Some(description)
        },
        start_datetime,
        end_datetime,
        time_zone,
        attendees_json,
        result
            .status
            .clone()
            .unwrap_or_else(|| "confirmed".to_string()),
    )
    .map_err(|e| e.to_string())?;

    let _ = app.emit(
        "scheduled_meetings_changed",
        serde_json::json!({
            "provider": "google_calendar",
            "scheduledMeetingId": local_id,
            "externalEventId": result.event_id,
        }),
    );

    Ok(serde_json::json!({
        "id": local_id,
        "provider": "google_calendar",
        "calendarId": selected_calendar_id,
        "externalEventId": result.event_id,
        "externalEventUrl": result.html_link,
        "externalMeetUrl": result.meet_link,
        "title": title_for_response,
        "description": if description_for_response.trim().is_empty() { None::<String> } else { Some(description_for_response) },
        "startTime": start_for_response,
        "endTime": end_for_response,
        "timeZone": time_zone_for_response,
        "attendeesJson": attendees_json_for_response,
        "message": result.message,
        "status": result.status.unwrap_or_else(|| "confirmed".to_string()),
        "success": result.success,
    }))
}

#[tauri::command]
pub fn get_scheduled_meetings(
    db: State<'_, Database>,
    provider: Option<String>,
) -> Result<Vec<serde_json::Value>, String> {
    db.get_scheduled_meetings(provider)
        .map_err(|e| e.to_string())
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
        app,
        id.clone(),
        message,
        title,
        delay_seconds,
    );
    Ok(id)
}

#[tauri::command]
pub async fn generate_email_draft(
    db: State<'_, Database>,
    gateway_session: State<'_, Mutex<crate::api::ai_gateway::GatewaySessionState>>,
    meeting_id: String,
) -> Result<serde_json::Value, String> {
    if let Ok(payload) =
        crate::api::ai_gateway::fetch_ai_email_draft(&db, &gateway_session, &meeting_id).await
    {
        if let Ok(artifacts) =
            crate::api::ai_gateway::fetch_ai_artifacts(&db, &gateway_session, &meeting_id).await
        {
            apply_ai_artifact_bundle(&db, &meeting_id, &artifacts)?;
        }
        if let Some(email_draft) = payload["email_draft"].as_object() {
            return Ok(serde_json::json!({
                "subject": email_draft.get("subject").and_then(|value| value.as_str()).unwrap_or_default(),
                "body": email_draft.get("body").and_then(|value| value.as_str()).unwrap_or_default(),
                "suggestedRecipients": Vec::<String>::new(),
                "source": "ai",
            }));
        }
    }

    let sender = db
        .get_setting("user_name".to_string())
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| "Meeting Organizer".to_string());

    let draft = crate::integrations::email::generate_email_draft(&db, meeting_id, &sender)
        .map_err(|e| e.to_string())?;

    Ok(serde_json::json!({
        "subject": draft.subject,
        "body": draft.body,
        "suggestedRecipients": draft.suggested_recipients,
        "source": "fallback",
    }))
}

#[tauri::command]
pub fn open_mailto(recipients: Vec<String>, subject: String, body: String) -> Result<(), String> {
    let uri = crate::integrations::email::build_mailto_uri(&recipients, &subject, &body);
    open::that(&uri).map_err(|e| format!("Failed to open email client: {}", e))
}

#[tauri::command]
pub fn disconnect_integration(db: State<'_, Database>, provider: String) -> Result<(), String> {
    let keys = match provider.as_str() {
        "notion" => vec![
            "notion_access_token",
            "notion_workspace_name",
            "notion_client_id",
            "notion_client_secret",
            "notion_meeting_db",
            "notion_tasks_db",
        ],
        "google_calendar" => vec![
            "google_access_token",
            "google_access_token_expires_at",
            "google_refresh_token_backup",
            "google_connection_warning",
            "google_client_id",
            "google_client_secret",
            "google_calendar_id",
        ],
        _ => return Err(format!("Unknown provider: {}", provider)),
    };

    for key in keys {
        // Delete by setting empty — or we could add a delete method
        let _ = db.set_setting(key.to_string(), String::new());
    }

    if provider == "google_calendar" {
        let _ = crate::integrations::google_auth::delete_google_refresh_token(&db);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{export_meeting_pdf_to_archive, persist_markdown_export, persist_meeting_archive};
    use crate::db::Database;
    use std::path::PathBuf;

    fn test_root(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("{name}-{}", uuid::Uuid::new_v4()))
    }

    fn test_db_path() -> PathBuf {
        std::env::temp_dir().join(format!(
            "nextstop-commands-test-{}.sqlite",
            uuid::Uuid::new_v4()
        ))
    }

    fn seed_meeting(db: &Database, meeting_id: &str) {
        db.create_meeting(meeting_id.to_string(), "Weekly Product Sync".to_string())
            .unwrap();
        db.append_transcript_chunk(
            format!("{meeting_id}-chunk-1"),
            meeting_id.to_string(),
            0.0,
            12000.0,
            "You".to_string(),
            "We need to finalize the launch checklist.".to_string(),
        )
        .unwrap();
        db.update_meeting_tags(
            meeting_id.to_string(),
            vec!["Product".to_string(), "Follow-up".to_string()],
        )
        .unwrap();
        db.end_meeting(meeting_id.to_string()).unwrap();
        db.upsert_meeting_synthesis(
            meeting_id.to_string(),
            "Aligned on launch readiness.".to_string(),
            "Aligned on launch readiness, owners, and follow-ups.".to_string(),
            vec!["Checklist due Friday".to_string()],
            Some("Weekly Product Sync Follow-Up".to_string()),
            Some("Thanks all. Here are the next steps.".to_string()),
            Some("gpt-4o-mini".to_string()),
            Some("gpt-4o-mini".to_string()),
            Some("phase6-analysis-v1".to_string()),
            Some(1200),
            Some(600),
            Some(600),
            Some(0.12),
        )
        .unwrap();
        db.replace_action_items(
            meeting_id.to_string(),
            vec![(
                "Finalize launch checklist".to_string(),
                Some("Alicia".to_string()),
                Some("2026-03-19".to_string()),
            )],
        )
        .unwrap();
    }

    #[test]
    fn archive_helpers_write_local_artifacts_and_registry_paths() {
        let db = Database::from_path(test_db_path()).unwrap();
        let archive_root = test_root("nextstop-archive-root");
        std::env::set_var("NEXTSTOP_MEETING_ARCHIVE_ROOT", &archive_root);

        seed_meeting(&db, "meeting-archive");

        let files = persist_meeting_archive(&db, "meeting-archive").unwrap();
        let transcript_path = archive_root.join("meeting-archive").join("transcript.txt");
        let metadata_path = archive_root.join("meeting-archive").join("meeting.json");

        assert!(transcript_path.exists());
        assert!(metadata_path.exists());
        assert_eq!(
            files["transcriptTxtPath"],
            transcript_path.to_string_lossy().to_string()
        );
        assert_eq!(
            files["metadataJsonPath"],
            metadata_path.to_string_lossy().to_string()
        );

        let (_, markdown_path) = persist_markdown_export(&db, "meeting-archive").unwrap();
        assert!(PathBuf::from(&markdown_path).exists());

        let pdf_path = export_meeting_pdf_to_archive(&db, "meeting-archive").unwrap();
        assert!(PathBuf::from(&pdf_path).exists());

        let registry = db
            .get_meeting_file_registry("meeting-archive".to_string())
            .unwrap()
            .unwrap();
        assert_eq!(registry["markdownPath"], markdown_path);
        assert_eq!(registry["pdfPath"], pdf_path);

        std::env::remove_var("NEXTSTOP_MEETING_ARCHIVE_ROOT");
    }
}
