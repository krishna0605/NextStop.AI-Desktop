# NextStop AI Audio + Speaker Attribution Pipeline Implementation Plan

Date: 2026-03-13

Status: Proposed implementation plan with approved product direction: solid engineering over perfect speaker identity

Audience: Product, desktop app engineering, transcription pipeline engineering

## Objective

Design and implement a local-first meeting audio pipeline that:

- starts from the `Meeting Session` page
- creates a single local meeting session before capture begins
- captures the session owner audio from the local microphone
- captures the rest of the meeting audio from system output / loopback
- transcribes all speech
- assigns speech consistently to stable participant labels such as `Person 1`, `Person 2`, `Person 3`
- reuses the same participant label when the same person speaks again later in the meeting
- stores all raw and processed meeting data locally in SQLite first
- supports future participant renaming
- prepares for a future `Start Google Meet` entry point from the same session page

---

## Approved Architecture Direction

This project should officially follow the `solid engineering` path.

That means the production commitment is:

- local-first session reliability
- strong transcript capture
- stable participant attribution good enough for live UI and post-meeting review
- conservative handling of low-confidence cases
- strong extraction of important items such as action items, deadlines, decisions, risks, and follow-ups

This project is not committing V1 to:

- mathematically perfect speaker identity
- guaranteed isolated raw audio tracks for every remote participant from mixed loopback

The practical product promise for V1 is:

- important meeting content is captured reliably
- repeated remote speakers are usually assigned to the same participant label
- summaries and action items still work even when speaker identity confidence is not perfect

---

## What Solid Engineering Means In Production

For this app, `solid engineering` should mean:

- every meeting starts under one local `meeting_id`
- all transcript and insights are stored locally under that meeting
- the owner microphone is always handled as a dedicated source
- remote speakers are attributed conservatively
- low-confidence speaker attribution never silently becomes a fake high-confidence identity
- important transcript content is never blocked just because identity confidence is imperfect

Example production behavior:

- If a manager says: `Krishna, you have to finish this by EOD`
- the transcript should capture that sentence
- the action extraction layer should still create:
  - a deadline
  - an action item
  - an important instruction
- even if the speaker is only known as `Person 3`

This is the key product principle:

- `content extraction must be stronger than speaker perfection`

---

## Executive Summary

The current desktop architecture can already separate two coarse sources:

- `owner / local user` audio from the microphone
- `remote / meeting output` audio from WASAPI loopback

This is useful, but it is not enough for true multi-person attribution.

Important technical reality:

- Once remote participants are mixed together in system output, there is no guaranteed way to recover clean isolated per-person audio tracks unless the meeting provider exposes separate tracks or the app captures them before the final mix.
- Therefore, for the current desktop-first architecture, the practical next step is not literal per-person audio extraction.
- The practical next step is `speaker diarization + speaker embedding + clustering + persistent label mapping`.

Approved product choice:

- ship the application using the solid-engineering approach
- prioritize reliable transcript capture, meeting intelligence, and stable-enough participant attribution
- treat perfect remote speaker identity as a future accuracy upgrade, not a launch blocker

That means the system should:

1. Keep the owner microphone as a dedicated source.
2. Treat loopback audio as a mixed remote stream.
3. Segment the remote stream into speaker turns.
4. Compute a stable speaker fingerprint for each turn.
5. Match the fingerprint to an existing speaker cluster for this meeting.
6. Assign a stable participant label such as `Person 2`.
7. Reuse that label again when the same speaker talks later.

This gives the product behavior the user wants even when the OS only exposes a mixed remote stream.

---

## Current State In This Codebase

### What already exists

- The app already starts a local meeting row in SQLite before audio processing.
- The audio pipeline already captures:
  - microphone input
  - WASAPI loopback output
- The pipeline already stores meeting-linked transcript chunks in SQLite.
- The UI already has a `Meeting Session` flow and local `meeting_id` ownership.

### Current audio architecture

Current modules involved:

- `src-tauri/src/audio/mod.rs`
- `src-tauri/src/audio/capture.rs`
- `src-tauri/src/audio/wasapi_loopback.rs`
- `src-tauri/src/audio/disk_writer.rs`
- `src-tauri/src/api/deepgram.rs`
- `src-tauri/src/db.rs`
- `src-tauri/src/local/diarization.rs`

### Current behavior

- Mic audio is treated as the session owner channel.
- Loopback audio is treated as the remote meeting channel.
- Stereo interleaving is already used for disk writing and Deepgram streaming.
- Deepgram is currently configured to emit coarse labels like `You` and `Others`.
- Local diarization support exists only as a stub with `You` and `Interviewer` semantics.

### Current limitation

The current system can answer:

- is this the owner microphone or not?

It cannot yet answer:

- which remote participant is currently speaking?
- is this the same remote participant who spoke 10 minutes ago?

That gap is the core problem this plan addresses.

---

## Product Requirements

The target user-facing behavior is:

- Start the meeting session inside NextStop AI.
- Capture all meeting audio under one local `meeting_id`.
- Show participants as `Person 1`, `Person 2`, `Person 3`, and so on.
- If `Person 5` speaks again later, the system should still mark that speech as `Person 5`.
- The user can later rename participants without breaking transcript ownership.
- The entire pipeline should store locally first.
- A future `Start Google Meet` button should feed into the same session model.

Non-goals for the first version:

- perfect speaker naming from day one
- cloud-first storage
- guaranteed separate raw audio tracks for each remote participant
- cross-meeting identity persistence for unknown speakers

---

## Key Technical Constraint

### The core truth

If five remote people are speaking inside a meeting app and the desktop app only receives one final mixed loopback stream, then:

- the app can identify speaker turns probabilistically
- the app can cluster those turns into stable remote participants
- the app cannot recover true isolated raw audio tracks for each person with full certainty from the final mix alone

So the system must be designed around:

- `speaker attribution`, not just `audio source separation`

This is the right abstraction for the product goal anyway, because the user experience wants stable participant labels in transcript and insights, not necessarily raw isolated WAV files per participant.

---

## Recommended Target Architecture

### High-level design

Use a hybrid local-first pipeline:

- `Channel A`: owner microphone
- `Channel B`: remote mixed meeting audio from loopback
- local transcription
- remote diarization and speaker clustering
- stable participant assignment
- SQLite persistence

```mermaid
flowchart LR
  A["Meeting Session Page"] --> B["create_meeting(meeting_id)"]
  B --> C["SQLite meetings row"]
  C --> D["Start local audio pipeline"]

  D --> E["Mic capture"]
  D --> F["Loopback capture"]

  E --> G["Owner speech path"]
  F --> H["Remote mixed speech path"]

  G --> I["Owner transcription"]
  H --> J["VAD + segmentation"]
  J --> K["Remote transcription"]
  J --> L["Speaker embeddings"]
  L --> M["Speaker clustering + match"]

  I --> N["participant_id = owner"]
  M --> O["participant_id = remote speaker cluster"]

  N --> P["Transcript chunks"]
  O --> P
  P --> Q["Highlights / summaries / action items"]
  P --> R["Live transcript UI"]
  Q --> S["Review / History / Export"]
```

---

## End-to-End Session Flow

```mermaid
sequenceDiagram
  participant UI as Meeting Session UI
  participant CMD as Tauri Commands
  participant PIPE as Audio Pipeline
  participant DIA as Diarization Engine
  participant DB as Local SQLite

  UI->>CMD: Start Meeting
  CMD->>DB: Insert meeting row
  DB-->>CMD: meeting_id created
  CMD->>PIPE: Start mic + loopback capture

  PIPE->>PIPE: Buffer mic audio
  PIPE->>PIPE: Buffer loopback audio

  PIPE->>DIA: Send remote loopback segments
  DIA->>DIA: Detect turns
  DIA->>DIA: Build speaker embeddings
  DIA->>DIA: Match or create speaker cluster

  PIPE->>DB: Save transcript chunk + participant_id
  DIA->>DB: Save speaker cluster mapping
  DB-->>UI: Live transcript update with Person N

  UI->>CMD: End Meeting
  CMD->>DB: Mark meeting completed
  DB-->>UI: Review-ready state
```

---

## Target Data Model

### Existing tables that continue to matter

- `meetings`
- `transcript_chunks`
- `action_items`
- `highlights`
- `meeting_summaries`
- `settings`

### New tables recommended

#### `meeting_participants`

Stores stable participant identities for one meeting.

Suggested columns:

- `id TEXT PRIMARY KEY`
- `meeting_id TEXT NOT NULL`
- `participant_index INTEGER NOT NULL`
- `default_label TEXT NOT NULL`
- `display_name TEXT NULL`
- `source_type TEXT NOT NULL`
- `is_owner INTEGER NOT NULL DEFAULT 0`
- `created_at DATETIME NOT NULL`
- `updated_at DATETIME NOT NULL`

Meaning:

- `default_label` = `Person 1`
- `display_name` = optional later rename such as `Sarah`
- `source_type` = `owner_mic` or `remote_diarized`

#### `speaker_clusters`

Stores remote speaker cluster state for a meeting.

Suggested columns:

- `id TEXT PRIMARY KEY`
- `meeting_id TEXT NOT NULL`
- `participant_id TEXT NOT NULL`
- `cluster_key TEXT NOT NULL`
- `embedding_centroid TEXT NOT NULL`
- `sample_count INTEGER NOT NULL`
- `confidence REAL NOT NULL`
- `created_at DATETIME NOT NULL`
- `updated_at DATETIME NOT NULL`

Meaning:

- one row per diarized speaker identity cluster inside a meeting
- cluster centroid updated over time as more speech is seen

#### `transcript_chunks`

Extend current rows with richer speaker attribution fields.

Recommended new columns:

- `participant_id TEXT NULL`
- `speaker_origin TEXT NOT NULL`
- `diarization_confidence REAL NULL`
- `segment_group_id TEXT NULL`

Meaning:

- `speaker_origin` values:
  - `owner_mic`
  - `remote_diarized`
  - `unknown`

---

## Participant Identity Model

### Stable naming strategy

The UI should never depend directly on raw model speaker IDs.

Instead:

- the backend owns the participant identity
- transcript rows reference `participant_id`
- the UI renders:
  - `display_name` if present
  - otherwise `default_label`

Example:

- participant row created as `Person 3`
- later user renames to `Aman`
- same transcript rows continue to point to `participant_id`
- UI now renders `Aman`

### Owner identity

The session owner should always be explicit and stable:

- `participant_index = 1` is not required for owner
- better approach:
  - create a participant with `is_owner = 1`
  - label can be `You` internally if needed
  - UI can still show `Person 1` if product wants total neutrality

Recommended product choice for this project:

- display everyone uniformly as `Person N`
- keep owner flag in backend only

This avoids a special UI branch.

---

## Audio and Attribution Strategy

## Source Types

### Source 1: Owner microphone

Properties:

- captured directly from input device
- single local speaker
- highest confidence identity

Rules:

- always map to the owner participant
- no clustering needed
- no diarization needed

### Source 2: Remote mixed loopback stream

Properties:

- contains every remote speaker mixed together
- can contain overlap
- can contain music, notification sounds, or meeting UI sounds

Rules:

- run speech activity detection
- segment into speaker turns
- compute speaker embeddings per segment
- match segments into stable speaker clusters
- map each cluster to one participant row

---

## Recommended Remote Speaker Attribution Pipeline

```mermaid
flowchart TD
  A["Remote loopback audio"] --> B["Noise reduction / normalization"]
  B --> C["Voice activity detection"]
  C --> D["Speech segments"]
  D --> E["Speaker diarization model"]
  E --> F["Speaker turn segments"]
  F --> G["Speaker embedding extraction"]
  G --> H["Compare with existing meeting clusters"]
  H --> I{"Above threshold?"}
  I -->|Yes| J["Assign existing participant"]
  I -->|No| K["Create new participant cluster"]
  J --> L["Transcribe segment"]
  K --> L
  L --> M["Save transcript chunk + participant_id"]
```

### Stage 1: Preprocessing

Perform on remote loopback audio:

- level normalization
- simple denoise where possible
- optional band-pass optimization for speech
- chunk buffering in short windows such as 1 to 3 seconds

Purpose:

- improve diarization stability
- reduce false splits

### Stage 2: Speech activity detection

Run VAD to identify speech regions and ignore:

- silence
- UI sounds
- brief system noises

Purpose:

- lower compute cost
- reduce hallucinations
- preserve alignment between transcript and speaker turns

### Stage 3: Speaker diarization

For each speech region:

- determine turn boundaries
- attempt to split by active speaker
- mark overlapping speech if supported

Output:

- `segment_start_ms`
- `segment_end_ms`
- `temporary_speaker_token`

### Stage 4: Speaker embedding extraction

For each remote speech segment:

- compute a speaker embedding vector
- compare it against existing speaker cluster centroids for this meeting

Purpose:

- stable identity matching across time gaps
- lets the system decide that the voice at minute 2 and the voice at minute 14 is still the same participant

### Stage 5: Cluster match or cluster create

For each segment:

- compare embedding to each existing remote speaker cluster
- if cosine similarity is above threshold:
  - assign existing cluster
- otherwise:
  - create a new cluster
  - create a new participant row with next label

Example:

- first new remote voice becomes `Person 2`
- second new remote voice becomes `Person 3`
- same voice later matches the original `Person 2` cluster

### Stage 6: Transcription

Transcribe the aligned segment and persist:

- `meeting_id`
- `participant_id`
- raw `speaker_origin`
- text
- start and end timestamps
- confidence

### Stage 7: Live UI emission

Emit a live update that already contains:

- `meeting_id`
- `participant_id`
- `display_label`
- `content`
- `is_final`

The frontend should not invent labels on its own after this phase.

---

## Meeting-Scoped Identity Matching

### Why meeting-scoped first

Meeting-scoped clustering is the safest first version because:

- it avoids cross-meeting identity mistakes
- it minimizes privacy complexity
- it is enough for the current product need

### Matching logic

For every new remote speech segment:

1. Get embedding vector.
2. Compare to current meeting cluster centroids.
3. If best score >= threshold:
   - use that participant
4. If best score < threshold:
   - create a new participant
5. Update the cluster centroid with the new embedding.

### Suggested thresholds

These should be tuned empirically, but a starting policy is:

- `>= 0.78`: strong match
- `0.68 - 0.78`: weak match, allowed only if no nearby competitor
- `< 0.68`: create new speaker cluster

Also add:

- minimum speech duration before cluster create
- merge review job after meeting completion to reduce over-splitting

---

## Overlap and Cross-Talk Handling

### Reality

Meetings often contain:

- interruptions
- short acknowledgements
- simultaneous speech

The system should not promise perfect isolation here.

### Recommended rules

- If overlap is detected and one speaker dominates:
  - keep one main participant assignment
- If overlap is strong and cannot be separated:
  - either split if diarization supports it
  - or mark segment `overlap = true`

For V1:

- prefer clean single-speaker assignment
- avoid generating duplicate text for overlapping speech

---

## Transcript Synchronization Requirements

### The synchronization goal

The transcript must stay aligned with:

- audio time
- participant label
- later UI edits

### Required persistence behavior

For each final transcript segment save:

- `meeting_id`
- `participant_id`
- `start_time_ms`
- `end_time_ms`
- `content`
- `speaker_origin`
- `diarization_confidence`

### Live vs final updates

Two-phase behavior:

- `interim`
  - stream temporary text
  - can show provisional participant label
- `final`
  - commit transcript chunk
  - attach stable `participant_id`

Rule:

- participant reassignment is allowed during interim
- participant assignment should be finalized before DB commit where possible

---

## Rename Flow Design

### Future rename requirement

The user should be able to rename:

- `Person 1` to `Aman`
- `Person 3` to `Sarah`

without reprocessing audio.

### Recommended approach

Never write transcript rows with raw UI labels.

Instead:

- transcript rows store `participant_id`
- participant table stores labels

Rename operation:

1. update `meeting_participants.display_name`
2. all transcript and UI immediately reflect the new name

No transcript rewrite required.

---

## Local Storage Strategy

This plan should remain local-first.

### Store locally first

- raw meeting metadata
- transcript chunks
- participant rows
- speaker clusters
- summaries
- action items
- highlights
- local audio file references

### Why local-first matters

- session reliability during poor connectivity
- no dependency on cloud for active meetings
- easier crash recovery
- easier privacy story

---

## Recommended Modules To Add

### New backend modules

Suggested new Rust modules:

- `src-tauri/src/audio/speaker_pipeline.rs`
- `src-tauri/src/audio/participant_registry.rs`
- `src-tauri/src/local/speaker_embeddings.rs`
- `src-tauri/src/local/speaker_matcher.rs`

Responsibilities:

#### `speaker_pipeline.rs`

- coordinates remote speaker attribution
- receives remote loopback speech segments
- runs diarization, embedding, matching, and persistence

#### `participant_registry.rs`

- creates and manages meeting participants
- assigns `Person N`
- resolves display labels
- supports rename updates

#### `speaker_embeddings.rs`

- computes speaker embeddings from speech segments
- abstracts whichever local model is used

#### `speaker_matcher.rs`

- compares embeddings
- applies threshold logic
- updates centroids

---

## Recommended Database Changes

### Migration set

#### Migration 1

Create `meeting_participants`

#### Migration 2

Create `speaker_clusters`

#### Migration 3

Extend `transcript_chunks`

Add:

- `participant_id`
- `speaker_origin`
- `diarization_confidence`
- `segment_group_id`

#### Migration 4

Optional audit table `speaker_events`

Useful for debugging clustering mistakes.

Columns:

- `id`
- `meeting_id`
- `participant_id`
- `event_type`
- `payload`
- `created_at`

---

## UI and API Contract Changes

### Backend command changes

Existing commands remain important:

- `create_meeting`
- `start_audio_capture_to_disk`
- `end_meeting`
- `get_meeting_detail`

Add recommended commands:

- `get_meeting_participants(meeting_id)`
- `rename_meeting_participant(meeting_id, participant_id, display_name)`
- `get_speaker_debug_view(meeting_id)` for internal tuning only

### Event contract changes

Emit richer live events:

#### `live_transcript_update`

Recommended payload:

- `meeting_id`
- `chunk_id`
- `participant_id`
- `speaker_label`
- `speaker_origin`
- `content`
- `is_final`

#### `participants_updated`

Recommended payload:

- `meeting_id`
- `participants[]`

Purpose:

- update chips like `Person 1`, `Person 2`, `Person 3`

---

## Phased Implementation Plan

## Phase 0: Stabilize session ownership

Goal:

- make sure all audio/transcript work remains scoped to a local `meeting_id`

Tasks:

- keep `Meeting Session` page as session owner
- guarantee meeting row exists before any transcription starts
- ensure all transcript commits reference the session

Exit criteria:

- no orphan transcript data
- every chunk belongs to one meeting

## Phase 1: Formalize participant model

Goal:

- move from raw `You / Others` style labels to backend-owned participant identities

Tasks:

- add `meeting_participants`
- add owner participant row on session start
- change transcript commit path to store `participant_id`
- keep UI rendering through participant table

Exit criteria:

- transcript rows no longer depend on direct speaker strings for UI meaning

## Phase 2: Meeting-scoped remote diarization

Goal:

- identify distinct remote speakers inside one mixed loopback stream

Tasks:

- segment remote speech via VAD
- run diarization on segments
- assign temporary speaker turns
- store segment timing

Exit criteria:

- remote speaker turns are separated more granularly than plain `Others`

## Phase 3: Speaker embeddings and cluster matching

Goal:

- make remote speaker labels stable over time

Tasks:

- compute speaker embeddings
- implement centroid-based matching
- create or reuse meeting speaker clusters
- bind cluster to participant row

Exit criteria:

- same remote person is consistently labeled throughout a meeting

## Phase 4: Transcript alignment and UI rollout

Goal:

- connect the new attribution model to the UI

Tasks:

- emit participant-aware live transcript events
- update Review transcript to use participant labels
- update Home summary snippets to use participant labels where shown

Exit criteria:

- all pages show consistent participant naming

## Phase 5: Rename support

Goal:

- let users rename `Person N`

Tasks:

- add rename command
- persist display names
- re-render transcript and review views from participant table

Exit criteria:

- rename does not require transcript rewrite

## Phase 6: Google Meet entry integration

Goal:

- add `Start Google Meet` from same session page

Tasks:

- create local meeting first
- set `source_type = google_meet`
- launch or bind to Google Meet flow
- continue to use the same local attribution pipeline

Exit criteria:

- same session model works for local and future provider-started meetings

---

## Testing Strategy

## Unit tests

Test:

- participant creation order
- cluster match threshold logic
- rename behavior
- transcript chunk to participant mapping

## Integration tests

Test scenarios:

- owner only speaking
- owner plus one remote speaker
- owner plus three remote speakers alternating
- same remote speaker returns after long silence
- two similar sounding remote speakers
- overlapping speech

## Manual validation matrix

Run manual sessions with:

- 2 participants
- 3 participants
- 5 participants
- speaker returns after 10+ minutes
- speaker renaming after meeting

Success metrics:

- participant count is reasonable
- same speaker usually retains same label
- owner is never confused with remote speakers
- transcript timing stays aligned

---

## Observability and Debugging

Add internal debug instrumentation for:

- VAD acceptance rate
- diarization segment count
- cluster match scores
- new speaker creation count per meeting
- reassignment count
- low-confidence attribution events

Recommended debug export:

- a speaker timeline for one meeting
- participant cluster summaries
- confidence histogram

```mermaid
flowchart TD
  A["Audio input"] --> B["Segment created"]
  B --> C["Embedding computed"]
  C --> D["Cluster match scored"]
  D --> E["Participant assigned"]
  E --> F["Transcript chunk committed"]
  F --> G["UI updated"]

  D --> H["Debug metrics"]
  E --> H
  F --> H
```

---

## Risk Resolution Strategy

The approved production strategy is not to promise perfect speaker identity. The approved strategy is to build a pipeline that remains correct, useful, and safe even when attribution confidence varies.

That means:

- do not silently overstate confidence
- do not drop important transcript content just because identity is imperfect
- use live conservative attribution plus a stronger post-meeting reconciliation pass

### Risk 1: Remote speakers sound similar

Problem:

- `Person 2` and `Person 3` may collapse into one cluster

Production-grade resolution:

- do not confirm a new participant from a very short segment
- require enough cumulative speech before a remote speaker becomes a stable participant
- use embedding similarity plus turn continuity, not embedding similarity alone
- store confidence for every match
- run an end-of-meeting reclustering pass across the full meeting
- allow future merge and correction tools in the review layer

Decision:

- this risk is reduced through conservative cluster creation and a stronger offline reconciliation pass

### Risk 2: One speaker gets split into two people

Problem:

- the same remote person may appear as `Person 2` and later `Person 4`

Production-grade resolution:

- use sticky assignment logic so the system prefers the last good cluster when confidence is close
- update speaker centroids gradually instead of overreacting to one segment
- avoid creating a new cluster on short or noisy speech
- run an end-of-meeting merge pass to combine highly similar clusters
- keep transcript rows linked to `participant_id` so cluster merges can safely update history later

Decision:

- this risk is reduced through online hysteresis and offline merge reconciliation

### Risk 3: Cross-talk breaks attribution

Problem:

- interruptions and overlap can force the wrong participant assignment

Production-grade resolution:

- add overlap detection and allow `overlap` as a real state
- when overlap confidence is high, keep transcript content but lower speaker certainty
- avoid hard speaker assignment during heavy simultaneous speech
- prefer preserving important transcript content over forcing an uncertain identity
- expose overlap confidence internally for tuning and debugging

Decision:

- the system should be willing to say `important content captured, speaker uncertain` rather than guess aggressively

### Risk 4: CPU cost becomes too high

Problem:

- local diarization and speaker matching may degrade desktop performance

Production-grade resolution:

- keep the owner microphone path simple and deterministic
- run lightweight live VAD and segmentation continuously
- batch heavier embedding and reconciliation work in background windows
- use quantized local models where possible
- add backpressure rules so the app can degrade gracefully instead of freezing
- monitor queue latency and attribution backlog as first-class performance metrics

Decision:

- split the pipeline into a fast live path and a heavier async refinement path

### Risk 5: Product expects true isolated audio tracks

Problem:

- mixed loopback does not guarantee clean raw tracks per remote person

Production-grade resolution:

- define V1 clearly as `stable participant attribution`, not `guaranteed isolated remote tracks`
- keep the data model ready for true per-track capture later
- use future provider integrations such as Google Meet to improve capture fidelity where separate streams become available
- keep summaries, action items, and deadline extraction independent from perfect speaker identity

Decision:

- V1 ships with stable-enough attribution and strong meeting intelligence
- provider-level track separation remains a V2 or later accuracy upgrade

### Hard Rule For Production

The system should never fail the user on important content because speaker identity is uncertain.

In practice:

- capture the speech
- transcribe the speech
- store the speech under the right meeting
- extract action items, deadlines, and decisions
- attach the best available participant identity
- improve attribution later if needed

---

## Recommended Delivery Order

Recommended build order for this repo:

1. Database migrations for participants and clusters
2. Backend participant registry
3. Remote diarization pipeline scaffold
4. Embedding-based cluster matcher
5. Participant-aware live event payloads
6. Review page transcript migration
7. Rename support
8. Google Meet session entry

---

## Acceptance Criteria

The implementation is successful when:

- a meeting session starts from the NextStop AI session page
- the meeting row is created locally before capture begins
- owner speech is attached to the correct participant identity
- remote speakers are split into stable meeting-scoped participant labels
- if the same remote person speaks later, the same participant label is reused
- transcript chunks, insights, and review data remain tied to one local meeting row
- users can later rename participants without breaking transcript ownership

---

## Final Recommendation

Official architecture direction:

- build this as a `meeting-scoped participant attribution pipeline`
- ship using the `solid engineering` approach
- do not position V1 as a promise of fully isolated raw remote tracks

That gives the product exactly what it needs:

- stable `Person 1 / Person 2 / Person 3` labels
- consistent re-identification later in the meeting
- local-first reliability
- strong transcript capture for summaries, action items, deadlines, and decisions
- clean path to renaming
- future compatibility with Google Meet entry

Then, if later the app integrates more deeply with a provider that exposes separate participant streams, the same participant model can remain in place while the capture layer becomes even more accurate.
