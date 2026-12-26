import React, { useId, useRef, useCallback, useMemo } from 'react';
import { useEditorStore } from '../../store/projectStore';
import type { Clip } from '../../store/types';
import { formatTime, timeToPixels } from '../../utils/timeUtils';
import { useVirtualizedTimeline, groupClipsByTrack } from '../../hooks';
import { TimelinePlayhead } from './TimelinePlayhead';
import { TimelineTimeReadout } from './TimelineTimeReadout';
import { TimelineMarkerLines, TimelineRuler } from './TimelineRuler';
import { TimelineSilenceBands } from './TimelineSilenceBands';
import { TimelineTrack } from './TimelineTrack';
import { TrackHeader } from './TrackHeader';
import { PIXELS_PER_SECOND_BASE, type TimeRange } from './timelineGeometry';
import { useClipDrag } from './useClipDrag';
import { useClipKeyboard } from './useClipKeyboard';
import { useInOutDrag } from './useInOutDrag';
import { usePlayheadDrag } from './usePlayheadDrag';
import { useScrollSync } from './useScrollSync';
import { useTimelineMarquee } from './useTimelineMarquee';
import { useTimelineSeek } from './useTimelineSeek';
import { useTrackHeaderActions } from './useTrackHeaderActions';
import { useTrimDrag } from './useTrimDrag';
import { MarqueeSelection } from '../Preview/MarqueeSelection';
import styles from './Timeline.module.css';

interface TimelineProps {
  onExportSection?: (timeRange: TimeRange) => void;
}

/**
 * The `clips` prop of a track with nothing on it.
 *
 * One shared array rather than a fresh `[]`, so an empty row's prop keeps its
 * identity too and `TimelineTrack`'s memo holds for it as well.
 */
const NO_CLIPS: Clip[] = [];

/**
 * Assumed viewport width before the track area's own has been measured, or
 * when the measuring environment cannot report one at all (ESCSUITE-13
 * round 3, MINOR-6 — see the `viewportRight` comment below for why this
 * exists).
 */
const DEFAULT_VIEWPORT_WIDTH = 1280;

export function Timeline({ onExportSection }: TimelineProps = {}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const trackContainerRef = useRef<HTMLDivElement>(null);
  const trackHeadersRef = useRef<HTMLDivElement>(null);

  const clips = useEditorStore((state) => state.project.timeline.clips);
  const tracks = useEditorStore((state) => state.project.timeline.tracks);
  const sourceVideos = useEditorStore((state) => state.sourceVideos);
  const timelineDuration = useEditorStore((state) => state.project.timeline.duration);
  const selectedClipId = useEditorStore((state) => state.selectedClipId);
  const selectedClipIds = useEditorStore((state) => state.selectedClipIds);
  const zoom = useEditorStore((state) => state.zoom);
  const snapEnabled = useEditorStore((state) => state.snapEnabled);
  const snapThreshold = useEditorStore((state) => state.snapThreshold);

  const seekTo = useEditorStore((state) => state.seekTo);
  const setSelectedClipId = useEditorStore((state) => state.setSelectedClipId);
  const toggleClipSelection = useEditorStore((state) => state.toggleClipSelection);
  const moveSelectedClips = useEditorStore((state) => state.moveSelectedClips);
  const moveClips = useEditorStore((state) => state.moveClips);
  const setClipTimelinePosition = useEditorStore((state) => state.setClipTimelinePosition);
  const moveClipToTrack = useEditorStore((state) => state.moveClipToTrack);
  const updateTrack = useEditorStore((state) => state.updateTrack);
  const removeTrack = useEditorStore((state) => state.removeTrack);
  const reorderTracks = useEditorStore((state) => state.reorderTracks);
  const trimClip = useEditorStore((state) => state.trimClip);
  const shiftClipsAfter = useEditorStore((state) => state.shiftClipsAfter);
  const markers = useEditorStore((state) => state.markers);
  const removeMarker = useEditorStore((state) => state.removeMarker);
  const isPlaying = useEditorStore((state) => state.isPlaying);
  const setIsPlaying = useEditorStore((state) => state.setIsPlaying);
  const activeTool = useEditorStore((state) => state.activeTool);
  const splitClip = useEditorStore((state) => state.splitClip);
  const selectClipsInRange = useEditorStore((state) => state.selectClipsInRange);
  const clearMultiSelection = useEditorStore((state) => state.clearMultiSelection);
  const inPoint = useEditorStore((state) => state.inPoint);
  const outPoint = useEditorStore((state) => state.outPoint);
  const setInPoint = useEditorStore((state) => state.setInPoint);
  const setOutPoint = useEditorStore((state) => state.setOutPoint);

  const pixelsPerSecond = PIXELS_PER_SECOND_BASE * zoom;
  const minTimelineDuration = Math.max(timelineDuration, 60);
  const timelineWidth = timeToPixels(minTimelineDuration, pixelsPerSecond);

  // Sort tracks by index for display (higher index = top of stack visually, but we render bottom-to-top)
  const sortedTracks = useMemo(() => {
    return [...tracks].sort((a, b) => b.index - a.index); // Higher index at top
  }, [tracks]);

  // The clips from the keyboard: one Tab stop, arrows inside (ESCSUITE-661)
  const { activeClip, activePart, message, listProps } = useClipKeyboard({
    trackContainerRef,
    sortedTracks,
    clips,
    selectedClipId,
    pixelsPerSecond,
  });
  const clipKeysId = useId();

  // Virtualized timeline rendering - only render clips in viewport
  // This hook must be called before any callbacks that use onVirtualScroll
  const {
    visibleClips,
    onScroll: onVirtualScroll,
    setContainerWidth,
    scrollLeft,
    containerWidth,
  } = useVirtualizedTimeline({
    clips,
    pixelsPerSecond,
    overscan: 300, // Render clips 300px outside viewport
    pinnedClipId: activeClip?.id, // `aria-activedescendant` needs it in the page
  });

  // The on-screen span of the track area, in absolute timeline pixels —
  // ESCSUITE-13 feeds this to `AudioWaveform` (via `TimelineTrack`) so a
  // clip's waveform resamples only the slice actually scrolled into view.
  // `containerWidth` is measured in `useScrollSync`'s layout effect, which in
  // a real browser runs before the first paint — but `viewportRight` must
  // still never read `Infinity`, in jsdom as much as for that one frame
  // before a real browser's first measurement: jsdom never reports a
  // non-zero `clientWidth` at all, so a *test* render would see
  // `containerWidth` stay 0 forever and every clip would take the
  // "whole clip visible" path for its entire life (ESCSUITE-13 round 3,
  // MINOR-6). `DEFAULT_VIEWPORT_WIDTH` is an ordinary desktop width, used
  // only so the very first resample is windowed to something sane rather
  // than a clip's entire, possibly enormous, box.
  const viewportLeft = scrollLeft;
  const viewportRight = scrollLeft + (containerWidth > 0 ? containerWidth : DEFAULT_VIEWPORT_WIDTH);

  // Group visible clips by track for efficient rendering
  const visibleClipsByTrack = useMemo(
    () => groupClipsByTrack(visibleClips),
    [visibleClips]
  );

  // The clips each track draws, materialised once per virtualiser result.
  //
  // This has to be a memo and not a per-render `map`: `TimelineTrack` is
  // `React.memo`'d, and a fresh array per render would change the `clips` prop's
  // identity on every pointer frame of a drag or a marquee and defeat the memo
  // entirely. `visibleClipsByTrack` only changes when the virtualiser's answer
  // does — never mid-gesture, since a drag commits on release.
  const clipsByTrack = useMemo(() => {
    const byTrack = new Map<string, Clip[]>();
    for (const [trackId, visible] of visibleClipsByTrack) {
      byTrack.set(trackId, visible.map(vc => vc.clip));
    }
    return byTrack;
  }, [visibleClipsByTrack]);

  // Get clips for a specific track (only visible clips)
  const getTrackClips = useCallback(
    (trackId: string) => clipsByTrack.get(trackId) ?? NO_CLIPS,
    [clipsByTrack]
  );

  // Scrubbing the playhead
  const { isDraggingPlayhead, handlePlayheadMouseDown } = usePlayheadDrag({
    trackContainerRef,
    pixelsPerSecond,
    timelineDuration,
    isPlaying,
    setIsPlaying,
    seekTo,
  });

  // Dragging the in/out point markers on the ruler
  const { handleInPointMouseDown, handleOutPointMouseDown } = useInOutDrag({
    trackContainerRef,
    rulerRef,
    pixelsPerSecond,
    timelineDuration,
    inPoint,
    outPoint,
    setInPoint,
    setOutPoint,
  });

  // Keep the ruler, the headers and the track area scrolled together
  const { handleTrackScroll, handleHeadersScroll } = useScrollSync({
    trackContainerRef,
    rulerRef,
    trackHeadersRef,
    onVirtualScroll,
    setContainerWidth,
  });

  // Set by a marquee, a clip drag or a trim on its release, so that the click
  // which follows does not seek or deselect
  const gestureJustFinished = useRef(false);

  // Dragging a clip along the timeline (and the razor tool's split)
  const { dragState, handleClipMouseDown } = useClipDrag({
    trackContainerRef,
    pixelsPerSecond,
    clips,
    tracks,
    snapEnabled,
    snapThreshold,
    selectedClipIds,
    activeTool,
    setSelectedClipId,
    toggleClipSelection,
    moveSelectedClips,
    moveClips,
    setClipTimelinePosition,
    moveClipToTrack,
    splitClip,
    gestureJustFinished,
  });

  // Dragging a clip's edge
  const { trimState, handleTrimMouseDown } = useTrimDrag({
    trackContainerRef,
    pixelsPerSecond,
    clips,
    sourceVideos,
    tracks,
    activeTool,
    setSelectedClipId,
    trimClip,
    shiftClipsAfter,
    setClipTimelinePosition,
    gestureJustFinished,
  });

  // Calculate total tracks height
  const totalTracksHeight = tracks.reduce((sum, t) => sum + t.height, 0);

  // Raising, lowering and deleting a track from its header
  const { moveTrackUp, moveTrackDown, handleDeleteTrack } = useTrackHeaderActions({
    sortedTracks,
    tracks,
    clips,
    reorderTracks,
    removeTrack,
  });

  // Rubber-band selection over the track area
  const { marquee, handleTrackMouseDown } = useTimelineMarquee({
    trackContainerRef,
    pixelsPerSecond,
    clips,
    selectedClipIds,
    selectClipsInRange,
    isDraggingPlayhead,
    dragState,
    gestureJustFinished,
  });

  // Click-to-seek, on the ruler and on empty track space
  const { handleRulerClick, handleSeekTo, handleTrackClick } = useTimelineSeek({
    rulerRef,
    trackContainerRef,
    pixelsPerSecond,
    timelineDuration,
    minTimelineDuration,
    isPlaying,
    setIsPlaying,
    seekTo,
    setSelectedClipId,
    clearMultiSelection,
    isDraggingPlayhead,
    dragState,
    gestureJustFinishedRef: gestureJustFinished,
  });

  return (
    <div className={styles.container} ref={containerRef}>
      {/* Ruler */}
      <TimelineRuler
        rulerRef={rulerRef}
        trackContainerRef={trackContainerRef}
        duration={minTimelineDuration}
        pixelsPerSecond={pixelsPerSecond}
        width={timelineWidth}
        markers={markers}
        inPoint={inPoint}
        outPoint={outPoint}
        onRulerClick={handleRulerClick}
        onSeek={handleSeekTo}
        onRemoveMarker={removeMarker}
        onInPointMouseDown={handleInPointMouseDown}
        onOutPointMouseDown={handleOutPointMouseDown}
      />

      {/* Tracks area */}
      <div className={styles.tracksArea}>
        {/* Track headers column */}
        <div className={styles.trackHeadersColumn}>
          {/* Scrollable track headers */}
          <div className={styles.trackHeaders} ref={trackHeadersRef} onScroll={handleHeadersScroll}>
            {sortedTracks.map((track, index) => (
              <TrackHeader
                key={track.id}
                track={track}
                index={index}
                trackCount={sortedTracks.length}
                onUpdateTrack={updateTrack}
                onMoveTrackUp={moveTrackUp}
                onMoveTrackDown={moveTrackDown}
                onDeleteTrack={handleDeleteTrack}
              />
            ))}
          </div>
        </div>

        {/* Track content */}
        <div
          className={`${styles.trackContainer} ${activeTool === 'razor' ? styles.razorCursor : ''} ${activeTool === 'ripple' ? styles.rippleCursor : ''}`}
          ref={trackContainerRef}
          onClick={handleTrackClick}
          onMouseDown={handleTrackMouseDown}
          onScroll={handleTrackScroll}
        >
          <div className={styles.tracksContent} style={{ width: timelineWidth }}>
            {/* A list with nothing in it is no Tab stop and has no role. It can
                still hold focus, so deleting the last clip from the keyboard and
                undoing that does not lose the user's place. */}
            <div
              className={styles.clipList}
              tabIndex={clips.length > 0 ? 0 : -1}
              {...(clips.length > 0 && {
                role: 'listbox',
                'aria-label': 'Clips on the timeline',
                'aria-multiselectable': true,
                'aria-describedby': clipKeysId,
              })}
              {...listProps}
            >
              {sortedTracks.map((track) => (
                <TimelineTrack
                  key={track.id}
                  track={track}
                  clips={getTrackClips(track.id)}
                  allClips={clips}
                  sourceVideos={sourceVideos}
                  pixelsPerSecond={pixelsPerSecond}
                  viewportLeft={viewportLeft}
                  viewportRight={viewportRight}
                  selectedClipId={selectedClipId}
                  selectedClipIds={selectedClipIds}
                  dragState={dragState}
                  trimState={trimState}
                  onClipMouseDown={handleClipMouseDown}
                  onTrimMouseDown={handleTrimMouseDown}
                  activeClipId={activeClip?.trackId === track.id ? activeClip.id : null}
                  activePart={activeClip?.trackId === track.id ? activePart : 'clip'}
                />
              ))}
            </div>

            {/* In/Out region highlight over tracks */}
            {inPoint !== null && outPoint !== null && (
              <div
                className={styles.inOutRegion}
                style={{
                  left: timeToPixels(inPoint, pixelsPerSecond),
                  width: timeToPixels(outPoint - inPoint, pixelsPerSecond),
                  height: totalTracksHeight,
                }}
              />
            )}

            {/* In/Out point vertical lines */}
            {inPoint !== null && (
              <div
                className={styles.inOutLine}
                style={{
                  left: timeToPixels(inPoint, pixelsPerSecond),
                  height: totalTracksHeight,
                  '--in-out-color': '#4ade80',
                } as React.CSSProperties}
              />
            )}
            {outPoint !== null && (
              <div
                className={styles.inOutLine}
                style={{
                  left: timeToPixels(outPoint, pixelsPerSecond),
                  height: totalTracksHeight,
                  '--in-out-color': '#f87171',
                } as React.CSSProperties}
              />
            )}

            {/* Marker lines */}
            <TimelineMarkerLines markers={markers} pixelsPerSecond={pixelsPerSecond} />

            {/* "Remove silences" review (ESCSUITE-403) */}
            <TimelineSilenceBands pixelsPerSecond={pixelsPerSecond} height={totalTracksHeight} />

            {/* Snap indicator */}
            {dragState && dragState.snappedPosition !== null && (
              <div
                className={styles.snapLine}
                style={{ left: timeToPixels(dragState.snappedPosition, pixelsPerSecond) }}
              />
            )}

            {/* Playhead (subscribes to currentTime itself — see TimelinePlayhead) */}
            <TimelinePlayhead
              pixelsPerSecond={pixelsPerSecond}
              height={totalTracksHeight}
              onMouseDown={handlePlayheadMouseDown}
            />

            {/* Marquee selection rectangle */}
            {marquee.active && marquee.start && marquee.current && (
              <MarqueeSelection
                startX={marquee.start.x}
                startY={marquee.start.y}
                currentX={marquee.current.x}
                currentY={marquee.current.y}
              />
            )}
          </div>
        </div>
      </div>

      <span id={clipKeysId} className="visually-hidden">
        The arrow keys choose a clip. Alt with the left or right arrow moves it a frame, or a second with
        Shift too. Shift and Enter switches to its start or its end, to trim it.
      </span>
      {/* Without `role="status"`: the page's one status is the app's message. */}
      <span className="visually-hidden" aria-live="polite" aria-atomic="true" data-testid="clip-keys-message">
        {message}
      </span>

      {/* Timeline info */}
      <div className={styles.info}>
        <TimelineTimeReadout duration={timelineDuration} />
        {inPoint !== null && outPoint !== null && (
          <span className={styles.inOutInfo}>
            Section: {formatTime(inPoint)} - {formatTime(outPoint)} ({formatTime(outPoint - inPoint)})
            {onExportSection && (
              <button
                className={styles.exportSectionBtn}
                onClick={() => onExportSection({ start: inPoint, end: outPoint })}
                title="Export the section between the in and out points"
              >
                Export Section
              </button>
            )}
          </span>
        )}
        <span>{clips.length} clip{clips.length !== 1 ? 's' : ''} · {tracks.length} track{tracks.length !== 1 ? 's' : ''}</span>
      </div>
    </div>
  );
}
