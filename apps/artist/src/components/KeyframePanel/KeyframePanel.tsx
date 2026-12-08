import { useMemo, useCallback, useState, useRef, useEffect } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useEditorStore } from '../../store/projectStore';
import { clipOnLockedTrack } from '../../store/trackLock';
import type { Clip, AnimatableProperty, EasingType } from '../../store/types';
import { useDraggablePanel } from './hooks/useDraggablePanel';
import { KeyframeTrack } from './KeyframeTrack';
import { KeyframeGraph } from './KeyframeGraph';
import { ClipPreview } from './ClipPreview';
import { nextMenuIndex } from '../../app/menuNavigation';
import { KEYFRAME_TIME_EPSILON, presetHandleTimes } from '../../utils/animation';
import { announceWithMark } from './hooks/useKeyframeGraphKeyboard';
import { isRedaction } from '../../store/redaction';
import styles from './KeyframePanel.module.css';

// Visual properties - transforms and effects
const VISUAL_PROPERTIES: { property: AnimatableProperty; label: string }[] = [
  { property: 'x', label: 'Position X' },
  { property: 'y', label: 'Position Y' },
  { property: 'scaleX', label: 'Scale X' },
  { property: 'scaleY', label: 'Scale Y' },
  { property: 'rotation', label: 'Rotation' },
  { property: 'opacity', label: 'Opacity' },
  { property: 'blur', label: 'Blur' },
];

// A redaction's picture rows: everything but Opacity and Blur (ESCSUITE-565).
const REDACTION_VISUAL_PROPERTIES = VISUAL_PROPERTIES.filter(
  ({ property }) => property !== 'opacity' && property !== 'blur'
);

// Audio properties
const AUDIO_PROPERTIES: { property: AnimatableProperty; label: string }[] = [
  { property: 'volume', label: 'Volume' },
];

// What the panel's live region says when an add is aimed at an Animate In/Out
// handle's time (ESCSUITE-282).
const PRESET_HANDLE_MESSAGE = 'That time belongs to the Animate In/Out preset';

// Combined for lookups
const ALL_PROPERTIES = [...VISUAL_PROPERTIES, ...AUDIO_PROPERTIES];

export function KeyframePanel() {
  const {
    keyframePanelState,
    setKeyframePanelOpen,
    setKeyframePanelPosition,
    setKeyframePanelSize,
    setKeyframePanelSelectedProperty,
    selectedClipId,
    project,
    sourceVideos,
    currentTime,
    moveClipKeyframe,
    setClipKeyframe,
    removeClipKeyframe,
    seekTo,
  } = useEditorStore();

  const { isOpen, selectedProperty } = keyframePanelState;

  // Get selected clip
  const selectedClip = useMemo(() => {
    if (!selectedClipId) return null;
    return project.timeline.clips.find((c: Clip) => c.id === selectedClipId) || null;
  }, [selectedClipId, project.timeline.clips]);

  // Whether the selected clip sits on a locked track (ESCSUITE-88). Derived
  // beside `selectedClip` from the state this component already holds — the
  // whole-store read above means the panel re-renders on every store change, so
  // this adds no subscription of its own, and a selector here would add one.
  const trackLocked = useMemo(() => {
    if (!selectedClipId) return false;
    return clipOnLockedTrack(project.timeline.clips, project.timeline.tracks, selectedClipId);
  }, [selectedClipId, project.timeline.clips, project.timeline.tracks]);

  // The selected clip's source, which decides which rows the clip is offered.
  // Undefined for a clip with no source media (a text or shape overlay).
  const sourceMedia = useMemo(() => {
    if (!selectedClip) return undefined;
    return sourceVideos.find(s => s.id === selectedClip.sourceVideoId);
  }, [selectedClip, sourceVideos]);

  // The audio section: an audio-only clip, or a video clip with sound.
  const clipHasAudio = sourceMedia !== undefined &&
    (sourceMedia.mediaType === 'audio' || sourceMedia.hasAudio === true);
  // Its mirror, the picture section (ESCSUITE-248): every clip but an
  // audio-only one. Keyframing Position or Opacity on a voice-over did nothing
  // visible, and the inspector already hides Transform for audio. A clip with
  // no source media at all is an overlay, which has a picture.
  const clipHasPicture = sourceMedia?.mediaType !== 'audio';
  // The picture rows this clip is offered. A redaction (ESCSUITE-565) gets no
  // Opacity or Blur row: it is always fully opaque, and the store refuses a
  // keyframe that would lower its opacity or blur it.
  const visualProperties = isRedaction(selectedClip) ? REDACTION_VISUAL_PROPERTIES : VISUAL_PROPERTIES;

  // Calculate time relative to clip
  const clipRelativeTime = useMemo(() => {
    if (!selectedClip) return 0;
    return Math.max(0, Math.min(
      currentTime - selectedClip.timelinePosition,
      selectedClip.duration
    ));
  }, [selectedClip, currentTime]);

  // Playhead time relative to clip (ESCSUITE-126: derived from the timeline's
  // own `currentTime` alone, same as `clipRelativeTime` above but reporting 0
  // rather than clamping to an edge when the playhead sits outside the clip).
  // A local "preview time" used to override this once a scrub set it, and
  // nothing ever reset that override back to null — so the panel latched at
  // the last scrubbed offset and stopped following the timeline. There is
  // nothing left for an override to survive: `handlePreviewTimeChange` below
  // writes `currentTime` itself, synchronously, so the store IS the preview.
  const playheadTime = useMemo(() => {
    if (!selectedClip) return 0;
    const relative = currentTime - selectedClip.timelinePosition;
    if (relative < 0 || relative > selectedClip.duration) return 0;
    return relative;
  }, [selectedClip, currentTime]);

  // Handle preview time change (from ClipPreview scrubbing) — moves the main
  // timeline, which `playheadTime` above then reads back.
  const handlePreviewTimeChange = useCallback((time: number) => {
    if (selectedClip) {
      seekTo(selectedClip.timelinePosition + time);
    }
  }, [selectedClip, seekTo]);

  // Draggable panel hook
  const {
    position,
    size,
    onTitleBarMouseDown,
    onResizeMouseDown,
  } = useDraggablePanel(
    keyframePanelState.position,
    keyframePanelState.size,
    setKeyframePanelPosition,
    setKeyframePanelSize
  );

  // Handle close
  const handleClose = useCallback(() => {
    setKeyframePanelOpen(false);
  }, [setKeyframePanelOpen]);

  // ESCSUITE-243: opening a row's graph from the row moves focus into it, so
  // Enter on a row lands on the graph's own keyboard. A ref, not state: it is
  // read once, by the effect below, after the graph it asks about has mounted,
  // and a graph opened any other way (a persisted selection, the store) must
  // not take focus.
  const focusGraphOnOpenRef = useRef(false);
  const tracksRef = useRef<HTMLDivElement>(null);
  const graphRegionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focusGraphOnOpenRef.current) return;
    focusGraphOnOpenRef.current = false;
    graphRegionRef.current?.querySelector<SVGElement>('[role="listbox"]')?.focus();
  }, [selectedProperty]);

  // Handle property selection
  const handlePropertySelect = useCallback((property: AnimatableProperty, fromKeyboard: boolean) => {
    // Keyboard activation only: after a pointer click the graph would own
    // ArrowLeft/Right/Home/End and Enter, taking them from the playhead.
    focusGraphOnOpenRef.current = fromKeyboard && selectedProperty !== property;
    setKeyframePanelSelectedProperty(
      selectedProperty === property ? null : property
    );
  }, [selectedProperty, setKeyframePanelSelectedProperty]);

  // Handle keyframe moved.
  //
  // `skipHistory` comes from the graph's keyboard, which sets it on an
  // auto-repeated keydown, so one held Alt+Arrow is one undo step. A drag omits
  // it and gets the entry it has always had.
  const handleKeyframeMoved = useCallback((
    property: AnimatableProperty,
    originalTime: number,
    newTime: number,
    skipHistory?: boolean
  ): boolean => {
    // Whether the store wrote (ESCSUITE-87), straight through: the graph's
    // keyboard will not announce a nudge the lock refused. No selection is no
    // write either.
    if (!selectedClipId) return false;
    return moveClipKeyframe(selectedClipId, property, originalTime, newTime, skipHistory);
  }, [selectedClipId, moveClipKeyframe]);

  // The panel's one live region (see its render below for why it is always
  // there). Three things speak through it: every property row's diamond drag
  // (ESCSUITE-167 / M6, review round 1 MINOR 6) — only one diamond on one row
  // can ever be dragging at a time, so eight per-row regions would carry a
  // message only one of them could ever produce — an add that selected a
  // keyframe instead of writing one (ESCSUITE-248, below), and an add refused
  // at an Animate In/Out handle's time (ESCSUITE-282, below).
  //
  // Since ESCSUITE-183 the only thing a diamond drag reports is `''` — a
  // landed drop, with nothing to say — because the clamp makes every landing a
  // legal one and there is no refusal left for the row to raise, so the setter
  // goes straight to the row. The adds' sentences go through
  // `announceWithMark` instead: Enter pressed twice on the same keyframe says
  // the same words twice, and an `aria-atomic` region whose text does not
  // change is not re-read. The keyboard's own occupied-time refusal is
  // announced through the graph's region (`useKeyframeGraphKeyboard.ts`).
  const [panelMessage, setPanelMessage] = useState('');

  // A keyframe the graph is asked to select (ESCSUITE-248). The selection is
  // the graph's own state, so the panel asks: a new object per request, which
  // the graph applies once and then hands back through
  // `clearGraphSelectRequest`, so a later remount of the graph (another clip,
  // then this one again) does not select it a second time.
  const [graphSelectRequest, setGraphSelectRequest] = useState<{ time: number } | null>(null);
  const clearGraphSelectRequest = useCallback(() => setGraphSelectRequest(null), []);

  // Handle add keyframe. Both the graph's two add paths (Enter, double-click)
  // and the track's double-click land here, and all three always supply the
  // curve's own value at `time` (ESCSUITE-167 / m3) — nothing left falls back
  // to the clip's static default, which used to make a track double-click jump
  // the shape it was adding to.
  //
  // A time that already holds a keyframe of this property — within
  // `KEYFRAME_TIME_EPSILON`, the tolerance `setClipKeyframe` itself replaces at
  // — is not an add (ESCSUITE-248). Writing used to overwrite that keyframe's
  // easing with 'ease-in-out' and spend an undo step on it. It is selected in
  // the graph instead (the graph opened on its property first, when the add
  // came from a row whose graph is not showing), announced, and nothing is
  // written. The answer is whether a keyframe was written, which the graph's
  // Enter reads so as not to announce an add of its own.
  const handleAddKeyframe = useCallback((property: AnimatableProperty, time: number, value: number): boolean => {
    if (!selectedClip) return false;

    const existing = (selectedClip.animation?.keyframes[property] ?? [])
      .find(kf => Math.abs(kf.time - time) < KEYFRAME_TIME_EPSILON);
    if (existing) {
      if (selectedProperty !== property) setKeyframePanelSelectedProperty(property);
      setGraphSelectRequest({ time: existing.time });
      announceWithMark(setPanelMessage, `Keyframe at ${existing.time.toFixed(2)} s selected`);
      return false;
    }

    // An Animate In/Out handle's time is occupied too (ESCSUITE-282), at the
    // same tolerance. A handle is generated, not stored, so the check above
    // never saw it, and the add wrote a custom keyframe that won the merge over
    // the handle: the preset's easing changed, and — not being generated — it
    // survived the transition suppression of ESCSUITE-139, so an incoming clip
    // with a fade-in rendered invisible at its start again. Refused outright:
    // there is no stored keyframe to select, so nothing is written, selected or
    // opened, and the panel's one live region says why.
    const handles = presetHandleTimes(
      property, selectedClip.duration, selectedClip.animation, selectedClip.transform, selectedClip.effects
    );
    if (handles.some(t => Math.abs(t - time) < KEYFRAME_TIME_EPSILON)) {
      announceWithMark(setPanelMessage, PRESET_HANDLE_MESSAGE);
      return false;
    }

    return setClipKeyframe(selectedClip.id, property, {
      time,
      value,
      easing: 'ease-in-out',
    });
  }, [selectedClip, selectedProperty, setKeyframePanelSelectedProperty, setClipKeyframe]);

  // Handle keyframe value changed (from a graph drag or an arrow-key nudge).
  // `skipHistory` as above: set on a held key's auto-repeats only.
  const handleKeyframeValueChanged = useCallback((
    property: AnimatableProperty,
    time: number,
    newValue: number,
    skipHistory?: boolean
  ): boolean => {
    // As `handleKeyframeMoved`: the store's own answer (ESCSUITE-87).
    if (!selectedClipId) return false;

    // Get fresh state from store to avoid stale memoized values
    const state = useEditorStore.getState();
    const freshClip = state.project.timeline.clips.find(c => c.id === selectedClipId);
    const existingKeyframes = freshClip?.animation?.keyframes[property] || [];
    const existingKf = existingKeyframes.find(kf => Math.abs(kf.time - time) < 0.001);

    // Update existing keyframe or create new one at this time
    return setClipKeyframe(selectedClipId, property, {
      time: time,
      value: newValue,
      easing: existingKf?.easing || 'ease-in-out',
    }, skipHistory);
  }, [selectedClipId, setClipKeyframe]);

  // Handle keyframe easing changed (from the graph's easing select)
  const handleKeyframeEasingChanged = useCallback((
    property: AnimatableProperty,
    time: number,
    easing: EasingType
  ) => {
    if (!selectedClipId) return;

    // Fresh state, for the same reason handleKeyframeValueChanged reads it:
    // the memoized clip can lag a keyframe that was just moved or added.
    const state = useEditorStore.getState();
    const freshClip = state.project.timeline.clips.find(c => c.id === selectedClipId);
    const existingKf = (freshClip?.animation?.keyframes[property] || [])
      .find(kf => Math.abs(kf.time - time) < 0.001);
    if (!existingKf) return;

    // setClipKeyframe replaces the keyframe at this time, so time and value
    // survive untouched and the whole change is one history entry.
    setClipKeyframe(selectedClipId, property, { ...existingKf, easing });
  }, [selectedClipId, setClipKeyframe]);

  // Handle keyframe deletion.
  //
  // Reports whether the store removed it, as the move and value handlers do
  // (ESCSUITE-87's shape, extended to Delete by ESCSUITE-88): the graph's
  // keyboard will not announce a removal the lock refused, or clear a selection
  // whose keyframe is still there. No selection is no write either.
  const handleDeleteKeyframe = useCallback((
    property: AnimatableProperty,
    time: number
  ): boolean => {
    if (!selectedClipId) return false;
    return removeClipKeyframe(selectedClipId, property, time);
  }, [selectedClipId, removeClipKeyframe]);

  // The rows this clip is offered: the picture rows unless it is audio-only,
  // and Volume when it has sound (ESCSUITE-248). Never empty — a clip with no
  // picture is an audio clip, which has sound.
  const rowProperties = useMemo(
    () => [
      ...(clipHasPicture ? visualProperties : []),
      ...(clipHasAudio ? AUDIO_PROPERTIES : []),
    ].map(p => p.property),
    [clipHasPicture, clipHasAudio, visualProperties]
  );

  // The property whose graph is open. The stored selection survives a change
  // of clip (it is the panel's, not the clip's), so it can name a property
  // this clip has no row for — a picture graph left open when the selection
  // moves to an audio-only clip, or a Volume graph on a clip with no sound.
  // Such a graph is not drawn (ESCSUITE-248): the stored selection is left as
  // it is, so selecting a clip that has the row again shows it again.
  const openProperty = rowProperties.includes(selectedProperty as AnimatableProperty)
    ? selectedProperty
    : null;

  // The rows' one tab stop and their arrow keys (ESCSUITE-243). The stop is
  // derived from the open row — no state of its own — and falls back to the
  // first row when no graph is open.
  const tabStopProperty = openProperty ?? rowProperties[0];
  const rowTabIndex = (property: AnimatableProperty): 0 | -1 =>
    property === tabStopProperty ? 0 : -1;

  const handleRowsKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const rows = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-property]')
    );
    const next = nextMenuIndex(rows.indexOf(e.target as HTMLButtonElement), e.key, rows.length);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    rows[next].focus();
  }, []);

  // Escape inside the graph (after it has spent itself clearing an active
  // keyframe — the graph claims and stops that Escape) hands focus back to the
  // row that opened it. The graph stays open; the editor's own Escape, which
  // would deselect the clip, never sees the key.
  const handleGraphKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    tracksRef.current
      ?.querySelector<HTMLElement>(`button[data-property="${tabStopProperty}"]`)
      ?.focus();
  }, [tabStopProperty]);

  if (!isOpen) return null;

  const panelContent = (
    <div
      className={styles.panel}
      style={{
        left: position.x,
        top: position.y,
        width: size.width,
        height: size.height,
      }}
    >
      {/* Title bar */}
      <div className={styles.titleBar} onMouseDown={onTitleBarMouseDown}>
        <span className={styles.title}>Keyframe Editor</span>
        {selectedClip && (
          <span className={styles.clipName}>{selectedClip.name}</span>
        )}
        <button
          type="button"
          className={styles.closeButton}
          onClick={handleClose}
          aria-label="Close keyframe panel"
        >
          ×
        </button>
      </div>

      {/* The lock, said out loud (ESCSUITE-88). A plain <p>, not a status
          region: it is a standing fact about the selected clip, not an event —
          the same shape as ClipEditorHeader's. */}
      {trackLocked && (
        <p className={styles.lockedNotice}>
          Track locked — unlock it in the timeline to edit keyframes
        </p>
      )}

      {/* Content */}
      <div className={styles.content}>
        {!selectedClip ? (
          <div className={styles.noClip}>
            <p>Select a clip to edit keyframes</p>
          </div>
        ) : (
          <>
            {/* Clip Preview */}
            <ClipPreview
              clip={selectedClip}
              playheadTime={playheadTime}
              onTimeChange={handlePreviewTimeChange}
            />

            {/* Graph view when a property this clip has a row for is selected */}
            {openProperty && (
              <div
                className={styles.graphContainer}
                ref={graphRegionRef}
                onKeyDown={handleGraphKeyDown}
              >
                <div className={styles.graphHeader}>
                  <span className={styles.graphTitle}>
                    {ALL_PROPERTIES.find(p => p.property === openProperty)?.label}
                  </span>
                  <button
                    type="button"
                    className={styles.graphClose}
                    aria-label="Close keyframe graph"
                    onClick={() => setKeyframePanelSelectedProperty(null)}
                  >
                    ×
                  </button>
                </div>
                <KeyframeGraph
                  // Keyed on the clip and the property so switching either
                  // mounts a fresh graph: the active option and the selection
                  // are the graph's own state, and a keyframe at the same time
                  // on the next property — or the next clip — would otherwise
                  // inherit them.
                  key={`${selectedClip.id}:${openProperty}`}
                  property={openProperty}
                  clipDuration={selectedClip.duration}
                  animation={selectedClip.animation}
                  transform={selectedClip.transform}
                  effects={selectedClip.effects}
                  playheadTime={playheadTime}
                  locked={trackLocked}
                  onKeyframeMoved={handleKeyframeMoved}
                  onKeyframeValueChanged={handleKeyframeValueChanged}
                  onAddKeyframe={handleAddKeyframe}
                  onDeleteKeyframe={handleDeleteKeyframe}
                  onKeyframeEasingChanged={handleKeyframeEasingChanged}
                  selectRequest={graphSelectRequest}
                  onSelectRequestHandled={clearGraphSelectRequest}
                />
              </div>
            )}

            {/* One group, one tab stop (ESCSUITE-243): the visual rows, the
                audio header and the audio row, in the order the arrows walk.
                An audio-only clip has no visual rows (ESCSUITE-248). */}
            <div
              className={styles.tracks}
              role="group"
              aria-label="Animated properties"
              ref={tracksRef}
              onKeyDown={handleRowsKeyDown}
            >
              {clipHasPicture && visualProperties.map(({ property, label }) => (
                <KeyframeTrack
                  key={property}
                  property={property}
                  label={label}
                  clipId={selectedClip.id}
                  clipDuration={selectedClip.duration}
                  animation={selectedClip.animation}
                  transform={selectedClip.transform}
                  effects={selectedClip.effects}
                  currentTime={clipRelativeTime}
                  playheadTime={playheadTime}
                  isSelected={selectedProperty === property}
                  onSelect={(fromKeyboard) => handlePropertySelect(property, fromKeyboard)}
                  tabIndex={rowTabIndex(property)}
                  locked={trackLocked}
                  onKeyframeMoved={handleKeyframeMoved}
                  onAddKeyframe={handleAddKeyframe}
                  onAnnounce={setPanelMessage}
                />
              ))}

              {/* Audio property tracks - only show if clip has audio */}
              {clipHasAudio && (
                <>
                  <div className={styles.sectionHeader}>Audio</div>
                  {AUDIO_PROPERTIES.map(({ property, label }) => (
                    <KeyframeTrack
                      key={property}
                      property={property}
                      label={label}
                      clipId={selectedClip.id}
                      clipDuration={selectedClip.duration}
                      animation={selectedClip.animation}
                      transform={selectedClip.transform}
                      effects={selectedClip.effects}
                      currentTime={clipRelativeTime}
                      playheadTime={playheadTime}
                      isSelected={selectedProperty === property}
                      onSelect={(fromKeyboard) => handlePropertySelect(property, fromKeyboard)}
                      tabIndex={rowTabIndex(property)}
                      locked={trackLocked}
                      onKeyframeMoved={handleKeyframeMoved}
                      onAddKeyframe={handleAddKeyframe}
                      onAnnounce={setPanelMessage}
                    />
                  ))}
                </>
              )}
            </div>

            {/* Help text */}
            <div className={styles.helpText}>
              Double-click track to add keyframe • Drag diamonds to move • Click track to see curve
            </div>

            {/* Always rendered, never conditional: a live region has to exist
                before its content changes for a screen reader to announce the
                change. Shared by every property row's diamond drag, an add
                that selected a keyframe instead and an add refused at a preset
                handle — see panelMessage above. */}
            <span className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">
              {panelMessage}
            </span>
          </>
        )}
      </div>

      {/* Resize handles */}
      <div className={styles.resizeN} onMouseDown={(e) => onResizeMouseDown(e, 'n')} />
      <div className={styles.resizeS} onMouseDown={(e) => onResizeMouseDown(e, 's')} />
      <div className={styles.resizeE} onMouseDown={(e) => onResizeMouseDown(e, 'e')} />
      <div className={styles.resizeW} onMouseDown={(e) => onResizeMouseDown(e, 'w')} />
      <div className={styles.resizeNE} onMouseDown={(e) => onResizeMouseDown(e, 'ne')} />
      <div className={styles.resizeNW} onMouseDown={(e) => onResizeMouseDown(e, 'nw')} />
      <div className={styles.resizeSE} onMouseDown={(e) => onResizeMouseDown(e, 'se')} />
      <div className={styles.resizeSW} onMouseDown={(e) => onResizeMouseDown(e, 'sw')} />
    </div>
  );

  // Render as portal to body
  return createPortal(panelContent, document.body);
}
