/**
 * Marks: the moments a presenter flags while recording (ESCSUITE-567), with M
 * or the transport bar's flag button, so the editor can find them again. Each
 * is a time in seconds from the take's start, on the take's **recorded**
 * clock: the recorder's own `getDuration()`, which already leaves out every
 * pause, so a mark lands on the frame that was on screen when it was made.
 *
 * Marks travel three ways, all additive:
 * - into the take's crash-safe copy as they are made (`takeStore.writeMark`,
 *   one line each in `MARKS_FILE`), so a take recovered after a crash keeps
 *   them (`takeRecovery.ts`);
 * - onto the primary part's stored `SourceVideo.marks` at save;
 * - into ESCAPEARTIST, which turns each into a timeline marker when the take
 *   is opened there.
 */
import { formatDuration } from '../utils/recordingFormat'

/** What a mark is read from: the recorder's recorded-time clock. */
export interface MarkClock {
  /** Seconds recorded so far, pauses left out. */
  getDuration(): number
}

/** The time a mark made now gets, rounded to the millisecond. */
export function takeMarkTime(clock: MarkClock): number {
  return Math.round(clock.getDuration() * 1000) / 1000
}

/** One mark as the line it is appended to the take's marks file with. */
export function markLine(time: number): string {
  return `${time}\n`
}

/**
 * The marks file read back. Every line is written whole with its newline, so
 * text after the last newline is a write the crash tore, and is dropped; a
 * line that is not a time is skipped rather than costing the others.
 */
export function parseMarkLines(text: string): number[] {
  return text
    .split('\n')
    .slice(0, -1)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map(Number)
    .filter((time) => Number.isFinite(time) && time >= 0)
    .sort((a, b) => a - b)
}

/**
 * The marks a stored take keeps: finite, inside `[0, duration]`, ascending and
 * without repeats. A `duration` that is not a usable length keeps every
 * finite, non-negative mark.
 */
export function marksWithin(marks: readonly number[], duration: number): number[] {
  const bounded = Number.isFinite(duration) && duration > 0
  const kept = marks
    .filter((time) => Number.isFinite(time) && time >= 0 && (!bounded || time <= duration))
    .sort((a, b) => a - b)
  return kept.filter((time, i) => i === 0 || time !== kept[i - 1])
}

/** What the live region says about the newest mark, or null before the first. */
export function markAnnouncement(marks: readonly number[]): string | null {
  if (marks.length === 0) return null
  return `Mark ${marks.length} at ${formatDuration(marks[marks.length - 1])}`
}
