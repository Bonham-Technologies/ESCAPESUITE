// Everything the clip inspector reads from the store, and everything its
// controls write back.
//
// This is the whole of `ClipEditor`'s wiring: the selectors, the two derived
// values the sections share (`sourceVideo`, `track`), the clip classification,
// and one handler per control. It adds no state and no subscription of its own
// — the hook calls below are the ones that used to sit at the top of
// `ClipEditor`, in the same order and, `handleGoToClip` aside, with the same
// dependency arrays, so moving them here cannot change when anything
// re-renders. `handleGoToClip` now also depends on `selectedClip`, which it
// reads: its identity changes whenever the selected clip object does rather
// than only when the clip's position does. Its one consumer is
// `ActionsSection`'s unmemoised button `onClick`, which takes no identity
// dependency, so no render count moves.
//
// **The playhead is not among the selectors, and must not become one.** A
// `useEditorStore((s) => s.currentTime)` here re-rendered the entire inspector
// on every playback tick — and, because this hook runs above `ClipEditor`'s
// `!selectedClip` early return, it did so with nothing selected too. The only
// thing on the panel the playhead can change is whether Split is disabled, so
// that button subscribes to the derived boolean for itself (`SplitButton`) and
// `handleSplitAtPlayhead` reads `useEditorStore.getState().currentTime`,
// which is what a click needs and a render does not. `ClipEditor.rerender.test.tsx`
// holds the line.
//
// One of those arrays is wrong, and is kept wrong on purpose:
//   * `setScaleLocked` depends on `[]` and reaches for
//     `useEditorStore.getState()` three times instead of closing over the clip
//     it already has. That is also what keeps its identity stable across
//     renders, which `TransformSection` benefits from.
// Likewise the `scaleLocked` selector re-finds the clip that
// `selectSelectedClip` already selects, one line below it. Merging the two
// subscriptions would change how often the panel re-renders; they stay apart.
//
// **The slider handlers coalesce their undo entries** (ESCSUITE-75, completed by
// ESCSUITE-77). A range
// input writes on every `input` event, so the eight handlers a slider can reach
// — `handleTransformChange`, `handleBlurChange`, `handleMaskChange`,
// `handleStrokeChange`, `handleAnimationInDurationChange`,
// `handleAnimationOutDurationChange`, `handleTransitionDurationChange` and, for
// an overlay's Pos X/Y, `handleTextDataChange` /
// `handleShapeDataChange` — run their write through
// `useSliderGesture`'s `commit`, which hands it the `skipHistory` flag the
// gesture owes it and, if the store reports the write was refused, keeps the
// entry owed for the next one (ESCSUITE-87). The selects beside them (preset,
// easing, transition
// type) do not: a select is a single change and keeps its own entry. The gesture itself is the `sliderGesture` listeners
// returned below, which `ClipEditor` spreads onto each slider. One hook
// instance serves the whole panel: a user drags one slider at a time, and a
// press on the next one closes whatever the last one left open. It holds refs
// and no state, so it adds no subscription and no render — the handler
// identities are unchanged too, `commit` being stable across
// renders. A write that belongs to no gesture (every other control on the
// panel, and a section rendered on its own in a test) pushes its own entry
// exactly as before.
//
// **So do a typing burst and a colour-picker sweep** (ESCSUITE-242). The caption
// textarea, the font-size field and the five colour pickers (text, background,
// fill, shape stroke, mask stroke) write on every event too, and a pointer
// gesture does not bound them, so they get `useBurstGesture` instead: a burst
// opens on its first edit and closes on blur or after `BURST_PAUSE_MS` (600 ms)
// with no edit. Its listeners are returned as `burstGesture`. Its history is its
// own, not the slider's — so a blur that ends a burst cannot end a slider drag
// the same press began — and the three handlers those controls reach
// (`handleTextDataChange`, `handleShapeDataChange`, `handleStrokeChange`) run
// their write through `commitEdit`, which nests the two `commit`s and skips
// history when either gesture says to. Outside both, it hands the write `false`
// exactly as `commit` alone did, so the toggles and selects on those sections
// keep one entry each.
//
// The last two entries returned, `handleResetToDefaults` and
// `handleKeyframePanelToggle`, are deliberately *not* memoised: they were
// inline arrows in the JSX before this file existed, so a fresh function per
// render is their existing behaviour, and wrapping them in `useCallback` would
// be a new memo rather than a move.
import { useCallback, useMemo } from 'react';
import { useEditorStore, selectSelectedClip } from '../../store/projectStore';
import { DEFAULT_TRANSFORM, DEFAULT_CLIP_MASK_RADIUS } from '../../store/types';
import type {
  BlendMode,
  Clip,
  ClipCrop,
  ClipMask,
  ClipStroke,
  TransitionType,
  ShapeType,
  SourceVideo,
  TextOverlayData,
  ShapeOverlayData,
  Track,
  AnimationPresetType,
  EasingType,
} from '../../store/types';
import { croppedSourceRect, cropUpdateFor } from '../../core/clipCrop';
import { cropCompensatesCentre, cropWriteFor } from '../../core/cropDrag';
import { DEFAULT_SILENCE_OPTIONS, clipHasPeaks, findTakeSilences } from '../../core/silenceDetection';
import { describeClip, relativeTimeInClip, fitToCanvasScale, maxPresetDuration } from './clipEditorModel';
import { isRedaction } from '../../store/redaction';
import { speedChangeLeftBehind } from '../../store/rippleRanges';
import { leftBehindText } from '../leftBehindText';
import type { ShowNotification } from '../../app/useNotification';
import { useSliderGesture } from './useSliderGesture';
import type { SliderGestureHandlers } from './useSliderGesture';
import { useBurstGesture } from './useBurstGesture';
import { confirmAction } from '../../app/confirmAction';
import type { BurstGestureHandlers } from './useBurstGesture';

/** The store reads, derived values and handlers `ClipEditor` composes its sections from. */
export interface ClipEditorActions {
  /** The clip the panel is editing, or undefined when nothing is selected. */
  selectedClip: Clip | undefined;
  /** Whether the two scale axes move together (default true, for old projects). */
  scaleLocked: boolean;
  setScaleLocked: (locked: boolean) => void;
  /** The clip's source media, when it has one. */
  sourceVideo: SourceVideo | null | undefined;
  /** The track the clip sits on, for the header's third row. */
  track: Track | null | undefined;
  /** Whether the clip's track is locked — the inspector disables itself on it (ESCSUITE-84). */
  trackLocked: boolean;
  isTextOverlay: boolean;
  isShapeOverlay: boolean;
  /** Whether the clip is a redaction — an opaque box (ESCSUITE-565). */
  isRedaction: boolean;
  isOverlay: boolean;
  isAudio: boolean;
  isVideo: boolean;
  clipTypeLabel: string;
  /** Where the clip starts on the timeline, in seconds. */
  clipPosition: number;
  /**
   * The project's frame width in pixels — what `clip.stroke.width` is a
   * fraction of, so the inspector can show it as the pixels the user sees.
   * Derived from the `resolution` selector this hook already had; it is not a
   * new subscription.
   */
  frameWidth: number;
  /** Whether the keyframe panel is open — the Animation section's toggle state. */
  keyframePanelOpen: boolean;
  /**
   * The gesture listeners every inspector slider spreads onto its
   * `<input type="range">`, so one drag is one undo step (ESCSUITE-75).
   */
  sliderGesture: SliderGestureHandlers;
  /**
   * What the caption, the font-size field and the colour pickers call, so one
   * typing burst or one picker sweep is one undo step (ESCSUITE-242).
   */
  burstGesture: BurstGestureHandlers;
  handleSplitAtPlayhead: () => void;
  handleDeleteClip: () => Promise<void>;
  /** Unlink the selected clip, or `undefined` when it is linked to nothing (ESCSUITE-355). */
  handleUnlinkClip: (() => void) | undefined;
  /**
   * Open the "Remove silences" review on the selected clip (ESCSUITE-403), or
   * `undefined` when neither it nor a clip linked to it has a waveform to read.
   */
  handleFindSilences: (() => void) | undefined;
  /** Whether the selected clip is linked to another (ESCSUITE-355). */
  isLinked: boolean;
  /**
   * Set the selected clip's speed, and its linked parts' (ESCSUITE-471).
   * `false` when the store refused it.
   */
  handleSpeedChange: (speed: number) => boolean;
  handleGoToClip: () => void;
  handleTransformChange: (key: 'x' | 'y' | 'scaleX' | 'scaleY' | 'opacity', value: number) => void;
  handleDuplicate: () => void;
  handleBlendModeChange: (mode: BlendMode) => void;
  handleMaskChange: (mask: ClipMask) => void;
  handleStrokeChange: (stroke: ClipStroke) => void;
  handleCropChange: (crop: ClipCrop) => void;
  /** Whether the preview's crop mode is open on the selected clip (ESCSUITE-157). */
  cropOnCanvas: boolean;
  /** The "Crop on canvas" button's handler. Only valid while a clip is selected — it reads
   * `selectedClip.id` unguarded, the same as `handleResetToDefaults` below. */
  handleCropOnCanvasToggle: () => void;
  /** Whether the preview's Zoom to region tool is open on the selected clip (ESCSUITE-475). */
  zoomToRegionOpen: boolean;
  /**
   * The "Zoom to region" button's handler: opens the tool on the selected clip
   * (closing crop mode, whose handles would sit in the same place), or closes it.
   */
  handleZoomToRegionToggle: () => void;
  handleBlurChange: (blur: number) => void;
  handleTransitionTypeChange: (type: TransitionType) => void;
  handleTransitionDurationChange: (duration: number) => void;
  handleAnimationInTypeChange: (type: AnimationPresetType) => void;
  handleAnimationInDurationChange: (duration: number) => void;
  handleAnimationInEasingChange: (easing: EasingType) => void;
  handleAnimationOutTypeChange: (type: AnimationPresetType) => void;
  handleAnimationOutDurationChange: (duration: number) => void;
  handleAnimationOutEasingChange: (easing: EasingType) => void;
  /** The Transform section header's Reset: position, scale, opacity and overlay data — not rotation. */
  handleResetTransform: () => void;
  handleFitToCanvas: () => void;
  handleTextDataChange: (updates: Partial<TextOverlayData>) => void;
  handleShapeDataChange: (updates: Partial<ShapeOverlayData>) => void;
  handleAddText: () => void;
  handleAddShape: (type: ShapeType) => void;
  /** Add a redaction: an opaque box (ESCSUITE-565). */
  handleAddRedaction: () => void;
  /** Turn the selected blur region into a redaction of the same box (ESCSUITE-565). */
  handleConvertToRedaction: () => void;
  /**
   * The scale row's Reset: the whole of `DEFAULT_TRANSFORM`, rotation included.
   * Only valid while a clip is selected — it reads `selectedClip.id` unguarded.
   */
  handleResetToDefaults: () => void;
  handleKeyframePanelToggle: () => void;
}

/**
 * `showNotification` is the editor's notice channel (`useNotification`): a
 * speed change that leaves captions, overlays or markers where they were says
 * so there (ESCSUITE-521). Optional, so a test can mount the panel on its own.
 */
export function useClipEditorActions(showNotification?: ShowNotification): ClipEditorActions {
  // One gesture for the whole panel: its listeners go on every slider, and every
  // write a slider can reach runs through its `commit`. Refs only — see the note
  // above, and `useSliderGesture.ts` for the rule.
  const { handlers: sliderGesture, commit } = useSliderGesture();
  // And one burst for the panel's typed and picked values (ESCSUITE-242): a user
  // edits one field at a time, and leaving it — the blur — ends the burst.
  const { handlers: burstGesture, commit: burstCommit } = useBurstGesture();
  // A write either gesture may own: the burst's flag outside, the slider's
  // inside, skipping history if either says so. Stable, as both commits are.
  const commitEdit = useCallback(
    (write: (skipHistory: boolean) => boolean) =>
      burstCommit((skipBurst) => commit((skipSlider) => write(skipBurst || skipSlider))),
    [burstCommit, commit]
  );

  // Read scaleLocked from the selected clip's transform (default true for backwards compat)
  const scaleLocked = useEditorStore((state) => {
    const clip = state.project.timeline.clips.find(c => c.id === state.selectedClipId);
    return clip?.transform.scaleLocked ?? true;
  });
  const setScaleLocked = useCallback((locked: boolean) => {
    const clip = useEditorStore.getState().project.timeline.clips.find(
      c => c.id === useEditorStore.getState().selectedClipId
    );
    if (clip) {
      useEditorStore.getState().updateClipTransform(clip.id, { scaleLocked: locked });
    }
  }, []);

  const selectedClip = useEditorStore(selectSelectedClip);
  const sourceVideos = useEditorStore((state) => state.sourceVideos);
  const tracks = useEditorStore((state) => state.project.timeline.tracks);
  const resolution = useEditorStore((state) => state.project.resolution);

  const removeClipFromTimeline = useEditorStore((state) => state.removeClipFromTimeline);
  const splitClip = useEditorStore((state) => state.splitClip);
  const seekTo = useEditorStore((state) => state.seekTo);
  const updateClipTransform = useEditorStore((state) => state.updateClipTransform);
  const updateClipBlendMode = useEditorStore((state) => state.updateClipBlendMode);
  const updateClipEffects = useEditorStore((state) => state.updateClipEffects);
  const updateClipTransition = useEditorStore((state) => state.updateClipTransition);
  const updateClipAnimation = useEditorStore((state) => state.updateClipAnimation);
  // ESCSUITE-65's mask and stroke go through the `updateClip` that already
  // exists — it takes a Partial<Clip> and pushes history — so this feature adds
  // no store action and no member to ClipSlice's Pick. An *action* selector, in
  // the same shape as the thirteen above: an action's identity never changes, so
  // this cannot cost a re-render, and `ClipEditor.rerender.test.tsx` is what
  // holds that line.
  const updateClip = useEditorStore((state) => state.updateClip);
  const duplicateClip = useEditorStore((state) => state.duplicateClip);
  const updateTextOverlayData = useEditorStore((state) => state.updateTextOverlayData);
  const updateShapeOverlayData = useEditorStore((state) => state.updateShapeOverlayData);
  const addTextOverlayClip = useEditorStore((state) => state.addTextOverlayClip);
  const addShapeOverlayClip = useEditorStore((state) => state.addShapeOverlayClip);
  const convertToRedaction = useEditorStore((state) => state.convertToRedaction);
  const setKeyframePanelOpen = useEditorStore((state) => state.setKeyframePanelOpen);
  const keyframePanelOpen = useEditorStore((state) => state.keyframePanelState.isOpen);
  // `cropClipId` is a scalar that changes only when the toggle below is
  // pressed or the selection moves off its clip (ESCSUITE-500), never on a
  // playback tick, so it cannot move a playback-tick render count — see constraint 5
  // and `ClipEditor.rerender.test.tsx`.
  const cropClipId = useEditorStore((state) => state.cropClipId);
  const setCropClipId = useEditorStore((state) => state.setCropClipId);
  // Zoom to region's latch (ESCSUITE-475): a scalar, like `cropClipId`.
  const zoomRegionClipId = useEditorStore((state) => state.zoomRegionClipId);
  const setZoomRegionClipId = useEditorStore((state) => state.setZoomRegionClipId);

  const sourceVideo = useMemo(() => {
    if (!selectedClip) return null;
    return sourceVideos.find((v) => v.id === selectedClip.sourceVideoId);
  }, [selectedClip, sourceVideos]);

  const track = useMemo(() => {
    if (!selectedClip) return null;
    return tracks.find((t) => t.id === selectedClip.trackId);
  }, [selectedClip, tracks]);

  const trackLocked = track?.locked === true;

  // Determine clip type
  const { isTextOverlay, isShapeOverlay, isOverlay, isAudio, isVideo, clipTypeLabel } =
    describeClip(selectedClip, sourceVideo);
  const isRedactionClip = isRedaction(selectedClip);

  // Clip position is now stored directly on the clip
  const clipPosition = selectedClip?.timelinePosition ?? 0;

  // Where the playhead is inside the clip, read at click time rather than
  // subscribed to: see the note at the top of this file.
  const handleSplitAtPlayhead = useCallback(() => {
    if (!selectedClip) return;
    const timeInClip = relativeTimeInClip(
      useEditorStore.getState().currentTime,
      selectedClip.timelinePosition,
      selectedClip.duration
    );
    if (timeInClip === null || timeInClip <= 0) return;
    splitClip(selectedClip.id, timeInClip);
  }, [selectedClip, splitClip]);

  const handleDeleteClip = useCallback(async () => {
    if (!selectedClip) return;
    if (await confirmAction(`Delete clip "${selectedClip.name}"?`, 'Delete')) {
      removeClipFromTimeline(selectedClip.id);
    }
  }, [selectedClip, removeClipFromTimeline]);

  const isLinked = useEditorStore((state) =>
    selectedClip?.linkGroupId !== undefined &&
    state.project.timeline.clips.some((c) => c.id !== selectedClip.id && c.linkGroupId === selectedClip.linkGroupId)
  );
  const unlinkClip = useEditorStore((state) => state.unlinkClip);
  const unlinkSelected = useCallback(() => {
    if (selectedClip) unlinkClip(selectedClip.id);
  }, [selectedClip, unlinkClip]);
  const handleUnlinkClip = isLinked ? unlinkSelected : undefined;

  const setClipSpeed = useEditorStore((state) => state.setClipSpeed);
  // ESCSUITE-521: the change ripples only the clip's own rows, so whatever
  // it leaves where it was — counted before it lands, as "Remove silences"
  // counts before its cut — is named in one notice, in that dialog's words.
  const handleSpeedChange = useCallback(
    (speed: number) => {
      if (!selectedClip) return false;
      const { project, markers, sourceVideos } = useEditorStore.getState();
      const { clips, tracks } = project.timeline;
      const left = speedChangeLeftBehind(clips, tracks, markers, sourceVideos, selectedClip.id);
      if (!setClipSpeed(selectedClip.id, speed)) return false;
      if (left) showNotification?.(leftBehindText(left, false, 'did not move'), 'info');
      return true;
    },
    [selectedClip, setClipSpeed, showNotification]
  );

  // ESCSUITE-403: a take's screen part may carry no sound of its own while its
  // microphone does, so a linked partner's waveform is enough.
  const canFindSilences = useEditorStore((state) => {
    if (!selectedClip || selectedClip.overlayType) return false;
    const clips = state.project.timeline.clips;
    const members = selectedClip.linkGroupId ? clips.filter((c) => c.linkGroupId === selectedClip.linkGroupId) : [selectedClip];
    return members.some((c) => clipHasPeaks(c, state.sourceVideos));
  });
  const findSilences = useCallback(() => {
    if (!selectedClip) return;
    const state = useEditorStore.getState();
    state.setSilenceReviewClip(selectedClip.id);
    state.setSilenceCandidates(
      findTakeSilences(state.project.timeline.clips, state.project.timeline.tracks, state.sourceVideos, selectedClip.id, DEFAULT_SILENCE_OPTIONS)
    );
  }, [selectedClip]);
  const handleFindSilences = canFindSilences ? findSilences : undefined;

  const handleGoToClip = useCallback(() => {
    if (!selectedClip) return;
    seekTo(clipPosition);
  }, [selectedClip, clipPosition, seekTo]);

  const handleTransformChange = useCallback(
    (key: 'x' | 'y' | 'scaleX' | 'scaleY' | 'opacity', value: number) => {
      if (!selectedClip) return;

      // One `commit` around the branch: both arms are one write, and the commit
      // is what marks the gesture as having pushed — or, if the store refuses,
      // does not.
      commit((skipHistory) =>
        // If scale is locked and changing one scale dimension, update both
        scaleLocked && (key === 'scaleX' || key === 'scaleY')
          ? updateClipTransform(selectedClip.id, { scaleX: value, scaleY: value }, skipHistory)
          : updateClipTransform(selectedClip.id, { [key]: value }, skipHistory)
      );
    },
    [selectedClip, updateClipTransform, scaleLocked, commit]
  );

  const handleDuplicate = useCallback(() => {
    if (!selectedClip) return;
    duplicateClip(selectedClip.id);
  }, [selectedClip, duplicateClip]);

  const handleBlendModeChange = useCallback(
    (mode: BlendMode) => {
      if (!selectedClip) return;
      updateClipBlendMode(selectedClip.id, mode);
    },
    [selectedClip, updateClipBlendMode]
  );

  // ESCSUITE-65. `MaskSection` reports what the user did; these decide what gets
  // stored, so the store only ever holds canonical shapes: no `{ kind: 'none' }`,
  // no `{ width: 0 }`, and no radius on a circle. A clip that was never masked
  // and one whose mask was removed are then the same object, which is what makes
  // `undefined === none` the only rule the renderer and the migration need.
  const handleMaskChange = useCallback(
    (mask: ClipMask) => {
      if (!selectedClip) return;
      commit((skipHistory) => {
        if (mask.kind === 'none') {
          return updateClip(selectedClip.id, { mask: undefined }, skipHistory);
        }
        return updateClip(
          selectedClip.id,
          {
            mask:
              mask.kind === 'circle'
                ? { kind: 'circle' }
                : { kind: 'rounded', radius: mask.radius ?? DEFAULT_CLIP_MASK_RADIUS },
          },
          skipHistory
        );
      });
    },
    [selectedClip, updateClip, commit]
  );

  const handleStrokeChange = useCallback(
    (stroke: ClipStroke) => {
      if (!selectedClip) return;
      // `commitEdit`: the Width slider and the Stroke Color picker both land here.
      commitEdit((skipHistory) =>
        updateClip(
          selectedClip.id,
          { stroke: stroke.width > 0 ? stroke : undefined },
          skipHistory
        )
      );
    },
    [selectedClip, updateClip, commitEdit]
  );

  // Every crop write in the app goes through the same two functions
  // (ESCSUITE-171). `core/clipCrop.ts`'s `cropUpdateFor` (ESCSUITE-157) is the
  // decision about what the store may *hold*: `null` means write nothing — two
  // opposite sliders at their 90% maximum ask for exactly that — and the slider
  // the user is dragging snaps back to the stored value rather than to one
  // nobody asked for. `core/cropDrag.ts`'s `cropWriteFor` is the decision about
  // where the picture then *sits*: cropping shrinks the drawn picture about the
  // clip's centre (ESCSUITE-6), so a crop written on its own moves BOTH edges of
  // the axis, and the compensating centre is what keeps the edges this write is
  // not changing where they are. The on-canvas handles have done that since
  // ESCSUITE-157; the sliders, the number fields, the aspect presets and
  // Reset/"None" used to write `{ crop }` alone, which is why the same inset
  // reached from the two surfaces repositioned the clip differently and why a
  // Reset after a handle drag left the drag's compensating centre behind for
  // good.
  //
  // The start is the clip's CURRENT crop and transform, because each inspector
  // write is its own gesture: unlike a drag — which rebases every move from the
  // press, or it compounds (ESCSUITE-110's trap) — a slider's `onChange` and a
  // preset's click each see what the previous one actually stored. `selectedClip`
  // is already subscribed, so reading its transform here adds no store
  // subscription to the inspector (`ClipEditor.rerender.test.tsx` holds that
  // line).
  //
  // With no source frame there is nothing to measure a centre against, so the
  // crop goes alone — which is only ever reached by the all-zero "clear the
  // crop" write, the one thing `cropUpdateFor` allows a clip whose source has
  // left the media library.
  const handleCropChange = useCallback(
    (crop: ClipCrop) => {
      if (!selectedClip) return;
      const source = sourceVideo ?? undefined;
      const update = cropUpdateFor(crop, source);
      if (!update) return;
      const payload = source
        ? cropWriteFor(
            { crop: selectedClip.crop, transform: selectedClip.transform },
            update.crop,
            source,
            resolution,
            cropCompensatesCentre(selectedClip.animation)
          )
        : update;
      commit((skipHistory) => updateClip(selectedClip.id, payload, skipHistory));
    },
    [selectedClip, sourceVideo, resolution, updateClip, commit]
  );

  // Crop mode is a latch (`store/uiSlice.ts`): it is "on" only while it names
  // the selected clip, which is what makes a selection change leave the mode
  // without anything having to clear it.
  const cropOnCanvas = selectedClip != null && cropClipId === selectedClip.id;

  // No `!selectedClip` guard: `ClipEditor`'s own early return means `CropSection`
  // — and so the button that calls this — is never rendered without a selected
  // clip, so the guard would be an operand no caller can reach. Deleted rather
  // than tested, per the ESCSUITE-110/118 precedent for exactly that situation.
  const handleCropOnCanvasToggle = useCallback(() => {
    // Opening crop mode closes Zoom to region (ESCSUITE-475), as opening that
    // closes crop mode below: the two never share the preview.
    if (!cropOnCanvas) setZoomRegionClipId(null);
    setCropClipId(cropOnCanvas ? null : selectedClip!.id);
  }, [selectedClip, cropOnCanvas, setCropClipId, setZoomRegionClipId]);

  const zoomToRegionOpen = selectedClip != null && zoomRegionClipId === selectedClip.id;
  // No `!selectedClip` guard, for the reason `handleCropOnCanvasToggle` gives.
  const handleZoomToRegionToggle = useCallback(() => {
    if (zoomToRegionOpen) {
      setZoomRegionClipId(null);
      return;
    }
    setCropClipId(null);
    setZoomRegionClipId(selectedClip!.id);
  }, [selectedClip, zoomToRegionOpen, setCropClipId, setZoomRegionClipId]);

  const handleBlurChange = useCallback(
    (blur: number) => {
      if (!selectedClip) return;
      commit((skipHistory) => updateClipEffects(selectedClip.id, { blur }, skipHistory));
    },
    [selectedClip, updateClipEffects, commit]
  );

  const handleTransitionTypeChange = useCallback(
    (type: TransitionType) => {
      if (!selectedClip) return;
      updateClipTransition(selectedClip.id, { type });
    },
    [selectedClip, updateClipTransition]
  );

  // The Transition Out section's one slider (ESCSUITE-77). The type select
  // above it keeps its own entry per change, so it does not ask.
  const handleTransitionDurationChange = useCallback(
    (duration: number) => {
      if (!selectedClip) return;
      commit((skipHistory) => updateClipTransition(selectedClip.id, { duration }, skipHistory));
    },
    [selectedClip, updateClipTransition, commit]
  );

  // Animation handlers
  //
  // The four handlers below (the two type changes and the two easing changes)
  // carry a `duration` forward from either the clip's existing preset or the
  // handler's own `?? 0.5` fallback, rather than from a slider whose own `max`
  // already bounds it — so, unlike the two duration-change handlers below,
  // nothing here stops that number from exceeding what the clip can hold.
  // Clamped to `maxPresetDuration(selectedClip.duration)` (ESCSUITE-125),
  // the same bound `trimAnimation` applies to a kept preset on a trim, and with
  // the same `type === 'none'` exemption: a preset that is off does nothing
  // with its `duration` (`generateInPresetKeyframes`/`generateOutPresetKeyframes`
  // both bail out before reading it), so clamping it would report a number the
  // UI never used and discard whatever it held if the preset is switched back
  // on. Unclamped, a duration longer than the clip made `generateOutPresetKeyframes`
  // compute a negative `startTime`, opening the clip already mid-animation.
  const handleAnimationInTypeChange = useCallback(
    (type: AnimationPresetType) => {
      if (!selectedClip) return;
      const duration = selectedClip.animation?.in.duration ?? 0.5;
      updateClipAnimation(selectedClip.id, {
        in: {
          type,
          duration: type === 'none' ? duration : Math.min(duration, maxPresetDuration(selectedClip.duration)),
          easing: selectedClip.animation?.in.easing ?? 'ease-out',
        },
      });
    },
    [selectedClip, updateClipAnimation]
  );

  // The Animation section's two sliders (ESCSUITE-77), Animate In and Animate
  // Out. The four preset and easing selects around them are single changes and
  // keep an entry each, so only these two ask.
  const handleAnimationInDurationChange = useCallback(
    (duration: number) => {
      if (!selectedClip) return;
      commit((skipHistory) => updateClipAnimation(selectedClip.id, { in: { type: selectedClip.animation?.in.type ?? 'none', duration, easing: selectedClip.animation?.in.easing ?? 'ease-out' } }, skipHistory));
    },
    [selectedClip, updateClipAnimation, commit]
  );

  const handleAnimationInEasingChange = useCallback(
    (easing: EasingType) => {
      if (!selectedClip) return;
      const type = selectedClip.animation?.in.type ?? 'none';
      const duration = selectedClip.animation?.in.duration ?? 0.5;
      updateClipAnimation(selectedClip.id, {
        in: {
          type,
          duration: type === 'none' ? duration : Math.min(duration, maxPresetDuration(selectedClip.duration)),
          easing,
        },
      });
    },
    [selectedClip, updateClipAnimation]
  );

  const handleAnimationOutTypeChange = useCallback(
    (type: AnimationPresetType) => {
      if (!selectedClip) return;
      const duration = selectedClip.animation?.out.duration ?? 0.5;
      updateClipAnimation(selectedClip.id, {
        out: {
          type,
          duration: type === 'none' ? duration : Math.min(duration, maxPresetDuration(selectedClip.duration)),
          easing: selectedClip.animation?.out.easing ?? 'ease-in',
        },
      });
    },
    [selectedClip, updateClipAnimation]
  );

  const handleAnimationOutDurationChange = useCallback(
    (duration: number) => {
      if (!selectedClip) return;
      commit((skipHistory) => updateClipAnimation(selectedClip.id, { out: { type: selectedClip.animation?.out.type ?? 'none', duration, easing: selectedClip.animation?.out.easing ?? 'ease-in' } }, skipHistory));
    },
    [selectedClip, updateClipAnimation, commit]
  );

  const handleAnimationOutEasingChange = useCallback(
    (easing: EasingType) => {
      if (!selectedClip) return;
      const type = selectedClip.animation?.out.type ?? 'none';
      const duration = selectedClip.animation?.out.duration ?? 0.5;
      updateClipAnimation(selectedClip.id, {
        out: {
          type,
          duration: type === 'none' ? duration : Math.min(duration, maxPresetDuration(selectedClip.duration)),
          easing,
        },
      });
    },
    [selectedClip, updateClipAnimation]
  );

  // One click, one undo entry (ESCSUITE-77). On an overlay this is two store
  // writes — the transform, then the overlay's own coordinates — and both used
  // to push, so a single Reset cost two Ctrl+Zs and the first of them left the
  // clip in a state the user had never seen: the transform back at its default
  // with the overlay data still where the drag had put it. The rule is the
  // sliders': the first write pushes, so the entry snapshots the state as it was
  // before the Reset, and the second passes `skipHistory`. The flag is a literal
  // rather than a `commit` because this is a button, not a gesture — the two
  // writes are one click, always, and a gesture that is not open would answer
  // `false` twice.
  const handleResetTransform = useCallback(() => {
    if (!selectedClip) return;

    // Reset clip transform
    updateClipTransform(selectedClip.id, {
      x: 0.5,
      y: 0.5,
      scaleX: 1,
      scaleY: 1,
      opacity: 1,
    });

    // Also reset overlay-specific position data
    if (selectedClip.overlayType === 'text' && selectedClip.textData) {
      updateTextOverlayData(selectedClip.id, {
        x: 0.5,
        y: 0.5,
      }, true);
    } else if (selectedClip.overlayType === 'shape' && selectedClip.shapeData) {
      updateShapeOverlayData(selectedClip.id, {
        x: 0.5,
        y: 0.5,
        width: 0.2,
        height: 0.2,
        rotation: 0,
      }, true);
    }
  }, [selectedClip, updateClipTransform, updateTextOverlayData, updateShapeOverlayData]);

  const handleFitToCanvas = useCallback(() => {
    if (!selectedClip || !sourceVideo) return;
    // ESCSUITE-6, MINOR 2 (final review): fit the picture the clip actually
    // draws, which is the cropped region when it has one — not the whole,
    // uncropped source.
    const { sw, sh } = croppedSourceRect(sourceVideo.width, sourceVideo.height, selectedClip.crop);
    const fitScale = fitToCanvasScale(resolution, { width: sw, height: sh });
    updateClipTransform(selectedClip.id, { scaleX: fitScale, scaleY: fitScale });
  }, [selectedClip, sourceVideo, resolution, updateClipTransform]);

  // Text overlay handlers. The gesture flag is here because the Transform
  // section's Pos X/Y sliders route through this for a text overlay; the text
  // content controls also call it — the caption, the font size and the two
  // colours inside a burst (ESCSUITE-242), the toggles and selects outside any
  // gesture, getting `false` and their own undo entry per write as before.
  const handleTextDataChange = useCallback(
    (updates: Partial<TextOverlayData>) => {
      if (!selectedClip) return;
      commitEdit((skipHistory) => updateTextOverlayData(selectedClip.id, updates, skipHistory));
    },
    [selectedClip, updateTextOverlayData, commitEdit]
  );

  // Shape overlay handlers — the Pos X/Y sliders' other destination, and the
  // fill and stroke pickers', same rule.
  const handleShapeDataChange = useCallback(
    (updates: Partial<ShapeOverlayData>) => {
      if (!selectedClip) return;
      commitEdit((skipHistory) => updateShapeOverlayData(selectedClip.id, updates, skipHistory));
    },
    [selectedClip, updateShapeOverlayData, commitEdit]
  );

  // Add overlay handlers
  const handleAddText = useCallback(() => {
    addTextOverlayClip();
  }, [addTextOverlayClip]);

  const handleAddShape = useCallback((type: ShapeType) => {
    addShapeOverlayClip({ type });
  }, [addShapeOverlayClip]);

  const handleAddRedaction = useCallback(() => {
    addShapeOverlayClip({ type: 'rectangle', redact: true });
  }, [addShapeOverlayClip]);

  const handleConvertToRedaction = useCallback(() => {
    if (selectedClip) convertToRedaction(selectedClip.id);
  }, [selectedClip, convertToRedaction]);

  // The two that were inline arrows in the JSX. Not memoised — see the note at
  // the top of this file.
  const handleResetToDefaults = () => updateClipTransform(selectedClip!.id, { ...DEFAULT_TRANSFORM });
  const handleKeyframePanelToggle = () => setKeyframePanelOpen(!keyframePanelOpen);

  return {
    selectedClip,
    scaleLocked,
    setScaleLocked,
    sourceVideo,
    track,
    trackLocked,
    isTextOverlay,
    isShapeOverlay,
    isRedaction: isRedactionClip,
    isOverlay,
    isAudio,
    isVideo,
    clipTypeLabel,
    clipPosition,
    frameWidth: resolution.width,
    keyframePanelOpen,
    sliderGesture,
    burstGesture,
    handleSplitAtPlayhead,
    handleDeleteClip,
    handleUnlinkClip,
    handleFindSilences,
    isLinked,
    handleSpeedChange,
    handleGoToClip,
    handleTransformChange,
    handleDuplicate,
    handleBlendModeChange,
    handleMaskChange,
    handleStrokeChange,
    handleCropChange,
    cropOnCanvas,
    handleCropOnCanvasToggle,
    zoomToRegionOpen,
    handleZoomToRegionToggle,
    handleBlurChange,
    handleTransitionTypeChange,
    handleTransitionDurationChange,
    handleAnimationInTypeChange,
    handleAnimationInDurationChange,
    handleAnimationInEasingChange,
    handleAnimationOutTypeChange,
    handleAnimationOutDurationChange,
    handleAnimationOutEasingChange,
    handleResetTransform,
    handleFitToCanvas,
    handleTextDataChange,
    handleShapeDataChange,
    handleAddText,
    handleAddShape,
    handleAddRedaction,
    handleConvertToRedaction,
    handleResetToDefaults,
    handleKeyframePanelToggle,
  };
}
