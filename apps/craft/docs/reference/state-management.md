<!-- Moved verbatim from apps/craft/CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# State Management
- **Zustand store** (`src/store/recorderStore.ts`): Single source of truth for recorder state
- Core types defined in `src/store/types.ts`: `RecordingState`, `RecordingConfig`, `Recording`, `EnvironmentCapabilities`, `DetailedCapabilities`, `CapabilityInfo`, `Mp4Support`
- Recordings stored in shared IndexedDB with ESCAPEARTIST
- `devicePreferences` (ESCSUITE-511): the chosen microphone and camera and the "Voice processing" switch, kept apart from `RecordingConfig` because it describes this machine, not the take. Read from `localStorage` when the store is created; `setDevicePreferences` merges a change and writes it back (`core/captureDevices.ts`)
- `takeMarks` (ESCSUITE-567): the current take's marks, seconds on its recorded clock, appended by the controller's `handleMark` (M or the flag button, only while `recording`). Emptied when a take starts and kept until the next one does, like `systemAudioShared`, because `useRecordingSave` reads it for the take just finished; `MarkCount` and `MarkAnnouncement` read it for the button and the live regions. See `keyboard-shortcuts.md`
- `speakerNotes` (ESCSUITE-533): the user's speaker notes, read from `localStorage` when the store is created; `setSpeakerNotes` writes them back (`core/speakerNotes.ts`). Never part of a take; see `speaker-notes.md`
