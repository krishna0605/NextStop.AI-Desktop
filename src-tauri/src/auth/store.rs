/// NextStop AI — Credential Store (Windows Credential Manager)
///
/// Stores and retrieves the refresh token from the OS credential store.

use keyring::Entry;

const SERVICE_NAME: &str = "nextstop-ai";
const REFRESH_KEY: &str = "refresh_token";
const EMAIL_KEY: &str = "user_email";

/// Save refresh token to the credential store
pub fn save_refresh_token(token: &str) -> Result<(), String> {
    let entry = Entry::new(SERVICE_NAME, REFRESH_KEY)
        .map_err(|e| format!("Keyring error: {}", e))?;
    entry.set_password(token)
        .map_err(|e| format!("Failed to save refresh token: {}", e))?;
    Ok(())
}

/// Load refresh token from the credential store
pub fn load_refresh_token() -> Result<String, String> {
    let entry = Entry::new(SERVICE_NAME, REFRESH_KEY)
        .map_err(|e| format!("Keyring error: {}", e))?;
    entry.get_password()
        .map_err(|e| format!("No saved refresh token: {}", e))
}

/// Delete refresh token from the credential store
pub fn delete_refresh_token() -> Result<(), String> {
    let entry = Entry::new(SERVICE_NAME, REFRESH_KEY)
        .map_err(|e| format!("Keyring error: {}", e))?;
    entry.delete_credential()
        .map_err(|e| format!("Failed to delete refresh token: {}", e))?;
    Ok(())
}

/// Save user email
pub fn save_email(email: &str) -> Result<(), String> {
    let entry = Entry::new(SERVICE_NAME, EMAIL_KEY)
        .map_err(|e| format!("Keyring error: {}", e))?;
    entry.set_password(email)
        .map_err(|e| format!("Failed to save email: {}", e))?;
    Ok(())
}

/// Load user email
pub fn load_email() -> Result<String, String> {
    let entry = Entry::new(SERVICE_NAME, EMAIL_KEY)
        .map_err(|e| format!("Keyring error: {}", e))?;
    entry.get_password()
        .map_err(|e| format!("No saved email: {}", e))
}

/// Check if credentials exist
pub fn has_credentials() -> bool {
    load_refresh_token().is_ok()
}
