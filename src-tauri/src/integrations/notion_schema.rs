use reqwest::Client;
use serde::{Deserialize, Serialize};

const NOTION_API_BASE: &str = "https://api.notion.com/v1";
const NOTION_API_VERSION: &str = "2022-06-28";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotionSchemaProperty {
    pub id: String,
    pub name: String,
    pub property_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotionDatabaseSchema {
    pub database_id: String,
    pub title: String,
    pub properties: Vec<NotionSchemaProperty>,
}

pub async fn get_database_schema(
    access_token: &str,
    database_id: &str,
) -> Result<NotionDatabaseSchema, String> {
    let client = Client::new();

    let resp = client
        .get(format!("{}/databases/{}", NOTION_API_BASE, database_id))
        .header("Authorization", format!("Bearer {}", access_token))
        .header("Notion-Version", NOTION_API_VERSION)
        .send()
        .await
        .map_err(|e| format!("Notion schema request failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Notion schema request error ({}): {}",
            status, body
        ));
    }

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse Notion database schema: {}", e))?;

    let title = body["title"]
        .as_array()
        .and_then(|titles| titles.first())
        .and_then(|title| title["plain_text"].as_str())
        .unwrap_or("Untitled database")
        .to_string();

    let mut properties = body["properties"]
        .as_object()
        .map(|items| {
            items
                .iter()
                .filter_map(|(name, value)| {
                    Some(NotionSchemaProperty {
                        id: value["id"].as_str()?.to_string(),
                        name: name.to_string(),
                        property_type: value["type"].as_str()?.to_string(),
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    properties.sort_by(|left, right| left.name.to_lowercase().cmp(&right.name.to_lowercase()));

    Ok(NotionDatabaseSchema {
        database_id: database_id.to_string(),
        title,
        properties,
    })
}
