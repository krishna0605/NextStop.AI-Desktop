/// NextStop AI — OAuth Constants
///
/// Gemini desktop auth is treated as a public PKCE client.
/// The app may ship a client ID and redirect URI, but it must never ship a client secret.

const DEFAULT_GEMINI_CLIENT_ID: &str =
    "681255809395-oo8ft2oprdrnp9e3aqf6av3hmdib135j.apps.googleusercontent.com";
const DEFAULT_GEMINI_REDIRECT_URI: &str = "http://localhost:8085/oauth2callback";

pub const GEMINI_SCOPES: &[&str] = &[
    "https://www.googleapis.com/auth/cloud-platform",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
];
pub const GEMINI_AUTH_ENDPOINT: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub const GEMINI_TOKEN_ENDPOINT: &str = "https://oauth2.googleapis.com/token";
pub const GEMINI_CODE_ASSIST_ENDPOINT: &str = "https://cloudcode-pa.googleapis.com";

pub const CODE_ASSIST_HEADERS: &[(&str, &str)] = &[
    ("X-Goog-Api-Client", "gl-node/22.17.0"),
    (
        "Client-Metadata",
        "ideType=IDE_UNSPECIFIED,platform=PLATFORM_UNSPECIFIED,pluginType=GEMINI",
    ),
];

fn load_non_secret(keys: &[&str]) -> Option<String> {
    for key in keys {
        if let Ok(value) = std::env::var(key) {
            let trimmed = value.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }

    for key in keys {
        if let Some(value) = crate::engine::oauth::load_from_dotenv_files(key) {
            let trimmed = value.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }

    None
}

pub fn gemini_client_id() -> String {
    load_non_secret(&["NEXTSTOP_GEMINI_CLIENT_ID", "GEMINI_CLIENT_ID"])
        .unwrap_or_else(|| DEFAULT_GEMINI_CLIENT_ID.to_string())
}

pub fn gemini_redirect_uri() -> String {
    load_non_secret(&["NEXTSTOP_GEMINI_REDIRECT_URI", "GEMINI_REDIRECT_URI"])
        .unwrap_or_else(|| DEFAULT_GEMINI_REDIRECT_URI.to_string())
}

pub fn validate_gemini_oauth_configuration() -> Result<(), String> {
    let client_id = gemini_client_id();
    if client_id.trim().is_empty() {
        return Err(
            "Gemini sign-in is unavailable in this build. Contact support or use Local mode."
                .to_string(),
        );
    }

    let redirect_uri = gemini_redirect_uri();
    if redirect_uri.trim().is_empty()
        || !(redirect_uri.starts_with("http://localhost")
            || redirect_uri.starts_with("http://127.0.0.1"))
    {
        return Err(
            "Gemini sign-in is unavailable in this build. Contact support or use Local mode."
                .to_string(),
        );
    }

    Ok(())
}

pub fn summarize_gemini_oauth_error(body: &str) -> &'static str {
    let body = body.to_ascii_lowercase();

    if body.contains("invalid_grant") {
        "invalid_grant"
    } else if body.contains("invalid_client") {
        "invalid_client"
    } else if body.contains("invalid_request") {
        "invalid_request"
    } else if body.contains("unauthorized_client") {
        "unauthorized_client"
    } else if body.contains("access_denied") {
        "access_denied"
    } else if body.contains("temporarily_unavailable") {
        "temporarily_unavailable"
    } else if body.contains("unsupported_grant_type") {
        "unsupported_grant_type"
    } else {
        "provider_error"
    }
}

#[cfg(test)]
mod tests {
    use super::{gemini_client_id, gemini_redirect_uri, summarize_gemini_oauth_error};
    use std::fs;
    use std::path::PathBuf;

    fn clear_gemini_env() {
        std::env::remove_var("NEXTSTOP_GEMINI_CLIENT_ID");
        std::env::remove_var("GEMINI_CLIENT_ID");
        std::env::remove_var("NEXTSTOP_GEMINI_REDIRECT_URI");
        std::env::remove_var("GEMINI_REDIRECT_URI");
    }

    fn create_temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "nextstop-gemini-auth-tests-{}-{}-{}",
            name,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn gemini_config_prefers_environment_values() {
        let _guard = crate::auth::test_env_lock().lock().unwrap();
        clear_gemini_env();

        std::env::set_var(
            "NEXTSTOP_GEMINI_CLIENT_ID",
            "env-client-id.apps.googleusercontent.com",
        );
        std::env::set_var(
            "NEXTSTOP_GEMINI_REDIRECT_URI",
            "http://127.0.0.1:8085/oauth2callback",
        );

        assert_eq!(
            gemini_client_id(),
            "env-client-id.apps.googleusercontent.com"
        );
        assert_eq!(
            gemini_redirect_uri(),
            "http://127.0.0.1:8085/oauth2callback"
        );

        clear_gemini_env();
    }

    #[test]
    fn gemini_config_falls_back_to_dotenv_files() {
        let _guard = crate::auth::test_env_lock().lock().unwrap();
        clear_gemini_env();

        let original_dir = std::env::current_dir().unwrap();
        let test_dir = create_temp_dir("dotenv");
        fs::write(
            test_dir.join(".env.local"),
            "NEXTSTOP_GEMINI_CLIENT_ID=dotenv-client-id.apps.googleusercontent.com\nNEXTSTOP_GEMINI_REDIRECT_URI=http://localhost:8090/oauth2callback\n",
        )
        .unwrap();
        std::env::set_current_dir(&test_dir).unwrap();

        assert_eq!(
            gemini_client_id(),
            "dotenv-client-id.apps.googleusercontent.com"
        );
        assert_eq!(
            gemini_redirect_uri(),
            "http://localhost:8090/oauth2callback"
        );

        std::env::set_current_dir(original_dir).unwrap();
        let _ = fs::remove_dir_all(test_dir);
        clear_gemini_env();
    }

    #[test]
    fn gemini_error_summary_is_sanitized() {
        assert_eq!(
            summarize_gemini_oauth_error(r#"{"error":"invalid_grant"}"#),
            "invalid_grant"
        );
        assert_eq!(
            summarize_gemini_oauth_error("some unexpected upstream payload"),
            "provider_error"
        );
    }
}
