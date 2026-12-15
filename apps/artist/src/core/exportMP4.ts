// MP4 export via WebCodecs + Mediabunny
// H.264 video + AAC audio, frame-by-frame encoding with WebCodecs decoding

import {
  Output,
  Mp4OutputFormat,
  StreamTarget,
  EncodedVideoPacketSource,
  EncodedAudioPacketSource,
  EncodedPacket,
} from 'mediabunny';
import type { Clip, SourceVideo, Track, ExportOptions, ExportProgress } from '../store/types';
import { DEFAULT_TRANSFORM, DEFAULT_EFFECTS } from '../store/types';
import { getVideoBlob } from './storage';
import { getClipsAtTime } from '../store/projectStore';
import { stackCaptions } from './captionStack';
import { sourceTimeAt } from '../store/clipSpeed';
import { getAnimatedValues } from '../utils/animation';
import { isWebCodecsAvailable } from './frameSource';
import { knownFrameRate } from './elementSeek';
import type { DrawableMediaSource, MediaDrawOptions, ProgressCallback, ExportLogEntry } from './exportTypes';
import { openOutputFrame, projectToOutputScale } from './outputTransform';
import {
  checkAborted,
  hasMP4EncodeGlobals,
  getQualitySettings,
  getResolution, getBaseDimensions,
  loadImageElement,
  yieldToMain,
  calculateTimelineDuration,
  assertExportableLength,
  exportedLengthReason,
  getActiveTransition,
  findSupportedVideoConfig,
  mp4VideoCodecConfigs,
  aacEncoderConfig,
  isAudioCodecSupported,
  waitForEncoderBackpressure,
  ExportError,
  exportErrorCodeOf,
  sourceMissingError,
  MediaLoadTimeoutError,
  EXPORT_AUDIO_CHANNELS,
  EXPORT_AUDIO_SAMPLE_RATE,
  noAudioNote,
  MP4_NO_CODEC_REASON,
  mp4OutputSizeRefusal,
  VIDEO_EXPORT_FRAME_RATE,
  drawsOverTransition,
  projectHasAudio,
} from './exportTypes';
import type { ExportResult } from './exportTypes';
import {
  drawMediaWithFrame,
  drawTransitionWithFrames,
  drawTextOverlayToCanvasAnimated,
  drawShapeOverlayToCanvasAnimated,
} from './canvasRenderer';
import {
  createFrameManager,
  loadFrameSource,
  getFrameAtTime,
  cleanupIterationFrames,
  disposeFrameManager,
} from './frameManager';
import { extractAndMixAudio } from './audioMixer';
import { createChunkCollector } from './chunkCollector';
import {
  AAC_FRAMES_PER_PACKET,
  FIT_AUDIO_BITRATES,
  capSink,
  exportBitrates,
  reservedPacketCount,
  targetSizeExceededError,
  targetSizeUnreachableError,
  type CappedSink,
} from './fitSize';
import type { ExportSink } from './saveFile';
import { assignElementSlots } from './elementSlots';
import { MEASURING_LOUDNESS, exportLoudness, formatLoudnessSummary } from './loudness';

// `ExportLogEntry` and `ExportError` live in exportTypes.ts (moved there by
// ESCSUITE-152, independently of ESCSUITE-29 Mechanism 1 doing the same
// thing on this branch), so exportWebM.ts can import them without reaching
// into this module; re-exported here so every existing
// `import { ExportError } from './exportMP4'` (and the `exporter.ts` barrel,
// which re-exports from here) keeps resolving unchanged.
export type { ExportLogEntry } from './exportTypes';
export { ExportError } from './exportTypes';

/** Marks a promise's rejection handled where another `await` of it rethrows it. */
const ignoreRejection = (): void => {};

/**
 * Export timeline to MP4 using WebCodecs + Mediabunny
 * Frame-by-frame encoding with H.264 video and AAC audio.
 *
 * Both codecs are asked about **before** any of the work (ESCSUITE-175): the
 * H.264 ladder used to be walked only after the whole timeline's audio had been
 * mixed, every source loaded and the muxer started, and the AAC probe sat even
 * later, where a refusal dropped the soundtrack behind a `console.warn` and the
 * export still reported "Export complete!". Now a missing H.264 refuses up front
 * with the dialog's own sentence, and a missing AAC is reported through
 * `onProgress` and carried out in the result's `audio: false`.
 */
export async function exportToMP4(
  clips: Clip[],
  sourceVideos: SourceVideo[],
  options: ExportOptions,
  onProgress: ProgressCallback,
  tracks?: Track[],
  signal?: AbortSignal,
  projectResolution?: { width: number; height: number },
  /**
   * Where the muxer writes: a file the user picked (ESCSUITE-470), or, by
   * default, Blob parts joined at the end for the download.
   */
  sink: ExportSink = createChunkCollector()
): Promise<ExportResult> {
  if (!hasMP4EncodeGlobals()) {
    throw new Error('MP4 export requires WebCodecs API (Chrome/Edge)');
  }

  if (clips.length === 0) {
    throw new Error('No clips to export');
  }

  // Check for early abort
  checkAborted(signal);

  // Diagnostic logging for debugging export failures
  const exportLog: ExportLogEntry[] = [];
  const log = (phase: string, detail: string) => {
    exportLog.push({ phase, detail, timestamp: performance.now() });
  };

  log('init', `Starting MP4 export with ${clips.length} clips`);

  const exportTracks = tracks || [{ id: 'default', name: 'Track 1', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 60 }];

  onProgress({ phase: 'preparing', progress: 0, message: 'Preparing MP4 export...' });

  const sourceMap = new Map(sourceVideos.map((v) => [v.id, v]));
  // Use the bottom-most track's source dimensions as the base
  const { width: baseWidth, height: baseHeight } = getBaseDimensions(clips, exportTracks, sourceVideos);
  const { width, height } = getResolution(options.resolution, baseWidth, baseHeight, projectResolution);

  // Defensive guard at the door (ESCSUITE-152): `parseProject` rejects a
  // malformed project `resolution` before it ever reaches the store, but a
  // caller that builds `ExportOptions`/`projectResolution` by hand — a
  // headless job spec, today's only other caller — has no such gate, and
  // `VideoEncoder.configure` rejects a 0x0 (or non-finite) raster far less
  // clearly than this does.
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 2 || height < 2) {
    throw new ExportError(
      `Cannot export at ${width}x${height}: resolved output resolution must be at least 2x2`,
      exportLog
    );
  }

  const frameRate = VIDEO_EXPORT_FRAME_RATE;
  const sampleRate = EXPORT_AUDIO_SAMPLE_RATE;

  // A timeline with no length cannot be mixed or encoded (ESCSUITE-257): refuse
  // it before anything below spends work on it.
  assertExportableLength(calculateTimelineDuration(clips), 'mp4', exportLog);
  // And the length that will actually be encoded — a selected range's own — no
  // longer than one channel's mix can hold (ESCSUITE-367).
  const exportSeconds = options.timeRange
    ? options.timeRange.end - options.timeRange.start
    : calculateTimelineDuration(clips);
  assertExportableLength(exportSeconds, 'mp4', exportLog, exportedLengthReason);

  // The bitrates: the Quality preset's, untouched, or — under a file-size target
  // (ESCSUITE-609) — the ones the target derives from this length, this size
  // and whether the file will carry sound, which is the dialog's question too:
  // something on the timeline could sound, and this browser has an AAC encoder.
  // A target that cannot fit is refused here, before any work.
  const fitTarget = options.fitUnderBytes;
  let videoBitrate: number;
  let audioBitrate: number;
  if (fitTarget === undefined) {
    ({ videoBitrate, audioBitrate } = getQualitySettings(options.quality));
  } else {
    const lowestAudio = FIT_AUDIO_BITRATES.mp4[FIT_AUDIO_BITRATES.mp4.length - 1];
    const hasAudio =
      projectHasAudio(clips, exportTracks, sourceVideos) &&
      (await isAudioCodecSupported(aacEncoderConfig(sampleRate, EXPORT_AUDIO_CHANNELS, lowestAudio)));
    const fit = exportBitrates(options, { format: 'mp4', seconds: exportSeconds, width, height, hasAudio });
    if ('fits' in fit) throw targetSizeUnreachableError(fitTarget, fit, width, height, exportLog);
    ({ videoBitrate, audioBitrate } = fit);
    log('fit', `Fitting under ${fitTarget} bytes: ${videoBitrate}bps video, ${audioBitrate}bps audio, ~${fit.estimatedBytes} bytes`);
  }

  // Ask both codecs before spending anything (ESCSUITE-175). The ladder walker
  // and the candidate list are the ones the export dialog's own up-front probe
  // uses, at this export's real bitrate and frame rate, so the answer here and
  // the answer the user was shown cannot differ on which codecs exist.
  const foundVideoConfig = await findSupportedVideoConfig(
    mp4VideoCodecConfigs(width, height, videoBitrate, frameRate, fitTarget !== undefined)
  );
  if (!foundVideoConfig) {
    log('codec', 'No supported H.264 configuration at any profile or acceleration mode');
    // Is that the size or the browser? The same ladder at the 1280x720
    // reference size answers it, asked only here, on the failure path
    // (ESCSUITE-237): a size H.264 refuses (64x8, 2x2, 3840x2 — all sizes
    // `parseProject` accepts) in a browser that encodes H.264 is a problem
    // with the input, and carries a code so the headless kit fails the job as
    // one instead of as a retryable render failure.
    const outputSizeReason = await mp4OutputSizeRefusal(width, height, videoBitrate, frameRate);
    if (outputSizeReason) {
      log('codec', `H.264 encodes at the reference size but not at ${width}x${height}`);
      throw new ExportError(outputSizeReason, exportLog, undefined, undefined, 'OUTPUT_SIZE_UNSUPPORTED');
    }
    // The dialog's own sentence, so a refusal reads the same before the click
    // and after it — and an `ExportError`, so it carries the trail and reaches
    // the dialog's diagnosed-codec-failure path rather than its generic one.
    throw new ExportError(MP4_NO_CODEC_REASON, exportLog);
  }

  // Log the candidate we asked about, not `found.config` — the browser's own
  // normalised answer is not guaranteed to echo it (review round 1, NIT 3),
  // and the candidate is what this ladder actually chose.
  const { config: videoConfig, candidate: videoCandidate } = foundVideoConfig;
  log(
    'codec',
    `Selected H.264 codec: ${videoCandidate.codec} hw=${videoCandidate.hardwareAcceleration} (${width}x${height} @ ${videoBitrate}bps)`
  );
  console.log(`[MP4 Export] Using H.264 codec: ${videoCandidate.codec} (${videoCandidate.hardwareAcceleration})`);

  // And the audio codec, before the mix rather than after it. A browser with no
  // AAC encoder cannot carry this project's sound however long we spend mixing
  // it, so the mix is skipped outright and the user is told now — not left to
  // discover a silent file.
  const aacConfig = aacEncoderConfig(sampleRate, EXPORT_AUDIO_CHANNELS, audioBitrate);
  const aacSupported = await isAudioCodecSupported(aacConfig);
  if (!aacSupported) {
    log('codec', 'No AAC encoder: exporting without audio');
    onProgress({ phase: 'preparing', progress: 1, message: noAudioNote('mp4') });
  }

  // The space every draw call below is in, as against the raster they land on —
  // see `core/outputTransform`. A caller with no project resolution (only the
  // tests, today) gets the base dimensions, the same stand-in `getResolution`
  // uses for 'project'.
  const projectSize = projectResolution && projectResolution.width > 0 && projectResolution.height > 0
    ? { width: projectResolution.width, height: projectResolution.height }
    : { width: baseWidth, height: baseHeight };
  // Hoisted out of the frame loop: both are constant for the whole export, and
  // neither should cost an allocation per frame.
  const outputSize = { width, height };
  const drawOptions: MediaDrawOptions = {
    filterScale: projectToOutputScale(projectSize, outputSize),
  };

  // Calculate total duration, respecting timeRange if specified
  const fullDuration = calculateTimelineDuration(clips);
  const rangeStart = options.timeRange?.start ?? 0;
  const rangeEnd = options.timeRange?.end ?? fullDuration;
  const totalDuration = rangeEnd - rangeStart;
  const totalFrames = Math.ceil(totalDuration * frameRate);

  // Extract and mix audio first, on the main thread — but only when there is an
  // encoder that could carry it. Only the exported range is mixed, one array per
  // channel (ESCSUITE-367): a whole two-hour timeline interleaved was one 2.76 GB
  // buffer, which Chromium refuses, even when a few seconds were exported.
  let audioData: Float32Array[] | null = null;
  if (aacSupported) {
    onProgress({ phase: 'preparing', progress: 2, message: 'Extracting audio...' });

    log('audio', 'Starting audio extraction');
    audioData = await extractAndMixAudio(clips, exportTracks, fullDuration, (p) => {
      onProgress({ phase: 'preparing', progress: 2 + p * 0.08, message: 'Extracting audio...' });
    }, options.timeRange);
    log('audio', audioData ? `Audio extracted: ${audioData[0].length} frames` : 'No audio data');
  }
  const audioChannels = EXPORT_AUDIO_CHANNELS;

  // Measure the sound this file will carry — the exported range, as mixed —
  // and normalise it onto the chosen target in place, before any encoder sees
  // it (ESCSUITE-292). One pass over the mix; nothing per frame. `null` when
  // there is no mix, or no AAC encoder to carry one (the mix was skipped).
  // Sliced (ESCSUITE-301): it reports between the extraction's 10 and the
  // media load's 12, yields between slices and rejects with
  // ExportAbortedError at the next boundary after Cancel — before any media is
  // loaded or any encoder built, so there is nothing here to release.
  const loudness = await exportLoudness(audioData, audioChannels, sampleRate, options.loudnessTarget, {
    signal,
    onProgress: (f) => onProgress({ phase: 'measuring-loudness', progress: 10 + 2 * f, message: MEASURING_LOUDNESS }),
  });
  if (loudness) log('audio', `Loudness: ${formatLoudnessSummary(loudness)}`);

  // Create canvas for frame rendering
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false })!;

  // Load all unique source media (videos and images)
  // Use WebCodecs-based frame decoding when available for background-capable export
  onProgress({ phase: 'preparing', progress: 12, message: 'Loading media files...' });

  // Create frame manager - uses WebCodecs when available, falls back to HTMLVideoElement.
  // signal lets a cancelled export interrupt the decode worker's startup wait
  // instead of sitting through its full timeout (ESCSUITE-29 Mechanism 2).
  const frameManager = await createFrameManager(isWebCodecsAvailable(), signal);
  const imageElements: Map<string, HTMLImageElement> = new Map();

  // Release the decode worker, its sources and every image URL: the frame
  // manager owns a worker that may hold up to 512 MB of samples, so everything
  // from here to the end of the export sits inside the `try` below, whose
  // `catch` releases it however far the setup got (ESCSUITE-315) — the media
  // load, `output.start()`, both `configure()` calls and the caller's own
  // `onProgress` used to sit above it, as WebM's and GIF's did before
  // ESCSUITE-156. Run at most once (the ESCSUITE-159 shape): the success path
  // releases before its "complete" report, and anything that throws after it
  // reaches the `catch` too.
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    cleanupIterationFrames(frameManager);
    // Closes VideoFrames and frame sources, and terminates the decode worker.
    await disposeFrameManager(frameManager);
    imageElements.forEach((img) => {
      URL.revokeObjectURL(img.src);
    });
  };

  // What the `catch` needs to close, however far construction got, and the
  // count its trail reports.
  const openEncoders: Array<VideoEncoder | AudioEncoder> = [];
  let frameCount = 0;
  // Under a file-size target, the sink the muxer writes through, counting how
  // far it has written (ESCSUITE-609). Absent without a target: the muxer
  // writes to `sink` itself, exactly as before.
  const cap: CappedSink | null = fitTarget === undefined ? null : capSink(sink, fitTarget);

  try {
    // Tell the user when any of this export decodes in the page: the dialog's
    // own copy promises background-tab encoding, which only holds when
    // WebCodecs decodes every video source. Said once per export, at the
    // progress the export has reached, whichever way it happens — the decode
    // worker could not start (ESCSUITE-153 / ESCSUITE-29 Mechanism 2),
    // WebCodecs/Worker was never available, or the worker started but refused
    // a source or gave up on one mid-export (ESCSUITE-254). Without this, the
    // only signal of the degraded path is a console.warn nobody but a developer
    // will see — which is how the worker went nine months without decoding a
    // single source.
    let inPageDecodingReported = false;
    let reportedProgress: Pick<ExportProgress, 'phase' | 'progress'> = { phase: 'preparing', progress: 12 };
    const reportInPageDecoding = () => {
      if (inPageDecodingReported) return;
      inPageDecodingReported = true;
      onProgress({ ...reportedProgress, message: 'Decoding in the page; keep this tab in the foreground' });
    };

    // Log which mode we're using
    if (frameManager.useWebCodecs) {
      console.log('[MP4 Export] Using WebCodecs for video decoding (background-capable)');
    } else {
      console.log('[MP4 Export] Using HTMLVideoElement for video decoding (standard mode)');
      reportInPageDecoding();
    }

    // Get unique source IDs, filtering out empty ones (overlay clips have no sourceVideoId)
    const uniqueSourceIds = [...new Set(clips.map(c => c.sourceVideoId).filter(id => id && id.length > 0))];

    for (const sourceId of uniqueSourceIds) {
      // A Cancel during the loads loads no further source (ESCSUITE-314); one
      // that lands during a worker load rejects that load, below.
      checkAborted(signal);

      const source = sourceMap.get(sourceId);
      const mediaName = source?.name ?? sourceId;
      const blob = await getVideoBlob(sourceId);

      // No bytes to load at all — another tab's Clear All deleted them
      // (ESCSUITE-330): refuse by name, whatever the source's media type. The
      // `catch` below releases the decode worker and every source already
      // loaded, as it does for a load failure.
      if (!blob) throw sourceMissingError(mediaName, exportLog);

      // Every load failure fails the export by name (ESCSUITE-328): a source
      // the browser neither decodes (`error`) nor reports on within the 15 s
      // deadline (ESCSUITE-325) would otherwise be dropped from the file
      // without a word. The element exporters still warn and skip.
      const loadFailure = (e: unknown): ExportError => {
        const message =
          e instanceof MediaLoadTimeoutError
            ? e.message
            : `Could not read ${mediaName} \u2014 the browser could not decode it`;
        log('error', message);
        return new ExportError(message, exportLog);
      };
      if (source?.mediaType === 'image') {
        // Load as image
        try {
          imageElements.set(sourceId, await loadImageElement(blob, mediaName));
        } catch (e) {
          throw loadFailure(e);
        }
      } else if (source?.mediaType !== 'audio') {
        // Load as video using frame manager (supports WebCodecs or HTMLVideoElement)
        try {
          await loadFrameSource(
            frameManager,
            sourceId,
            blob,
            blob.type || 'video/mp4',
            reportInPageDecoding,
            // Only a rate something stands behind: a placeholder 30 (every
            // import outside Chromium) would judge a slowed clip's seeks on
            // the wrong grid and repeat frames (ESCSUITE-508).
            knownFrameRate(source),
            source?.name
          );
        } catch (e) {
          // A load the export's Cancel rejected is not a failure to name
          // (ESCSUITE-314).
          checkAborted(signal);
          // A source that is not an image was never going to decode as one,
          // so a failed `<video>` is not retried as an image any more.
          throw loadFailure(e);
        }
      }
    }

    onProgress({ phase: 'encoding', progress: 15, message: 'Initializing encoder...' });

    // Create Mediabunny output with MP4 format. Streamed into Blob parts, never
    // one ArrayBuffer: a `BufferTarget` held the whole file in one, which
    // Chromium refuses past 2 GiB — about 55 minutes at Medium — so a long
    // export failed at `finalize()` after the whole encode (ESCSUITE-367).
    // `'reserve'` keeps the moov at the front, as `'in-memory'` did, by
    // reserving room for it sized from each track's most packets.
    const output = new Output({
      format: new Mp4OutputFormat({
        fastStart: 'reserve',
      }),
      target: new StreamTarget((cap ?? sink).writable),
    });

    // Create video packet source: one packet per frame.
    const videoSource = new EncodedVideoPacketSource('avc');
    output.addVideoTrack(videoSource, { frameRate, maximumPacketCount: reservedPacketCount(totalFrames) });

    // Create audio packet source if we have audio. AAC was probed before the mix
    // ran (above), so reaching here with audio data means the encoder exists.
    let audioSource: EncodedAudioPacketSource | null = null;
    if (audioData) {
      audioSource = new EncodedAudioPacketSource('aac');
      output.addAudioTrack(audioSource, {
        maximumPacketCount: reservedPacketCount(Math.ceil(audioData[0].length / AAC_FRAMES_PER_PACKET)),
      });
    }

    // Start the output
    await output.start();

    // Create video encoder with error tracking
    let videoEncoderError: Error | null = null;
    const videoEncoder = new VideoEncoder({
      // ESCSUITE-499: nobody awaits what an `output:` callback returns, so a
      // packet the muxer refuses would reject into the page as an unhandled
      // rejection. It becomes the track's error instead, which the frame loop
      // and the checks before and after finalize rethrow as the export's failure.
      output: async (chunk, meta) => {
        try {
          await videoSource.add(EncodedPacket.fromEncodedChunk(chunk), meta);
        } catch (e) {
          videoEncoderError ??= e instanceof Error ? e : new Error(String(e));
        }
      },
      error: (e) => {
        console.error('Video encoder error:', e);
        videoEncoderError = e instanceof Error ? e : new Error(String(e));
      },
    });
    openEncoders.push(videoEncoder);

    await videoEncoder.configure(videoConfig);

    // Create audio encoder if we have audio
    let audioEncoder: AudioEncoder | null = null;
    let audioEncoderError: Error | null = null;
    if (audioData && audioSource) {
      audioEncoder = new AudioEncoder({
        // As the video track's (ESCSUITE-499).
        output: async (chunk, meta) => {
          try {
            await audioSource!.add(EncodedPacket.fromEncodedChunk(chunk), meta);
          } catch (e) {
            audioEncoderError ??= e instanceof Error ? e : new Error(String(e));
          }
        },
        error: (e) => {
          console.error('Audio encoder error:', e);
          audioEncoderError = e instanceof Error ? e : new Error(String(e));
        },
      });
      openEncoders.push(audioEncoder);

      await audioEncoder.configure(aacConfig);
    }

    // WebCodecs-based frame fetching runs at full speed (no browser throttling)
    const frameDurationUs = Math.round((1 / frameRate) * 1_000_000);

    // Encode audio in chunks if available — before the frames, and flushed, so
    // the muxer has both tracks' first packets from the start (ESCSUITE-367).
    // The muxer interleaves by timestamp and holds every packet of a track
    // until each track has one: audio after video kept the whole encoded video
    // in page memory until the end, gigabytes for a long export. The audio
    // waiting for the video instead is ~170 MB for two hours of AAC at 192 kbps.
    if (audioEncoder && audioData) {
      onProgress({ phase: 'encoding', progress: 18, message: 'Encoding audio...' });

      const samplesPerChunk = sampleRate; // 1 second chunks
      const [left, right] = audioData; // planar stereo (ESCSUITE-367)
      const totalSamples = left.length;
      const totalChunks = Math.ceil(totalSamples / samplesPerChunk);

      for (let i = 0; i < totalChunks; i++) {
        // Check for abort during audio encoding
        checkAborted(signal);

        const startSample = i * samplesPerChunk;
        const endSample = Math.min((i + 1) * samplesPerChunk, totalSamples);
        const chunkSamples = endSample - startSample;

        // Create planar audio data (left channel first, then right channel)
        const chunkData = new Float32Array(chunkSamples * 2);

        chunkData.set(left.subarray(startSample, endSample), 0);
        chunkData.set(right.subarray(startSample, endSample), chunkSamples);

        const audioDataObj = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: chunkSamples,
          numberOfChannels: 2,
          timestamp: Math.round((startSample / sampleRate) * 1_000_000),
          data: chunkData,
        });

        audioEncoder.encode(audioDataObj);
        audioDataObj.close();
      }
      await audioEncoder.flush();
    }

    onProgress({ phase: 'encoding', progress: 18, message: 'Encoding frames...' });
    reportedProgress = { phase: 'encoding', progress: 18 };
    log('frames', `Starting frame loop: ${totalFrames} total frames at ${frameRate}fps`);

    // Each live clip's slot, refilled every frame (ESCSUITE-313).
    const slots = new Map<string, number>();

    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
      // Check for abort at start of each frame
      checkAborted(signal);

      // Past the file-size target (ESCSUITE-609): stop here, by name, before
      // spending more on a file that will not be kept.
      if (cap?.exceeded()) throw targetSizeExceededError(fitTarget!, frameIndex, totalFrames, exportLog);

      // Clean up frames from previous iteration before starting new one
      cleanupIterationFrames(frameManager);

      // Check for encoder errors at start of each frame
      if (videoEncoderError) {
        throw videoEncoderError;
      }

      const currentTime = rangeStart + frameIndex / frameRate;

      // Check for active transition
      const activeTransition = getActiveTransition(clips, exportTracks, currentTime);

      // Get all clips at current time
      // ESCSUITE-473: two visible caption tracks stack, as in the preview.
      const activeClips = stackCaptions(getClipsAtTime(clips, exportTracks, currentTime), projectSize.height);

      // Clear the raster to black and put the context in project pixels: every
      // draw below is project-space, exactly as the preview's is.
      openOutputFrame(ctx, projectSize, outputSize);

      // Media clips need a decoded frame fetched (async, below) before anything
      // can be drawn; overlays don't. `activeClips` itself — `getClipsAtTime`'s
      // result — is already sorted by track index, and stays the single source
      // of composite order: see the draw loop below.
      const mediaClips: typeof activeClips = [];

      for (const clipData of activeClips) {
        if (!clipData.clip.overlayType) {
          mediaClips.push(clipData);
        }
      }

      // Helper to calculate clip time
      const getClipTime = (clip: Clip) => currentTime - clip.timelinePosition;

      // Which live clip of its source each clip is this frame (ESCSUITE-313,
      // `core/elementSlots.ts`): on the `<video>` path each slot is its own
      // element, so two clips of one source — a split clip crossfading into
      // itself, a picture-in-picture copy — each hold their own frame until
      // the draw instead of sharing one playhead. The worker ignores it.
      // Refilled into the export's one map: no allocation per frame.
      assignElementSlots(activeClips, activeTransition, slots);

      // Fetch frames for all active media clips (runs at full speed with WebCodecs)
      const framePromises: Array<{ clip: Clip; clipTime: number; framePromise: Promise<DrawableMediaSource | null> }> = [];

      for (const { clip, clipTime } of mediaClips) {
        // Check if this is a video source (in frameManager.sources)
        const sourceTime = sourceTimeAt(clip, clipTime);
        if (frameManager.sources.has(clip.sourceVideoId)) {
          framePromises.push({
            clip,
            clipTime,
            framePromise: getFrameAtTime(frameManager, clip.sourceVideoId, sourceTime, slots.get(clip.id)!),
          });
        } else if (imageElements.has(clip.sourceVideoId)) {
          // Image - resolve immediately
          const img = imageElements.get(clip.sourceVideoId)!;
          framePromises.push({
            clip,
            clipTime,
            framePromise: Promise.resolve(img),
          });
        }
      }

      // Gather the regular clips' frames now, before the transition fetches
      // below are awaited (ESCSUITE-305 review round 1): a fetch can reject —
      // a source whose seeks never complete fails the export by name — and one
      // that rejects while a transition fetch is being awaited, or after one
      // has already thrown, must still have someone listening. `Promise.all`
      // listens to every fetch from here on; the no-op `catch` listens to it in
      // turn for the one case nothing else will, a transition fetch throwing
      // first, and the `await` below still rethrows the first failure.
      const regularFrames = Promise.all(
        framePromises.map(async ({ clip, clipTime, framePromise }) => ({
          clip,
          clipTime,
          frame: await framePromise,
        }))
      );
      regularFrames.catch(ignoreRejection);

      // Also fetch frames for transition clips if active
      let outgoingFrame: DrawableMediaSource | null = null;
      let incomingFrame: DrawableMediaSource | null = null;

      if (activeTransition) {
        const outClipTime = currentTime - activeTransition.outgoingClip.timelinePosition;
        const outSourceTime = sourceTimeAt(activeTransition.outgoingClip, outClipTime);

        const clipEnd = activeTransition.outgoingClip.timelinePosition + activeTransition.outgoingClip.duration;
        const inClipTime = currentTime - clipEnd;
        const inSourceTime = inClipTime >= 0
          ? sourceTimeAt(activeTransition.incomingClip, inClipTime)
          : activeTransition.incomingClip.startTime;

        // Fetch outgoing frame
        if (frameManager.sources.has(activeTransition.outgoingClip.sourceVideoId)) {
          outgoingFrame = await getFrameAtTime(
            frameManager, activeTransition.outgoingClip.sourceVideoId, outSourceTime,
            slots.get(activeTransition.outgoingClip.id)!
          );
        } else if (imageElements.has(activeTransition.outgoingClip.sourceVideoId)) {
          outgoingFrame = imageElements.get(activeTransition.outgoingClip.sourceVideoId)!;
        }

        // Fetch incoming frame
        if (frameManager.sources.has(activeTransition.incomingClip.sourceVideoId)) {
          incomingFrame = await getFrameAtTime(
            frameManager, activeTransition.incomingClip.sourceVideoId, inSourceTime,
            slots.get(activeTransition.incomingClip.id)!
          );
        } else if (imageElements.has(activeTransition.incomingClip.sourceVideoId)) {
          incomingFrame = imageElements.get(activeTransition.incomingClip.sourceVideoId)!;
        }
      }

      // Wait for all regular clip frames
      const frames = await regularFrames;

      const frameByClipId = new Map(
        frames.map(({ clip, clipTime, frame }) => [clip.id, { clipTime, frame }])
      );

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
        if (drawsOverTransition(clip, activeTransition, exportTracks)) {
          overTransition.push(clip);
          continue;
        }

        if (!clip.overlayType) {
          const media = frameByClipId.get(clip.id);
          if (media?.frame) {
            drawMediaWithFrame(
              ctx, media.frame, clip, media.clipTime, projectSize.width, projectSize.height, undefined, drawOptions
            );
          }
          continue;
        }

        drawOverlay(clip);
      }

      // Draw transition if active
      if (activeTransition) {
        drawTransitionWithFrames(
          ctx, outgoingFrame, incomingFrame, activeTransition, currentTime,
          projectSize.width, projectSize.height, drawOptions
        );
      }

      // ESCSUITE-565: every redaction above the transition, over it.
      for (const clip of overTransition) drawOverlay(clip);

      // Create VideoFrame from canvas — timestamp relative to export start (not timeline)
      const exportTime = currentTime - rangeStart;
      const timestamp = Math.round(exportTime * 1_000_000);
      const frame = new VideoFrame(canvas, {
        timestamp,
        duration: frameDurationUs,
      });

      // Encode frame (keyframe every 2 seconds) with single retry
      const keyFrame = frameCount % (frameRate * 2) === 0;
      try {
        videoEncoder.encode(frame, { keyFrame });
      } catch (encodeErr) {
        log('retry', `Frame ${frameIndex} encode failed, retrying as keyframe: ${encodeErr}`);
        try {
          videoEncoder.encode(frame, { keyFrame: true });
        } catch (retryErr) {
          frame.close();
          log('fatal', `Frame ${frameIndex} retry failed: ${retryErr}`);
          throw new ExportError(
            `Export failed at frame ${frameIndex}/${totalFrames}`,
            exportLog,
            frameIndex,
            totalFrames
          );
        }
      }
      frame.close();

      frameCount++;

      // Log progress every 10th frame
      if (frameCount % 10 === 0) {
        log('progress', `Encoded frame ${frameCount}/${totalFrames}`);
      }

      // Backpressure: wait for encoder to catch up if queue is too large.
      // Shared with exportWebM.ts's own wait (review round 1, MINOR 1) rather
      // than keeping a second copy of the same loop — same mid-wait error
      // check, same 30s stuck-encoder timeout, same ExportError — differing
      // only in MP4's own tighter queue threshold.
      await waitForEncoderBackpressure({
        encoder: videoEncoder,
        threshold: 5,
        getError: () => videoEncoderError,
        log,
        exportLog,
        frameIndex,
        totalFrames,
      });

      // Update progress periodically
      if (frameCount % 5 === 0 || frameCount === totalFrames) {
        const progress = 18 + (frameCount / totalFrames) * 70;
        reportedProgress = { phase: 'encoding', progress: Math.min(progress, 88) };
        onProgress({ ...reportedProgress, message: `Encoding frame ${frameCount}/${totalFrames}...` });

        // Yield to prevent UI blocking (uses MessageChannel to avoid background tab throttling)
        await yieldToMain();
      }
    }

    log('frames', `Frame loop complete: ${frameCount} frames encoded`);

    // Check for any encoder errors before finalizing
    if (videoEncoderError) {
      log('error', `Video encoder error before finalize: ${(videoEncoderError as Error).message}`);
      throw videoEncoderError;
    }
    if (audioEncoderError) {
      log('error', `Audio encoder error before finalize: ${(audioEncoderError as Error).message}`);
      throw audioEncoderError;
    }

    // Flush and finalize
    onProgress({ phase: 'muxing', progress: 92, message: 'Finalizing MP4...' });

    await videoEncoder.flush();
    videoEncoder.close();

    // Flushed already, before the frames (ESCSUITE-367).
    if (audioEncoder) {
      audioEncoder.close();
    }

    await output.finalize();

    // A cancel that landed while we were muxing still counts: never hand back
    // an export the caller asked to stop. Thrown before the 'complete' report,
    // so the catch below does the cleanup and rethrows the abort as-is.
    checkAborted(signal);

    // ESCSUITE-499: the check before the flush cannot see a packet the
    // encoder delivers during it. A real encoder's flush() resolves without
    // waiting for the `output:` callbacks, so those packets' `add()` calls can
    // still be in the muxer at that point; `finalize()` queues behind them on
    // the muxer's lock, so by now each has resolved or been caught above.
    // Without this check a refused one would be dropped without a word and a
    // file missing its last packets reported as complete.
    if (videoEncoderError) {
      log('error', `Video muxer error during finalize: ${(videoEncoderError as Error).message}`);
      throw videoEncoderError;
    }
    if (audioEncoderError) {
      log('error', `Audio muxer error during finalize: ${(audioEncoderError as Error).message}`);
      throw audioEncoderError;
    }

    // The whole file is written now, moov included: one that passed its
    // file-size target is refused before anything is committed (ESCSUITE-609).
    if (cap?.exceeded()) throw targetSizeExceededError(fitTarget!, frameCount, totalFrames, exportLog);

    // The finished file: committed to the picked file (ESCSUITE-470) before
    // the export says it is complete, so a write the disk refuses at the end
    // still fails the export.
    const blob = await sink.finish('video/mp4');

    // Release the worker and the media, once.
    await release();

    onProgress({ phase: 'complete', progress: 100, message: 'Export complete!' });

    if (blob.size === 0) {
      throw new Error('Export failed: no data was written to buffer');
    }
    // `audio` reports whether this browser could carry sound at all, which here
    // is exactly "was there an AAC encoder". Whether this project *had* any is a
    // question the exporter deliberately cannot answer — knowing would mean
    // decoding, which is the cost the probe-first ordering removed — so the
    // dialog pairs this with its own `projectHasAudio` before claiming a loss.
    return { blob, audio: aacSupported, framesEncoded: frameCount, loudness };
  } catch (error) {
    // The same release the success path made, run at most once: the two paths
    // are not exclusive — the "complete" report and the empty-buffer refusal
    // both sit after it and both reach here.
    await release();

    // Close every encoder that was built — none when the setup threw before
    // the first one (a Cancel during the loads, say), one when it threw
    // between them.
    for (const encoder of openEncoders) {
      try {
        if (encoder.state !== 'closed') {
          encoder.close();
        }
      } catch { /* ignore */ }
    }

    // Re-throw ExportAbortedError and ExportError as-is
    if (error instanceof ExportError || (error instanceof Error && error.name === 'ExportAbortedError')) {
      throw error;
    }

    // Wrap other errors in ExportError to carry the diagnostic log
    const message = error instanceof Error ? error.message : String(error);
    log('error', `Export failed: ${message}`);
    throw new ExportError(message, exportLog, frameCount, totalFrames, exportErrorCodeOf(error));
  }
}
