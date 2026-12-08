/// NextStop AI — Credential Store (Windows Credential Manager)
///
/// Stores and retrieves the refresh token from the OS credential store.
#[cfg(test)]
use std::collections::HashMap;
#[cfg(test)]
use std::sync::{Mutex, OnceLock};

#[cfg(not(test))]
use keyring::Entry;

#[cfg(not(test))]
const SERVICE_NAME: &str = "nextstop-ai";
const REFRESH_KEY: &str = "refresh_token";
const EMAIL_KEY: &str = "user_email";
const LEGACY_DEEPGRAM_API_KEY: &str = "deepgram_api_key";
const SUPPORTED_PROVIDER_IDS: &[&str] = &[
    "deepgram",
    "openai",
    "openrouter",
    "anthropic",
    "gemini",
    "groq",
    "mistral",
    "perplexity",
];

#[cfg(test)]
fn test_store() -> &'static Mutex<HashMap<String, String>> {
    static STORE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

#[cfg(not(test))]
fn entry(key: &str) -> Result<Entry, String> {
    Entry::new(SERVICE_NAME, key).map_err(|e| format!("Keyring error: {}", e))
}

pub fn save_secret(key: &str, value: &str) -> Result<(), String> {
    #[cfg(test)]
    {
        test_store()
            .lock()
            .map_err(|e| format!("Test secret store lock failed: {e}"))?
            .insert(key.to_string(), value.to_string());
        return Ok(());
    }

    #[cfg(not(test))]
    let entry = entry(key)?;
    #[cfg(not(test))]
    entry
        .set_password(value)
        .map_err(|e| format!("Failed to save {key}: {e}"))
}

pub fn load_secret(key: &str) -> Result<String, String> {
    #[cfg(test)]
    {
        return test_store()
            .lock()
            .map_err(|e| format!("Test secret store lock failed: {e}"))?
            .get(key)
            .cloned()
            .ok_or_else(|| format!("No saved {key}"));
    }

    #[cfg(not(test))]
    let entry = entry(key)?;
    #[cfg(not(test))]
    entry
        .get_password()
        .map_err(|e| format!("No saved {key}: {e}"))
}

pub fn delete_secret(key: &str) -> Result<(), String> {
    #[cfg(test)]
    {
        test_store()
            .lock()
            .map_err(|e| format!("Test secret store lock failed: {e}"))?
            .remove(key);
        return Ok(());
    }

    #[cfg(not(test))]
    let entry = entry(key)?;
    #[cfg(not(test))]
    entry
        .delete_credential()
        .map_err(|e| format!("Failed to delete {key}: {e}"))
}

fn non_empty(value: Option<String>) -> Option<String> {
    value.and_then(|item| {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}

fn canonical_provider_id(provider: &str) -> Result<&'static str, String> {
    let normalized = provider.trim().to_ascii_lowercase();
    match normalized.as_str() {
        "deepgram" => Ok("deepgram"),
        "openai" => Ok("openai"),
        "openrouter" => Ok("openrouter"),
        "anthropic" => Ok("anthropic"),
        "gemini" => Ok("gemini"),
        "groq" => Ok("groq"),
        "mistral" => Ok("mistral"),
        "perplexity" => Ok("perplexity"),
        _ => Err(format!("Unsupported API key provider: {}", provider.trim())),
    }
}

fn provider_secure_store_key(provider: &str) -> Result<String, String> {
    Ok(format!(
        "provider_api_key::{}",
        canonical_provider_id(provider)?
    ))
}

fn provider_legacy_secure_store_key(provider: &str) -> Result<Option<&'static str>, String> {
    Ok(match canonical_provider_id(provider)? {
        "deepgram" => Some(LEGACY_DEEPGRAM_API_KEY),
        _ => None,
    })
}

fn provider_db_setting_key(provider: &str) -> Result<String, String> {
    Ok(format!("{}_api_key", canonical_provider_id(provider)?))
}

fn clear_legacy_provider_sources(db: &crate::db::Database, provider: &str) -> Result<(), String> {
    db.delete_setting(provider_db_setting_key(provider)?)
        .map_err(|e| e.to_string())?;
    crate::config::clear_legacy_provider_api_key(provider)?;
    Ok(())
}

fn ensure_primary_provider_secret_slot(provider: &str) -> Result<(), String> {
    let primary_key = provider_secure_store_key(provider)?;
    let Some(primary_value) = non_empty(load_secret(&primary_key).ok()) else {
        if let Some(legacy_key) = provider_legacy_secure_store_key(provider)? {
            if let Some(legacy_value) = non_empty(load_secret(legacy_key).ok()) {
                save_secret(&primary_key, &legacy_value)?;
                let _ = delete_secret(legacy_key);
            }
        }
        return Ok(());
    };

    if let Some(legacy_key) = provider_legacy_secure_store_key(provider)? {
        if legacy_key != primary_key {
            let _ = delete_secret(legacy_key);
        }
    }

    save_secret(&primary_key, &primary_value)
}

/// Save refresh token to the credential store
pub fn save_refresh_token(token: &str) -> Result<(), String> {
    save_secret(REFRESH_KEY, token)
}

/// Load refresh token from the credential store
pub fn load_refresh_token() -> Result<String, String> {
    load_secret(REFRESH_KEY)
}

/// Delete refresh token from the credential store
pub fn delete_refresh_token() -> Result<(), String> {
    delete_secret(REFRESH_KEY)
}

/// Save user email
pub fn save_email(email: &str) -> Result<(), String> {
    save_secret(EMAIL_KEY, email)
}

/// Load user email
pub fn load_email() -> Result<String, String> {
    load_secret(EMAIL_KEY)
}

/// Check if credentials exist
pub fn has_credentials() -> bool {
    load_refresh_token().is_ok()
}

pub fn save_provider_api_key(provider: &str, key: &str) -> Result<(), String> {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        return Err("API key cannot be empty.".to_string());
    }

    let primary_key = provider_secure_store_key(provider)?;
    save_secret(&primary_key, trimmed)?;
    ensure_primary_provider_secret_slot(provider)
}

pub fn load_provider_api_key(provider: &str) -> Result<String, String> {
    let primary_key = provider_secure_store_key(provider)?;
    if let Ok(value) = load_secret(&primary_key) {
        return Ok(value);
    }

    if let Some(legacy_key) = provider_legacy_secure_store_key(provider)? {
        return load_secret(legacy_key);
    }

    Err(format!("No saved {}", primary_key))
}

pub fn has_provider_api_key(provider: &str) -> bool {
    load_provider_api_key(provider)
        .ok()
        .map(|value| !value.trim().is_empty())
        .unwrap_or(false)
}

pub fn delete_provider_api_key(provider: &str) -> Result<(), String> {
    let primary_key = provider_secure_store_key(provider)?;
    let legacy_key = provider_legacy_secure_store_key(provider)?;
    let has_primary = non_empty(load_secret(&primary_key).ok()).is_some();
    let has_legacy = legacy_key
        .and_then(|key| non_empty(load_secret(key).ok()).map(|_| key))
        .is_some();

    if !has_primary && !has_legacy {
        return Ok(());
    }

    if has_primary {
        delete_secret(&primary_key)?;
    }
    if let Some(key) = legacy_key {
        if non_empty(load_secret(key).ok()).is_some() {
            delete_secret(key)?;
        }
    }
    Ok(())
}

pub fn set_provider_api_key(
    provider: &str,
    db: &crate::db::Database,
    key: &str,
) -> Result<(), String> {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        return clear_provider_api_key(provider, db);
    }

    save_provider_api_key(provider, trimmed)?;
    clear_legacy_provider_sources(db, provider)
}

pub fn clear_provider_api_key(provider: &str, db: &crate::db::Database) -> Result<(), String> {
    delete_provider_api_key(provider)?;
    clear_legacy_provider_sources(db, provider)
}

pub fn load_provider_api_key_for_runtime(
    provider: &str,
    db: &crate::db::Database,
) -> Result<Option<String>, String> {
    if let Some(secure_value) = non_empty(load_provider_api_key(provider).ok()) {
        return Ok(Some(secure_value));
    }

    let provider_id = canonical_provider_id(provider)?;
    let db_value = non_empty(
        db.get_setting(provider_db_setting_key(provider_id)?)
            .map_err(|e| e.to_string())?,
    );
    if let Some(value) = db_value {
        eprintln!(
            "[Secrets] Using legacy plaintext API key fallback for {} on this run because secure storage migration has not completed.",
            provider_id
        );
        return Ok(Some(value));
    }

    let config_value = crate::config::load_legacy_provider_api_key(provider_id)?;
    if config_value.is_some() {
        eprintln!(
            "[Secrets] Using legacy config API key fallback for {} on this run because secure storage migration has not completed.",
            provider_id
        );
    }
    Ok(config_value)
}

pub fn migrate_legacy_provider_api_key(
    provider: &str,
    db: &crate::db::Database,
) -> Result<(), String> {
    let provider_id = canonical_provider_id(provider)?;

    if has_provider_api_key(provider_id) {
        ensure_primary_provider_secret_slot(provider_id)?;
        clear_legacy_provider_sources(db, provider_id)?;
        return Ok(());
    }

    let legacy_db_value = non_empty(
        db.get_setting(provider_db_setting_key(provider_id)?)
            .map_err(|e| e.to_string())?,
    );
    let legacy_config_value = crate::config::load_legacy_provider_api_key(provider_id)?;
    let legacy_value = legacy_db_value.or(legacy_config_value);

    let Some(legacy_value) = legacy_value else {
        return Ok(());
    };

    if let Err(error) = save_provider_api_key(provider_id, &legacy_value) {
        eprintln!(
            "[Secrets] Secure storage migration failed for {}; keeping legacy plaintext fallback for this run: {}",
            provider_id, error
        );
        return Ok(());
    }

    match load_provider_api_key(provider_id) {
        Ok(saved_value) if !saved_value.trim().is_empty() => {
            clear_legacy_provider_sources(db, provider_id)?
        }
        Ok(_) => {
            eprintln!(
                "[Secrets] Secure storage migration read back an empty value for {}; leaving legacy fallback in place.",
                provider_id
            );
        }
        Err(error) => {
            eprintln!(
                "[Secrets] Secure storage migration verification failed for {}; leaving legacy fallback in place: {}",
                provider_id, error
            );
        }
    }

    Ok(())
}

pub fn migrate_legacy_provider_api_keys(db: &crate::db::Database) -> Result<(), String> {
    for provider in SUPPORTED_PROVIDER_IDS {
        migrate_legacy_provider_api_key(provider, db)?;
    }
    Ok(())
}

pub fn save_deepgram_api_key(key: &str) -> Result<(), String> {
    save_provider_api_key("deepgram", key)
}

pub fn load_deepgram_api_key() -> Result<String, String> {
    load_provider_api_key("deepgram")
}

pub fn has_deepgram_api_key() -> bool {
    has_provider_api_key("deepgram")
}

pub fn delete_deepgram_api_key() -> Result<(), String> {
    delete_provider_api_key("deepgram")
}

pub fn load_deepgram_api_key_for_runtime(
    db: &crate::db::Database,
) -> Result<Option<String>, String> {
    load_provider_api_key_for_runtime("deepgram", db)
}

pub fn migrate_legacy_deepgram_api_key(db: &crate::db::Database) -> Result<(), String> {
    migrate_legacy_provider_api_key("deepgram", db)
}

#[cfg(test)]
mod tests {
    use super::{
        delete_deepgram_api_key, delete_provider_api_key, has_deepgram_api_key,
        has_provider_api_key, load_deepgram_api_key, load_deepgram_api_key_for_runtime,
        load_provider_api_key, load_provider_api_key_for_runtime, migrate_legacy_deepgram_api_key,
        migrate_legacy_provider_api_key, save_deepgram_api_key, save_provider_api_key, test_store,
    };
    use crate::db::Database;
    use std::fs;
    use std::path::PathBuf;

    fn test_db_path() -> PathBuf {
        std::env::temp_dir().join(format!(
            "nextstop-store-test-{}.sqlite",
            uuid::Uuid::new_v4()
        ))
    }

    fn test_config_path() -> PathBuf {
        std::env::temp_dir().join(format!(
            "nextstop-store-config-{}.json",
            uuid::Uuid::new_v4()
        ))
    }

    fn reset_test_secret_store() {
        test_store().lock().unwrap().clear();
    }

    #[test]
    fn deepgram_key_round_trip_uses_secure_store() {
        reset_test_secret_store();

        save_deepgram_api_key("dg-test-key").unwrap();
        assert!(has_deepgram_api_key());
        assert_eq!(load_deepgram_api_key().unwrap(), "dg-test-key");

        delete_deepgram_api_key().unwrap();
        assert!(!has_deepgram_api_key());
    }

    #[test]
    fn generic_provider_key_round_trip_uses_secure_store() {
        reset_test_secret_store();

        save_provider_api_key("openrouter", "sk-or-test").unwrap();
        assert!(has_provider_api_key("openrouter"));
        assert_eq!(load_provider_api_key("openrouter").unwrap(), "sk-or-test");

        delete_provider_api_key("openrouter").unwrap();
        assert!(!has_provider_api_key("openrouter"));
    }

    #[test]
    fn migration_prefers_db_over_config_and_clears_plaintext_sources() {
        let _guard = crate::auth::test_env_lock().lock().unwrap();
        reset_test_secret_store();

        let db_path = test_db_path();
        let config_path = test_config_path();
        std::env::set_var("NEXTSTOP_CONFIG_PATH_OVERRIDE", &config_path);

        fs::write(
            &config_path,
            r#"{
  "deepgram_api_key": "dg-config-key"
}"#,
        )
        .unwrap();

        let db = Database::from_path(&db_path).unwrap();
        db.set_setting("deepgram_api_key".to_string(), "dg-db-key".to_string())
            .unwrap();

        migrate_legacy_deepgram_api_key(&db).unwrap();

        assert_eq!(load_deepgram_api_key().unwrap(), "dg-db-key");
        assert_eq!(
            load_deepgram_api_key_for_runtime(&db).unwrap(),
            Some("dg-db-key".to_string())
        );
        assert_eq!(
            db.get_setting("deepgram_api_key".to_string()).unwrap(),
            None
        );
        let config_json = fs::read_to_string(&config_path).unwrap();
        assert!(!config_json.contains("deepgram_api_key"));

        std::env::remove_var("NEXTSTOP_CONFIG_PATH_OVERRIDE");
        let _ = fs::remove_file(config_path);
        let _ = fs::remove_file(db_path);
    }

    #[test]
    fn provider_migration_reads_openai_key_from_legacy_config() {
        let _guard = crate::auth::test_env_lock().lock().unwrap();
        reset_test_secret_store();

        let db_path = test_db_path();
        let config_path = test_config_path();
        std::env::set_var("NEXTSTOP_CONFIG_PATH_OVERRIDE", &config_path);

        fs::write(
            &config_path,
            r#"{
  "openai_api_key": "sk-config-openai"
}"#,
        )
        .unwrap();

        let db = Database::from_path(&db_path).unwrap();
        migrate_legacy_provider_api_key("openai", &db).unwrap();

        assert_eq!(load_provider_api_key("openai").unwrap(), "sk-config-openai");
        assert_eq!(
            load_provider_api_key_for_runtime("openai", &db).unwrap(),
            Some("sk-config-openai".to_string())
        );
        let config_json = fs::read_to_string(&config_path).unwrap();
        assert!(!config_json.contains("openai_api_key"));

        std::env::remove_var("NEXTSTOP_CONFIG_PATH_OVERRIDE");
        let _ = fs::remove_file(config_path);
        let _ = fs::remove_file(db_path);
    }
}
