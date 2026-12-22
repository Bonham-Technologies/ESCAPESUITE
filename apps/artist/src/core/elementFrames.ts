// The per-frame machinery an exporter that draws media *elements* needs
// (ESCSUITE-34).
//
// `exportWebM.ts` had all of this inline: load each unique source into a
// `<video>` or `<img>`, rewind them once, seek the live ones to their clip time
// each frame, draw every live clip in one track-ordered pass, draw the
// transition if one is running, and revoke the object URLs at the end. GIF
// export needs exactly the same thing with a different encoder at the end of the
// frame, so it was lifted here rather than copied — a per-frame drawing
// behaviour one pipeline has to remember to reproduce is a behaviour that
// drifts, which is the same argument `core/outputTransform.ts` was written on.
//
// `exportMP4.ts` is NOT a caller: it decodes through `VideoDecodeManager` and
// `frameSource.ts` and draws `VideoFrame`s, so it shares the renderer but not
// this. There are two element-drawing pipelines, not three.
//
import type { Clip, SourceVideo, Track } from '../store/types';
import { DEFAULT_TRANSFORM, DEFAULT_EFFECTS } from '../store/types';
import { getVideoBlob } from './storage';
import { getClipsAtTime } from '../store/projectStore';
import { isTrackVisible } from '../store/trackVisibility';
import { stackCaptions } from './captionStack';
import { sourceTimeAt } from '../store/clipSpeed';
import { getAnimatedValues } from '../utils/animation';
import { openOutputFrame, type PixelSize } from './outputTransform';
import { elementSeekTarget, elementShowsFrameFor, elementSitsAt, knownFrameRate } from './elementSeek';
import { watchPresentedFrame, type PresentedFrameWatch } from './presentedFrame';
import {
  SourceNotSeekableError,
  WEDGED_SEEK_FRAMES,
  describeSeekRequest,
  nextWedgeCount,
  settleSeekInFlight,
  wedgeCountAtStart,
} from './seekWedge';
import { isWebmType, remuxWithAdvancingTimestamps } from './webmSeekIndex';
import {
  drawsOverTransition,
  getActiveTransition,
  loadVideoElement,
  loadVideoElementFromUrl,
  loadImageElement,
  sourceMissingError,
  ExportError,
  mediaLoadFailureMessage,
  type ExportLogEntry,
  type MediaDrawOptions,
} from './exportTypes';
import { assignElementSlots, videoForSlot } from './elementSlots';
import {
  drawClipToCanvas,
  drawImageToCanvasWithModifiers,
  drawTransition,
  drawTextOverlayToCanvasAnimated,
  drawShapeOverlayToCanvasAnimated,
} from './canvasRenderer';
import { containerTracks } from './containerTracks';
import { unloadMediaElement } from './unloadMedia';

/** The `<video>` and `<img>` elements an export draws its media clips from, by source id. */
export interface ElementSources {
  /** Each video source's own element: slot 0 (`core/elementSlots.ts`). */
  videoElements: Map<string, HTMLVideoElement>;
  imageElements: Map<string, HTMLImageElement>;
  /**
   * Each video source's further elements, slot 1 onwards (ESCSUITE-313): one
   * per clip of that source live in the same frame beyond the first, made the
   * first time a frame needs it, over the source's one object URL, and kept
   * for the rest of the export. Every loaded video source has an entry,
   * empty until a frame needs a second element. A failed load ends the export.
   */
  extraVideoElements: Map<string, (HTMLVideoElement | null)[]>;
  /**
   * The name each loaded `<video>`'s source is known by — its `SourceVideo.name`,
   * or its id when the export was not handed its record — for the refusal a
   * source whose seeks never complete fails the export with (ESCSUITE-305).
   */
  sourceNames: Map<string, string>;
  /**
   * Each loaded `<video>`'s source frame rate — its `SourceVideo.frameRate` —
   * for the seek decision (`elementShowsFrameFor`, ESCSUITE-505), only where
   * something stands behind it: `frameRateSource` `'measured'` (an import in
   * Chromium) or `'configured'` (an ESCAPECRAFT take). A rate nobody measured
   * — `'assumed'`, which every import in Firefox is (ESCSUITE-327), or absent,
   * which reads the same — and a source the export was not handed the record of
   * have no entry: the composer then skips a seek only for a request the element
   * already answered (`elementSitsAt`).
   */
  frameRates: Map<string, number>;
}

/**
 * Whether each `<video>` is playing, and where it was last asked to be — by
 * element, since a source can have more than one (ESCSUITE-313).
 */
export type VideoPlaybackState = Map<HTMLVideoElement, { playing: boolean; targetTime: number }>;

/** Every `<video>` an export holds, each source's further elements included. */
function forEachVideoElement(sources: ElementSources, visit: (video: HTMLVideoElement) => void): void {
  sources.videoElements.forEach((video) => visit(video));
  sources.extraVideoElements.forEach((extras) => {
    for (const video of extras) {
      if (video) visit(video);
    }
  });
}

interface FrameRange {
  tracks: Track[];
  start: number;
  frameRate: number;
  totalFrames: number;
}

// Only consulted on decode failure. A clip outside the selected frames can
// still appear early as the incoming picture in a fade. The active transition
// can change at its start or at another transition's end, so check those
// boundaries on the actual output clock instead of walking every export frame.
function needsPicture(id: string, clips: Clip[], range: FrameRange): boolean {
  const { tracks, start, frameRate, totalFrames } = range;
  const firstFrameAt = (time: number) => {
    let index = Math.max(0, Math.floor((time - start) * frameRate));
    if (start + index / frameRate < time) index++;
    return index < totalFrames ? start + index / frameRate : Infinity;
  };
  const boundaries = new Set<number>();
  for (const clip of clips) {
    const end = clip.timelinePosition + clip.duration;
    if (clip.sourceVideoId === id && !clip.overlayType && isTrackVisible(tracks, clip.trackId) &&
        firstFrameAt(clip.timelinePosition) < end) return true;
    if (clip.transition.type === 'none' || clip.transition.duration <= 0 || end <= start) continue;
    const first = firstFrameAt(end - clip.transition.duration);
    if (first < end) {
      boundaries.add(first);
      boundaries.add(firstFrameAt(clip.timelinePosition));
      boundaries.add(firstFrameAt(end));
    }
  }
  for (const time of boundaries) {
    if (!Number.isFinite(time)) continue;
    const transition = getActiveTransition(clips, tracks, time);
    if (transition?.incomingClip.sourceVideoId === id || transition?.outgoingClip.sourceVideoId === id) return true;
  }
  return false;
}

// A browser can fire loadeddata for the sound in a movie whose picture
// codec it cannot decode. Only the first element owns the object URL.
// Audio-only sources bypass picture loading entirely.
function requirePicture(video: HTMLVideoElement, ownsUrl: boolean): HTMLVideoElement {
  if (video.videoWidth > 0 && video.videoHeight > 0) return video;
  const url = video.src;
  unloadMediaElement(video);
  if (ownsUrl) URL.revokeObjectURL(url);
  throw new Error('The browser loaded the file without a picture');
}

/**
 * Load every unique media source the clips reference into an element.
 *
 * Audio-only sources and sourceless overlays need no picture. A source with
 * no identified video track can still be an image. Fail by name if a required
 * picture is unreadable, before encoding any frames (ESCSUITE-695).
 *
 * A source with **no bytes in storage** is not skipped (ESCSUITE-330): another
 * tab's Clear All deleted them, there is nothing to try, and a clip drawn as
 * nothing made an export of black frames that reported "Export complete!". It
 * refuses with {@link sourceMissingError} — written to `exportLog`, the
 * export's own trail — whatever the source's `mediaType`. A source no clip uses
 * is never read.
 *
 * The loader owns every element it has created until it returns, and nothing
 * else can: a caller only ever gets the map, so a rejection partway through —
 * a storage read that fails on the fourth source, or a third source with no
 * bytes — would strand the elements before it with no handle left to free them
 * by (ESCSUITE-156).
 */
export async function loadElementSources(
  clips: Clip[],
  sourceMap: Map<string, SourceVideo>,
  exportLog: ExportLogEntry[],
  range?: FrameRange
): Promise<ElementSources> {
  const videoElements: Map<string, HTMLVideoElement> = new Map();
  const imageElements: Map<string, HTMLImageElement> = new Map();
  const extraVideoElements: Map<string, (HTMLVideoElement | null)[]> = new Map();
  const sourceNames: Map<string, string> = new Map();
  const frameRates: Map<string, number> = new Map();

  // Get unique source IDs, filtering out empty ones (overlay clips have no sourceVideoId)
  const uniqueSourceIds = [...new Set(clips.map(c => c.sourceVideoId).filter(id => id && id.length > 0))];

  try {
    for (const sourceId of uniqueSourceIds) {
      const source = sourceMap.get(sourceId);
      const mediaName = source?.name ?? sourceId;
      const blob = await getVideoBlob(sourceId);

      // No bytes to load at all (ESCSUITE-330): refuse by name, before the
      // media-type branches — an audio or image source is a source too.
      if (!blob) throw sourceMissingError(mediaName, exportLog);

      if (source?.mediaType === 'audio') continue;
      let failure: unknown;
      let tryImage = true;
      if (source?.mediaType !== 'image') {
        try {
          const video = requirePicture(await loadVideoElement(blob, mediaName), true);
          videoElements.set(sourceId, video);
          extraVideoElements.set(sourceId, []);
          sourceNames.set(sourceId, mediaName);
          const frameRate = knownFrameRate(source);
          if (frameRate !== undefined) frameRates.set(sourceId, frameRate);
          continue;
        } catch (error) {
          // Older microphone takes can be labelled as full-size video. A
          // confirmed video track cannot fall back to an image: WebKit can
          // report image.onload for a movie that draws only transparent pixels.
          const tracks = await containerTracks(blob);
          if (tracks === 'audio') continue;
          tryImage = tracks !== 'video';
          failure = error;
          if (tryImage) console.warn(`Failed to load video ${sourceId}, trying as image:`, error);
        }
      }
      if (tryImage) {
        try {
          imageElements.set(sourceId, await loadImageElement(blob, mediaName));
          continue;
        } catch (error) {
          failure ??= error;
        }
      }
      if (range && !needsPicture(sourceId, clips, range)) {
        exportLog.push({
          phase: 'warning', detail: `Skipped unreadable media outside the requested picture: ${mediaName}`,
          timestamp: performance.now(),
        });
        continue;
      }
      const message = mediaLoadFailureMessage(mediaName, failure);
      exportLog.push({ phase: 'error', detail: message, timestamp: performance.now() });
      throw new ExportError(message, exportLog);
    }
  } catch (e) {
    // The caller never receives these elements when a read or decode fails.
    releaseElementSources({ videoElements, imageElements, extraVideoElements, sourceNames, frameRates });
    throw e;
  }

  return { videoElements, imageElements, extraVideoElements, sourceNames, frameRates };
}

/**
 * Pause and rewind every loaded `<video>`: the one-time setup a frame loop does
 * before its first frame. The returned map is the state the composer keeps.
 *
 * These are the seeks `exportWebM.perf.test.ts` discounts as `initSeeks` — one
 * per element, never part of the per-frame cost. An element the composer makes
 * later for a second live clip of a source (ESCSUITE-313) is not rewound: it
 * arrives freshly loaded, already paused at 0, and the composer enters it here
 * itself.
 */
export function rewindElementSources(sources: ElementSources): VideoPlaybackState {
  const playbackState: VideoPlaybackState = new Map();
  forEachVideoElement(sources, (video) => {
    video.pause();
    video.currentTime = 0;
    playbackState.set(video, { playing: false, targetTime: 0 });
  });
  return playbackState;
}

/**
 * Empty every `<video>`, then revoke every object URL — once per source: a
 * source's further elements read the URL its own element holds. The URLs are
 * read first, since emptying an element clears its `src`, and revoked last,
 * since an element still holding a revoked URL keeps requesting it
 * (ESCSUITE-538).
 */
export function releaseElementSources(sources: ElementSources): void {
  const videoUrls = [...sources.videoElements.values()].map((v) => v.src);
  forEachVideoElement(sources, (v) => {
    v.pause();
    unloadMediaElement(v);
  });
  videoUrls.forEach((url) => URL.revokeObjectURL(url));
  sources.imageElements.forEach((img) => {
    URL.revokeObjectURL(img.src);
  });
}

/**
 * A release that runs at most once (ESCSUITE-159).
 *
 * Both element exporters release at the end of a successful export *and* in the
 * `catch` that owns everything built after the media load (ESCSUITE-156) — and
 * the two are not exclusive: anything that throws between them reaches both. The
 * caller's own `onProgress({ phase: 'complete' })` callback is one such thing,
 * and the WebM "no data was written to buffer" refusal is another, so one export
 * could revoke every object URL twice. The browser does not mind; a reader does
 * — a handle freed twice looks like a handle something else still holds — and a
 * release that is only correct because nothing after it throws is a release
 * waiting for the next line of code.
 */
export function createElementSourceRelease(sources: ElementSources): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    releaseElementSources(sources);
  };
}

/** What {@link syncVideoToTime} did, for the wedge count and the diagnostic log. */
interface SyncOutcome {
  /** Whether it assigned `currentTime`. */
  issued: boolean;
  /** Whether the seek it issued landed ('seeked' fired), within its waits or its grace. */
  landed: boolean;
  /** Whether it landed within the 500 ms seek wait — an unremarkable request, not logged. */
  landedPromptly: boolean;
  elapsedMs: number;
}

/**
 * Sync a video to a target time. Seeks to just past the target
 * (`elementSeekTarget`, ESCSUITE-265) for frame-accurate export, skipping the
 * seek only when the element is within (a little under) half an output frame
 * of it **and** already shows the frame of the source the seek would
 * (`elementShowsFrameFor`, ESCSUITE-505): the same frame of the source's own
 * rate, and within half of one. The output-frame window alone, whatever the
 * clip's speed, let a slowed clip of a high-rate source — whose requests are
 * closer together in source time than an output frame — skip seeks to the next
 * source frame and repeat the one before. It stays as a ceiling: half a frame
 * of a source recorded at 30 fps is wider than 0.4 of a 30 fps output frame,
 * and inside that band only the source's ideal frame grid would decide, which
 * is wrong for an ESCAPECRAFT take (capture-time timestamps) or a 60 fps file
 * recorded as 30 — a 0.5x clip of one would repeat every other frame.
 *
 * A source whose rate nobody measured (`sourceFrameRate` undefined: every
 * import in Firefox, ESCSUITE-327) has no grid to judge by — a 50 fps file is
 * stored at a placeholder 30 — so its seek is skipped only when the element
 * already sits at the request or its seek target (`elementSitsAt`): a slowed
 * clip of it seeks once per output frame, as a clip at 1x does.
 *
 * Resolves to what the request did: above all whether a seek it issued landed
 * ('seeked' fired) — what the wedge count reads alongside the element's state
 * once both waits are over (`seekWedge.ts`, ESCSUITE-305). A skipped seek did
 * not land.
 */
async function syncVideoToTime(
  video: HTMLVideoElement,
  targetTime: number,
  outputFrameRate: number,
  sourceFrameRate: number | undefined
): Promise<SyncOutcome> {
  const started = performance.now();
  let seekLanded = false;
  let issued = false;
  // The sought frame's callback, registered before the seek so it cannot miss
  // it: Chromium can fire 'seeked' while the element still paints the frame
  // from before the seek (ESCSUITE-454, `presentedFrame.ts`).
  let presented: PresentedFrameWatch | undefined;
  const withinOutputWindow = Math.abs(video.currentTime - targetTime) <= (1 / outputFrameRate) * 0.4;
  const showsRequestedFrame =
    sourceFrameRate === undefined
      ? elementSitsAt(video.currentTime, targetTime)
      : withinOutputWindow && elementShowsFrameFor(video.currentTime, targetTime, sourceFrameRate);
  if (!showsRequestedFrame) {
    issued = true;
    presented = watchPresentedFrame(video);
    // Just past the target: a target on a frame's exact start would otherwise
    // show the frame before it a third of the time (ESCSUITE-265).
    video.currentTime = elementSeekTarget(targetTime);
    // Two waits race here as well, and — ESCSUITE-159 — whichever settles the
    // wait cancels the other, exactly as the readiness poll below now does. The
    // seek used to leave its 500 ms fallback pending, to resolve an
    // already-settled promise half a second later (a frame apiece, for a whole
    // export's worth of frames), and a fallback that won used to leave its
    // `{ once: true }` 'seeked' listener on an element whose object URL the
    // export is about to revoke.
    await new Promise<void>((resolve) => {
      const onSeeked = () => {
        clearTimeout(fallback);
        seekLanded = true;
        resolve();
      };
      const fallback = setTimeout(() => {
        video.removeEventListener('seeked', onSeeked);
        resolve();
      }, 500);
      video.addEventListener('seeked', onSeeked, { once: true });
    });
  }
  const landedPromptly = seekLanded;

  // Ensure frame data is decoded (readyState >= 2 = HAVE_CURRENT_DATA).
  //
  // Two waits race: a `requestAnimationFrame` poll on `readyState` and a 300 ms
  // fallback that gives up. Whichever settles the wait cancels the other
  // (ESCSUITE-156) — the poll used to keep re-queueing itself after the
  // fallback had already resolved, so a source that never becomes ready cost an
  // animation frame per frame for the life of the page, long outliving the
  // export that started it.
  if (video.readyState < 2) {
    await new Promise<void>((resolve) => {
      let pollHandle = 0;
      const fallback = setTimeout(() => {
        cancelAnimationFrame(pollHandle);
        resolve();
      }, 300);
      const check = () => {
        if (video.readyState >= 2) {
          clearTimeout(fallback);
          resolve();
        } else {
          pollHandle = requestAnimationFrame(check);
        }
      };
      check();
    });
  }

  // Still seeking with nothing to draw: a slow seek gets a grace to land before
  // the frame is drawn and counted, or the next frame's seek would abort it
  // (ESCSUITE-370). A wedged one sits it out and is counted as before.
  if (video.seeking && video.readyState < 2) {
    seekLanded = (await settleSeekInFlight(video)) || seekLanded;
  }

  await presented?.settle(seekLanded);

  return { issued, landed: seekLanded, landedPromptly, elapsedMs: performance.now() - started };
}

/**
 * At most this many seek requests go into one export's diagnostic log
 * (ESCSUITE-412), so a long export on a slow machine — every request a late
 * one — cannot grow the log without bound. A wedge is three requests.
 */
export const MAX_LOGGED_SEEK_REQUESTS = 60;

export interface FrameComposerParams {
  ctx: CanvasRenderingContext2D;
  /** The same canvas `ctx` belongs to — a background-blurring shape overlay reads it back. */
  canvas: HTMLCanvasElement;
  clips: Clip[];
  tracks: Track[];
  sources: ElementSources;
  /** Must be the map `rewindElementSources(sources)` returned for the same `sources`. */
  playbackState: VideoPlaybackState;
  projectSize: PixelSize;
  outputSize: PixelSize;
  drawOptions: MediaDrawOptions;
  /**
   * Output frame rate. A seek is skipped only within a little under half an
   * output frame of the element's time, and then only on the source frame it
   * already shows (ESCSUITE-505).
   */
  frameRate: number;
  /**
   * The export's diagnostic log (ESCSUITE-412). Every seek request that did
   * not land within its 500 ms wait, or that counted toward a wedge, is
   * written here with its target, `seeking`, `readyState`, whether it landed
   * and how long it took — up to {@link MAX_LOGGED_SEEK_REQUESTS} — and so is
   * a reload of a wedged source.
   */
  log?: (phase: string, detail: string) => void;
}

/** Draw the whole timeline at one instant onto `ctx`. Resolves once the frame is complete. */
export type FrameComposer = (currentTime: number) => Promise<void>;

/**
 * One frame of the timeline, drawn with media *elements*.
 *
 * The first call every frame makes is `openOutputFrame` — the project-to-output
 * transform followed immediately by the full-raster black fill — and that pair
 * is also how both export perf files split their recorded canvas calls into
 * frames. Those files pin **one open per frame**, not its position: their
 * splitter buckets on the pair wherever it falls, so moving this call to the end
 * of the frame leaves every one of their medians green. What pins it *first* is
 * `elementFrames.test.ts`'s "opens the frame by clearing the whole raster to
 * black", which asserts the order over `ctx.calls` — and first is load-bearing
 * for a pipeline that reads the frame back (a GIF frame captured with
 * `ctx.getImageData` after a late clear would be black).
 */
export function createFrameComposer({
  ctx,
  canvas,
  clips,
  tracks,
  sources,
  playbackState,
  projectSize,
  outputSize,
  drawOptions,
  frameRate,
  log = () => {},
}: FrameComposerParams): FrameComposer {
  const { videoElements, imageElements, extraVideoElements, sourceNames, frameRates } = sources;
  // Consecutive wedged seeks per element (ESCSUITE-305): one integer per
  // element, compared once per seek, on a path that already waits on it. Keyed
  // by element, not by source — a source's further elements (ESCSUITE-313) each
  // have a playhead of their own, so each wedges, or recovers, on its own — and
  // the refusal names the source the element reads.
  const wedgedSeeks = new Map<HTMLVideoElement, number>();
  // Sources already reloaded once (ESCSUITE-412): a second wedge refuses.
  const reloadedSources = new Set<string>();
  let loggedSeeks = 0;

  /** Which of its source's elements `video` is — 0 its own, 1 onwards its further ones — for the log. */
  const elementIndex = (sourceId: string, video: HTMLVideoElement) =>
    videoElements.get(sourceId) === video ? 0 : (extraVideoElements.get(sourceId) ?? []).indexOf(video) + 1;

  /**
   * Sync one element and count it against the wedge limit. Resolves to the
   * source's id when the frame must reload or refuse it; to `undefined`
   * otherwise. A source not yet reloaded is reloaded on its element's first
   * wedged request — one whose seek is still in flight with no frame after
   * its waits and ESCSUITE-370's grace — and the frame composed again over the
   * fresh element, so no frame of the export is drawn without it; waiting for
   * {@link WEDGED_SEEK_FRAMES} first left two black frames in every export of
   * the take that wedged (ESCSUITE-412 review). A reloaded source is refused
   * at {@link WEDGED_SEEK_FRAMES}, as before. A slow or wedged request is
   * written to the diagnostic log.
   */
  const syncCounted = async (
    sourceId: string,
    video: HTMLVideoElement,
    sourceTime: number
  ): Promise<string | undefined> => {
    const atStart = wedgeCountAtStart(wedgedSeeks.get(video) ?? 0, video);
    const outcome = await syncVideoToTime(video, sourceTime, frameRate, frameRates.get(sourceId));
    const wedged = nextWedgeCount(atStart, video, outcome.landed);
    wedgedSeeks.set(video, wedged);
    if ((outcome.issued && !outcome.landedPromptly) || wedged > atStart) {
      loggedSeeks += 1;
      if (loggedSeeks <= MAX_LOGGED_SEEK_REQUESTS) {
        log('seek', describeSeekRequest(sourceNames.get(sourceId)!, elementIndex(sourceId, video), {
          target: elementSeekTarget(sourceTime),
          issued: outcome.issued,
          landed: outcome.landed,
          seeking: video.seeking,
          readyState: video.readyState,
          elapsedMs: outcome.elapsedMs,
          wedged,
        }));
      } else if (loggedSeeks === MAX_LOGGED_SEEK_REQUESTS + 1) {
        log('seek', `Further slow seeks are not logged (the first ${MAX_LOGGED_SEEK_REQUESTS} are above)`);
      }
    }
    const limit = reloadedSources.has(sourceId) ? WEDGED_SEEK_FRAMES : 1;
    return wedged >= limit ? sourceId : undefined;
  };

  /**
   * A source whose element wedged, reloaded (ESCSUITE-412):
   * its stored bytes read again, remuxed with timestamps that advance when it
   * is a WebM (`remuxWithAdvancingTimestamps`, the copy Chromium seeks a
   * shared-timecode key frame in), and loaded into a fresh `<video>` over a
   * fresh object URL. That element replaces the source's own; its further
   * elements are unloaded and made again, from the new URL, the next time a
   * frame needs them. The wedged elements are unloaded and their URL revoked.
   *
   * Refuses by name when there is nothing to reload: no bytes, or a copy that
   * will not load. A remux that throws reloads the bytes as stored, since a
   * fresh element is still a fresh decoder.
   */
  const reloadSource = async (sourceId: string): Promise<void> => {
    reloadedSources.add(sourceId);
    const name = sourceNames.get(sourceId)!;
    const stored = await getVideoBlob(sourceId);
    if (!stored) throw new SourceNotSeekableError(name);
    let bytes = stored;
    if (isWebmType(stored.type)) {
      try {
        bytes = await remuxWithAdvancingTimestamps(stored);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        log('seek', `"${name}" could not be repaired (${reason}); reloading it as stored`);
      }
    }
    let fresh: HTMLVideoElement;
    try {
      fresh = requirePicture(await loadVideoElement(bytes, name), true);
    } catch {
      throw new SourceNotSeekableError(name);
    }

    const own = videoElements.get(sourceId)!;
    const wedgedUrl = own.src;
    for (const video of [own, ...(extraVideoElements.get(sourceId) ?? [])]) {
      if (!video) continue;
      video.pause();
      video.removeAttribute('src');
      video.load();
      playbackState.delete(video);
      wedgedSeeks.delete(video);
    }
    URL.revokeObjectURL(wedgedUrl);
    videoElements.set(sourceId, fresh);
    extraVideoElements.set(sourceId, []);
    playbackState.set(fresh, { playing: false, targetTime: 0 });

    const copy = bytes === stored ? 'a fresh copy' : 'a repaired copy';
    log('seek', `"${name}" stopped completing seeks; reloaded it from ${copy}`);
    console.warn(`Export: "${name}" stopped completing seeks; reloaded it from ${copy}`);
  };

  /**
   * The sources this frame found wedged, each reloaded once (ESCSUITE-412); a
   * source already reloaded is refused by name instead.
   */
  const reloadOrRefuse = async (wedgedSourceIds: string[]): Promise<void> => {
    const unique = [...new Set(wedgedSourceIds)];
    for (const sourceId of unique) {
      if (reloadedSources.has(sourceId)) {
        const name = sourceNames.get(sourceId)!;
        log('seek', `"${name}" stopped completing seeks again after its reload; refusing it`);
        throw new SourceNotSeekableError(name);
      }
    }
    for (const sourceId of unique) await reloadSource(sourceId);
  };

  /**
   * Make a source's further elements up to `slot` (ESCSUITE-313), each over the
   * URL its own element reads. A second simultaneous use of a source is
   * just as necessary to the picture as its first use.
   */
  const growSlots = async (sourceId: string, extras: (HTMLVideoElement | null)[], slot: number) => {
    const url = videoElements.get(sourceId)!.src;
    const name = sourceNames.get(sourceId) ?? sourceId;
    while (extras.length < slot) {
      try {
        const video = requirePicture(await loadVideoElementFromUrl(url, name), false);
        playbackState.set(video, { playing: false, targetTime: 0 });
        extras.push(video);
      } catch (error) {
        throw Object.assign(new Error(mediaLoadFailureMessage(name, error)), { cause: error });
      }
    }
  };

  // Which of its source's elements each live clip draws from: the k-th live
  // clip of a source is that source's k-th element, so two clips of one
  // source — a split clip crossfading into itself, a picture-in-picture
  // copy — are two playheads, not one moved twice (ESCSUITE-313). A source
  // with one live clip uses its own element and nothing else. One map for the
  // composer's life, refilled every frame, and the lookups that read it built
  // here once: the slot arithmetic costs a frame no allocation.
  const slots = new Map<string, number>();
  const videoFor = (clip: Clip) =>
    videoForSlot(videoElements, extraVideoElements, clip.sourceVideoId, slots.get(clip.id)!);
  // The further elements a clip's slot needs and its source does not have yet.
  const missingSlots = (clip: Clip) => {
    const extras = extraVideoElements.get(clip.sourceVideoId);
    return extras && extras.length < slots.get(clip.id)! ? extras : undefined;
  };
  // The elements this frame seeks, cleared each frame rather than rebuilt.
  const activeVideos = new Set<HTMLVideoElement>();
  const pauseIfIdle = (video: HTMLVideoElement) => {
    if (activeVideos.has(video)) return;
    const state = playbackState.get(video)!;
    if (state.playing) {
      video.pause();
      state.playing = false;
    }
  };

  return async function composeFrame(currentTime: number): Promise<void> {
    // Check for active transition
    const activeTransition = getActiveTransition(clips, tracks, currentTime);

    // Get all clips at current time
    // ESCSUITE-473: two visible caption tracks stack, as in the preview.
    const activeClips = stackCaptions(getClipsAtTime(clips, tracks, currentTime), projectSize.height);

    // Clear the raster to black and put the context in project pixels: every
    // draw below is project-space, exactly as the preview's is.
    openOutputFrame(ctx, projectSize, outputSize);

    // Media clips need their source video synced to time (below) before
    // anything can be drawn; overlays don't. `activeClips` itself —
    // `getClipsAtTime`'s result — is already sorted by track index, and
    // stays the single source of composite order: see the draw loop below.
    const mediaClips: typeof activeClips = [];

    for (const clipData of activeClips) {
      if (!clipData.clip.overlayType) {
        mediaClips.push(clipData);
      }
    }

    assignElementSlots(activeClips, activeTransition, slots);
    // The further elements this frame needs and does not have yet, made before
    // any seek so the seeks below still run together.
    for (const { clip } of mediaClips) {
      const extras = missingSlots(clip);
      if (extras) await growSlots(clip.sourceVideoId, extras, slots.get(clip.id)!);
    }
    const incomingExtras = activeTransition && missingSlots(activeTransition.incomingClip);
    if (incomingExtras) {
      await growSlots(activeTransition.incomingClip.sourceVideoId, incomingExtras, slots.get(activeTransition.incomingClip.id)!);
    }

    // Sync all active videos to their target times
    const syncPromises: Promise<string | undefined>[] = [];
    activeVideos.clear();

    for (const { clip, clipTime } of mediaClips) {
      const video = videoFor(clip);
      if (!video) continue;

      const sourceTime = sourceTimeAt(clip, clipTime);
      activeVideos.add(video);
      syncPromises.push(syncCounted(clip.sourceVideoId, video, sourceTime));
    }

    // Also sync transition clips
    if (activeTransition) {
      const incomingVideo = videoFor(activeTransition.incomingClip);
      if (incomingVideo) {
        const clipEnd = activeTransition.outgoingClip.timelinePosition + activeTransition.outgoingClip.duration;
        const incomingClipTime = currentTime - clipEnd;
        const sourceTime = incomingClipTime >= 0
          ? sourceTimeAt(activeTransition.incomingClip, incomingClipTime)
          : activeTransition.incomingClip.startTime;
        activeVideos.add(incomingVideo);
        syncPromises.push(syncCounted(activeTransition.incomingClip.sourceVideoId, incomingVideo, sourceTime));
      }
    }

    // Pause videos that are no longer active. Two plain loops rather than
    // `forEachVideoElement` and a callback: this runs every frame.
    for (const video of videoElements.values()) pauseIfIdle(video);
    for (const extras of extraVideoElements.values()) {
      for (const video of extras) {
        if (video) pauseIfIdle(video);
      }
    }

    // Every sync settles and none rejects, so no element is still being waited
    // on when a wedged source's elements are swapped out below.
    const wedgedSourceIds = (await Promise.all(syncPromises)).filter((id): id is string => id !== undefined);
    if (wedgedSourceIds.length > 0) {
      // Nothing is drawn yet but the black fill, so the frame is composed
      // again, over the reloaded elements (ESCSUITE-412).
      await reloadOrRefuse(wedgedSourceIds);
      return composeFrame(currentTime);
    }

    // Helper to calculate clip time
    const getClipTime = (clip: Clip) => currentTime - clip.timelinePosition;

    // Draw one overlay clip with its animated transform.
    const drawOverlay = (clip: Clip) => {
      const overlayClipTime = getClipTime(clip);

      // Build base transform from overlay's own properties
      let baseTransform = clip.transform || DEFAULT_TRANSFORM;

      if (clip.overlayType === 'text' && clip.textData) {
        baseTransform = {
          ...DEFAULT_TRANSFORM,
          ...clip.transform,
          x: clip.textData.x,
          y: clip.textData.y,
          scaleX: clip.textData.scale ?? 1,
          scaleY: clip.textData.scale ?? 1,
          rotation: clip.textData.rotation ?? 0,
        };
      } else if (clip.overlayType === 'shape' && clip.shapeData) {
        baseTransform = {
          ...DEFAULT_TRANSFORM,
          ...clip.transform,
          x: clip.shapeData.x,
          y: clip.shapeData.y,
          rotation: clip.shapeData.rotation,
        };
      }

      const animated = getAnimatedValues(
        overlayClipTime,
        clip.duration,
        clip.animation,
        baseTransform,
        clip.effects || DEFAULT_EFFECTS
      );

      if (clip.overlayType === 'shape' && clip.shapeData) {
        drawShapeOverlayToCanvasAnimated(
          ctx, clip.shapeData, projectSize.width, projectSize.height, animated, canvas,
          undefined, drawOptions.filterScale
        );
      } else if (clip.overlayType === 'text' && clip.textData) {
        drawTextOverlayToCanvasAnimated(
          ctx, clip.textData, projectSize.width, projectSize.height, animated, drawOptions.filterScale
        );
      }
    };

    // Redactions held back from the pass below to be drawn over the transition
    // (ESCSUITE-565, `drawsOverTransition`).
    const overTransition: Clip[] = [];

    // Composite media and overlay clips in one pass, in `activeClips`' own
    // track order — the same single interleaved pass the preview draws
    // (`components/Preview/drawFrame.ts`), so an overlay on a lower track
    // than a media clip is exactly as hidden behind it here as it is on
    // screen, and a blur shape only reaches the content actually below it.
    for (const { clip } of activeClips) {
      // Skip clips that are part of an active transition
      if (activeTransition &&
          (clip.id === activeTransition.outgoingClip.id || clip.id === activeTransition.incomingClip.id)) {
        continue;
      }

      // ESCSUITE-565: a redaction above the transition is drawn after it.
      if (drawsOverTransition(clip, activeTransition, tracks)) {
        overTransition.push(clip);
        continue;
      }

      if (!clip.overlayType) {
        const clipTime = getClipTime(clip);

        // Try video first, then image - require readyState >= 2 (frame data available)
        const video = videoFor(clip);
        if (video && video.readyState >= 2) {
          drawClipToCanvas(
            ctx, video, clip, clipTime, projectSize.width, projectSize.height, undefined, drawOptions
          );
          continue;
        }

        const image = imageElements.get(clip.sourceVideoId);
        if (image) {
          drawImageToCanvasWithModifiers(
            ctx, image, clip, clipTime, projectSize.width, projectSize.height, undefined, drawOptions
          );
        }
        continue;
      }

      drawOverlay(clip);
    }

    // Draw transition if active
    if (activeTransition) {
      drawTransition(
        ctx, videoFor(activeTransition.outgoingClip), videoFor(activeTransition.incomingClip),
        imageElements, activeTransition, currentTime,
        projectSize.width, projectSize.height, drawOptions
      );
    }

    // ESCSUITE-565: every redaction above the transition, over it.
    for (const clip of overTransition) drawOverlay(clip);
  };
}
