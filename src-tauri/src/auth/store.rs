/// NextStop AI — Credential Store (Windows Credential Manager)
///
/// Stores and retrieves the refresh token from the OS credential store.
use keyring::Entry;

const SERVICE_NAME: &str = "nextstop-ai";
const REFRESH_KEY: &str = "refresh_token";
const EMAIL_KEY: &str = "user_email";

fn entry(key: &str) -> Result<Entry, String> {
    Entry::new(SERVICE_NAME, key).map_err(|e| format!("Keyring error: {}", e))
}

pub fn save_secret(key: &str, value: &str) -> Result<(), String> {
    let entry = entry(key)?;
    entry
        .set_password(value)
        .map_err(|e| format!("Failed to save {key}: {e}"))
}

pub fn load_secret(key: &str) -> Result<String, String> {
    let entry = entry(key)?;
    entry
        .get_password()
        .map_err(|e| format!("No saved {key}: {e}"))
}

pub fn delete_secret(key: &str) -> Result<(), String> {
    let entry = entry(key)?;
    entry
        .delete_credential()
        .map_err(|e| format!("Failed to delete {key}: {e}"))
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
