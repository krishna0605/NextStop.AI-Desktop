use ignore::WalkBuilder;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};

#[cfg(feature = "enable_fastembed")]
use fastembed::{EmbeddingModel, InitOptions, TextEmbedding};

/// Represents a loaded project file (or chunk of a file)
#[derive(Debug, Clone)]
pub struct ProjectFile {
    pub path: String,
    pub content: String,
    pub vector: Option<Vec<f32>>,
}

#[derive(Clone)]
pub struct ProjectIndex {
    files: Arc<Mutex<Vec<ProjectFile>>>,
    #[cfg(feature = "enable_fastembed")]
    embedder: Arc<Mutex<Option<TextEmbedding>>>,
}

impl ProjectIndex {
    pub fn new() -> Self {
        Self {
            files: Arc::new(Mutex::new(Vec::new())),
            #[cfg(feature = "enable_fastembed")]
            embedder: Arc::new(Mutex::new(None)),
        }
    }

    /// Recursively load files from the provided paths and generate semantic embeddings.
    pub fn reload(&self, root_paths: &[String]) {
        let mut loaded_files = Vec::new();

        #[cfg(feature = "enable_fastembed")]
        {
            let mut model_guard = self.embedder.lock().unwrap();
            if model_guard.is_none() {
                let init_result = std::panic::catch_unwind(|| {
                    let mut options = InitOptions::default();
                    options.model_name = EmbeddingModel::AllMiniLML6V2;
                    options.show_download_progress = true;
                    TextEmbedding::try_new(options)
                });
                match init_result {
                    Ok(Ok(m)) => *model_guard = Some(m),
                    Ok(Err(e)) => eprintln!("[NextStop] Embedder initialization error: {:?}", e),
                    Err(_) => {
                        eprintln!("[NextStop] PANIC initializing embedding model. Disabling.")
                    }
                }
            }
        }

        for root in root_paths {
            let root_path = Path::new(root);
            if !root_path.exists() {
                eprintln!("[NextStop ProjectIndex] Path not found: {}", root);
                continue;
            }

            eprintln!("[NextStop ProjectIndex] Indexing: {}", root);

            let walker = WalkBuilder::new(root)
                .hidden(true)
                .git_ignore(true)
                .ignore(true)
                .parents(true)
                .build();

            let mut batch_contents = Vec::new();
            let mut batch_files = Vec::new();

            for result in walker {
                if let Ok(entry) = result {
                    let path = entry.path();
                    if path.is_file() {
                        // Skip obvious binary/media extensions
                        if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                            let ext_lower = ext.to_lowercase();
                            if [
                                "png", "jpg", "jpeg", "gif", "mp4", "mp3", "wav", "zip", "tar",
                                "gz", "exe", "dll", "so", "dylib", "pdf", "lock",
                            ]
                            .contains(&ext_lower.as_str())
                            {
                                continue;
                            }
                        }

                        // Read content
                        if let Ok(content) = fs::read_to_string(path) {
                            let relative_path = path
                                .strip_prefix(root_path)
                                .unwrap_or(path)
                                .to_string_lossy()
                                .to_string();

                            // A simple symbol-aware chunker with sliding window fallback
                            let mut chunks_with_meta = Vec::new();
                            let lines: Vec<&str> = content.lines().collect();

                            let mut current_chunk = String::new();
                            let mut current_symbol = String::from("Global");
                            let mut start_line = 1;

                            for (i, line) in lines.iter().enumerate() {
                                let line_num = i + 1;
                                let trimmed = line.trim();

                                // Simple heuristical symbol detection
                                if trimmed.starts_with("def ")
                                    || trimmed.starts_with("class ")
                                    || trimmed.starts_with("fn ")
                                    || trimmed.starts_with("struct ")
                                    || trimmed.starts_with("export const ")
                                    || trimmed.starts_with("export function ")
                                    || trimmed.starts_with("export interface")
                                    || trimmed.starts_with("impl ")
                                {
                                    // Wrap up previous chunk if it has enough content
                                    if !current_chunk.trim().is_empty()
                                        && (line_num - start_line > 5 || current_chunk.len() > 100)
                                    {
                                        chunks_with_meta.push((
                                            current_symbol.clone(),
                                            start_line,
                                            line_num - 1,
                                            current_chunk.clone(),
                                        ));
                                        current_chunk.clear();
                                    }

                                    // Extract new symbol
                                    let parts: Vec<&str> = trimmed
                                        .split(&[' ', '(', ':', '{', '<', '='][..])
                                        .collect();
                                    if parts.len() > 1 && !parts[1].is_empty() {
                                        current_symbol = parts[1].to_string();
                                    } else if parts.len() > 2 {
                                        current_symbol = parts[2].to_string();
                                    } else {
                                        current_symbol = trimmed.to_string();
                                    }
                                    start_line = line_num;
                                }

                                current_chunk.push_str(line);
                                current_chunk.push('\n');

                                // Max chunk size fallback (e.g. 50 lines) to prevent huge un-split blocks
                                if line_num - start_line >= 50 {
                                    chunks_with_meta.push((
                                        current_symbol.clone(),
                                        start_line,
                                        line_num,
                                        current_chunk.clone(),
                                    ));
                                    current_chunk.clear();
                                    start_line = line_num + 1;
                                }
                            }

                            // Flush remaining
                            if !current_chunk.trim().is_empty() {
                                chunks_with_meta.push((
                                    current_symbol.clone(),
                                    start_line,
                                    lines.len().max(1),
                                    current_chunk,
                                ));
                            }

                            for (symbol, start, end, chunk) in chunks_with_meta {
                                if chunk.trim().is_empty() {
                                    continue;
                                }
                                let meta_header = format!(
                                    "File: {} | Symbol: {} | Lines: {}-{}",
                                    relative_path, symbol, start, end
                                );
                                let full_text = format!("{}\nCode:\n{}", meta_header, chunk);

                                batch_contents.push(full_text.clone());
                                batch_files.push(ProjectFile {
                                    path: relative_path.clone(),
                                    content: full_text,
                                    vector: None,
                                });
                            }
                        }
                    }
                }
            }

            #[cfg(feature = "enable_fastembed")]
            {
                let mut embedder_guard = self.embedder.lock().unwrap();
                if let Some(embedder) = embedder_guard.as_mut() {
                    if !batch_contents.is_empty() {
                        let embed_result =
                            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                                embedder.embed(batch_contents.clone(), None)
                            }));
                        match embed_result {
                            Ok(Ok(embeddings)) => {
                                for (mut file, vector) in batch_files.into_iter().zip(embeddings) {
                                    file.vector = Some(vector);
                                    loaded_files.push(file);
                                }
                            }
                            _ => {
                                loaded_files.extend(batch_files);
                            }
                        }
                    }
                } else {
                    loaded_files.extend(batch_files);
                }
            }
            #[cfg(not(feature = "enable_fastembed"))]
            {
                loaded_files.extend(batch_files);
            }
        }

        let count = loaded_files.len();
        let mut files_guard = self.files.lock().unwrap();
        *files_guard = loaded_files;
        eprintln!(
            "[NextStop ProjectIndex] Indexed and embedded {} chunks from {} roots.",
            count,
            root_paths.len()
        );
    }

    /// Search the indexed files for the given question using Cosine Similarity.
    /// Returns the top N most relevant files.
    pub fn search(
        &self,
        question: &str,
        max_files: usize,
        max_total_chars: usize,
    ) -> Vec<ProjectFile> {
        let files = self.files.lock().unwrap();
        if files.is_empty() {
            return Vec::new();
        }

        if question.trim().is_empty() {
            return Vec::new();
        }

        // Embed the question
        #[cfg(feature = "enable_fastembed")]
        let query_vector = {
            let mut embedder_guard = self.embedder.lock().unwrap();

            if embedder_guard.is_none() {
                let result = std::panic::catch_unwind(|| {
                    let mut options = InitOptions::default();
                    options.model_name = EmbeddingModel::AllMiniLML6V2;
                    options.show_download_progress = false;
                    TextEmbedding::try_new(options)
                });
                match result {
                    Ok(Ok(m)) => *embedder_guard = Some(m),
                    _ => *embedder_guard = None,
                }
            }

            if let Some(model) = embedder_guard.as_mut() {
                let qclone = question.to_string();
                let embed_result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    model.embed(vec![qclone], None)
                }));
                match embed_result {
                    Ok(Ok(mut v)) => {
                        if !v.is_empty() {
                            Some(v.remove(0))
                        } else {
                            None
                        }
                    }
                    _ => None,
                }
            } else {
                None
            }
        };

        #[cfg(not(feature = "enable_fastembed"))]
        let query_vector: Option<Vec<f32>> = None;

        let query_lower = question.to_lowercase();
        let query_words: Vec<String> = query_lower
            .split_whitespace()
            .map(|s| s.trim_matches(|c: char| !c.is_alphanumeric()).to_string())
            .filter(|s| s.len() > 3)
            .collect();

        // Compute scores using embeddings when available, with lexical fallback always enabled.
        let mut scores: Vec<(usize, f32)> = files
            .iter()
            .enumerate()
            .filter_map(|(idx, file)| {
                let mut score = 0.0;

                if let (Some(query_vec), Some(file_vec)) =
                    (query_vector.as_ref(), file.vector.as_ref())
                {
                    score += cosine_similarity(query_vec, file_vec);
                }

                let path_lower = file.path.to_lowercase();
                let content_lower = file.content.to_lowercase();

                if path_lower.contains(&query_lower) {
                    score += 0.35;
                } else if query_lower.contains(&path_lower) {
                    score += 0.1;
                }

                if content_lower.contains(&query_lower) {
                    score += 0.25;
                }

                for word in &query_words {
                    if path_lower.contains(word) {
                        score += 0.2;
                    }
                    if content_lower.contains(word) {
                        score += 0.15;
                    }
                }

                if score > 0.0 {
                    Some((idx, score))
                } else {
                    None
                }
            })
            .collect();

        if scores.is_empty() {
            return Vec::new();
        }

        scores.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

        let top_12: Vec<(usize, f32)> = scores.into_iter().take(12).collect();

        let mut reranked: Vec<(usize, f32)> = top_12
            .into_iter()
            .map(|(idx, orig_score)| {
                let file = &files[idx];
                let content_lower = file.content.to_lowercase();
                let mut overlap = 0.0;

                for word in &query_words {
                    if content_lower.contains(word) {
                        overlap += 0.15;
                    }
                }

                (idx, orig_score + overlap)
            })
            .collect();

        if reranked.is_empty() {
            return Vec::new();
        }

        // Sort again by final_score
        reranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

        let mut results = Vec::new();
        let mut total_chars = 0;

        for (idx, _score) in reranked {
            let file = &files[idx];

            // Format output block. Content already contains meta_header
            let formatted_content = format!("---\n{}", file.content);

            if total_chars + formatted_content.len() > max_total_chars && !results.is_empty() {
                break; // Exceeds context window
            }

            let mut out_file = file.clone();
            out_file.content = formatted_content.clone(); // Replace content with the formatted block
            results.push(out_file);
            total_chars += formatted_content.len();

            if results.len() >= max_files {
                break;
            }
        }

        results
    }
}

/// Computes the cosine similarity between two vectors.
fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() {
        return 0.0;
    }
    let mut dot = 0.0;
    let mut norm_a = 0.0;
    let mut norm_b = 0.0;
    for (va, vb) in a.iter().zip(b.iter()) {
        dot += va * vb;
        norm_a += va * va;
        norm_b += vb * vb;
    }
    if norm_a == 0.0 || norm_b == 0.0 {
        return 0.0;
    }
    dot / (norm_a.sqrt() * norm_b.sqrt())
}
