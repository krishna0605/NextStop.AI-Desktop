/// NextStop AI — OAuth Authorization URL Builder
use super::constants;

/// Build the Google OAuth authorization URL
pub fn build_auth_url(code_challenge: &str, state: &str) -> Result<String, String> {
    constants::validate_gemini_oauth_configuration()?;
    let scopes = constants::GEMINI_SCOPES.join(" ");
    let client_id = constants::gemini_client_id();
    let redirect_uri = constants::gemini_redirect_uri();

    Ok(format!(
        "{}?client_id={}&response_type=code&redirect_uri={}&scope={}&code_challenge={}&code_challenge_method=S256&state={}&access_type=offline&prompt=consent",
        constants::GEMINI_AUTH_ENDPOINT,
        client_id,
        urlencoding_encode(&redirect_uri),
        urlencoding_encode(&scopes),
        code_challenge,
        state,
    ))
}

/// Open the authorization URL in the default browser
pub fn open_in_browser(url: &str) -> Result<(), String> {
    open::that(url).map_err(|e| format!("Failed to open browser: {}", e))
}

/// Simple URL encoding (avoid extra crate)
fn urlencoding_encode(s: &str) -> String {
    s.replace(' ', "%20")
        .replace(':', "%3A")
        .replace('/', "%2F")
        .replace('?', "%3F")
        .replace('&', "%26")
        .replace('=', "%3D")
        .replace('@', "%40")
}

#[cfg(test)]
mod tests {
    use super::build_auth_url;

    #[test]
    fn auth_url_contains_pkce_and_never_contains_client_secret() {
        let _guard = crate::auth::test_env_lock().lock().unwrap();

        std::env::set_var(
            "NEXTSTOP_GEMINI_CLIENT_ID",
            "pkce-client-id.apps.googleusercontent.com",
        );
        std::env::set_var(
            "NEXTSTOP_GEMINI_REDIRECT_URI",
            "http://127.0.0.1:8085/oauth2callback",
        );

        let url = build_auth_url("challenge", "state-123").unwrap();

        assert!(url.contains("client_id=pkce-client-id.apps.googleusercontent.com"));
        assert!(url.contains("code_challenge=challenge"));
        assert!(url.contains("code_challenge_method=S256"));
        assert!(url.contains("state=state-123"));
        assert!(!url.contains("client_secret"));

        std::env::remove_var("NEXTSTOP_GEMINI_CLIENT_ID");
        std::env::remove_var("NEXTSTOP_GEMINI_REDIRECT_URI");
    }
}
