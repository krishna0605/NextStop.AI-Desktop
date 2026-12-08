use chrono::{DateTime, Duration, Local, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotionRenderOptions {
    pub include_transcript: bool,
    pub include_summary: bool,
    pub include_highlights: bool,
    pub include_decisions: bool,
    pub include_action_items: bool,
    pub include_risks: bool,
    pub include_follow_up_context: bool,
    pub include_tags: bool,
    pub auto_follow_up_detection: bool,
}

impl Default for NotionRenderOptions {
    fn default() -> Self {
        Self {
            include_transcript: true,
            include_summary: true,
            include_highlights: true,
            include_decisions: true,
            include_action_items: true,
            include_risks: true,
            include_follow_up_context: true,
            include_tags: true,
            auto_follow_up_detection: true,
        }
    }
}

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
    pub meeting_date_label: String,
    pub metadata: Vec<StructuredMetadataField>,
    pub tags: Vec<String>,
    pub summary_text: String,
    pub highlights: Vec<StructuredHighlight>,
    pub decisions: Vec<String>,
    pub action_items: Vec<StructuredActionItem>,
    pub risks_and_blockers: Vec<String>,
    pub follow_up_context: Vec<String>,
    pub transcript_lines: Vec<String>,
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
    value
        .and_then(|item| DateTime::parse_from_rfc3339(item).ok())
        .map(|item| item.with_timezone(&Utc))
}

fn format_datetime_display(value: &DateTime<Utc>) -> String {
    value
        .with_timezone(&Local)
        .format("%b %-d, %Y %-I:%M %p")
        .to_string()
}

fn format_date_label(value: &DateTime<Utc>) -> String {
    value.with_timezone(&Local).format("%b %-d, %Y").to_string()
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
    if let Some(summary_full) = detail["synthesis"]["summaryFull"].as_str() {
        if !summary_full.trim().is_empty() {
            return summary_full.trim().to_string();
        }
    }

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

    if ["blocked", "blocker", "stuck", "issue"]
        .iter()
        .any(|term| normalized.contains(term))
    {
        ("Blocker", "🚧")
    } else if ["risk", "concern", "delay", "slip"]
        .iter()
        .any(|term| normalized.contains(term))
    {
        ("Risk", "⚠️")
    } else if ["follow up", "follow-up", "next step", "check back"]
        .iter()
        .any(|term| normalized.contains(term))
    {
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

fn extract_decisions(
    detail: &serde_json::Value,
    summary_text: &str,
    highlights: &[StructuredHighlight],
) -> Vec<String> {
    let direct = detail["decisions"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item["content"].as_str())
                .map(|item| item.trim().to_string())
                .filter(|item| !item.is_empty())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    if !direct.is_empty() {
        return direct;
    }

    let mut seen = HashSet::new();
    let mut decisions = Vec::new();
    let decision_markers = [
        "decided",
        "agreed",
        "moving forward",
        "final call",
        "will ",
        "approved",
    ];

    let mut candidates = Vec::new();
    candidates.extend(
        summary_text
            .split(['\n', '.'])
            .map(clean_sentence)
            .filter(|line| !line.is_empty()),
    );
    candidates.extend(
        highlights
            .iter()
            .map(|highlight| clean_sentence(&highlight.content)),
    );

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
            items
                .iter()
                .map(|item| StructuredActionItem {
                    description: item["description"]
                        .as_str()
                        .unwrap_or("Task")
                        .trim()
                        .to_string(),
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

fn extract_tags(detail: &serde_json::Value) -> Vec<String> {
    detail["meeting"]["tags"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str())
                .map(|item| item.trim().to_string())
                .filter(|item| !item.is_empty())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
}

fn extract_risks_and_blockers(highlights: &[StructuredHighlight]) -> Vec<String> {
    let direct = highlights
        .iter()
        .filter(|highlight| matches!(highlight.label.as_str(), "Risk" | "Blocker"))
        .map(|highlight| format!("{}: {}", highlight.label, highlight.content))
        .collect::<Vec<_>>();
    direct
}

fn extract_risks_and_blockers_from_detail(
    detail: &serde_json::Value,
    highlights: &[StructuredHighlight],
) -> Vec<String> {
    let direct = detail["risks"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item["content"].as_str())
                .map(|item| item.trim().to_string())
                .filter(|item| !item.is_empty())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    if !direct.is_empty() {
        return direct;
    }

    extract_risks_and_blockers(highlights)
}

fn extract_follow_up_context_direct(
    detail: &serde_json::Value,
    summary_text: &str,
    highlights: &[StructuredHighlight],
    tags: &[String],
    auto_follow_up_detection: bool,
) -> Vec<String> {
    let direct = detail["followUps"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item["content"].as_str())
                .map(|item| item.trim().to_string())
                .filter(|item| !item.is_empty())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    if !direct.is_empty() {
        return direct;
    }

    extract_follow_up_context(summary_text, highlights, tags, auto_follow_up_detection)
}

fn extract_executive_bullets(detail: &serde_json::Value) -> Vec<String> {
    detail["synthesis"]["executiveBullets"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str())
                .map(|item| item.trim().to_string())
                .filter(|item| !item.is_empty())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
}

fn extract_follow_up_context(
    summary_text: &str,
    highlights: &[StructuredHighlight],
    tags: &[String],
    auto_follow_up_detection: bool,
) -> Vec<String> {
    let mut context = Vec::new();

    if !tags.is_empty() {
        context.push(format!("Tags: {}", tags.join(", ")));
    }

    if auto_follow_up_detection {
        let summary_lower = summary_text.to_lowercase();
        if [
            "follow up",
            "follow-up",
            "revisit",
            "next week",
            "next steps",
        ]
        .iter()
        .any(|term| summary_lower.contains(term))
        {
            context.push(
                "This meeting appears to continue a previous discussion or lead into a follow-up."
                    .to_string(),
            );
        }

        let follow_up_highlights = highlights
            .iter()
            .filter(|highlight| highlight.label == "Follow-up")
            .map(|highlight| highlight.content.clone())
            .collect::<Vec<_>>();

        if !follow_up_highlights.is_empty() {
            context.extend(follow_up_highlights);
        }
    }

    context
}

fn extract_transcript_lines(detail: &serde_json::Value) -> Vec<String> {
    detail["transcriptChunks"]
        .as_array()
        .map(|chunks| {
            chunks
                .iter()
                .filter_map(|chunk| {
                    let speaker = chunk["speakerId"].as_str().unwrap_or("Unknown").trim();
                    let content = chunk["content"].as_str().unwrap_or("").trim();
                    if content.is_empty() {
                        None
                    } else {
                        Some(format!("{}: {}", speaker, content))
                    }
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
}

pub fn build_structured_export(
    detail: &serde_json::Value,
    options: &NotionRenderOptions,
) -> StructuredMeetingExport {
    let meeting = &detail["meeting"];
    let meeting_title = meeting["title"].as_str().unwrap_or("Meeting").to_string();
    let start = parse_datetime(meeting["startTime"].as_str());
    let end = parse_datetime(meeting["endTime"].as_str());
    let meeting_date_label = start
        .as_ref()
        .map(format_date_label)
        .unwrap_or_else(|| "Undated".to_string());
    let participants = extract_participants(detail);
    let summary_text = extract_summary(detail);
    let tags = extract_tags(detail);

    let highlights = detail["highlights"]
        .as_array()
        .map(|items| {
            items
                .iter()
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

    let decisions = extract_decisions(detail, &summary_text, &highlights);
    let action_items = extract_action_items(detail);
    let risks_and_blockers = extract_risks_and_blockers_from_detail(detail, &highlights);
    let follow_up_context = extract_follow_up_context_direct(
        detail,
        &summary_text,
        &highlights,
        &tags,
        options.auto_follow_up_detection,
    );
    let transcript_lines = extract_transcript_lines(detail);
    let executive_bullets = extract_executive_bullets(detail);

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
    if !executive_bullets.is_empty() {
        metadata.push(StructuredMetadataField {
            label: "Executive Bullets".to_string(),
            value: executive_bullets.join(" • "),
        });
    }

    StructuredMeetingExport {
        meeting_title,
        meeting_date_label,
        metadata,
        tags,
        summary_text,
        highlights,
        decisions,
        action_items,
        risks_and_blockers,
        follow_up_context,
        transcript_lines,
    }
}

pub fn build_page_title(
    export: &StructuredMeetingExport,
    title_template: &str,
    override_title: Option<&str>,
) -> String {
    if let Some(title) = override_title {
        if !title.trim().is_empty() {
            return title.trim().to_string();
        }
    }

    let template = if title_template.trim().is_empty() {
        "{meeting_title} - {date}"
    } else {
        title_template
    };

    let tags = if export.tags.is_empty() {
        String::new()
    } else {
        export.tags.join(", ")
    };

    template
        .replace("{meeting_title}", &export.meeting_title)
        .replace("{date}", &export.meeting_date_label)
        .replace("{tags}", &tags)
}

pub fn build_markdown(export: &StructuredMeetingExport, options: &NotionRenderOptions) -> String {
    let mut markdown = format!("# {}\n\n", export.meeting_title);

    if !export.metadata.is_empty() {
        markdown.push_str("## Meeting Metadata\n\n");
        for field in &export.metadata {
            markdown.push_str(&format!("- {}: {}\n", field.label, field.value));
        }
        markdown.push('\n');
    }

    if options.include_tags && !export.tags.is_empty() {
        markdown.push_str("## Tags\n\n");
        for tag in &export.tags {
            markdown.push_str(&format!("- {}\n", tag));
        }
        markdown.push('\n');
    }

    if options.include_summary {
        markdown.push_str("## AI Summary\n\n");
        if export.summary_text.trim().is_empty() {
            markdown.push_str("No summary generated.\n\n");
        } else {
            markdown.push_str(export.summary_text.trim());
            markdown.push_str("\n\n");
        }
    }

    if options.include_highlights && !export.highlights.is_empty() {
        markdown.push_str("## Smart Highlights\n\n");
        for highlight in &export.highlights {
            markdown.push_str(&format!(
                "- {} {}: {}\n",
                highlight.emoji, highlight.label, highlight.content
            ));
        }
        markdown.push('\n');
    }

    if options.include_decisions && !export.decisions.is_empty() {
        markdown.push_str("## Decisions\n\n");
        for decision in &export.decisions {
            markdown.push_str(&format!("- {}\n", decision));
        }
        markdown.push('\n');
    }

    if options.include_action_items && !export.action_items.is_empty() {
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

    if options.include_risks && !export.risks_and_blockers.is_empty() {
        markdown.push_str("## Risks / Blockers\n\n");
        for item in &export.risks_and_blockers {
            markdown.push_str(&format!("- {}\n", item));
        }
        markdown.push('\n');
    }

    if options.include_follow_up_context && !export.follow_up_context.is_empty() {
        markdown.push_str("## Follow-Up Context\n\n");
        for item in &export.follow_up_context {
            markdown.push_str(&format!("- {}\n", item));
        }
        markdown.push('\n');
    }

    if options.include_transcript && !export.transcript_lines.is_empty() {
        markdown.push_str("## Transcript\n\n");
        for line in &export.transcript_lines {
            markdown.push_str(&format!("- {}\n", line));
        }
        markdown.push('\n');
    }

    markdown
}

pub fn build_notion_blocks(
    export: &StructuredMeetingExport,
    options: &NotionRenderOptions,
) -> Vec<serde_json::Value> {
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

    if options.include_tags && !export.tags.is_empty() {
        blocks.push(serde_json::json!({
            "object": "block",
            "type": "heading_2",
            "heading_2": { "rich_text": [{ "text": { "content": "Tags" } }] }
        }));
        for tag in &export.tags {
            blocks.push(serde_json::json!({
                "object": "block",
                "type": "bulleted_list_item",
                "bulleted_list_item": {
                    "rich_text": [{ "text": { "content": tag } }]
                }
            }));
        }
    }

    if options.include_summary {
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
    }

    if options.include_highlights && !export.highlights.is_empty() {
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

    if options.include_decisions && !export.decisions.is_empty() {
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

    if options.include_action_items && !export.action_items.is_empty() {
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

    if options.include_risks && !export.risks_and_blockers.is_empty() {
        blocks.push(serde_json::json!({
            "object": "block",
            "type": "heading_2",
            "heading_2": { "rich_text": [{ "text": { "content": "Risks / Blockers" } }] }
        }));

        for item in &export.risks_and_blockers {
            blocks.push(serde_json::json!({
                "object": "block",
                "type": "bulleted_list_item",
                "bulleted_list_item": {
                    "rich_text": [{ "text": { "content": item } }]
                }
            }));
        }
    }

    if options.include_follow_up_context && !export.follow_up_context.is_empty() {
        blocks.push(serde_json::json!({
            "object": "block",
            "type": "heading_2",
            "heading_2": { "rich_text": [{ "text": { "content": "Follow-Up Context" } }] }
        }));

        for item in &export.follow_up_context {
            blocks.push(serde_json::json!({
                "object": "block",
                "type": "bulleted_list_item",
                "bulleted_list_item": {
                    "rich_text": [{ "text": { "content": item } }]
                }
            }));
        }
    }

    if options.include_transcript && !export.transcript_lines.is_empty() {
        blocks.push(serde_json::json!({
            "object": "block",
            "type": "heading_2",
            "heading_2": { "rich_text": [{ "text": { "content": "Transcript" } }] }
        }));

        for line in &export.transcript_lines {
            blocks.push(serde_json::json!({
                "object": "block",
                "type": "paragraph",
                "paragraph": {
                    "rich_text": [{ "text": { "content": line } }]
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
