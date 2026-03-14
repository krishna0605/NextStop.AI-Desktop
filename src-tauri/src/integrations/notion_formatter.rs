use chrono::{DateTime, Duration, Local, Utc};
use serde::Serialize;
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize)]
pub struct StructuredMetadataField {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StructuredHighlight {
    pub label: String,
    pub emoji: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StructuredActionItem {
    pub description: String,
    pub assignee: Option<String>,
    pub due_date: Option<String>,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StructuredMeetingStats {
    pub metadata_count: usize,
    pub highlight_count: usize,
    pub decision_count: usize,
    pub action_item_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct StructuredMeetingExport {
    pub meeting_title: String,
    pub metadata: Vec<StructuredMetadataField>,
    pub summary_text: String,
    pub highlights: Vec<StructuredHighlight>,
    pub decisions: Vec<String>,
    pub action_items: Vec<StructuredActionItem>,
}

fn title_case_label(label: &str) -> String {
    let mut result = String::new();
    let mut capitalize_next = true;

    for ch in label.chars() {
        if ch == ' ' || ch == '-' {
            capitalize_next = true;
            result.push(ch);
            continue;
        }

        if capitalize_next {
            result.extend(ch.to_uppercase());
            capitalize_next = false;
        } else {
            result.extend(ch.to_lowercase());
        }
    }

    result
}

fn parse_datetime(value: Option<&str>) -> Option<DateTime<Utc>> {
    value.and_then(|item| DateTime::parse_from_rfc3339(item).ok())
        .map(|item| item.with_timezone(&Utc))
}

fn format_datetime_display(value: &DateTime<Utc>) -> String {
    value
        .with_timezone(&Local)
        .format("%b %-d, %Y %-I:%M %p")
        .to_string()
}

fn format_duration(start: Option<DateTime<Utc>>, end: Option<DateTime<Utc>>) -> Option<String> {
    let duration = end?.signed_duration_since(start?);
    if duration <= Duration::zero() {
        return None;
    }

    let total_minutes = duration.num_minutes();
    let hours = total_minutes / 60;
    let minutes = total_minutes % 60;

    match (hours, minutes) {
        (0, mins) => Some(format!("{} min", mins)),
        (hrs, 0) => Some(format!("{} hr", hrs)),
        (hrs, mins) => Some(format!("{} hr {} min", hrs, mins)),
    }
}

fn extract_summary(detail: &serde_json::Value) -> String {
    let combined = detail["summaries"]
        .as_array()
        .map(|summaries| {
            summaries
                .iter()
                .filter_map(|summary| summary["summary"].as_str())
                .collect::<Vec<_>>()
                .join("\n\n")
        })
        .unwrap_or_default();

    if combined.trim().is_empty() {
        detail["meeting"]["summary"]
            .as_str()
            .unwrap_or_default()
            .trim()
            .to_string()
    } else {
        combined.trim().to_string()
    }
}

fn classify_highlight(content: &str) -> (&'static str, &'static str) {
    let normalized = content.to_lowercase();

    if ["blocked", "blocker", "stuck", "issue"].iter().any(|term| normalized.contains(term)) {
        ("Blocker", "🚧")
    } else if ["risk", "concern", "delay", "slip"].iter().any(|term| normalized.contains(term)) {
        ("Risk", "⚠️")
    } else if ["follow up", "follow-up", "next step", "check back"].iter().any(|term| normalized.contains(term)) {
        ("Follow-up", "➡️")
    } else {
        ("Important", "💡")
    }
}

fn clean_sentence(candidate: &str) -> String {
    candidate
        .trim()
        .trim_start_matches('-')
        .trim_start_matches('*')
        .trim()
        .trim_end_matches('.')
        .trim()
        .to_string()
}

fn extract_decisions(summary_text: &str, highlights: &[StructuredHighlight]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut decisions = Vec::new();
    let decision_markers = ["decided", "agreed", "moving forward", "final call", "will ", "approved"];

    let mut candidates = Vec::new();
    candidates.extend(
        summary_text
            .split(['\n', '.'])
            .map(clean_sentence)
            .filter(|line| !line.is_empty()),
    );
    candidates.extend(highlights.iter().map(|highlight| clean_sentence(&highlight.content)));

    for candidate in candidates {
        let normalized = candidate.to_lowercase();
        if decision_markers
            .iter()
            .any(|marker| normalized.contains(marker))
        {
            let dedupe_key = normalized.replace(char::is_whitespace, " ");
            if seen.insert(dedupe_key) {
                decisions.push(candidate);
            }
        }
    }

    decisions
}

fn extract_participants(detail: &serde_json::Value) -> String {
    detail["participants"]
        .as_array()
        .map(|participants| {
            participants
                .iter()
                .filter_map(|participant| {
                    participant["displayName"]
                        .as_str()
                        .or_else(|| participant["label"].as_str())
                        .or_else(|| participant["defaultLabel"].as_str())
                })
                .filter(|value| !value.trim().is_empty())
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default()
}

fn extract_action_items(detail: &serde_json::Value) -> Vec<StructuredActionItem> {
    detail["actionItems"]
        .as_array()
        .map(|items| {
            items.iter()
                .map(|item| StructuredActionItem {
                    description: item["description"].as_str().unwrap_or("Task").trim().to_string(),
                    assignee: item["assignee"]
                        .as_str()
                        .map(|value| value.trim().to_string())
                        .filter(|value| !value.is_empty()),
                    due_date: item["dueDate"]
                        .as_str()
                        .map(|value| value.trim().to_string())
                        .filter(|value| !value.is_empty()),
                    status: item["status"].as_str().unwrap_or("open").to_string(),
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn build_structured_export(detail: &serde_json::Value) -> StructuredMeetingExport {
    let meeting = &detail["meeting"];
    let meeting_title = meeting["title"].as_str().unwrap_or("Meeting").to_string();
    let start = parse_datetime(meeting["startTime"].as_str());
    let end = parse_datetime(meeting["endTime"].as_str());
    let participants = extract_participants(detail);
    let summary_text = extract_summary(detail);

    let highlights = detail["highlights"]
        .as_array()
        .map(|items| {
            items.iter()
                .filter_map(|highlight| highlight["content"].as_str())
                .map(|content| {
                    let (label, emoji) = classify_highlight(content);
                    StructuredHighlight {
                        label: label.to_string(),
                        emoji: emoji.to_string(),
                        content: content.trim().to_string(),
                    }
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let decisions = extract_decisions(&summary_text, &highlights);
    let action_items = extract_action_items(detail);

    let mut metadata = Vec::new();
    if let Some(start_value) = start.as_ref() {
        metadata.push(StructuredMetadataField {
            label: "Date".to_string(),
            value: format_datetime_display(start_value),
        });
    }
    if let Some(end_value) = end.as_ref() {
        metadata.push(StructuredMetadataField {
            label: "End Time".to_string(),
            value: format_datetime_display(end_value),
        });
    }
    if let Some(duration) = format_duration(start, end) {
        metadata.push(StructuredMetadataField {
            label: "Duration".to_string(),
            value: duration,
        });
    }
    if !participants.is_empty() {
        metadata.push(StructuredMetadataField {
            label: "Participants".to_string(),
            value: participants,
        });
    }
    metadata.push(StructuredMetadataField {
        label: "Status".to_string(),
        value: title_case_label(meeting["status"].as_str().unwrap_or("complete")),
    });
    metadata.push(StructuredMetadataField {
        label: "Source".to_string(),
        value: "NextStop AI desktop app".to_string(),
    });

    StructuredMeetingExport {
        meeting_title,
        metadata,
        summary_text,
        highlights,
        decisions,
        action_items,
    }
}

pub fn build_markdown(export: &StructuredMeetingExport) -> String {
    let mut markdown = format!("# {}\n\n", export.meeting_title);

    if !export.metadata.is_empty() {
        markdown.push_str("## Meeting Metadata\n\n");
        for field in &export.metadata {
            markdown.push_str(&format!("- {}: {}\n", field.label, field.value));
        }
        markdown.push('\n');
    }

    markdown.push_str("## AI Summary\n\n");
    if export.summary_text.trim().is_empty() {
        markdown.push_str("No summary generated.\n\n");
    } else {
        markdown.push_str(export.summary_text.trim());
        markdown.push_str("\n\n");
    }

    if !export.highlights.is_empty() {
        markdown.push_str("## Smart Highlights\n\n");
        for highlight in &export.highlights {
            markdown.push_str(&format!(
                "- {} {}: {}\n",
                highlight.emoji, highlight.label, highlight.content
            ));
        }
        markdown.push('\n');
    }

    if !export.decisions.is_empty() {
        markdown.push_str("## Decisions\n\n");
        for decision in &export.decisions {
            markdown.push_str(&format!("- {}\n", decision));
        }
        markdown.push('\n');
    }

    if !export.action_items.is_empty() {
        markdown.push_str("## Action Items\n\n");
        for item in &export.action_items {
            let status = if item.status == "done" { "x" } else { " " };
            markdown.push_str(&format!("- [{}] {}", status, item.description));

            let mut suffix = Vec::new();
            if let Some(assignee) = &item.assignee {
                suffix.push(format!("Owner: {}", assignee));
            }
            if let Some(due_date) = &item.due_date {
                suffix.push(format!("Due: {}", due_date));
            }
            if !suffix.is_empty() {
                markdown.push_str(&format!(" ({})", suffix.join(" | ")));
            }
            markdown.push('\n');
        }
        markdown.push('\n');
    }

    markdown
}

pub fn build_notion_blocks(export: &StructuredMeetingExport) -> Vec<serde_json::Value> {
    let mut blocks = Vec::new();

    if !export.metadata.is_empty() {
        blocks.push(serde_json::json!({
            "object": "block",
            "type": "heading_2",
            "heading_2": { "rich_text": [{ "text": { "content": "Meeting Metadata" } }] }
        }));
        for field in &export.metadata {
            blocks.push(serde_json::json!({
                "object": "block",
                "type": "bulleted_list_item",
                "bulleted_list_item": {
                    "rich_text": [{ "text": { "content": format!("{}: {}", field.label, field.value) } }]
                }
            }));
        }
    }

    blocks.push(serde_json::json!({
        "object": "block",
        "type": "heading_2",
        "heading_2": { "rich_text": [{ "text": { "content": "AI Summary" } }] }
    }));
    blocks.push(serde_json::json!({
        "object": "block",
        "type": "paragraph",
        "paragraph": {
            "rich_text": [{
                "text": { "content": if export.summary_text.trim().is_empty() { "No summary generated." } else { export.summary_text.trim() } }
            }]
        }
    }));

    if !export.highlights.is_empty() {
        blocks.push(serde_json::json!({
            "object": "block",
            "type": "heading_2",
            "heading_2": { "rich_text": [{ "text": { "content": "Smart Highlights" } }] }
        }));

        for highlight in &export.highlights {
            blocks.push(serde_json::json!({
                "object": "block",
                "type": "callout",
                "callout": {
                    "rich_text": [{ "text": { "content": format!("{}: {}", highlight.label, highlight.content) } }],
                    "icon": { "emoji": highlight.emoji }
                }
            }));
        }
    }

    if !export.decisions.is_empty() {
        blocks.push(serde_json::json!({
            "object": "block",
            "type": "heading_2",
            "heading_2": { "rich_text": [{ "text": { "content": "Decisions" } }] }
        }));

        for decision in &export.decisions {
            blocks.push(serde_json::json!({
                "object": "block",
                "type": "bulleted_list_item",
                "bulleted_list_item": {
                    "rich_text": [{ "text": { "content": decision } }]
                }
            }));
        }
    }

    if !export.action_items.is_empty() {
        blocks.push(serde_json::json!({
            "object": "block",
            "type": "heading_2",
            "heading_2": { "rich_text": [{ "text": { "content": "Action Items" } }] }
        }));

        for item in &export.action_items {
            let mut content = item.description.clone();
            let mut suffix = Vec::new();
            if let Some(assignee) = &item.assignee {
                suffix.push(format!("Owner: {}", assignee));
            }
            if let Some(due_date) = &item.due_date {
                suffix.push(format!("Due: {}", due_date));
            }
            if !suffix.is_empty() {
                content.push_str(&format!(" ({})", suffix.join(" | ")));
            }

            blocks.push(serde_json::json!({
                "object": "block",
                "type": "to_do",
                "to_do": {
                    "checked": item.status == "done",
                    "rich_text": [{ "text": { "content": content } }]
                }
            }));
        }
    }

    blocks
}

pub fn build_stats(export: &StructuredMeetingExport) -> StructuredMeetingStats {
    StructuredMeetingStats {
        metadata_count: export.metadata.len(),
        highlight_count: export.highlights.len(),
        decision_count: export.decisions.len(),
        action_item_count: export.action_items.len(),
    }
}
