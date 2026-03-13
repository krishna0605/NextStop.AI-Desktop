/// NextStop AI — OAuth Authorization URL Builder
use super::constants;

/// Build the Google OAuth authorization URL
pub fn build_auth_url(code_challenge: &str, state: &str) -> String {
    let scopes = constants::GEMINI_SCOPES.join(" ");

    format!(
        "{}?client_id={}&response_type=code&redirect_uri={}&scope={}&code_challenge={}&code_challenge_method=S256&state={}&access_type=offline&prompt=consent",
        constants::GEMINI_AUTH_ENDPOINT,
        constants::GEMINI_CLIENT_ID,
        urlencoding_encode(constants::GEMINI_REDIRECT_URI),
        urlencoding_encode(&scopes),
        code_challenge,
        state,
    )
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
