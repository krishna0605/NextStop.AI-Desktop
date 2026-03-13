use super::constants;
use super::exchange::TokenResponse;
/// NextStop AI — Token Refresh
///
/// Automatically refreshes the access token before it expires.
use reqwest::Client;

/// Refresh the access token using the refresh token
pub async fn refresh_access_token(refresh_token: &str) -> Result<TokenResponse, String> {
    let client = Client::new();

    let params = [
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh_token),
        ("client_id", constants::GEMINI_CLIENT_ID),
        ("client_secret", constants::GEMINI_CLIENT_SECRET),
    ];

    let resp = client
        .post(constants::GEMINI_TOKEN_ENDPOINT)
        .form(&params)
        .send()
        .await
        .map_err(|e| format!("Token refresh request failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let error_body = resp.text().await.unwrap_or_default();

        // Check for invalid_grant (token revoked)
        if error_body.contains("invalid_grant") {
            return Err(
                "invalid_grant: Token has been revoked. Please re-authenticate.".to_string(),
            );
        }

        return Err(format!("Token refresh failed ({}): {}", status, error_body));
    }

    let token_resp: TokenResponse = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse refresh response: {}", e))?;

    eprintln!(
        "[NextStop Auth] Token refreshed (expires in {}s)",
        token_resp.expires_in
    );
    Ok(token_resp)
}
