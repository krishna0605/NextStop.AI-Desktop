use super::constants;
use super::exchange::TokenResponse;
/// NextStop AI — Token Refresh
///
/// Automatically refreshes the access token before it expires.
use reqwest::Client;

/// Refresh the access token using the refresh token
pub async fn refresh_access_token(refresh_token: &str) -> Result<TokenResponse, String> {
    constants::validate_gemini_oauth_configuration()?;
    let client = Client::new();
    let params = refresh_form_values(refresh_token)?;

    let resp = client
        .post(constants::GEMINI_TOKEN_ENDPOINT)
        .form(&params)
        .send()
        .await
        .map_err(|e| format!("Token refresh request failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let error_body = resp.text().await.unwrap_or_default();
        let summary = constants::summarize_gemini_oauth_error(&error_body);

        eprintln!(
            "[NextStop Auth] Token refresh failed (status {} summary {})",
            status, summary
        );

        // Check for invalid_grant (token revoked)
        if summary == "invalid_grant" {
            return Err("Gemini session expired. Please re-authenticate.".to_string());
        }

        return Err(format!(
            "Gemini sign-in is unavailable in this build. Contact support or use Local mode. (refresh/{summary})"
        ));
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

fn refresh_form_values(refresh_token: &str) -> Result<Vec<(String, String)>, String> {
    constants::validate_gemini_oauth_configuration()?;

    Ok(vec![
        ("grant_type".to_string(), "refresh_token".to_string()),
        ("refresh_token".to_string(), refresh_token.to_string()),
        ("client_id".to_string(), constants::gemini_client_id()),
    ])
}

#[cfg(test)]
mod tests {
    use super::refresh_form_values;

    #[test]
    fn refresh_params_exclude_client_secret() {
        let _guard = crate::auth::test_env_lock().lock().unwrap();

        std::env::set_var(
            "NEXTSTOP_GEMINI_CLIENT_ID",
            "refresh-client-id.apps.googleusercontent.com",
        );

        let params = refresh_form_values("refresh-token").unwrap();
        assert!(params.iter().any(|(key, value)| key == "client_id"
            && value == "refresh-client-id.apps.googleusercontent.com"));
        assert!(params
            .iter()
            .any(|(key, value)| key == "refresh_token" && value == "refresh-token"));
        assert!(!params.iter().any(|(key, _)| key == "client_secret"));

        std::env::remove_var("NEXTSTOP_GEMINI_CLIENT_ID");
    }
}
