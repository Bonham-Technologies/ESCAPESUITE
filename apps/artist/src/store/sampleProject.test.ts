// The sample project's timeline half (ESCSUITE-611): what placing it writes,
// when it refuses, and that one undo takes all of it off.
import { describe, it, expect, beforeEach } from 'vitest';
import { useEditorStore } from './projectStore';
import { DEFAULT_PROJECT_NAME } from './projectFactory';
import { isRedaction, redactionHolds } from './redaction';
import { makeSourceVideo, makeTrack } from '../test/fixtures/clipFixtures';
import { captionStyleFor } from '../core/captions';
import {
  SAMPLE_CAPTION,
  SAMPLE_HEIGHT,
  SAMPLE_MARKER,
  SAMPLE_PROJECT_NAME,
  SAMPLE_REDACT,
  SAMPLE_SECONDS,
  SAMPLE_WIDTH,
} from '../core/sampleProject';
import type { SourceVideo } from './types';

const sampleVideo = (overrides: Partial<SourceVideo> = {}) =>
  makeSourceVideo({
    id: 'sample',
    name: 'Sample clip.webm',
    duration: SAMPLE_SECONDS,
    width: SAMPLE_WIDTH,
    height: SAMPLE_HEIGHT,
    mimeType: 'video/webm',
    ...overrides,
  });

function importSample(source: SourceVideo = sampleVideo()): SourceVideo {
  useEditorStore.getState().addSourceVideo(source);
  return source;
}

const state = () => useEditorStore.getState();
const clips = () => state().project.timeline.clips;
const trackOf = (trackId: string) => state().project.timeline.tracks.find((t) => t.id === trackId)!;

describe('placeSampleProject', () => {
  beforeEach(() => {
    state().resetProject();
    state().clearHistory();
  });

  it('places the clip, a caption, a Redact box and a marker as one undo step', () => {
    const source = importSample();
    state().seekTo(3);
    expect(state().history.past).toHaveLength(0);

    expect(state().placeSampleProject(source)).toBe('placed');

    expect(state().history.past).toHaveLength(1);
    const [clip, redact, caption] = clips();
    expect(clips()).toHaveLength(3);

    // The clip: the whole sample, from 0, fitted to the 1920x1080 canvas (2x).
    expect(clip).toMatchObject({
      sourceVideoId: 'sample',
      name: 'Sample clip.webm',
      startTime: 0,
      endTime: SAMPLE_SECONDS,
      duration: SAMPLE_SECONDS,
      timelinePosition: 0,
    });
    expect(clip.transform.scaleX).toBe(2);
    expect(clip.transform.scaleY).toBe(2);

    // The Redact box: a real redaction, the whole clip long, above the clip,
    // where the sample's frame puts it (the frame fills the canvas here).
    expect(isRedaction(redact)).toBe(true);
    expect(redactionHolds(redact)).toBe(true);
    expect(redact).toMatchObject({ name: 'Redact', timelinePosition: 0, duration: SAMPLE_SECONDS });
    expect(redact.shapeData!.x).toBeCloseTo(SAMPLE_REDACT.x);
    expect(redact.shapeData!.y).toBeCloseTo(SAMPLE_REDACT.y);
    expect(redact.shapeData!.width).toBeCloseTo(SAMPLE_REDACT.width);
    expect(redact.shapeData!.height).toBeCloseTo(SAMPLE_REDACT.height);
    expect(trackOf(redact.trackId).index).toBeGreaterThan(trackOf(clip.trackId).index);
    expect(trackOf(redact.trackId).name).toBe('Redact');

    // The caption: on a Captions track, in the caption look.
    expect(trackOf(caption.trackId).kind).toBe('captions');
    expect(caption.overlayType).toBe('text');
    expect(caption.timelinePosition).toBe(SAMPLE_CAPTION.start);
    expect(caption.duration).toBeCloseTo(SAMPLE_CAPTION.end - SAMPLE_CAPTION.start);
    expect(caption.textData!.text.replace(/\n/g, ' ')).toBe(SAMPLE_CAPTION.text);
    expect(caption.textData!.fontSize).toBe(captionStyleFor({ width: 1920, height: 1080 }).fontSize);

    expect(state().markers).toEqual([
      expect.objectContaining({ time: SAMPLE_MARKER.time, label: SAMPLE_MARKER.label }),
    ]);
    expect(state().project.name).toBe(SAMPLE_PROJECT_NAME);
    expect(state().project.timeline.duration).toBe(SAMPLE_SECONDS);
    expect(state().currentTime).toBe(0);
    expect(state().project.timeline.tracks).toHaveLength(3);
  });

  it('comes off with one undo, marker and name included, and back with one redo', () => {
    const source = importSample();
    state().placeSampleProject(source);

    state().undo();
    expect(clips()).toEqual([]);
    expect(state().markers).toEqual([]);
    expect(state().project.name).toBe(DEFAULT_PROJECT_NAME);
    expect(state().history.past).toHaveLength(0);
    // The file stays in the library, like every import (ESCSUITE-244).
    expect(state().sourceVideos.map((v) => v.id)).toEqual(['sample']);

    state().redo();
    expect(clips()).toHaveLength(3);
    expect(state().markers).toHaveLength(1);
    expect(state().project.name).toBe(SAMPLE_PROJECT_NAME);
  });

  it('adds its marker among the markers already there, and the undo takes only its own', () => {
    state().addMarker(4, 'Later')
    state().addMarker(1, 'Earlier')
    state().placeSampleProject(importSample())
    expect(state().markers.map((m) => m.label)).toEqual(['Earlier', SAMPLE_MARKER.label, 'Later'])
    state().undo()
    expect(state().markers.map((m) => m.label)).toEqual(['Earlier', 'Later'])
  })

  it('keeps a name the user gave the project', () => {
    state().setProject({ ...state().project, name: 'My demo' });
    state().clearHistory();
    state().placeSampleProject(importSample());
    expect(state().project.name).toBe('My demo');
  });

  it('places nothing when the timeline already holds a clip', () => {
    const source = importSample();
    state().addTextOverlayClip({ text: 'Mine' });
    const before = state().history.past.length;
    expect(state().placeSampleProject(source)).toBe(false);
    expect(clips()).toHaveLength(1);
    expect(state().history.past).toHaveLength(before);
  });

  it('places nothing when something else reached the library meanwhile', () => {
    const source = importSample();
    state().addSourceVideo(makeSourceVideo({ id: 'theirs' }));
    expect(state().placeSampleProject(source)).toBe(false);
    expect(clips()).toEqual([]);
    expect(state().markers).toEqual([]);
  });

  it('places nothing for a source the library does not hold', () => {
    expect(state().placeSampleProject(sampleVideo())).toBe(false);
    expect(clips()).toEqual([]);
  });

  it('keeps the box on the card when the canvas is portrait: mapped through the letterboxed picture', () => {
    state().setProjectResolution(1080, 1920);
    state().placeSampleProject(importSample());
    const [clip, redact] = clips();
    const scale = 1080 / SAMPLE_WIDTH;
    expect(clip.transform.scaleX).toBeCloseTo(scale);
    const drawnHeight = SAMPLE_HEIGHT * scale;
    const top = (1920 - drawnHeight) / 2;
    expect(redact.shapeData!.x).toBeCloseTo(SAMPLE_REDACT.x);
    expect(redact.shapeData!.width).toBeCloseTo(SAMPLE_REDACT.width);
    expect(redact.shapeData!.y).toBeCloseTo((top + SAMPLE_REDACT.y * drawnHeight) / 1920);
    expect(redact.shapeData!.height).toBeCloseTo((SAMPLE_REDACT.height * drawnHeight) / 1920);
  });

  it('runs a still (the image fallback) for its own length', () => {
    const still = sampleVideo({ id: 'still', name: 'Sample picture.png', mediaType: 'image', duration: 5, mimeType: 'image/png' });
    state().placeSampleProject(importSample(still));
    expect(clips()[0]).toMatchObject({ sourceVideoId: 'still', duration: 5 });
  });

  it('cuts the caption and the marker to a source shorter than the sample', () => {
    state().placeSampleProject(importSample(sampleVideo({ duration: 2 })));
    const [clip, redact, caption] = clips();
    expect(clip.duration).toBe(2);
    expect(redact.duration).toBe(2);
    expect(caption.timelinePosition + caption.duration).toBeCloseTo(2);
    expect(state().markers[0].time).toBe(2);
  });

  it('skips a locked or hidden empty track for the clip, and reuses an unlocked Captions track', () => {
    const { tracks } = state().project.timeline;
    const captions = makeTrack({ id: 'cap', name: 'Captions', index: 3, kind: 'captions' });
    state().setProject({
      ...state().project,
      timeline: {
        ...state().project.timeline,
        tracks: [
          { ...tracks[0], locked: true },
          makeTrack({ id: 'hidden', index: 1, visible: false }),
          makeTrack({ id: 'free', index: 2 }),
          captions,
        ],
      },
    });
    state().clearHistory();
    state().placeSampleProject(importSample());
    const [clip, redact, caption] = clips();
    expect(clip.trackId).toBe('free');
    expect(caption.trackId).toBe('cap');
    expect(trackOf(redact.trackId).index).toBe(4);
  });

  it('takes the lowest free track, whatever order the tracks are listed in', () => {
    state().setProject({
      ...state().project,
      timeline: { ...state().project.timeline, tracks: [makeTrack({ id: 'high', index: 1 }), makeTrack({ id: 'low', index: 0 })] },
    })
    state().clearHistory()
    state().placeSampleProject(importSample())
    expect(clips()[0].trackId).toBe('low')
  })

  // ESCSUITE-618: a locked Captions track is left alone and no second one is
  // made, as `addCaptionCues` refuses there: the sample goes on without its
  // caption, the rest of it as usual, still one undo step.
  it('makes its own media track when none is free, and leaves a locked Captions track without a caption or a twin', () => {
    const { tracks } = state().project.timeline;
    state().setProject({
      ...state().project,
      timeline: {
        ...state().project.timeline,
        tracks: [{ ...tracks[0], locked: true }, makeTrack({ id: 'cap', index: 1, kind: 'captions', locked: true })],
      },
    });
    state().clearHistory();
    expect(state().placeSampleProject(importSample())).toBe('placed-without-caption');
    const [clip, redact] = clips();
    expect(clips()).toHaveLength(2);
    expect(clips().some((c) => c.overlayType === 'text')).toBe(false);
    expect(clip.trackId).not.toBe(tracks[0].id);
    expect(isRedaction(redact)).toBe(true);
    expect(new Set([clip.trackId, redact.trackId]).size).toBe(2);
    expect(trackOf(redact.trackId).index).toBeGreaterThan(trackOf(clip.trackId).index);
    const captionTracks = state().project.timeline.tracks.filter((t) => t.kind === 'captions');
    expect(captionTracks).toEqual([expect.objectContaining({ id: 'cap', locked: true })]);
    expect(state().markers.map((m) => m.label)).toEqual([SAMPLE_MARKER.label]);

    state().undo();
    expect(clips()).toHaveLength(0);
    expect(state().markers).toHaveLength(0);
  });

  it('places without a caption on an empty timeline whose only Captions track is locked', () => {
    state().setProject({
      ...state().project,
      timeline: {
        ...state().project.timeline,
        tracks: [...state().project.timeline.tracks, makeTrack({ id: 'cap', index: 5, kind: 'captions', locked: true })],
      },
    });
    state().clearHistory();
    expect(state().placeSampleProject(importSample())).toBe('placed-without-caption');
    expect(state().project.timeline.tracks.filter((t) => t.kind === 'captions')).toHaveLength(1);
    expect(clips().map((c) => c.overlayType ?? 'media')).toEqual(['media', 'shape']);
  });
});
