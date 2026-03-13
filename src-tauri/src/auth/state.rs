/// NextStop AI — In-Memory Token State
///
/// Holds the current access token and expiry time.
/// Automatically refreshes before expiry.
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

/// In-memory token state (thread-safe)
pub struct TokenState {
    inner: Mutex<TokenInner>,
}

struct TokenInner {
    access_token: Option<String>,
    expiry: Option<SystemTime>,
    refresh_token: Option<String>,
    email: Option<String>,
}

impl TokenState {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(TokenInner {
                access_token: None,
                expiry: None,
                refresh_token: None,
                email: None,
            }),
        }
    }

    /// Set tokens after initial login or refresh
    pub fn set_tokens(
        &self,
        access_token: &str,
        expires_in: u64,
        refresh_token: Option<&str>,
        email: Option<&str>,
    ) {
        let mut inner = self.inner.lock().unwrap();
        inner.access_token = Some(access_token.to_string());
        inner.expiry = Some(SystemTime::now() + Duration::from_secs(expires_in));
        if let Some(rt) = refresh_token {
            inner.refresh_token = Some(rt.to_string());
        }
        if let Some(e) = email {
            inner.email = Some(e.to_string());
        }
    }

    /// Get the current access token (None if expired or not set)
    pub fn get_access_token(&self) -> Option<String> {
        let inner = self.inner.lock().unwrap();
        if let (Some(token), Some(expiry)) = (&inner.access_token, &inner.expiry) {
            // Check if still valid (with 5 min buffer)
            let buffer = Duration::from_secs(300);
            if SystemTime::now() + buffer < *expiry {
                return Some(token.clone());
            }
        }
        None
    }

    /// Get the refresh token
    pub fn get_refresh_token(&self) -> Option<String> {
        self.inner.lock().unwrap().refresh_token.clone()
    }

    /// Get the user email
    pub fn get_email(&self) -> Option<String> {
        self.inner.lock().unwrap().email.clone()
    }

    /// Check if authenticated
    pub fn is_authenticated(&self) -> bool {
        self.inner.lock().unwrap().refresh_token.is_some()
    }

    /// Clear all tokens (logout)
    pub fn clear(&self) {
        let mut inner = self.inner.lock().unwrap();
        inner.access_token = None;
        inner.expiry = None;
        inner.refresh_token = None;
        inner.email = None;
    }

    /// Get a valid access token, refreshing if needed
    pub async fn get_valid_token(&self) -> Result<String, String> {
        // Check if current token is valid
        if let Some(token) = self.get_access_token() {
            return Ok(token);
        }

        // Need to refresh
        let refresh_token = self
            .get_refresh_token()
            .ok_or("No refresh token available — please log in")?;

        let token_resp = super::refresh::refresh_access_token(&refresh_token).await?;

        self.set_tokens(
            &token_resp.access_token,
            token_resp.expires_in,
            None, // refresh token doesn't change on refresh
            None,
        );

        Ok(token_resp.access_token)
    }
}
