use reqwest::Client;
use serde::{Deserialize, Serialize};

const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const CALENDAR_API_BASE: &str = "https://www.googleapis.com/calendar/v3";

// Supabase Edge Function URL for secure token exchange
const SUPABASE_URL: &str = "https://eudvkatlqfxpcqmdrwju.supabase.co";

/// The Google Client ID — this is PUBLIC and safe to embed
pub const GOOGLE_CLIENT_ID: &str = "278621367105-89g6icvhp7m2530oti6hltl0s44efknk.apps.googleusercontent.com";

#[derive(Debug, Serialize, Deserialize)]
pub struct GoogleTokenResponse {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: Option<u64>,
    pub token_type: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CalendarInfo {
    pub id: String,
    pub summary: String,
}

/// Build the OAuth authorization URL for Google
pub fn build_google_oauth_url(redirect_uri: &str) -> String {
    let scopes = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly";
    format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&access_type=offline&prompt=consent",
        GOOGLE_AUTH_URL, GOOGLE_CLIENT_ID, redirect_uri, scopes
    )
}

/// Exchange authorization code via Supabase Edge Function proxy
pub async fn exchange_google_code(
    code: &str,
    redirect_uri: &str,
) -> Result<GoogleTokenResponse, String> {
    let client = Client::new();
    
    let resp = client
        .post(&format!("{}/functions/v1/google-oauth", SUPABASE_URL))
        .json(&serde_json::json!({
            "code": code,
            "redirect_uri": redirect_uri,
            "grant_type": "authorization_code",
        }))
        .send()
        .await
        .map_err(|e| format!("Google token exchange failed: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Google token exchange error: {}", body));
    }

    resp.json::<GoogleTokenResponse>()
        .await
        .map_err(|e| format!("Failed to parse Google token response: {}", e))
}

/// Refresh an expired access token via Supabase Edge Function proxy
pub async fn refresh_google_token(
    refresh_token: &str,
) -> Result<GoogleTokenResponse, String> {
    let client = Client::new();
    
    let resp = client
        .post(&format!("{}/functions/v1/google-oauth", SUPABASE_URL))
        .json(&serde_json::json!({
            "grant_type": "refresh_token",
            "refresh_token": refresh_token,
        }))
        .send()
        .await
        .map_err(|e| format!("Google token refresh failed: {}", e))?;

    resp.json::<GoogleTokenResponse>()
        .await
        .map_err(|e| format!("Failed to parse refresh response: {}", e))
}

/// List the user's calendars
pub async fn list_calendars(access_token: &str) -> Result<Vec<CalendarInfo>, String> {
    let client = Client::new();
    
    let resp = client
        .get(&format!("{}/users/me/calendarList", CALENDAR_API_BASE))
        .header("Authorization", format!("Bearer {}", access_token))
        .send()
        .await
        .map_err(|e| format!("Failed to list calendars: {}", e))?;

    let body: serde_json::Value = resp.json().await
        .map_err(|e| format!("Failed to parse calendar list: {}", e))?;

    let items = body["items"].as_array().cloned().unwrap_or_default();
    
    let calendars: Vec<CalendarInfo> = items.iter().filter_map(|cal| {
        let id = cal["id"].as_str()?.to_string();
        let summary = cal["summary"].as_str().unwrap_or("Untitled").to_string();
        Some(CalendarInfo { id, summary })
    }).collect();

    Ok(calendars)
}

/// Create a calendar event
pub async fn create_event(
    access_token: &str,
    calendar_id: &str,
    title: &str,
    description: &str,
    start_datetime: &str,
    end_datetime: &str,
    attendees: Option<Vec<String>>,
) -> Result<super::ExportResult, String> {
    let client = Client::new();

    let mut event = serde_json::json!({
        "summary": title,
        "description": description,
        "start": { "dateTime": start_datetime, "timeZone": "UTC" },
        "end": { "dateTime": end_datetime, "timeZone": "UTC" },
    });

    if let Some(emails) = attendees {
        let attendee_list: Vec<serde_json::Value> = emails
            .into_iter()
            .map(|e| serde_json::json!({ "email": e }))
            .collect();
        event["attendees"] = serde_json::json!(attendee_list);
    }

    let resp = client
        .post(&format!("{}/calendars/{}/events", CALENDAR_API_BASE, calendar_id))
        .header("Authorization", format!("Bearer {}", access_token))
        .json(&event)
        .send()
        .await
        .map_err(|e| format!("Failed to create calendar event: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Calendar event creation error: {}", body));
    }

    let body: serde_json::Value = resp.json().await
        .map_err(|e| format!("Failed to parse event response: {}", e))?;

    let event_id = body["id"].as_str().unwrap_or("").to_string();
    let html_link = body["htmlLink"].as_str().unwrap_or("").to_string();

    Ok(super::ExportResult {
        success: true,
        external_id: Some(event_id),
        message: format!("Calendar event created: {}", html_link),
    })
}
