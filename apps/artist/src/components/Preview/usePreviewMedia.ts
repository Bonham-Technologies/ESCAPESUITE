// The media the preview draws from: one object URL and one element per source
// — and, for a source with more than one clip live at once, one element per
// such clip, all over that one URL (ESCSUITE-313).
//
// Every clip on the timeline points at a source blob in IndexedDB. Something
// has to turn those blobs into things a canvas can draw — a <video>, an <img>
// — and then take them away again when the clip that needed them goes. That
// bookkeeping is what lives here: load the blobs the timeline currently wants,
// reconcile one element per URL, and revoke every URL the timeline no longer
// asks for (and all of them on unmount, where a leak would outlive the editor).
//
// The elements are handed back as refs rather than state deliberately: the
// draw loop reads them sixty times a second, and a re-render per element
// change would be a render per loaded clip.
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useEditorStore } from '../../store/projectStore';
import { getVideoBlob } from '../../core/storage';
import { unloadMediaElement } from '../../core/unloadMedia';

/** What the preview needs to draw and play the timeline's media. */
export interface PreviewMedia {
  /** One <video> per loaded video source, keyed by source id: each source's slot 0. */
  videoElementsRef: RefObject<Map<string, HTMLVideoElement>>;
  /**
   * A video source's further elements, slot 1 onwards (ESCSUITE-313,
   * `core/elementSlots.ts`): one per clip of that source live at the playhead
   * beyond the first, made by `previewVideoForSlot` the first time a frame
   * needs it, kept while the source is used, emptied with it.
   */
  extraVideoElementsRef: RefObject<Map<string, HTMLVideoElement[]>>;
  /** One <img> per loaded image source, keyed by source id. */
  imageElementsRef: RefObject<Map<string, HTMLImageElement>>;
  /** One <audio> per loaded audio-only source, keyed by source id. */
  audioElementsRef: RefObject<Map<string, HTMLAudioElement>>;
  /** True while blobs for newly referenced sources are still being fetched. */
  isLoading: boolean;
  /** Changes when the set of loaded video sources changes — a redraw cue. */
  videoUrlsKey: string;
  /** Changes when the set of loaded image sources changes — a redraw cue. */
  imageUrlsKey: string;
}

/**
 * Where the preview's `<video>` elements live (ESCSUITE-399): in the document,
 * on screen, 1 px and transparent. WebKit draws a video's frames only while the
 * element is laid out on screen, so a detached element, the way they were
 * built, painted the preview canvas black in Safari. `drawImage` reads the
 * decoded frame at its full size, whatever size the element is shown at.
 */
const PREVIEW_VIDEO_HOST_ID = 'artist-preview-videos';

function previewVideoHost(): HTMLElement {
  const existing = document.getElementById(PREVIEW_VIDEO_HOST_ID);
  if (existing) return existing;
  const host = document.createElement('div');
  host.id = PREVIEW_VIDEO_HOST_ID;
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText =
    'position:fixed;top:0;left:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1;';
  document.body.appendChild(host);
  return host;
}

/** A preview `<video>` over `url`: muted until playback routes its sound. */
function createPreviewVideoElement(url: string): HTMLVideoElement {
  const video = document.createElement('video');
  video.src = url;
  video.preload = 'auto';
  video.playsInline = true;
  video.muted = true; // Start muted, we'll unmute the active audio track
  video.crossOrigin = 'anonymous';
  video.style.cssText = 'display:block;width:1px;height:1px;';
  previewVideoHost().appendChild(video);
  return video;
}

/**
 * Stop, empty and take out of the document one preview `<video>`. Emptied with
 * `unloadMediaElement`, so it stops reading its source before that source's URL
 * is revoked (ESCSUITE-546).
 */
function releasePreviewVideo(video: HTMLVideoElement): void {
  video.pause();
  unloadMediaElement(video);
  video.remove();
}

/** Stop and empty one preview `<audio>`. */
function releasePreviewAudio(audio: HTMLAudioElement): void {
  audio.pause();
  unloadMediaElement(audio);
}

/**
 * A source's `slot`-th preview element, making any missing up to it over the
 * URL its own element reads (ESCSUITE-313). Slot 0 is the source's own
 * element; a source with none has no further ones either.
 *
 * Synchronous, like everything else the preview does with its elements: an
 * element is usable — seekable, and drawn once `isDrawableVideo` says so — from
 * the moment it exists, and the paused frame's readiness listener
 * (ESCSUITE-264) paints again when its first frame lands.
 */
export function previewVideoForSlot(
  videos: ReadonlyMap<string, HTMLVideoElement>,
  extras: Map<string, HTMLVideoElement[]>,
  sourceId: string,
  slot: number
): HTMLVideoElement | undefined {
  const own = videos.get(sourceId);
  if (!own || slot === 0) return own;
  let list = extras.get(sourceId);
  if (!list) {
    list = [];
    extras.set(sourceId, list);
  }
  while (list.length < slot) {
    list.push(createPreviewVideoElement(own.src));
  }
  return list[slot - 1];
}

/** Pause and empty a source's further elements, and forget them. */
function releaseExtraVideos(extras: Map<string, HTMLVideoElement[]>, sourceId: string): void {
  for (const video of extras.get(sourceId) ?? []) releasePreviewVideo(video);
  extras.delete(sourceId);
}

/**
 * Load, reconcile and release the preview's media elements.
 *
 * Reads the clips and source media straight from the editor store, so the
 * component that calls it needs to pass nothing and re-subscribes to nothing.
 */
export function usePreviewMedia(): PreviewMedia {
  const videoElementsRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const extraVideoElementsRef = useRef<Map<string, HTMLVideoElement[]>>(new Map());
  const imageElementsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const [videoUrls, setVideoUrls] = useState<Map<string, string>>(new Map());
  const [imageUrls, setImageUrls] = useState<Map<string, string>>(new Map());
  const [audioUrls, setAudioUrls] = useState<Map<string, string>>(new Map());
  const [isLoading, setIsLoading] = useState(false);

  // The URL maps the last load to finish published, set as it publishes them.
  //
  // A load reads these, not the state above: its closure's state is the maps
  // as they were when it started, and the run before it may have published
  // since. The unmount cleanup reads them too, once, so it needs a live view
  // that does not make it re-register each time they change.
  const committedUrlsRef = useRef({
    video: new Map<string, string>(),
    image: new Map<string, string>(),
    audio: new Map<string, string>(),
  });

  const clips = useEditorStore((state) => state.project.timeline.clips);
  const tracks = useEditorStore((state) => state.project.timeline.tracks);
  const sourceVideos = useEditorStore((state) => state.sourceVideos);

  // Preload all videos, images, and audio
  // Create a stable dependency key that changes when clips or sourceVideos change
  const clipSourceIds = useMemo(() =>
    [...new Set(clips.map(c => c.sourceVideoId).filter(id => id))].sort().join(','),
    [clips]
  );
  const sourceVideoIds = useMemo(() =>
    sourceVideos.map(s => s.id).sort().join(','),
    [sourceVideos]
  );

  useEffect(() => {
    // Set when a newer run starts or the hook unmounts (ESCSUITE-549). A run
    // waits on IndexedDB once per new source, and a run something newer has
    // superseded must not act on what it found: the newer run already decided
    // which URLs to keep, from the same maps. It revokes the URLs it made
    // itself and publishes nothing.
    let superseded = false;
    const loadAllMedia = async () => {
      const {
        video: videoUrls,
        image: imageUrls,
        audio: audioUrls,
      } = committedUrlsRef.current;
      const created: string[] = [];
      const sourceIds = [...new Set(clips.map(c => c.sourceVideoId).filter(id => id))];
      const newVideoUrls = new Map<string, string>();
      const newImageUrls = new Map<string, string>();
      const newAudioUrls = new Map<string, string>();

      // Only show loading if we need to fetch new media
      const needsLoading = sourceIds.some(id => {
        const sourceMedia = sourceVideos.find(s => s.id === id);
        const isImage = sourceMedia?.mediaType === 'image';
        const isAudio = sourceMedia?.mediaType === 'audio';
        if (isImage) return !imageUrls.has(id);
        if (isAudio) return !audioUrls.has(id);
        return !videoUrls.has(id);
      });

      if (needsLoading) {
        setIsLoading(true);
      }

      for (const sourceId of sourceIds) {
        // Check media type
        const sourceMedia = sourceVideos.find(s => s.id === sourceId);
        const isImage = sourceMedia?.mediaType === 'image';
        const isAudio = sourceMedia?.mediaType === 'audio';

        if (isImage) {
          // Handle image
          if (imageUrls.has(sourceId)) {
            newImageUrls.set(sourceId, imageUrls.get(sourceId)!);
            continue;
          }
        } else if (isAudio) {
          // Handle audio
          if (audioUrls.has(sourceId)) {
            newAudioUrls.set(sourceId, audioUrls.get(sourceId)!);
            continue;
          }
        } else {
          // Handle video
          if (videoUrls.has(sourceId)) {
            newVideoUrls.set(sourceId, videoUrls.get(sourceId)!);
            continue;
          }
        }

        try {
          // Repairs and rewrites a row re-indexed with cues on delta frames (ESCSUITE-359).
          const blob = await getVideoBlob(sourceId, { persistRepair: true });
          if (superseded) break;
          if (blob) {
            const url = URL.createObjectURL(blob);
            created.push(url);
            if (isImage) {
              newImageUrls.set(sourceId, url);
            } else if (isAudio) {
              newAudioUrls.set(sourceId, url);
            } else {
              newVideoUrls.set(sourceId, url);
            }
          }
        } catch (error) {
          console.error('Failed to load media:', error);
        }
      }

      if (superseded) {
        created.forEach(url => URL.revokeObjectURL(url));
        return;
      }

      // Cleanup old video URLs that are no longer needed. Each element over a
      // URL is emptied before the URL goes (ESCSUITE-546): an element still
      // pointing at a revoked URL keeps requesting it.
      videoUrls.forEach((url, id) => {
        if (!newVideoUrls.has(id)) {
          const video = videoElementsRef.current.get(id);
          if (video) {
            releasePreviewVideo(video);
            videoElementsRef.current.delete(id);
          }
          releaseExtraVideos(extraVideoElementsRef.current, id);
          URL.revokeObjectURL(url);
        }
      });

      // Cleanup old image URLs
      imageUrls.forEach((url, id) => {
        if (!newImageUrls.has(id)) {
          URL.revokeObjectURL(url);
        }
      });

      // Cleanup old audio URLs, emptying each element first
      audioUrls.forEach((url, id) => {
        if (!newAudioUrls.has(id)) {
          const audio = audioElementsRef.current.get(id);
          if (audio) {
            releasePreviewAudio(audio);
            audioElementsRef.current.delete(id);
          }
          URL.revokeObjectURL(url);
        }
      });

      committedUrlsRef.current = { video: newVideoUrls, image: newImageUrls, audio: newAudioUrls };
      setVideoUrls(newVideoUrls);
      setImageUrls(newImageUrls);
      setAudioUrls(newAudioUrls);
      setIsLoading(false);
    };

    loadAllMedia();
    return () => {
      superseded = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the id strings above on purpose: `clips` and `sourceVideos` change identity on every edit, and the URL maps are this effect's own output, so listing them would reload media on each edit and loop on its own writes
  }, [clipSourceIds, sourceVideoIds]);

  // Create/update video elements
  useEffect(() => {
    const existingVideos = videoElementsRef.current;
    const newVideos = new Map<string, HTMLVideoElement>();

    videoUrls.forEach((url, sourceId) => {
      if (existingVideos.has(sourceId)) {
        newVideos.set(sourceId, existingVideos.get(sourceId)!);
      } else {
        newVideos.set(sourceId, createPreviewVideoElement(url));
      }
    });

    existingVideos.forEach((video, id) => {
      if (!newVideos.has(id)) {
        releasePreviewVideo(video);
        releaseExtraVideos(extraVideoElementsRef.current, id);
      }
    });

    videoElementsRef.current = newVideos;

    // Canvas dimensions are now driven by project.resolution from the store
    // No need to derive from source video dimensions
  }, [videoUrls, sourceVideos, clips, tracks]);

  // Create/update image elements
  useEffect(() => {
    const existingImages = imageElementsRef.current;
    const newImages = new Map<string, HTMLImageElement>();

    imageUrls.forEach((url, sourceId) => {
      if (existingImages.has(sourceId)) {
        newImages.set(sourceId, existingImages.get(sourceId)!);
      } else {
        const img = document.createElement('img');
        img.src = url;
        img.crossOrigin = 'anonymous';
        newImages.set(sourceId, img);
      }
    });

    imageElementsRef.current = newImages;
  }, [imageUrls]);

  // Create/update audio elements
  useEffect(() => {
    const existingAudios = audioElementsRef.current;
    const newAudios = new Map<string, HTMLAudioElement>();

    audioUrls.forEach((url, sourceId) => {
      if (existingAudios.has(sourceId)) {
        newAudios.set(sourceId, existingAudios.get(sourceId)!);
      } else {
        const audio = document.createElement('audio');
        audio.src = url;
        audio.preload = 'auto';
        newAudios.set(sourceId, audio);
      }
    });

    // Pause and cleanup old audio elements
    existingAudios.forEach((audio, id) => {
      if (!newAudios.has(id)) releasePreviewAudio(audio);
    });

    audioElementsRef.current = newAudios;
  }, [audioUrls]);

  // Cleanup. It must run once, on unmount only — the reconcile effect hands
  // URLs from the old map to the new one, so a cleanup keyed on the maps would
  // revoke URLs that are still in use — and so reads the published URLs from
  // `committedUrlsRef`. A load still in flight revokes its own (ESCSUITE-549).
  useEffect(() => {
    // One map for the hook's life — further elements are added to it, never a
    // new one put in its place — so the cleanup can hold it from here.
    const extraVideos = extraVideoElementsRef.current;
    return () => {
      // Elements first, URLs after (ESCSUITE-546).
      videoElementsRef.current.forEach((video, id) => {
        releasePreviewVideo(video);
        releaseExtraVideos(extraVideos, id);
      });
      audioElementsRef.current.forEach(releasePreviewAudio);
      for (const urls of Object.values(committedUrlsRef.current)) {
        urls.forEach(url => URL.revokeObjectURL(url));
      }
    };
  }, []);

  // Redraw cues for the render loop: which sources are loaded, not which URLs,
  // so a reload of the same set does not retrigger the redraw.
  const videoUrlsKey = useMemo(() => [...videoUrls.keys()].sort().join(','), [videoUrls]);
  const imageUrlsKey = useMemo(() => [...imageUrls.keys()].sort().join(','), [imageUrls]);

  return {
    videoElementsRef,
    extraVideoElementsRef,
    imageElementsRef,
    audioElementsRef,
    isLoading,
    videoUrlsKey,
    imageUrlsKey,
  };
}
