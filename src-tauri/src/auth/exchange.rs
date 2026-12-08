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
    constants::validate_gemini_oauth_configuration()?;
    let client = Client::new();
    let params = exchange_form_values(code, code_verifier)?;

    let resp = client
        .post(constants::GEMINI_TOKEN_ENDPOINT)
        .form(&params)
        .send()
        .await
        .map_err(|e| format!("Token exchange request failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let error_body = resp.text().await.unwrap_or_default();
        let summary = constants::summarize_gemini_oauth_error(&error_body);
        eprintln!(
            "[NextStop Auth] Token exchange failed (status {} summary {})",
            status, summary
        );
        return Err(format!(
            "Gemini sign-in is unavailable in this build. Contact support or use Local mode. (exchange/{summary})"
        ));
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

fn exchange_form_values(code: &str, code_verifier: &str) -> Result<Vec<(String, String)>, String> {
    constants::validate_gemini_oauth_configuration()?;

    Ok(vec![
        ("code".to_string(), code.to_string()),
        ("client_id".to_string(), constants::gemini_client_id()),
        ("redirect_uri".to_string(), constants::gemini_redirect_uri()),
        ("grant_type".to_string(), "authorization_code".to_string()),
        ("code_verifier".to_string(), code_verifier.to_string()),
    ])
}

#[cfg(test)]
mod tests {
    use super::exchange_form_values;

    #[test]
    fn exchange_params_exclude_client_secret() {
        let _guard = crate::auth::test_env_lock().lock().unwrap();

        std::env::set_var(
            "NEXTSTOP_GEMINI_CLIENT_ID",
            "exchange-client-id.apps.googleusercontent.com",
        );
        std::env::set_var(
            "NEXTSTOP_GEMINI_REDIRECT_URI",
            "http://localhost:8085/oauth2callback",
        );

        let params = exchange_form_values("auth-code", "pkce-verifier").unwrap();
        assert!(params.iter().any(|(key, value)| key == "client_id"
            && value == "exchange-client-id.apps.googleusercontent.com"));
        assert!(params
            .iter()
            .any(|(key, value)| key == "redirect_uri"
                && value == "http://localhost:8085/oauth2callback"));
        assert!(params
            .iter()
            .any(|(key, value)| key == "code_verifier" && value == "pkce-verifier"));
        assert!(!params.iter().any(|(key, _)| key == "client_secret"));

        std::env::remove_var("NEXTSTOP_GEMINI_CLIENT_ID");
        std::env::remove_var("NEXTSTOP_GEMINI_REDIRECT_URI");
    }
}
