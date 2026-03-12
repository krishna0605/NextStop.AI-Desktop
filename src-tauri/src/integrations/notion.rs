use reqwest::Client;
use serde::{Deserialize, Serialize};
use crate::db::Database;

const NOTION_AUTH_URL: &str = "https://api.notion.com/v1/oauth/authorize";
const NOTION_TOKEN_URL: &str = "https://api.notion.com/v1/oauth/token";
const NOTION_API_BASE: &str = "https://api.notion.com/v1";
const NOTION_API_VERSION: &str = "2022-06-28";

#[derive(Debug, Serialize, Deserialize)]
pub struct NotionTokenResponse {
    pub access_token: String,
    pub workspace_name: Option<String>,
    pub workspace_id: Option<String>,
    pub bot_id: Option<String>,
    pub owner: Option<serde_json::Value>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct NotionDatabase {
    pub id: String,
    pub title: String,
}

/// Build the OAuth authorization URL for Notion
pub fn build_notion_oauth_url(client_id: &str, redirect_uri: &str) -> String {
    format!(
        "{}?client_id={}&response_type=code&owner=user&redirect_uri={}",
        NOTION_AUTH_URL, client_id, redirect_uri
    )
}

/// Exchange an OAuth authorization code for an access token
pub async fn exchange_notion_code(
    client_id: &str,
    client_secret: &str,
    code: &str,
    redirect_uri: &str,
) -> Result<NotionTokenResponse, String> {
    let client = Client::new();
    
    let resp = client
        .post(NOTION_TOKEN_URL)
        .basic_auth(client_id, Some(client_secret))
        .json(&serde_json::json!({
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": redirect_uri,
        }))
        .send()
        .await
        .map_err(|e| format!("Notion token exchange failed: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Notion token exchange error: {}", body));
    }

    resp.json::<NotionTokenResponse>()
        .await
        .map_err(|e| format!("Failed to parse Notion token response: {}", e))
}

/// List available Notion databases the integration can access
pub async fn list_notion_databases(access_token: &str) -> Result<Vec<NotionDatabase>, String> {
    let client = Client::new();
    
    let resp = client
        .post(&format!("{}/search", NOTION_API_BASE))
        .header("Authorization", format!("Bearer {}", access_token))
        .header("Notion-Version", NOTION_API_VERSION)
        .json(&serde_json::json!({
            "filter": { "value": "database", "property": "object" }
        }))
        .send()
        .await
        .map_err(|e| format!("Notion search failed: {}", e))?;

    let body: serde_json::Value = resp.json().await
        .map_err(|e| format!("Failed to parse Notion search: {}", e))?;

    let results = body["results"].as_array().cloned().unwrap_or_default();
    
    let databases: Vec<NotionDatabase> = results.iter().filter_map(|db| {
        let id = db["id"].as_str()?.to_string();
        let title = db["title"].as_array()
            .and_then(|t| t.first())
            .and_then(|t| t["plain_text"].as_str())
            .unwrap_or("Untitled")
            .to_string();
        Some(NotionDatabase { id, title })
    }).collect();

    Ok(databases)
}

/// Export a meeting document + action items to Notion
pub async fn export_to_notion(
    access_token: &str,
    meeting_db_id: &str,
    tasks_db_id: &str,
    db: &Database,
    meeting_id: String,
) -> Result<super::ExportResult, String> {
    let detail = db.get_meeting_detail(meeting_id.clone())
        .map_err(|e| format!("Failed to load meeting: {}", e))?;
    
    let meeting = &detail["meeting"];
    let title = meeting["title"].as_str().unwrap_or("Meeting");
    let date = meeting["startTime"].as_str().unwrap_or("");
    let summaries = detail["summaries"].as_array();
    let action_items = detail["actionItems"].as_array();
    
    let combined_summary = summaries
        .map(|s| s.iter()
            .filter_map(|x| x["summary"].as_str())
            .collect::<Vec<_>>()
            .join("\n\n"))
        .unwrap_or_default();

    let client = Client::new();

    // Step 1: Create the Meeting Page in the Meeting Database
    let mut children_blocks = vec![
        serde_json::json!({
            "object": "block",
            "type": "heading_2",
            "heading_2": {
                "rich_text": [{ "text": { "content": "Executive Summary" } }]
            }
        }),
        serde_json::json!({
            "object": "block",
            "type": "paragraph",
            "paragraph": {
                "rich_text": [{ "text": { "content": if combined_summary.is_empty() { "No summary generated." } else { &combined_summary } } }]
            }
        }),
    ];

    // Add highlights
    if let Some(highlights) = detail["highlights"].as_array() {
        if !highlights.is_empty() {
            children_blocks.push(serde_json::json!({
                "object": "block",
                "type": "heading_2",
                "heading_2": {
                    "rich_text": [{ "text": { "content": "Key Highlights" } }]
                }
            }));
            for h in highlights {
                children_blocks.push(serde_json::json!({
                    "object": "block",
                    "type": "callout",
                    "callout": {
                        "rich_text": [{ "text": { "content": h["content"].as_str().unwrap_or("") } }],
                        "icon": { "emoji": "💡" }
                    }
                }));
            }
        }
    }

    let page_payload = serde_json::json!({
        "parent": { "database_id": meeting_db_id },
        "properties": {
            "Name": { "title": [{ "text": { "content": title } }] },
        },
        "children": children_blocks,
    });

    let page_resp = client
        .post(&format!("{}/pages", NOTION_API_BASE))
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

    let page_body: serde_json::Value = page_resp.json().await
        .map_err(|e| format!("Failed to parse page response: {}", e))?;
    let page_id = page_body["id"].as_str().unwrap_or("").to_string();

    // Step 2: Create individual tasks in the Tasks Database  
    let mut task_count = 0;
    if let Some(items) = action_items {
        for item in items {
            let desc = item["description"].as_str().unwrap_or("Task");
            let assignee = item["assignee"].as_str();
            let due = item["dueDate"].as_str();

            let mut properties = serde_json::json!({
                "Name": { "title": [{ "text": { "content": desc } }] },
            });

            if let Some(d) = due {
                if !d.is_empty() {
                    properties["Due Date"] = serde_json::json!({ "date": { "start": d } });
                }
            }

            let task_payload = serde_json::json!({
                "parent": { "database_id": tasks_db_id },
                "properties": properties,
            });

            let _ = client
                .post(&format!("{}/pages", NOTION_API_BASE))
                .header("Authorization", format!("Bearer {}", access_token))
                .header("Notion-Version", NOTION_API_VERSION)
                .json(&task_payload)
                .send()
                .await;

            task_count += 1;
        }
    }

    Ok(super::ExportResult {
        success: true,
        external_id: Some(page_id),
        message: format!("Created meeting page + {} tasks in Notion", task_count),
    })
}
