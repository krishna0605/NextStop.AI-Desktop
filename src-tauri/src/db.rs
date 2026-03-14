use rusqlite::{params, Connection, OptionalExtension, Result};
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
                created_at DATETIME NOT NULL
            )",
            [],
        )?;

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
                source_chunk_ids TEXT,
                created_at DATETIME NOT NULL,
                FOREIGN KEY(meeting_id) REFERENCES meetings(id)
            )",
            [],
        )?;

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
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO meetings (id, title, start_time, status, tags_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'active', '[]', ?3, ?3)",
            (&id, &title, &now),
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
        let participant = self.ensure_participant_for_speaker(
            meeting_id.clone(),
            normalized_speaker_id.clone(),
        )?;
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

    pub fn get_scheduled_meetings(&self, provider: Option<String>) -> Result<Vec<serde_json::Value>> {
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
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO ai_jobs (
                id, meeting_id, job_id, status, stage, submitted_at, updated_at, completed_at,
                error_code, error_message, cache_hit, provider, mode
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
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
                mode = excluded.mode",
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
                mode
            ],
        )?;
        Ok(())
    }

    pub fn get_ai_job_by_meeting(&self, meeting_id: String) -> Result<Option<serde_json::Value>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT id, meeting_id, job_id, status, stage, submitted_at, updated_at, completed_at,
                    error_code, error_message, cache_hit, provider, mode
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
                }))
            },
        )
        .optional()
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
        priority: Option<String>,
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
        let mut stmt = conn.prepare("SELECT id, content, created_at FROM highlights WHERE meeting_id = ?1 ORDER BY created_at ASC")?;
        let mut items = Vec::new();
        let rows = stmt.query_map([&meeting_id], |row| {
            let id: String = row.get(0)?;
            let content: String = row.get(1)?;
            let created_at: String = row.get(2)?;
            Ok(serde_json::json!({
                "id": id,
                "content": content,
                "created_at": created_at
            }))
        })?;
        for row in rows {
            items.push(row?);
        }
        Ok(items)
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
             ORDER BY tc.start_time_ms ASC"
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
                    (SELECT COUNT(*) FROM action_items WHERE meeting_id = m.id) as task_count,
                    (SELECT COUNT(DISTINCT COALESCE(participant_id, speaker_id)) FROM transcript_chunks WHERE meeting_id = m.id) as speaker_count,
                    (SELECT COUNT(*) FROM transcript_chunks WHERE meeting_id = m.id) as chunk_count
             FROM meetings m
             WHERE m.deleted_at IS NULL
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
                "taskCount": row.get::<_, i32>(7)?,
                "speakerCount": row.get::<_, i32>(8)?,
                "chunkCount": row.get::<_, i32>(9)?,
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
             JOIN transcript_chunks tc2 ON tc2.meeting_id = m.id
             WHERE (tc2.content LIKE ?1 OR m.title LIKE ?1 OR m.summary LIKE ?1)
               AND m.deleted_at IS NULL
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
            "SELECT id, title, start_time, end_time, status, summary, tags_json FROM meetings WHERE id = ?1",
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
            "SELECT id, content, created_at FROM highlights WHERE meeting_id = ?1 ORDER BY created_at ASC"
        )?;
        let highlights: Vec<serde_json::Value> = hl_stmt
            .query_map(params![meeting_id], |row| {
                Ok(serde_json::json!({
                    "id": row.get::<_, String>(0)?,
                    "content": row.get::<_, String>(1)?,
                    "createdAt": row.get::<_, String>(2)?,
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

        Ok(serde_json::json!({
            "meeting": meeting,
            "participants": participants,
            "transcriptChunks": chunks,
            "actionItems": action_items,
            "highlights": highlights,
            "summaries": summaries,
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
            "DELETE FROM meeting_participants WHERE meeting_id = ?1",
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
        tx.execute("DELETE FROM ai_jobs WHERE meeting_id = ?1", params![meeting_id])?;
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
        if let Some(sums) = summaries {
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
