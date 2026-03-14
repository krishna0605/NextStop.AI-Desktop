pub mod calendar;
pub mod email;
pub mod google_auth;
pub mod notifier;
pub mod notion;
pub mod notion_formatter;
pub mod notion_schema;

use serde::{Deserialize, Serialize};

/// The types of actions the router can handle
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum ActionType {
    #[serde(rename = "task")]
    Task,
    #[serde(rename = "meeting")]
    Meeting,
    #[serde(rename = "reminder")]
    Reminder,
    #[serde(rename = "followup")]
    FollowUp,
}

/// A routable action from the Intelligence Engine
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoutableAction {
    pub action_type: ActionType,
    pub meeting_id: String,
    pub title: String,
    pub description: Option<String>,
    pub assignee: Option<String>,
    pub due_date: Option<String>,
    pub attendees: Option<Vec<String>>,
}

/// Status of an integration connection
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntegrationStatus {
    pub provider: String,
    pub connected: bool,
    pub user_name: Option<String>,
    pub workspace_name: Option<String>,
}

/// Result of an export operation
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportResult {
    pub success: bool,
    pub external_id: Option<String>,
    pub external_url: Option<String>,
    pub message: String,
}
