// Core data types for the video editor

// Shared types - imported from shared package
import type {
  MediaType,
  MediaSource,
  WaveformPeak,
  SourceVideo,
  RecordingRole,
  OverlayPlacement,
} from '@escapesuite/shared/types'

import type { CaptionCue, CaptionStyle } from '../core/captions'
import type { TimeRange } from '../core/silenceDetection'
import type { SilenceRangeSummary } from './silenceRange'

// Re-export shared types
export type { MediaType, MediaSource, WaveformPeak, SourceVideo, RecordingRole, OverlayPlacement }

// Default duration for images when added to timeline (seconds)
export const DEFAULT_IMAGE_DURATION = 5;

// Resolution presets for project canvas dimensions. The key is what the
// picker's <select> stores as an option value (and what e2e specs select by).
// Each entry is a bare size, the shape `project.resolution` has, and a project
// file stores only that size, so a saved project picks its preset back up by
// size alone and a size no preset has shows as "Custom". Portrait and square
// (ESCSUITE-535) are 1080 wide, the size the short-form and feed formats they
// are named for are usually posted at.
export const RESOLUTION_PRESETS = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
  '1440p': { width: 2560, height: 1440 },
  '4K': { width: 3840, height: 2160 },
  'portrait-9x16': { width: 1080, height: 1920 },
  'square-1x1': { width: 1080, height: 1080 },
  'portrait-4x5': { width: 1080, height: 1350 },
} as const;

export type ResolutionPresetKey = keyof typeof RESOLUTION_PRESETS;

/** What the resolution picker calls each preset, before its size in brackets. */
export const RESOLUTION_PRESET_LABELS: Record<ResolutionPresetKey, string> = {
  '720p': '720p',
  '1080p': '1080p',
  '1440p': '1440p',
  '4K': '4K',
  'portrait-9x16': 'Portrait 9:16 — Shorts, Reels',
  'square-1x1': 'Square 1:1',
  'portrait-4x5': 'Portrait 4:5',
};

// Blend modes for video compositing
export type BlendMode =
  | 'normal'      // Default - top layer covers bottom
  | 'multiply'    // Darkens
  | 'screen'      // Lightens
  | 'overlay'     // Combines multiply and screen
  | 'darken'      // Takes minimum
  | 'lighten'     // Takes maximum
  | 'difference'  // Absolute difference
  | 'add';        // Additive blending

// Transform properties for PiP positioning
export interface ClipTransform {
  x: number;        // Horizontal position (0-1, where 0.5 = center)
  y: number;        // Vertical position (0-1, where 0.5 = center)
  scaleX: number;   // Horizontal scale (1 = 100%)
  scaleY: number;   // Vertical scale (1 = 100%)
  rotation: number; // Rotation in degrees (future use)
  opacity: number;  // 0-1
  scaleLocked?: boolean;  // Lock aspect ratio during resize (default: true)
}

// Default transform (full frame, centered)
export const DEFAULT_TRANSFORM: ClipTransform = {
  x: 0.5,
  y: 0.5,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  opacity: 1,
  scaleLocked: true,
};

// Visual effects for clips
export interface ClipEffects {
  blur: number; // Blur amount in pixels (0 = no blur, up to ~50px)
}

// Default effects (no effects applied)
export const DEFAULT_EFFECTS: ClipEffects = {
  blur: 0,
};

// ============================================
// KEYFRAME ANIMATION SYSTEM
// ============================================

// Easing functions for interpolation
export type EasingType =
  | 'linear'
  | 'ease-in'
  | 'ease-out'
  | 'ease-in-out'
  | 'ease-in-quad'
  | 'ease-out-quad'
  | 'ease-in-out-quad'
  | 'ease-in-cubic'
  | 'ease-out-cubic'
  | 'ease-in-out-cubic';

// A single keyframe for a numeric property
export interface Keyframe {
  time: number;         // Time relative to clip start (seconds)
  value: number;        // The value at this keyframe
  easing: EasingType;   // Easing to use when interpolating TO the next keyframe
}

// Animatable properties - these can have keyframes
export type AnimatableProperty =
  | 'x'
  | 'y'
  | 'scaleX'
  | 'scaleY'
  | 'rotation'
  | 'opacity'
  | 'blur'
  | 'volume';  // Audio volume (0-1)

// Animation preset types for quick setup
export type AnimationPresetType =
  | 'none'
  | 'fade'
  | 'slide-left'
  | 'slide-right'
  | 'slide-up'
  | 'slide-down'
  | 'scale'
  | 'scale-up'
  | 'scale-down'
  | 'pop'
  | 'blur';

// Animation configuration for a clip
export interface ClipAnimation {
  // Preset-based animations (Phase 1)
  in: {
    type: AnimationPresetType;
    duration: number;     // seconds
    easing: EasingType;
  };
  out: {
    type: AnimationPresetType;
    duration: number;     // seconds
    easing: EasingType;
  };
  // Custom keyframes (Phase 2) - keyed by property name
  // If keyframes exist for a property, they override presets
  keyframes: {
    [K in AnimatableProperty]?: Keyframe[];
  };
}

// Default animation (no animation)
export const DEFAULT_ANIMATION: ClipAnimation = {
  in: {
    type: 'none',
    duration: 0.5,
    easing: 'ease-out',
  },
  out: {
    type: 'none',
    duration: 0.5,
    easing: 'ease-in',
  },
  keyframes: {},
};

// Text overlay types
export type TextAlign = 'left' | 'center' | 'right';

// Text overlay data (stored in clip.textData for text overlay clips)
export interface TextOverlayData {
  text: string;
  // Position (0-1 normalized)
  x: number;
  y: number;
  // Styling
  fontFamily: string;
  fontSize: number;         // in pixels
  fontWeight: 'normal' | 'bold';
  fontStyle: 'normal' | 'italic';
  color: string;            // hex color
  backgroundColor: string;  // hex color with alpha, e.g. #00000080
  textAlign: TextAlign;
  // Transform
  rotation?: number;        // degrees
  scale?: number;           // multiplier (1 = 100%)
}

// Default text overlay data
export const DEFAULT_TEXT_OVERLAY_DATA: TextOverlayData = {
  text: 'Text',
  x: 0.5,
  y: 0.5,
  fontFamily: 'Arial',
  fontSize: 48,
  fontWeight: 'normal',
  fontStyle: 'normal',
  color: '#ffffff',
  backgroundColor: '#00000000',
  textAlign: 'center',
  rotation: 0,
  scale: 1,
};

// Shape overlay types
export type ShapeType = 'rectangle' | 'ellipse' | 'line' | 'arrow' | 'blur';

// Shape overlay data (stored in clip.shapeData for shape overlay clips)
export interface ShapeOverlayData {
  type: ShapeType;
  // Position (0-1 normalized)
  x: number;
  y: number;
  // Size (0-1 normalized)
  width: number;
  height: number;
  // Styling
  fillColor: string;        // hex color with alpha
  strokeColor: string;      // hex color
  strokeWidth: number;      // in pixels
  rotation: number;         // degrees
  // Blur effect (blurs the region underneath the shape)
  blurAmount?: number;      // blur radius in pixels (0 = no blur)
  /**
   * A redaction (ESCSUITE-565): a rectangle drawn as one opaque, solid colour,
   * so nothing under it reaches the preview or an export. Optional and
   * additive: absent (every shape before redactions, and every other shape)
   * means not a redaction, and only `true` makes one. While it is set the
   * store refuses any write that would let the picture underneath show
   * through, and the renderer draws the box at full opacity whatever the clip's
   * animation says. See `store/redaction.ts`.
   */
  redact?: boolean;
}

// Default shape overlay data
export const DEFAULT_SHAPE_OVERLAY_DATA: ShapeOverlayData = {
  type: 'rectangle',
  x: 0.5,
  y: 0.5,
  width: 0.2,
  height: 0.2,
  fillColor: '#000000ff',
  strokeColor: '#ffffff',
  strokeWidth: 0,
  rotation: 0,
  blurAmount: 0,
};

// Legacy overlay types, kept so an older project file can still be read.
//
// INPUT ONLY — write-never, read-once. Apart from `ensureTimelineHasTracks`
// normalising a missing array to `[]` first, `store/legacyOverlays.ts` is the only
// code that touches either array: `convertLegacyOverlays` turns them into ordinary
// overlay clips and empties them on every load path (`ensureTimelineHasTracks`, so
// every `setProject` caller) and in the headless render entry. Nothing in the app
// creates, renders, edits or selects a legacy overlay, and no loaded project still
// carries one — these types survive solely so an old file on disk still parses.
export interface TextOverlay {
  id: string;
  text: string;
  x: number;
  y: number;
  fontFamily: string;
  fontSize: number;
  fontWeight: 'normal' | 'bold';
  fontStyle: 'normal' | 'italic';
  color: string;
  backgroundColor: string;
  textAlign: TextAlign;
  startTime: number;
  endTime: number;
  opacity: number;
}

/** Input only — see `TextOverlay` above: converted to overlay clips and emptied on load. */
export interface ShapeOverlay {
  id: string;
  type: ShapeType;
  x: number;
  y: number;
  width: number;
  height: number;
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
  startTime: number;
  endTime: number;
  opacity: number;
  rotation: number;
}

// Overlay clip type - distinguishes overlay clips from media clips
export type OverlayType = 'text' | 'shape';

// Transition types
export type TransitionType =
  | 'none'
  | 'fade'           // Crossfade between clips
  | 'dissolve'       // Same as fade but with slight blur
  | 'wipe-left'      // Wipe from right to left
  | 'wipe-right'     // Wipe from left to right
  | 'wipe-up'        // Wipe from bottom to top
  | 'wipe-down'      // Wipe from top to bottom
  | 'slide-left'     // Slide out to left, slide in from right
  | 'slide-right'    // Slide out to right, slide in from left
  | 'slide-up'       // Slide out to top, slide in from bottom
  | 'slide-down';    // Slide out to bottom, slide in from top

export interface Transition {
  type: TransitionType;
  duration: number;   // Duration in seconds (typically 0.5 - 2.0)
}

// Default transition
export const DEFAULT_TRANSITION: Transition = {
  type: 'none',
  duration: 0.5,
};

// Individual track definition
export interface Track {
  id: string;
  name: string;
  index: number;    // Z-order: higher = rendered on top
  visible: boolean; // Can hide tracks
  locked: boolean;  // Prevent edits
  muted: boolean;   // Mute audio from this track
  volume: number;   // Audio volume level (0-1, where 1 = 100%)
  lastVolume?: number; // Remembered volume level when muted (for restoring on unmute)
  height: number;   // UI height in pixels
  /**
   * ESCSUITE-293: `'captions'` marks the one track caption imports land on
   * (named "Captions", created at the top on the first import and reused by
   * every later one) and the track the export dialog's sidecar reads. Absent
   * on every other track. The clips on it are ordinary text clips.
   */
  kind?: 'captions';
  /**
   * ESCSUITE-473: the language a caption track's text is in, as a BCP 47 tag
   * (`en-US`, `es`). Optional and additive: absent on every other track, on a
   * caption track whose language is not known (an imported file), and in every
   * older file, which opens unchanged. Set by "Transcribe to captions" (the
   * spoken language), by "Translate captions" on the track it makes (the
   * target) and on the source when the user confirmed its language. It names
   * the track's sidecar (`name.es.vtt`). `parseProject` refuses a present value
   * that is not a language tag.
   */
  language?: string;
}

export interface Clip {
  id: string;
  sourceVideoId: string;    // Empty string for overlay clips
  name: string;
  startTime: number;        // Trim start point in source video (seconds), 0 for overlays
  endTime: number;          // Trim end point in source video (seconds), same as duration for overlays
  duration: number;         // Calculated: (endTime - startTime) / speed — the clip's length on the timeline

  // Multi-track positioning
  trackId: string;          // Which track this clip is on
  timelinePosition: number; // Absolute position on timeline (seconds)

  // Compositing
  blendMode: BlendMode;
  transform: ClipTransform;
  effects: ClipEffects;

  // Animation (keyframes and presets)
  animation?: ClipAnimation;

  // Transition (applied at the end of this clip, transitioning to the next)
  transition: Transition;

  // Overlay-specific fields (only set for overlay clips)
  overlayType?: OverlayType;      // 'text' | 'shape' - undefined for media clips
  textData?: TextOverlayData;     // Text overlay content and styling
  shapeData?: ShapeOverlayData;   // Shape overlay content and styling

  // Mask and stroke (ESCSUITE-65). Static — never keyframed, never animated.
  // Media clips only: text and shape overlays have no drawn box either could
  // mean anything against. Absent means none for both.
  mask?: ClipMask;
  stroke?: ClipStroke;
  /**
   * Which rectangle of its source frame this clip shows (ESCSUITE-6). Static,
   * like `mask` and `stroke` — never keyframed — and media clips only. Absent
   * means the whole frame.
   */
  crop?: ClipCrop;
  /**
   * The clips edited as one with this one (ESCSUITE-355): every clip carrying
   * the same id. A take's parts get one when they are placed, so a split, a
   * delete, a ripple delete or a drag of one acts on all of them. Absent means
   * linked to nothing, which is every clip that is not part of a take. See
   * `store/linkedClips.ts`.
   */
  linkGroupId?: string;
  /**
   * How fast the clip plays its source (ESCSUITE-471): 0.25 to 4, where 2
   * plays two seconds of source per second of timeline. Media clips only.
   * Absent means 1, which is every clip never sped and every clip of a
   * project written before speeds existed. `duration` is the source span
   * divided by it. Read it through `clipSpeed` in `store/clipSpeed.ts`.
   */
  speed?: number;
}

/**
 * Which shape a media clip's picture is masked to (ESCSUITE-65).
 *
 * `'none'` exists so the inspector's `<select>` has a value for "no mask"; it is
 * never *stored* — `clip.mask === undefined` is how a clip says it has none, so
 * a clip that was never masked and one whose mask was removed are the same
 * object. `CLIP_MASK_KINDS` in `components/ClipEditor/clipEditorOptions.ts` is
 * the table the dropdown is built from, in the order the user sees.
 */
export type ClipMaskKind = 'none' | 'circle' | 'rounded';

/**
 * A media clip's mask: **static, and deliberately not keyframeable** (decision 4).
 *
 * Not a member of `ClipTransform`, because every field there is a number fed
 * through `getAnimatedValues` and every one of them is an `AnimatableProperty` —
 * an enum in there would put a non-interpolable value inside the interpolator
 * and force a `DEFAULT_TRANSFORM` change that every fixture and the migration in
 * `projectMigration.ts` reads. `kind` cannot be interpolated at all, so a
 * keyframed radius with a static kind would be a half-feature.
 */
export interface ClipMask {
  kind: ClipMaskKind;
  /**
   * Corner radius as a **fraction of the clip's shorter drawn side**, 0 to 0.5,
   * and read for `'rounded'` only (decision 2).
   *
   * A fraction rather than a pixel count for the same reason
   * `OVERLAY_MARGIN_FRACTION` is one (`utils/overlayPlacement.ts`): ARTIST has a
   * resolution-change dialog, and a pixel count would silently change the
   * rounding the moment the project resolution moved. 0.5 is a stadium; anything
   * above it is clamped to it by `core/clipMask.ts`.
   */
  radius?: number;
}

/**
 * A media clip's outline: the mask's own edge, or the picture's rectangle when
 * there is no mask (decision 6).
 *
 * The words are `ShapeOverlayData`'s (`strokeColor` / `strokeWidth`, defaulting
 * to `'#ffffff'` / `0`) so the two vocabularies read alike, but this is its own
 * object on the clip: a shape overlay's stroke belongs to its drawn shape, a
 * media clip's belongs to its mask.
 */
export interface ClipStroke {
  /** Any CSS colour string, stored as given — including the `rgba()` ESCAPECRAFT hands over. */
  color: string;
  /**
   * Line width as a **fraction of the frame width**, resolved against the
   * canvas at draw time. ESCAPECRAFT's border is 3 px *of a 1280-wide canvas*,
   * and a pixel count would change meaning at another resolution. 0 is no
   * stroke, but the inspector writes `undefined` rather than `{ width: 0 }`.
   */
  width: number;
}

/** The corner radius a mask starts at when the user first picks "Rounded Rectangle". */
export const DEFAULT_CLIP_MASK_RADIUS = 0.05;

/**
 * The colour a stroke starts at, and what an `<input type="color">` shows for a
 * stored colour it cannot represent — `ShapeOverlayData`'s own stroke default.
 */
export const DEFAULT_CLIP_STROKE_COLOR = '#ffffff';

/**
 * A media clip's crop: one inset per edge, as a **fraction of the source
 * frame** (ESCSUITE-6).
 *
 * Fractions rather than source pixels for the same reason `ClipMask.radius` and
 * `ClipStroke.width` are fractions: a `.veditor` outlives the numbers it was
 * written with. `core/projectManager.ts`'s `resolveMetaDimensions` re-probes a
 * saved source's width and height whenever the file's own `meta` is not usable,
 * so a crop stored in pixels would silently mean something different after that
 * load, while a fraction means the same thing whatever the probe reports.
 *
 * `undefined` means no crop; `{ left: 0, top: 0, right: 0, bottom: 0 }` is
 * normalised to `undefined` by the inspector, so a clip that was never cropped
 * and one whose crop was reset are the same object.
 *
 * Valid when every inset is a finite number >= 0, `left + right < 1` and
 * `top + bottom < 1`. `core/clipCrop.ts`'s `isValidCrop` is that check and
 * `store/projectMigration.ts`'s `parseProject` is its one caller.
 */
export interface ClipCrop {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * One part of a handed-over take, ready to be placed on the timeline
 * (ESCSUITE-14).
 *
 * A take used to be one file. Since ESCAPECRAFT can record the webcam as its
 * own track it can be several `SourceVideo`s sharing a `takeId`, and this is
 * what the host handoff reduces each of them to before the store places it:
 * enough to build a clip, and nothing about roles or storage.
 */
export interface TakeClipPart {
  /** The media library entry this clip plays. */
  sourceVideoId: string;
  /** The clip's name — the part's own, so the webcam half says so. */
  name: string;
  /** The part's length in seconds, already resolved against its blob. */
  duration: number;
  /** Seconds after the take's start at which this part's first frame was captured. */
  startOffset: number;
  /** The part's own frame size, for the overlay-placement conversion. */
  width: number;
  height: number;
  /**
   * `'audio'` for a part with no picture — a take's microphone and system-audio
   * companions (ESCSUITE-14 slice 3). Absent, like `'video'`, means the part is
   * drawn.
   *
   * It is a field of its own rather than a reading of `width === 0` because two
   * decisions turn on it and neither should be inferred from a consequence
   * (ESCSUITE-71): an audio clip takes no picture transform, and the rectangle
   * the webcam corner is measured against is the take's *picture*, whatever
   * order the parts arrive in. The same three roles the rest of the handoff
   * stays clear of — this says "no picture", not which capture it came from.
   */
  mediaType?: 'video' | 'audio';
  /**
   * Where the webcam overlay sat while recording. Set on the **part it applies
   * to** — the take's webcam half — even though it is stored on the take's
   * primary, so the store needs to know nothing about roles: a part that
   * carries one is seeded from it, and every other part gets the default
   * transform.
   */
  overlayPlacement?: OverlayPlacement;
}

export interface Timeline {
  tracks: Track[];
  clips: Clip[];
  // Legacy overlays from an older ARTIST version. Input only, and read only by
  // `convertLegacyOverlays`, which turns them into overlay clips and empties them on
  // load and on headless render. Nothing writes them, so on a loaded project both
  // are always [].
  textOverlays: TextOverlay[];
  shapeOverlays: ShapeOverlay[];
  duration: number;         // Max of (clip.timelinePosition + clip.duration)
}

export interface Project {
  id: string;
  name: string;
  created: number;
  modified: number;
  resolution: { width: number; height: number };
  timeline: Timeline;
}

// Undoable state (things that can be undone)
export interface UndoableState {
  project: Project;
  sourceVideos: SourceVideo[];
  /**
   * The in/out points and markers, on the entry of an edit that moved them
   * ("Remove silences" with "Move everything after each cut", ESCSUITE-434):
   * undo and redo across that entry restore the points, and put each marker
   * it holds back at its time there (a marker added or removed since stays
   * so). Absent on every other entry, which leaves them as they are.
   */
  editor?: EditorBlock;
  /**
   * The markers the step this entry stands beside brought with it (a take's
   * marks, ESCSUITE-578), as they stood when the entry was made. Undo across
   * the step takes them off and redo puts them back; every other marker is
   * left as it is, since adding or changing one records no step. Absent on
   * every other entry.
   */
  addedMarkers?: Marker[];
  /**
   * The marker the step this entry stands beside deleted (ESCSUITE-732), the
   * reverse of `addedMarkers`: undo across the step puts it back with its
   * time, label and colour, and redo takes it off again. Absent on every other
   * entry.
   */
  removedMarkers?: Marker[];
}

// Keyframe panel UI state
export interface KeyframePanelState {
  isOpen: boolean;
  position: { x: number; y: number };
  size: { width: number; height: number };
  selectedProperty: AnimatableProperty | null;
  graphZoom: number;  // 1 = 100%, 2 = 200%, etc.
}

export const DEFAULT_KEYFRAME_PANEL_STATE: KeyframePanelState = {
  isOpen: false,
  position: { x: 100, y: 100 },
  size: { width: 700, height: 520 },
  selectedProperty: null,
  graphZoom: 1,
};

// Tool types for timeline editing
export type ToolType = 'select' | 'razor' | 'ripple';

/** The "Remove silences" review's state (ESCSUITE-403); see `EditorState.silenceReview`. */
export interface SilenceReview {
  clipId: string;
  candidates: TimeRange[];
}

// Marker for timeline
export interface Marker {
  id: string;
  time: number;        // Position in seconds
  label: string;       // Optional label
  color: string;       // Marker color (hex)
}

/**
 * The editor state that lives outside `Project` but belongs in a saved file and
 * in the session autosave (ESCSUITE-245): the in/out points and the markers.
 * Deliberately not part of `Project` — that is the undoable document and the
 * headless kit's input.
 */
export interface EditorBlock {
  inPoint: number | null;
  outPoint: number | null;
  markers: Marker[];
}

/**
 * A clip's trim/position and animation as they stood when a timeline trim
 * gesture began — what `trimClip` (below) rebases every move of the gesture
 * from, rather than the clip's current, possibly-already-cropped state
 * (ESCSUITE-110 review round 1: rebasing from the live clip compounded a
 * crop on every mousemove and made an overshoot-and-return irrecoverable).
 * `animation` is `undefined` for a clip with no animation, same as
 * `Clip.animation` itself; `computeTrimUpdate`
 * (`components/Timeline/timelineGeometry.ts`) reads only the three geometry
 * fields and never `animation`.
 *
 * Declared once, here, since `trimClip` is a store action and `useTrimDrag`
 * (which builds one on every mousedown) already imports from the store;
 * `components/Timeline/timelineGeometry.ts`'s own `TrimOrigin` is a re-export
 * of this one rather than a second declaration of the same shape — a
 * component importing from the store is the allowed direction, not the
 * reverse.
 */
export interface TrimOrigin {
  startTime: number;
  endTime: number;
  timelinePosition: number;
  animation?: ClipAnimation;
  /** The clip's speed (ESCSUITE-471); absent means 1. A trim never changes it. */
  speed?: number;
}

// Store state types
/** How the built-in sample project went onto the timeline (`placeSampleProject`, ESCSUITE-618). */
export type SamplePlacement = 'placed' | 'placed-without-caption';

export interface EditorState {
  // Project
  project: Project;

  // Source videos library
  sourceVideos: SourceVideo[];

  // Playback state
  currentTime: number;
  isPlaying: boolean;
  /**
   * How many seeks have happened (ESCSUITE-287): `seekTo`, a marker jump and a
   * project reset each add one; the render loop's own `setCurrentTime` writes
   * add none. The loop compares it at a pause, so a seek in the same batch
   * wins even when it lands on the time the store already held. A count, not a
   * position: only whether it moved matters.
   */
  seekSequence: number;
  /**
   * Where the last `exact` seek put the playhead (ESCSUITE-670), or null after
   * any other `seekTo`. It counts only while `currentTime` still equals it, so
   * a writer that moves the playhead another way has nothing to clear.
   */
  exactSeekTime: number | null;

  // Selection state
  selectedClipId: string | null;
  selectedClipIds: Set<string>;        // Multi-select set
  selectedTrackId: string | null;

  // Clipboard (for copy/paste)
  clipboard: Clip[] | null;

  // In/Out points for section selection
  inPoint: number | null;
  outPoint: number | null;

  // UI state
  zoom: number;
  snapEnabled: boolean;
  snapThreshold: number; // in pixels
  activeTool: ToolType;
  loopPlayback: boolean;
  /**
   * While true, the preview plays straight on and stops at the timeline's end,
   * as with loop playback off: no loop, no in/out region (ESCSUITE-462). Set
   * by Remove silences' Play for its span only, so a pause past the out point
   * or near the end is heard where it is; `loopPlayback` and the in/out points
   * are never touched. View state: not in the project, the undo history or a
   * saved file.
   */
  loopSuspended: boolean;
  /**
   * While true, the preview plays without sound: every timeline clip stays
   * silent, whatever its track's mute and volume say (ESCSUITE-515). Set by
   * "Record voice-over" for its recording only, unless the user chose to hear
   * the timeline, so the microphone does not pick the timeline up. View state:
   * not in the project, the undo history or a saved file.
   */
  previewMuted: boolean;
  /**
   * The clip the preview's **crop mode** is open on (ESCSUITE-157), or null.
   *
   * A latch: every reader requires it to name the *selected* clip
   * (`components/Preview/cropOverlay.ts`'s `cropTarget`), so selecting another
   * clip, deselecting, deleting the clip, loading another project and undoing
   * the clip away all hide crop mode at once. The store also clears it when
   * `selectedClipId` moves off its clip (`store/toolLatches.ts`, ESCSUITE-500),
   * so reselecting the clip shows crop mode closed. View state — not in the
   * project, not in the undo history, not in a saved file.
   */
  cropClipId: string | null;
  /**
   * The clip the preview's **Zoom to region** tool is open on (ESCSUITE-475),
   * or null. A latch exactly like `cropClipId`: the tool shows only while it
   * names the selected clip (`components/Preview/zoomRegionTarget.ts`'s
   * `zoomRegionTarget`), and the store clears it when `selectedClipId` moves
   * off its clip (`store/toolLatches.ts`, ESCSUITE-500).
   * View state — not in the project, the undo history or a saved file.
   */
  zoomRegionClipId: string | null;
  /**
   * The "Remove silences" review (ESCSUITE-403), or null while closed: the
   * clip it was opened on and the cuts still on the list, in timeline
   * seconds, which the timeline draws as bands. View state, like `cropClipId`:
   * not in the project, the undo history or a saved file.
   */
  silenceReview: SilenceReview | null;
  markers: Marker[];

  // Keyframe panel state
  keyframePanelState: KeyframePanelState;

  // Undo/Redo history
  history: {
    past: UndoableState[];
    future: UndoableState[];
  };

  // Actions - Project
  setProject: (project: Project) => void;
  resetProject: () => void;
  /**
   * Change the project canvas, as one undo step. With `refitFittedClips`
   * (what the resolution picker passes, ESCSUITE-535) every media clip whose
   * scale is its Fit to Canvas scale on the old canvas gets the Fit to Canvas
   * scale of the new one, so it stays wholly in the frame; anything else
   * keeps its transform (see `refitClipsToResolution`). With `refitText`
   * (ESCSUITE-599, also the picker's) every text clip's font scales with the
   * frame's shorter side and every caption is rewrapped to the new width
   * (see `refitTextClipsToResolution`).
   */
  setProjectResolution: (width: number, height: number, options?: { refitFittedClips?: boolean; refitText?: boolean }) => void;

  // Actions - Source videos
  addSourceVideo: (video: SourceVideo) => void;
  /**
   * Place the built-in sample project (ESCSUITE-611) around `source`, the
   * sample's file, already added to the library: the clip, a caption, a Redact
   * box and a marker, as one undo step. `'placed-without-caption'` when the
   * Captions track is locked, which takes no caption (ESCSUITE-618); `false`,
   * writing nothing, when the editor already holds other work (see
   * `sampleProjectFields`).
   */
  placeSampleProject: (source: SourceVideo) => SamplePlacement | false;
  /**
   * Permanently remove a batch of sources whose bytes are already gone from
   * storage — NOT undoable (ESCSUITE-149).
   *
   * Every caller that removes a source deletes its bytes from IndexedDB
   * itself first (`components/VideoUploader.tsx`'s per-item Remove, Clear
   * Unused and Clear All — ESCSUITE-154), so an undo that restored the
   * `SourceVideo` would restore a tile nothing can play, place or export
   * again. This records no undo step of its own — same as
   * `setSourceThumbnail` — and, because the clear can reach back past edits
   * already on the undo stack, it also scrubs every existing past/future
   * snapshot so no later undo/redo can resurrect these ids either. One state
   * write for the whole batch (a batch of one, for the per-item Remove):
   * removes the sources, drops any clip that referenced one, prunes the
   * clipboard and the selection, and revokes each removed source's `blob:`
   * thumbnail. Unlike the `removeSourceVideo` this replaced, it is not
   * all-or-nothing on a locked track — it trusts the caller to have already
   * filtered locked ids out, which every caller does (ESCSUITE-84).
   */
  removeSourceVideosPermanently: (ids: string[]) => void;
  /**
   * Put a rebuilt thumbnail handle on a source that has none — NOT undoable
   * (ESCSUITE-117).
   *
   * A source restored by undo comes back with `thumbnailUrl: undefined`, because
   * ESCSUITE-113 scrubs the revoked handle out of the history snapshots. The
   * media library reads the *stored* thumbnail again and hands the fresh handle
   * back through here. That is a repair, not an edit: it records no undo step.
   *
   * Refuses — and revokes the URL it was handed — when the source already has a
   * different live handle: the rebuild lost a race with a real load, and the
   * library's own handle is the one on screen. An id naming no source, or the
   * same URL again, changes nothing (and, having minted nothing, frees nothing).
   */
  setSourceThumbnail: (id: string, thumbnailUrl: string) => void;

  // Actions - Tracks
  addTrack: (name?: string) => Track;
  removeTrack: (trackId: string) => void;
  /**
   * Merge `updates` into a track. `skipHistory` (ESCSUITE-242) is the gesture
   * flag the volume slider's `useSliderGesture` hands it — a drag's first write
   * pushes, the rest skip. Returns whether it wrote: an id that names no track
   * is refused, with no write and no undo entry.
   */
  updateTrack: (trackId: string, updates: Partial<Track>, skipHistory?: boolean) => boolean;
  reorderTracks: (trackIds: string[]) => void;

  // Actions - Clips
  /**
   * `marks` (ESCSUITE-577) are a take's marks when it is added from the
   * library: each becomes a "Mark N" marker where the clip lands (`position`,
   * or the playhead) plus that time, in the same `set`, exactly as
   * `placeTakeOnTimeline` places them, and the add's undo entry carries them as
   * `addedMarkers` (ESCSUITE-578), so undo takes them off and redo puts them
   * back. A refused clip (a locked track) adds no marker either.
   */
  addClipToTimeline: (clip: Omit<Clip, 'trackId' | 'timelinePosition' | 'blendMode' | 'transform' | 'effects' | 'transition'>, trackId?: string, position?: number, marks?: readonly number[]) => void;
  /**
   * Place every part of a handed-over take, in one undo step.
   *
   * The first part takes the track a drop from the media library would take;
   * each one after it gets a new track above the last, which is what puts the
   * webcam over the screen. Positions are measured from the end of whatever the
   * timeline already holds, so a handoff into a session with work in it appends
   * rather than lands on top. An empty list places nothing and records nothing.
   *
   * `marks` are the moments the presenter marked while recording
   * (ESCSUITE-567), seconds from the take's start: each becomes a marker
   * labelled "Mark N" at the take's start plus that time, in the same `set`.
   * Markers are not edits, so the undo step this records takes the clips back
   * and leaves the markers, as it would any marker added by hand.
   */
  placeTakeOnTimeline: (parts: TakeClipPart[], marks?: readonly number[]) => void;
  /**
   * `alone` (ESCSUITE-355) acts on `clipId` only. Without it every clip linked
   * to `clipId` is removed. Clips following each row's last deleted part and
   * their partners shift together by up to the group's timeline span. A direct
   * follower stops at the cut's start, and every mover stops at zero or a
   * stationary predecessor. Returns false and changes nothing
   * for a missing clip, a lock or no room to move the linked clips.
   */
  rippleDeleteClip: (clipId: string, alone?: boolean) => boolean;
  /**
   * Cut `ranges` (timeline seconds) out of every row `clipId` and the clips
   * linked to it sit on (`linkedRows`), and close the gaps there, as one undo step
   * (ESCSUITE-403, "Remove silences"). Each row moves by the same time at the
   * same timeline time, so a take's parts stay in step; other rows stay put,
   * as a ripple delete leaves them. Refused whole (`false`, nothing written)
   * when any of those rows is locked, the clip is not there, or no range
   * holds any time. See `store/rippleRanges.ts`.
   *
   * `moveEverything` (ESCSUITE-434) also moves every other unlocked row, the
   * markers and the in/out points by the time cut before them; a clip there
   * that a range crosses is shortened, not split. A locked row other than the
   * take's, and any row linked to one, stays put. Still one undo step, markers and points included.
   */
  removeTimeRanges: (clipId: string, ranges: readonly TimeRange[], moveEverything?: boolean) => boolean;
  /**
   * "Silence section" (ESCSUITE-612), as one undo step: every media clip
   * with sound that `start`–`end` (timeline seconds) crosses, on every track,
   * is cut at the range's edges and the piece inside made silent (one volume
   * keyframe of 0); every caption cue wholly inside the range is removed, and
   * the cues that cross an edge are kept and selected for the user to edit.
   * The in and out points are cleared, and undo brings them back (ESCSUITE-675).
   * Refused whole, writing nothing, when a clip it would change is on a locked
   * track. See `store/silenceRange.ts`.
   */
  silenceRange: (start: number, end: number) => SilenceRangeSummary;
  /**
   * **A refused write says so** (ESCSUITE-87).
   *
   * Every action declared `=> boolean` below — the eleven that take a trailing
   * `skipHistory`, plus `moveClipToTrack`, which is the first write of the clip
   * drag's two-write commit, and `removeClipKeyframe`, whose caller *announces*
   * the removal (ESCSUITE-88) — answers `true` when it wrote and `false` when it
   * wrote nothing: the ESCSUITE-84 lock guard refused the clip's track, or
   * (`shiftClipsAfter` alone) the delta was zero. `false` means **no state
   * changed and no undo entry was pushed**; `true` means **the action was not
   * refused — it ran and pushed its undo entry, or skipped it because it was
   * asked to** — and NOT that any value is now different: writing a clip the
   * position it already holds runs, records an entry and answers `true`.
   *
   * A third reason joined the first two with ESCSUITE-101: **nothing to do**.
   * `pasteClips` started this (ESCSUITE-100, below) refusing when a clone's
   * track is no longer on the timeline; `deleteSelectedClips` refuses when its
   * selection names no clip actually on the timeline, or when every one that
   * does sits on a locked track; `muteSelectedClips`/`unmuteSelectedClips`
   * refuse when every relevant track already has the mute state being asked
   * for; `removeClipKeyframe` — already in this list for the lock — refuses
   * for three more reasons that have nothing to do with the lock: an unknown
   * clip, a property the clip has no keyframes on, or no keyframe within
   * `KEYFRAME_TIME_EPSILON` of the given time; and `removeClipFromTimeline`
   * (ESCSUITE-115) and `rippleDeleteClip` (ESCSUITE-693) both report a refusal
   * for an id that names no clip. ESCSUITE-172 gave the same "unknown id"
   * refusal to every other action in this file, `keyframeSlice.ts` and
   * `overlaySlice.ts` that maps over `clips` looking for one `clipId` and
   * answers `boolean`: an id matching nothing used to run the `set` anyway,
   * stamping `modified` and pushing an undo entry for an edit that touched
   * nothing — the gap the crop handle gesture's unmount-mid-drag flush reaches
   * for real, writing against a clip that has just been deleted.
   * `updateTextOverlayData`/`updateShapeOverlayData` guard on id **and**
   * `overlayType` together, mirroring their own `map`'s bypass, since a real
   * clip of the wrong overlay type is the same no-op as an unknown id. A fix
   * round widened this to two actions that used to return `void`:
   * `updateClipBlendMode` (its one caller is not a gesture and needed no
   * change) and `clearClipKeyframes`, which refuses for an unknown clip or one
   * with no animation at all — `removeClipKeyframe`'s own two non-lock
   * reasons, applied here because this action had no existence guard
   * whatsoever before. ESCSUITE-250 added a no-op patch: `updateTextOverlayData`
   * refuses when every field in the patch already equals the clip's
   * `textData`. All of them still mean exactly what `false` means
   * above: no state changed, no undo entry pushed.
   *
   * A caller that passes `skipHistory: true` to a *later* write of the same
   * gesture MUST look at it. `skipHistory` says "an earlier write of this
   * gesture already pushed the undo entry", and a refused write pushed nothing
   * — so a gesture that assumed its first write landed would hand `skipHistory`
   * to the write that did land and leave the whole gesture off the undo stack.
   * `hooks/useGestureHistory.ts` is the one mechanism that gets this right; the
   * gesture hooks go through its `commit`.
   */
  /** `alone` as on `rippleDeleteClip` (ESCSUITE-355). */
  removeClipFromTimeline: (clipId: string, alone?: boolean) => boolean;
  shiftClipsAfter: (trackId: string | undefined, afterTime: number, delta: number, skipHistory?: boolean) => boolean;
  updateClip: (clipId: string, updates: Partial<Clip>, skipHistory?: boolean) => boolean;
  /**
   * The one write a timeline trim goes through (`useTrimDrag`'s commit) —
   * split out of `updateClip` by ESCSUITE-110's review round 1, so
   * `updateClip` itself carries no animation logic for its other callers
   * (the mask/stroke handlers in `useClipEditorActions.ts`) to trip over.
   *
   * `edge` is which handle is being dragged, exactly as `useTrimDrag` already
   * tracks it — an explicit value, never inferred from which of `updates`'
   * fields happen to be present (round 1 flagged the inference this replaced
   * as untested on one of its two arms and, worse, ambiguous by
   * construction). `origin` is the clip's trim/position **and animation**
   * when the gesture began: every move rebases `origin.animation` fresh —
   * never the clip's current, possibly-already-cropped one — so the whole
   * gesture is idempotent and an outward move restores exactly what an
   * inward move over-cropped, however many moves came between. See the
   * implementation's own comment for the arithmetic.
   */
  trimClip: (
    clipId: string,
    edge: 'start' | 'end',
    updates: Partial<Clip>,
    origin: TrimOrigin,
    skipHistory?: boolean
  ) => boolean;
  /**
   * Split at `splitTime` seconds into the clip. Every clip linked to it that
   * spans the same timeline time is split there too, in the same undo step,
   * unless `alone` (ESCSUITE-355). A linked clip on a locked track is left
   * whole.
   */
  splitClip: (clipId: string, splitTime: number, alone?: boolean) => void;
  /**
   * Take `clipId` out of its link group (ESCSUITE-355). The last clip left in
   * a group is unlinked too. `false` for a clip that is not linked, or not on
   * the timeline; one undo step otherwise.
   */
  unlinkClip: (clipId: string) => boolean;
  /**
   * Play `clipId` at `speed` (ESCSUITE-471, `store/clipSpeed.ts`), and every
   * media clip linked to it with it, so a take's picture and sound stay in
   * step. Each keeps its source span; its length on the timeline becomes the
   * span divided by the speed, its keyframes stay on the source moments they
   * were on, and the clips after it on its rows (its partners' rows, and
   * every row a link reaches from them: `linkedRows`) move by the length
   * gained or lost. `false`, and nothing written, for a speed outside 0.25 to
   * 4, an overlay or an image, a clip already at that speed, a clip, partner
   * or clip it would move on a locked track, or a change that would overlap a
   * clip it does not move; one undo step otherwise.
   */
  setClipSpeed: (clipId: string, speed: number) => boolean;
  moveClipToTrack: (clipId: string, trackId: string) => boolean;
  setClipTimelinePosition: (clipId: string, position: number, skipHistory?: boolean) => boolean;
  updateClipTransform: (clipId: string, transform: Partial<ClipTransform>, skipHistory?: boolean) => boolean;
  updateClipBlendMode: (clipId: string, blendMode: BlendMode) => boolean;
  updateClipEffects: (clipId: string, effects: Partial<ClipEffects>, skipHistory?: boolean) => boolean;
  updateClipTransition: (clipId: string, transition: Partial<Transition>, skipHistory?: boolean) => boolean;
  updateClipAnimation: (clipId: string, animation: Partial<ClipAnimation>, skipHistory?: boolean) => boolean;
  setClipKeyframe: (clipId: string, property: AnimatableProperty, keyframe: Keyframe, skipHistory?: boolean) => boolean;
  removeClipKeyframe: (clipId: string, property: AnimatableProperty, time: number) => boolean;
  moveClipKeyframe: (clipId: string, property: AnimatableProperty, originalTime: number, newTime: number, skipHistory?: boolean) => boolean;
  clearClipKeyframes: (clipId: string, property?: AnimatableProperty) => boolean;
  duplicateClip: (clipId: string) => void;

  // Actions - Overlay Clips
  // Returns null when an explicit trackId is locked (ESCSUITE-84); an omitted
  // trackId can never land on one — findEmptyTrack already skips locked tracks.
  addTextOverlayClip: (textData?: Partial<TextOverlayData>, trackId?: string, position?: number, duration?: number) => Clip | null;
  addShapeOverlayClip: (shapeData?: Partial<ShapeOverlayData>, trackId?: string, position?: number, duration?: number) => Clip | null;
  /**
   * ESCSUITE-293: a caption file's cues as text clips on the one `kind:
   * 'captions'` track — created at the top ("Captions") on the first import,
   * appended to after. One write and one history entry for the whole file; the
   * selection is left alone. `null`, writing nothing, when that track is locked.
   *
   * ESCSUITE-442: `replace` first takes every text clip off that track (the
   * captions; a video or audio clip moved there stays), in the same write and
   * history entry, dropping any removed cue from the selection.
   * ESCSUITE-484: `replace: { before }` takes off only the text clips that
   * start before `before` seconds (a transcription cut short there): the
   * captions from that point on stay.
   */
  addCaptionCues: (
    cues: CaptionCue[],
    style: CaptionStyle,
    options?: { replace?: boolean | { before: number }; language?: string }
  ) => { trackId: string; added: number } | null;
  /**
   * ESCSUITE-473: a translation of the caption track `sourceTrackId` as a new
   * `kind: 'captions'` track marked with `language`, placed directly below the
   * source in the timeline (so it draws below it in the frame). Each entry of
   * `translations` names a source text clip and its translated text; the new
   * clip is a copy of that clip (its position, length, style and all) holding
   * the new text, so every cue keeps the source cue's start and end exactly.
   * `sourceLanguage`, when given, is written to the source track too (unless
   * it is locked). One write, one history entry, the selection untouched.
   * `null`, writing nothing, when the source track is gone or no named clip
   * is left on it.
   */
  addCaptionTranslation: (
    sourceTrackId: string,
    translations: Array<{ clipId: string; text: string }>,
    options: { language: string; trackName: string; sourceLanguage?: string }
  ) => { trackId: string; added: number } | null;
  /** `boolean` for the same reason as the clip actions above (ESCSUITE-87). */
  updateTextOverlayData: (clipId: string, textData: Partial<TextOverlayData>, skipHistory?: boolean) => boolean;
  updateShapeOverlayData: (clipId: string, shapeData: Partial<ShapeOverlayData>, skipHistory?: boolean) => boolean;
  /**
   * ESCSUITE-565: turn a shape overlay (the blur inspector's "Convert to
   * Redact") into a redaction of the same box — `toRedaction` in
   * `store/redaction.ts`. One write, one history entry. `false`, writing
   * nothing, for a clip that is not a shape overlay, is already a redaction or
   * sits on a locked track.
   */
  convertToRedaction: (clipId: string) => boolean;

  // Actions - Playback
  /**
   * The render loop's own writer of the playback position: its 200 ms
   * throttled writes, the loop-back, the end of the timeline and the pause.
   * Counts no seek. Everything else that moves the playhead calls `seekTo`.
   */
  setCurrentTime: (time: number) => void;
  /**
   * Move the playhead for the user (ESCSUITE-287): a ruler or track click, a
   * marker, Home/End, a step, a scrub, a session restore. Writes `time` as
   * given — every caller already clamps to its own bounds — adds one to
   * `seekSequence`, and pushes no undo entry. `exact` asks the paused preview
   * for that time's own frame, however near the last one (`exactSeekTime`).
   */
  seekTo: (time: number, options?: { exact?: boolean }) => void;
  setIsPlaying: (playing: boolean) => void;

  // Actions - Selection
  setSelectedClipId: (id: string | null) => void;
  setSelectedTrackId: (id: string | null) => void;

  // Actions - Multi-Select
  toggleClipSelection: (clipId: string) => void;
  selectClipsInRange: (clipIds: string[]) => void;
  clearMultiSelection: () => void;
  moveSelectedClips: (deltaTime: number, deltaTrack: number) => void;
  /**
   * `moveSelectedClips` over the clips `clipIds` names rather than the
   * selection (ESCSUITE-355): the clip drag passes a clip and the clips linked
   * to it. Refuses (writes nothing) when any of them sits on, or would land
   * on, a locked track. `skipHistory` leaves the undo stack alone, for the
   * later steps of one gesture (ESCSUITE-661).
   */
  moveClips: (clipIds: ReadonlySet<string>, deltaTime: number, deltaTrack: number, skipHistory?: boolean) => void;
  /**
   * `boolean` since ESCSUITE-101, the same contract as `pasteClips` below:
   * `false` when the selection names no clip actually on the timeline (every
   * id a ghost — ESCSUITE-100's belt-and-braces shape, applied to the
   * selection instead of the clipboard) or when any one of the ids that DO
   * still exist sits on a locked track (`anyClipOnLockedTrack`, ESCSUITE-84 —
   * all-or-nothing, the same as `pasteClips`'s lock check below) — no state
   * changed, no undo entry pushed.
   */
  /**
   * Deletes the clips linked to each selected one too, unless `alone`
   * (ESCSUITE-355); a linked clip on a locked track is left in place.
   */
  deleteSelectedClips: (alone?: boolean) => boolean;
  copySelectedClips: () => void;
  /**
   * `boolean` for the same reason as the clip actions above (ESCSUITE-87):
   * `false` when any clone would land on a locked track (ESCSUITE-84) or on
   * a track no longer on the timeline (ESCSUITE-100) — all-or-nothing, no
   * state changed, no undo entry pushed.
   */
  pasteClips: () => boolean;
  /**
   * `boolean` since ESCSUITE-101: `false` when every selected clip's track
   * is already muted (unmuted for `unmuteSelectedClips`) — nothing would
   * change, so nothing is written and no undo entry is pushed. When only
   * some would change, only those tracks are rewritten; still one entry.
   */
  muteSelectedClips: () => boolean;
  unmuteSelectedClips: () => boolean;

  // Actions - In/Out Points
  setInPoint: (time: number) => void;
  setOutPoint: (time: number) => void;
  clearInOutPoints: () => void;

  // Actions - UI
  setZoom: (zoom: number) => void;
  setSnapEnabled: (enabled: boolean) => void;
  setActiveTool: (tool: ToolType) => void;
  setLoopPlayback: (enabled: boolean) => void;
  setLoopSuspended: (suspended: boolean) => void;
  setPreviewMuted: (muted: boolean) => void;
  setCropClipId: (clipId: string | null) => void;
  setZoomRegionClipId: (clipId: string | null) => void;
  /** Open the "Remove silences" review on a clip (no cuts listed yet), or close it with null. */
  setSilenceReviewClip: (clipId: string | null) => void;
  /** Replace the review's list of cuts. Does nothing while the review is closed. */
  setSilenceCandidates: (candidates: TimeRange[]) => void;
  recalculateTimelineDuration: () => void;

  // Actions - Markers
  addMarker: (time: number, label?: string, color?: string) => Marker;
  /** Delete one marker, as an undo step of its own (ESCSUITE-732). An id no marker has changes nothing. */
  removeMarker: (markerId: string) => void;
  updateMarker: (markerId: string, updates: Partial<Marker>) => void;
  clearMarkers: () => void;
  /** Replace the whole list in one write — a restore, not an edit: no undo entry. */
  setMarkers: (markers: Marker[]) => void;
  goToNextMarker: () => void;
  goToPreviousMarker: () => void;

  // Actions - Keyframe Panel
  setKeyframePanelOpen: (open: boolean) => void;
  setKeyframePanelPosition: (position: { x: number; y: number }) => void;
  setKeyframePanelSize: (size: { width: number; height: number }) => void;
  setKeyframePanelSelectedProperty: (property: AnimatableProperty | null) => void;
  setKeyframePanelZoom: (zoom: number) => void;

  // Actions - Undo/Redo
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  clearHistory: () => void;
}

// Export options
export interface ExportOptions {
  format: 'webm' | 'mp4' | 'gif';
  quality: 'low' | 'medium' | 'high';
  resolution: 'project' | '1080p' | '720p' | '480p' | '360p';
  timeRange?: { start: number; end: number };
  /**
   * GIF only: 10, 15 (default) or 20 frames per second (ESCSUITE-34). The two
   * video formats always encode at 30 and ignore this. Read through
   * `gifFrameRate()` rather than directly, so a stale saved setting or a
   * hand-built headless job spec lands on the default instead of encoding at
   * whatever number it carried.
   */
  fps?: 10 | 15 | 20;
  /**
   * WebM and MP4 only: normalise the mix to this integrated loudness, in LUFS,
   * under a −1 dBTP true-peak limiter (ESCSUITE-292). Absent is off — the mix
   * is still measured, and left as mixed. One of `LOUDNESS_TARGETS`
   * (`core/loudness.ts`); read through `loudnessTargetOrOff`, so a stale saved
   * setting or a hand-built job spec carrying any other number is off.
   */
  loudnessTarget?: -14 | -16 | -23;
  /**
   * WebM and MP4 only: fit the file under this many bytes (ESCSUITE-609). The
   * bitrates then come from the length, the output size and the sound
   * (`core/fitSize.ts`), `quality` is not read, and the encoder is asked for
   * constant bitrate. A target that cannot fit at the resolution is refused
   * before any work (`TARGET_SIZE_UNREACHABLE`), and a file that passes it is
   * stopped and never committed (`TARGET_SIZE_EXCEEDED`). Absent keeps the
   * Quality preset's bitrates exactly as before. Read a stored value through
   * `fitUnderBytesOrOff`.
   */
  fitUnderBytes?: number;
}

export interface ExportProgress {
  /**
   * `'measuring-loudness'` (ESCSUITE-301): the MP4 and WebM exporters' sliced
   * loudness pass, between the audio mix and the first encoder.
   */
  phase: 'preparing' | 'measuring-loudness' | 'encoding' | 'muxing' | 'complete' | 'error';
  progress: number;       // 0-100
  message: string;
  /**
   * GIF only: the projected size of the finished file in bytes, from the bytes
   * actually written so far (ESCSUITE-34). Absent on every WebM and MP4 report,
   * and absent on a GIF report made before the first frame was written — the
   * dialog shows its own up-front heuristic until then.
   */
  estimatedBytes?: number;
}

// Integration API types
export type IntegrationMessageType =
  | 'LOAD_VIDEO'
  | 'LOAD_PROJECT'
  | 'EXPORT_COMPLETE'
  | 'PROJECT_SAVED'
  | 'READY'
  | 'VIDEO_LOADED'
  | 'ERROR'
  | 'GET_STATE'
  | 'STATE'
  | 'EXPORT'
  | 'EXPORT_PROGRESS'
  | 'SET_THEME'
  | 'GET_THEME'
  | 'THEME_CHANGED'
  | 'THEME_STATE';

export interface IntegrationMessage {
  type: IntegrationMessageType;
  payload?: unknown;
}
