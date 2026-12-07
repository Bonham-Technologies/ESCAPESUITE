// Speaker notes (ESCSUITE-533): a script the user reads from while recording.
//
// They are kept on this device only, in `localStorage` like the device choices
// (`captureDevices.ts`), and are never part of a take: nothing on the save path
// reads them, and they are not in `RecordingConfig` or `CapturedTake`. Where
// storage is blocked (a sandboxed frame, some private windows) they last until
// the page closes. See docs/reference/speaker-notes.md.

/** The `localStorage` key the notes are remembered under. */
export const SPEAKER_NOTES_KEY = 'escapecraft-speaker-notes';

/** The remembered notes, or an empty string where there are none (or storage cannot be read). */
export function readSpeakerNotes(): string {
  try {
    return localStorage.getItem(SPEAKER_NOTES_KEY) ?? '';
  } catch {
    return '';
  }
}

/** Remember the notes on this device, exactly as typed. Empty notes forget the key. */
export function storeSpeakerNotes(notes: string): void {
  try {
    if (notes === '') localStorage.removeItem(SPEAKER_NOTES_KEY);
    else localStorage.setItem(SPEAKER_NOTES_KEY, notes);
  } catch {
    // Blocked storage, or a full quota: the notes last until the page closes.
  }
}

/** Whether there is anything to read: whitespace alone is no notes. */
export function hasSpeakerNotes(notes: string): boolean {
  return notes.trim() !== '';
}
