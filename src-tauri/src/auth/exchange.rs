use super::constants;
/// NextStop AI — OAuth Token Exchange
///
/// Exchanges the auth code for access + refresh tokens.
use reqwest::Client;
use serde::Deserialize;

/// Token response from Google
#[derive(Debug, Deserialize)]
pub struct TokenResponse {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: u64,
    #[allow(dead_code)]
    pub token_type: String,
    #[allow(dead_code)]
    pub scope: Option<String>,
}

/// Exchange authorization code for tokens
pub async fn exchange_code(code: &str, code_verifier: &str) -> Result<TokenResponse, String> {
    let client = Client::new();

    let params = [
        ("code", code),
        ("client_id", constants::GEMINI_CLIENT_ID),
        ("client_secret", constants::GEMINI_CLIENT_SECRET),
        ("redirect_uri", constants::GEMINI_REDIRECT_URI),
        ("grant_type", "authorization_code"),
        ("code_verifier", code_verifier),
    ];

    let resp = client
        .post(constants::GEMINI_TOKEN_ENDPOINT)
        .form(&params)
        .send()
        .await
        .map_err(|e| format!("Token exchange request failed: {}", e))?;

    if !resp.status().is_success() {
        let error_body = resp.text().await.unwrap_or_default();
        return Err(format!("Token exchange failed: {}", error_body));
    }

    let token_resp: TokenResponse = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse token response: {}", e))?;

    eprintln!(
        "[NextStop Auth] Token exchange successful (expires in {}s)",
        token_resp.expires_in
    );
    Ok(token_resp)
}
