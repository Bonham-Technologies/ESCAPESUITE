// Video processing utilities using native browser APIs

import { v4 as uuidv4 } from 'uuid';
import type { SourceVideo, WaveformPeak } from '../store/types';
import { DEFAULT_IMAGE_DURATION } from '../store/types';
import { storeVideo, storeThumbnail } from './storage';
import { extractWaveformData, resamplePeaks } from '../utils/waveform';
import { FRAME_RATE_PROBE, measureFrameRate } from './frameRateProbe';
import { containerTracks } from './containerTracks';
import { withSeekIndex } from './webmSeekIndex';
import { unloadMediaElement } from './unloadMedia';
import { visibleDeadline } from './visibleDeadline';

/**
 * Seek target used to make a browser discover a duration it did not read from
 * the container. Browsers clamp a seek to the end of the media, and Chromium
 * scans the file to find that end — which is the only way to learn the length
 * of a WebM written without a Duration element.
 */
const END_SEEK_TARGET = Number.MAX_SAFE_INTEGER;

/** How long to wait for the end seek to report back before giving up. */
const DURATION_PROBE_TIMEOUT_MS = 5000;

/**
 * How long to wait for `loadedmetadata` (or `error`) after the element's source
 * is set (ESCSUITE-249). A file the browser neither decodes nor rejects used to
 * leave its upload row on "Processing..." forever; this fails it so the row
 * shows an error and can be dismissed. Generous, because a multi-gigabyte file
 * on a slow disk legitimately takes a while to reach its header.
 */
export const METADATA_LOAD_TIMEOUT_MS = 15_000;

/** A duration we can build a clip from: a real, positive number of seconds. */
function isUsableDuration(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/**
 * Resolve the playable length of a media file, recovering it from the media
 * itself when the container never declared one.
 *
 * A WebM with no Duration/Cues element — raw MediaRecorder output, or an
 * ESCAPECRAFT take whose metadata fix failed — reports `Infinity` (or `0`) on
 * `loadedmetadata`. Rather than accept a clip that is infinitely long, seek
 * past the end so the browser scans the container, and take the first real
 * length it reports: `duration` if it has one, otherwise the position the seek
 * clamped to. If neither arrives, reject — a rejection surfaces through the
 * same path a failed load does.
 *
 * Both importers go through here: the same headerless WebM arrives as a video
 * or as an audio-only take, and the only thing that differs is the word in the
 * failure message. The caller owns the element and creates the object URL;
 * this owns the listeners, the probe's timer, and the single revoke that
 * happens however the promise settles.
 *
 * Exported for `projectManager.ts`'s blob-probe fallback (ESCSUITE-97): a
 * `.veditor` file saved before its `SourceVideo` metadata was persisted has
 * no choice but to re-derive duration from the blob, and that fallback must
 * fail the same way an import does rather than re-introduce `Infinity` with
 * a hand-rolled `element.duration` read.
 */
export function loadMediaDuration(
  element: HTMLMediaElement,
  objectUrl: string,
  name: string,
  kind: 'video' | 'audio'
): Promise<number> {
  return settleMediaDuration(element, name, kind).finally(() => releaseProbe(element, objectUrl));
}

/**
 * {@link loadMediaDuration} for a `<video>` whose picture size is wanted too:
 * the size is read before the element is emptied, which resets it to 0x0.
 */
export function loadVideoDurationAndSize(
  video: HTMLVideoElement,
  objectUrl: string,
  name: string
): Promise<{ duration: number; width: number; height: number }> {
  return settleMediaDuration(video, name, 'video')
    .then((duration) => ({ duration, width: video.videoWidth, height: video.videoHeight }))
    .finally(() => releaseProbe(video, objectUrl));
}

/**
 * The end of every probe: empty the element, then revoke its URL. In that
 * order, or the element keeps requesting the dead URL (ESCSUITE-538).
 */
function releaseProbe(element: HTMLMediaElement, objectUrl: string): void {
  unloadMediaElement(element);
  URL.revokeObjectURL(objectUrl);
}

/**
 * `loadMediaDuration` without the revoke, for the one caller that still needs
 * the element's source once the length is known: `extractVideoMetadata` plays
 * the element to measure its frame rate (ESCSUITE-276) and revokes after that.
 */
function settleMediaDuration(
  element: HTMLMediaElement,
  name: string,
  kind: 'video' | 'audio'
): Promise<number> {
  return new Promise((resolve, reject) => {
    // Replaced by the end-seek probe with its own teardown: a no-op before there
    // is a probe to stop, and again after one has been stopped. Kept as a
    // variable so `release` can tear a probe down without branching on whether
    // one is running — an `error` after the seek has started must not leave the
    // timer armed, holding the element, the File and the URL for five seconds.
    let stopProbe = () => {};

    // Armed here, where the listeners are attached: every caller sets `src`
    // just before calling in, and the element cannot report before this turn
    // of the event loop ends. Only visible time counts: a hidden tab may not
    // load the element at all (ESCSUITE-725). Cleared by `loadedmetadata` (the end-seek probe
    // has its own timer from there), by `error` and by `release`.
    const stopMetadataDeadline = visibleDeadline(() => {
      fail(
        `Could not read ${name} \u2014 the browser did not report its metadata within ${METADATA_LOAD_TIMEOUT_MS / 1000} s`
      );
    }, METADATA_LOAD_TIMEOUT_MS);

    // Everything that happens exactly once, on whichever path settles first.
    const release = () => {
      stopMetadataDeadline();
      stopProbe();
      // `src` still points at a URL the caller is about to revoke, and some
      // browsers fire 'error' on a dangling src — which would re-enter `fail`
      // and settle a second time.
      element.onerror = null;
    };

    const succeed = (duration: number) => {
      release();
      resolve(duration);
    };

    const fail = (message: string) => {
      release();
      reject(new Error(message));
    };

    const probeDurationBySeekingToEnd = () => {
      const stopDeadline = visibleDeadline(() => {
        fail(`Could not determine the duration of ${name}`);
      }, DURATION_PROBE_TIMEOUT_MS);

      const onProbe = () => {
        // A browser that has not clamped the seek yet — or that clamps to a
        // `seekable` range whose end is still Infinity mid-scan — reports back
        // the position we asked for. That is a seek target, not a length, and
        // accepting it would put 285 million years into the timeline.
        const position = element.currentTime < END_SEEK_TARGET ? element.currentTime : 0;
        const discovered = isUsableDuration(element.duration) ? element.duration : position;
        // The other event may still carry the answer, so keep waiting rather
        // than resolving with a length that is no better than the one we had.
        if (!isUsableDuration(discovered)) return;
        succeed(discovered);
      };

      // Assigned after everything it tears down exists, and read only from
      // `release` — so no reference here resolves before it is initialised.
      stopProbe = () => {
        stopDeadline();
        element.removeEventListener('durationchange', onProbe);
        element.removeEventListener('seeked', onProbe);
      };

      element.addEventListener('durationchange', onProbe);
      element.addEventListener('seeked', onProbe);
      element.currentTime = END_SEEK_TARGET;
    };

    element.onloadedmetadata = () => {
      stopMetadataDeadline();
      if (isUsableDuration(element.duration)) {
        succeed(element.duration);
        return;
      }
      probeDurationBySeekingToEnd();
    };

    element.onerror = () => {
      fail(`Failed to load ${kind}: ${name}`);
    };
  });
}

/**
 * Extract metadata from a video file
 *
 * The length comes from the same probe `loadMediaDuration` runs, which seeks
 * for it when the container declares none; the dimensions are read off the
 * element once it has settled. The frame rate is measured by playing the
 * element at half speed for up to eight frames or 500 ms (`measureFrameRate`,
 * ESCSUITE-276) — but only when it decoded a picture, since a `<video>` with none presents
 * no frames and would only spend the 500 ms. A rate that could not be measured
 * is stored as 30, labelled `'assumed'`. The object URL is revoked once, after
 * all of that, however it settles.
 */
export async function extractVideoMetadata(file: File): Promise<SourceVideo> {
  const video = document.createElement('video');
  video.preload = 'metadata';

  const objectUrl = URL.createObjectURL(file);
  video.src = objectUrl;

  try {
    const duration = await settleMediaDuration(video, file.name, 'video');
    const measured =
      video.videoWidth > 0 && video.videoHeight > 0
        ? await measureFrameRate(video, FRAME_RATE_PROBE)
        : undefined;

    return {
      id: uuidv4(),
      name: file.name,
      duration,
      width: video.videoWidth,
      height: video.videoHeight,
      ...(measured === undefined
        ? { frameRate: 30, frameRateSource: 'assumed' as const }
        : { frameRate: measured, frameRateSource: 'measured' as const }),
      mimeType: file.type,
      size: file.size,
    };
  } finally {
    releaseProbe(video, objectUrl);
  }
}

/**
 * The duration to use for media already stored in IndexedDB.
 *
 * The `?loadVideo=` handoff from ESCAPECRAFT adds a stored recording straight
 * from its stored metadata, so it never passes through `extractVideoMetadata`.
 * CRAFT prefers the stored value to its own wall clock (its guard is
 * `metadata.duration > 0`, and `Infinity > 0` is true), so a take whose WebM
 * lost its Duration element arrives here with no usable length and would build
 * an infinitely long clip. Recover it from the blob the way an imported file
 * gets one; trust the stored value in every other case, which is the common one.
 */
export async function resolveStoredDuration(blob: Blob, metadata: SourceVideo): Promise<number> {
  if (isUsableDuration(metadata.duration)) {
    return metadata.duration;
  }
  // The length alone, not `extractVideoMetadata`: both callers — the CRAFT
  // handoff and the `.veditor` load — already carry a frame rate, and must not
  // spend up to 500 ms measuring one (ESCSUITE-276).
  const video = document.createElement('video');
  video.preload = 'metadata';
  const objectUrl = URL.createObjectURL(blob);
  video.src = objectUrl;
  return loadMediaDuration(video, objectUrl, metadata.name, 'video');
}

/**
 * How long the thumbnail's own element has to load and land its seek
 * (ESCSUITE-305). Firefox never completes a seek into a WebM with no Cues index
 * whose target needs a Cluster that does not start with a key frame, and with
 * no deadline the import sat on "Processing..." for ever. The same shape and
 * the same five seconds as ESCAPECRAFT's `THUMBNAIL_TIMEOUT_MS` (ESCSUITE-180):
 * a thumbnail is cosmetic, and `finishVideoFile` stores the video without one.
 */
export const THUMBNAIL_SEEK_TIMEOUT_MS = 5_000;

/**
 * Generate a thumbnail from a video at a specific time.
 *
 * One release path, run once on every settle: the deadline cleared, the
 * handlers detached, the element unloaded and the object URL revoked. A seek that lands clears the
 * deadline and detaches the error handler first, so from then on the only
 * thing that can settle the promise is the frame it draws.
 */
export async function generateThumbnail(
  file: File,
  time: number = 0,
  width: number = 160,
  height: number = 90
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;

    const objectUrl = URL.createObjectURL(file);

    const release = () => {
      stopDeadline();
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      // Unload the element, handlers first (an emptied source fires 'error'):
      // a wedged element left holding its source is one of the four after
      // which Firefox stops loading new <video>s at all (review round 1).
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(objectUrl);
    };
    const fail = (message: string) => {
      release();
      reject(new Error(message));
    };
    const stopDeadline = visibleDeadline(
      () =>
        fail(
          `Could not capture a thumbnail of "${file.name}" — the browser did not finish seeking within ${THUMBNAIL_SEEK_TIMEOUT_MS / 1000} s`
        ),
      THUMBNAIL_SEEK_TIMEOUT_MS
    );

    video.onloadedmetadata = () => {
      // Seek to the specified time (or 10% into the video if time is 0)
      video.currentTime = time || video.duration * 0.1;
    };

    video.onseeked = () => {
      // The seek landed: the deadline is met, and no load error can follow.
      stopDeadline();
      video.onerror = null;

      const canvas = document.createElement('canvas');
      const aspectRatio = video.videoWidth / video.videoHeight;

      // Maintain aspect ratio
      if (aspectRatio > width / height) {
        canvas.width = width;
        canvas.height = width / aspectRatio;
      } else {
        canvas.height = height;
        canvas.width = height * aspectRatio;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        fail('Failed to get canvas context');
        return;
      }

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      canvas.toBlob(
        (blob) => {
          release();
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('Failed to generate thumbnail'));
          }
        },
        'image/jpeg',
        0.8
      );
    };

    video.onerror = () => fail(`Failed to load video for thumbnail: ${file.name}`);

    video.src = objectUrl;
  });
}

/**
 * Process and store a video file
 */
export async function processVideoFile(original: File): Promise<SourceVideo> {
  const indexed = await withSeekIndexFirst(original);
  return finishVideoFile(indexed, await extractVideoMetadata(indexed.file));
}

/**
 * The file an import should work from: a WebM with no usable seek index
 * remuxed with one, so a browser that cannot seek it without one (Firefox) can
 * — ESCSUITE-305, `webmSeekIndex.ts`. It runs before the metadata probe
 * (ESCSUITE-324): a WebM with neither a Duration nor Cues is the file whose
 * end-seek wedges on Firefox, so the probe, the thumbnail, the waveform and the
 * stored bytes all read the repaired file. Anything else comes back as the very
 * same object, so an indexed WebM and every other type cost one header read at
 * most and are stored exactly as they came.
 */
async function withSeekIndexFirst(file: File): Promise<IndexedImport> {
  const bytes = await withSeekIndex(file, file.name);
  return {
    bytes,
    file: bytes === file ? file : new File([bytes], file.name, { type: bytes.type }),
  };
}

/** The bytes to store and the `File` the element-based probes load them from. */
interface IndexedImport {
  bytes: Blob;
  file: File;
}

/** The rest of `processVideoFile`, once the metadata is in hand. */
async function finishVideoFile({ bytes, file }: IndexedImport, metadata: SourceVideo): Promise<SourceVideo> {
  metadata.mediaType = 'video';
  metadata.size = bytes.size;

  // Generate thumbnail. The time is passed explicitly because generateThumbnail
  // loads its own element, which for a file with no duration header reports the
  // same Infinity this metadata was recovered from.
  try {
    const thumbnail = await generateThumbnail(file, metadata.duration * 0.1);
    await storeThumbnail(metadata.id, thumbnail);
    metadata.thumbnailUrl = URL.createObjectURL(thumbnail);
  } catch (error) {
    console.warn('Failed to generate thumbnail:', error);
  }

  // Extract audio waveform data (videos may have audio tracks)
  try {
    const { peaks, hasAudio, secondsPerPeak } = await extractWaveformData(file);
    metadata.waveformData = peaks;
    if (secondsPerPeak !== undefined) metadata.waveformSecondsPerPeak = secondsPerPeak;
    metadata.hasAudio = hasAudio;
  } catch (error) {
    console.warn('Failed to extract waveform data:', error);
    metadata.hasAudio = false;
  }

  // Store the video blob
  await storeVideo(metadata.id, bytes, metadata);

  return metadata;
}

/**
 * Extract metadata from an image file
 */
export async function extractImageMetadata(file: File): Promise<SourceVideo> {
  return new Promise((resolve, reject) => {
    const img = document.createElement('img');
    const objectUrl = URL.createObjectURL(file);
    img.src = objectUrl;

    img.onload = () => {
      const metadata: SourceVideo = {
        id: uuidv4(),
        name: file.name,
        duration: DEFAULT_IMAGE_DURATION, // Images have a default duration
        width: img.naturalWidth,
        height: img.naturalHeight,
        frameRate: 1, // Static image
        frameRateSource: 'assumed',
        mimeType: file.type,
        size: file.size,
        mediaType: 'image',
      };

      URL.revokeObjectURL(objectUrl);
      resolve(metadata);
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Failed to load image: ${file.name}`));
    };
  });
}

/**
 * Generate a thumbnail from an image file
 */
export async function generateImageThumbnail(
  file: File,
  width: number = 160,
  height: number = 90
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = document.createElement('img');
    const objectUrl = URL.createObjectURL(file);
    img.src = objectUrl;

    img.onload = () => {
      const canvas = document.createElement('canvas');
      const aspectRatio = img.naturalWidth / img.naturalHeight;

      // Maintain aspect ratio
      if (aspectRatio > width / height) {
        canvas.width = width;
        canvas.height = width / aspectRatio;
      } else {
        canvas.height = height;
        canvas.width = height * aspectRatio;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Failed to get canvas context'));
        return;
      }

      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      canvas.toBlob(
        (blob) => {
          URL.revokeObjectURL(objectUrl);
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('Failed to generate thumbnail'));
          }
        },
        'image/jpeg',
        0.8
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Failed to load image for thumbnail: ${file.name}`));
    };
  });
}

/**
 * Process and store an image file
 */
export async function processImageFile(file: File): Promise<SourceVideo> {
  // Extract metadata
  const metadata = await extractImageMetadata(file);

  // Generate thumbnail (use the image itself scaled down)
  try {
    const thumbnail = await generateImageThumbnail(file);
    await storeThumbnail(metadata.id, thumbnail);
    metadata.thumbnailUrl = URL.createObjectURL(thumbnail);
  } catch (error) {
    console.warn('Failed to generate thumbnail:', error);
  }

  // Store the image blob
  await storeVideo(metadata.id, file, metadata);

  return metadata;
}

/**
 * Extract metadata from an audio file
 *
 * The length comes from `loadMediaDuration`, the same probe the video importer
 * uses: an ESCAPECRAFT take recorded with no camera is raw MediaRecorder Opus
 * in a WebM with no Duration element, so it reports `Infinity` (or `0`) on
 * `loadedmetadata` here exactly as it does there, and an unchecked read builds
 * an infinitely long audio clip.
 */
export async function extractAudioMetadata(file: File): Promise<SourceVideo> {
  const audio = document.createElement('audio');
  audio.preload = 'metadata';

  const objectUrl = URL.createObjectURL(file);
  audio.src = objectUrl;

  const duration = await loadMediaDuration(audio, objectUrl, file.name, 'audio');

  return {
    id: uuidv4(),
    name: file.name,
    duration,
    width: 0, // Audio has no dimensions
    height: 0,
    frameRate: 0, // Not applicable for audio
    frameRateSource: 'assumed',
    mimeType: file.type,
    size: file.size,
    mediaType: 'audio',
  };
}

/**
 * Generate a waveform thumbnail for an audio file
 * Creates a visual representation of the audio waveform
 *
 * Drawn from the peaks `extractWaveformData` already made for the timeline
 * (ESCSUITE-338), so an audio import decodes its audio once: this used to run
 * its own whole-file `decodeAudioData` first, holding the decoded track twice
 * over. One column per pixel, each the min/max of the peaks under it. No peaks
 * (nothing decodable) draws the empty strip with its note glyph.
 */
export async function generateAudioThumbnail(
  peaks: WaveformPeak[],
  width: number = 160,
  height: number = 90
): Promise<Blob> {
  // Create canvas for waveform
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    throw new Error('Failed to get canvas context');
  }

  // Background
  ctx.fillStyle = '#2a2a2a';
  ctx.fillRect(0, 0, width, height);

  // Draw waveform
  const columns = resamplePeaks(peaks, width);
  const centerY = height / 2;

  ctx.strokeStyle = '#4a9eff';
  ctx.lineWidth = 1;
  ctx.beginPath();

  columns.forEach(({ min, max }, x) => {
    // Draw vertical line for this segment
    const minY = centerY + (min * centerY * 0.9);
    const maxY = centerY + (max * centerY * 0.9);

    ctx.moveTo(x, minY);
    ctx.lineTo(x, maxY);
  });

  ctx.stroke();

  // Add audio icon overlay
  ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
  ctx.font = 'bold 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('♪', width / 2, height / 2);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Failed to generate audio thumbnail'));
        }
      },
      'image/jpeg',
      0.8
    );
  });
}

/**
 * Process and store an audio file
 */
export async function processAudioFile(file: File): Promise<SourceVideo> {
  return finishAudioFile({ bytes: file, file });
}

/** `processAudioFile` over a file already given its seek index (ESCSUITE-324). */
async function finishAudioFile({ bytes, file }: IndexedImport): Promise<SourceVideo> {
  // Extract metadata
  const metadata = await extractAudioMetadata(file);

  // Extract waveform data for timeline visualization. The one decode of the
  // file's audio: the thumbnail below is drawn from these peaks (ESCSUITE-338).
  try {
    const { peaks, hasAudio, secondsPerPeak } = await extractWaveformData(file);
    metadata.waveformData = peaks;
    if (secondsPerPeak !== undefined) metadata.waveformSecondsPerPeak = secondsPerPeak;
    metadata.hasAudio = hasAudio;
  } catch (error) {
    console.warn('Failed to extract waveform data:', error);
    metadata.hasAudio = true; // Assume audio file has audio
  }

  // Generate waveform thumbnail
  try {
    const thumbnail = await generateAudioThumbnail(metadata.waveformData ?? []);
    await storeThumbnail(metadata.id, thumbnail);
    metadata.thumbnailUrl = URL.createObjectURL(thumbnail);
  } catch (error) {
    console.warn('Failed to generate audio thumbnail:', error);
  }

  // Store the audio blob
  await storeVideo(metadata.id, bytes, metadata);

  return metadata;
}

/** An Ogg movie that its extension labels as sound (ESCSUITE-720). */
async function isOggWithPicture(file: File): Promise<boolean> {
  return /^audio\/ogg\b/i.test(file.type) && (await containerTracks(file)) === 'requires-picture';
}

/**
 * Process and store any media file, deciding its type once (ESCSUITE-255).
 *
 * A browser guesses `file.type` from the extension, and an ESCAPECRAFT
 * microphone-only take downloads as `.webm` — `video/webm` — with no picture
 * in it. Typed by that guess it became a 0x0 "video" whose Fit to Canvas wrote
 * an infinite scale. So the type is decided by what decoded:
 *
 * - `image/*` goes to the image path (a `<video>` probe cannot mistake an
 *   image for anything);
 * - `audio/*` goes straight to the audio path (no picture a user expects),
 *   except an Ogg that holds one: Chromium types every `.ogg` as `audio/ogg`,
 *   an old Theora movie included (ESCSUITE-720). Elsewhere a picture beside
 *   the sound can be cover or chapter art, so the label stands;
 * - anything else loads in a `<video>`: a picture (both dimensions above
 *   zero) is video, no picture is audio whatever the MIME type says, unless
 *   the file itself declares a picture. A browser plays the sound of a movie
 *   whose picture codec it cannot decode, and taken for a recording that movie
 *   exported as black: it is refused by name instead (ESCSUITE-720).
 *
 * The uploader and both host paths (`LOAD_VIDEO`, `?video=`) import through
 * here; nothing else decides a type.
 */
export async function processMediaFile(file: File): Promise<SourceVideo> {
  if (file.type.startsWith('image/')) {
    return processImageFile(file);
  }
  if (file.type.startsWith('audio/') && !(await isOggWithPicture(file))) {
    return finishAudioFile(await withSeekIndexFirst(file));
  }
  const indexed = await withSeekIndexFirst(file);
  const probed = await extractVideoMetadata(indexed.file);
  if (probed.width > 0 && probed.height > 0) {
    return finishVideoFile(indexed, probed);
  }
  // The file as given: a remux leaves out a picture track the demuxer cannot list.
  if ((await containerTracks(file)) === 'requires-picture') {
    throw new Error(
      `Could not read ${file.name} \u2014 this browser cannot decode its picture. ` +
        'Convert it to an H.264 MP4 or a WebM, then import it again.'
    );
  }
  return finishAudioFile(indexed);
}

/**
 * Create an object URL for a video ID
 */
export async function createVideoUrl(videoId: string): Promise<string | null> {
  const { getVideoBlob } = await import('./storage');
  const blob = await getVideoBlob(videoId);
  if (blob) {
    return URL.createObjectURL(blob);
  }
  return null;
}

/**
 * Check if WebCodecs API is available
 */
export function isWebCodecsSupported(): boolean {
  return (
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoDecoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined'
  );
}

/**
 * Get supported video codecs
 */
export async function getSupportedCodecs(): Promise<{
  encode: string[];
  decode: string[];
}> {
  const encodeCodecs: string[] = [];
  const decodeCodecs: string[] = [];

  if (!isWebCodecsSupported()) {
    return { encode: encodeCodecs, decode: decodeCodecs };
  }

  // Common codec strings to test
  const codecsToTest = [
    'avc1.42E01E', // H.264 Baseline
    'avc1.4D401E', // H.264 Main
    'avc1.64001E', // H.264 High
    'vp8',
    'vp09.00.10.08', // VP9
  ];

  for (const codec of codecsToTest) {
    try {
      const encodeSupport = await VideoEncoder.isConfigSupported({
        codec,
        width: 1920,
        height: 1080,
        framerate: 30,
        bitrate: 5_000_000,
      });
      if (encodeSupport.supported) {
        encodeCodecs.push(codec);
      }
    } catch {
      // Codec not supported for encoding
    }

    try {
      const decodeSupport = await VideoDecoder.isConfigSupported({
        codec,
        codedWidth: 1920,
        codedHeight: 1080,
      });
      if (decodeSupport.supported) {
        decodeCodecs.push(codec);
      }
    } catch {
      // Codec not supported for decoding
    }
  }

  return { encode: encodeCodecs, decode: decodeCodecs };
}
