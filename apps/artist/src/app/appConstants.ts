// Constants for the editor shell (App.tsx): auto-save timing and the
// timeline panel's resizable-height bounds and persistence key.
//
// Pure data, no behaviour — kept in one place so timelineHeight.ts and
// App.tsx read the same numbers rather than each spelling them out.

/** Auto-save debounce delay, in milliseconds. */
export const AUTO_SAVE_DELAY = 2000;

/**
 * The longest an edit waits to be auto-saved, in milliseconds (ESCSUITE-697).
 * Playback re-arms the debounce on every tick, so without this an edit made
 * before or during playback was saved only once playback stopped.
 */
export const AUTO_SAVE_MAX_DELAY = 10_000;

/** Shortest the timeline panel can be dragged, in pixels. */
export const MIN_TIMELINE_HEIGHT = 120;

/** Tallest the timeline panel can be dragged, in pixels. */
export const MAX_TIMELINE_HEIGHT = 600;

/** Timeline panel height on a first visit, before anything is persisted, in pixels. */
export const DEFAULT_TIMELINE_HEIGHT = 320;

/** LocalStorage key the timeline panel's height is persisted under. */
export const TIMELINE_HEIGHT_KEY = 'escapeartist-timeline-height';

/**
 * How long a tab's saved session is kept once its tab is gone (ESCSUITE-274):
 * 30 days. Every tab keeps a slot of its own, so slots from tabs nobody came
 * back to would otherwise pile up; the startup check deletes one older than
 * this instead of offering it.
 */
export const SESSION_SLOT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
