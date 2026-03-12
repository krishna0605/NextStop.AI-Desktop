/// NextStop AI — OAuth Callback Server
///
/// Axum HTTP server on localhost:8085 that receives the OAuth callback
/// from Google after user authorizes.

use axum::{Router, extract::Query, response::Html, routing::get};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::sync::oneshot;

/// Callback result
pub struct CallbackResult {
    pub code: String,
    #[allow(dead_code)]
    pub state: String,
}

/// Start the callback server and wait for the auth code
pub async fn wait_for_callback(expected_state: String) -> Result<CallbackResult, String> {
    let (tx, rx) = oneshot::channel::<CallbackResult>();
    let tx = Arc::new(Mutex::new(Some(tx)));

    let tx_clone = tx.clone();
    let expected_state_clone = expected_state.clone();

    let app = Router::new().route(
        "/oauth2callback",
        get(move |Query(params): Query<HashMap<String, String>>| {
            let tx = tx_clone.clone();
            let expected = expected_state_clone.clone();
            async move {
                let code = params.get("code").cloned().unwrap_or_default();
                let state = params.get("state").cloned().unwrap_or_default();

                if state != expected {
                    return Html(
                        "<html><body><h1>❌ Authentication Failed</h1>\
                         <p>State mismatch — possible CSRF attack.</p>\
                         <p>You can close this tab.</p></body></html>"
                        .to_string(),
                    );
                }

                if let Ok(mut guard) = tx.lock() {
                    if let Some(sender) = guard.take() {
                        let _ = sender.send(CallbackResult {
                            code: code.clone(),
                            state,
                        });
                    }
                }

                Html(
                    "<html><body style='font-family:Inter,sans-serif;text-align:center;padding:60px'>\
                     <h1>✅ Authentication Successful!</h1>\
                     <p>NextStop AI is now connected to your Gemini account.</p>\
                     <p style='color:#666'>You can close this tab and return to the app.</p>\
                     </body></html>"
                    .to_string(),
                )
            }
        }),
    );

    // Start server
    let listener = tokio::net::TcpListener::bind("127.0.0.1:8085")
        .await
        .map_err(|e| format!("Failed to bind callback server: {}", e))?;

    eprintln!("[NextStop Auth] Callback server listening on http://127.0.0.1:8085");

    // Run server in a task, stop when we get the callback
    let server_handle = tokio::spawn(async move {
        axum::serve(listener, app).await.ok();
    });

    // Wait for the callback (with timeout)
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(300), // 5 minute timeout
        rx,
    )
    .await
    .map_err(|_| "OAuth timeout — no callback received within 5 minutes".to_string())?
    .map_err(|_| "Callback channel closed".to_string())?;

    // Abort the server
    server_handle.abort();

    eprintln!("[NextStop Auth] Auth code received");
    Ok(result)
}
