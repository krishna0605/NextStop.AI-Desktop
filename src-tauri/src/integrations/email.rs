use crate::db::Database;

/// Generate a formatted follow-up email draft from meeting data
pub fn generate_email_draft(
    db: &Database,
    meeting_id: String,
    sender_name: &str,
) -> Result<EmailDraft, String> {
    let detail = db
        .get_meeting_detail(meeting_id)
        .map_err(|e| format!("Failed to load meeting: {}", e))?;

    let meeting = &detail["meeting"];
    let title = meeting["title"].as_str().unwrap_or("Meeting");
    let summaries = detail["summaries"].as_array();
    let action_items = detail["actionItems"].as_array();

    let combined_summary = detail["synthesis"]["summaryFull"]
        .as_str()
        .filter(|value| !value.trim().is_empty())
        .map(|value| value.trim().to_string())
        .or_else(|| {
            summaries.map(|s| {
                s.iter()
                    .filter_map(|x| x["summary"].as_str())
                    .collect::<Vec<_>>()
                    .join(" ")
            })
        })
        .unwrap_or_else(|| "Meeting summary not available.".to_string());

    // Build email body
    let mut body = format!(
        "Hi Team,\n\nThank you for joining the meeting. Here's a summary of what we discussed:\n\n"
    );
    body.push_str("## Summary\n\n");
    body.push_str(&combined_summary);
    body.push_str("\n\n");

    if let Some(items) = action_items {
        if !items.is_empty() {
            body.push_str("## Action Items\n\n");
            for item in items {
                let desc = item["description"].as_str().unwrap_or("Task");
                let assignee = item["assignee"].as_str();
                let due = item["dueDate"].as_str();

                body.push_str(&format!("• {}", desc));
                if let Some(a) = assignee {
                    body.push_str(&format!(" ({})", a));
                }
                if let Some(d) = due {
                    body.push_str(&format!(" — Due: {}", d));
                }
                body.push('\n');
            }
            body.push('\n');
        }
    }

    body.push_str(&format!(
        "Best regards,\n{}\n\nSent via Dory AI Meeting Assistant",
        sender_name
    ));

    let subject = format!("Follow-up: {}", title);

    Ok(EmailDraft {
        subject,
        body,
        suggested_recipients: Vec::new(), // Populated later from calendar API
    })
}

/// Build a mailto: URI from an email draft
pub fn build_mailto_uri(to: &[String], subject: &str, body: &str) -> String {
    let recipients = to.join(",");
    let encoded_subject = urlencoding_simple(subject);
    let encoded_body = urlencoding_simple(body);

    format!(
        "mailto:{}?subject={}&body={}",
        recipients, encoded_subject, encoded_body
    )
}

/// Simple URL encoding for mailto: URIs
fn urlencoding_simple(input: &str) -> String {
    input
        .replace('%', "%25")
        .replace(' ', "%20")
        .replace('\n', "%0A")
        .replace('#', "%23")
        .replace('&', "%26")
        .replace('=', "%3D")
        .replace('+', "%2B")
        .replace('@', "%40")
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct EmailDraft {
    pub subject: String,
    pub body: String,
    pub suggested_recipients: Vec<String>,
}
