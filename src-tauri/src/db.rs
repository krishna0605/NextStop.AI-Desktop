use rusqlite::{params, Connection, OptionalExtension, Result};
use std::path::Path;
use std::sync::Mutex;
use tauri::AppHandle;
use tauri::Manager;

pub struct Database {
    pub conn: Mutex<Connection>,
}

impl Database {
    const REMOTE_FALLBACK_SPEAKER_KEY: &'static str = "dg:remote:fallback";
    const LEGACY_REMOTE_FALLBACK_SPEAKER_KEY: &'static str = "Others";

    fn has_column(conn: &Connection, table_name: &str, column_name: &str) -> Result<bool> {
        let mut stmt = conn.prepare(&format!("PRAGMA table_info({})", table_name))?;
        let columns = stmt.query_map([], |row| row.get::<_, String>(1))?;

        for column in columns {
            if column? == column_name {
                return Ok(true);
            }
        }

        Ok(false)
    }

    fn normalize_speaker_key(speaker_id: &str) -> String {
        if speaker_id == Self::LEGACY_REMOTE_FALLBACK_SPEAKER_KEY
            || speaker_id == Self::REMOTE_FALLBACK_SPEAKER_KEY
        {
            Self::REMOTE_FALLBACK_SPEAKER_KEY.to_string()
        } else {
            speaker_id.to_string()
        }
    }

    pub fn new(app: &AppHandle) -> Result<Self> {
        let app_dir = app
            .path()
            .app_data_dir()
            .expect("Failed to get app_data_dir");
        std::fs::create_dir_all(&app_dir).unwrap_or_default();

        let db_path = app_dir.join("nextstop_ai.sqlite");
        Self::from_path(db_path)
    }

    pub fn from_path<P: AsRef<Path>>(db_path: P) -> Result<Self> {
        let conn = Connection::open(db_path)?;

        // Optimize for concurrent local access
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;",
        )?;

        let mut db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;

        Ok(db)
    }

    fn init_schema(&mut self) -> Result<()> {
        let conn = self.conn.lock().unwrap();

        // meetings table
        conn.execute(
            "CREATE TABLE IF NOT EXISTS meetings (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                start_time DATETIME NOT NULL,
                end_time DATETIME,
                status TEXT NOT NULL,
                summary TEXT,
                tags_json TEXT,
                source_type TEXT NOT NULL DEFAULT 'browser_tab',
                owner_user_id TEXT,
                remote_meeting_id TEXT,
                sync_state TEXT NOT NULL DEFAULT 'local_only',
                last_synced_at DATETIME,
                last_sync_error TEXT,
                created_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL,
                version INTEGER NOT NULL DEFAULT 1,
                deleted_at DATETIME
            )",
            [],
        )?;

        if !Self::has_column(&conn, "meetings", "tags_json")? {
            conn.execute("ALTER TABLE meetings ADD COLUMN tags_json TEXT", [])?;
        }
        if !Self::has_column(&conn, "meetings", "source_type")? {
            conn.execute(
                "ALTER TABLE meetings ADD COLUMN source_type TEXT NOT NULL DEFAULT 'browser_tab'",
                [],
            )?;
        }
        if !Self::has_column(&conn, "meetings", "owner_user_id")? {
            conn.execute("ALTER TABLE meetings ADD COLUMN owner_user_id TEXT", [])?;
        }
        if !Self::has_column(&conn, "meetings", "remote_meeting_id")? {
            conn.execute("ALTER TABLE meetings ADD COLUMN remote_meeting_id TEXT", [])?;
        }
        if !Self::has_column(&conn, "meetings", "sync_state")? {
            conn.execute(
                "ALTER TABLE meetings ADD COLUMN sync_state TEXT NOT NULL DEFAULT 'local_only'",
                [],
            )?;
        }
        if !Self::has_column(&conn, "meetings", "last_synced_at")? {
            conn.execute(
                "ALTER TABLE meetings ADD COLUMN last_synced_at DATETIME",
                [],
            )?;
        }
        if !Self::has_column(&conn, "meetings", "last_sync_error")? {
            conn.execute("ALTER TABLE meetings ADD COLUMN last_sync_error TEXT", [])?;
        }
        // Cloud sync: 'desktop' rows were recorded here; 'cloud' rows are local
        // copies of meetings pulled from the shared web Library.
        if !Self::has_column(&conn, "meetings", "origin")? {
            conn.execute(
                "ALTER TABLE meetings ADD COLUMN origin TEXT NOT NULL DEFAULT 'desktop'",
                [],
            )?;
        }
        if !Self::has_column(&conn, "meetings", "remote_updated_at")? {
            conn.execute("ALTER TABLE meetings ADD COLUMN remote_updated_at TEXT", [])?;
        }
        if !Self::has_column(&conn, "meetings", "remote_transcript_storage")? {
            conn.execute(
                "ALTER TABLE meetings ADD COLUMN remote_transcript_storage TEXT",
                [],
            )?;
        }
        conn.execute(
            "CREATE TABLE IF NOT EXISTS cloud_tombstones (
                remote_meeting_id TEXT PRIMARY KEY,
                user_id TEXT,
                deleted_at DATETIME NOT NULL
            )",
            [],
        )?;

        // transcript_chunks table
        conn.execute(
            "CREATE TABLE IF NOT EXISTS transcript_chunks (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                start_time_ms REAL NOT NULL,
                end_time_ms REAL NOT NULL,
                speaker_id TEXT NOT NULL,
                content TEXT NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        if !Self::has_column(&conn, "transcript_chunks", "participant_id")? {
            conn.execute(
                "ALTER TABLE transcript_chunks ADD COLUMN participant_id TEXT",
                [],
            )?;
        }

        if !Self::has_column(&conn, "transcript_chunks", "speaker_origin")? {
            conn.execute(
                "ALTER TABLE transcript_chunks ADD COLUMN speaker_origin TEXT NOT NULL DEFAULT 'unknown'",
                [],
            )?;
        }

        // action_items table
        conn.execute(
            "CREATE TABLE IF NOT EXISTS action_items (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                description TEXT NOT NULL,
                assignee TEXT,
                due_date DATETIME,
                status TEXT NOT NULL,
                created_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL,
                version INTEGER NOT NULL DEFAULT 1,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        // sync_queue table
        conn.execute(
            "CREATE TABLE IF NOT EXISTS sync_queue (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                table_name TEXT NOT NULL,
                record_id TEXT NOT NULL,
                operation TEXT NOT NULL,
                payload TEXT,
                retry_count INTEGER NOT NULL DEFAULT 0,
                state TEXT NOT NULL DEFAULT 'pending',
                last_error TEXT,
                created_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL
            )",
            [],
        )?;
        if !Self::has_column(&conn, "sync_queue", "last_error")? {
            conn.execute("ALTER TABLE sync_queue ADD COLUMN last_error TEXT", [])?;
        }
        if !Self::has_column(&conn, "sync_queue", "updated_at")? {
            conn.execute(
                "ALTER TABLE sync_queue ADD COLUMN updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP",
                [],
            )?;
        }

        // settings table
        conn.execute(
            "CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )",
            [],
        )?;

        // integration_logs table
        conn.execute(
            "CREATE TABLE IF NOT EXISTS integration_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                operation TEXT NOT NULL,
                status TEXT NOT NULL,
                external_id TEXT,
                created_at DATETIME NOT NULL
            )",
            [],
        )?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS ai_jobs (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL UNIQUE,
                job_id TEXT NOT NULL UNIQUE,
                status TEXT NOT NULL,
                stage TEXT NOT NULL,
                submitted_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL,
                completed_at DATETIME,
                error_code TEXT,
                error_message TEXT,
                cache_hit INTEGER NOT NULL DEFAULT 0,
                provider TEXT NOT NULL,
                mode TEXT NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;
        if !Self::has_column(&conn, "ai_jobs", "extraction_model")? {
            conn.execute("ALTER TABLE ai_jobs ADD COLUMN extraction_model TEXT", [])?;
        }
        if !Self::has_column(&conn, "ai_jobs", "synthesis_model")? {
            conn.execute("ALTER TABLE ai_jobs ADD COLUMN synthesis_model TEXT", [])?;
        }
        if !Self::has_column(&conn, "ai_jobs", "token_estimate")? {
            conn.execute("ALTER TABLE ai_jobs ADD COLUMN token_estimate INTEGER", [])?;
        }
        if !Self::has_column(&conn, "ai_jobs", "extraction_token_estimate")? {
            conn.execute(
                "ALTER TABLE ai_jobs ADD COLUMN extraction_token_estimate INTEGER",
                [],
            )?;
        }
        if !Self::has_column(&conn, "ai_jobs", "synthesis_token_estimate")? {
            conn.execute(
                "ALTER TABLE ai_jobs ADD COLUMN synthesis_token_estimate INTEGER",
                [],
            )?;
        }
        if !Self::has_column(&conn, "ai_jobs", "cost_estimate")? {
            conn.execute("ALTER TABLE ai_jobs ADD COLUMN cost_estimate REAL", [])?;
        }

        conn.execute(
            "CREATE TABLE IF NOT EXISTS meeting_ai_state (
                meeting_id TEXT PRIMARY KEY,
                overall_status TEXT NOT NULL,
                requested_target TEXT,
                last_run_started_at DATETIME,
                last_run_completed_at DATETIME,
                cache_hit INTEGER NOT NULL DEFAULT 0,
                cost_estimate REAL,
                model_extraction TEXT,
                model_synthesis TEXT,
                model_embedding TEXT,
                error_code TEXT,
                error_message TEXT,
                gateway_health TEXT,
                rollout_mode TEXT,
                retryable INTEGER NOT NULL DEFAULT 0,
                user_message TEXT,
                correlation_id TEXT,
                capabilities_json TEXT,
                diagnostics_summary_json TEXT,
                updated_at DATETIME NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;
        if !Self::has_column(&conn, "meeting_ai_state", "gateway_health")? {
            conn.execute(
                "ALTER TABLE meeting_ai_state ADD COLUMN gateway_health TEXT",
                [],
            )?;
        }
        if !Self::has_column(&conn, "meeting_ai_state", "rollout_mode")? {
            conn.execute(
                "ALTER TABLE meeting_ai_state ADD COLUMN rollout_mode TEXT",
                [],
            )?;
        }
        if !Self::has_column(&conn, "meeting_ai_state", "retryable")? {
            conn.execute(
                "ALTER TABLE meeting_ai_state ADD COLUMN retryable INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        if !Self::has_column(&conn, "meeting_ai_state", "user_message")? {
            conn.execute(
                "ALTER TABLE meeting_ai_state ADD COLUMN user_message TEXT",
                [],
            )?;
        }
        if !Self::has_column(&conn, "meeting_ai_state", "correlation_id")? {
            conn.execute(
                "ALTER TABLE meeting_ai_state ADD COLUMN correlation_id TEXT",
                [],
            )?;
        }
        if !Self::has_column(&conn, "meeting_ai_state", "capabilities_json")? {
            conn.execute(
                "ALTER TABLE meeting_ai_state ADD COLUMN capabilities_json TEXT",
                [],
            )?;
        }
        if !Self::has_column(&conn, "meeting_ai_state", "diagnostics_summary_json")? {
            conn.execute(
                "ALTER TABLE meeting_ai_state ADD COLUMN diagnostics_summary_json TEXT",
                [],
            )?;
        }

        conn.execute(
            "CREATE TABLE IF NOT EXISTS meeting_ai_targets (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                target TEXT NOT NULL,
                status TEXT NOT NULL,
                artifact_state TEXT NOT NULL,
                updated_at DATETIME NOT NULL,
                error_code TEXT,
                error_message TEXT,
                last_regenerated_at DATETIME,
                UNIQUE(meeting_id, target),
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        // speaker_profiles table
        conn.execute(
            "CREATE TABLE IF NOT EXISTS speaker_profiles (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                voice_signature TEXT
            )",
            [],
        )?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS meeting_participants (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                participant_index INTEGER NOT NULL,
                default_label TEXT NOT NULL,
                display_name TEXT,
                source_type TEXT NOT NULL,
                source_key TEXT NOT NULL,
                is_owner INTEGER NOT NULL DEFAULT 0,
                created_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL,
                UNIQUE(meeting_id, source_key),
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        // highlights table
        conn.execute(
            "CREATE TABLE IF NOT EXISTS highlights (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                content TEXT NOT NULL,
                label TEXT NOT NULL DEFAULT 'important',
                source_chunk_ids TEXT,
                created_at DATETIME NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        if !Self::has_column(&conn, "highlights", "label")? {
            conn.execute(
                "ALTER TABLE highlights ADD COLUMN label TEXT NOT NULL DEFAULT 'important'",
                [],
            )?;
        }

        // meeting_summaries table
        conn.execute(
            "CREATE TABLE IF NOT EXISTS meeting_summaries (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                chunk_index INTEGER NOT NULL,
                summary TEXT NOT NULL,
                created_at DATETIME NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS meeting_decisions (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                content TEXT NOT NULL,
                confidence REAL NOT NULL DEFAULT 0,
                created_at DATETIME NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS meeting_risks (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                content TEXT NOT NULL,
                confidence REAL NOT NULL DEFAULT 0,
                created_at DATETIME NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS meeting_follow_ups (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                content TEXT NOT NULL,
                confidence REAL NOT NULL DEFAULT 0,
                created_at DATETIME NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS meeting_synthesis (
                meeting_id TEXT PRIMARY KEY,
                summary_short TEXT NOT NULL,
                summary_full TEXT NOT NULL,
                executive_bullets_json TEXT NOT NULL,
                email_subject TEXT,
                email_body TEXT,
                extraction_model TEXT,
                synthesis_model TEXT,
                prompt_version TEXT,
                token_estimate INTEGER,
                extraction_token_estimate INTEGER,
                synthesis_token_estimate INTEGER,
                cost_estimate REAL,
                created_at DATETIME NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        // FTS5 virtual table for full-text search across transcripts
        conn.execute_batch(
            "CREATE VIRTUAL TABLE IF NOT EXISTS transcript_fts 
             USING fts5(content, meeting_id UNINDEXED, speaker_id UNINDEXED);",
        )?;

        // Phase 7: integration_exports table
        conn.execute(
            "CREATE TABLE IF NOT EXISTS integration_exports (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                provider TEXT NOT NULL,
                external_id TEXT,
                status TEXT NOT NULL,
                payload TEXT,
                created_at DATETIME NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS meeting_memory (
                meeting_id TEXT PRIMARY KEY,
                status TEXT NOT NULL,
                embedding_model TEXT,
                embedding_version TEXT,
                artifact_hash TEXT,
                last_embedded_at DATETIME,
                memory_context_used_count INTEGER DEFAULT 0,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS meeting_related_meetings (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                related_meeting_id TEXT NOT NULL,
                related_title TEXT NOT NULL,
                related_start_time DATETIME,
                similarity_score REAL NOT NULL,
                match_reason TEXT NOT NULL,
                snippet_summary TEXT,
                snippet_decisions_json TEXT NOT NULL,
                snippet_risks_json TEXT NOT NULL,
                snippet_follow_ups_json TEXT NOT NULL,
                created_at DATETIME NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS meeting_context_links (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                linked_meeting_id TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at DATETIME NOT NULL,
                UNIQUE(meeting_id, linked_meeting_id),
                FOREIGN KEY(meeting_id) REFERENCES meetings(id),
                FOREIGN KEY(linked_meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS meeting_files (
                meeting_id TEXT PRIMARY KEY,
                archive_dir TEXT,
                transcript_txt_path TEXT,
                audio_path TEXT,
                markdown_path TEXT,
                pdf_path TEXT,
                metadata_json_path TEXT,
                updated_at DATETIME NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        // Phase 8: meeting_embeddings table
        conn.execute(
            "CREATE TABLE IF NOT EXISTS meeting_embeddings (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL,
                summary_text TEXT NOT NULL,
                embedding TEXT NOT NULL,
                created_at DATETIME NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

        conn.execute(
            "CREATE TABLE IF NOT EXISTS scheduled_meetings (
                id TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                calendar_id TEXT NOT NULL,
                external_event_id TEXT NOT NULL,
                external_event_url TEXT,
                external_meet_url TEXT,
                title TEXT NOT NULL,
                description TEXT,
                start_time DATETIME NOT NULL,
                end_time DATETIME NOT NULL,
                time_zone TEXT NOT NULL,
                attendees_json TEXT,
                status TEXT NOT NULL,
                created_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL
            )",
            [],
        )?;

        Ok(())
    }

    pub fn create_meeting(&self, id: String, title: String) -> Result<()> {
        self.create_meeting_with_source(id, title, "browser_tab".to_string())
    }

    pub fn create_meeting_with_source(
        &self,
        id: String,
        title: String,
        source_type: String,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        let owner_user_id: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'auth_user_id'",
                [],
                |row| row.get(0),
            )
            .optional()?
            .filter(|value: &String| !value.trim().is_empty());
        conn.execute(
            "INSERT INTO meetings (
                id, title, start_time, status, tags_json, source_type, owner_user_id, sync_state, created_at, updated_at
             )
             VALUES (?1, ?2, ?3, 'active', '[]', ?4, ?5, 'pending', ?3, ?3)",
            (&id, &title, &now, &source_type, &owner_user_id),
        )?;
        drop(conn);
        self.ensure_participant_for_speaker(id, "You".to_string())?;
        Ok(())
    }

    pub fn ensure_participant_for_speaker(
        &self,
        meeting_id: String,
        speaker_id: String,
    ) -> Result<serde_json::Value> {
        let conn = self.conn.lock().unwrap();
        let normalized_speaker_id = Self::normalize_speaker_key(&speaker_id);

        let existing = if normalized_speaker_id == Self::REMOTE_FALLBACK_SPEAKER_KEY {
            conn.query_row(
                "SELECT id, participant_index, default_label, display_name, source_type, is_owner
                 FROM meeting_participants
                 WHERE meeting_id = ?1 AND source_key IN (?2, ?3)",
                params![
                    meeting_id,
                    Self::REMOTE_FALLBACK_SPEAKER_KEY,
                    Self::LEGACY_REMOTE_FALLBACK_SPEAKER_KEY
                ],
                |row| {
                    Ok(serde_json::json!({
                        "id": row.get::<_, String>(0)?,
                        "participantIndex": row.get::<_, i32>(1)?,
                        "defaultLabel": row.get::<_, String>(2)?,
                        "displayName": row.get::<_, Option<String>>(3)?,
                        "sourceType": row.get::<_, String>(4)?,
                        "isOwner": row.get::<_, i32>(5)? == 1,
                    }))
                },
            )
            .optional()?
        } else {
            conn.query_row(
                "SELECT id, participant_index, default_label, display_name, source_type, is_owner
                 FROM meeting_participants
                 WHERE meeting_id = ?1 AND source_key = ?2",
                params![meeting_id, normalized_speaker_id],
                |row| {
                    Ok(serde_json::json!({
                        "id": row.get::<_, String>(0)?,
                        "participantIndex": row.get::<_, i32>(1)?,
                        "defaultLabel": row.get::<_, String>(2)?,
                        "displayName": row.get::<_, Option<String>>(3)?,
                        "sourceType": row.get::<_, String>(4)?,
                        "isOwner": row.get::<_, i32>(5)? == 1,
                    }))
                },
            )
            .optional()?
        };

        if let Some(existing) = existing {
            return Ok(existing);
        }

        let participant_count: i32 = conn.query_row(
            "SELECT COUNT(*) FROM meeting_participants WHERE meeting_id = ?1",
            params![meeting_id],
            |row| row.get(0),
        )?;

        let participant_index = participant_count + 1;
        let participant_id = format!("participant_{}_{}", meeting_id, participant_index);
        let default_label = format!("Person {}", participant_index);
        let (source_type, is_owner) = if normalized_speaker_id == "You" {
            ("owner_mic", 1)
        } else if normalized_speaker_id.starts_with("dg:remote:")
            && normalized_speaker_id != Self::REMOTE_FALLBACK_SPEAKER_KEY
        {
            ("remote_diarized", 0)
        } else if normalized_speaker_id == Self::REMOTE_FALLBACK_SPEAKER_KEY {
            ("remote_fallback", 0)
        } else {
            ("remote_unknown", 0)
        };
        let now = chrono::Utc::now().to_rfc3339();

        conn.execute(
            "INSERT INTO meeting_participants (
                id, meeting_id, participant_index, default_label, display_name,
                source_type, source_key, is_owner, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6, ?7, ?8, ?8)",
            params![
                participant_id,
                meeting_id,
                participant_index,
                default_label,
                source_type,
                normalized_speaker_id,
                is_owner,
                now
            ],
        )?;

        Ok(serde_json::json!({
            "id": participant_id,
            "participantIndex": participant_index,
            "defaultLabel": default_label,
            "displayName": serde_json::Value::Null,
            "sourceType": source_type,
            "isOwner": is_owner == 1,
        }))
    }

    pub fn append_transcript_chunk(
        &self,
        id: String,
        meeting_id: String,
        start_time_ms: f64,
        end_time_ms: f64,
        speaker_id: String,
        content: String,
    ) -> Result<()> {
        let normalized_speaker_id = Self::normalize_speaker_key(&speaker_id);
        let participant =
            self.ensure_participant_for_speaker(meeting_id.clone(), normalized_speaker_id.clone())?;
        let participant_id = participant["id"].as_str().unwrap_or_default().to_string();
        let speaker_origin = participant["sourceType"]
            .as_str()
            .unwrap_or("unknown")
            .to_string();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO transcript_chunks (
                id, meeting_id, start_time_ms, end_time_ms, speaker_id, content, participant_id, speaker_origin
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            (
                &id,
                &meeting_id,
                &start_time_ms,
                &end_time_ms,
                &normalized_speaker_id,
                &content,
                &participant_id,
                &speaker_origin,
            ),
        )?;
        Ok(())
    }

    pub fn get_meeting_participants(&self, meeting_id: String) -> Result<Vec<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, participant_index, default_label, display_name, source_type, is_owner
             FROM meeting_participants
             WHERE meeting_id = ?1
             ORDER BY participant_index ASC",
        )?;

        let mut participants = Vec::new();
        let rows = stmt.query_map(params![meeting_id], |row| {
            let default_label: String = row.get(2)?;
            let display_name: Option<String> = row.get(3)?;
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "participantIndex": row.get::<_, i32>(1)?,
                "defaultLabel": default_label,
                "displayName": display_name,
                "label": display_name.unwrap_or(default_label),
                "sourceType": row.get::<_, String>(4)?,
                "isOwner": row.get::<_, i32>(5)? == 1,
            }))
        })?;

        for row in rows {
            participants.push(row?);
        }

        Ok(participants)
    }

    pub fn rename_meeting_participant(
        &self,
        meeting_id: String,
        participant_id: String,
        display_name: Option<String>,
    ) -> Result<Option<String>> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE meeting_participants
             SET display_name = ?1, updated_at = ?2
             WHERE meeting_id = ?3 AND id = ?4",
            params![display_name, now, meeting_id, participant_id],
        )?;

        conn.query_row(
            "SELECT COALESCE(display_name, default_label)
             FROM meeting_participants
             WHERE meeting_id = ?1 AND id = ?2",
            params![meeting_id, participant_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
    }

    pub fn insert_scheduled_meeting(
        &self,
        id: String,
        provider: String,
        calendar_id: String,
        external_event_id: String,
        external_event_url: Option<String>,
        external_meet_url: Option<String>,
        title: String,
        description: Option<String>,
        start_time: String,
        end_time: String,
        time_zone: String,
        attendees_json: Option<String>,
        status: String,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "INSERT OR REPLACE INTO scheduled_meetings (
                id, provider, calendar_id, external_event_id, external_event_url, external_meet_url,
                title, description, start_time, end_time, time_zone, attendees_json, status, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)",
            params![
                id,
                provider,
                calendar_id,
                external_event_id,
                external_event_url,
                external_meet_url,
                title,
                description,
                start_time,
                end_time,
                time_zone,
                attendees_json,
                status,
                now
            ],
        )?;
        Ok(())
    }

    pub fn get_scheduled_meetings(
        &self,
        provider: Option<String>,
    ) -> Result<Vec<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        let mut items = Vec::new();

        if let Some(provider) = provider {
            let mut stmt = conn.prepare(
                "SELECT id, provider, calendar_id, external_event_id, external_event_url, external_meet_url,
                        title, description, start_time, end_time, time_zone, attendees_json, status
                 FROM scheduled_meetings
                 WHERE provider = ?1
                 ORDER BY start_time ASC"
            )?;

            let rows = stmt.query_map(params![provider], |row| {
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "provider": row.get::<_, String>(1)?,
                    "calendarId": row.get::<_, String>(2)?,
                    "externalEventId": row.get::<_, String>(3)?,
                    "externalEventUrl": row.get::<_, Option<String>>(4)?,
                    "externalMeetUrl": row.get::<_, Option<String>>(5)?,
                    "title": row.get::<_, String>(6)?,
                    "description": row.get::<_, Option<String>>(7)?,
                    "startTime": row.get::<_, String>(8)?,
                    "endTime": row.get::<_, String>(9)?,
                    "timeZone": row.get::<_, String>(10)?,
                    "attendeesJson": row.get::<_, Option<String>>(11)?,
                    "status": row.get::<_, String>(12)?,
                }))
            })?;

            for row in rows {
                items.push(row?);
            }
        } else {
            let mut stmt = conn.prepare(
                "SELECT id, provider, calendar_id, external_event_id, external_event_url, external_meet_url,
                        title, description, start_time, end_time, time_zone, attendees_json, status
                 FROM scheduled_meetings
                 ORDER BY start_time ASC"
            )?;

            let rows = stmt.query_map([], |row| {
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "provider": row.get::<_, String>(1)?,
                    "calendarId": row.get::<_, String>(2)?,
                    "externalEventId": row.get::<_, String>(3)?,
                    "externalEventUrl": row.get::<_, Option<String>>(4)?,
                    "externalMeetUrl": row.get::<_, Option<String>>(5)?,
                    "title": row.get::<_, String>(6)?,
                    "description": row.get::<_, Option<String>>(7)?,
                    "startTime": row.get::<_, String>(8)?,
                    "endTime": row.get::<_, String>(9)?,
                    "timeZone": row.get::<_, String>(10)?,
                    "attendeesJson": row.get::<_, Option<String>>(11)?,
                    "status": row.get::<_, String>(12)?,
                }))
            })?;

            for row in rows {
                items.push(row?);
            }
        }

        Ok(items)
    }

    pub fn get_action_items(&self, meeting_id: String) -> Result<Vec<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare("SELECT id, description, assignee, due_date, status FROM action_items WHERE meeting_id = ?1")?;

        let mut items = Vec::new();
        let rows = stmt.query_map([&meeting_id], |row| {
            let id: String = row.get(0)?;
            let desc: String = row.get(1)?;
            let assignee: Option<String> = row.get(2)?;
            let due_date: Option<String> = row.get(3)?;
            let status: String = row.get(4)?;

            Ok(serde_json::json!({
                "id": id,
                "description": desc,
                "assignee": assignee,
                "dueDate": due_date,
                "status": status
            }))
        })?;

        for row in rows {
            items.push(row?);
        }
        Ok(items)
    }

    pub fn set_setting(&self, key: String, value: String) -> Result<()> {
        let conn_guard = self.conn.lock().unwrap();
        conn_guard.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = ?2",
            (&key, &value),
        )?;
        Ok(())
    }

    pub fn get_setting(&self, key: String) -> Result<Option<String>> {
        let conn_guard = self.conn.lock().unwrap();
        let mut stmt = conn_guard.prepare("SELECT value FROM settings WHERE key = ?1")?;
        let mut rows = stmt.query([&key])?;
        if let Some(row) = rows.next()? {
            let value: String = row.get(0)?;
            return Ok(Some(value));
        }
        Ok(None)
    }

    pub fn delete_setting(&self, key: String) -> Result<()> {
        let conn_guard = self.conn.lock().unwrap();
        conn_guard.execute("DELETE FROM settings WHERE key = ?1", [&key])?;
        Ok(())
    }

    pub fn enqueue_sync_job(
        &self,
        table_name: String,
        record_id: String,
        operation: String,
        payload: Option<String>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        let existing_id: Option<i64> = conn
            .query_row(
                "SELECT id
                 FROM sync_queue
                 WHERE record_id = ?1
                   AND operation = ?2
                   AND state IN ('pending', 'processing', 'failed')
                 ORDER BY id DESC
                 LIMIT 1",
                params![record_id.clone(), operation.clone()],
                |row| row.get(0),
            )
            .optional()?;

        if let Some(existing_id) = existing_id {
            conn.execute(
                "UPDATE sync_queue
                 SET table_name = ?2,
                     payload = ?3,
                     state = CASE WHEN state = 'processing' THEN state ELSE 'pending' END,
                     last_error = NULL,
                     updated_at = ?4
                 WHERE id = ?1",
                params![existing_id, table_name, payload, now],
            )?;
            return Ok(());
        }

        conn.execute(
            "INSERT INTO sync_queue (
                table_name, record_id, operation, payload, retry_count, state, last_error, created_at, updated_at
             )
             VALUES (?1, ?2, ?3, ?4, 0, 'pending', NULL, ?5, ?5)",
            params![table_name, record_id, operation, payload, now],
        )?;
        Ok(())
    }

    pub fn list_pending_sync_jobs(&self, limit: usize) -> Result<Vec<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, table_name, record_id, operation, payload, retry_count, state, last_error, created_at, updated_at
             FROM sync_queue
             WHERE state IN ('pending', 'failed')
             ORDER BY created_at ASC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], |row| {
            let payload_raw: Option<String> = row.get(4)?;
            Ok(serde_json::json!({
                "id": row.get::<_, i64>(0)?,
                "tableName": row.get::<_, String>(1)?,
                "recordId": row.get::<_, String>(2)?,
                "operation": row.get::<_, String>(3)?,
                "payload": payload_raw
                    .as_deref()
                    .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
                    .unwrap_or(serde_json::Value::Null),
                "retryCount": row.get::<_, i64>(5)?,
                "state": row.get::<_, String>(6)?,
                "lastError": row.get::<_, Option<String>>(7)?,
                "createdAt": row.get::<_, String>(8)?,
                "updatedAt": row.get::<_, String>(9)?,
            }))
        })?;

        let mut items = Vec::new();
        for row in rows {
            items.push(row?);
        }

        Ok(items)
    }

    pub fn mark_sync_job_processing(&self, id: i64) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE sync_queue
             SET state = 'processing', updated_at = ?2
             WHERE id = ?1",
            params![id, chrono::Utc::now().to_rfc3339()],
        )?;
        Ok(())
    }

    pub fn revive_stale_processing_jobs(&self, stale_before_rfc3339: String) -> Result<usize> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE sync_queue
             SET state = 'failed',
                 last_error = COALESCE(last_error, 'Sync job was interrupted and has been rescheduled.'),
                 updated_at = ?2
             WHERE state = 'processing'
               AND updated_at < ?1",
            params![stale_before_rfc3339, chrono::Utc::now().to_rfc3339()],
        )
    }

    pub fn mark_sync_job_completed(&self, id: i64) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE sync_queue
             SET state = 'completed', last_error = NULL, updated_at = ?2
             WHERE id = ?1",
            params![id, chrono::Utc::now().to_rfc3339()],
        )?;
        Ok(())
    }

    pub fn mark_sync_job_failed(&self, id: i64, error: String) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE sync_queue
             SET state = 'failed',
                 retry_count = retry_count + 1,
                 last_error = ?2,
                 updated_at = ?3
             WHERE id = ?1",
            params![id, error, chrono::Utc::now().to_rfc3339()],
        )?;
        Ok(())
    }

    pub fn update_meeting_sync_state(
        &self,
        meeting_id: String,
        sync_state: String,
        remote_meeting_id: Option<String>,
        last_sync_error: Option<String>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE meetings
             SET sync_state = ?2,
                 remote_meeting_id = COALESCE(?3, remote_meeting_id),
                 last_synced_at = ?4,
                 last_sync_error = ?5,
                 updated_at = ?4
             WHERE id = ?1",
            params![
                meeting_id,
                sync_state,
                remote_meeting_id,
                now,
                last_sync_error
            ],
        )?;
        Ok(())
    }

    pub fn claim_unowned_meetings_for_user(&self, user_id: String) -> Result<usize> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE meetings
             SET owner_user_id = ?1
             WHERE owner_user_id IS NULL",
            params![user_id],
        )
    }

    pub fn list_legacy_output_candidate_meeting_ids(
        &self,
        user_id: String,
        limit: usize,
    ) -> Result<Vec<String>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT m.id
             FROM meetings m
             WHERE m.deleted_at IS NULL
               AND COALESCE(m.owner_user_id, '') = ?1
               AND m.remote_meeting_id IS NULL
               AND m.status = 'completed'
               AND (
                    COALESCE(NULLIF(TRIM(m.summary), ''), NULL) IS NOT NULL
                    OR EXISTS (
                        SELECT 1
                        FROM meeting_synthesis ms
                        WHERE ms.meeting_id = m.id
                          AND (
                            COALESCE(NULLIF(TRIM(ms.summary_short), ''), NULL) IS NOT NULL
                            OR COALESCE(NULLIF(TRIM(ms.summary_full), ''), NULL) IS NOT NULL
                          )
                    )
                    OR EXISTS (
                        SELECT 1
                        FROM meeting_ai_targets mat
                        WHERE mat.meeting_id = m.id
                          AND mat.target = 'summary'
                          AND mat.artifact_state IN ('ready', 'cached', 'regenerated')
                    )
               )
             ORDER BY m.start_time DESC
             LIMIT ?2",
        )?;

        let rows = stmt.query_map(params![user_id, limit as i64], |row| {
            row.get::<_, String>(0)
        })?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row?);
        }
        Ok(items)
    }

    pub fn list_legacy_shell_candidate_meeting_ids(
        &self,
        user_id: String,
        limit: usize,
    ) -> Result<Vec<String>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT m.id
             FROM meetings m
             WHERE m.deleted_at IS NULL
               AND COALESCE(m.owner_user_id, '') = ?1
               AND m.remote_meeting_id IS NULL
               AND m.status IN ('active', 'completed')
               AND NOT EXISTS (
                   SELECT 1
                   FROM sync_queue sq
                   WHERE sq.record_id = m.id
                     AND sq.operation = 'meeting_outputs'
                     AND sq.state IN ('pending', 'processing', 'failed')
               )
             ORDER BY m.start_time DESC
             LIMIT ?2",
        )?;

        let rows = stmt.query_map(params![user_id, limit as i64], |row| {
            row.get::<_, String>(0)
        })?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row?);
        }
        Ok(items)
    }

    pub fn upsert_ai_job(
        &self,
        id: String,
        meeting_id: String,
        job_id: String,
        status: String,
        stage: String,
        submitted_at: String,
        updated_at: String,
        completed_at: Option<String>,
        error_code: Option<String>,
        error_message: Option<String>,
        cache_hit: bool,
        provider: String,
        mode: String,
        extraction_model: Option<String>,
        synthesis_model: Option<String>,
        token_estimate: Option<i64>,
        extraction_token_estimate: Option<i64>,
        synthesis_token_estimate: Option<i64>,
        cost_estimate: Option<f64>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO ai_jobs (
                id, meeting_id, job_id, status, stage, submitted_at, updated_at, completed_at,
                error_code, error_message, cache_hit, provider, mode, extraction_model,
                synthesis_model, token_estimate, extraction_token_estimate, synthesis_token_estimate, cost_estimate
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
            ON CONFLICT(meeting_id) DO UPDATE SET
                id = excluded.id,
                job_id = excluded.job_id,
                status = excluded.status,
                stage = excluded.stage,
                submitted_at = excluded.submitted_at,
                updated_at = excluded.updated_at,
                completed_at = excluded.completed_at,
                error_code = excluded.error_code,
                error_message = excluded.error_message,
                cache_hit = excluded.cache_hit,
                provider = excluded.provider,
                mode = excluded.mode,
                extraction_model = excluded.extraction_model,
                synthesis_model = excluded.synthesis_model,
                token_estimate = excluded.token_estimate,
                extraction_token_estimate = excluded.extraction_token_estimate,
                synthesis_token_estimate = excluded.synthesis_token_estimate,
                cost_estimate = excluded.cost_estimate",
            params![
                id,
                meeting_id,
                job_id,
                status,
                stage,
                submitted_at,
                updated_at,
                completed_at,
                error_code,
                error_message,
                if cache_hit { 1 } else { 0 },
                provider,
                mode,
                extraction_model,
                synthesis_model,
                token_estimate,
                extraction_token_estimate,
                synthesis_token_estimate,
                cost_estimate
            ],
        )?;
        Ok(())
    }

    pub fn get_ai_job_by_meeting(&self, meeting_id: String) -> Result<Option<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        let base = conn.query_row(
            "SELECT id, meeting_id, job_id, status, stage, submitted_at, updated_at, completed_at,
                    error_code, error_message, cache_hit, provider, mode, extraction_model,
                    synthesis_model, token_estimate, extraction_token_estimate, synthesis_token_estimate, cost_estimate
             FROM ai_jobs WHERE meeting_id = ?1",
            params![meeting_id],
            |row| {
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "meetingId": row.get::<_, String>(1)?,
                    "jobId": row.get::<_, String>(2)?,
                    "status": row.get::<_, String>(3)?,
                    "stage": row.get::<_, String>(4)?,
                    "submittedAt": row.get::<_, String>(5)?,
                    "updatedAt": row.get::<_, String>(6)?,
                    "completedAt": row.get::<_, Option<String>>(7)?,
                    "errorCode": row.get::<_, Option<String>>(8)?,
                    "errorMessage": row.get::<_, Option<String>>(9)?,
                    "cacheHit": row.get::<_, i32>(10)? == 1,
                    "provider": row.get::<_, String>(11)?,
                    "mode": row.get::<_, String>(12)?,
                    "extractionModel": row.get::<_, Option<String>>(13)?,
                    "synthesisModel": row.get::<_, Option<String>>(14)?,
                    "tokenEstimate": row.get::<_, Option<i64>>(15)?,
                    "extractionTokenEstimate": row.get::<_, Option<i64>>(16)?,
                    "synthesisTokenEstimate": row.get::<_, Option<i64>>(17)?,
                    "costEstimate": row.get::<_, Option<f64>>(18)?,
                }))
            },
        )
        .optional()?;

        let Some(mut base) = base else {
            return Ok(None);
        };

        let meeting_id = base["meetingId"].as_str().unwrap_or_default().to_string();

        let ai_state: Option<serde_json::Value> = conn
            .query_row(
                "SELECT overall_status, requested_target, last_run_started_at, last_run_completed_at,
                        cache_hit, cost_estimate, model_extraction, model_synthesis, model_embedding,
                        error_code, error_message, gateway_health, rollout_mode, retryable,
                        user_message, correlation_id, capabilities_json, diagnostics_summary_json, updated_at
                 FROM meeting_ai_state WHERE meeting_id = ?1",
                params![meeting_id.clone()],
                |row| {
                    let capabilities_raw: Option<String> = row.get(17)?;
                    let diagnostics_raw: Option<String> = row.get(18)?;
                    Ok(serde_json::json!({
                        "overallStatus": row.get::<_, String>(0)?,
                        "requestedTarget": row.get::<_, Option<String>>(1)?,
                        "lastRunStartedAt": row.get::<_, Option<String>>(2)?,
                        "lastRunCompletedAt": row.get::<_, Option<String>>(3)?,
                        "cacheHit": row.get::<_, i32>(4)? == 1,
                        "costEstimate": row.get::<_, Option<f64>>(5)?,
                        "modelExtraction": row.get::<_, Option<String>>(6)?,
                        "modelSynthesis": row.get::<_, Option<String>>(7)?,
                        "modelEmbedding": row.get::<_, Option<String>>(8)?,
                        "errorCode": row.get::<_, Option<String>>(9)?,
                        "errorMessage": row.get::<_, Option<String>>(10)?,
                        "gatewayHealth": row.get::<_, Option<String>>(11)?,
                        "rolloutMode": row.get::<_, Option<String>>(12)?,
                        "retryable": row.get::<_, i32>(13)? == 1,
                        "userMessage": row.get::<_, Option<String>>(14)?,
                        "correlationId": row.get::<_, Option<String>>(15)?,
                        "capabilities": capabilities_raw
                            .as_deref()
                            .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
                            .unwrap_or(serde_json::Value::Null),
                        "diagnosticsSummary": diagnostics_raw
                            .as_deref()
                            .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
                            .unwrap_or(serde_json::Value::Null),
                        "updatedAt": row.get::<_, String>(18)?,
                    }))
                },
            )
            .optional()?;

        let mut ai_targets_stmt = conn.prepare(
            "SELECT target, status, artifact_state, updated_at, error_code, error_message, last_regenerated_at
             FROM meeting_ai_targets WHERE meeting_id = ?1 ORDER BY target ASC"
        )?;
        let ai_targets: Vec<serde_json::Value> = ai_targets_stmt
            .query_map(params![meeting_id], |row| {
                Ok(serde_json::json!({
                    "target": row.get::<_, String>(0)?,
                    "status": row.get::<_, String>(1)?,
                    "artifactState": row.get::<_, String>(2)?,
                    "updatedAt": row.get::<_, String>(3)?,
                    "errorCode": row.get::<_, Option<String>>(4)?,
                    "errorMessage": row.get::<_, Option<String>>(5)?,
                    "lastRegeneratedAt": row.get::<_, Option<String>>(6)?,
                }))
            })?
            .filter_map(|r| r.ok())
            .collect();

        if let Some(state) = ai_state {
            base["overallStatus"] = state["overallStatus"].clone();
            base["requestedTarget"] = state["requestedTarget"].clone();
            base["aiState"] = state;
        }
        base["aiTargets"] = serde_json::Value::Array(ai_targets);

        Ok(Some(base))
    }

    pub fn upsert_meeting_ai_state(
        &self,
        meeting_id: String,
        overall_status: String,
        requested_target: Option<String>,
        last_run_started_at: Option<String>,
        last_run_completed_at: Option<String>,
        cache_hit: bool,
        cost_estimate: Option<f64>,
        model_extraction: Option<String>,
        model_synthesis: Option<String>,
        model_embedding: Option<String>,
        error_code: Option<String>,
        error_message: Option<String>,
        gateway_health: Option<String>,
        rollout_mode: Option<String>,
        retryable: bool,
        user_message: Option<String>,
        correlation_id: Option<String>,
        capabilities_json: Option<String>,
        diagnostics_summary_json: Option<String>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let updated_at = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO meeting_ai_state (
                meeting_id, overall_status, requested_target, last_run_started_at, last_run_completed_at,
                cache_hit, cost_estimate, model_extraction, model_synthesis, model_embedding,
                error_code, error_message, gateway_health, rollout_mode, retryable,
                user_message, correlation_id, capabilities_json, diagnostics_summary_json, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)
            ON CONFLICT(meeting_id) DO UPDATE SET
                overall_status = excluded.overall_status,
                requested_target = excluded.requested_target,
                last_run_started_at = excluded.last_run_started_at,
                last_run_completed_at = excluded.last_run_completed_at,
                cache_hit = excluded.cache_hit,
                cost_estimate = excluded.cost_estimate,
                model_extraction = excluded.model_extraction,
                model_synthesis = excluded.model_synthesis,
                model_embedding = excluded.model_embedding,
                error_code = excluded.error_code,
                error_message = excluded.error_message,
                gateway_health = excluded.gateway_health,
                rollout_mode = excluded.rollout_mode,
                retryable = excluded.retryable,
                user_message = excluded.user_message,
                correlation_id = excluded.correlation_id,
                capabilities_json = excluded.capabilities_json,
                diagnostics_summary_json = excluded.diagnostics_summary_json,
                updated_at = excluded.updated_at",
            params![
                meeting_id,
                overall_status,
                requested_target,
                last_run_started_at,
                last_run_completed_at,
                if cache_hit { 1 } else { 0 },
                cost_estimate,
                model_extraction,
                model_synthesis,
                model_embedding,
                error_code,
                error_message,
                gateway_health,
                rollout_mode,
                if retryable { 1 } else { 0 },
                user_message,
                correlation_id,
                capabilities_json,
                diagnostics_summary_json,
                updated_at,
            ],
        )?;
        Ok(())
    }

    pub fn replace_meeting_ai_targets(
        &self,
        meeting_id: String,
        items: Vec<(
            String,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
        )>,
    ) -> Result<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM meeting_ai_targets WHERE meeting_id = ?1",
            params![meeting_id.clone()],
        )?;

        for (
            target,
            status,
            artifact_state,
            updated_at,
            error_code,
            error_message,
            last_regenerated_at,
        ) in items
        {
            tx.execute(
                "INSERT INTO meeting_ai_targets (
                    id, meeting_id, target, status, artifact_state, updated_at,
                    error_code, error_message, last_regenerated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    meeting_id.clone(),
                    target,
                    status,
                    artifact_state,
                    updated_at,
                    error_code,
                    error_message,
                    last_regenerated_at,
                ],
            )?;
        }

        tx.commit()?;
        Ok(())
    }

    // ── Intelligence Engine Methods ──

    pub fn insert_highlight(
        &self,
        id: String,
        meeting_id: String,
        content: String,
        source_chunk_ids: Option<String>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "INSERT OR REPLACE INTO highlights (id, meeting_id, content, source_chunk_ids, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            (&id, &meeting_id, &content, &source_chunk_ids, &now),
        )?;
        Ok(())
    }

    pub fn insert_summary(
        &self,
        id: String,
        meeting_id: String,
        chunk_index: i32,
        summary: String,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "INSERT OR REPLACE INTO meeting_summaries (id, meeting_id, chunk_index, summary, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            (&id, &meeting_id, &chunk_index, &summary, &now),
        )?;
        Ok(())
    }

    pub fn insert_action_item(
        &self,
        id: String,
        meeting_id: String,
        description: String,
        assignee: Option<String>,
        due_date: Option<String>,
        _priority: Option<String>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "INSERT OR REPLACE INTO action_items (id, meeting_id, description, assignee, due_date, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6, ?6)",
            (&id, &meeting_id, &description, &assignee, &due_date, &now),
        )?;
        Ok(())
    }

    pub fn update_action_item_status(&self, id: String, status: String) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE action_items SET status = ?1, updated_at = ?2 WHERE id = ?3",
            (&status, &now, &id),
        )?;
        Ok(())
    }

    pub fn get_highlights(&self, meeting_id: String) -> Result<Vec<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare("SELECT id, content, created_at, label FROM highlights WHERE meeting_id = ?1 ORDER BY created_at ASC")?;
        let mut items = Vec::new();
        let rows = stmt.query_map([&meeting_id], |row| {
            let id: String = row.get(0)?;
            let content: String = row.get(1)?;
            let created_at: String = row.get(2)?;
            let label: String = row.get(3)?;
            Ok(serde_json::json!({
                "id": id,
                "content": content,
                "created_at": created_at,
                "label": label,
            }))
        })?;
        for row in rows {
            items.push(row?);
        }
        Ok(items)
    }

    pub fn replace_meeting_summaries(
        &self,
        meeting_id: String,
        summaries: Vec<(i32, String, String)>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM meeting_summaries WHERE meeting_id = ?1",
            params![meeting_id.clone()],
        )?;

        let now = chrono::Utc::now().to_rfc3339();
        for (chunk_index, heading, summary) in summaries {
            let summary_text = if heading.trim().is_empty() {
                summary
            } else {
                format!("{}: {}", heading.trim(), summary.trim())
            };

            tx.execute(
                "INSERT INTO meeting_summaries (id, meeting_id, chunk_index, summary, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    meeting_id.clone(),
                    chunk_index,
                    summary_text,
                    now.clone()
                ],
            )?;
        }

        tx.commit()?;
        Ok(())
    }

    pub fn replace_highlights(
        &self,
        meeting_id: String,
        highlights: Vec<(String, String)>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM highlights WHERE meeting_id = ?1",
            params![meeting_id.clone()],
        )?;

        let now = chrono::Utc::now().to_rfc3339();
        for (content, label) in highlights {
            tx.execute(
                "INSERT INTO highlights (id, meeting_id, content, label, source_chunk_ids, created_at)
                 VALUES (?1, ?2, ?3, ?4, NULL, ?5)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    meeting_id.clone(),
                    content,
                    label,
                    now.clone()
                ],
            )?;
        }

        tx.commit()?;
        Ok(())
    }

    pub fn replace_action_items(
        &self,
        meeting_id: String,
        items: Vec<(String, Option<String>, Option<String>)>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM action_items WHERE meeting_id = ?1",
            params![meeting_id.clone()],
        )?;

        let now = chrono::Utc::now().to_rfc3339();
        for (description, assignee, due_date) in items {
            tx.execute(
                "INSERT INTO action_items (id, meeting_id, description, assignee, due_date, status, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6, ?6)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    meeting_id.clone(),
                    description,
                    assignee,
                    due_date,
                    now.clone()
                ],
            )?;
        }

        tx.commit()?;
        Ok(())
    }

    pub fn replace_meeting_decisions(
        &self,
        meeting_id: String,
        items: Vec<(String, f64)>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM meeting_decisions WHERE meeting_id = ?1",
            params![meeting_id.clone()],
        )?;

        let now = chrono::Utc::now().to_rfc3339();
        for (content, confidence) in items {
            tx.execute(
                "INSERT INTO meeting_decisions (id, meeting_id, content, confidence, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    meeting_id.clone(),
                    content,
                    confidence,
                    now.clone()
                ],
            )?;
        }

        tx.commit()?;
        Ok(())
    }

    pub fn replace_meeting_risks(
        &self,
        meeting_id: String,
        items: Vec<(String, f64)>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM meeting_risks WHERE meeting_id = ?1",
            params![meeting_id.clone()],
        )?;

        let now = chrono::Utc::now().to_rfc3339();
        for (content, confidence) in items {
            tx.execute(
                "INSERT INTO meeting_risks (id, meeting_id, content, confidence, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    meeting_id.clone(),
                    content,
                    confidence,
                    now.clone()
                ],
            )?;
        }

        tx.commit()?;
        Ok(())
    }

    pub fn replace_meeting_follow_ups(
        &self,
        meeting_id: String,
        items: Vec<(String, f64)>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM meeting_follow_ups WHERE meeting_id = ?1",
            params![meeting_id.clone()],
        )?;

        let now = chrono::Utc::now().to_rfc3339();
        for (content, confidence) in items {
            tx.execute(
                "INSERT INTO meeting_follow_ups (id, meeting_id, content, confidence, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    meeting_id.clone(),
                    content,
                    confidence,
                    now.clone()
                ],
            )?;
        }

        tx.commit()?;
        Ok(())
    }

    pub fn upsert_meeting_synthesis(
        &self,
        meeting_id: String,
        summary_short: String,
        summary_full: String,
        executive_bullets: Vec<String>,
        email_subject: Option<String>,
        email_body: Option<String>,
        extraction_model: Option<String>,
        synthesis_model: Option<String>,
        prompt_version: Option<String>,
        token_estimate: Option<i64>,
        extraction_token_estimate: Option<i64>,
        synthesis_token_estimate: Option<i64>,
        cost_estimate: Option<f64>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        let executive_bullets_json =
            serde_json::to_string(&executive_bullets).unwrap_or_else(|_| "[]".to_string());

        conn.execute(
            "INSERT INTO meeting_synthesis (
                meeting_id, summary_short, summary_full, executive_bullets_json, email_subject, email_body,
                extraction_model, synthesis_model, prompt_version, token_estimate,
                extraction_token_estimate, synthesis_token_estimate, cost_estimate, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
            ON CONFLICT(meeting_id) DO UPDATE SET
                summary_short = excluded.summary_short,
                summary_full = excluded.summary_full,
                executive_bullets_json = excluded.executive_bullets_json,
                email_subject = excluded.email_subject,
                email_body = excluded.email_body,
                extraction_model = excluded.extraction_model,
                synthesis_model = excluded.synthesis_model,
                prompt_version = excluded.prompt_version,
                token_estimate = excluded.token_estimate,
                extraction_token_estimate = excluded.extraction_token_estimate,
                synthesis_token_estimate = excluded.synthesis_token_estimate,
                cost_estimate = excluded.cost_estimate,
                created_at = excluded.created_at",
            params![
                meeting_id,
                summary_short,
                summary_full,
                executive_bullets_json,
                email_subject,
                email_body,
                extraction_model,
                synthesis_model,
                prompt_version,
                token_estimate,
                extraction_token_estimate,
                synthesis_token_estimate,
                cost_estimate,
                now,
            ],
        )?;

        Ok(())
    }

    pub fn get_summaries(&self, meeting_id: String) -> Result<Vec<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare("SELECT id, chunk_index, summary, created_at FROM meeting_summaries WHERE meeting_id = ?1 ORDER BY chunk_index ASC")?;
        let mut items = Vec::new();
        let rows = stmt.query_map([&meeting_id], |row| {
            let id: String = row.get(0)?;
            let chunk_index: i32 = row.get(1)?;
            let summary: String = row.get(2)?;
            let created_at: String = row.get(3)?;
            Ok(serde_json::json!({
                "id": id,
                "chunk_index": chunk_index,
                "summary": summary,
                "created_at": created_at
            }))
        })?;
        for row in rows {
            items.push(row?);
        }
        Ok(items)
    }

    pub fn get_transcript_text(&self, meeting_id: String) -> Result<String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT
                COALESCE(mp.display_name, mp.default_label, tc.speaker_id) AS speaker_label,
                tc.content
             FROM transcript_chunks tc
             LEFT JOIN meeting_participants mp ON mp.id = tc.participant_id
             WHERE tc.meeting_id = ?1
             ORDER BY tc.start_time_ms ASC",
        )?;
        let mut full_text = String::new();
        let rows = stmt.query_map([&meeting_id], |row| {
            let speaker: String = row.get(0)?;
            let content: String = row.get(1)?;
            Ok(format!("{}: {}", speaker, content))
        })?;
        for row in rows {
            full_text.push_str(&row?);
            full_text.push(' ');
        }
        Ok(full_text)
    }

    // ── Phase 6: Dashboard Methods ──

    /// Get all meetings ordered by most recent first
    pub fn get_all_meetings(&self) -> Result<Vec<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT m.id, m.title, m.start_time, m.end_time, m.status, m.summary, m.tags_json,
                    m.source_type, m.remote_meeting_id, m.sync_state, m.last_synced_at, m.last_sync_error,
                    mas.overall_status,
                    aj.stage,
                    mas.updated_at,
                    mas.error_message,
                    (SELECT COUNT(*) FROM action_items WHERE meeting_id = m.id) as task_count,
                    (SELECT COUNT(DISTINCT COALESCE(participant_id, speaker_id)) FROM transcript_chunks WHERE meeting_id = m.id) as speaker_count,
                    (SELECT COUNT(*) FROM transcript_chunks WHERE meeting_id = m.id) as chunk_count,
                    (SELECT COUNT(*) FROM meeting_context_links WHERE meeting_id = m.id) as linked_meeting_count,
                    EXISTS(
                        SELECT 1 FROM meeting_ai_targets mat
                        WHERE mat.meeting_id = m.id AND mat.target = 'summary' AND mat.artifact_state IN ('ready', 'cached', 'regenerated')
                    ) as summary_ready,
                    EXISTS(
                        SELECT 1 FROM meeting_ai_targets mat
                        WHERE mat.meeting_id = m.id AND mat.target = 'action_items' AND mat.artifact_state IN ('ready', 'cached', 'regenerated')
                    ) as tasks_ready,
                    EXISTS(
                        SELECT 1 FROM meeting_ai_targets mat
                        WHERE mat.meeting_id = m.id AND mat.target = 'email_draft' AND mat.artifact_state IN ('ready', 'cached', 'regenerated')
                    ) as draft_ready,
                    EXISTS(
                        SELECT 1 FROM meeting_ai_targets mat
                        WHERE mat.meeting_id = m.id AND mat.target = 'memory' AND mat.artifact_state IN ('ready', 'cached', 'regenerated')
                    ) as memory_ready,
                    m.origin
             FROM meetings m
             LEFT JOIN meeting_ai_state mas ON mas.meeting_id = m.id
             LEFT JOIN ai_jobs aj ON aj.meeting_id = m.id
             WHERE m.deleted_at IS NULL
               AND (m.origin <> 'cloud' OR m.owner_user_id = (SELECT value FROM settings WHERE key = 'auth_user_id'))
               AND (
                    COALESCE(m.owner_user_id, '') = ''
                    OR COALESCE((SELECT value FROM settings WHERE key = 'auth_user_id'), '') IN ('', m.owner_user_id)
               )
             ORDER BY m.start_time DESC"
        )?;
        let mut items = Vec::new();
        let rows = stmt.query_map([], |row| {
            let tags_raw: Option<String> = row.get(6)?;
            let tags = tags_raw
                .as_deref()
                .and_then(|raw| serde_json::from_str::<Vec<String>>(raw).ok())
                .unwrap_or_default();
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "title": row.get::<_, String>(1)?,
                "startTime": row.get::<_, String>(2)?,
                "endTime": row.get::<_, Option<String>>(3)?,
                "status": row.get::<_, String>(4)?,
                "summary": row.get::<_, Option<String>>(5)?,
                "tags": tags,
                "sourceType": row.get::<_, String>(7)?,
                "remoteMeetingId": row.get::<_, Option<String>>(8)?,
                "syncState": row.get::<_, String>(9)?,
                "lastSyncedAt": row.get::<_, Option<String>>(10)?,
                "lastSyncError": row.get::<_, Option<String>>(11)?,
                "aiOverallStatus": row.get::<_, Option<String>>(12)?.unwrap_or_else(|| "not_started".to_string()),
                "aiStage": row.get::<_, Option<String>>(13)?,
                "lastAiUpdatedAt": row.get::<_, Option<String>>(14)?,
                "aiFailureMessage": row.get::<_, Option<String>>(15)?,
                "taskCount": row.get::<_, i32>(16)?,
                "speakerCount": row.get::<_, i32>(17)?,
                "chunkCount": row.get::<_, i32>(18)?,
                "linkedMeetingCount": row.get::<_, i32>(19)?,
                "summaryReady": row.get::<_, i32>(20)? == 1,
                "tasksReady": row.get::<_, i32>(21)? == 1,
                "draftReady": row.get::<_, i32>(22)? == 1,
                "memoryReady": row.get::<_, i32>(23)? == 1,
                "origin": row.get::<_, String>(24)?,
            }))
        })?;
        for row in rows {
            items.push(row?);
        }
        Ok(items)
    }

    /// Full-text search across transcripts and summaries
    pub fn search_meetings(&self, query: String) -> Result<Vec<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        // Search in transcript chunks directly (FTS5 may not be populated for old data)
        let search_pattern = format!("%{}%", query);
        let mut stmt = conn.prepare(
            "SELECT DISTINCT m.id, m.title, m.start_time, m.status,
                    (SELECT GROUP_CONCAT(tc.content, ' ') FROM transcript_chunks tc 
                     WHERE tc.meeting_id = m.id AND tc.content LIKE ?1 LIMIT 3) as matching_text
             FROM meetings m
             LEFT JOIN transcript_chunks tc2 ON tc2.meeting_id = m.id
             WHERE (tc2.content LIKE ?1 OR m.title LIKE ?1 OR m.summary LIKE ?1)
               AND m.deleted_at IS NULL
               AND (m.origin <> 'cloud' OR m.owner_user_id = (SELECT value FROM settings WHERE key = 'auth_user_id'))
               AND (
                    COALESCE(m.owner_user_id, '') = ''
                    OR COALESCE((SELECT value FROM settings WHERE key = 'auth_user_id'), '') IN ('', m.owner_user_id)
               )
             GROUP BY m.id
             ORDER BY m.start_time DESC
             LIMIT 20",
        )?;
        let mut items = Vec::new();
        let rows = stmt.query_map(params![search_pattern], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "title": row.get::<_, String>(1)?,
                "startTime": row.get::<_, String>(2)?,
                "status": row.get::<_, String>(3)?,
                "matchingText": row.get::<_, Option<String>>(4)?,
            }))
        })?;
        for row in rows {
            items.push(row?);
        }
        Ok(items)
    }

    /// Get full meeting detail: metadata + transcript + action items + highlights + summaries
    pub fn get_meeting_detail(&self, meeting_id: String) -> Result<serde_json::Value> {
        let conn = self.conn.lock().unwrap();

        // Meeting metadata
        let meeting: serde_json::Value = conn.query_row(
            "SELECT id, title, start_time, end_time, status, summary, tags_json,
                    source_type, remote_meeting_id, sync_state, last_synced_at, last_sync_error,
                    origin, remote_transcript_storage
             FROM meetings
             WHERE id = ?1",
            params![meeting_id.clone()],
            |row| {
                let tags_raw: Option<String> = row.get(6)?;
                let tags = tags_raw
                    .as_deref()
                    .and_then(|raw| serde_json::from_str::<Vec<String>>(raw).ok())
                    .unwrap_or_default();
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "title": row.get::<_, String>(1)?,
                    "startTime": row.get::<_, String>(2)?,
                    "endTime": row.get::<_, Option<String>>(3)?,
                    "status": row.get::<_, String>(4)?,
                    "summary": row.get::<_, Option<String>>(5)?,
                    "tags": tags,
                    "sourceType": row.get::<_, String>(7)?,
                    "remoteMeetingId": row.get::<_, Option<String>>(8)?,
                    "syncState": row.get::<_, String>(9)?,
                    "lastSyncedAt": row.get::<_, Option<String>>(10)?,
                    "lastSyncError": row.get::<_, Option<String>>(11)?,
                    "origin": row.get::<_, String>(12)?,
                    "remoteTranscriptStorage": row.get::<_, Option<String>>(13)?,
                }))
            },
        )?;

        // Transcript chunks with word-level timestamps
        let mut tc_stmt = conn.prepare(
            "SELECT
                tc.id,
                tc.start_time_ms,
                tc.end_time_ms,
                tc.speaker_id,
                tc.content,
                tc.participant_id,
                tc.speaker_origin,
                mp.default_label,
                mp.display_name
             FROM transcript_chunks tc
             LEFT JOIN meeting_participants mp ON mp.id = tc.participant_id
             WHERE tc.meeting_id = ?1
             ORDER BY tc.start_time_ms ASC",
        )?;
        let chunks: Vec<serde_json::Value> = tc_stmt
            .query_map(params![meeting_id.clone()], |row| {
                let default_label: Option<String> = row.get(7)?;
                let display_name: Option<String> = row.get(8)?;
                let speaker_id: String = row.get(3)?;
                let speaker_label = display_name
                    .or(default_label)
                    .unwrap_or_else(|| speaker_id.clone());
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "startTimeMs": row.get::<_, f64>(1)?,
                    "endTimeMs": row.get::<_, f64>(2)?,
                    "speakerId": speaker_label,
                    "rawSpeakerId": speaker_id,
                    "content": row.get::<_, String>(4)?,
                    "participantId": row.get::<_, Option<String>>(5)?,
                    "speakerOrigin": row.get::<_, String>(6)?,
                }))
            })?
            .filter_map(|r| r.ok())
            .collect();
        let mut participants_stmt = conn.prepare(
            "SELECT id, participant_index, default_label, display_name, source_type, is_owner
             FROM meeting_participants
             WHERE meeting_id = ?1
             ORDER BY participant_index ASC",
        )?;
        let participants: Vec<serde_json::Value> = participants_stmt
            .query_map(params![meeting_id.clone()], |row| {
                let default_label: String = row.get(2)?;
                let display_name: Option<String> = row.get(3)?;
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "participantIndex": row.get::<_, i32>(1)?,
                    "defaultLabel": default_label,
                    "displayName": display_name,
                    "label": display_name.unwrap_or(default_label),
                    "sourceType": row.get::<_, String>(4)?,
                    "isOwner": row.get::<_, i32>(5)? == 1,
                }))
            })?
            .filter_map(|r| r.ok())
            .collect();

        // Action items
        let mut ai_stmt = conn.prepare(
            "SELECT id, description, assignee, due_date, status FROM action_items WHERE meeting_id = ?1 ORDER BY created_at ASC"
        )?;
        let action_items: Vec<serde_json::Value> = ai_stmt
            .query_map(params![meeting_id], |row| {
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "description": row.get::<_, String>(1)?,
                    "assignee": row.get::<_, Option<String>>(2)?,
                    "dueDate": row.get::<_, Option<String>>(3)?,
                    "status": row.get::<_, String>(4)?,
                }))
            })?
            .filter_map(|r| r.ok())
            .collect();

        // Highlights
        let mut hl_stmt = conn.prepare(
            "SELECT id, content, created_at, label FROM highlights WHERE meeting_id = ?1 ORDER BY created_at ASC"
        )?;
        let highlights: Vec<serde_json::Value> = hl_stmt
            .query_map(params![meeting_id], |row| {
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "content": row.get::<_, String>(1)?,
                    "createdAt": row.get::<_, String>(2)?,
                    "label": row.get::<_, String>(3)?,
                }))
            })?
            .filter_map(|r| r.ok())
            .collect();

        // Summaries
        let mut sum_stmt = conn.prepare(
            "SELECT id, chunk_index, summary, created_at FROM meeting_summaries WHERE meeting_id = ?1 ORDER BY chunk_index ASC"
        )?;
        let summaries: Vec<serde_json::Value> = sum_stmt
            .query_map(params![meeting_id], |row| {
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "chunkIndex": row.get::<_, i32>(1)?,
                    "summary": row.get::<_, String>(2)?,
                    "createdAt": row.get::<_, String>(3)?,
                }))
            })?
            .filter_map(|r| r.ok())
            .collect();

        let synthesis: Option<serde_json::Value> = conn
            .query_row(
                "SELECT summary_short, summary_full, executive_bullets_json, email_subject, email_body,
                        extraction_model, synthesis_model, prompt_version, token_estimate,
                        extraction_token_estimate, synthesis_token_estimate, cost_estimate, created_at
                 FROM meeting_synthesis WHERE meeting_id = ?1",
                params![meeting_id.clone()],
                |row| {
                    let executive_bullets_raw: String = row.get(2)?;
                    let executive_bullets =
                        serde_json::from_str::<Vec<String>>(&executive_bullets_raw).unwrap_or_default();
                    Ok(serde_json::json!({
                        "summaryShort": row.get::<_, String>(0)?,
                        "summaryFull": row.get::<_, String>(1)?,
                        "executiveBullets": executive_bullets,
                        "emailSubject": row.get::<_, Option<String>>(3)?,
                        "emailBody": row.get::<_, Option<String>>(4)?,
                        "extractionModel": row.get::<_, Option<String>>(5)?,
                        "synthesisModel": row.get::<_, Option<String>>(6)?,
                        "promptVersion": row.get::<_, Option<String>>(7)?,
                        "tokenEstimate": row.get::<_, Option<i64>>(8)?,
                        "extractionTokenEstimate": row.get::<_, Option<i64>>(9)?,
                        "synthesisTokenEstimate": row.get::<_, Option<i64>>(10)?,
                        "costEstimate": row.get::<_, Option<f64>>(11)?,
                        "createdAt": row.get::<_, String>(12)?,
                    }))
                },
            )
            .optional()?;

        let mut decisions_stmt = conn.prepare(
            "SELECT id, content, confidence, created_at FROM meeting_decisions WHERE meeting_id = ?1 ORDER BY created_at ASC"
        )?;
        let decisions: Vec<serde_json::Value> = decisions_stmt
            .query_map(params![meeting_id.clone()], |row| {
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "content": row.get::<_, String>(1)?,
                    "confidence": row.get::<_, f64>(2)?,
                    "createdAt": row.get::<_, String>(3)?,
                }))
            })?
            .filter_map(|r| r.ok())
            .collect();

        let mut risks_stmt = conn.prepare(
            "SELECT id, content, confidence, created_at FROM meeting_risks WHERE meeting_id = ?1 ORDER BY created_at ASC"
        )?;
        let risks: Vec<serde_json::Value> = risks_stmt
            .query_map(params![meeting_id.clone()], |row| {
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "content": row.get::<_, String>(1)?,
                    "confidence": row.get::<_, f64>(2)?,
                    "createdAt": row.get::<_, String>(3)?,
                }))
            })?
            .filter_map(|r| r.ok())
            .collect();

        let mut follow_ups_stmt = conn.prepare(
            "SELECT id, content, confidence, created_at FROM meeting_follow_ups WHERE meeting_id = ?1 ORDER BY created_at ASC"
        )?;
        let follow_ups: Vec<serde_json::Value> = follow_ups_stmt
            .query_map(params![meeting_id.clone()], |row| {
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "content": row.get::<_, String>(1)?,
                    "confidence": row.get::<_, f64>(2)?,
                    "createdAt": row.get::<_, String>(3)?,
                }))
            })?
            .filter_map(|r| r.ok())
            .collect();

        let ai_state: Option<serde_json::Value> = conn
            .query_row(
                "SELECT overall_status, requested_target, last_run_started_at, last_run_completed_at,
                        cache_hit, cost_estimate, model_extraction, model_synthesis, model_embedding,
                        error_code, error_message, gateway_health, rollout_mode, retryable,
                        user_message, correlation_id, capabilities_json, diagnostics_summary_json, updated_at
                 FROM meeting_ai_state WHERE meeting_id = ?1",
                params![meeting_id.clone()],
                |row| {
                    let capabilities_raw: Option<String> = row.get(17)?;
                    let diagnostics_raw: Option<String> = row.get(18)?;
                    Ok(serde_json::json!({
                        "overallStatus": row.get::<_, String>(0)?,
                        "requestedTarget": row.get::<_, Option<String>>(1)?,
                        "lastRunStartedAt": row.get::<_, Option<String>>(2)?,
                        "lastRunCompletedAt": row.get::<_, Option<String>>(3)?,
                        "cacheHit": row.get::<_, i32>(4)? == 1,
                        "costEstimate": row.get::<_, Option<f64>>(5)?,
                        "modelExtraction": row.get::<_, Option<String>>(6)?,
                        "modelSynthesis": row.get::<_, Option<String>>(7)?,
                        "modelEmbedding": row.get::<_, Option<String>>(8)?,
                        "errorCode": row.get::<_, Option<String>>(9)?,
                        "errorMessage": row.get::<_, Option<String>>(10)?,
                        "gatewayHealth": row.get::<_, Option<String>>(11)?,
                        "rolloutMode": row.get::<_, Option<String>>(12)?,
                        "retryable": row.get::<_, i32>(13)? == 1,
                        "userMessage": row.get::<_, Option<String>>(14)?,
                        "correlationId": row.get::<_, Option<String>>(15)?,
                        "capabilities": capabilities_raw
                            .as_deref()
                            .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
                            .unwrap_or(serde_json::Value::Null),
                        "diagnosticsSummary": diagnostics_raw
                            .as_deref()
                            .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
                            .unwrap_or(serde_json::Value::Null),
                        "updatedAt": row.get::<_, String>(18)?,
                    }))
                },
            )
            .optional()?;

        let mut ai_targets_stmt = conn.prepare(
            "SELECT target, status, artifact_state, updated_at, error_code, error_message, last_regenerated_at
             FROM meeting_ai_targets WHERE meeting_id = ?1 ORDER BY target ASC"
        )?;
        let ai_targets: Vec<serde_json::Value> = ai_targets_stmt
            .query_map(params![meeting_id.clone()], |row| {
                Ok(serde_json::json!({
                    "target": row.get::<_, String>(0)?,
                    "status": row.get::<_, String>(1)?,
                    "artifactState": row.get::<_, String>(2)?,
                    "updatedAt": row.get::<_, String>(3)?,
                    "errorCode": row.get::<_, Option<String>>(4)?,
                    "errorMessage": row.get::<_, Option<String>>(5)?,
                    "lastRegeneratedAt": row.get::<_, Option<String>>(6)?,
                }))
            })?
            .filter_map(|r| r.ok())
            .collect();

        let memory: Option<serde_json::Value> = conn
            .query_row(
                "SELECT status, embedding_model, embedding_version, artifact_hash, last_embedded_at, memory_context_used_count
                 FROM meeting_memory WHERE meeting_id = ?1",
                params![meeting_id.clone()],
                |row| {
                    Ok(serde_json::json!({
                        "status": row.get::<_, String>(0)?,
                        "embeddingModel": row.get::<_, Option<String>>(1)?,
                        "embeddingVersion": row.get::<_, Option<String>>(2)?,
                        "artifactHash": row.get::<_, Option<String>>(3)?,
                        "lastEmbeddedAt": row.get::<_, Option<String>>(4)?,
                        "memoryContextUsedCount": row.get::<_, i64>(5)?,
                    }))
                },
            )
            .optional()?;

        let mut related_stmt = conn.prepare(
            "SELECT id, related_meeting_id, related_title, related_start_time, similarity_score, match_reason,
                    snippet_summary, snippet_decisions_json, snippet_risks_json, snippet_follow_ups_json, created_at
             FROM meeting_related_meetings WHERE meeting_id = ?1 ORDER BY similarity_score DESC, created_at ASC"
        )?;
        let related_meetings: Vec<serde_json::Value> = related_stmt
            .query_map(params![meeting_id.clone()], |row| {
                let decisions_raw: String = row.get(7)?;
                let risks_raw: String = row.get(8)?;
                let follow_ups_raw: String = row.get(9)?;
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "meetingId": row.get::<_, String>(1)?,
                    "title": row.get::<_, String>(2)?,
                    "startTime": row.get::<_, Option<String>>(3)?,
                    "similarityScore": row.get::<_, f64>(4)?,
                    "matchReason": row.get::<_, String>(5)?,
                    "snippetSummary": row.get::<_, Option<String>>(6)?.unwrap_or_default(),
                    "snippetDecisions": serde_json::from_str::<Vec<String>>(&decisions_raw).unwrap_or_default(),
                    "snippetRisks": serde_json::from_str::<Vec<String>>(&risks_raw).unwrap_or_default(),
                    "snippetFollowUps": serde_json::from_str::<Vec<String>>(&follow_ups_raw).unwrap_or_default(),
                    "createdAt": row.get::<_, String>(10)?,
                }))
            })?
            .filter_map(|r| r.ok())
            .collect();

        let mut linked_stmt = conn.prepare(
            "SELECT l.linked_meeting_id, m.title, m.start_time, m.summary, m.tags_json
             FROM meeting_context_links l
             JOIN meetings m ON m.id = l.linked_meeting_id
             WHERE l.meeting_id = ?1
             ORDER BY l.sort_order ASC, l.created_at ASC",
        )?;
        let linked_meetings: Vec<serde_json::Value> = linked_stmt
            .query_map(params![meeting_id.clone()], |row| {
                let tags_raw: Option<String> = row.get(4)?;
                let tags = tags_raw
                    .as_deref()
                    .and_then(|raw| serde_json::from_str::<Vec<String>>(raw).ok())
                    .unwrap_or_default();
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "title": row.get::<_, String>(1)?,
                    "startTime": row.get::<_, String>(2)?,
                    "summary": row.get::<_, Option<String>>(3)?,
                    "tags": tags,
                }))
            })?
            .filter_map(|r| r.ok())
            .collect();

        let meeting_files: Option<serde_json::Value> = conn
            .query_row(
                "SELECT archive_dir, transcript_txt_path, audio_path, markdown_path, pdf_path, metadata_json_path, updated_at
                 FROM meeting_files
                 WHERE meeting_id = ?1",
                params![meeting_id.clone()],
                |row| {
                    Ok(serde_json::json!({
                        "archiveDir": row.get::<_, Option<String>>(0)?,
                        "transcriptTxtPath": row.get::<_, Option<String>>(1)?,
                        "audioPath": row.get::<_, Option<String>>(2)?,
                        "markdownPath": row.get::<_, Option<String>>(3)?,
                        "pdfPath": row.get::<_, Option<String>>(4)?,
                        "metadataJsonPath": row.get::<_, Option<String>>(5)?,
                        "updatedAt": row.get::<_, String>(6)?,
                    }))
                },
            )
            .optional()?;

        Ok(serde_json::json!({
            "meeting": meeting,
            "participants": participants,
            "transcriptChunks": chunks,
            "aiState": ai_state,
            "aiTargets": ai_targets,
            "actionItems": action_items,
            "highlights": highlights,
            "summaries": summaries,
            "synthesis": synthesis,
            "decisions": decisions,
            "risks": risks,
            "followUps": follow_ups,
            "memory": memory,
            "relatedMeetings": related_meetings,
            "linkedMeetings": linked_meetings,
            "files": meeting_files,
        }))
    }

    /// Update meeting summary (editable by user)
    pub fn update_meeting_summary(&self, meeting_id: String, summary: String) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE meetings SET summary = ?1, updated_at = ?2 WHERE id = ?3",
            params![summary, now, meeting_id],
        )?;
        Ok(())
    }

    pub fn upsert_meeting_memory(
        &self,
        meeting_id: String,
        status: String,
        embedding_model: Option<String>,
        embedding_version: Option<String>,
        artifact_hash: Option<String>,
        last_embedded_at: Option<String>,
        memory_context_used_count: Option<i64>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO meeting_memory (
                meeting_id, status, embedding_model, embedding_version, artifact_hash,
                last_embedded_at, memory_context_used_count
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ON CONFLICT(meeting_id) DO UPDATE SET
                status = excluded.status,
                embedding_model = excluded.embedding_model,
                embedding_version = excluded.embedding_version,
                artifact_hash = excluded.artifact_hash,
                last_embedded_at = excluded.last_embedded_at,
                memory_context_used_count = excluded.memory_context_used_count",
            params![
                meeting_id,
                status,
                embedding_model,
                embedding_version,
                artifact_hash,
                last_embedded_at,
                memory_context_used_count.unwrap_or(0),
            ],
        )?;
        Ok(())
    }

    pub fn replace_related_meetings(
        &self,
        meeting_id: String,
        items: Vec<(
            String,
            String,
            Option<String>,
            f64,
            String,
            String,
            Vec<String>,
            Vec<String>,
            Vec<String>,
        )>,
    ) -> Result<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM meeting_related_meetings WHERE meeting_id = ?1",
            params![meeting_id.clone()],
        )?;

        let now = chrono::Utc::now().to_rfc3339();
        for (
            related_meeting_id,
            related_title,
            related_start_time,
            similarity_score,
            match_reason,
            snippet_summary,
            snippet_decisions,
            snippet_risks,
            snippet_follow_ups,
        ) in items
        {
            tx.execute(
                "INSERT INTO meeting_related_meetings (
                    id, meeting_id, related_meeting_id, related_title, related_start_time,
                    similarity_score, match_reason, snippet_summary, snippet_decisions_json,
                    snippet_risks_json, snippet_follow_ups_json, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    meeting_id,
                    related_meeting_id,
                    related_title,
                    related_start_time,
                    similarity_score,
                    match_reason,
                    snippet_summary,
                    serde_json::to_string(&snippet_decisions).unwrap_or_else(|_| "[]".to_string()),
                    serde_json::to_string(&snippet_risks).unwrap_or_else(|_| "[]".to_string()),
                    serde_json::to_string(&snippet_follow_ups).unwrap_or_else(|_| "[]".to_string()),
                    now,
                ],
            )?;
        }

        tx.commit()?;
        Ok(())
    }

    pub fn update_meeting_tags(&self, meeting_id: String, tags: Vec<String>) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        let normalized_tags = tags
            .into_iter()
            .map(|tag| tag.trim().to_string())
            .filter(|tag| !tag.is_empty())
            .collect::<Vec<_>>();
        let tags_json =
            serde_json::to_string(&normalized_tags).unwrap_or_else(|_| "[]".to_string());

        conn.execute(
            "UPDATE meetings SET tags_json = ?1, updated_at = ?2 WHERE id = ?3",
            params![tags_json, now, meeting_id],
        )?;
        Ok(())
    }

    pub fn replace_meeting_context_links(
        &self,
        meeting_id: String,
        linked_meeting_ids: Vec<String>,
    ) -> Result<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM meeting_context_links WHERE meeting_id = ?1",
            params![meeting_id.clone()],
        )?;

        let now = chrono::Utc::now().to_rfc3339();
        for (index, linked_meeting_id) in linked_meeting_ids
            .into_iter()
            .map(|id| id.trim().to_string())
            .filter(|id| !id.is_empty() && id != &meeting_id)
            .enumerate()
        {
            tx.execute(
                "INSERT INTO meeting_context_links (id, meeting_id, linked_meeting_id, sort_order, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    meeting_id,
                    linked_meeting_id,
                    index as i64,
                    now,
                ],
            )?;
        }

        tx.commit()?;
        Ok(())
    }

    pub fn get_meeting_context_links(&self, meeting_id: String) -> Result<Vec<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT l.linked_meeting_id, m.title, m.start_time, m.summary, m.tags_json
             FROM meeting_context_links l
             JOIN meetings m ON m.id = l.linked_meeting_id
             WHERE l.meeting_id = ?1
             ORDER BY l.sort_order ASC, l.created_at ASC",
        )?;

        let rows = stmt.query_map(params![meeting_id], |row| {
            let tags_raw: Option<String> = row.get(4)?;
            let tags = tags_raw
                .as_deref()
                .and_then(|raw| serde_json::from_str::<Vec<String>>(raw).ok())
                .unwrap_or_default();

            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "title": row.get::<_, String>(1)?,
                "startTime": row.get::<_, String>(2)?,
                "summary": row.get::<_, Option<String>>(3)?,
                "tags": tags,
            }))
        })?;

        let mut items = Vec::new();
        for row in rows {
            items.push(row?);
        }

        Ok(items)
    }

    pub fn upsert_meeting_file_registry(
        &self,
        meeting_id: String,
        archive_dir: Option<String>,
        transcript_txt_path: Option<String>,
        audio_path: Option<String>,
        markdown_path: Option<String>,
        pdf_path: Option<String>,
        metadata_json_path: Option<String>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO meeting_files (
                meeting_id, archive_dir, transcript_txt_path, audio_path, markdown_path, pdf_path, metadata_json_path, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
            ON CONFLICT(meeting_id) DO UPDATE SET
                archive_dir = COALESCE(excluded.archive_dir, meeting_files.archive_dir),
                transcript_txt_path = COALESCE(excluded.transcript_txt_path, meeting_files.transcript_txt_path),
                audio_path = COALESCE(excluded.audio_path, meeting_files.audio_path),
                markdown_path = COALESCE(excluded.markdown_path, meeting_files.markdown_path),
                pdf_path = COALESCE(excluded.pdf_path, meeting_files.pdf_path),
                metadata_json_path = COALESCE(excluded.metadata_json_path, meeting_files.metadata_json_path),
                updated_at = excluded.updated_at",
            params![
                meeting_id,
                archive_dir,
                transcript_txt_path,
                audio_path,
                markdown_path,
                pdf_path,
                metadata_json_path,
                now,
            ],
        )?;
        Ok(())
    }

    pub fn get_meeting_file_registry(
        &self,
        meeting_id: String,
    ) -> Result<Option<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT archive_dir, transcript_txt_path, audio_path, markdown_path, pdf_path, metadata_json_path, updated_at
             FROM meeting_files
             WHERE meeting_id = ?1",
            params![meeting_id],
            |row| {
                Ok(serde_json::json!({
                    "archiveDir": row.get::<_, Option<String>>(0)?,
                    "transcriptTxtPath": row.get::<_, Option<String>>(1)?,
                    "audioPath": row.get::<_, Option<String>>(2)?,
                    "markdownPath": row.get::<_, Option<String>>(3)?,
                    "pdfPath": row.get::<_, Option<String>>(4)?,
                    "metadataJsonPath": row.get::<_, Option<String>>(5)?,
                    "updatedAt": row.get::<_, String>(6)?,
                }))
            },
        )
        .optional()
    }

    /// End a meeting (set status and end_time)
    pub fn end_meeting(&self, meeting_id: String) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE meetings SET status = 'completed', end_time = ?1, updated_at = ?1 WHERE id = ?2",
            params![now, meeting_id],
        )?;
        Ok(())
    }

    /// Get the audio file path for a meeting
    pub fn get_meeting_audio_path(&self, meeting_id: String) -> Result<Option<String>> {
        let conn = self.conn.lock().unwrap();
        let stored_path: Option<String> = conn
            .query_row(
                "SELECT audio_path FROM meeting_files WHERE meeting_id = ?1",
                params![meeting_id.clone()],
                |row| row.get::<_, Option<String>>(0),
            )
            .optional()?
            .flatten();
        drop(conn);

        if stored_path
            .as_deref()
            .map(|path| std::path::Path::new(path).exists())
            .unwrap_or(false)
        {
            return Ok(stored_path);
        }

        // Audio files are stored at: {app_data}/temp/{meeting_id}_*.wav
        // We need to scan the temp directory for files matching this meeting
        let app_data = dirs::data_dir()
            .unwrap_or_default()
            .join("com.nextstop.ai")
            .join("temp");

        if let Ok(entries) = std::fs::read_dir(&app_data) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with(&meeting_id) && name.ends_with(".wav") {
                    return Ok(Some(entry.path().to_string_lossy().to_string()));
                }
            }
        }
        Ok(None)
    }

    pub fn delete_meeting_permanently(&self, meeting_id: String) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let tx = conn.unchecked_transaction()?;

        tx.execute(
            "DELETE FROM transcript_fts WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM transcript_chunks WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM action_items WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM highlights WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM meeting_summaries WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM meeting_decisions WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM meeting_risks WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM meeting_follow_ups WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM meeting_synthesis WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM meeting_memory WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM meeting_related_meetings WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM meeting_context_links WHERE meeting_id = ?1 OR linked_meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM meeting_participants WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM meeting_files WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM integration_exports WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM meeting_embeddings WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM ai_jobs WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM meeting_ai_targets WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute(
            "DELETE FROM meeting_ai_state WHERE meeting_id = ?1",
            params![meeting_id],
        )?;
        tx.execute("DELETE FROM meetings WHERE id = ?1", params![meeting_id])?;

        tx.commit()?;
        Ok(())
    }

    /// Generate meeting markdown export
    pub fn export_meeting_markdown(&self, meeting_id: String) -> Result<String> {
        let detail = self.get_meeting_detail(meeting_id)?;
        let meeting = &detail["meeting"];
        let chunks = detail["transcriptChunks"].as_array();
        let action_items = detail["actionItems"].as_array();
        let summaries = detail["summaries"].as_array();
        let highlights = detail["highlights"].as_array();
        let synthesis = detail["synthesis"].as_object();

        let mut md = String::new();
        md.push_str(&format!(
            "# {}\n\n",
            meeting["title"].as_str().unwrap_or("Meeting")
        ));
        md.push_str(&format!(
            "**Date:** {}\n\n",
            meeting["startTime"].as_str().unwrap_or("")
        ));

        // Summary
        if let Some(synth) = synthesis {
            md.push_str("## Summary\n\n");
            md.push_str(synth["summaryFull"].as_str().unwrap_or_default());
            md.push_str("\n\n");

            if let Some(bullets) = synth["executiveBullets"].as_array() {
                if !bullets.is_empty() {
                    md.push_str("## Executive Bullets\n\n");
                    for bullet in bullets {
                        if let Some(text) = bullet.as_str() {
                            md.push_str(&format!("- {}\n", text));
                        }
                    }
                    md.push('\n');
                }
            }
        } else if let Some(sums) = summaries {
            if !sums.is_empty() {
                md.push_str("## Summary\n\n");
                for s in sums {
                    md.push_str(s["summary"].as_str().unwrap_or(""));
                    md.push_str("\n\n");
                }
            }
        }

        // Action Items
        if let Some(items) = action_items {
            if !items.is_empty() {
                md.push_str("## Action Items\n\n");
                for item in items {
                    let status = if item["status"].as_str() == Some("done") {
                        "x"
                    } else {
                        " "
                    };
                    md.push_str(&format!(
                        "- [{}] {}\n",
                        status,
                        item["description"].as_str().unwrap_or("")
                    ));
                    if let Some(assignee) = item["assignee"].as_str() {
                        md.push_str(&format!("  - Assignee: {}\n", assignee));
                    }
                    if let Some(due) = item["dueDate"].as_str() {
                        md.push_str(&format!("  - Due: {}\n", due));
                    }
                }
                md.push_str("\n");
            }
        }

        // Highlights
        if let Some(hls) = highlights {
            if !hls.is_empty() {
                md.push_str("## Key Highlights\n\n");
                for h in hls {
                    md.push_str(&format!("> {}\n\n", h["content"].as_str().unwrap_or("")));
                }
            }
        }

        // Transcript
        if let Some(chks) = chunks {
            if !chks.is_empty() {
                md.push_str("## Transcript\n\n");
                for c in chks {
                    md.push_str(&format!(
                        "**{}:** {}\n\n",
                        c["speakerId"].as_str().unwrap_or("Unknown"),
                        c["content"].as_str().unwrap_or("")
                    ));
                }
            }
        }

        Ok(md)
    }

    // ── Phase 8: Vector Memory Methods ──

    pub fn save_integration_export(
        &self,
        id: String,
        meeting_id: String,
        provider: String,
        external_id: Option<String>,
        status: String,
        payload: String,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();

        conn.execute(
            "INSERT INTO integration_exports (id, meeting_id, provider, external_id, status, payload, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![id, meeting_id, provider, external_id, status, payload, now],
        )?;

        Ok(())
    }

    pub fn list_integration_exports(
        &self,
        provider: String,
        limit: usize,
    ) -> Result<Vec<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, meeting_id, provider, external_id, status, payload, created_at
             FROM integration_exports
             WHERE provider = ?1
             ORDER BY created_at DESC
             LIMIT ?2",
        )?;

        let rows = stmt.query_map(params![provider, limit as i64], |row| {
            let payload_raw: Option<String> = row.get(5)?;
            let payload_json = payload_raw
                .as_deref()
                .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
                .unwrap_or_else(|| serde_json::json!({}));

            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "meetingId": row.get::<_, String>(1)?,
                "provider": row.get::<_, String>(2)?,
                "externalId": row.get::<_, Option<String>>(3)?,
                "status": row.get::<_, String>(4)?,
                "payload": payload_json,
                "createdAt": row.get::<_, String>(6)?,
            }))
        })?;

        let mut items = Vec::new();
        for row in rows {
            items.push(row?);
        }

        Ok(items)
    }

    pub fn get_integration_export_by_id(
        &self,
        export_id: String,
    ) -> Result<Option<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT id, meeting_id, provider, external_id, status, payload, created_at
             FROM integration_exports
             WHERE id = ?1",
            params![export_id],
            |row| {
                let payload_raw: Option<String> = row.get(5)?;
                let payload_json = payload_raw
                    .as_deref()
                    .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
                    .unwrap_or_else(|| serde_json::json!({}));

                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "meetingId": row.get::<_, String>(1)?,
                    "provider": row.get::<_, String>(2)?,
                    "externalId": row.get::<_, Option<String>>(3)?,
                    "status": row.get::<_, String>(4)?,
                    "payload": payload_json,
                    "createdAt": row.get::<_, String>(6)?,
                }))
            },
        )
        .optional()
    }

    pub fn save_meeting_embedding(
        &self,
        id: String,
        meeting_id: String,
        summary_text: String,
        embedding: Vec<f32>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();

        let embedding_json = serde_json::to_string(&embedding).unwrap_or_else(|_| "[]".to_string());

        conn.execute(
            "INSERT INTO meeting_embeddings (id, meeting_id, summary_text, embedding, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            (&id, &meeting_id, &summary_text, &embedding_json, &now),
        )?;
        Ok(())
    }

    pub fn get_all_embeddings(&self) -> Result<Vec<(String, String, Vec<f32>)>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt =
            conn.prepare("SELECT meeting_id, summary_text, embedding FROM meeting_embeddings")?;

        let mut results = Vec::new();
        let rows = stmt.query_map([], |row| {
            let meeting_id: String = row.get(0)?;
            let summary_text: String = row.get(1)?;
            let embedding_json: String = row.get(2)?;
            Ok((meeting_id, summary_text, embedding_json))
        })?;

        for row in rows {
            let (m_id, txt, json) = row?;
            if let Ok(vec) = serde_json::from_str::<Vec<f32>>(&json) {
                results.push((m_id, txt, vec));
            }
        }

        Ok(results)
    }
}

#[cfg(test)]
mod tests {
    use super::Database;
    use std::path::PathBuf;

    fn test_db_path() -> PathBuf {
        std::env::temp_dir().join(format!("nextstop-db-test-{}.sqlite", uuid::Uuid::new_v4()))
    }

    fn build_test_db() -> Database {
        Database::from_path(test_db_path()).expect("test database should initialize")
    }

    fn seed_completed_meeting(db: &Database, meeting_id: &str) {
        db.create_meeting(meeting_id.to_string(), "Weekly Product Sync".to_string())
            .unwrap();
        db.append_transcript_chunk(
            format!("{meeting_id}-chunk-1"),
            meeting_id.to_string(),
            0.0,
            12000.0,
            "You".to_string(),
            "We need to finalize the launch checklist.".to_string(),
        )
        .unwrap();
        db.append_transcript_chunk(
            format!("{meeting_id}-chunk-2"),
            meeting_id.to_string(),
            12001.0,
            24000.0,
            "Jordan".to_string(),
            "I will own the rollout notes and customer comms.".to_string(),
        )
        .unwrap();
        db.update_meeting_tags(
            meeting_id.to_string(),
            vec!["Product".to_string(), "Follow-up".to_string()],
        )
        .unwrap();
        db.end_meeting(meeting_id.to_string()).unwrap();
        db.upsert_meeting_ai_state(
            meeting_id.to_string(),
            "completed".to_string(),
            Some("all".to_string()),
            Some("2026-03-15T11:00:30.000Z".to_string()),
            Some("2026-03-15T11:02:00.000Z".to_string()),
            false,
            Some(0.12),
            Some("gpt-4o-mini".to_string()),
            Some("gpt-4o-mini".to_string()),
            Some("text-embedding-3-small".to_string()),
            None,
            None,
            Some("healthy".to_string()),
            Some("normal".to_string()),
            true,
            None,
            Some("corr-123".to_string()),
            None,
            None,
        )
        .unwrap();
        db.replace_meeting_ai_targets(
            meeting_id.to_string(),
            vec![
                (
                    "summary".to_string(),
                    "ready".to_string(),
                    "ready".to_string(),
                    "2026-03-15T11:02:00.000Z".to_string(),
                    None,
                    None,
                    None,
                ),
                (
                    "action_items".to_string(),
                    "ready".to_string(),
                    "ready".to_string(),
                    "2026-03-15T11:02:00.000Z".to_string(),
                    None,
                    None,
                    None,
                ),
                (
                    "email_draft".to_string(),
                    "ready".to_string(),
                    "ready".to_string(),
                    "2026-03-15T11:02:00.000Z".to_string(),
                    None,
                    None,
                    None,
                ),
                (
                    "memory".to_string(),
                    "ready".to_string(),
                    "ready".to_string(),
                    "2026-03-15T11:02:00.000Z".to_string(),
                    None,
                    None,
                    None,
                ),
            ],
        )
        .unwrap();
        db.upsert_meeting_synthesis(
            meeting_id.to_string(),
            "Aligned on launch readiness.".to_string(),
            "Aligned on launch readiness, owners, and follow-ups.".to_string(),
            vec![
                "Checklist due Friday".to_string(),
                "Jordan owns customer comms".to_string(),
            ],
            Some("Weekly Product Sync Follow-Up".to_string()),
            Some("Thanks all. Here are the next steps.".to_string()),
            Some("gpt-4o-mini".to_string()),
            Some("gpt-4o-mini".to_string()),
            Some("phase6-analysis-v1".to_string()),
            Some(1200),
            Some(600),
            Some(600),
            Some(0.12),
        )
        .unwrap();
        db.replace_action_items(
            meeting_id.to_string(),
            vec![(
                "Finalize launch checklist".to_string(),
                Some("Alicia".to_string()),
                Some("2026-03-19".to_string()),
            )],
        )
        .unwrap();
        db.replace_meeting_decisions(
            meeting_id.to_string(),
            vec![("Launch window remains unchanged".to_string(), 0.91)],
        )
        .unwrap();
        db.replace_meeting_risks(
            meeting_id.to_string(),
            vec![("Customer comms draft still needs review".to_string(), 0.74)],
        )
        .unwrap();
        db.replace_meeting_follow_ups(
            meeting_id.to_string(),
            vec![("Review checklist in Thursday sync".to_string(), 0.8)],
        )
        .unwrap();
        db.upsert_meeting_memory(
            meeting_id.to_string(),
            "ready".to_string(),
            Some("text-embedding-3-small".to_string()),
            Some("phase4-memory-v1".to_string()),
            None,
            Some("2026-03-15T11:02:00.000Z".to_string()),
            Some(1),
        )
        .unwrap();
        db.upsert_meeting_file_registry(
            meeting_id.to_string(),
            Some("C:/tmp/archive".to_string()),
            Some("C:/tmp/archive/transcript.txt".to_string()),
            Some("C:/tmp/archive/audio.wav".to_string()),
            Some("C:/tmp/archive/meeting.md".to_string()),
            Some("C:/tmp/archive/meeting.pdf".to_string()),
            Some("C:/tmp/archive/meeting.json".to_string()),
        )
        .unwrap();
    }

    #[test]
    fn get_all_meetings_exposes_ai_status_and_link_counts() {
        let db = build_test_db();
        seed_completed_meeting(&db, "meeting-1");
        db.create_meeting(
            "meeting-2".to_string(),
            "Previous Weekly Product Sync".to_string(),
        )
        .unwrap();
        db.end_meeting("meeting-2".to_string()).unwrap();
        db.replace_meeting_context_links("meeting-1".to_string(), vec!["meeting-2".to_string()])
            .unwrap();

        let meetings = db.get_all_meetings().unwrap();
        let meeting = meetings
            .iter()
            .find(|item| item["id"] == "meeting-1")
            .expect("meeting should be present");

        assert_eq!(meeting["aiOverallStatus"], "completed");
        assert_eq!(meeting["summaryReady"], true);
        assert_eq!(meeting["linkedMeetingCount"], 1);
        assert_eq!(meeting["speakerCount"], 2);
    }

    #[test]
    fn get_meeting_detail_includes_linked_meetings_and_files() {
        let db = build_test_db();
        seed_completed_meeting(&db, "meeting-1");
        db.create_meeting(
            "meeting-2".to_string(),
            "Previous Weekly Product Sync".to_string(),
        )
        .unwrap();
        db.update_meeting_summary(
            "meeting-2".to_string(),
            "Earlier launch dependency review.".to_string(),
        )
        .unwrap();
        db.end_meeting("meeting-2".to_string()).unwrap();
        db.replace_meeting_context_links("meeting-1".to_string(), vec!["meeting-2".to_string()])
            .unwrap();

        let detail = db.get_meeting_detail("meeting-1".to_string()).unwrap();

        assert_eq!(detail["meeting"]["title"], "Weekly Product Sync");
        assert_eq!(detail["aiState"]["overallStatus"], "completed");
        assert_eq!(
            detail["linkedMeetings"][0]["title"],
            "Previous Weekly Product Sync"
        );
        assert_eq!(detail["files"]["pdfPath"], "C:/tmp/archive/meeting.pdf");
        assert_eq!(detail["participants"].as_array().unwrap().len(), 2);
        assert_eq!(detail["transcriptChunks"].as_array().unwrap().len(), 2);
    }
}
