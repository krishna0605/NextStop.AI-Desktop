use crate::db::Database;
use crate::integrations::notion_formatter::{
    build_markdown, build_notion_blocks, build_stats, build_structured_export,
    StructuredActionItem, StructuredMeetingStats,
};
use base64::Engine;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const NOTION_AUTH_URL: &str = "https://api.notion.com/v1/oauth/authorize";
const NOTION_API_BASE: &str = "https://api.notion.com/v1";
const NOTION_API_VERSION: &str = "2022-06-28";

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
    pub sync_mode: String,
    pub parent_page_id: Option<String>,
    pub parent_page_title: Option<String>,
    pub meeting_db_id: Option<String>,
    pub meeting_db_title: Option<String>,
    pub tasks_db_id: Option<String>,
    pub tasks_db_title: Option<String>,
}

/// The Notion Client ID - this is PUBLIC and safe to embed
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

fn build_destination_summary(config: &NotionSyncConfig) -> String {
    match config.sync_mode.as_str() {
        "page_only" => format!(
            "Parent page: {}",
            config.parent_page_title.as_deref().unwrap_or("Not configured")
        ),
        "database_only" => format!(
            "Meetings database: {}",
            config.meeting_db_title.as_deref().unwrap_or("Not configured")
        ),
        "page_and_tasks" => format!(
            "Parent page: {} | Tasks database: {}",
            config.parent_page_title.as_deref().unwrap_or("Not configured"),
            config.tasks_db_title.as_deref().unwrap_or("Not configured")
        ),
        "database_and_tasks" => format!(
            "Meetings database: {} | Tasks database: {}",
            config.meeting_db_title.as_deref().unwrap_or("Not configured"),
            config.tasks_db_title.as_deref().unwrap_or("Not configured")
        ),
        _ => "Notion destination is not configured".to_string(),
    }
}

fn validate_config(config: &NotionSyncConfig) -> Vec<String> {
    let mut warnings = Vec::new();

    match config.sync_mode.as_str() {
        "page_only" => {
            if config.parent_page_id.as_deref().unwrap_or("").trim().is_empty() {
                warnings.push("Choose a parent page for page-only sync.".to_string());
            }
        }
        "database_only" => {
            if config.meeting_db_id.as_deref().unwrap_or("").trim().is_empty() {
                warnings.push("Choose a meetings database for database-only sync.".to_string());
            }
        }
        "page_and_tasks" => {
            if config.parent_page_id.as_deref().unwrap_or("").trim().is_empty() {
                warnings.push("Choose a parent page for page + tasks sync.".to_string());
            }
            if config.tasks_db_id.as_deref().unwrap_or("").trim().is_empty() {
                warnings.push("Choose a tasks database for page + tasks sync.".to_string());
            }
        }
        "database_and_tasks" => {
            if config.meeting_db_id.as_deref().unwrap_or("").trim().is_empty() {
                warnings.push("Choose a meetings database for database + tasks sync.".to_string());
            }
            if config.tasks_db_id.as_deref().unwrap_or("").trim().is_empty() {
                warnings.push("Choose a tasks database for database + tasks sync.".to_string());
            }
        }
        _ => warnings.push("Select a Notion sync mode before exporting.".to_string()),
    }

    warnings
}

async fn create_task_pages(
    client: &Client,
    access_token: &str,
    tasks_db_id: &str,
    action_items: &[StructuredActionItem],
) -> usize {
    let mut task_count = 0;

    for item in action_items {
        let mut properties = serde_json::json!({
            "Name": { "title": [{ "text": { "content": item.description } }] },
        });

        if let Some(due_date) = &item.due_date {
            if !due_date.trim().is_empty() {
                properties["Due Date"] = serde_json::json!({ "date": { "start": due_date } });
            }
        }

        let task_payload = serde_json::json!({
            "parent": { "database_id": tasks_db_id },
            "properties": properties,
        });

        let _ = client
            .post(format!("{}/pages", NOTION_API_BASE))
            .header("Authorization", format!("Bearer {}", access_token))
            .header("Notion-Version", NOTION_API_VERSION)
            .json(&task_payload)
            .send()
            .await;

        task_count += 1;
    }

    task_count
}

fn preview_summary_label(stats: &StructuredMeetingStats) -> String {
    format!(
        "Metadata: {} | Highlights: {} | Decisions: {} | Action Items: {}",
        stats.metadata_count, stats.highlight_count, stats.decision_count, stats.action_item_count
    )
}

fn section_presence(stats: &StructuredMeetingStats) -> serde_json::Value {
    serde_json::json!({
        "metadata": stats.metadata_count > 0,
        "highlights": stats.highlight_count > 0,
        "decisions": stats.decision_count > 0,
        "actionItems": stats.action_item_count > 0,
    })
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

/// Build the OAuth authorization URL for Notion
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

pub fn build_export_preview(
    app: &AppHandle,
    db: &Database,
    meeting_id: &str,
    config: &NotionSyncConfig,
) -> Result<serde_json::Value, String> {
    let detail = db
        .get_meeting_detail(meeting_id.to_string())
        .map_err(|e| format!("Failed to load meeting detail: {}", e))?;
    let export = build_structured_export(&detail);
    let markdown = build_markdown(&export);
    let stats = build_stats(&export);

    let markdown_path = save_markdown_artifact(app, meeting_id, &export.meeting_title, &markdown)?;
    let warnings = validate_config(config);

    Ok(serde_json::json!({
        "meetingTitle": export.meeting_title,
        "markdown": markdown,
        "markdownPath": markdown_path,
        "syncMode": config.sync_mode,
        "destinationSummary": build_destination_summary(config),
        "structuredSummary": preview_summary_label(&stats),
        "stats": stats,
        "sectionPresence": section_presence(&stats),
        "warnings": warnings,
        "readyToSync": warnings.is_empty(),
    }))
}

pub fn save_markdown_artifact(
    app: &AppHandle,
    meeting_id: &str,
    meeting_title: &str,
    markdown: &str,
) -> Result<String, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;
    let export_dir = app_dir.join("exports").join("notion");
    std::fs::create_dir_all(&export_dir)
        .map_err(|e| format!("Failed to create Notion export directory: {}", e))?;

    let slug = slugify(meeting_title);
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

/// Exchange an OAuth authorization code directly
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

    let mut body = serde_json::json!({
        "grant_type": "authorization_code",
        "code": code,
    });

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

/// List available Notion databases the integration can access
pub async fn list_notion_databases(access_token: &str) -> Result<Vec<NotionDatabase>, String> {
    let client = Client::new();

    let resp = client
        .post(format!("{}/search", NOTION_API_BASE))
        .header("Authorization", format!("Bearer {}", access_token))
        .header("Notion-Version", NOTION_API_VERSION)
        .json(&serde_json::json!({
            "filter": { "value": "database", "property": "object" }
        }))
        .send()
        .await
        .map_err(|e| format!("Notion search failed: {}", e))?;

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse Notion search: {}", e))?;

    let results = body["results"].as_array().cloned().unwrap_or_default();

    let databases: Vec<NotionDatabase> = results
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
        .collect();

    Ok(databases)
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
            "sort": {
                "direction": "descending",
                "timestamp": "last_edited_time"
            }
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

        match result["object"].as_str().unwrap_or_default() {
            "database" => {
                let title = result["title"]
                    .as_array()
                    .and_then(|titles| titles.first())
                    .and_then(|title| title["plain_text"].as_str())
                    .unwrap_or("Untitled database")
                    .to_string();

                destinations.push(NotionDestination {
                    id: id.to_string(),
                    title,
                    kind: "database".to_string(),
                    url: result["url"].as_str().map(|url| url.to_string()),
                });
            }
            "page" => {
                destinations.push(NotionDestination {
                    id: id.to_string(),
                    title: extract_notion_page_title(&result),
                    kind: "page".to_string(),
                    url: result["url"].as_str().map(|url| url.to_string()),
                });
            }
            _ => {}
        }
    }

    destinations.sort_by(|left, right| left.title.to_lowercase().cmp(&right.title.to_lowercase()));
    destinations.dedup_by(|left, right| left.id == right.id);

    Ok(destinations)
}

/// Export a meeting document + optional tasks to Notion
pub async fn export_to_notion(
    access_token: &str,
    config: &NotionSyncConfig,
    db: &Database,
    meeting_id: String,
) -> Result<super::ExportResult, String> {
    let warnings = validate_config(config);
    if let Some(first_warning) = warnings.first() {
        return Err(first_warning.clone());
    }

    let detail = db
        .get_meeting_detail(meeting_id)
        .map_err(|e| format!("Failed to load meeting: {}", e))?;
    let export = build_structured_export(&detail);
    let title = export.meeting_title.as_str();
    let children_blocks = build_notion_blocks(&export);

    let client = Client::new();
    let (created_external_id, created_external_url) = match config.sync_mode.as_str() {
        "page_only" | "page_and_tasks" => {
            let parent_page_id = config
                .parent_page_id
                .as_deref()
                .ok_or("Parent page is required for page sync")?;

            let page_payload = serde_json::json!({
                "parent": { "type": "page_id", "page_id": parent_page_id },
                "properties": {
                    "title": { "title": [{ "text": { "content": title } }] }
                },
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
            (
                page_body["id"].as_str().map(|id| id.to_string()),
                page_body["url"].as_str().map(|url| url.to_string()),
            )
        }
        "database_only" | "database_and_tasks" => {
            let meeting_db_id = config
                .meeting_db_id
                .as_deref()
                .ok_or("Meetings database is required for database sync")?;

            let page_payload = serde_json::json!({
                "parent": { "database_id": meeting_db_id },
                "properties": {
                    "Name": { "title": [{ "text": { "content": title } }] },
                },
                "children": children_blocks,
            });

            let page_resp = client
                .post(format!("{}/pages", NOTION_API_BASE))
                .header("Authorization", format!("Bearer {}", access_token))
                .header("Notion-Version", NOTION_API_VERSION)
                .json(&page_payload)
                .send()
                .await
                .map_err(|e| format!("Notion database page creation failed: {}", e))?;

            if !page_resp.status().is_success() {
                let body = page_resp.text().await.unwrap_or_default();
                return Err(format!("Notion database page creation error: {}", body));
            }

            let page_body: serde_json::Value = page_resp
                .json()
                .await
                .map_err(|e| format!("Failed to parse database page response: {}", e))?;
            (
                page_body["id"].as_str().map(|id| id.to_string()),
                page_body["url"].as_str().map(|url| url.to_string()),
            )
        }
        _ => return Err("Unsupported Notion sync mode".to_string()),
    };

    let task_count = if matches!(
        config.sync_mode.as_str(),
        "page_and_tasks" | "database_and_tasks"
    ) {
        let tasks_db_id = config
            .tasks_db_id
            .as_deref()
            .ok_or("Tasks database is required for task sync")?;
        create_task_pages(&client, access_token, tasks_db_id, &export.action_items).await
    } else {
        0
    };

    let stats = build_stats(&export);
    Ok(super::ExportResult {
        success: true,
        external_id: created_external_id,
        external_url: created_external_url,
        message: format!(
            "Created Notion export with {} highlights, {} decisions, and {} task{}",
            stats.highlight_count,
            stats.decision_count,
            task_count,
            if task_count == 1 { "" } else { "s" }
        ),
    })
}
