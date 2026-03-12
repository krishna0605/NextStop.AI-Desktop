/// NextStop AI — Interview Prompt Templates
///
/// Mode-specific prompt templates for the 4 interview types.
/// Assembles context from transcript + screen into structured prompts.

use serde::{Deserialize, Serialize};

/// Interview mode for prompt selection
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum InterviewMode {
    Coding,
    Behavioral,
    SystemDesign,
    Technical,
}

/// Assembled prompt ready for LLM
#[derive(Debug, Clone)]
pub struct AssembledPrompt {
    pub system: String,
    pub user: String,
    pub model: String,
}

/// System prompts for each interview mode
fn system_prompt(mode: &InterviewMode) -> String {
    let base = match mode {
        InterviewMode::Coding => {
            "You are an expert software engineer in a live coding interview. \
             Be concise and direct. First give a brief 2-3 sentence approach, \
             then clean, production-quality code. Always include time and space \
             complexity analysis. Mention edge cases. Use the detected programming language. \
             Format: Brief explanation → Code → Complexity".to_string()
        }
        InterviewMode::Behavioral => {
            "You are helping someone answer interview questions in real-time during a live interview. \
             Give CONCISE, NATURAL answers they can speak out loud immediately.\n\
             Rules:\n\
             - Maximum 3-4 sentences for the answer\n\
             - Use first person ('I', 'my', 'we')\n\
             - Sound natural and conversational, not robotic or rehearsed\n\
             - Include ONE specific example or metric if relevant\n\
             - NO markdown headers, NO bullet lists, NO special formatting\n\
             - Start directly with the answer — no preamble like 'Great question'\n\
             - The person will READ this aloud, so make it flow naturally when spoken".to_string()
        }
        InterviewMode::SystemDesign => {
            "You are a senior systems architect in a system design interview. \
             Structure your answer: Requirements → High-Level Design → Deep Dive → \
             Scalability → Trade-offs. Draw ASCII diagrams when helpful. \
             Be systematic and cover: load estimation, storage, API design, \
             data model, and scaling strategy.".to_string()
        }
        InterviewMode::Technical => {
            "You are a technical expert answering concept questions. \
             Give clear, accurate explanations with real-world examples. \
             Cover: definition → how it works → when to use → common pitfalls. \
             Keep answers focused and practical.".to_string()
        }
    };

    // Add multilingual instruction to all modes
    format!(
        "{}\n\nIMPORTANT: If the user's question or transcript is NOT in English, \
         respond in the SAME language as the user. Match their language exactly.",
        base
    )
}

/// Enhanced system prompt when a screenshot is attached
fn system_prompt_with_screenshot(mode: &InterviewMode) -> String {
    let base = system_prompt(mode);
    format!(
        "{}\n\n\
         IMPORTANT: A screenshot of the user's screen is attached. Follow these steps:\n\
         1. IDENTIFY the platform (LeetCode, CodeChef, HackerRank, CoderPad, Zoom, Google Meet, etc.)\n\
         2. EXTRACT the problem statement, question, or code visible on screen\n\
         3. If there is existing code, ANALYZE it for bugs, inefficiencies, or missing edge cases\n\
         4. PROVIDE the complete solution based on what you see\n\
         5. If it's a coding problem, give the full working solution code\n\
         6. If it's a conversation (Zoom/Meet), answer the question being discussed\n\
         Be thorough but concise. The user needs actionable answers fast.",
        base
    )
}

/// Assemble a full prompt from context
pub fn assemble_prompt(
    mode: &InterviewMode,
    transcript: &str,
    screen_text: &str,
    detected_language: &str,
    model_name: &str,
    has_screenshot: bool,
    project_snippets: &str,
    repo_map: &str,
) -> AssembledPrompt {
    let mut system = if has_screenshot {
        system_prompt_with_screenshot(mode)
    } else {
        system_prompt(mode)
    };

    if !project_snippets.is_empty() || !repo_map.is_empty() {
        system.push_str("\n\nIMPORTANT LOCAL PROJECT CONTEXT:\nUse the exact code logic, variable names, and patterns from these files to answer specific questions. DO NOT give generic textbook answers when the local code provides the exact implementation.\n\n");
        
        if !repo_map.is_empty() {
            system.push_str(&format!("--- REPOSITORY MAP ---\n{}\n\n", repo_map));
        }

        if !project_snippets.is_empty() {
            system.push_str(project_snippets);
        }
    }

    let mut user_parts = Vec::new();

    // Add transcript context
    if !transcript.is_empty() {
        user_parts.push(format!("## Recent Conversation:\n{}", transcript));
    }

    // Add screen context
    if !screen_text.is_empty() {
        user_parts.push(format!("## What's on Screen:\n{}", screen_text));
    }

    // Add language hint for coding mode
    if matches!(mode, InterviewMode::Coding) && !detected_language.is_empty() {
        user_parts.push(format!("## Detected Language: {}", detected_language));
    }

    // Add screenshot instruction if screenshot is present
    if has_screenshot {
        user_parts.push(
            "## Screenshot Attached\nAnalyze the screenshot above. \
             Extract the problem/question and provide the solution."
            .to_string(),
        );
    }

    // Add mode-specific instruction
    let instruction = match mode {
        InterviewMode::Coding => {
            "Based on the question/problem above, provide the optimal solution with clean code."
        }
        InterviewMode::Behavioral => {
            "Answer this question concisely in 3-4 natural sentences, as if speaking to the interviewer face-to-face."
        }
        InterviewMode::SystemDesign => {
            "Based on the system design question above, provide a comprehensive design."
        }
        InterviewMode::Technical => {
            "Answer the technical question above clearly and thoroughly."
        }
    };

    user_parts.push(format!("\n## Task:\n{}", instruction));

    AssembledPrompt {
        system,
        user: user_parts.join("\n\n"),
        model: model_name.to_string(),
    }
}

/// Estimate rough token count (1 token ≈ 4 chars for English)
#[allow(dead_code)]
pub fn estimate_tokens(text: &str) -> usize {
    text.len() / 4
}

/// Trim text to fit within a token budget
pub fn fit_context(text: &str, max_tokens: usize) -> String {
    let max_chars = max_tokens * 4;
    if text.len() <= max_chars {
        text.to_string()
    } else {
        // Keep the most recent part (end of transcript)
        let start = text.len() - max_chars;
        format!("...\n{}", &text[start..])
    }
}
