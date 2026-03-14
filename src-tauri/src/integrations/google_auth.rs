use crate::db::Database;

const DEFAULT_GOOGLE_CLIENT_ID: &str =
    "278621367105-cuu31012obai2hi5hesdc1hqhgtrpups.apps.googleusercontent.com";
const GOOGLE_REFRESH_TOKEN_KEYRING_KEY: &str = "google_refresh_token";
const GOOGLE_REFRESH_TOKEN_BACKUP_KEY: &str = "google_refresh_token_backup";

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

pub fn load_google_refresh_token(db: &Database) -> Result<String, String> {
    if let Ok(token) = crate::auth::store::load_secret(GOOGLE_REFRESH_TOKEN_KEYRING_KEY) {
        return Ok(token);
    }

    let fallback = as_non_empty(
        db.get_setting(GOOGLE_REFRESH_TOKEN_BACKUP_KEY.to_string())
            .map_err(|e| e.to_string())?,
    );

    fallback.ok_or_else(|| {
        "No saved google_refresh_token was found in secure storage or local backup storage."
            .to_string()
    })
}

pub fn save_google_refresh_token(db: &Database, token: &str) -> Result<(), String> {
    db.set_setting(
        GOOGLE_REFRESH_TOKEN_BACKUP_KEY.to_string(),
        token.to_string(),
    )
    .map_err(|e| e.to_string())?;

    if let Err(error) = crate::auth::store::save_secret(GOOGLE_REFRESH_TOKEN_KEYRING_KEY, token) {
        eprintln!(
            "[Google OAuth] Secure storage save failed, using DB fallback for refresh token: {}",
            error
        );
    }

    Ok(())
}

pub fn delete_google_refresh_token(db: &Database) -> Result<(), String> {
    db.set_setting(GOOGLE_REFRESH_TOKEN_BACKUP_KEY.to_string(), String::new())
        .map_err(|e| e.to_string())?;
    let _ = crate::auth::store::delete_secret(GOOGLE_REFRESH_TOKEN_KEYRING_KEY);
    Ok(())
}

pub fn has_google_refresh_token(db: &Database) -> Result<bool, String> {
    Ok(load_google_refresh_token(db).is_ok())
}
