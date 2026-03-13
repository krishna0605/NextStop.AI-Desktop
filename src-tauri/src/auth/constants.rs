/// NextStop AI — OAuth Constants
///
/// Gemini CLI OAuth credentials (same as official Gemini CLI).

pub const GEMINI_CLIENT_ID: &str =
    "681255809395-oo8ft2oprdrnp9e3aqf6av3hmdib135j.apps.googleusercontent.com";
pub const GEMINI_CLIENT_SECRET: &str = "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";
pub const GEMINI_SCOPES: &[&str] = &[
    "https://www.googleapis.com/auth/cloud-platform",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
];
pub const GEMINI_AUTH_ENDPOINT: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub const GEMINI_TOKEN_ENDPOINT: &str = "https://oauth2.googleapis.com/token";
pub const GEMINI_REDIRECT_URI: &str = "http://localhost:8085/oauth2callback";
pub const GEMINI_CODE_ASSIST_ENDPOINT: &str = "https://cloudcode-pa.googleapis.com";

pub const CODE_ASSIST_HEADERS: &[(&str, &str)] = &[
    ("X-Goog-Api-Client", "gl-node/22.17.0"),
    (
        "Client-Metadata",
        "ideType=IDE_UNSPECIFIED,platform=PLATFORM_UNSPECIFIED,pluginType=GEMINI",
    ),
];
