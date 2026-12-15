// Placing the built-in sample project (ESCSUITE-611): the sample clip, a
// caption, a Redact box over the clip's made-up account number and a marker,
// written in one `set` with one history entry, so one Undo takes all four off.
//
// The sample's file is imported first, like any other (`addSourceVideo`, which
// records no step: its bytes are in storage, and the library's Remove is how
// they go, ESCSUITE-244). What this places is the timeline half.

import { v4 as uuidv4 } from 'uuid';
import type { Clip, EditorState, Marker, SourceVideo, Track } from './types';
import { DEFAULT_EFFECTS, DEFAULT_SHAPE_OVERLAY_DATA, DEFAULT_TEXT_OVERLAY_DATA, DEFAULT_TRANSFORM, DEFAULT_TRANSITION } from './types';
import { pushToHistory } from './storeHistory';
import { DEFAULT_PROJECT_NAME, calculateTimelineDuration, createTrackAtTop } from './projectFactory';
import { REDACTION_NAME, redactionShapeData } from './redaction';
import { seekFields } from './playbackSlice';
import { fitOnAddScale } from '../utils/canvasFit';
import { captionStyleFor, captionWrapColumns, wrapCaptionText } from '../core/captions';
import { SAMPLE_CAPTION, SAMPLE_MARKER, SAMPLE_PROJECT_NAME, SAMPLE_REDACT, SAMPLE_SECONDS } from '../core/sampleProject';

/** The marker colour every marker gets by default. */
const MARKER_COLOR = '#ffcc00';

/** An overlay clip's fields that do not depend on what it shows. */
function overlayBase(trackId: string, name: string, position: number, duration: number) {
  return {
    id: uuidv4(),
    sourceVideoId: '',
    name,
    startTime: 0,
    endTime: duration,
    duration,
    trackId,
    timelinePosition: position,
    blendMode: 'normal' as const,
    transform: { ...DEFAULT_TRANSFORM },
    effects: { ...DEFAULT_EFFECTS },
    transition: { ...DEFAULT_TRANSITION },
  };
}

/**
 * What placing the sample writes, or `null` when it must not be placed: the
 * timeline already holds a clip, the library holds anything but `source`
 * (something was imported while the sample was being made), or `source` is
 * not in the library at all.
 *
 * The clip goes on the lowest empty track that is showing and not locked (a
 * new one if there is none), fitted to the canvas as "Add to timeline" fits a
 * clip. The Redact box goes on a new track at the top, so it is above the clip,
 * over the card in the picture wherever the fit put it: the box is mapped from
 * the sample's frame to the canvas through the clip's own drawn rectangle, so a
 * portrait or square canvas still has it on the card. The caption goes on the
 * Captions track (a new one if there is none) in the caption look an import
 * gets; where that track is locked, the sample is placed without its caption,
 * as `addCaptionCues` adds none there (ESCSUITE-618). The marker rides on the history entry
 * (ESCSUITE-578), so undo removes it with the rest. An unnamed project is
 * named "Sample project"; the playhead goes to the start.
 */
export function sampleProjectFields(state: EditorState, source: SourceVideo): Partial<EditorState> | null {
  const { project, sourceVideos } = state;
  const { timeline, resolution } = project;
  if (timeline.clips.length > 0) return null;
  if (!sourceVideos.some((v) => v.id === source.id)) return null;
  if (sourceVideos.some((v) => v.id !== source.id)) return null;

  const duration = Math.min(SAMPLE_SECONDS, source.duration);
  const tracks: Track[] = [...timeline.tracks];

  let mediaTrack: Track | undefined = tracks
    .filter((t) => !t.locked && t.visible && t.kind !== 'captions')
    .sort((a, b) => a.index - b.index)[0];
  if (!mediaTrack) {
    mediaTrack = createTrackAtTop(tracks);
    tracks.push(mediaTrack);
  }
  const scale = fitOnAddScale(resolution, source);
  const clip: Clip = {
    id: uuidv4(),
    sourceVideoId: source.id,
    name: source.name,
    startTime: 0,
    endTime: duration,
    duration,
    trackId: mediaTrack.id,
    timelinePosition: 0,
    blendMode: 'normal',
    transform: { ...DEFAULT_TRANSFORM, scaleX: scale, scaleY: scale },
    effects: { ...DEFAULT_EFFECTS },
    transition: { ...DEFAULT_TRANSITION },
  };

  // The clip's drawn rectangle on the canvas, centred, and the box mapped into it.
  const drawnWidth = source.width * scale;
  const drawnHeight = source.height * scale;
  const left = (resolution.width - drawnWidth) / 2;
  const top = (resolution.height - drawnHeight) / 2;
  const redactTrack = createTrackAtTop(tracks, REDACTION_NAME);
  tracks.push(redactTrack);
  const redact: Clip = {
    ...overlayBase(redactTrack.id, REDACTION_NAME, 0, duration),
    overlayType: 'shape',
    shapeData: redactionShapeData({
      ...DEFAULT_SHAPE_OVERLAY_DATA,
      x: (left + SAMPLE_REDACT.x * drawnWidth) / resolution.width,
      y: (top + SAMPLE_REDACT.y * drawnHeight) / resolution.height,
      width: (SAMPLE_REDACT.width * drawnWidth) / resolution.width,
      height: (SAMPLE_REDACT.height * drawnHeight) / resolution.height,
    }),
  };

  // The Captions track the way `addCaptionCues` finds it: the first track of
  // that kind. A locked one is left alone and the sample goes on without its
  // caption (ESCSUITE-618), rather than a second Captions track beside it:
  // there is only ever one, and its lock refuses captions (ESCSUITE-84).
  const clips: Clip[] = [clip, redact];
  let captionTrack = tracks.find((t) => t.kind === 'captions');
  if (!captionTrack?.locked) {
    if (!captionTrack) {
      captionTrack = { ...createTrackAtTop(tracks, 'Captions'), kind: 'captions' };
      tracks.push(captionTrack);
    }
    const style = captionStyleFor(resolution);
    const text = wrapCaptionText(SAMPLE_CAPTION.text, captionWrapColumns(resolution, style.fontSize));
    const captionEnd = Math.min(SAMPLE_CAPTION.end, duration);
    clips.push({
      ...overlayBase(captionTrack.id, text, SAMPLE_CAPTION.start, captionEnd - SAMPLE_CAPTION.start),
      overlayType: 'text',
      textData: { ...DEFAULT_TEXT_OVERLAY_DATA, ...style, text },
    });
  }

  const marker: Marker = { id: uuidv4(), time: Math.min(SAMPLE_MARKER.time, duration), label: SAMPLE_MARKER.label, color: MARKER_COLOR };

  return {
    project: {
      ...project,
      name: project.name === DEFAULT_PROJECT_NAME ? SAMPLE_PROJECT_NAME : project.name,
      modified: Date.now(),
      timeline: { ...timeline, tracks, clips, duration: calculateTimelineDuration(clips) },
    },
    markers: [...state.markers, marker].sort((a, b) => a.time - b.time),
    ...seekFields(state, 0),
    history: pushToHistory(state, false, [marker]),
  };
}
