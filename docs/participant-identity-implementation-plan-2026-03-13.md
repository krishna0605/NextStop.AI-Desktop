# Participant Identity Implementation Plan

Date: March 13, 2026

## Goal

Create one participant identity model that stays consistent across:

- live session UI
- review UI
- recent history
- exports
- future rename flows

The system should assign stable local participant identities during a meeting, display the same labels everywhere, and support renaming `Person N` to a real name later without rebuilding the pipeline.

## Current State

The backend foundation is already in place:

- [src-tauri/src/db.rs](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src-tauri/src/db.rs) persists `meeting_participants`
- [src-tauri/src/api/deepgram.rs](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src-tauri/src/api/deepgram.rs) assigns speaker keys and links transcript chunks to participants
- [src/App.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/App.tsx) shows live participant chips
- [src/components/TranscriptPane.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/components/TranscriptPane.tsx) renders participant-based labels in the live transcript

The main gaps are:

- [src/components/SyncTranscript.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/components/SyncTranscript.tsx) still uses legacy speaker assumptions
- [src/components/AudioVisualizer.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/components/AudioVisualizer.tsx) still shows `System Output (Others)`
- some UI surfaces still rely on ad hoc speaker text instead of a shared participant contract
- rename support exists in the schema (`display_name`) but not yet in commands or UI

## Architecture Direction

The backend must remain the source of truth for participant identity.

Rules:

- `speaker_key` is internal and technical, such as `You` or `dg:remote:1`
- `participant_id` is the durable identity for a participant within one meeting
- display label comes from:
  1. `display_name`
  2. `default_label`
  3. safe fallback label

The frontend should never independently decide that a raw speaker token maps to `Person 2`.

```mermaid
flowchart LR
  A["Audio Capture"] --> B["Deepgram diarization"]
  B --> C["speaker_key per segment"]
  C --> D["meeting_participants"]
  C --> E["transcript_chunks.participant_id"]
  D --> F["Live UI"]
  D --> G["Review UI"]
  D --> H["History / Export"]
```

## Data Contract

### Participant model

- `id`
- `meetingId`
- `participantIndex`
- `defaultLabel`
- `displayName`
- `label`
- `sourceType`
- `isOwner`

### Transcript chunk model

- `id`
- `meetingId`
- `participantId`
- `speakerId`
- `speakerLabel`
- `speakerOrigin`
- `startTimeMs`
- `endTimeMs`
- `content`

## Phase 1: Normalize the Contract

Define one shared participant/transcript view model across the app.

Backend response shape should always expose:

- `participantId`
- `speakerId` as raw technical ID when needed
- `speakerLabel` as user-facing label
- `speakerOrigin`
- `isOwner` where relevant

Files to align:

- [src-tauri/src/db.rs](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src-tauri/src/db.rs)
- [src-tauri/src/commands.rs](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src-tauri/src/commands.rs)
- [src/App.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/App.tsx)
- [src/components/TranscriptPane.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/components/TranscriptPane.tsx)
- [src/components/SyncTranscript.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/components/SyncTranscript.tsx)
- [src/views/HomeView.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/views/HomeView.tsx)
- [src/views/ReviewView.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/views/ReviewView.tsx)

## Phase 2: Remove Legacy Speaker Assumptions

Replace user-facing labels that still hardcode:

- `You`
- `Others`
- `Speaker 1`
- `Speaker 2`

Specific fixes:

- [src/components/SyncTranscript.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/components/SyncTranscript.tsx)
  - remove static `SPEAKER_PALETTE`
  - render from persisted participant labels
- [src/components/AudioVisualizer.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/components/AudioVisualizer.tsx)
  - relabel `System Output (Others)` to `Remote Audio`
- [src/views/HomeView.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/views/HomeView.tsx)
  - ensure transcript preview uses persisted participant labels only

```mermaid
flowchart TD
  A["Legacy UI labels"] --> B["Replace with persisted participant label"]
  B --> C["Live session"]
  B --> D["Review transcript"]
  B --> E["History preview"]
  B --> F["Export output"]
```

## Phase 3: Add Rename Support

This is the main product unlock after the contract is unified.

Backend:

- add `rename_meeting_participant(meeting_id, participant_id, display_name)`
- validate non-empty trimmed values
- update `meeting_participants.display_name`
- emit `participants_changed`

Frontend:

- show participants in review
- allow inline rename or dialog rename
- refresh transcript and participant chips immediately

Recommended first rename surface:

- review page first
- live page later if needed

Files likely involved:

- [src-tauri/src/commands.rs](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src-tauri/src/commands.rs)
- [src-tauri/src/lib.rs](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src-tauri/src/lib.rs)
- [src/views/ReviewView.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/views/ReviewView.tsx)

## Phase 4: Keep Visual Identity Consistent

Use one helper for participant colors and badges across live and review.

Today:

- [src/components/TranscriptPane.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/components/TranscriptPane.tsx) uses [src/lib/participantLabels.ts](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/lib/participantLabels.ts)
- [src/components/SyncTranscript.tsx](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src/components/SyncTranscript.tsx) does not

Plan:

- move review transcript onto the same participant visual utility
- key visual identity by `participantId` or a stable participant key
- keep displayed text separate from visual identity so rename does not reshuffle colors

## Phase 5: Event and Refresh Strategy

When participant names change, every relevant screen should update without restart.

Recommended event:

- `participants_changed`

Payload:

- `meetingId`
- `participantId`
- `label`

Listeners:

- active session page if that meeting is open
- review page
- home view only if it is showing that meeting

```mermaid
sequenceDiagram
  participant UI as Review UI
  participant CMD as Tauri Command
  participant DB as SQLite
  participant EVT as Tauri Events
  participant VIEWS as Live/Home/Review

  UI->>CMD: rename_meeting_participant
  CMD->>DB: update meeting_participants.display_name
  DB-->>CMD: success
  CMD-->>EVT: participants_changed
  EVT-->>VIEWS: refresh relevant meeting data
```

## Phase 6: Export and Summary Consistency

Exports and transcript-derived text should use renamed participant labels whenever available.

Check and align:

- [src-tauri/src/db.rs](C:/Users/ADMIN/Desktop/New folder (2)/NextStop.AI-Desktop/src-tauri/src/db.rs)
  - `get_transcript_text`
  - `export_meeting_markdown`
- review and history transcript rendering paths

Target behavior:

- if `Person 2` is renamed to `Krishna`
- transcript, previews, and exports all show `Krishna`

## Suggested Execution Order

1. normalize transcript and participant types
2. remove remaining legacy speaker labels from UI
3. unify participant styling across live and review
4. add rename command
5. add rename UI in review
6. wire `participants_changed` refresh
7. verify exports and history

## Acceptance Criteria

- live page, review page, and history page show the same participant labels for the same meeting
- no remaining user-facing `Others` or `Speaker N` labels where participant labels should be shown
- renaming a participant updates transcript views for that meeting
- exports use renamed participant labels
- switching meetings does not leak participant state across sessions
- frontend build and Tauri build both pass

## Risks

### Risk 1: Rename keyed to raw speaker token instead of participant row

Impact:

- rename becomes unstable if upstream speaker tokens change

Mitigation:

- always key rename by `participant_id`

### Risk 2: Participant colors reshuffle after rename

Impact:

- same person appears visually inconsistent between views

Mitigation:

- key visual identity by `participant_id`, not label text

### Risk 3: Over-broad refresh events

Impact:

- extra reloads and noisy UI updates

Mitigation:

- scope refresh listeners by `meetingId`

## Recommendation

Implement this in two focused passes:

Pass 1:

- unify contract
- remove legacy labels
- align live, review, and history rendering

Pass 2:

- add participant rename support
- add event-based refresh
- ensure exports reflect renamed labels

That sequence gives the team a stable participant foundation first, then a product-friendly rename layer on top.
