# Desktop Secret Storage Policy

## Purpose

This document defines how `NextStop.AI-Desktop` classifies secrets and where each class is allowed to live on user devices and in release infrastructure.

The immediate goal is to close the production-readiness audit finding that identified a hard-coded Gemini OAuth client secret in desktop source. This policy makes the expected boundary explicit so that future auth and provider work does not reintroduce shipped secrets.

## Secret Taxonomy

### 1. Public OAuth client metadata

These values identify the desktop app to an upstream provider but are not treated as confidential secrets.

- Gemini OAuth client ID
- Gemini OAuth redirect URI
- Google integration client ID
- Notion redirect URI

Allowed locations:

- checked-in source when intentionally stable
- non-secret environment variables
- local `.env` or `.env.local` for development
- release configuration and deployment notes

Forbidden locations:

- secure secret stores used for confidential credentials only
- renderer UI fields that imply end-user editing of production-owned values

### 2. Confidential provider secrets

These values must never ship in the desktop binary or live in repo-tracked source.

- Gemini OAuth client secret
- production OpenAI keys
- production Deepgram keys
- provider webhook secrets
- production Notion client secret when used as a confidential web-server credential

Allowed locations:

- server-side secret manager
- CI/CD secret store
- workstation-local untracked environment files when strictly needed for development

Forbidden locations:

- repo-tracked source
- repo-tracked config files
- renderer state
- SQLite settings tables
- user-facing settings forms
- logs and diagnostics output

## Gemini OAuth Classification

Gemini desktop OAuth is treated as a **public native PKCE client**.

That means:

- `client_id` is non-secret
- `redirect_uri` is non-secret
- `client_secret` is prohibited in desktop source, desktop env conventions, desktop config, desktop DB settings, and desktop UI

The desktop flow must use:

1. browser redirect
2. PKCE verifier/challenge
3. loopback callback
4. code exchange with `client_id + redirect_uri + code_verifier`

The desktop flow must not depend on a shipped Gemini client secret. If the upstream OAuth client configuration rejects the PKCE-native flow, the provider configuration must be corrected before release.

## Deepgram API Key Classification

Deepgram is currently a user-managed BYO transcription provider on desktop, but its API key is still treated as a confidential secret.

That means:

- no default Deepgram key may ship in the desktop binary
- no new Deepgram key may be written to repo-tracked config
- no new Deepgram key may be written to SQLite settings
- the active Deepgram key must be stored in the OS secure credential store
- legacy plaintext config or DB copies may exist only as temporary migration inputs during upgrade

The current allowed desktop flow is:

1. user enters or rotates a Deepgram key in Settings
2. desktop saves that key to OS-secure storage
3. runtime transcription loads the key from secure storage
4. any legacy plaintext copies are removed after migration succeeds

## Token Storage Rules

Desktop tokens are classified separately from provider secrets.

- long-lived refresh tokens: OS-secure credential store only
- short-lived access tokens: in-memory by default, or tightly scoped local cache when necessary for current runtime behavior
- token duplication across keyring, DB, and config: discouraged and subject to removal during hardening

Google refresh tokens follow the same rule:

- durable Google refresh tokens: OS-secure credential store only
- plaintext SQLite fallback for Google refresh tokens: prohibited
- short-lived Google access tokens may remain cached locally for the active session, but they do not replace durable secure refresh-token storage

The Gemini secret-removal change does not redesign all token storage in this repo. It only establishes that Gemini OAuth credentials themselves are not confidential values stored on device beyond user tokens.

## Logging and Diagnostics

Logs must never include:

- auth codes
- refresh tokens
- access tokens
- full callback query strings containing token-like values
- provider secrets

Allowed diagnostic output:

- auth phase
- success/failure
- HTTP status
- sanitized provider error category such as `invalid_grant` or `provider_error`

## Release Checklist

Before a release candidate is approved:

- verify no Gemini OAuth client secret symbol remains in `src-tauri/src`
- verify no Gemini secret literal remains in `src-tauri/src`
- verify release docs mention only `NEXTSTOP_GEMINI_CLIENT_ID` and optional `NEXTSTOP_GEMINI_REDIRECT_URI`
- verify packaged builds do not embed retired Gemini secret material

## Scope Notes

This policy now covers the Gemini hard-coded secret issue, the Deepgram default-key/plaintext-storage hardening path, the broader BYO provider-key migration, the Google refresh-token fallback removal, and baseline desktop CSP hardening. Separate follow-up work is still required for:

- tightening `style-src` further by removing remaining inline-style dependencies
- broader desktop content-protection hardening

## BYO Provider API Keys

User-managed provider keys such as OpenRouter, Anthropic, Gemini API, Groq, Mistral, Perplexity, legacy local OpenAI keys, and Deepgram are confidential secrets when entered on the device.

That means:

- new provider keys must be stored in the OS secure credential store only
- provider keys must not be written to SQLite settings or config JSON
- older plaintext provider keys may exist only as migration inputs during upgrade
- renderer settings screens may show configured/not configured state, but must not read raw stored keys back into UI state

## Desktop CSP Rules

The desktop renderer must always ship with an explicit Tauri Content Security Policy.

Required baseline:

- packaged builds must define `app.security.csp`
- development builds must define `app.security.devCsp`
- `dangerousDisableAssetCspModification` must remain at the safe default so Tauri can inject its asset hashes and nonces
- remote script origins, wildcard sources, and remote frames are prohibited unless separately justified and reviewed

Current allowed renderer sources:

- bundled app content from `self`
- Tauri asset/custom protocol sources needed for packaged desktop rendering
- Tauri IPC via `ipc:` and `http://ipc.localhost`
- local Vite dev server sources only in `devCsp`
- inline styles only as a temporary compatibility exception

Current prohibited renderer behavior:

- `csp: null`
- remote CDN script loading
- `frame-src` to third-party origins
- broad `connect-src *` style policy expansion

Any change that adds a new renderer-side network, image, font, or media source must update both `csp` and `devCsp` intentionally and include a smoke check that confirms the main window and `capture-lab` route still boot without CSP violations.
