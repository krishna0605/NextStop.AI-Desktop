use crate::db::Database;
use fastembed::{EmbeddingModel, InitOptions, TextEmbedding};
use std::sync::Arc;
use uuid::Uuid;

/// Cross-Meeting Memory Engine (Phase 8)
/// Uses local fastembed to generate embeddings for meeting summaries,
/// stores them in SQLite, and performs semantic search to inject
/// past context into current meetings.
pub struct MemoryEngine {
    model: TextEmbedding,
}

impl MemoryEngine {
    pub fn new() -> Option<Self> {
        let model = match TextEmbedding::try_new(Default::default()) {
            Ok(m) => m,
            Err(e) => {
                eprintln!("[MemoryEngine] Failed to initialize fastembed: {}", e);
                return None;
            }
        };

        Some(Self { model })
    }

    /// Generate an embedding for a finalized meeting summary and save it to SQLite.
    pub fn memorize_summary(&mut self, db: &Database, meeting_id: &str, summary: &str) {
        if summary.trim().is_empty() {
            return;
        }

        let _ = match self.model.embed(vec![summary], None) {
            Ok(mut embeddings) => {
                if let Some(vec) = embeddings.pop() {
                    let id = Uuid::new_v4().to_string();
                    if let Err(e) = db.save_meeting_embedding(
                        id,
                        meeting_id.to_string(),
                        summary.to_string(),
                        vec,
                    ) {
                        eprintln!("[MemoryEngine] Save failed: {}", e);
                    } else {
                        eprintln!(
                            "[MemoryEngine] Memorized summary for meeting {}",
                            meeting_id
                        );
                    }
                }
            }
            Err(e) => eprintln!("[MemoryEngine] Embed failed: {}", e),
        };
    }

    /// Retrieve top N past meeting summaries relevant to the current transcript
    pub fn retrieve_context(
        &mut self,
        db: &Database,
        current_transcript: &str,
        top_k: usize,
    ) -> Vec<String> {
        if current_transcript.trim().is_empty() {
            return vec![];
        }

        let query_embedding = match self.model.embed(vec![current_transcript], None) {
            Ok(mut v) => {
                if let Some(first) = v.pop() {
                    first
                } else {
                    return vec![];
                }
            }
            Err(_) => return vec![],
        };

        let past_embeddings = match db.get_all_embeddings() {
            Ok(e) => e,
            Err(_) => return vec![],
        };

        if past_embeddings.is_empty() {
            return vec![];
        }

        let mut scored: Vec<(f32, String)> = past_embeddings
            .into_iter()
            .map(|(_m_id, summary, past_vec)| {
                let score = cosine_similarity(&query_embedding, &past_vec);
                (score, summary)
            })
            .collect();

        // Sort descending by similarity
        scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));

        // Return top N matching summaries above threshold 0.3
        scored
            .into_iter()
            .take(top_k)
            .filter(|(score, _)| *score > 0.3)
            .map(|(_, summary)| summary)
            .collect()
    }
}

fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    let mut dot = 0.0;
    let mut norm_a = 0.0;
    let mut norm_b = 0.0;

    for (x, y) in a.iter().zip(b.iter()) {
        dot += x * y;
        norm_a += x * x;
        norm_b += y * y;
    }

    if norm_a == 0.0 || norm_b == 0.0 {
        return 0.0;
    }

    dot / (norm_a.sqrt() * norm_b.sqrt())
}
