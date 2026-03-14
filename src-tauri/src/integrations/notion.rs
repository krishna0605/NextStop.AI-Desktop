use crate::db::Database;
use crate::integrations::notion_formatter::{
    build_markdown, build_notion_blocks, build_stats, build_structured_export,
    StructuredActionItem, StructuredMeetingExport, StructuredMeetingStats,
};
use crate::integrations::notion_schema::{get_database_schema, NotionDatabaseSchema, NotionSchemaProperty};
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

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct NotionMeetingFieldMap {
    pub title_property: Option<String>,
    pub date_property: Option<String>,
    pub status_property: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct NotionTaskFieldMap {
    pub title_property: Option<String>,
    pub due_date_property: Option<String>,
    pub assignee_property: Option<String>,
    pub status_property: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct NotionDecisionFieldMap {
    pub title_property: Option<String>,
    pub date_property: Option<String>,
    pub owner_property: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotionMappingEntry {
    pub field: String,
    pub property: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotionMappingSummary {
    pub meeting: Vec<NotionMappingEntry>,
    pub task: Vec<NotionMappingEntry>,
    pub decision: Vec<NotionMappingEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotionValidationResult {
    pub scope: String,
    pub status: String,
    pub messages: Vec<String>,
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
    pub decisions_db_id: Option<String>,
    pub decisions_db_title: Option<String>,
    pub meeting_field_map: NotionMeetingFieldMap,
    pub task_field_map: NotionTaskFieldMap,
    pub decision_field_map: NotionDecisionFieldMap,
}

#[derive(Debug, Clone, Serialize)]
pub struct NotionPreviewData {
    pub meeting_title: String,
    pub markdown: String,
    pub markdown_path: String,
    pub sync_mode: String,
    pub destination_summary: String,
    pub structured_summary: String,
    pub stats: StructuredMeetingStats,
    pub section_presence: serde_json::Value,
    pub warnings: Vec<String>,
    pub ready_to_sync: bool,
    pub validation: Vec<NotionValidationResult>,
    pub mapping_summary: NotionMappingSummary,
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

fn build_destination_summary(config: &NotionSyncConfig) -> String {
    let base = match config.sync_mode.as_str() {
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
    };

    if let Some(decisions_title) = config.decisions_db_title.as_deref() {
        if !decisions_title.trim().is_empty() {
            return format!("{} | Decisions database: {}", base, decisions_title);
        }
    }

    base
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

fn property_by_name<'a>(
    schema: &'a NotionDatabaseSchema,
    property_name: &str,
) -> Option<&'a NotionSchemaProperty> {
    schema.properties.iter().find(|property| property.name == property_name)
}

fn infer_property(
    schema: &NotionDatabaseSchema,
    preferred_names: &[&str],
    allowed_types: &[&str],
) -> Option<String> {
    for preferred in preferred_names {
        if let Some(property) = schema.properties.iter().find(|property| {
            property.name.eq_ignore_ascii_case(preferred)
                && allowed_types.contains(&property.property_type.as_str())
        }) {
            return Some(property.name.clone());
        }
    }

    schema
        .properties
        .iter()
        .find(|property| allowed_types.contains(&property.property_type.as_str()))
        .map(|property| property.name.clone())
}

fn resolve_meeting_map(config_map: &NotionMeetingFieldMap, schema: Option<&NotionDatabaseSchema>) -> NotionMeetingFieldMap {
    let Some(schema) = schema else { return config_map.clone(); };
    NotionMeetingFieldMap {
        title_property: config_map.title_property.clone().or_else(|| infer_property(schema, &["Name", "Title", "Meeting"], &["title"])),
        date_property: config_map.date_property.clone().or_else(|| infer_property(schema, &["Date", "Meeting Date"], &["date"])),
        status_property: config_map.status_property.clone().or_else(|| infer_property(schema, &["Status"], &["status", "select", "rich_text"])),
    }
}

fn resolve_task_map(config_map: &NotionTaskFieldMap, schema: Option<&NotionDatabaseSchema>) -> NotionTaskFieldMap {
    let Some(schema) = schema else { return config_map.clone(); };
    NotionTaskFieldMap {
        title_property: config_map.title_property.clone().or_else(|| infer_property(schema, &["Name", "Task", "Title"], &["title"])),
        due_date_property: config_map.due_date_property.clone().or_else(|| infer_property(schema, &["Due Date", "Deadline", "Due"], &["date"])),
        assignee_property: config_map.assignee_property.clone().or_else(|| infer_property(schema, &["Assignee", "Owner"], &["rich_text"])),
        status_property: config_map.status_property.clone().or_else(|| infer_property(schema, &["Status"], &["status", "select", "rich_text"])),
    }
}

fn resolve_decision_map(config_map: &NotionDecisionFieldMap, schema: Option<&NotionDatabaseSchema>) -> NotionDecisionFieldMap {
    let Some(schema) = schema else { return config_map.clone(); };
    NotionDecisionFieldMap {
        title_property: config_map.title_property.clone().or_else(|| infer_property(schema, &["Decision", "Name", "Title"], &["title"])),
        date_property: config_map.date_property.clone().or_else(|| infer_property(schema, &["Date", "Decision Date"], &["date"])),
        owner_property: config_map.owner_property.clone().or_else(|| infer_property(schema, &["Owner", "Decision Owner"], &["rich_text"])),
    }
}

fn validate_property(
    schema: &NotionDatabaseSchema,
    property_name: Option<&String>,
    field_label: &str,
    required: bool,
    allowed_types: &[&str],
    messages: &mut Vec<String>,
    invalid: &mut bool,
) {
    let Some(property_name) = property_name else {
        if required {
            messages.push(format!("{} is not mapped.", field_label));
            *invalid = true;
        }
        return;
    };
    let Some(property) = property_by_name(schema, property_name) else {
        messages.push(format!("{} maps to a missing property: {}.", field_label, property_name));
        *invalid = true;
        return;
    };
    if !allowed_types.contains(&property.property_type.as_str()) {
        messages.push(format!(
            "{} must use one of: {}. Current type is {}.",
            field_label, allowed_types.join(", "), property.property_type
        ));
        *invalid = true;
    }
}

fn build_validation(
    scope: &str,
    schema: Option<&NotionDatabaseSchema>,
    checks: Vec<(Option<String>, &'static str, bool, Vec<&'static str>)>,
) -> NotionValidationResult {
    let Some(schema) = schema else {
        return NotionValidationResult {
            scope: scope.to_string(),
            status: "warning".to_string(),
            messages: vec!["No database selected for this mapping scope.".to_string()],
        };
    };

    let mut messages = Vec::new();
    let mut invalid = false;
    for (property_name, field_label, required, allowed_types) in checks {
        validate_property(schema, property_name.as_ref(), field_label, required, &allowed_types, &mut messages, &mut invalid);
    }

    if messages.is_empty() {
        NotionValidationResult { scope: scope.to_string(), status: "valid".to_string(), messages: vec!["Mapping is valid.".to_string()] }
    } else if invalid {
        NotionValidationResult { scope: scope.to_string(), status: "invalid".to_string(), messages }
    } else {
        NotionValidationResult { scope: scope.to_string(), status: "warning".to_string(), messages }
    }
}

async fn load_selected_schemas(
    access_token: &str,
    config: &NotionSyncConfig,
) -> Result<(Option<NotionDatabaseSchema>, Option<NotionDatabaseSchema>, Option<NotionDatabaseSchema>), String> {
    let meeting_schema = if let Some(id) = config.meeting_db_id.as_deref() {
        if id.trim().is_empty() { None } else { Some(get_database_schema(access_token, id).await?) }
    } else { None };
    let tasks_schema = if let Some(id) = config.tasks_db_id.as_deref() {
        if id.trim().is_empty() { None } else { Some(get_database_schema(access_token, id).await?) }
    } else { None };
    let decisions_schema = if let Some(id) = config.decisions_db_id.as_deref() {
        if id.trim().is_empty() { None } else { Some(get_database_schema(access_token, id).await?) }
    } else { None };
    Ok((meeting_schema, tasks_schema, decisions_schema))
}

pub async fn get_mapping_validation(
    access_token: &str,
    config: &NotionSyncConfig,
) -> Result<(Vec<NotionValidationResult>, NotionMappingSummary), String> {
    let (meeting_schema, tasks_schema, decisions_schema) = load_selected_schemas(access_token, config).await?;
    let resolved_meeting_map = resolve_meeting_map(&config.meeting_field_map, meeting_schema.as_ref());
    let resolved_task_map = resolve_task_map(&config.task_field_map, tasks_schema.as_ref());
    let resolved_decision_map = resolve_decision_map(&config.decision_field_map, decisions_schema.as_ref());

    let mut validations = Vec::new();
    if matches!(config.sync_mode.as_str(), "database_only" | "database_and_tasks") {
        validations.push(build_validation("Meetings DB", meeting_schema.as_ref(), vec![
            (resolved_meeting_map.title_property.clone(), "Meeting title", true, vec!["title"]),
            (resolved_meeting_map.date_property.clone(), "Meeting date", false, vec!["date"]),
            (resolved_meeting_map.status_property.clone(), "Meeting status", false, vec!["status", "select", "rich_text"]),
        ]));
    }
    if matches!(config.sync_mode.as_str(), "page_and_tasks" | "database_and_tasks") {
        validations.push(build_validation("Tasks DB", tasks_schema.as_ref(), vec![
            (resolved_task_map.title_property.clone(), "Task description", true, vec!["title"]),
            (resolved_task_map.due_date_property.clone(), "Task due date", false, vec!["date"]),
            (resolved_task_map.assignee_property.clone(), "Task assignee", false, vec!["rich_text"]),
            (resolved_task_map.status_property.clone(), "Task status", false, vec!["status", "select", "rich_text"]),
        ]));
    }
    if config.decisions_db_id.as_deref().is_some_and(|value| !value.trim().is_empty()) {
        validations.push(build_validation("Decisions DB", decisions_schema.as_ref(), vec![
            (resolved_decision_map.title_property.clone(), "Decision text", true, vec!["title"]),
            (resolved_decision_map.date_property.clone(), "Decision date", false, vec!["date"]),
            (resolved_decision_map.owner_property.clone(), "Decision owner", false, vec!["rich_text"]),
        ]));
    }

    let mapping_summary = NotionMappingSummary {
        meeting: [("Meeting Title", resolved_meeting_map.title_property.clone()), ("Meeting Date", resolved_meeting_map.date_property.clone()), ("Meeting Status", resolved_meeting_map.status_property.clone())]
            .into_iter()
            .filter_map(|(field, property)| property.map(|prop| NotionMappingEntry { field: field.to_string(), property: prop }))
            .collect(),
        task: [("Task Description", resolved_task_map.title_property.clone()), ("Task Due Date", resolved_task_map.due_date_property.clone()), ("Task Assignee", resolved_task_map.assignee_property.clone()), ("Task Status", resolved_task_map.status_property.clone())]
            .into_iter()
            .filter_map(|(field, property)| property.map(|prop| NotionMappingEntry { field: field.to_string(), property: prop }))
            .collect(),
        decision: [("Decision Text", resolved_decision_map.title_property.clone()), ("Decision Date", resolved_decision_map.date_property.clone()), ("Decision Owner", resolved_decision_map.owner_property.clone())]
            .into_iter()
            .filter_map(|(field, property)| property.map(|prop| NotionMappingEntry { field: field.to_string(), property: prop }))
            .collect(),
    };

    Ok((validations, mapping_summary))
}

fn validate_basic_config(config: &NotionSyncConfig) -> Vec<String> {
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

fn set_title_property(properties: &mut serde_json::Map<String, serde_json::Value>, property_name: &str, value: &str) {
    properties.insert(property_name.to_string(), serde_json::json!({ "title": [{ "text": { "content": value } }] }));
}

fn set_rich_text_property(properties: &mut serde_json::Map<String, serde_json::Value>, property_name: &str, value: &str) {
    properties.insert(property_name.to_string(), serde_json::json!({ "rich_text": [{ "text": { "content": value } }] }));
}

fn set_date_property(properties: &mut serde_json::Map<String, serde_json::Value>, property_name: &str, value: &str) {
    properties.insert(property_name.to_string(), serde_json::json!({ "date": { "start": value } }));
}

fn set_select_like_property(properties: &mut serde_json::Map<String, serde_json::Value>, property_name: &str, property_type: &str, value: &str) {
    let object_key = if property_type == "status" { "status" } else { "select" };
    properties.insert(property_name.to_string(), serde_json::json!({ object_key: { "name": value } }));
}

fn add_property_value(
    properties: &mut serde_json::Map<String, serde_json::Value>,
    schema: &NotionDatabaseSchema,
    property_name: Option<&String>,
    value: Option<&str>,
) -> Result<(), String> {
    let Some(property_name) = property_name else { return Ok(()); };
    let Some(value) = value else { return Ok(()); };
    if value.trim().is_empty() { return Ok(()); }

    let property = property_by_name(schema, property_name)
        .ok_or_else(|| format!("Mapped property {} was not found in {}.", property_name, schema.title))?;

    match property.property_type.as_str() {
        "title" => set_title_property(properties, property_name, value),
        "date" => set_date_property(properties, property_name, value),
        "rich_text" => set_rich_text_property(properties, property_name, value),
        "select" | "status" => set_select_like_property(properties, property_name, &property.property_type, value),
        unsupported => return Err(format!("Property {} uses unsupported Notion type {} for automatic sync.", property_name, unsupported)),
    }

    Ok(())
}

fn build_meeting_properties(export: &StructuredMeetingExport, schema: &NotionDatabaseSchema, field_map: &NotionMeetingFieldMap) -> Result<serde_json::Value, String> {
    let mut properties = serde_json::Map::new();
    let meeting_date = export.metadata.iter().find(|field| field.label == "Date").map(|field| field.value.clone());
    let meeting_status = export.metadata.iter().find(|field| field.label == "Status").map(|field| field.value.clone());
    add_property_value(&mut properties, schema, field_map.title_property.as_ref(), Some(export.meeting_title.as_str()))?;
    add_property_value(&mut properties, schema, field_map.date_property.as_ref(), meeting_date.as_deref())?;
    add_property_value(&mut properties, schema, field_map.status_property.as_ref(), meeting_status.as_deref())?;
    Ok(serde_json::Value::Object(properties))
}

fn build_task_properties(item: &StructuredActionItem, schema: &NotionDatabaseSchema, field_map: &NotionTaskFieldMap) -> Result<serde_json::Value, String> {
    let mut properties = serde_json::Map::new();
    add_property_value(&mut properties, schema, field_map.title_property.as_ref(), Some(item.description.as_str()))?;
    add_property_value(&mut properties, schema, field_map.due_date_property.as_ref(), item.due_date.as_deref())?;
    add_property_value(&mut properties, schema, field_map.assignee_property.as_ref(), item.assignee.as_deref())?;
    add_property_value(&mut properties, schema, field_map.status_property.as_ref(), Some(if item.status == "done" { "Done" } else { "Open" }))?;
    Ok(serde_json::Value::Object(properties))
}

fn build_decision_properties(decision: &str, export: &StructuredMeetingExport, schema: &NotionDatabaseSchema, field_map: &NotionDecisionFieldMap) -> Result<serde_json::Value, String> {
    let mut properties = serde_json::Map::new();
    let meeting_date = export.metadata.iter().find(|field| field.label == "Date").map(|field| field.value.clone());
    let owner_guess = export.action_items.iter().find_map(|item| item.assignee.clone());
    add_property_value(&mut properties, schema, field_map.title_property.as_ref(), Some(decision))?;
    add_property_value(&mut properties, schema, field_map.date_property.as_ref(), meeting_date.as_deref())?;
    add_property_value(&mut properties, schema, field_map.owner_property.as_ref(), owner_guess.as_deref())?;
    Ok(serde_json::Value::Object(properties))
}

async fn create_task_pages(
    client: &Client,
    access_token: &str,
    schema: &NotionDatabaseSchema,
    field_map: &NotionTaskFieldMap,
    tasks_db_id: &str,
    action_items: &[StructuredActionItem],
) -> Result<usize, String> {
    let mut task_count = 0;
    for item in action_items {
        let properties = build_task_properties(item, schema, field_map)?;
        let task_payload = serde_json::json!({ "parent": { "database_id": tasks_db_id }, "properties": properties });
        let response = client
            .post(format!("{}/pages", NOTION_API_BASE))
            .header("Authorization", format!("Bearer {}", access_token))
            .header("Notion-Version", NOTION_API_VERSION)
            .json(&task_payload)
            .send()
            .await
            .map_err(|e| format!("Notion task creation failed: {}", e))?;
        if !response.status().is_success() {
            let body = response.text().await.unwrap_or_default();
            return Err(format!("Notion task creation error: {}", body));
        }
        task_count += 1;
    }
    Ok(task_count)
}

async fn create_decision_pages(
    client: &Client,
    access_token: &str,
    schema: &NotionDatabaseSchema,
    field_map: &NotionDecisionFieldMap,
    decisions_db_id: &str,
    export: &StructuredMeetingExport,
) -> Result<usize, String> {
    let mut count = 0;
    for decision in &export.decisions {
        let properties = build_decision_properties(decision, export, schema, field_map)?;
        let payload = serde_json::json!({ "parent": { "database_id": decisions_db_id }, "properties": properties });
        let response = client
            .post(format!("{}/pages", NOTION_API_BASE))
            .header("Authorization", format!("Bearer {}", access_token))
            .header("Notion-Version", NOTION_API_VERSION)
            .json(&payload)
            .send()
            .await
            .map_err(|e| format!("Notion decision creation failed: {}", e))?;
        if !response.status().is_success() {
            let body = response.text().await.unwrap_or_default();
            return Err(format!("Notion decision creation error: {}", body));
        }
        count += 1;
    }
    Ok(count)
}

fn has_invalid_validation(results: &[NotionValidationResult]) -> bool {
    results.iter().any(|result| result.status == "invalid")
}

pub fn build_notion_oauth_url(redirect_uri: Option<&str>, state: &str) -> String {
    let mut url = format!(
        "{}?client_id={}&response_type=code&owner=user&state={}",
        NOTION_AUTH_URL, NOTION_CLIENT_ID, encode_component(state),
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
    access_token: &str,
    meeting_id: &str,
    config: &NotionSyncConfig,
) -> Result<NotionPreviewData, String> {
    let detail = db.get_meeting_detail(meeting_id.to_string()).map_err(|e| format!("Failed to load meeting detail: {}", e))?;
    let export = build_structured_export(&detail);
    let markdown = build_markdown(&export);
    let stats = build_stats(&export);
    let markdown_path = save_markdown_artifact(app, meeting_id, &export.meeting_title, &markdown)?;
    let mut warnings = validate_basic_config(config);
    let (validation, mapping_summary) = get_mapping_validation(access_token, config).await?;
    for result in &validation {
        if result.status == "invalid" {
            warnings.extend(result.messages.clone());
        }
    }

    Ok(NotionPreviewData {
        meeting_title: export.meeting_title,
        markdown,
        markdown_path,
        sync_mode: config.sync_mode.clone(),
        destination_summary: build_destination_summary(config),
        structured_summary: preview_summary_label(&stats),
        stats: stats.clone(),
        section_presence: section_presence(&stats),
        warnings: warnings.clone(),
        ready_to_sync: warnings.is_empty() && !has_invalid_validation(&validation),
        validation,
        mapping_summary,
    })
}

pub fn save_markdown_artifact(app: &AppHandle, meeting_id: &str, meeting_title: &str, markdown: &str) -> Result<String, String> {
    let app_dir = app.path().app_data_dir().map_err(|e| format!("Failed to resolve app data directory: {}", e))?;
    let export_dir = app_dir.join("exports").join("notion");
    std::fs::create_dir_all(&export_dir).map_err(|e| format!("Failed to create Notion export directory: {}", e))?;
    let slug = slugify(meeting_title);
    let file_name = if slug.is_empty() { format!("{}-meeting.md", meeting_id) } else { format!("{}-{}.md", meeting_id, slug) };
    let file_path = export_dir.join(file_name);
    std::fs::write(&file_path, markdown).map_err(|e| format!("Failed to write markdown artifact: {}", e))?;
    Ok(file_path.to_string_lossy().to_string())
}

pub async fn exchange_notion_code(code: &str, redirect_uri: Option<&str>, client_secret: &str) -> Result<NotionTokenResponse, String> {
    let client = Client::new();
    let auth_header = format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", NOTION_CLIENT_ID, client_secret))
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
        return Err(format!("Notion token exchange error ({}): {}", status, body));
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

pub async fn list_notion_destinations(access_token: &str) -> Result<Vec<NotionDestination>, String> {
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
        let Some(id) = result["id"].as_str() else { continue; };
        match result["object"].as_str().unwrap_or_default() {
            "database" => {
                let title = result["title"]
                    .as_array()
                    .and_then(|titles| titles.first())
                    .and_then(|title| title["plain_text"].as_str())
                    .unwrap_or("Untitled database")
                    .to_string();
                destinations.push(NotionDestination { id: id.to_string(), title, kind: "database".to_string(), url: result["url"].as_str().map(|url| url.to_string()) });
            }
            "page" => {
                destinations.push(NotionDestination { id: id.to_string(), title: extract_notion_page_title(&result), kind: "page".to_string(), url: result["url"].as_str().map(|url| url.to_string()) });
            }
            _ => {}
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
) -> Result<super::ExportResult, String> {
    let detail = db.get_meeting_detail(meeting_id).map_err(|e| format!("Failed to load meeting: {}", e))?;
    let export = build_structured_export(&detail);
    let (meeting_schema, tasks_schema, decisions_schema) = load_selected_schemas(access_token, config).await?;
    let resolved_meeting_map = resolve_meeting_map(&config.meeting_field_map, meeting_schema.as_ref());
    let resolved_task_map = resolve_task_map(&config.task_field_map, tasks_schema.as_ref());
    let resolved_decision_map = resolve_decision_map(&config.decision_field_map, decisions_schema.as_ref());
    let title = export.meeting_title.as_str();
    let children_blocks = build_notion_blocks(&export);
    let client = Client::new();

    let (created_external_id, created_external_url) = match config.sync_mode.as_str() {
        "page_only" | "page_and_tasks" => {
            let parent_page_id = config.parent_page_id.as_deref().ok_or("Parent page is required for page sync")?;
            let page_payload = serde_json::json!({
                "parent": { "type": "page_id", "page_id": parent_page_id },
                "properties": { "title": { "title": [{ "text": { "content": title } }] } },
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
            let page_body: serde_json::Value = page_resp.json().await.map_err(|e| format!("Failed to parse page response: {}", e))?;
            (page_body["id"].as_str().map(|id| id.to_string()), page_body["url"].as_str().map(|url| url.to_string()))
        }
        "database_only" | "database_and_tasks" => {
            let meeting_db_id = config.meeting_db_id.as_deref().ok_or("Meetings database is required for database sync")?;
            let schema = meeting_schema.as_ref().ok_or("Meeting database schema is unavailable")?;
            let properties = build_meeting_properties(&export, schema, &resolved_meeting_map)?;
            let page_payload = serde_json::json!({
                "parent": { "database_id": meeting_db_id },
                "properties": properties,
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
            let page_body: serde_json::Value = page_resp.json().await.map_err(|e| format!("Failed to parse database page response: {}", e))?;
            (page_body["id"].as_str().map(|id| id.to_string()), page_body["url"].as_str().map(|url| url.to_string()))
        }
        _ => return Err("Unsupported Notion sync mode".to_string()),
    };

    let task_count = if matches!(config.sync_mode.as_str(), "page_and_tasks" | "database_and_tasks") {
        let tasks_db_id = config.tasks_db_id.as_deref().ok_or("Tasks database is required for task sync")?;
        let schema = tasks_schema.as_ref().ok_or("Tasks database schema is unavailable")?;
        create_task_pages(&client, access_token, schema, &resolved_task_map, tasks_db_id, &export.action_items).await?
    } else { 0 };

    let decision_count = if let Some(decisions_db_id) = config.decisions_db_id.as_deref() {
        if decisions_db_id.trim().is_empty() {
            0
        } else {
            let schema = decisions_schema.as_ref().ok_or("Decisions database schema is unavailable")?;
            create_decision_pages(&client, access_token, schema, &resolved_decision_map, decisions_db_id, &export).await?
        }
    } else { 0 };

    let stats = build_stats(&export);
    Ok(super::ExportResult {
        success: true,
        external_id: created_external_id,
        external_url: created_external_url,
        message: format!(
            "Created Notion export with {} highlights, {} decisions, {} task{}, and {} structured decision row{}",
            stats.highlight_count,
            stats.decision_count,
            task_count,
            if task_count == 1 { "" } else { "s" },
            decision_count,
            if decision_count == 1 { "" } else { "s" }
        ),
    })
}
