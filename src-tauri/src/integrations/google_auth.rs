use crate::db::Database;

const DEFAULT_GOOGLE_CLIENT_ID: &str =
    "278621367105-cuu31012obai2hi5hesdc1hqhgtrpups.apps.googleusercontent.com";
const GOOGLE_REFRESH_TOKEN_KEYRING_KEY: &str = "google_refresh_token";
const GOOGLE_REFRESH_TOKEN_BACKUP_KEY: &str = "google_refresh_token_backup";
const GOOGLE_TEMPORARY_SESSION_WARNING: &str =
    "Google connected for this session, but long-term access could not be stored securely on this device. Reconnect Google before this session expires.";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GoogleRefreshTokenSaveOutcome {
    StoredSecurely,
    TemporarySessionOnly,
}

fn as_non_empty(value: Option<String>) -> Option<String> {
    value.and_then(|item| {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}

pub fn google_client_id() -> String {
    for key in ["NEXTSTOP_GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_ID"] {
        if let Ok(value) = std::env::var(key) {
            let trimmed = value.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
    }

    for key in ["NEXTSTOP_GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_ID"] {
        if let Some(value) = crate::engine::oauth::load_from_dotenv_files(key) {
            return value;
        }
    }

    DEFAULT_GOOGLE_CLIENT_ID.to_string()
}

fn clear_google_refresh_token_backup(db: &Database) -> Result<(), String> {
    // Remove the legacy plaintext row entirely rather than leaving it blank.
    db.delete_setting(GOOGLE_REFRESH_TOKEN_BACKUP_KEY.to_string())
        .map_err(|e| e.to_string())
}

pub fn load_google_refresh_token(_db: &Database) -> Result<String, String> {
    if let Ok(token) = crate::auth::store::load_secret(GOOGLE_REFRESH_TOKEN_KEYRING_KEY) {
        return Ok(token);
    }

    Err("No saved google_refresh_token was found in secure storage.".to_string())
}

pub fn save_google_refresh_token(
    db: &Database,
    token: &str,
) -> Result<GoogleRefreshTokenSaveOutcome, String> {
    clear_google_refresh_token_backup(db)?;

    let trimmed = token.trim();
    if trimmed.is_empty() {
        return Err("Google refresh token cannot be empty.".to_string());
    }

    match crate::auth::store::save_secret(GOOGLE_REFRESH_TOKEN_KEYRING_KEY, trimmed) {
        Ok(()) => Ok(GoogleRefreshTokenSaveOutcome::StoredSecurely),
        Err(error) => {
            eprintln!(
                "[Google OAuth] Secure storage save failed; keeping temporary session only and requiring reconnect: {}",
                error
            );
            Ok(GoogleRefreshTokenSaveOutcome::TemporarySessionOnly)
        }
    }
}

pub fn delete_google_refresh_token(db: &Database) -> Result<(), String> {
    clear_google_refresh_token_backup(db)?;
    let _ = crate::auth::store::delete_secret(GOOGLE_REFRESH_TOKEN_KEYRING_KEY);
    Ok(())
}

pub fn has_google_refresh_token(db: &Database) -> Result<bool, String> {
    Ok(load_google_refresh_token(db).is_ok())
}

pub fn temporary_session_warning() -> &'static str {
    GOOGLE_TEMPORARY_SESSION_WARNING
}

pub fn migrate_legacy_google_refresh_token(db: &Database) -> Result<(), String> {
    let has_secure_refresh_token = crate::auth::store::load_secret(GOOGLE_REFRESH_TOKEN_KEYRING_KEY)
        .ok()
        .map(|value| !value.trim().is_empty())
        .unwrap_or(false);

    let legacy_backup = as_non_empty(
        db.get_setting(GOOGLE_REFRESH_TOKEN_BACKUP_KEY.to_string())
            .map_err(|e| e.to_string())?,
    );

    if has_secure_refresh_token {
        clear_google_refresh_token_backup(db)?;
        return Ok(());
    }

    let Some(legacy_backup) = legacy_backup else {
        return Ok(());
    };

    match crate::auth::store::save_secret(GOOGLE_REFRESH_TOKEN_KEYRING_KEY, &legacy_backup) {
        Ok(()) => {
            match crate::auth::store::load_secret(GOOGLE_REFRESH_TOKEN_KEYRING_KEY) {
                Ok(saved_value) if !saved_value.trim().is_empty() => {
                    eprintln!(
                        "[Google OAuth] Migrated legacy refresh token backup into secure storage."
                    );
                }
                Ok(_) => {
                    eprintln!(
                        "[Google OAuth] Secure storage read back an empty Google refresh token; requiring reconnect."
                    );
                    let _ = db.set_setting(
                        "google_connection_warning".to_string(),
                        GOOGLE_TEMPORARY_SESSION_WARNING.to_string(),
                    );
                }
                Err(error) => {
                    eprintln!(
                        "[Google OAuth] Secure storage verification failed for migrated refresh token; requiring reconnect: {}",
                        error
                    );
                    let _ = db.set_setting(
                        "google_connection_warning".to_string(),
                        GOOGLE_TEMPORARY_SESSION_WARNING.to_string(),
                    );
                }
            }
        }
        Err(error) => {
            eprintln!(
                "[Google OAuth] Failed to migrate legacy refresh token backup into secure storage; requiring reconnect: {}",
                error
            );
            let _ = db.set_setting(
                "google_connection_warning".to_string(),
                GOOGLE_TEMPORARY_SESSION_WARNING.to_string(),
            );
        }
    }

    clear_google_refresh_token_backup(db)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        delete_google_refresh_token, has_google_refresh_token, load_google_refresh_token,
        migrate_legacy_google_refresh_token, save_google_refresh_token, temporary_session_warning,
        GoogleRefreshTokenSaveOutcome,
    };
    use crate::db::Database;
    use std::fs;
    use std::path::PathBuf;

    fn test_db_path() -> PathBuf {
        std::env::temp_dir().join(format!(
            "nextstop-google-auth-test-{}.sqlite",
            uuid::Uuid::new_v4()
        ))
    }

    fn reset_google_secret_store() {
        let _ = crate::auth::store::delete_secret("google_refresh_token");
    }

    #[test]
    fn google_refresh_token_round_trip_uses_secure_store_only() {
        let _guard = crate::auth::test_env_lock().lock().unwrap();
        reset_google_secret_store();
        let db_path = test_db_path();
        let db = Database::from_path(&db_path).unwrap();

        assert_eq!(
            save_google_refresh_token(&db, "google-refresh-token").unwrap(),
            GoogleRefreshTokenSaveOutcome::StoredSecurely
        );
        assert!(has_google_refresh_token(&db).unwrap());
        assert_eq!(
            load_google_refresh_token(&db).unwrap(),
            "google-refresh-token".to_string()
        );
        assert_eq!(
            db.get_setting("google_refresh_token_backup".to_string())
                .unwrap(),
            None
        );

        delete_google_refresh_token(&db).unwrap();
        assert!(!has_google_refresh_token(&db).unwrap());
        let _ = fs::remove_file(db_path);
    }

    #[test]
    fn legacy_google_refresh_token_backup_migrates_and_is_deleted() {
        let _guard = crate::auth::test_env_lock().lock().unwrap();
        reset_google_secret_store();
        let db_path = test_db_path();
        let db = Database::from_path(&db_path).unwrap();
        db.set_setting(
            "google_refresh_token_backup".to_string(),
            "legacy-google-refresh".to_string(),
        )
        .unwrap();

        migrate_legacy_google_refresh_token(&db).unwrap();

        assert_eq!(
            load_google_refresh_token(&db).unwrap(),
            "legacy-google-refresh".to_string()
        );
        assert_eq!(
            db.get_setting("google_refresh_token_backup".to_string())
                .unwrap(),
            None
        );

        let _ = fs::remove_file(db_path);
    }

    #[test]
    fn temporary_session_warning_copy_mentions_secure_storage() {
        assert!(temporary_session_warning().contains("stored securely"));
    }
}
