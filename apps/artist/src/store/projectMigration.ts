// Migration of a loaded project onto the current timeline shape: resolution,
// tracks, overlay arrays, and the legacy overlays that fold into clips.

import type { Clip, ClipTransform, EditorBlock, Marker, Project } from './types';
import { DEFAULT_TRANSFORM, DEFAULT_EFFECTS, DEFAULT_TRANSITION } from './types';
import { convertLegacyOverlays } from './legacyOverlays';
import { isRedaction, redactionHolds, toRedaction } from './redaction';
import { createDefaultTrack, calculateTimelineDuration } from './projectFactory';
import { isValidCrop } from '../core/clipCrop';
import { isExtendableClip, MIN_CLIP_DURATION } from './extendableClip';
import { isValidClipSpeed, MAX_CLIP_SPEED, MIN_CLIP_SPEED, sourceSpanToTimeline } from './clipSpeed';

/**
 * How far a sped clip's stored `duration` may sit from its source span over
 * its speed (ESCSUITE-471), relative to the length: float noise, not a
 * different length.
 */
const SPEED_DURATION_TOLERANCE = 1e-6;

/**
 * Repair a clip transform the app itself once wrote (ESCSUITE-255): a scale
 * that is not finite and positive becomes 1, and an x, y, rotation or opacity
 * that is not finite becomes its `DEFAULT_TRANSFORM` value. A session saved
 * before the store refused such writes (a 0x0 "video"'s Fit to Canvas wrote
 * `scaleX: Infinity`) restores usable instead of poisoning the project.
 * Returns the very same transform when nothing needs repair.
 */
function repairTransform(transform: ClipTransform): ClipTransform {
  let repaired: ClipTransform | null = null;
  for (const key of ['scaleX', 'scaleY'] as const) {
    const value = transform[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      repaired = { ...(repaired ?? transform), [key]: 1 };
    }
  }
  for (const key of ['x', 'y', 'rotation', 'opacity'] as const) {
    const value = transform[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      repaired = { ...(repaired ?? transform), [key]: DEFAULT_TRANSFORM[key] };
    }
  }
  return repaired ?? transform;
}

/**
 * Repair every clip's transform; the project, timeline and each clip keep
 * their identity when nothing was wrong, and one `console.warn` names each
 * clip that was repaired. `parseProject` has already refused an untrusted
 * file with such a transform (ESCSUITE-173), so this only ever touches the
 * app's own state — the session restore and a `setProject` of its own.
 */
function repairClipTransforms(project: Project): Project {
  const clips = project.timeline.clips;
  let changed = false;
  const repairedClips = clips.map((clip) => {
    if (!clip.transform) return clip;
    const transform = repairTransform(clip.transform);
    if (transform === clip.transform) return clip;
    console.warn(`Repaired a non-finite transform on clip ${clip.id}`);
    changed = true;
    return { ...clip, transform };
  });
  if (!changed) return project;
  return { ...project, timeline: { ...project.timeline, clips: repairedClips } };
}

/**
 * Repair every redaction (ESCSUITE-565) a file left see-through — a fill
 * below full alpha, opacity below 1, a blur, an animation that fades, blurs,
 * slides or shrinks it, or a transition of its own — to the redaction the
 * store would allow
 * (`toRedaction`), keeping its name, box, timing and every other keyframe.
 * The renderer already draws such a clip opaque, so this is not what keeps
 * the export safe: it is what lets the store edit the clip at all, since
 * every guard refuses a write that leaves a redaction see-through, the box
 * included. Nothing else is touched; one `console.warn` counts the repairs.
 */
function repairRedactions(project: Project): Project {
  let repaired = 0;
  const clips = project.timeline.clips.map((clip) => {
    if (!isRedaction(clip) || redactionHolds(clip)) return clip;
    repaired++;
    // A file from before tracks may lack either; fill them as the migration would.
    const whole = {
      ...clip,
      transform: { ...DEFAULT_TRANSFORM, ...clip.transform },
      effects: { ...DEFAULT_EFFECTS, ...clip.effects },
    };
    return { ...toRedaction(whole), name: clip.name };
  });
  if (repaired === 0) return project;
  console.warn(
    `Made ${repaired} ` + (repaired === 1 ? 'redaction' : 'redactions') + ' fully opaque again'
  );
  return { ...project, timeline: { ...project.timeline, clips } };
}

/**
 * How long a repaired legacy overlay lasts: the length an overlay added in the
 * editor gets (`overlaySlice.ts`'s `addTextOverlayClip` / `addShapeOverlayClip`,
 * `duration ?? 5`).
 */
const REPAIRED_OVERLAY_DURATION = 5;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Repair a legacy overlay whose `startTime` / `endTime` are not two finite
 * numbers a finite length apart (ESCSUITE-300). They are timeline times `convertLegacyOverlays` turns
 * into a clip's position and length, and such a pair used to convert into a
 * NaN-length clip that parsed and was refused only at export. A file the app
 * once wrote in this shape is repaired rather than refused (the ESCSUITE-173 /
 * 255 split): the overlay starts at its `startTime` (clamped at 0, as the
 * conversion clamps a position) when that is a finite number, else at 0, and
 * lasts `REPAIRED_OVERLAY_DURATION`. A pair like -1.7e308 / 1.7e308 is two
 * finite numbers whose difference is `Infinity`, and is repaired the same way. A finite pair is
 * left to the conversion, inverted or not: it has always clamped that to its
 * 0.1 s minimum, and a file that loads today converts exactly as it did. One
 * `console.warn` names how many were repaired. A legacy overlay has no source,
 * so there is no media length to take instead. Returns the very same project
 * when nothing needs repair.
 */
function repairLegacyOverlayWindows(project: Project): Project {
  const timeline = project.timeline;
  let repaired = 0;
  const repair = <T extends { startTime: number; endTime: number }>(overlays: T[]): T[] => {
    // Typed as a list, but absent in an old file: `parseProject` has already
    // refused a non-falsy value that is not a list, and a falsy one is "no
    // overlays" and is kept as it is.
    if (!Array.isArray(overlays)) return overlays;
    return overlays.map((overlay) => {
      if (
        isFiniteNumber(overlay.startTime) &&
        isFiniteNumber(overlay.endTime) &&
        Number.isFinite(overlay.endTime - overlay.startTime)
      ) {
        return overlay;
      }
      repaired++;
      // Clamped at 0 as the conversion clamps a position: a huge negative start
      // would otherwise swallow the 5 s it is given.
      const startTime = isFiniteNumber(overlay.startTime) ? Math.max(0, overlay.startTime) : 0;
      return { ...overlay, startTime, endTime: startTime + REPAIRED_OVERLAY_DURATION };
    });
  };
  const textOverlays = repair(timeline.textOverlays);
  const shapeOverlays = repair(timeline.shapeOverlays);
  if (repaired === 0) return project;
  console.warn(
    `Repaired the start and end times of ${repaired} legacy overlay${repaired === 1 ? '' : 's'}; ` +
      `each now lasts ${REPAIRED_OVERLAY_DURATION} s`
  );
  return { ...project, timeline: { ...timeline, textOverlays, shapeOverlays } };
}

/**
 * The length a trim asked for, when an overlay's numbers can only have come
 * from that trim driving its length to or below zero (ESCSUITE-304, review
 * round 1); `null` for every other clip. Before the fix, a split overlay's
 * second half kept the split offset as its `startTime`; both extendable trim
 * arms then wrote `endTime` = the dragged length and `trimClip` stored
 * `duration = endTime - startTime`, which a trim in past the offset made
 * zero or negative. A split never yields a length at or below zero, so an
 * overlay with a finite `startTime`, a finite `endTime` of at least
 * `MIN_CLIP_DURATION`, and `duration === endTime - startTime <= 0` is exactly
 * that trim, and its dragged length is `endTime`. `startTime > 0` is implied
 * (a positive `endTime` minus `startTime` at or below zero) and not tested.
 * `parseProject` evaluates its duration and trim-point refusals against the
 * repaired values, so such a file opens; `repairExtendableClipPairs` writes
 * them, on the file path and the session path alike.
 */
function trimDrivenLength(clip: Partial<Clip>): number | null {
  const { startTime, endTime, duration } = clip;
  if (
    isExtendableClip(clip, undefined) &&
    isFiniteNumber(startTime) &&
    isFiniteNumber(endTime) &&
    endTime >= MIN_CLIP_DURATION &&
    duration === endTime - startTime &&
    duration <= 0
  ) {
    return endTime;
  }
  return null;
}

/**
 * Put an overlay clip's `startTime` / `endTime` back to `0` / `duration`
 * (ESCSUITE-304). An overlay has no source timeline, and that is the only pair
 * the app means to write for one, but `splitClip` used to give the second half
 * the split offset as its `startTime`, and a trim then carried the offset into
 * the stored pair. The app wrote those files itself, so they are repaired, not
 * refused (the ESCSUITE-173 / 255 split). A positive `duration` is what the
 * file says the clip lasts and is kept; a trim that drove it to or below zero
 * is given back the length the drag asked for (`trimDrivenLength`). A media
 * clip's pair is a window on its source and is never touched. An image is
 * extendable too, but the project carries no source list to tell it from a
 * video, so only overlays are repaired here; a stored image clip's pair is put
 * right by its next trim or split, and no reader depends on it before then.
 * One `console.warn` counts both kinds of repair. (The project it returns is
 * copied again by `ensureTimelineHasTracks` either way, so whether an
 * unrepaired one comes back as the same object is not observable.)
 */
function repairExtendableClipPairs(project: Project): Project {
  let repaired = 0;
  const clips = project.timeline.clips.map((clip) => {
    if (!isExtendableClip(clip, undefined)) return clip;
    const length = trimDrivenLength(clip) ?? clip.duration;
    if (clip.startTime === 0 && clip.endTime === length) return clip;
    repaired++;
    return { ...clip, startTime: 0, endTime: length, duration: length };
  });
  if (repaired === 0) return project;
  console.warn(
    `Repaired the start and end times of ${repaired} ` +
      (repaired === 1 ? 'overlay clip to 0 and its duration' : 'overlay clips to 0 and their duration')
  );
  // A trim-driven repair lengthens its clip, so the timeline's length follows.
  return { ...project, timeline: { ...project.timeline, clips, duration: calculateTimelineDuration(clips) } };
}

/**
 * The multi-track fields as a project saved before tracks existed may hold
 * them: any of them can be missing, which `ensureTimelineHasTracks` fills in.
 */
type LegacyClipFields = Partial<
  Pick<Clip, 'trackId' | 'timelinePosition' | 'blendMode' | 'transform' | 'effects' | 'transition'>
>;

// Ensure timeline has tracks and overlays arrays (migration helper)
function ensureTimelineHasTracks(project: Project): Project {
  // Ensure resolution exists (migration for older projects)
  if (!project.resolution) {
    project = { ...project, resolution: { width: 1920, height: 1080 } };
  }
  project = repairClipTransforms(project);
  project = repairLegacyOverlayWindows(project);
  project = repairExtendableClipPairs(project);
  project = repairRedactions(project);

  const timeline = project.timeline;
  let needsMigration = false;

  // Check if we need to migrate
  if (!timeline.tracks || timeline.tracks.length === 0) {
    needsMigration = true;
  }

  // Ensure overlays arrays exist
  const textOverlays = timeline.textOverlays || [];
  const shapeOverlays = timeline.shapeOverlays || [];

  if (!timeline.textOverlays || !timeline.shapeOverlays) {
    needsMigration = true;
  }

  if (!needsMigration && timeline.tracks && timeline.tracks.length > 0) {
    // Just ensure overlay arrays exist, and fold any legacy overlay into clips
    return {
      ...project,
      timeline: convertLegacyOverlays({
        ...timeline,
        textOverlays,
        shapeOverlays,
      }),
    };
  }

  // Migrate: create default track and assign clips
  const defaultTrack = createDefaultTrack(0);
  let position = 0;

  const migratedClips = timeline.clips.map(clip => {
    // `Clip` says these fields are always there, but a pre-tracks file may
    // lack any of them, so read them through the legacy shape.
    const legacy: LegacyClipFields = clip;
    const migrated: Clip = {
      ...clip,
      trackId: legacy.trackId || defaultTrack.id,
      timelinePosition: legacy.timelinePosition ?? position,
      blendMode: legacy.blendMode || 'normal',
      transform: legacy.transform || { ...DEFAULT_TRANSFORM },
      effects: legacy.effects || { ...DEFAULT_EFFECTS },
      transition: legacy.transition || { ...DEFAULT_TRANSITION },
    };

    // If no timelinePosition was set, calculate from sequential order
    if (legacy.timelinePosition === undefined) {
      position += clip.duration;
    }

    return migrated;
  });

  return {
    ...project,
    timeline: convertLegacyOverlays({
      tracks: timeline.tracks?.length > 0 ? timeline.tracks : [defaultTrack],
      clips: migratedClips,
      textOverlays,
      shapeOverlays,
      duration: calculateTimelineDuration(migratedClips),
    }),
  };
}

/** What `parseProject` hands back: a migrated project, or why it refused one. */
export type ParseProjectResult =
  | { ok: true; project: Project; editor?: EditorBlock }
  | { ok: false; reason: string };

// The smallest raster worth encoding, and the largest the exporters are ever
// asked to produce (7680x4320, 8K) — both ends of the range `parseProject`
// accepts a `resolution` within (ESCSUITE-152).
const MIN_RESOLUTION_DIMENSION = 2;
const MAX_RESOLUTION_WIDTH = 7680;
const MAX_RESOLUTION_HEIGHT = 4320;

function isValidResolutionDimension(value: unknown, max: number): boolean {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_RESOLUTION_DIMENSION &&
    value <= max
  );
}

/** A `resolution` of the shape `parseProject` is willing to trust. Odd
 * dimensions are fine — the exporters round those to even (ESCSUITE-111). */
function isValidResolution(resolution: unknown): resolution is { width: number; height: number } {
  if (!resolution || typeof resolution !== 'object') {
    return false;
  }
  const { width, height } = resolution as { width?: unknown; height?: unknown };
  return (
    isValidResolutionDimension(width, MAX_RESOLUTION_WIDTH) &&
    isValidResolutionDimension(height, MAX_RESOLUTION_HEIGHT)
  );
}

/**
 * A `ClipTransform` of the shape `parseProject` is willing to trust: six
 * finite numbers, with `scaleX`/`scaleY` strictly positive. A scale of zero
 * (or negative, or `NaN`) is not something the inspector's range inputs or
 * the resize handles can ever produce — both floor at 0.1 — but nothing
 * stopped a `.veditor` file, a host `LOAD_PROJECT` payload or a headless job
 * spec from carrying one, and `core/cropDrag.ts`'s `sourceDelta` divides by
 * it (ESCSUITE-173). `scaleLocked`, if present, is a UI preference and not
 * checked here.
 */
function isValidTransform(transform: unknown): transform is ClipTransform {
  if (!transform || typeof transform !== 'object') return false;
  const { x, y, scaleX, scaleY, rotation, opacity } = transform as Partial<ClipTransform>;
  return (
    typeof x === 'number' && Number.isFinite(x) &&
    typeof y === 'number' && Number.isFinite(y) &&
    typeof scaleX === 'number' && Number.isFinite(scaleX) && scaleX > 0 &&
    typeof scaleY === 'number' && Number.isFinite(scaleY) && scaleY > 0 &&
    typeof rotation === 'number' && Number.isFinite(rotation) &&
    typeof opacity === 'number' && Number.isFinite(opacity)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether `value` is a well-formed BCP 47 language tag (ESCSUITE-473): a
 * string `Intl.getCanonicalLocales` accepts. The tag is kept as written.
 */
function isLanguageTag(value: unknown): value is string {
  if (typeof value !== 'string' || value === '') return false;
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
}

/**
 * Why a legacy overlay array cannot be folded into clips, or `null` when it
 * can (ESCSUITE-294). Any falsy value (absent, `null`, `false`, `0`, `''`) is no
 * overlays at all, as the migration's `|| []` already treats it; anything else
 * must be a list of objects whose `label`
 * field (`text` for a text overlay, `type` for a shape) is a string.
 */
function legacyOverlaysProblem(
  value: unknown,
  field: 'textOverlays' | 'shapeOverlays',
  label: 'text' | 'type'
): string | null {
  if (!value) return null;
  if (!Array.isArray(value)) return `timeline.${field} must be a list`;
  for (const [i, overlay] of value.entries()) {
    if (!isRecord(overlay)) return `timeline.${field}[${i}] must be an object`;
    if (typeof overlay[label] !== 'string') return `timeline.${field}[${i}].${label} must be a string`;
  }
  return null;
}

/** `null`, or a finite number >= 0: what an in or out point may be. */
function isValidPoint(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

/**
 * Older saves and sessions could store both points at the same instant.
 * Drop only that empty range before strict validation of the whole block.
 */
export function recoverSavedRange(raw: unknown): unknown {
  if (isRecord(raw) && typeof raw.inPoint === 'number' &&
      isValidPoint(raw.inPoint) && raw.inPoint === raw.outPoint) {
    return { ...raw, inPoint: null, outPoint: null };
  }
  return raw;
}

/**
 * Validate an `editor` block (ESCSUITE-245) as untrusted input: each point
 * `null` or a finite number >= 0, an inverted or equal pair refused rather than
 * swapped, and `markers` a list of `{ id, time, label, color }` with unique
 * string ids and a finite time >= 0. The reason names the field. Markers come
 * back sorted by time, which the UI's next / previous navigation assumes.
 * Clamping to the timeline is a separate step (`clampEditorBlock`).
 */
export function validateEditorBlock(
  raw: unknown
): { ok: true; editor: EditorBlock } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, reason: 'editor must be an object' };
  }
  const { inPoint, outPoint, markers } = raw as Record<string, unknown>;
  if (!isValidPoint(inPoint)) {
    return { ok: false, reason: 'editor.inPoint must be null or a number of seconds, 0 or more' };
  }
  if (!isValidPoint(outPoint)) {
    return { ok: false, reason: 'editor.outPoint must be null or a number of seconds, 0 or more' };
  }
  if (inPoint !== null && outPoint !== null && inPoint >= outPoint) {
    return { ok: false, reason: 'editor.inPoint must be before editor.outPoint' };
  }
  if (!Array.isArray(markers)) {
    return { ok: false, reason: 'editor.markers is not a list' };
  }
  const seen = new Set<string>();
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i] as Partial<Marker> | null;
    const at = `editor.markers[${i}]`;
    if (!m || typeof m !== 'object') {
      return { ok: false, reason: `${at} must be an object` };
    }
    if (typeof m.id !== 'string') {
      return { ok: false, reason: `${at}.id must be a string` };
    }
    if (typeof m.time !== 'number' || !Number.isFinite(m.time) || m.time < 0) {
      return { ok: false, reason: `${at}.time must be a number of seconds, 0 or more` };
    }
    if (typeof m.label !== 'string') {
      return { ok: false, reason: `${at}.label must be a string` };
    }
    if (typeof m.color !== 'string') {
      return { ok: false, reason: `${at}.color must be a string` };
    }
    if (seen.has(m.id)) {
      return { ok: false, reason: `${at}.id is a duplicate: ${m.id}` };
    }
    seen.add(m.id);
  }
  const sorted = (markers as Marker[])
    .map((m) => ({ id: m.id, time: m.time, label: m.label, color: m.color }))
    .sort((a, b) => a.time - b.time);
  return { ok: true, editor: { inPoint, outPoint, markers: sorted } };
}

/**
 * Clamp the in/out points to the timeline's length (ESCSUITE-245): a file
 * saved with a range and then edited elsewhere is still openable. A range that
 * collapses to nothing once clamped is dropped. Markers are annotations, not
 * playback bounds, so one past the end is kept. A one-sided point past the end
 * (an in point at or past it, an out point past it) is dropped to `null`.
 */
function clampEditorBlock(editor: EditorBlock, duration: number): EditorBlock {
  // A lone point past the end has nothing to bound against: dropped, not
  // clamped onto the end (an in point AT the end is a range the export refuses).
  if (editor.outPoint === null && editor.inPoint !== null && editor.inPoint >= duration) {
    return { ...editor, inPoint: null };
  }
  if (editor.inPoint === null && editor.outPoint !== null && editor.outPoint > duration) {
    return { ...editor, outPoint: null };
  }
  const inPoint = editor.inPoint === null ? null : Math.min(editor.inPoint, duration);
  const outPoint = editor.outPoint === null ? null : Math.min(editor.outPoint, duration);
  if (inPoint !== null && outPoint !== null && inPoint >= outPoint) {
    return { ...editor, inPoint: null, outPoint: null };
  }
  return { ...editor, inPoint, outPoint };
}

/**
 * The editor block of the app's OWN autosave: repaired, not refused (the
 * ESCSUITE-173 / 255 split). Absent gives the defaults silently; one that
 * fails `validateEditorBlock` gives the defaults with one `console.warn`
 * naming the field, so it never blocks the restore. Otherwise sorted and
 * clamped to the length of `clips`.
 */
export function repairEditorBlock(
  raw: unknown,
  clips: Pick<Clip, 'timelinePosition' | 'duration'>[]
): EditorBlock {
  const defaults: EditorBlock = { inPoint: null, outPoint: null, markers: [] };
  if (raw === undefined) return defaults;
  const checked = validateEditorBlock(recoverSavedRange(raw));
  if (!checked.ok) {
    console.warn(`Dropped the saved range and markers: ${checked.reason}`);
    return defaults;
  }
  return clampEditorBlock(checked.editor, calculateTimelineDuration(clips as Clip[]));
}

/**
 * `repairEditorBlock` against the clips `setProject` will hold for `project`
 * (ESCSUITE-329): the same `ensureTimelineHasTracks` pass it runs, not the raw
 * saved clips. The migration can lengthen an overlay saved with a non-positive
 * duration to its dragged length (ESCSUITE-304), so a block clamped against the
 * saved clips would be held to a timeline shorter than the one on screen.
 */
export function repairEditorBlockForProject(raw: unknown, project: Project): EditorBlock {
  return repairEditorBlock(raw, ensureTimelineHasTracks(project).timeline.clips);
}

/**
 * Validate a project shape before anything downstream touches it, and only
 * then run the existing migration on it.
 *
 * `ensureTimelineHasTracks` assumes the shape it is handed — it reads
 * `timeline.tracks` and, on the migration branch, maps over `timeline.clips`
 * with no guards, so a malformed `.veditor` (or a host's `LOAD_PROJECT`
 * payload, which arrives with no validation of its own) throws partway
 * through. Both callers need to know *before* they act on the file: loading
 * one from disk resets the editor first, and the host integration channel has
 * no UI to show a thrown error in. So the shape checks below run first and
 * report a reason instead of throwing, and migration runs only once they
 * pass — on a shape it is now safe to walk.
 *
 * What is (and is not) checked, straight from the ticket: `timeline` must be
 * an object; `clips` must be an array (an absent `tracks` is exactly what the
 * migration branch already handles, so it is let through rather than
 * rejected); every clip needs a unique string `id`; and after migration has
 * run, every clip's `trackId` must be a string naming a track that survived
 * migration. A clip's `sourceVideoId` is never checked here — media is
 * re-linked separately, so a clip pointing at a video the load has not
 * brought back yet is not this function's business. `resolution`, if
 * present, must be an object with finite integer `width` and `height` both
 * between 2 and 8K (ESCSUITE-152) — an unvalidated `{width:0,height:0}` used
 * to reach `VideoEncoder.configure` through the default `'project'` export
 * preset and fail deep inside the exporter instead of at the door. An
 * *absent* `resolution` is not rejected: that is exactly what
 * `ensureTimelineHasTracks`'s own migration default (1920x1080, below)
 * already handles, unchanged by this ticket.
 * A clip's `crop`, if present, must be four finite insets >= 0 leaving
 * something on each axis (ESCSUITE-6) — `core/clipCrop.ts`'s `isValidCrop`.
 * An *absent* crop is every clip in every project written before that ticket
 * and is not checked at all; a malformed one would otherwise reach
 * `croppedSourceRect` and, via a source rect of the wrong sign, `drawImage`.
 * A clip's `transform`, if present, must be six finite numbers with a
 * `scaleX`/`scaleY` strictly greater than zero (ESCSUITE-173) — neither the
 * inspector's range inputs nor the resize handles can ever produce a scale
 * that small (both floor at 0.1), but nothing short of this check stopped a
 * `.veditor`, a host payload or a headless job spec from carrying one, and
 * `core/cropDrag.ts`'s `sourceDelta` divides by it. An *absent* transform is
 * left untouched, to whatever default the caller (the migration below, or a
 * headless render) supplies.
 * Every `tracks` entry must be an object, and a legacy `textOverlays` /
 * `shapeOverlays` that is present and not falsy must be a list of objects
 * whose `text` / `type` is a string (ESCSUITE-294): those are what the
 * migration reads, and each used to throw a TypeError out of it.
 *
 * `editorInput` is the file's `editor` block, which sits BESIDE the project
 * and not inside it (ESCSUITE-245): validated by name with `validateEditorBlock`
 * (refused when malformed, since a file is untrusted input), clamped to the
 * migrated timeline and returned as `editor`. Absent in, absent out — the
 * caller keeps the defaults. The host's `LOAD_PROJECT` and the headless entry
 * pass none and ignore the field.
 */
export function parseProject(input: unknown, editorInput?: unknown): ParseProjectResult {
  if (!input || typeof input !== 'object') {
    return { ok: false, reason: 'Not a project file' };
  }

  const candidate = input as Partial<Project>;

  if (candidate.resolution !== undefined && !isValidResolution(candidate.resolution)) {
    return {
      ok: false,
      reason: 'Project resolution must be an object with a whole-number width and height, both between 2 and 7680x4320 (8K)',
    };
  }

  const timeline = candidate.timeline as Partial<Project['timeline']> | undefined;

  if (!timeline || typeof timeline !== 'object') {
    return { ok: false, reason: 'Project has no timeline' };
  }

  // An absent (or empty) `tracks` is what ensureTimelineHasTracks's migration
  // branch is for — only a `tracks` that exists and is not an array is bad.
  if (timeline.tracks !== undefined && !Array.isArray(timeline.tracks)) {
    return { ok: false, reason: 'Timeline tracks is not a list' };
  }

  if (!Array.isArray(timeline.clips)) {
    return { ok: false, reason: 'Timeline has no clips list' };
  }

  // ESCSUITE-294. The migration reads every track's id and index, and folds
  // each legacy overlay into a clip by reading its `text` / `type` as a
  // string, so a null track or a malformed legacy entry threw a TypeError out
  // of `ensureTimelineHasTracks` instead of being refused. Only what that walk
  // needs is checked: a legacy entry's other fields were never validated and
  // a real old file is not refused for them now.
  for (const [i, track] of (timeline.tracks ?? []).entries()) {
    if (!isRecord(track)) {
      return { ok: false, reason: `timeline.tracks[${i}] must be an object` };
    }
    // ESCSUITE-293: the caption-track marker. Absent is every ordinary track.
    if (track.kind !== undefined && track.kind !== 'captions') {
      return { ok: false, reason: `timeline.tracks[${i}].kind must be 'captions'` };
    }
    // ESCSUITE-473: a caption track's language. Absent on every older file.
    if (track.language !== undefined && !isLanguageTag(track.language)) {
      return { ok: false, reason: `timeline.tracks[${i}].language must be a BCP 47 language tag` };
    }
  }
  const legacyProblem = legacyOverlaysProblem(timeline.textOverlays, 'textOverlays', 'text')
    ?? legacyOverlaysProblem(timeline.shapeOverlays, 'shapeOverlays', 'type');
  if (legacyProblem) {
    return { ok: false, reason: legacyProblem };
  }

  const seenClipIds = new Set<string>();
  for (const clip of timeline.clips) {
    const candidate = clip as Partial<Clip> | null;
    const id = candidate?.id;
    if (typeof id !== 'string') {
      return { ok: false, reason: 'A clip is missing an id' };
    }
    if (seenClipIds.has(id)) {
      return { ok: false, reason: `Duplicate clip id: ${id}` };
    }
    seenClipIds.add(id);

    // ESCSUITE-6. Checked here rather than after migration because migration
    // never touches `crop` — unlike `trackId`, which it can supply.
    if (candidate?.crop !== undefined && !isValidCrop(candidate?.crop)) {
      return { ok: false, reason: `Clip "${id}" has an invalid crop` };
    }
    // ESCSUITE-355. Absent is every clip that is not part of a take, and every
    // clip of a project written before links existed; anything else must be
    // an id the store can compare.
    if (
      candidate?.linkGroupId !== undefined &&
      (typeof candidate.linkGroupId !== 'string' || candidate.linkGroupId === '')
    ) {
      return { ok: false, reason: `Clip "${id}" has an invalid linkGroupId` };
    }

    // ESCSUITE-304 (review round 1): an overlay a pre-fix trim drove to a
    // length at or below zero is repaired by the migration to the length the
    // drag asked for, so the three refusals below see the repaired values.
    // Every other shape reaches them as it is.
    // `candidate` is not null here: the id check above has returned for it.
    const present = candidate as Partial<Clip>;
    const dragged = trimDrivenLength(present);
    const timed: Partial<Clip> = dragged === null ? present : { ...present, startTime: 0, endTime: dragged, duration: dragged };

    // ESCSUITE-257. A clip with no positive duration gives a timeline of zero
    // or negative length, which the exporters cannot mix or encode. An absent
    // `timelinePosition` is left to the migration's sequential default.
    if (typeof timed.duration !== 'number' || !Number.isFinite(timed.duration) || timed.duration <= 0) {
      return { ok: false, reason: `Clip "${id}" has an invalid duration` };
    }
    if (
      present.timelinePosition !== undefined &&
      (typeof present.timelinePosition !== 'number' || !Number.isFinite(present.timelinePosition))
    ) {
      return { ok: false, reason: `Clip "${id}" has an invalid timelinePosition` };
    }
    // ESCSUITE-302. The source trim points, read on every frame as
    // `startTime + clipTime`. Every clip the app writes carries both (0 and the
    // duration for an overlay or an image), and the migration supplies neither,
    // so an absent one is refused too: it would read the source at NaN. Their
    // difference is not checked against `duration` here: an overlay's pair is
    // repaired to 0 / duration by `repairExtendableClipPairs` in the migration
    // below (ESCSUITE-304), which these two checks never pre-empt for a file
    // the app wrote — its trims kept `duration === endTime - startTime`, so a
    // positive duration means `endTime > startTime`, and the one shape whose
    // duration is not positive was repaired into `timed` above.
    const { startTime, endTime } = timed;
    if (typeof startTime !== 'number' || !Number.isFinite(startTime) || startTime < 0) {
      return { ok: false, reason: `Clip "${id}" has an invalid startTime` };
    }
    if (typeof endTime !== 'number' || !Number.isFinite(endTime) || endTime <= startTime) {
      return { ok: false, reason: `Clip "${id}" has an invalid endTime` };
    }

    // ESCSUITE-471. Absent is every clip never sped and every clip of a
    // project written before speeds existed, which opens exactly as it did.
    // A present one must be in range, on a media clip, and agree with the
    // clip's length: the app writes `duration` as the source span over the
    // speed, and a hand-made file (a headless job spec) that left `duration`
    // at the unsped length would otherwise play the source at one rate and
    // lay the clip out at another.
    if (present.speed !== undefined) {
      if (!isValidClipSpeed(present.speed)) {
        return { ok: false, reason: `Clip "${id}" has an invalid speed: it must be a number from ${MIN_CLIP_SPEED} to ${MAX_CLIP_SPEED}` };
      }
      if (present.overlayType && present.speed !== 1) {
        return { ok: false, reason: `Clip "${id}" is an overlay and cannot have a speed` };
      }
      // A speed of 1 (written by hand: the app drops the key) is no speed, so
      // its clip is held to nothing a clip without one is not, and an
      // overlay's pair is left to `repairExtendableClipPairs` as before.
      const expected = sourceSpanToTimeline(startTime, endTime, present.speed);
      if (
        present.speed !== 1 &&
        Math.abs((timed.duration as number) - expected) > SPEED_DURATION_TOLERANCE * Math.max(1, expected)
      ) {
        return {
          ok: false,
          reason: `Clip "${id}" has speed ${present.speed}, so its duration must be (endTime - startTime) / speed = ${expected}`,
        };
      }
    }

    // ESCSUITE-173. Checked here, against the RAW input, for the same reason
    // as `crop`: the migration branch that runs when `tracks` already exists
    // leaves a clip's `transform` untouched (only the trackless-migration
    // branch supplies a default, and only when the field is falsy — an
    // invalid non-empty object would survive it), so an invalid transform is
    // not something migration can be trusted to repair.
    if (candidate?.transform !== undefined && !isValidTransform(candidate?.transform)) {
      return { ok: false, reason: `Clip "${id}" has an invalid transform` };
    }
  }

  let editorChecked: { ok: true; editor: EditorBlock } | undefined;
  if (editorInput !== undefined) {
    const checked = validateEditorBlock(editorInput);
    if (!checked.ok) return checked;
    editorChecked = checked;
  }

  const migrated = ensureTimelineHasTracks(candidate as Project);
  const trackIds = new Set(migrated.timeline.tracks.map((track) => track.id));

  for (const clip of migrated.timeline.clips) {
    if (typeof clip.trackId !== 'string' || !trackIds.has(clip.trackId)) {
      return {
        ok: false,
        reason: `Clip "${clip.id}" is on a track that does not exist: ${String(clip.trackId)}`,
      };
    }
  }

  return {
    ok: true,
    project: migrated,
    ...(editorChecked && {
      editor: clampEditorBlock(editorChecked.editor, calculateTimelineDuration(migrated.timeline.clips)),
    }),
  };
}

export { ensureTimelineHasTracks };
