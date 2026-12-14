// "Check captions" (ESCSUITE-569): which captions a viewer may not manage to
// read. Pure — no DOM, no store writes — so the panel, the export dialog's
// count and the tests all run the same rules.
//
// The thresholds are Netflix's published ones for adult programmes, the most
// widely used public caption style guide (WCAG 1.2.2 asks for captions but sets
// no numbers):
// - English Timed Text Style Guide: "42 characters per line", "Maximum two
//   lines.", "Adult programs: Up to 20 characters per second".
//   https://partnerhelp.netflixstudios.com/hc/en-us/articles/217350977-English-Timed-Text-Style-Guide
// - Timed Text Style Guide: General Requirements: "Minimum duration: 5/6
//   (five-sixths) of a second per subtitle event (e.g. 20 frames for 24fps)".
//   https://partnerhelp.netflixstudios.com/hc/en-us/articles/215758617-Timed-Text-Style-Guide-General-Requirements
// A finding is advice: nothing here blocks an export.
import type { Clip, Track } from '../store/types';
import type { CaptionCue } from './captions';

/** Most characters a viewer reads per second (Netflix, adult programs). */
export const MAX_CHARS_PER_SECOND = 20;
/** Most characters on one line (Netflix English guide). */
export const MAX_CHARS_PER_LINE = 42;
/** Most lines on screen at once (Netflix English guide). */
export const MAX_LINES = 2;
/** Shortest time a caption stays up, in seconds: 5/6 s, 20 frames at 24 fps (Netflix general requirements). */
export const MIN_DURATION = 5 / 6;

/** A microsecond: times are sums of decimals, so a boundary is judged with this much slack. */
const EPSILON = 1e-6;

/** A caption to check: a cue, the clip it is and the track it sits on. */
export interface CheckedCue extends CaptionCue {
  id: string;
  trackId: string;
}

export type CaptionRule = 'reading-rate' | 'too-many-lines' | 'line-too-long' | 'too-short' | 'overlap';

export interface CaptionFinding {
  cueId: string;
  /** The cue's start, so the panel can go there and list findings in time order. */
  start: number;
  rule: CaptionRule;
  /** One sentence for the panel. */
  message: string;
}

/** Characters as a viewer counts them: code points, not UTF-16 units. */
const length = (text: string) => [...text].length;

/** A timeline time as `m:ss.cc`, as the panel's rows and the "Remove silences" list write it. */
export function cueClock(t: number): string {
  const ms = Math.round(t * 1000);
  const minutes = Math.floor(ms / 60_000);
  return `${minutes}:${((ms % 60_000) / 1000).toFixed(2).padStart(5, '0')}`;
}

/**
 * A flagged rate to one decimal, never shown at or under the limit: 41
 * characters in 2.01 s is 20.4, and 20.02 would round to a "20" that reads as
 * comfortable.
 */
const shownRate = (rate: number) => Math.max(Math.round(rate * 10) / 10, MAX_CHARS_PER_SECOND + 0.1);

const RULE_ORDER: readonly CaptionRule[] = ['reading-rate', 'too-many-lines', 'line-too-long', 'too-short', 'overlap'];

/** Every finding, in time order, the rules in a fixed order within one cue. */
export function checkCaptions(cues: readonly CheckedCue[]): CaptionFinding[] {
  const findings: CaptionFinding[] = [];
  const add = (cue: CheckedCue, rule: CaptionRule, message: string) =>
    findings.push({ cueId: cue.id, start: cue.start, rule, message });

  for (const cue of cues) {
    const duration = cue.end - cue.start;
    const lines = cue.text.split('\n');
    // Spaces are read past, so they count; a line break is not a character.
    const chars = length(lines.join(''));
    if (duration > 0 && chars > MAX_CHARS_PER_SECOND * duration + EPSILON) {
      add(cue, 'reading-rate', `Reads at ${shownRate(chars / duration)} characters per second; at most ${MAX_CHARS_PER_SECOND} is comfortable.`);
    }
    if (lines.length > MAX_LINES) {
      add(cue, 'too-many-lines', `Has ${lines.length} lines; at most ${MAX_LINES} fit on screen.`);
    }
    const longest = Math.max(...lines.map(length));
    if (longest > MAX_CHARS_PER_LINE) {
      add(cue, 'line-too-long', `A line has ${longest} characters; at most ${MAX_CHARS_PER_LINE} is comfortable.`);
    }
    if (duration + EPSILON < MIN_DURATION) {
      // Rounded down, and the limit named as the guide names it: an SRT's 0.83 s
      // must not read "0.83 s; at least 0.83 s".
      const shown = (Math.floor(Math.max(duration, 0) * 100 + EPSILON) / 100).toFixed(2);
      add(cue, 'too-short', `Shows for ${shown} s; at least 5/6 of a second is needed to read it.`);
    }
  }

  // Overlaps within a track: two cues that only touch (one ends as the next
  // starts) are fine. The later cue carries the finding.
  const byTrack = new Map<string, CheckedCue[]>();
  for (const cue of cues) byTrack.set(cue.trackId, [...(byTrack.get(cue.trackId) ?? []), cue]);
  for (const trackCues of byTrack.values()) {
    const sorted = [...trackCues].sort((a, b) => a.start - b.start || a.end - b.end);
    let latest: CheckedCue | null = null;
    for (const cue of sorted) {
      if (latest && cue.start < latest.end - EPSILON) {
        add(cue, 'overlap', `Overlaps the caption at ${cueClock(latest.start)} on the same track.`);
      }
      if (!latest || cue.end > latest.end) latest = cue;
    }
  }

  return findings.sort((a, b) => a.start - b.start || RULE_ORDER.indexOf(a.rule) - RULE_ORDER.indexOf(b.rule));
}

/** How many captions have at least one finding. */
export function hardToReadCount(findings: readonly CaptionFinding[]): number {
  return new Set(findings.map((finding) => finding.cueId)).size;
}

/** The export dialog's and the panel's summary: "1 caption may be hard to read", "3 captions may be…". */
export function hardToReadText(count: number): string {
  return `${count} ${count === 1 ? 'caption' : 'captions'} may be hard to read`;
}

/** Every caption track's text clips as cues to check (a damaged clip with no text is left out). */
export function captionCuesOf(clips: readonly Clip[], tracks: readonly Track[]): CheckedCue[] {
  const captionTracks = new Set(tracks.filter((track) => track.kind === 'captions').map((track) => track.id));
  return clips
    .filter((clip) => captionTracks.has(clip.trackId) && clip.overlayType === 'text' && typeof clip.textData?.text === 'string')
    .map((clip) => ({
      id: clip.id,
      trackId: clip.trackId,
      start: clip.timelinePosition,
      end: clip.timelinePosition + clip.duration,
      text: clip.textData!.text,
    }));
}
