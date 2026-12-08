<!-- Moved verbatim from apps/craft/CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# State Management
- **Zustand store** (`src/store/recorderStore.ts`): Single source of truth for recorder state
- Core types defined in `src/store/types.ts`: `RecordingState`, `RecordingConfig`, `Recording`, `EnvironmentCapabilities`, `DetailedCapabilities`, `CapabilityInfo`, `Mp4Support`
- Recordings stored in shared IndexedDB with ESCAPEARTIST
- `devicePreferences` (ESCSUITE-511): the chosen microphone and camera and the "Voice processing" switch, kept apart from `RecordingConfig` because it describes this machine, not the take. Read from `localStorage` when the store is created; `setDevicePreferences` merges a change and writes it back (`core/captureDevices.ts`)
- `speakerNotes` (ESCSUITE-533): the user's speaker notes, read from `localStorage` when the store is created; `setSpeakerNotes` writes them back (`core/speakerNotes.ts`). Never part of a take; see `speaker-notes.md`
- `captureRegion` and `framing` (ESCSUITE-566): the region last recorded, as fractions of the source, kept for the session only and never stored; and the framing step's request (`{ sourceWidth, sourceHeight }`) while a take with a region waits for it to be drawn. `config.recordRegion` is the setting; `config.screenCrop` is set only by the controller, per take. See "Recording Modes" → "Recording a region of the screen"
