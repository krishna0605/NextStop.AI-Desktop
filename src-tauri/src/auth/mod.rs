/// NextStop AI — OAuth Authentication Module
///
/// Handles Gemini CLI OAuth PKCE flow:
/// - PKCE pair generation
/// - Authorization URL building
/// - Local callback server (Axum)
/// - Token exchange and refresh
/// - Credential storage (keyring)

pub mod constants;
pub mod pkce;
pub mod authorize;
pub mod callback;
pub mod exchange;
pub mod refresh;
pub mod store;
pub mod state;
