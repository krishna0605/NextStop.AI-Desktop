use crate::db::Database;
use crate::integrations::notion_formatter::{
    build_markdown, build_notion_blocks, build_page_title, build_stats, build_structured_export,
    NotionRenderOptions, StructuredMeetingStats,
};
use base64::Engine;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const NOTION_AUTH_URL: &str = "https://api.notion.com/v1/oauth/authorize";
const NOTION_API_BASE: &str = "https://api.notion.com/v1";
const NOTION_API_VERSION: &str = "2022-06-28";
pub const NEXTSTOP_PARENT_PREFIX: &str = "NextStopAI";

#[derive(Debug, Serialize, Deserialize)]
pub struct NotionTokenResponse {
    pub access_token: String,
    pub workspace_name: Option<String>,
    pub workspace_id: Option<String>,
    pub bot_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct NotionDatabase {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotionDestination {
    pub id: String,
    pub title: String,
    pub kind: String,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotionSyncConfig {
    pub parent_page_id: Option<String>,
    pub parent_page_title: Option<String>,
    pub page_title_template: String,
    pub render_options: NotionRenderOptions,
}

impl Default for NotionSyncConfig {
    fn default() -> Self {
        Self {
            parent_page_id: None,
            parent_page_title: None,
            page_title_template: "{meeting_title} - {date}".to_string(),
            render_options: NotionRenderOptions::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotionExportOverrides {
    pub parent_page_id: Option<String>,
    pub parent_page_title: Option<String>,
    pub page_title: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct NotionPreviewData {
    pub meeting_title: String,
    pub page_title: String,
    pub markdown: String,
    pub markdown_path: String,
    pub destination_summary: String,
    pub structured_summary: String,
    pub stats: StructuredMeetingStats,
    pub section_presence: serde_json::Value,
    pub warnings: Vec<String>,
    pub ready_to_sync: bool,
    pub tags: Vec<String>,
}

pub const NOTION_CLIENT_ID: &str = "321d872b-594c-81e1-b8f8-00370a9c72cc";

fn encode_component(value: &str) -> String {
    value
        .replace('%', "%25")
        .replace(' ', "%20")
        .replace(':', "%3A")
        .replace('/', "%2F")
        .replace('?', "%3F")
        .replace('&', "%26")
        .replace('=', "%3D")
        .replace('+', "%2B")
}

fn extract_notion_page_title(page: &serde_json::Value) -> String {
    if let Some(properties) = page["properties"].as_object() {
        for property in properties.values() {
            if property["type"].as_str() == Some("title") {
                if let Some(text) = property["title"]
                    .as_array()
                    .and_then(|titles| titles.first())
                    .and_then(|title| title["plain_text"].as_str())
                {
                    if !text.trim().is_empty() {
                        return text.to_string();
                    }
                }
            }
        }
    }

    page["parent"]["page_id"]
        .as_str()
        .map(|_| "Untitled page".to_string())
        .unwrap_or_else(|| "Untitled".to_string())
}

pub fn is_allowed_notion_parent_page(title: &str) -> bool {
    title.starts_with(NEXTSTOP_PARENT_PREFIX)
}

fn slugify(value: &str) -> String {
    let mut slug = String::new();
    let mut previous_dash = false;

    for ch in value.chars() {
        let normalized = if ch.is_ascii_alphanumeric() {
            previous_dash = false;
            ch.to_ascii_lowercase().to_string()
        } else if previous_dash {
            String::new()
        } else {
            previous_dash = true;
            "-".to_string()
        };

        slug.push_str(&normalized);
    }

    slug.trim_matches('-').to_string()
}

fn build_destination_summary(
    config: &NotionSyncConfig,
    overrides: Option<&NotionExportOverrides>,
) -> String {
    let page_title = overrides
        .and_then(|value| value.parent_page_title.as_deref())
        .or_else(|| config.parent_page_title.as_deref())
        .unwrap_or("Not configured");

    format!("Parent page: {}", page_title)
}

fn preview_summary_label(stats: &StructuredMeetingStats) -> String {
    format!(
        "Metadata: {} | Highlights: {} | Decisions: {} | Action Items: {}",
        stats.metadata_count, stats.highlight_count, stats.decision_count, stats.action_item_count
    )
}

fn section_presence(
    export: &crate::integrations::notion_formatter::StructuredMeetingExport,
    config: &NotionSyncConfig,
) -> serde_json::Value {
    serde_json::json!({
        "metadata": !export.metadata.is_empty(),
        "tags": config.render_options.include_tags && !export.tags.is_empty(),
        "highlights": config.render_options.include_highlights && !export.highlights.is_empty(),
        "decisions": config.render_options.include_decisions && !export.decisions.is_empty(),
        "actionItems": config.render_options.include_action_items && !export.action_items.is_empty(),
        "risks": config.render_options.include_risks && !export.risks_and_blockers.is_empty(),
        "followUpContext": config.render_options.include_follow_up_context && !export.follow_up_context.is_empty(),
        "transcript": config.render_options.include_transcript && !export.transcript_lines.is_empty(),
    })
}

fn validate_basic_config(
    config: &NotionSyncConfig,
    overrides: Option<&NotionExportOverrides>,
) -> Vec<String> {
    let mut warnings = Vec::new();
    let parent_page_id = overrides
        .and_then(|value| value.parent_page_id.as_deref())
        .or_else(|| config.parent_page_id.as_deref())
        .unwrap_or("");

    if parent_page_id.trim().is_empty() {
        warnings.push(format!(
            "Choose a {} page for page-only Notion sync.",
            NEXTSTOP_PARENT_PREFIX
        ));
    }

    let parent_page_title = overrides
        .and_then(|value| value.parent_page_title.as_deref())
        .or_else(|| config.parent_page_title.as_deref())
        .unwrap_or("")
        .trim();

    if !parent_page_id.trim().is_empty()
        && (parent_page_title.is_empty() || !is_allowed_notion_parent_page(parent_page_title))
    {
        warnings.push(format!(
            "Only Notion pages whose title starts with {} can be used as parent pages.",
            NEXTSTOP_PARENT_PREFIX
        ));
    }

    warnings
}

pub fn build_notion_oauth_url(redirect_uri: Option<&str>, state: &str) -> String {
    let mut url = format!(
        "{}?client_id={}&response_type=code&owner=user&state={}",
        NOTION_AUTH_URL,
        NOTION_CLIENT_ID,
        encode_component(state),
    );
    if let Some(redirect_uri) = redirect_uri {
        url.push_str("&redirect_uri=");
        url.push_str(&encode_component(redirect_uri));
    }
    url
}

pub async fn build_export_preview(
    app: &AppHandle,
    db: &Database,
    _access_token: &str,
    meeting_id: &str,
    config: &NotionSyncConfig,
    overrides: Option<&NotionExportOverrides>,
) -> Result<NotionPreviewData, String> {
    let detail = db
        .get_meeting_detail(meeting_id.to_string())
        .map_err(|e| format!("Failed to load meeting detail: {}", e))?;
    let export = build_structured_export(&detail, &config.render_options);
    let markdown = build_markdown(&export, &config.render_options);
    let stats = build_stats(&export);
    let page_title = build_page_title(
        &export,
        &config.page_title_template,
        overrides.and_then(|value| value.page_title.as_deref()),
    );
    let markdown_path = save_markdown_artifact(app, meeting_id, &page_title, &markdown)?;
    let warnings = validate_basic_config(config, overrides);

    Ok(NotionPreviewData {
        meeting_title: export.meeting_title.clone(),
        page_title,
        markdown,
        markdown_path,
        destination_summary: build_destination_summary(config, overrides),
        structured_summary: preview_summary_label(&stats),
        stats,
        section_presence: section_presence(&export, config),
        warnings: warnings.clone(),
        ready_to_sync: warnings.is_empty(),
        tags: export.tags,
    })
}

pub fn save_markdown_artifact(
    app: &AppHandle,
    meeting_id: &str,
    page_title: &str,
    markdown: &str,
) -> Result<String, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;
    let export_dir = app_dir.join("exports").join("notion");
    std::fs::create_dir_all(&export_dir)
        .map_err(|e| format!("Failed to create Notion export directory: {}", e))?;
    let slug = slugify(page_title);
    let file_name = if slug.is_empty() {
        format!("{}-meeting.md", meeting_id)
    } else {
        format!("{}-{}.md", meeting_id, slug)
    };
    let file_path = export_dir.join(file_name);
    std::fs::write(&file_path, markdown)
        .map_err(|e| format!("Failed to write markdown artifact: {}", e))?;
    Ok(file_path.to_string_lossy().to_string())
}

pub async fn exchange_notion_code(
    code: &str,
    redirect_uri: Option<&str>,
    client_secret: &str,
) -> Result<NotionTokenResponse, String> {
    let client = Client::new();
    let auth_header = format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD
            .encode(format!("{}:{}", NOTION_CLIENT_ID, client_secret))
    );
    let mut body = serde_json::json!({ "grant_type": "authorization_code", "code": code });
    if let Some(redirect_uri) = redirect_uri {
        body["redirect_uri"] = serde_json::json!(redirect_uri);
    }
    let resp = client
        .post("https://api.notion.com/v1/oauth/token")
        .header("Authorization", auth_header)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Notion token exchange HTTP failed: {}", e))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Notion token exchange error ({}): {}",
            status, body
        ));
    }
    resp.json::<NotionTokenResponse>()
        .await
        .map_err(|e| format!("Failed to parse Notion token response: {}", e))
}

pub async fn list_notion_databases(access_token: &str) -> Result<Vec<NotionDatabase>, String> {
    let client = Client::new();
    let resp = client
        .post(format!("{}/search", NOTION_API_BASE))
        .header("Authorization", format!("Bearer {}", access_token))
        .header("Notion-Version", NOTION_API_VERSION)
        .json(&serde_json::json!({ "filter": { "value": "database", "property": "object" } }))
        .send()
        .await
        .map_err(|e| format!("Notion search failed: {}", e))?;
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse Notion search: {}", e))?;
    let results = body["results"].as_array().cloned().unwrap_or_default();
    Ok(results
        .iter()
        .filter_map(|db| {
            let id = db["id"].as_str()?.to_string();
            let title = db["title"]
                .as_array()
                .and_then(|titles| titles.first())
                .and_then(|title| title["plain_text"].as_str())
                .unwrap_or("Untitled")
                .to_string();
            Some(NotionDatabase { id, title })
        })
        .collect())
}

pub async fn list_notion_destinations(
    access_token: &str,
) -> Result<Vec<NotionDestination>, String> {
    let client = Client::new();
    let resp = client
        .post(format!("{}/search", NOTION_API_BASE))
        .header("Authorization", format!("Bearer {}", access_token))
        .header("Notion-Version", NOTION_API_VERSION)
        .json(&serde_json::json!({
            "page_size": 100,
            "sort": { "direction": "descending", "timestamp": "last_edited_time" }
        }))
        .send()
        .await
        .map_err(|e| format!("Notion destination search failed: {}", e))?;
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse Notion destination search: {}", e))?;
    let results = body["results"].as_array().cloned().unwrap_or_default();
    let mut destinations = Vec::new();
    for result in results {
        let Some(id) = result["id"].as_str() else {
            continue;
        };
        if result["object"].as_str().unwrap_or_default() == "page" {
            let title = extract_notion_page_title(&result);
            if !is_allowed_notion_parent_page(&title) {
                continue;
            }
            destinations.push(NotionDestination {
                id: id.to_string(),
                title,
                kind: "page".to_string(),
                url: result["url"].as_str().map(|url| url.to_string()),
            });
        }
    }
    destinations.sort_by(|left, right| left.title.to_lowercase().cmp(&right.title.to_lowercase()));
    destinations.dedup_by(|left, right| left.id == right.id);
    Ok(destinations)
}

pub async fn export_to_notion(
    access_token: &str,
    config: &NotionSyncConfig,
    db: &Database,
    meeting_id: String,
    overrides: Option<&NotionExportOverrides>,
) -> Result<super::ExportResult, String> {
    let detail = db
        .get_meeting_detail(meeting_id)
        .map_err(|e| format!("Failed to load meeting: {}", e))?;
    let export = build_structured_export(&detail, &config.render_options);
    let page_title = build_page_title(
        &export,
        &config.page_title_template,
        overrides.and_then(|value| value.page_title.as_deref()),
    );
    let parent_page_id = overrides
        .and_then(|value| value.parent_page_id.as_deref())
        .or_else(|| config.parent_page_id.as_deref())
        .ok_or("Parent page is required for page-only Notion sync")?;
    let parent_page_title = overrides
        .and_then(|value| value.parent_page_title.as_deref())
        .or_else(|| config.parent_page_title.as_deref())
        .unwrap_or("")
        .trim();

    if parent_page_title.is_empty() || !is_allowed_notion_parent_page(parent_page_title) {
        return Err(format!(
            "Only Notion pages whose title starts with {} can be used as parent pages.",
            NEXTSTOP_PARENT_PREFIX
        ));
    }

    let children_blocks = build_notion_blocks(&export, &config.render_options);
    let client = Client::new();
    let page_payload = serde_json::json!({
        "parent": { "type": "page_id", "page_id": parent_page_id },
        "properties": { "title": { "title": [{ "text": { "content": page_title } }] } },
        "children": children_blocks,
    });

    let page_resp = client
        .post(format!("{}/pages", NOTION_API_BASE))
        .header("Authorization", format!("Bearer {}", access_token))
        .header("Notion-Version", NOTION_API_VERSION)
        .json(&page_payload)
        .send()
        .await
        .map_err(|e| format!("Notion page creation failed: {}", e))?;
    if !page_resp.status().is_success() {
        let body = page_resp.text().await.unwrap_or_default();
        return Err(format!("Notion page creation error: {}", body));
    }
    let page_body: serde_json::Value = page_resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse page response: {}", e))?;

    let stats = build_stats(&export);
    Ok(super::ExportResult {
        success: true,
        external_id: page_body["id"].as_str().map(|id| id.to_string()),
        external_url: page_body["url"].as_str().map(|url| url.to_string()),
        message: format!(
            "Created Notion page export with {} highlights, {} decisions, and {} action item{}",
            stats.highlight_count,
            stats.decision_count,
            stats.action_item_count,
            if stats.action_item_count == 1 {
                ""
            } else {
                "s"
            }
        ),
    })
}
