use reqwest::Client;
use serde::{Deserialize, Serialize};

const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const CALENDAR_API_BASE: &str = "https://www.googleapis.com/calendar/v3";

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

#[derive(Debug, Serialize, Deserialize)]
pub struct CalendarEventResult {
    pub success: bool,
    pub event_id: String,
    pub calendar_id: String,
    pub html_link: Option<String>,
    pub meet_link: Option<String>,
    pub status: Option<String>,
    pub message: String,
}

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

/// Build the OAuth authorization URL for Google
pub fn build_google_oauth_url(redirect_uri: &str, state: &str, code_challenge: &str) -> String {
    let scopes = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly";
    let client_id = crate::integrations::google_auth::google_client_id();
    format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&access_type=offline&include_granted_scopes=true&prompt=consent&state={}&code_challenge={}&code_challenge_method=S256",
        GOOGLE_AUTH_URL,
        encode_component(&client_id),
        encode_component(redirect_uri),
        encode_component(scopes),
        encode_component(state),
        encode_component(code_challenge),
    )
}

/// Exchange authorization code directly
pub async fn exchange_google_code(
    code: &str,
    redirect_uri: &str,
    code_verifier: &str,
    client_secret: Option<&str>,
) -> Result<GoogleTokenResponse, String> {
    let client = Client::new();
    let client_id = crate::integrations::google_auth::google_client_id();

    let mut params: Vec<(&str, &str)> = vec![
        ("code", code),
        ("client_id", &client_id),
        ("redirect_uri", redirect_uri),
        ("grant_type", "authorization_code"),
        ("code_verifier", code_verifier),
    ];

    if let Some(secret) = client_secret {
        params.push(("client_secret", secret));
    }

    let resp = client
        .post("https://oauth2.googleapis.com/token")
        .form(&params)
        .send()
        .await
        .map_err(|e| format!("Google token exchange HTTP failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Google token exchange error ({}): {}",
            status, body
        ));
    }

    resp.json::<GoogleTokenResponse>()
        .await
        .map_err(|e| format!("Failed to parse Google token response: {}", e))
}

/// Refresh an expired access token directly
pub async fn refresh_google_token(
    refresh_token: &str,
    client_secret: Option<&str>,
) -> Result<GoogleTokenResponse, String> {
    let client = Client::new();
    let client_id = crate::integrations::google_auth::google_client_id();

    let mut params: Vec<(&str, &str)> = vec![
        ("refresh_token", refresh_token),
        ("client_id", &client_id),
        ("grant_type", "refresh_token"),
    ];

    if let Some(secret) = client_secret {
        params.push(("client_secret", secret));
    }

    let resp = client
        .post("https://oauth2.googleapis.com/token")
        .form(&params)
        .send()
        .await
        .map_err(|e| format!("Google token refresh HTTP failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Google token refresh error ({}): {}", status, body));
    }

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

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse calendar list: {}", e))?;

    let items = body["items"].as_array().cloned().unwrap_or_default();

    let calendars: Vec<CalendarInfo> = items
        .iter()
        .filter_map(|cal| {
            let id = cal["id"].as_str()?.to_string();
            let summary = cal["summary"].as_str().unwrap_or("Untitled").to_string();
            Some(CalendarInfo { id, summary })
        })
        .collect();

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
    time_zone: &str,
    attendees: Option<Vec<String>>,
    create_meet: bool,
) -> Result<CalendarEventResult, String> {
    let client = Client::new();
    let encoded_calendar_id = encode_component(calendar_id);

    let mut event = serde_json::json!({
        "summary": title,
        "description": description,
        "start": { "dateTime": start_datetime, "timeZone": time_zone },
        "end": { "dateTime": end_datetime, "timeZone": time_zone },
    });

    if let Some(emails) = attendees {
        let attendee_list: Vec<serde_json::Value> = emails
            .into_iter()
            .map(|e| serde_json::json!({ "email": e }))
            .collect();
        event["attendees"] = serde_json::json!(attendee_list);
    }

    if create_meet {
        event["conferenceData"] = serde_json::json!({
            "createRequest": {
                "requestId": format!("nextstop-{}", uuid::Uuid::new_v4()),
                "conferenceSolutionKey": {
                    "type": "hangoutsMeet"
                }
            }
        });
    }

    let resp = client
        .post(&format!(
            "{}/calendars/{}/events{}",
            CALENDAR_API_BASE,
            encoded_calendar_id,
            if create_meet {
                "?conferenceDataVersion=1"
            } else {
                ""
            }
        ))
        .header("Authorization", format!("Bearer {}", access_token))
        .json(&event)
        .send()
        .await
        .map_err(|e| format!("Failed to create calendar event: {}", e))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Calendar event creation error: {}", body));
    }

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse event response: {}", e))?;

    let event_id = body["id"].as_str().unwrap_or("").to_string();
    let html_link = body["htmlLink"].as_str().unwrap_or("").to_string();
    let meet_link = body["hangoutLink"]
        .as_str()
        .map(|value| value.to_string())
        .or_else(|| {
            body["conferenceData"]["entryPoints"]
                .as_array()
                .and_then(|entry_points| {
                    entry_points.iter().find_map(|entry| {
                        if entry["entryPointType"].as_str() == Some("video") {
                            entry["uri"].as_str().map(|value| value.to_string())
                        } else {
                            None
                        }
                    })
                })
        });
    let status = body["status"].as_str().map(|value| value.to_string());

    Ok(CalendarEventResult {
        success: true,
        event_id,
        calendar_id: calendar_id.to_string(),
        html_link: if html_link.is_empty() {
            None
        } else {
            Some(html_link.clone())
        },
        meet_link: meet_link.clone(),
        status,
        message: meet_link
            .map(|link| format!("Google Meet created: {}", link))
            .unwrap_or_else(|| format!("Calendar event created: {}", html_link)),
    })
}
