// Overlay slice: text and shape overlays, which are ordinary timeline clips with
// an empty `sourceVideoId` and an `overlayType`. The two adders return the clip
// they created and select it, so they read their pre-change state from `get()`
// and write a bare object through `set` rather than using an updater.

import { v4 as uuidv4 } from 'uuid';
import type { StateCreator } from 'zustand';
import type { EditorState, Clip, TextOverlayData, ShapeOverlayData, Track } from './types';
import { DEFAULT_TRANSFORM, DEFAULT_EFFECTS, DEFAULT_TRANSITION, DEFAULT_TEXT_OVERLAY_DATA, DEFAULT_SHAPE_OVERLAY_DATA } from './types';
import { pushToHistory } from './storeHistory';
import { createTrackAtTop, findEmptyTrack, findEmptyTrackAboveMedia, calculateTimelineDuration } from './projectFactory';
import { clipOnLockedTrack, isTrackLocked } from './trackLock';
import { pruneSelection } from './selectionPrune';
import { REDACTION_NAME, isRedactionShape, redactionHolds, redactionShapeData, toRedaction } from './redaction';

export type OverlaySlice = Pick<
  EditorState,
  | 'addTextOverlayClip'
  | 'addShapeOverlayClip'
  | 'addCaptionCues'
  | 'addCaptionTranslation'
  | 'updateTextOverlayData'
  | 'updateShapeOverlayData'
  | 'convertToRedaction'
>;

export const createOverlaySlice: StateCreator<EditorState, [], [], OverlaySlice> = (set, get) => ({
  // Overlay clip actions (new clip-based overlays)
  //
  // ESCSUITE-84: a locked track's contents are frozen. Both adders refuse an
  // explicit locked track and both `update*OverlayData` actions refuse a clip
  // already on one — see the spec at
  // .superpowers/sdd/2026-09-26-escsuite-84-track-lock/.
  //
  // ESCSUITE-87: the two `update*OverlayData` actions, which a preview drag and
  // the inspector's sliders thread `skipHistory` through, guard before their
  // `set` and report `false` when that guard refuses. See the shared doc comment
  // on `EditorState` in `types.ts`.
  addTextOverlayClip: (textData?, trackId?, position?, duration?) => {
    const state = get();
    // An explicit locked track takes nothing (ESCSUITE-84); with no track named,
    // `findEmptyTrack` already skips the locked ones.
    if (isTrackLocked(state.project.timeline.tracks, trackId)) return null; // ESCSUITE-84
    const currentTime = state.currentTime;
    const clipDuration = duration ?? 5;

    let tracks = [...state.project.timeline.tracks];
    let targetTrackId = trackId;

    // Use empty track if available, otherwise create new track at top
    if (!targetTrackId) {
      const emptyTrack = findEmptyTrack(tracks, state.project.timeline.clips);
      if (emptyTrack) {
        targetTrackId = emptyTrack.id;
      } else {
        const newTrack = createTrackAtTop(tracks, 'Text');
        tracks = [...tracks, newTrack];
        targetTrackId = newTrack.id;
      }
    }

    const newClip: Clip = {
      id: uuidv4(),
      sourceVideoId: '', // Empty for overlay clips
      name: textData?.text ?? 'Text',
      startTime: 0,
      endTime: clipDuration,
      duration: clipDuration,
      trackId: targetTrackId,
      timelinePosition: position ?? currentTime,
      blendMode: 'normal',
      transform: { ...DEFAULT_TRANSFORM },
      effects: { ...DEFAULT_EFFECTS },
      transition: { ...DEFAULT_TRANSITION },
      overlayType: 'text',
      textData: { ...DEFAULT_TEXT_OVERLAY_DATA, ...textData },
    };

    const newClips = [...state.project.timeline.clips, newClip];

    set({
      project: {
        ...state.project,
        modified: Date.now(),
        timeline: {
          ...state.project.timeline,
          tracks,
          clips: newClips,
          duration: calculateTimelineDuration(newClips),
        },
      },
      selectedClipId: newClip.id,
      selectedClipIds: new Set<string>(),
      history: pushToHistory(state),
    });

    return newClip;
  },

  addShapeOverlayClip: (shapeData?, trackId?, position?, duration?) => {
    const state = get();
    // An explicit locked track takes nothing (ESCSUITE-84); with no track named,
    // `findEmptyTrack` already skips the locked ones.
    if (isTrackLocked(state.project.timeline.tracks, trackId)) return null; // ESCSUITE-84
    const currentTime = state.currentTime;
    const clipDuration = duration ?? 5;

    // ESCSUITE-565: a redaction is always an opaque rectangle, whatever else
    // the caller passed.
    const redact = isRedactionShape(shapeData as ShapeOverlayData | undefined);
    const shapeType = redact ? 'rectangle' : (shapeData?.type ?? 'rectangle');

    let tracks = [...state.project.timeline.tracks];
    let targetTrackId = trackId;

    // Use empty track if available, otherwise create new track at top. A
    // redaction takes only an empty track above every media clip (ESCSUITE-565):
    // below the video it would hide nothing.
    if (!targetTrackId) {
      const emptyTrack = redact
        ? findEmptyTrackAboveMedia(tracks, state.project.timeline.clips)
        : findEmptyTrack(tracks, state.project.timeline.clips);
      if (emptyTrack) {
        targetTrackId = emptyTrack.id;
      } else {
        const trackName = redact
          ? REDACTION_NAME
          : shapeType === 'blur' ? 'Blur' : shapeType.charAt(0).toUpperCase() + shapeType.slice(1);
        const newTrack = createTrackAtTop(tracks, trackName);
        tracks = [...tracks, newTrack];
        targetTrackId = newTrack.id;
      }
    }

    // Set specific defaults for blur type
    let finalShapeData = { ...DEFAULT_SHAPE_OVERLAY_DATA, ...shapeData };
    if (shapeType === 'blur') {
      finalShapeData = {
        ...finalShapeData,
        fillColor: '#00000000',  // Transparent fill by default
        strokeWidth: 0,          // No stroke by default
        blurAmount: 10,          // Default blur amount
      };
    } else if (redact) {
      finalShapeData = redactionShapeData(finalShapeData);
    }

    const newClip: Clip = {
      id: uuidv4(),
      sourceVideoId: '', // Empty for overlay clips
      name: redact
        ? REDACTION_NAME
        : shapeType === 'blur' ? 'Blur Region' : shapeType.charAt(0).toUpperCase() + shapeType.slice(1),
      startTime: 0,
      endTime: clipDuration,
      duration: clipDuration,
      trackId: targetTrackId,
      timelinePosition: position ?? currentTime,
      blendMode: 'normal',
      transform: { ...DEFAULT_TRANSFORM },
      effects: { ...DEFAULT_EFFECTS },
      transition: { ...DEFAULT_TRANSITION },
      overlayType: 'shape',
      shapeData: finalShapeData,
    };

    const newClips = [...state.project.timeline.clips, newClip];

    set({
      project: {
        ...state.project,
        modified: Date.now(),
        timeline: {
          ...state.project.timeline,
          tracks,
          clips: newClips,
          duration: calculateTimelineDuration(newClips),
        },
      },
      selectedClipId: newClip.id,
      selectedClipIds: new Set<string>(),
      history: pushToHistory(state),
    });

    return newClip;
  },

  // ESCSUITE-293. Not `addTextOverlayClip` in a loop: that pushes a history
  // entry and moves the selection per call. One `set`, one entry, the
  // selection untouched. The caption track is found by its marker, never by
  // `findEmptyTrack` — an import keeps to its own track — and is made at the
  // top the first time. Its lock refuses the whole import (ESCSUITE-84), with
  // ESCSUITE-87's `null`.
  //
  // ESCSUITE-442: `replace` takes every text clip already on the Captions
  // track off in the same write, so a second transcription can swap the
  // captions rather than stack a second copy on them, and one undo puts the
  // old ones back. Only text clips are captions (the export's sidecar reads
  // no others): `moveClipToTrack` lets a user drop a video or audio clip on
  // that track, and Replace must not delete it. A removed cue leaves the
  // selection.
  addCaptionCues: (cues, style, options) => {
    const state = get();
    const { tracks: currentTracks, clips } = state.project.timeline;
    const existing = currentTracks.find((track) => track.kind === 'captions');
    if (existing?.locked) return null; // ESCSUITE-84

    let tracks = currentTracks;
    let captionTrack = existing;
    const language = options?.language;
    if (!captionTrack) {
      captionTrack = {
        ...createTrackAtTop(currentTracks, 'Captions'),
        kind: 'captions',
        ...(language ? { language } : {}),
      };
      tracks = [...currentTracks, captionTrack];
    } else if (language && (options?.replace || !captionTrack.language) && captionTrack.language !== language) {
      // ESCSUITE-473: the track says what language its words are in. Replace
      // makes the cues all the new language; an add only names a track whose
      // language was not known (an imported file's).
      const named: Track = { ...captionTrack, language };
      tracks = currentTracks.map((track) => (track.id === named.id ? named : track));
      captionTrack = named;
    }
    const trackId = captionTrack.id;

    const added: Clip[] = cues.map((cue) => {
      const duration = cue.end - cue.start;
      return {
        id: uuidv4(),
        sourceVideoId: '',
        name: cue.text,
        startTime: 0,
        endTime: duration,
        duration,
        trackId,
        timelinePosition: cue.start,
        blendMode: 'normal',
        transform: { ...DEFAULT_TRANSFORM },
        effects: { ...DEFAULT_EFFECTS },
        transition: { ...DEFAULT_TRANSITION },
        overlayType: 'text',
        textData: { ...DEFAULT_TEXT_OVERLAY_DATA, ...style, text: cue.text },
      };
    });
    const replace = options?.replace;
    // ESCSUITE-484: a transcription cut short replaces only what it covered.
    const before = typeof replace === 'object' ? replace.before : Infinity;
    const kept = replace
      ? clips.filter(
          (clip) => !(clip.trackId === trackId && clip.overlayType === 'text' && clip.timelinePosition < before)
        )
      : clips;
    const newClips = [...kept, ...added];

    set({
      project: {
        ...state.project,
        modified: Date.now(),
        timeline: {
          ...state.project.timeline,
          tracks,
          clips: newClips,
          duration: calculateTimelineDuration(newClips),
        },
      },
      ...(kept !== clips ? pruneSelection(newClips, state.selectedClipId, state.selectedClipIds) : {}),
      history: pushToHistory(state),
    });

    return { trackId, added: added.length };
  },

  // ESCSUITE-473: "Translate captions". The translation is a caption track of
  // its own, so each language can be shown, hidden, burned in and written as a
  // sidecar on its own. Every new clip is a deep copy of the source cue it
  // translates — position, length, style, keyframes — holding the new text,
  // so the timing is the source's to the bit. The track goes directly below
  // the source in the timeline (every track from the source up moves up one),
  // which is what `stackCaptions` reads as "below it in the frame". It is
  // appended to the list, so the source stays the first caption track, the
  // one imports and transcription use.
  addCaptionTranslation: (sourceTrackId, translations, { language, trackName, sourceLanguage }) => {
    const state = get();
    const { tracks: currentTracks, clips } = state.project.timeline;
    const source = currentTracks.find((track) => track.id === sourceTrackId);
    if (!source) return null;
    const sourceCues = new Map(
      clips
        .filter((clip) => clip.trackId === sourceTrackId && clip.overlayType === 'text' && clip.textData)
        .map((clip) => [clip.id, clip])
    );
    const trackId = uuidv4();
    const added: Clip[] = [];
    for (const { clipId, text } of translations) {
      const cue = sourceCues.get(clipId);
      if (!cue) continue;
      const copy = structuredClone(cue);
      delete copy.linkGroupId;
      added.push({ ...copy, id: uuidv4(), trackId, name: text, textData: { ...copy.textData!, text } });
    }
    if (added.length === 0) return null;

    const translationTrack: Track = {
      id: trackId,
      name: trackName,
      index: source.index,
      visible: true,
      locked: false,
      muted: false,
      volume: 1,
      height: source.height,
      kind: 'captions',
      language,
    };
    const tracks = [
      ...currentTracks.map((track) => {
        const moved = track.index >= source.index ? { ...track, index: track.index + 1 } : track;
        return track.id === sourceTrackId && sourceLanguage && !track.locked && track.language !== sourceLanguage
          ? { ...moved, language: sourceLanguage }
          : moved;
      }),
      translationTrack,
    ];
    const newClips = [...clips, ...added];

    set({
      project: {
        ...state.project,
        modified: Date.now(),
        timeline: {
          ...state.project.timeline,
          tracks,
          clips: newClips,
          duration: calculateTimelineDuration(newClips),
        },
      },
      history: pushToHistory(state),
    });

    return { trackId, added: added.length };
  },

  updateTextOverlayData: (clipId: string, textData: Partial<TextOverlayData>, skipHistory?: boolean) => {
    const { clips, tracks } = get().project.timeline;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84
    // ESCSUITE-172: the same map-and-set shape as updateClip — an id that
    // names no clip, OR a real clip that is not a text overlay, matches
    // nothing in the `map` below (it bypasses on exactly this condition), and
    // the `set` would still run. Fix round 1: the guard has to mirror the
    // `map`'s own bypass, not just check the id exists.
    const target = clips.find((c) => c.id === clipId && c.overlayType === 'text');
    if (!target) return false;
    // ESCSUITE-250: ESCSUITE-101's "a no-op edit refuses" — every field in the
    // patch already holds the value it is being given.
    if ((Object.keys(textData) as Array<keyof TextOverlayData>).every((k) => target.textData?.[k] === textData[k])) return false;

    set((state) => {
      const newClips = state.project.timeline.clips.map(clip => {
        if (clip.id !== clipId || clip.overlayType !== 'text') return clip;
        return {
          ...clip,
          textData: { ...clip.textData!, ...textData },
          name: textData.text ?? clip.name, // Update name if text changes
        };
      });

      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
          },
        },
        history: skipHistory ? state.history : pushToHistory(state),
      };
    });

    return true;
  },

  updateShapeOverlayData: (clipId: string, shapeData: Partial<ShapeOverlayData>, skipHistory?: boolean) => {
    const { clips, tracks } = get().project.timeline;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84
    // ESCSUITE-172 (fix round 1): matches the `map`'s own bypass below — id
    // AND overlayType — not existence alone.
    const target = clips.find((c) => c.id === clipId && c.overlayType === 'shape');
    if (!target) return false;
    // ESCSUITE-565: a redaction stays an opaque rectangle — no lower fill
    // alpha, no other shape type.
    if (!redactionHolds({ ...target, shapeData: { ...target.shapeData!, ...shapeData } })) return false;

    set((state) => {
      const newClips = state.project.timeline.clips.map(clip => {
        if (clip.id !== clipId || clip.overlayType !== 'shape') return clip;
        const updatedData = { ...clip.shapeData!, ...shapeData };
        return {
          ...clip,
          shapeData: updatedData,
          name: shapeData.type && !isRedactionShape(updatedData)
            ? shapeData.type.charAt(0).toUpperCase() + shapeData.type.slice(1)
            : clip.name,
        };
      });

      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: {
            ...state.project.timeline,
            clips: newClips,
          },
        },
        history: skipHistory ? state.history : pushToHistory(state),
      };
    });

    return true;
  },

  convertToRedaction: (clipId: string) => {
    const { clips, tracks } = get().project.timeline;
    if (clipOnLockedTrack(clips, tracks, clipId)) return false; // ESCSUITE-84
    const target = clips.find((c) => c.id === clipId && c.overlayType === 'shape' && c.shapeData);
    if (!target || isRedactionShape(target.shapeData)) return false;
    const converted = toRedaction(target);

    set((state) => {
      const newClips = state.project.timeline.clips.map((clip) => (clip.id === clipId ? converted : clip));
      return {
        project: {
          ...state.project,
          modified: Date.now(),
          timeline: { ...state.project.timeline, clips: newClips },
        },
        history: pushToHistory(state),
      };
    });

    return true;
  },
});
