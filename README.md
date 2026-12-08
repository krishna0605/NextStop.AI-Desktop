# NextStop AI Desktop

Desktop meeting capture and review client built with Tauri, React, TypeScript, and Rust.

## Gemini OAuth Configuration

Gemini desktop auth is configured as a public PKCE client.

- `NEXTSTOP_GEMINI_CLIENT_ID`
- `NEXTSTOP_GEMINI_REDIRECT_URI` (optional if the default loopback callback is used)

Do not create, request, or paste a Gemini OAuth client secret into the desktop app. The desktop binary must not ship confidential Gemini OAuth material.

## Deepgram Key Storage

Deepgram remains a BYO transcription provider for now, but the desktop app must not ship a default Deepgram key or store new Deepgram keys in local config files.

- Deepgram API keys are entered from the desktop Settings screen.
- The key is stored in the OS secure credential store on the current device.
- The app will migrate older plaintext Deepgram keys out of legacy config or DB settings during startup when possible.

## BYO Provider Key Storage

Any remaining user-managed provider API keys are treated as confidential desktop secrets.

- BYO provider keys are stored in the OS secure credential store on the current device.
- The desktop app migrates older plaintext provider keys out of legacy SQLite settings or config JSON during startup when possible.
- Stored provider keys are never read back into the desktop renderer after save.

## Google Token Storage

Google Calendar long-lived tokens are also treated as confidential desktop secrets.

- Google refresh tokens are stored only in the OS secure credential store.
- The desktop app no longer keeps a plaintext SQLite backup refresh token.
- If secure refresh-token storage is unavailable, the current Google access token can still work temporarily, but the user must reconnect Google before that session expires.

## Desktop CSP

The Tauri desktop shell now ships with an explicit Content Security Policy for both packaged builds and `tauri dev`.

- Production CSP allows bundled app assets, Tauri IPC, and tightly scoped local asset/media sources only.
- Development CSP additionally allows `http://localhost:1420` and `ws://localhost:1420` for the local Vite dev server and HMR.
- Inline styles are still temporarily allowed because the current React UI still uses some inline `style={{...}}` props.
- Any new renderer-side network dependency or asset protocol requirement must be added to both `csp` and `devCsp` intentionally, with a smoke test.

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)
