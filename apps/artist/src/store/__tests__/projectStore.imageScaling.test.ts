import { describe, it, expect, beforeEach } from 'vitest';
import { useEditorStore } from '../projectStore';
import type { SourceVideo } from '../types';
import { DEFAULT_TRANSFORM } from '../types';
import { fitToCanvasScale } from '../../utils/canvasFit';

function createSourceVideo(overrides: Partial<SourceVideo> = {}): SourceVideo {
  return {
    id: 'source-1',
    name: 'test.mp4',
    duration: 10,
    width: 1920,
    height: 1080,
    frameRate: 30,
    mimeType: 'video/mp4',
    size: 1000000,
    mediaType: 'video',
    ...overrides,
  };
}

/**
 * ESCSUITE-540, the owner's option A, "fit on add": a clip whose drawn size
 * differs from the canvas is scaled to fit it — letterboxed, nothing cut off,
 * filling one axis — when it is added; a clip the canvas's own size stays at
 * scale 1 (native pixels), so a take's webcam corner maths is unchanged.
 */
function addAndRead(source: SourceVideo, extra: Record<string, unknown> = {}) {
  const store = useEditorStore.getState();
  store.addSourceVideo(source);
  store.addClipToTimeline({
    id: `clip-${source.id}`,
    sourceVideoId: source.id,
    name: source.name,
    startTime: 0,
    endTime: 5,
    duration: 5,
    ...extra,
  });
  return useEditorStore.getState().project.timeline.clips.find((c) => c.id === `clip-${source.id}`)!;
}

/** The rectangle a clip draws on the canvas at its stored scale, in canvas pixels. */
function drawnBox(width: number, height: number, scale: number) {
  return { width: width * scale, height: height * scale };
}

describe('Fit on add (ESCSUITE-540)', () => {
  beforeEach(() => {
    useEditorStore.getState().resetProject();
    useEditorStore.getState().clearHistory();
  });

  describe('a clip larger than the canvas fits inside it', () => {
    it('scales a 2560x1440 video to 0.75 on a 1920x1080 project, centred, nothing cut off', () => {
      const clip = addAndRead(createSourceVideo({ id: 'vid-1440', name: '1440p.webm', width: 2560, height: 1440, mimeType: 'video/webm' }));
      expect(clip.transform.scaleX).toBeCloseTo(0.75, 10);
      expect(clip.transform.scaleY).toBeCloseTo(0.75, 10);
      expect(clip.transform).toMatchObject({ x: 0.5, y: 0.5, rotation: 0, opacity: 1 });
      const box = drawnBox(2560, 1440, clip.transform.scaleX);
      expect(box.width).toBeCloseTo(1920, 6);
      expect(box.height).toBeCloseTo(1080, 6);
    });

    it('scales a 4K video to 0.5 on a 1080p project', () => {
      const clip = addAndRead(createSourceVideo({ id: 'vid-4k', name: '4k-video.mp4', width: 3840, height: 2160 }));
      expect(clip.transform.scaleX).toBe(0.5);
      expect(clip.transform.scaleY).toBe(0.5);
    });

    it('letterboxes a 4000x3000 (4:3) image: full height, bars at the sides', () => {
      const clip = addAndRead(createSourceVideo({ id: 'img-large', name: 'large.png', width: 4000, height: 3000, mediaType: 'image', mimeType: 'image/png' }));
      expect(clip.transform.scaleX).toBe(clip.transform.scaleY);
      const box = drawnBox(4000, 3000, clip.transform.scaleX);
      expect(box.height).toBeCloseTo(1080, 6);
      expect(box.width).toBeLessThanOrEqual(1920);
    });

    it('fits a wide panorama by its width', () => {
      const clip = addAndRead(createSourceVideo({ id: 'img-wide', name: 'panorama.jpg', width: 5000, height: 500, mediaType: 'image', mimeType: 'image/jpeg' }));
      const box = drawnBox(5000, 500, clip.transform.scaleX);
      expect(box.width).toBeCloseTo(1920, 6);
      expect(box.height).toBeLessThanOrEqual(1080);
    });

    it('fits a portrait window capture by its height', () => {
      const clip = addAndRead(createSourceVideo({ id: 'vid-portrait', name: 'window.webm', width: 1000, height: 1600, mimeType: 'video/webm' }));
      const box = drawnBox(1000, 1600, clip.transform.scaleX);
      expect(box.height).toBeCloseTo(1080, 6);
      expect(box.width).toBeLessThanOrEqual(1920);
    });
  });

  describe('a clip smaller than the canvas is scaled up to fill one axis', () => {
    it('scales a 640x360 video to 3 on a 1080p project', () => {
      const clip = addAndRead(createSourceVideo({ id: 'vid-360', name: '360p.webm', width: 640, height: 360, mimeType: 'video/webm' }));
      expect(clip.transform.scaleX).toBe(3);
      expect(clip.transform.scaleY).toBe(3);
    });

    it('scales a 720p video to 1.5 on a 1080p project', () => {
      const clip = addAndRead(createSourceVideo({ id: 'vid-720', name: '720p-video.mp4', width: 1280, height: 720 }));
      expect(clip.transform.scaleX).toBe(1.5);
      expect(clip.transform.scaleY).toBe(1.5);
    });

    it('scales a 150x100 image up until it touches the canvas edge on one axis', () => {
      const clip = addAndRead(createSourceVideo({ id: 'img-small', name: 'icon.png', width: 150, height: 100, mediaType: 'image', mimeType: 'image/png' }));
      const box = drawnBox(150, 100, clip.transform.scaleX);
      expect(box.height).toBeCloseTo(1080, 6);
      expect(box.width).toBeLessThanOrEqual(1920);
    });
  });

  describe('a clip the canvas size stays at native pixels', () => {
    it('keeps a 1920x1080 image at scale 1 on a 1080p project', () => {
      const clip = addAndRead(createSourceVideo({ id: 'img-exact', name: 'exact.png', mediaType: 'image', mimeType: 'image/png' }));
      expect(clip.transform.scaleX).toBe(1);
      expect(clip.transform.scaleY).toBe(1);
    });

    it('keeps a 1920x1080 video at exactly the default transform', () => {
      const clip = addAndRead(createSourceVideo({ id: 'vid-1080' }));
      expect(clip.transform).toEqual(DEFAULT_TRANSFORM);
    });
  });

  describe('the fit follows the project, not a fixed 1080p', () => {
    it('scales a 1920x1080 photo to 2 on a 4K project', () => {
      useEditorStore.getState().setProjectResolution(3840, 2160);
      const clip = addAndRead(createSourceVideo({ id: 'img-hd', name: 'hd-photo.jpg', mediaType: 'image', mimeType: 'image/jpeg' }));
      expect(clip.transform.scaleX).toBe(2);
      expect(clip.transform.scaleY).toBe(2);
    });

    it('fits a 16:9 clip into a vertical 1080x1920 project by its width', () => {
      useEditorStore.getState().setProjectResolution(1080, 1920);
      const clip = addAndRead(createSourceVideo({ id: 'vid-16x9' }));
      const box = drawnBox(1920, 1080, clip.transform.scaleX);
      expect(box.width).toBeCloseTo(1080, 6);
      expect(box.height).toBeLessThanOrEqual(1920);
    });
  });

  describe('what the fit measures', () => {
    it('fits the cropped region a clip arrives with, as Fit to Canvas does', () => {
      // Keeping the left half of a 3840x2160 source leaves 1920x2160 drawn at
      // scale 1, which fits the 1080p canvas at 0.5 by its height.
      const clip = addAndRead(
        createSourceVideo({ id: 'vid-crop', width: 3840, height: 2160 }),
        { crop: { left: 0, top: 0, right: 0.5, bottom: 0 } }
      );
      expect(clip.transform.scaleX).toBe(0.5);
    });

    it('agrees with the inspector\'s Fit to Canvas, so pressing it afterwards changes nothing', () => {
      const source = createSourceVideo({ id: 'vid-odd', width: 1366, height: 768 });
      const clip = addAndRead(source);
      expect(clip.transform.scaleX).toBe(fitToCanvasScale({ width: 1920, height: 1080 }, { width: 1366, height: 768 }));
    });
  });

  describe('clips with nothing to fit keep the default transform', () => {
    it('leaves an audio clip (no dimensions) at scale 1', () => {
      const clip = addAndRead(createSourceVideo({ id: 'audio-1', name: 'song.mp3', width: 0, height: 0, mediaType: 'audio', mimeType: 'audio/mpeg' }));
      expect(clip.transform).toEqual(DEFAULT_TRANSFORM);
    });

    it('leaves a clip whose source is not in the library at scale 1', () => {
      useEditorStore.getState().addClipToTimeline({
        id: 'clip-orphan', sourceVideoId: 'not-there', name: 'gone.webm', startTime: 0, endTime: 5, duration: 5,
      });
      const clip = useEditorStore.getState().project.timeline.clips.find((c) => c.id === 'clip-orphan')!;
      expect(clip.transform).toEqual(DEFAULT_TRANSFORM);
    });

    it('leaves an overlay clip at scale 1 even if it names a sized source', () => {
      useEditorStore.getState().addSourceVideo(createSourceVideo({ id: 'vid-big', width: 3840, height: 2160 }));
      useEditorStore.getState().addClipToTimeline({
        id: 'clip-text', sourceVideoId: 'vid-big', name: 'Title', startTime: 0, endTime: 5, duration: 5, overlayType: 'text',
      });
      const clip = useEditorStore.getState().project.timeline.clips.find((c) => c.id === 'clip-text')!;
      expect(clip.transform).toEqual(DEFAULT_TRANSFORM);
    });
  });

  describe('scale is stored per clip', () => {
    it('does not refit an existing clip when the project resolution changes later', () => {
      const clip = addAndRead(createSourceVideo({ id: 'vid-1440', width: 2560, height: 1440 }));
      useEditorStore.getState().setProjectResolution(3840, 2160);
      const after = useEditorStore.getState().project.timeline.clips.find((c) => c.id === clip.id)!;
      expect(after.transform.scaleX).toBe(clip.transform.scaleX);
    });

    it('reopens a saved project with the stored scale, not a fresh fit', () => {
      const clip = addAndRead(createSourceVideo({ id: 'vid-1440', width: 2560, height: 1440 }));
      const saved = JSON.parse(JSON.stringify(useEditorStore.getState().project));
      // A clip saved before this change sat at scale 1; reopening keeps it there.
      saved.timeline.clips[0].transform.scaleX = 1;
      saved.timeline.clips[0].transform.scaleY = 1;
      useEditorStore.getState().resetProject();
      useEditorStore.getState().setProject(saved);
      const reopened = useEditorStore.getState().project.timeline.clips.find((c) => c.id === clip.id)!;
      expect(reopened.transform.scaleX).toBe(1);
      expect(reopened.transform.scaleY).toBe(1);
    });
  });
});
