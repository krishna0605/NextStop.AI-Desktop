/// NextStop AI — PKCE (Proof Key for Code Exchange)
///
/// Generates a PKCE code_verifier and code_challenge
/// for the OAuth 2.0 authorization flow.

use sha2::{Sha256, Digest};
use rand::Rng;
use base64::Engine;

/// PKCE pair
pub struct PkcePair {
    pub code_verifier: String,
    pub code_challenge: String,
}

/// Generate a PKCE pair
pub fn generate() -> PkcePair {
    // Generate a random 43-128 character code_verifier
    let mut rng = rand::thread_rng();
    let verifier_bytes: Vec<u8> = (0..64).map(|_| rng.gen::<u8>()).collect();
    let code_verifier = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(&verifier_bytes);

    // code_challenge = BASE64URL(SHA256(code_verifier))
    let mut hasher = Sha256::new();
    hasher.update(code_verifier.as_bytes());
    let hash = hasher.finalize();
    let code_challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(hash);

    PkcePair {
        code_verifier,
        code_challenge,
    }
}

/// Generate a random state parameter for CSRF protection
pub fn generate_state() -> String {
    let mut rng = rand::thread_rng();
    let bytes: Vec<u8> = (0..32).map(|_| rng.gen::<u8>()).collect();
    hex::encode_upper(&bytes).to_lowercase()
}

/// Simple hex encoding (avoid pulling in hex crate)
mod hex {
    pub fn encode_upper(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{:02x}", b)).collect()
    }
}
