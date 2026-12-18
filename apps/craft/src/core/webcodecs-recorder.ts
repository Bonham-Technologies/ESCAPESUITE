/**
 * WebCodecs-based recorder that produces proper WebM containers.
 * Uses VideoEncoder + AudioEncoder with Mediabunny for real-time muxing.
 * This produces WebM files that work in all players including Windows Media Player.
 */

import {
  Output,
  BufferTarget,
  StreamTarget,
  WebMOutputFormat,
  EncodedVideoPacketSource,
  EncodedAudioPacketSource,
  EncodedPacket,
} from 'mediabunny';
import type {
  AudioLevels,
  CompanionPart,
  CompanionRole,
  RecorderStopCallback,
  RecordingConfig,
} from '../store/types';
import { createVp9ColourSpaceStamper, isFirefoxEngine, relabelFirefoxVpxMeta } from '@escapesuite/shared/utils';
import { COMPANION_PARTS } from '../utils/companionParts';
import { isWebCodecsRecordingSupported } from './webcodecsSupport';
import { CAPTURE_FRAME_RATE } from './captureFrameRate';
import { newFrameTiming, stampFrame, type FrameTiming } from './frameTiming';
import { createAudioCapture, type AudioCapture, type AudioCaptureOptions } from './audioWorkletCapture';
import { startAudioContext } from './audioContextStart';
import { drawRegion, RegionGuard } from './captureRegion';
import { openFrameCaptureVideo, releaseFrameCaptureVideo, type FrameCaptureVideo } from './frameCaptureVideo';
import { detachFromDisk, TakeStorageError, type TakeFiles, type TakePart, type TakeStore } from './takeStore';

// Moved to `webcodecsSupport.ts` so a component can ask without importing the
// muxer; re-exported here because this is where every caller imports it from.
export { isWebCodecsRecordingSupported } from './webcodecsSupport';

export interface WebCodecsRecorderCallbacks {
  onStart?: () => void;
  onPause?: () => void;
  onResume?: () => void;
  /**
   * The finished take. A separate-tracks take delivers its companions as the
   * second argument — a list, in role order (see `CompanionPart`); every other
   * take delivers the blob alone, and so does `Recorder`.
   */
  onStop?: RecorderStopCallback;
  onError?: (error: Error) => void;
  onAudioLevels?: (levels: AudioLevels) => void;
  /**
   * A region take's region was lost (ESCSUITE-571): the first frame of another
   * size or shared surface, from which the rest of the take is black. Called
   * once per take.
   */
  onRegionLost?: () => void;
}

export interface WebCodecsRecorderOptions {
  /**
   * Where the take is kept on disk as it records (ESCSUITE-466). When it is
   * ready, every output muxes into it through a `StreamTarget` instead of a
   * `BufferTarget`, so nothing the take records stays in the page's memory
   * and `onStop` delivers `File`s read back from disk. When it is not, the
   * take is muxed into memory exactly as before. The controller owns it.
   */
  takeStore?: TakeStore | null;
}

/** Where a Mediabunny output writes: memory, or the take's file on disk. */
type MuxTarget = BufferTarget | StreamTarget;

/** A companion that finalized, waiting for its bytes to be read back. */
interface FinishedCompanion {
  role: CompanionRole;
  kind: 'video' | 'audio';
  target: MuxTarget;
  duration?: number;
}

// Type for MediaStreamTrackProcessor (not yet in TypeScript lib)
interface MediaStreamTrackProcessor {
  readable: ReadableStream<VideoFrame>;
}
interface MediaStreamTrackProcessorConstructor {
  new (options: { track: MediaStreamTrack }): MediaStreamTrackProcessor;
}
declare const MediaStreamTrackProcessor: MediaStreamTrackProcessorConstructor | undefined;

/**
 * An analyser and the byte buffer its FFT is copied into. The buffer's size is
 * `frequencyBinCount`, which never changes, so it is allocated once when the
 * analyser is wired up and refilled in place for the rest of the take — rather
 * than a fresh Uint8Array per sample, per source, thrown away immediately.
 */
interface LevelMeter {
  analyser: AnalyserNode;
  // Uint8Array<ArrayBuffer>, not the default Uint8Array<ArrayBufferLike>:
  // getByteFrequencyData() will not write into a view that might be backed by
  // a SharedArrayBuffer.
  data: Uint8Array<ArrayBuffer>;
}

/**
 * How often the level meters are pushed to the UI. ~12.5 Hz: fast enough that
 * a meter looks live, slow enough that it costs nothing — each sample is a
 * store write, and in ESCAPECRAFT a store write re-renders the app. Mirrors
 * `Recorder`'s gate in recorder.ts; the two are held to the same rate by
 * `recorder.perf.test.ts` and `webcodecsRecorder.perf.test.ts`.
 */
const AUDIO_LEVEL_INTERVAL_MS = 80;

/**
 * How often the frame path re-reads `getOutputTimestamp()` (ESCSUITE-296).
 * Between reads the context clock is extrapolated on `performance.now()`, so
 * an audio device whose crystal is 100 ppm off costs at most 0.2 ms here.
 */
const CONTEXT_CLOCK_REFRESH_MS = 2000;

// One encoder's presentation bookkeeping (`FrameTiming`) lives in
// `frameTiming.ts`, with the rule that gives every frame a 30 fps slot of its
// own (ESCSUITE-417). The recording **clock** is shared — one `startTime`, one
// `pausedDuration`, read by `nextFrameTiming()` for every pipeline — and that
// shared clock is what makes a separate-tracks take's two blobs aligned by
// construction rather than by measurement. The bookkeeping is per encoder,
// because each encoder is fed its own monotonically increasing presentation
// timeline and owes its own viewer a keyframe once a second; sharing it would
// have two interleaved pipelines taking each other's slots and handing the
// second pipeline only the keyframes the first did not claim.

/**
 * What every companion pipeline has, whatever it is recording: its own
 * Mediabunny output, its own count of what it encoded, and its own answer to
 * "is this worth storing?".
 *
 * A companion never shares an output with another, which is the whole point:
 * every ARTIST read path and CRAFT's own converter are single-track by
 * construction (see the design spec, §2), so a second track inside one file
 * would be silently lost rather than visibly missing.
 */
interface CompanionPipelineBase {
  readonly role: CompanionRole;
  output: Output | null;
  target: MuxTarget | null;
  /**
   * Units this pipeline encoded — video frames, or audio buffers. 0 means
   * there is nothing worth storing: an empty row in the library and a second
   * ARTIST source with nothing in it are worse than no companion.
   */
  encodedCount: number;
  /**
   * Set once this pipeline has given up — its encoder errored, or would not
   * flush. The blob is then not worth delivering, so `stop()` leaves it out of
   * the list; the take itself is unaffected.
   */
  failed: boolean;
}

/**
 * The webcam half of a separate-tracks take: its own encoder, its own output,
 * its own frame reader — and the recorder's *shared* clock, which is what
 * makes the blobs frame-aligned by construction.
 *
 * Track-processor only, deliberately: the primary pipeline keeps its
 * `<video>`+canvas fallback because a take has to record something, while the
 * opt-in mode is gated on `canRecordSeparateTracks()` and simply records the
 * screen alone where the API is missing.
 */
interface VideoCompanionPipeline extends CompanionPipelineBase {
  readonly kind: 'video';
  readonly role: 'webcam';
  readonly track: MediaStreamTrack;
  encoder: VideoEncoder | null;
  packetSource: EncodedVideoPacketSource | null;
  reader: ReadableStreamDefaultReader<VideoFrame> | null;
  readerActive: boolean;
  timing: FrameTiming;
}

/**
 * One audio source of a separate-tracks take, in its own Opus-only WebM: its
 * own `MediaStreamAudioSourceNode`, its own audio capture (an AudioWorklet
 * node, or the ScriptProcessorNode fallback — see `audioWorkletCapture.ts`),
 * its own `AudioEncoder`, its own output.
 *
 * It is a *second* tap on a track the mix is already reading, not a diversion
 * of it: the primary output keeps the mixed audio exactly as before, so a
 * screen-only download still has sound and the composite (slice 4) still has
 * the mix to draw on. Two `MediaStreamAudioSourceNode`s on one track is
 * ordinary Web Audio — a source node is a reader, not an owner.
 */
interface AudioCompanionPipeline extends CompanionPipelineBase {
  readonly kind: 'audio';
  readonly role: 'mic' | 'system';
  encoder: AudioEncoder | null;
  packetSource: EncodedAudioPacketSource | null;
  /**
   * This pipeline's audio capture — its own node, its own stamps — and what an
   * `ended` track or a failed encoder stops. Null only while the companion is
   * still being set up; `cleanup()` closes it through the recorder's
   * `captures` registry, not through here.
   *
   * Per pipeline rather than shared, and that is the point: three pipelines
   * advancing one counter would interleave and stamp each other's audio. What
   * they share is the *origin* — one `start()`, one `AudioContext`, one render
   * clock — which is what puts the parts on one timeline.
   */
  capture: AudioCapture | null;
  /**
   * Where the last `AudioData` this pipeline encoded ends — its stamp plus its
   * length — in µs on the take's recorded clock (ESCSUITE-318). Both capture
   * paths stamp recorded time, so this is the part's own length with every
   * pause already out of it, and it stops where the part did when its track
   * ended early. Delivered as the part's `duration`.
   */
  encodedEndUs: number;
}

type CompanionPipeline = VideoCompanionPipeline | AudioCompanionPipeline;

/**
 * Thrown by `abortIfDisposed()` and swallowed by `initialize()`, and by nothing
 * else: it is how a take that was thrown away mid-setup unwinds the half-dozen
 * awaits it might be parked inside (ESCSUITE-73). It is not a failure to
 * report — there is no recording, and no user waiting to hear about one.
 */
class TakeDisposedDuringSetup extends Error {
  constructor() {
    super('The recorder was disposed while it was still initializing');
    this.name = 'TakeDisposedDuringSetup';
  }
}

/** Bitrate for a video pipeline of this size. */
function videoBitrateFor(width: number, height: number): number {
  const pixels = width * height;
  if (pixels >= 1920 * 1080) return 8_000_000; // 8 Mbps for 1080p+
  if (pixels >= 1280 * 720) return 5_000_000; // 5 Mbps for 720p
  return 2_500_000; // 2.5 Mbps for smaller
}

export class WebCodecsRecorder {
  private callbacks: WebCodecsRecorderCallbacks = {};
  private videoTrack: MediaStreamTrack | null = null;
  private audioContext: AudioContext | null = null;
  private micMeter: LevelMeter | null = null;
  private systemMeter: LevelMeter | null = null;
  private animationFrameId: number | null = null;

  // Encoding state
  private videoEncoder: VideoEncoder | null = null;
  private audioEncoder: AudioEncoder | null = null;
  private output: Output | null = null;
  private target: MuxTarget | null = null;
  private readonly takeStore: TakeStore | null;
  /** Whether this take's outputs write to `takeStore` rather than memory. */
  private durable = false;
  private videoSource: EncodedVideoPacketSource | null = null;
  private audioSource: EncodedAudioPacketSource | null = null;

  // Recording state
  private isRecordingActive = false;
  // Distinguishes "never started" from "already finished": isRecordingActive is
  // false in both, but only the first means the capture died during the
  // countdown. Never reset — a WebCodecsRecorder records one take.
  private hasStarted = false;
  private isPausedState = false;
  // All three are `performance.now()` milliseconds — the clock getDuration()
  // reads, and the one the frame timestamps (nextFrameTiming) read too unless
  // the take is stamped in audio-context time (`clockContext`, ESCSUITE-296),
  // when the two differ by the render clock's skew: a third of a second an hour
  // at 100 ppm. They were never identical anyway: the controller reads
  // getDuration() after stop() has flushed and finalised, a little past the
  // last frame — see apps/craft/CLAUDE.md.
  private startTime = 0;
  private pausedDuration = 0;
  private pauseStartTime = 0;
  /** Frames encoded so far. Nothing reads it — it is kept deliberately, as the
   *  one running count of a take's captured frames, for the next thing that
   *  wants recorder stats. It no longer decides timing (see nextFrameTiming). */
  private frameCount = 0;
  /** The primary (screen or webcam) pipeline's own frame bookkeeping. */
  private screenTiming: FrameTiming = newFrameTiming();

  /**
   * The audio context whose clock this take's video is stamped in, or null for
   * a take stamped on `performance.now()` (ESCSUITE-296).
   *
   * The audio of a take is counted in context time — sample by sample, at the
   * rate the context renders — so the video is put on the same clock: each
   * frame is stamped with the context time elapsed since `start()`, read
   * through `getOutputTimestamp()`'s pairing of context time with
   * `performance.now()`. A render clock that runs fast or slow against the
   * system clock then bends the video's (variable) frame timing by the same
   * amount instead of drifting the sound away from it. Decided once, at
   * `start()`: a context with no `getOutputTimestamp()`, or one that has not
   * rendered yet (it reports zeros), or one whose reading is not finite, gives
   * the take today's `performance.now()` stamps for its whole length.
   */
  private clockContext: AudioContext | null = null;
  /** The last usable `getOutputTimestamp()` reading: context seconds... */
  private anchorContextTime = 0;
  /** ...and the `performance.now()` milliseconds it was paired with. */
  private anchorPerformanceTime = 0;
  /** `performance.now()` when `getOutputTimestamp()` was last asked. */
  private anchorReadAt = 0;
  /** Context seconds at `start()`. */
  private contextStart = 0;
  /** Context seconds spent paused — the context's own `pausedDuration`. */
  private pausedContextSeconds = 0;
  /** Context seconds at the current pause's start. */
  private pauseStartContext = 0;

  // Frame capture (for fallback method)
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private videoElement: HTMLVideoElement | null = null;
  /** Who owns `videoElement`: a borrowed preview is never paused or removed. */
  private frameCaptureVideo: FrameCaptureVideo | null = null;
  private frameInterval: number | null = null;

  // Frame capture (for MediaStreamTrackProcessor method)
  private trackProcessor: MediaStreamTrackProcessor | null = null;
  private frameReader: ReadableStreamDefaultReader<VideoFrame> | null = null;
  private frameReaderActive = false;

  // Every extra file this take is producing beside the primary, in role order.
  // Empty for every take that is not in separate-tracks mode.
  private companions: CompanionPipeline[] = [];

  /**
   * Every codec this take constructed, in construction order, whether or not
   * it is still reachable through the field that owns it.
   *
   * A separate-tracks take builds five — two `VideoEncoder`s and three
   * `AudioEncoder`s — and `stop()` only closes them on the way to a finished
   * file. A take that is *cancelled* or that fails never reaches those
   * flushes, and a pipeline that gives up has its `encoder` field nulled, so
   * neither the fields nor `companions` can answer "what is still open?".
   * This list can, and `cleanup()` closes whatever it holds (see
   * `closeCodecs`).
   */
  private codecs: Array<VideoEncoder | AudioEncoder> = [];

  /**
   * Every Mediabunny `Output` this take constructed, in construction order.
   *
   * Same reason: a cancelled take leaves up to four of them started and never
   * finalized, and Mediabunny holds each one's encoders and its target open
   * until it is told the file is over. `cleanup()` cancels the ones still
   * sitting at `'started'`.
   */
  private outputs: Output[] = [];

  /**
   * Every `MediaStreamAudioSourceNode` this take connected — the two taps that
   * feed the mix, the mixed destination the primary encoder reads, and one per
   * audio companion.
   *
   * A source node is released only when its `AudioContext` closes, so it
   * outlives the pipeline that built it; `cleanup()` disconnects the lot.
   */
  private sourceNodes: MediaStreamAudioSourceNode[] = [];

  /**
   * Every audio capture this take built — the mix's and one per audio
   * companion (ESCSUITE-299). `start()`, `pause()` and `resume()` drive them
   * all; `stop()` waits for each to deliver what is still on its way before
   * the encoders are flushed; `cleanup()` closes them.
   */
  private captures: AudioCapture[] = [];

  /**
   * Set by `cleanup()` and never cleared, because a WebCodecsRecorder records
   * one take: the recorder is finished with, whether it stopped, was cancelled
   * or failed.
   *
   * Read only by `abortIfDisposed()`, which every await in the setup path is
   * followed by. See that method for why setup has to ask (ESCSUITE-73).
   */
  private disposed = false;

  // Audio capture
  private mixedAudioStream: MediaStream | null = null;

  // Configuration
  private readonly frameRate = CAPTURE_FRAME_RATE;
  /** The rate the AudioContext is asked for. */
  private readonly requestedSampleRate = 48000;
  /**
   * The rate the AudioContext actually runs at — read once, right after it is
   * built, and used for every `AudioData`, every audio timestamp, every gap
   * filled and every audio encoder (ESCSUITE-296). An engine that ignored the
   * request and ran at 44.1 kHz used to have its samples stamped and labelled
   * as 48 kHz: 8.1 % of drift and the wrong pitch.
   */
  private sampleRate = this.requestedSampleRate;
  // The size the primary encodes: the source's, or the region's (ESCSUITE-566).
  private width = 0;
  private height = 0;
  /**
   * The region of the screen the primary encodes, behind the guard every
   * frame is read through (ESCSUITE-566), or null for the whole frame. Only
   * ever set for a screen take with a region.
   */
  private region: RegionGuard | null = null;
  /**
   * The region-sized black canvas encoded for a track frame the region guard
   * will not read (ESCSUITE-566). Made on the first such frame.
   */
  private regionCanvas: HTMLCanvasElement | null = null;

  // Track ended handlers
  private trackEndedHandlers: Map<MediaStreamTrack, () => void> = new Map();

  constructor(callbacks: WebCodecsRecorderCallbacks = {}, options: WebCodecsRecorderOptions = {}) {
    this.callbacks = callbacks;
    this.takeStore = options.takeStore ?? null;
  }

  /**
   * Initialize the recorder with the given streams.
   *
   * Setting up a take awaits half a dozen times, and `dispose()` can land
   * inside any one of those awaits — see `abortIfDisposed()`, which every one of
   * them is followed by. When it does, setup stops where it stands and this
   * **resolves**: there is no take any more, and a rejection would have
   * `useRecordingController`'s start path raise `START_FAILED` at a user who
   * never saw a recording. Every other failure still rejects, as it always did.
   */
  async initialize(
    screenStream: MediaStream | null,
    webcamStream: MediaStream | null,
    micStream: MediaStream | null,
    config: RecordingConfig
  ): Promise<void> {
    try {
      await this.setUpTake(screenStream, webcamStream, micStream, config);
    } catch (e) {
      if (e instanceof TakeDisposedDuringSetup) return;
      throw e;
    }

    // Start audio level monitoring. Out here, past the guard, and structural
    // rather than a repair of anything the loop did: monitoring simply cannot
    // be reached after a dispose now, so neither the rAF loop nor the single
    // `{ microphone: 0, system: 0 }` its no-meter branch sends can belong to a
    // take that is already gone.
    this.startAudioLevelMonitoring();
  }

  /**
   * Everything a take holds before `start()`: the video track, the frame
   * source, the audio graph, the muxer, the codecs and every companion
   * pipeline. Split out of `initialize()` only so that the one error a
   * disposal raises has somewhere to unwind to.
   */
  private async setUpTake(
    screenStream: MediaStream | null,
    webcamStream: MediaStream | null,
    micStream: MediaStream | null,
    config: RecordingConfig
  ): Promise<void> {
    if (!isWebCodecsRecordingSupported()) {
      throw new Error('WebCodecs recording is not supported in this browser');
    }

    // Get video track
    if (screenStream && config.screenEnabled) {
      this.videoTrack = screenStream.getVideoTracks()[0] || null;
    } else if (webcamStream && config.webcamEnabled) {
      this.videoTrack = webcamStream.getVideoTracks()[0] || null;
    }

    if (!this.videoTrack) {
      throw new Error('No video track available for recording');
    }

    // Get video dimensions from track settings
    const settings = this.videoTrack.getSettings();
    const sourceWidth = settings.width || 1920;
    const sourceHeight = settings.height || 1080;
    // A region crops the screen, never a webcam-only take's camera
    // (ESCSUITE-566): the encoder is configured for the region alone, so
    // nothing outside it is ever encoded.
    // The crop is taken as the controller fitted it to the real frame, and is
    // not refitted here: the settings can be missing, and fitting the region
    // to a guessed 1920×1080 would move it off where it was drawn. Every frame
    // is read through its guard, which turns the take black from the first
    // frame of another size or surface on.
    const cropsScreen = !!screenStream && config.screenEnabled && !!config.screenCrop;
    this.region = cropsScreen
      ? new RegionGuard({ ...config.screenCrop! }, screenStream!, () => this.callbacks.onRegionLost?.())
      : null;
    this.width = this.region?.crop.width ?? sourceWidth;
    this.height = this.region?.crop.height ?? sourceHeight;

    // Safe to re-enable: no take that reaches this recorder captures frames
    // through the compositor. Composited PiP never gets here — the factory still
    // forces MediaRecorder for it — and a separate-tracks take, which does
    // (ESCSUITE-14), is handed the RAW screen and webcam tracks while the
    // compositor only draws the preview. The original PiP frame capture issue
    // (PR #93) was caused by the compositor's hidden video elements, not by
    // MediaStreamTrackProcessor itself. For direct screen/webcam streams, it works.
    const hasTrackProcessor = typeof MediaStreamTrackProcessor !== 'undefined';

    if (hasTrackProcessor && typeof MediaStreamTrackProcessor !== 'undefined') {
      // Use MediaStreamTrackProcessor for direct frame access
      console.log('Using MediaStreamTrackProcessor for frame capture');
      this.trackProcessor = new MediaStreamTrackProcessor!({ track: this.videoTrack });
      this.frameReader = this.trackProcessor.readable.getReader();
    } else {
      // Fallback: draw a playing <video> onto a canvas. Bounded, and
      // borrowing the page's preview where WebKit will not play an element
      // of the take's own (ESCSUITE-398): see `frameCaptureVideo.ts`.
      console.log('Falling back to video element for frame capture');
      // A disposal during the wait takes the element down, which either
      // rejects `play()` or runs out the clock: both end in the disposal
      // check, not a notice.
      const capture = await openFrameCaptureVideo(this.videoTrack, sourceWidth, sourceHeight, (own) => {
        this.frameCaptureVideo = own;
      }).catch((e: unknown) => {
        this.abortIfDisposed();
        throw e;
      });
      this.frameCaptureVideo = capture;
      this.videoElement = capture.element;
      // The earliest await, and the one a dispose costs the most: everything
      // below — the AudioContext, its analysers, the muxer, the codecs — would
      // be built into a recorder whose cleanup has already run, and setup would
      // then read `addEventListener` off the `videoTrack` that cleanup nulled
      // and reject.
      this.abortIfDisposed();

      // Set up canvas for frame capture
      this.canvas = document.createElement('canvas');
      this.canvas.width = this.width;
      this.canvas.height = this.height;
      this.ctx = this.canvas.getContext('2d', { alpha: false })!;
    }

    // Set up audio context for mixing and level monitoring
    this.audioContext = new AudioContext({ sampleRate: this.requestedSampleRate });
    this.sampleRate = this.audioContext.sampleRate;
    if (this.sampleRate !== this.requestedSampleRate) {
      console.warn(
        `The audio context runs at ${this.sampleRate} Hz, not the ${this.requestedSampleRate} Hz asked for — recording audio at ${this.sampleRate} Hz`
      );
    }
    if (this.audioContext.state === 'suspended') {
      // Bounded (ESCSUITE-390): a context with no output device to run on never
      // starts, and an unbounded wait here left Start hanging with no way out.
      // A disposal during the wait closes the context, which either settles the
      // wait or rejects `resume()`: both end in the disposal check, not a notice.
      await startAudioContext(this.audioContext).catch((e: unknown) => {
        this.abortIfDisposed();
        throw e;
      });
      // `cleanup()` closes and nulls the context, so without this the very next
      // line reads `createMediaStreamDestination` off null and the whole
      // initialize rejects — a notice about a take the user never saw.
      this.abortIfDisposed();
    }
    const destination = this.audioContext.createMediaStreamDestination();

    // Add system audio if available
    if (screenStream && config.systemAudioEnabled) {
      const systemAudioTrack = screenStream.getAudioTracks()[0];
      if (systemAudioTrack) {
        const systemSource = this.createSourceNode(
          this.audioContext,
          new MediaStream([systemAudioTrack])
        );
        systemSource.connect(destination);

        // Set up analyser for system audio
        this.systemMeter = this.createLevelMeter(this.audioContext, systemSource);
      }
    }

    // Add microphone audio if available
    if (micStream && config.microphoneEnabled) {
      const micSource = this.createSourceNode(this.audioContext, micStream);
      micSource.connect(destination);

      // Set up analyser for microphone
      this.micMeter = this.createLevelMeter(this.audioContext, micSource);
    }

    // Store mixed audio stream
    this.mixedAudioStream = destination.stream;

    // Listen for track ended events
    const handler = () => {
      console.warn(`Video track ended: ${this.videoTrack?.label}`);
      if (this.isRecordingActive) {
        // isRecordingActive stays true across pause(), so a take that was
        // paused when the capture died is finalized and delivered here too.
        console.warn('Video track ended during recording, stopping...');
        this.stop();
      } else if (!this.hasStarted) {
        // Between initialize() and start() — the countdown. Nothing has been
        // encoded, so there is no take to deliver; tell the caller instead, or
        // it starts a recording with no source behind it. After stop() the flag
        // is still set, and deliberately so: stop() drops isRecordingActive
        // before awaiting the encoder flushes and output.finalize(), and an
        // onError in that window would dispose the muxer mid-finalize and lose
        // the recording.
        this.callbacks.onError?.(new Error('Capture ended before recording started'));
      }
    };
    this.videoTrack.addEventListener('ended', handler);
    this.trackEndedHandlers.set(this.videoTrack, handler);

    // Keep the take on disk where the browser lets us (ESCSUITE-466). Asked
    // before the first output exists, because it decides which target every
    // output of the take writes to. `ready` never rejects.
    if (this.takeStore) {
      this.durable = await this.takeStore.ready;
      this.abortIfDisposed();
      // A write that fails mid-take means the bytes from then on are going
      // nowhere: the take cannot be finished, so it is ended now and whatever
      // reached the disk is left for recovery. Once stop() is under way it
      // reads the store's own answer instead, and an onError in that window
      // would dispose the muxer mid-finalize.
      if (this.durable) {
        this.takeStore.onFailure((error) => {
          if (!this.disposed && (this.isRecordingActive || !this.hasStarted)) {
            this.callbacks.onError?.(error);
          }
        });
      }
    }

    // Set up Mediabunny output
    const primary = this.createVideoOutput('primary');
    this.target = primary.target;
    this.output = primary.output;
    this.videoSource = primary.packetSource;

    // Create audio packet source (Opus) if we have audio
    if (this.mixedAudioStream.getAudioTracks().length > 0) {
      this.audioSource = new EncodedAudioPacketSource('opus');
      this.output.addAudioTrack(this.audioSource);
    }

    // Start the output
    await this.output.start();
    // The output is the loose end here: it reaches `'started'` after
    // `cleanup()`'s sweep has run and cleared the registry, so nothing else
    // would ever tell Mediabunny the file is over.
    this.abortIfDisposed(primary.output);

    // Set up video encoder
    this.videoEncoder = await this.createVideoEncoder(
      () => this.videoSource,
      this.width,
      this.height,
      // The primary's encoder dying is the take dying: there is nothing else
      // being recorded, so the caller has to be told.
      (e) => {
        console.error('Video encoder error:', e);
        this.callbacks.onError?.(new Error(`Video encoder error: ${e.message}`));
      },
      this.canvas !== null
    );
    // The encoder itself is already closed — `registerCodec()` put it on the
    // list before its `configure()` was awaited (ESCSUITE-66) — but the audio
    // pipeline below would construct a *second* codec onto a registry that has
    // just been cleared.
    this.abortIfDisposed();

    // Set up audio encoder if we have audio
    if (this.audioSource) {
      // A context that ignored the 48 kHz request has its audio encoded at the
      // rate it really runs at — which an engine's Opus encoder might refuse,
      // and say so only through `error:`, after `configure()` has resolved:
      // a take with no sound in it and nothing to tell the user. Asked first,
      // so such a take fails to start instead. Every audio encoder of the take
      // (the mix and each companion) runs at this one rate.
      if (this.sampleRate !== this.requestedSampleRate) {
        const { supported } = await AudioEncoder.isConfigSupported({
          codec: 'opus',
          sampleRate: this.sampleRate,
          numberOfChannels: 2,
        });
        this.abortIfDisposed();
        if (!supported) {
          throw new Error(`Opus audio cannot be encoded at this device's ${this.sampleRate} Hz`);
        }
      }

      this.audioEncoder = this.registerCodec(
        new AudioEncoder({
          output: async (chunk, meta) => {
            if (this.audioSource) {
              await this.audioSource.add(EncodedPacket.fromEncodedChunk(chunk), meta);
            }
          },
          error: (e) => {
            console.error('Audio encoder error:', e);
          },
        })
      );

      await this.audioEncoder.configure({
        codec: 'opus',
        sampleRate: this.sampleRate,
        numberOfChannels: 2,
        bitrate: 128000,
      });
      this.abortIfDisposed();

      await this.setupAudioCapture();
    }

    // A separate-tracks take (ESCSUITE-14): the webcam gets its own encoder and
    // its own output, stamped from the same clock as the screen's. Only a
    // screen+webcam take can have one — a webcam-only take *is* the webcam.
    //
    // `screenStream` is part of the question, not just `config.screenEnabled`:
    // a take can be configured for the screen and started without one (see
    // useMediaStreams, which asks for display capture only where it can, and
    // recordReadiness, which starts a take on any one available source). The
    // primary above is then the webcam itself, and a companion would be a
    // second encoder on that same track — one camera in two files, and a
    // second 'ended' listener that cleanup() could not remove because
    // trackEndedHandlers is keyed by track.
    if (
      config.separateTracks &&
      config.screenEnabled &&
      screenStream &&
      config.webcamEnabled &&
      webcamStream
    ) {
      await this.initializeCompanion(webcamStream);
      // ...and each audio source that is really being recorded gets its own
      // file too (slice 3). After the webcam, so the companion list — and the
      // parts `stop()` delivers — is in role order.
      await this.initializeAudioCompanions(this.audioContext, screenStream, micStream, config);
    }
  }

  /**
   * Build the webcam pipeline, or record the screen alone and say why.
   *
   * Every refusal here is a warning rather than a throw — the missing track,
   * the missing API, and a muxer or an encoder that will not start: the take
   * the user asked for is mostly the screen, and losing it because the camera
   * could not be encoded would be a worse outcome than a take with no
   * companion. `canRecordSeparateTracks()` proves the two APIs exist; nothing
   * can prove in advance that the camera's dimensions are an encodable VP9
   * config, so the failure this catch exists for is a real one. `stop()`
   * then delivers whatever companions did finalize — the list in role order,
   * up to three parts, or `null` if none did — and the controller, which
   * knows the mode was resolved on, is what tells the user the webcam track
   * was lost.
   */
  private async initializeCompanion(webcamStream: MediaStream): Promise<void> {
    const track = webcamStream.getVideoTracks()[0];
    if (!track) {
      console.warn(
        'Separate tracks asked for, but the webcam stream has no video track — recording the screen alone'
      );
      return;
    }
    if (typeof MediaStreamTrackProcessor === 'undefined') {
      console.warn('No MediaStreamTrackProcessor — recording the screen alone');
      return;
    }

    const settings = track.getSettings();
    // The reader and the muxer's object graph are both built before the guarded
    // section on purpose: neither getting a reader off a fresh processor's
    // readable nor constructing an Output can fail on its own, and holding them
    // here means the catch below has exactly two definite things to release —
    // the camera and the output — rather than a set of maybes.
    const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
    const { output, target, packetSource } = this.createVideoOutput('webcam');

    let companion: VideoCompanionPipeline;
    try {
      // No audio track: the mix stays on the primary output, and the audio
      // companions are their own outputs.
      await output.start();
      // No argument: the catch below releases both loose ends for the disposed
      // case exactly as it does for a setup that failed.
      this.abortIfDisposed();

      companion = {
        kind: 'video',
        role: 'webcam',
        track,
        encoder: null,
        output,
        target,
        packetSource,
        reader,
        readerActive: false,
        timing: newFrameTiming(),
        encodedCount: 0,
        failed: false,
      };

      companion.encoder = await this.createVideoEncoder(
        () => companion.packetSource,
        settings.width || 1280,
        settings.height || 720,
        // ...and the companion's encoder dying costs the take its companion
        // and nothing else. Routing this to onError would have the controller
        // dispose the recorder and throw away a screen recording that is
        // still being made.
        (e) => {
          console.warn(`${COMPANION_PARTS.webcam.trackLabel} track encoder failed: ${e.message}`);
          this.failCompanion(companion);
        },
        // The webcam's frames always come off a MediaStreamTrackProcessor.
        false
      );
      this.abortIfDisposed();
    } catch (e) {
      // Nothing downstream can reach this half any more — it was never pushed
      // onto `companions`, so `stop()` and `cleanup()` both skip it — so
      // release it here: the camera, and the output, which Mediabunny is
      // otherwise left holding open for the whole take. A disposal needs
      // exactly the same two releases, which is why it is thrown *into* this
      // catch rather than guarded around it.
      await this.cancelOutput(output);
      try {
        await reader.cancel();
      } catch {
        // Ignore cancel errors: the pipeline is being abandoned either way.
      }
      // ...and then keeps unwinding: a take that no longer exists is not a
      // take recorded without its camera, so there is nothing to warn about
      // and nothing below this to set up.
      if (e instanceof TakeDisposedDuringSetup) throw e;
      console.warn(`${COMPANION_PARTS.webcam.trackLabel} track could not be set up:`, e);
      return;
    }

    this.companions.push(companion);

    this.watchCompanionTrack(companion, track);
  }

  /**
   * A companion's source stopping is not the take stopping: end that one
   * pipeline and let the screen keep recording. `stop()` then finalizes a
   * shorter part, or none at all if nothing was ever encoded — and the
   * controller, which counted the parts the take asked for, is what tells the
   * user (`SEPARATE_TRACK_NOT_SAVED`).
   *
   * Every companion gets one, camera and microphone alike: an unplugged
   * microphone leaves a live `MediaStreamAudioSourceNode` feeding silence into
   * a capture that goes on running, so without this the part came out as long
   * as the take and inaudible for most of it.
   */
  private watchCompanionTrack(companion: CompanionPipeline, track: MediaStreamTrack): void {
    const { trackLabel } = COMPANION_PARTS[companion.role];
    const companionEnded = () => {
      console.warn(`${trackLabel} track ended: ${track.label}`);
      this.endCompanion(companion);
    };
    track.addEventListener('ended', companionEnded);
    this.trackEndedHandlers.set(track, companionEnded);
  }

  /**
   * One Opus-only WebM per audio source the take is actually recording.
   *
   * The two conditions are the same two `initialize` already asked when it
   * wired the mix — a stream with an audio track in it AND its toggle — so the
   * set of audio companions and the mix can never disagree about what the take
   * is recording. `useRecordingController`'s `expectedCompanions` asks the same
   * pair, so the number of parts the take is counted as asking for cannot
   * disagree with the number built here either.
   *
   * `useRecordingSave`'s `hasAudio` agrees about the *microphone* since
   * ESCSUITE-70: that half is the controller's `micAcquired` — the same "toggle
   * AND a track" test, resolved once when the take starts and carried to the
   * save path in `onStop`'s own closure. So a take whose microphone toggle is
   * on but whose `acquireStreams` came back with `mic: null` (a machine with no
   * microphone, where `capabilities.microphone` is false) records no mic
   * source, builds no mic companion, is counted as asking for none, and is
   * stored as having no audio. Its system half is `systemAudioShared`, which
   * the save path reads from the store *at save time* rather than receiving,
   * so it describes this take only until the next one starts — see the comment
   * on the expression in `useRecordingSave`.
   *
   * Microphone before system audio, so the companion list is in role order.
   */
  private async initializeAudioCompanions(
    context: AudioContext,
    screenStream: MediaStream | null,
    micStream: MediaStream | null,
    config: RecordingConfig
  ): Promise<void> {
    const micTrack = config.microphoneEnabled ? micStream?.getAudioTracks()[0] : undefined;
    if (micTrack) await this.initializeAudioCompanion(context, 'mic', micTrack);

    const systemTrack = config.systemAudioEnabled
      ? screenStream?.getAudioTracks()[0]
      : undefined;
    if (systemTrack) await this.initializeAudioCompanion(context, 'system', systemTrack);
  }

  /**
   * Build one audio companion, or record the take without it and say why.
   *
   * Every refusal is a warning rather than a throw, exactly as the webcam
   * companion's is: the take the user asked for is mostly the screen, and
   * losing it because a third Opus encoder would not configure would be a far
   * worse outcome than a take with one track fewer. `stop()` then simply
   * leaves this role out of the list, and the controller — which knows how
   * many companions the take asked for — is what tells the user.
   */
  private async initializeAudioCompanion(
    context: AudioContext,
    role: 'mic' | 'system',
    track: MediaStreamTrack
  ): Promise<void> {
    const { trackLabel } = COMPANION_PARTS[role];
    // Built before the guarded section, exactly as the webcam companion's is:
    // nothing here can fail on its own, and holding the output out here means
    // the catch below has one definite thing to release.
    const { output, target, packetSource } = this.createAudioOutput(role);
    let companion: AudioCompanionPipeline;

    try {
      await output.start();
      this.abortIfDisposed();

      companion = {
        kind: 'audio',
        role,
        encoder: null,
        output,
        target,
        packetSource,
        capture: null,
        encodedCount: 0,
        encodedEndUs: 0,
        failed: false,
      };

      const encoder = this.registerCodec(new AudioEncoder({
        output: async (chunk, meta) => {
          // Read through the pipeline rather than captured, because cleanup()
          // nulls it: an encoder output that lands after a take has been torn
          // down must find nothing to add to rather than write into a
          // finalized muxer.
          const source = companion.packetSource;
          if (source) {
            await source.add(EncodedPacket.fromEncodedChunk(chunk), meta);
          }
        },
        error: (e) => {
          console.warn(`${trackLabel} track encoder failed: ${e.message}`);
          this.failCompanion(companion);
        },
      }));

      await encoder.configure({
        codec: 'opus',
        sampleRate: this.sampleRate,
        numberOfChannels: 2,
        bitrate: 128000,
      });
      companion.encoder = encoder;
      // Before the source node and the audio capture below, which are built
      // outside this try and would be built onto a closed AudioContext — and
      // onto a `sourceNodes` registry that has already been swept.
      this.abortIfDisposed();
    } catch (e) {
      await this.cancelOutput(output);
      if (e instanceof TakeDisposedDuringSetup) throw e;
      console.warn(`${trackLabel} track could not be set up:`, e);
      return;
    }

    // A second tap on the track the mix is already reading, through the same
    // kind of capture the mix uses — this class has exactly one audio-capture
    // mechanism per take, and a second one in the same take would be two
    // things to keep in step for no gain.
    const source = this.createSourceNode(context, new MediaStream([track]));
    companion.capture = await this.createCapture(context, source, {
      label: trackLabel,
      onChunk: (data) => {
        // Null once the encoder has failed: the worklet's chunks still on
        // their way to the page when it did are dropped here, never encoded
        // into a closed codec.
        const encoder = companion.encoder;
        if (!encoder) return;
        encoder.encode(data);
        companion.encodedCount++;
        companion.encodedEndUs = data.timestamp + data.duration;
      },
    });
    // Its encoder gave up before there was a capture to stop (`endCompanion`).
    if (companion.failed) void companion.capture.stop();

    this.companions.push(companion);
    this.watchCompanionTrack(companion, track);
  }

  /** Read every video companion's track into its own encoder, on the shared clock. */
  private startCompanionCaptures(): void {
    for (const companion of this.companions) {
      if (companion.kind !== 'video') continue;
      // Non-null for a video companion's whole life: `initializeCompanion`
      // always sets it and only `releaseCompanionReader` clears it, from
      // `stop()` and `cleanup()` — both of which are after `start()`.
      const reader = companion.reader!;
      void this.captureFromTrackProcessor(
        reader,
        companion.timing,
        () => companion.readerActive,
        () => companion.encoder,
        () => {
          companion.encodedCount++;
        }
      );
    }
  }

  /**
   * Give up on one companion without touching the take: stop reading its
   * source, and leave it out of what `stop()` delivers.
   *
   * Marking it failed is only half of it — the pipeline's own capture has to
   * stop too, or the cheapest possible failure becomes the most expensive thing
   * in the take, so this is `endCompanion()` plus the flag. For an audio
   * companion the encoder is nulled on top: a WebCodecs error *closes* the
   * codec, so every later buffer would interleave 4096 frames into a fresh 32KB
   * planar array, build an `AudioData`, throw `InvalidStateError` out of
   * `encode()` and log once per buffer, ~11.7 times a second for the rest of the
   * take. (The `AudioData` itself is closed in a `finally` now, so that much no
   * longer leaks — but the work is still wasted.) A capture stopped here may
   * still deliver chunks already on their way to the page (the AudioWorklet
   * path); the null encoder is what drops them. An *ended* track, by contrast,
   * keeps its encoder, because `stop()` still has to flush the tail of a part
   * that is worth delivering.
   *
   * `flushCompanions` already skips a null encoder and `finalizeCompanions`
   * already skips a failed companion, so nothing downstream changes.
   */
  private failCompanion(companion: CompanionPipeline): void {
    companion.failed = true;
    this.endCompanion(companion);
    if (companion.kind === 'audio') companion.encoder = null;
  }

  /**
   * Stop one companion's capture without giving up on what it has already
   * encoded — the difference between this and `failCompanion` is exactly the
   * `failed` flag, so `stop()` still finalizes a part here and leaves it out
   * there.
   *
   * For a video companion that is `readerActive`, which ends
   * `captureFromTrackProcessor`; for an audio one it is the
   * capture, which is stopped: an AudioWorklet capture still delivers what
   * its source rendered before the end — the chunks queued on their way to the
   * page and the tail it flushes — and then lets its node go; the fallback
   * just disconnects. The encoder is deliberately left alone: `stop()` still
   * has to flush it to get the tail of the part into the file.
   *
   * An audio companion whose encoder fails while it is still being set up has
   * no capture yet: nothing to stop, and nothing may throw here, inside the
   * encoder's error callback. Its `failed` flag is the mark —
   * `initializeAudioCompanion` stops the capture the moment it is built.
   */
  private endCompanion(companion: CompanionPipeline): void {
    if (companion.kind === 'video') {
      companion.readerActive = false;
    } else if (companion.capture) {
      void companion.capture.stop();
    }
  }

  /**
   * Flush and close every companion's encoder, giving up a companion rather
   * than the take if one refuses.
   *
   * Its own try/catch, and not `stop()`'s: this runs *before* the primary's
   * `output.finalize()`, so a rejection that escaped here would skip the
   * finalize, land in the outer catch and report `onError` over a screen
   * recording that was already complete. Per companion rather than around the
   * loop, so one pipeline's refusal does not cost the others theirs.
   */
  private async flushCompanions(): Promise<void> {
    for (const companion of this.companions) {
      const encoder = companion.encoder;
      if (!encoder || encoder.state === 'closed') continue;
      try {
        await encoder.flush();
        encoder.close();
      } catch (e) {
        console.warn(
          `The ${COMPANION_PARTS[companion.role].label} companion could not be flushed:`,
          e
        );
        this.failCompanion(companion);
      }
    }
  }

  /**
   * Finalize every companion and hand back the parts worth storing, in the
   * order the pipelines were built — which is role order.
   *
   * Three cases end as "not a part" rather than as an empty row in the
   * library: a pipeline that encoded nothing, one that already gave up
   * (`failed`), and a muxer that could not write. The last is swallowed into a
   * warning on purpose — the primary blob is the take, and losing it because a
   * companion's finalize threw would be the worse outcome by far.
   */
  private async finalizeCompanions(): Promise<FinishedCompanion[]> {
    const finished: FinishedCompanion[] = [];
    for (const companion of this.companions) {
      // Both non-null for every companion on this list: only `cleanup()` nulls
      // them, and it runs after this.
      const output = companion.output!;
      if (companion.failed || companion.encodedCount === 0) {
        // Not a part — but Mediabunny is still holding a started output's
        // encoders and its target open, and nothing else will ever tell it the
        // file is over.
        await this.cancelOutput(output);
        continue;
      }
      try {
        await output.finalize();
        finished.push({
          role: companion.role,
          kind: companion.kind,
          target: companion.target!,
          // An audio part says how long it is, because it can be shorter than
          // the take: its track may have ended early (ESCSUITE-318). The
          // webcam part's file is probed for its length at save.
          ...(companion.kind === 'audio'
            ? { duration: companion.encodedEndUs / 1_000_000 }
            : {}),
        });
      } catch (e) {
        console.warn(
          `The ${COMPANION_PARTS[companion.role].label} companion could not be finalized:`,
          e
        );
      }
    }
    return finished;
  }

  /**
   * A finished output's bytes as a Blob: the `BufferTarget`'s buffer, or the
   * take's file read back from disk. Null when there is nothing — a muxer that
   * wrote no buffer, or a part whose file the store could not hand back.
   */
  private async blobOf(
    target: MuxTarget,
    part: TakePart,
    type: string,
    files: TakeFiles | null
  ): Promise<Blob | null> {
    if (!this.durable) {
      const buffer = (target as BufferTarget).buffer;
      return buffer ? new Blob([buffer], { type }) : null;
    }
    // Copied off the disk, a chunk at a time, rather than handed on as a Blob
    // over the File: IndexedDB would store that by reference, and the
    // controller deletes the file once the library has the take.
    const file = files?.[part];
    return file && file.size > 0 ? detachFromDisk(file, type) : null;
  }

  /** The companions that finalized, as the parts `onStop` delivers. */
  private async partsOf(finished: FinishedCompanion[], files: TakeFiles | null): Promise<CompanionPart[]> {
    const parts: CompanionPart[] = [];
    for (const companion of finished) {
      const blob = await this.blobOf(
        companion.target,
        companion.role,
        companion.kind === 'video' ? 'video/webm' : 'audio/webm',
        files
      );
      if (!blob) continue;
      parts.push({
        role: companion.role,
        blob,
        // 0 for every pipeline in this build: one clock, one start(), every
        // first unit stamped from the same origin.
        startOffset: 0,
        ...(companion.duration !== undefined ? { duration: companion.duration } : {}),
      });
    }
    return parts;
  }

  /**
   * A WebM output with one VP9 video track. The caller adds any audio track and
   * then starts it, because the primary output mixes audio in and the webcam
   * companion does not.
   */
  private createVideoOutput(part: TakePart): {
    output: Output;
    target: MuxTarget;
    packetSource: EncodedVideoPacketSource;
  } {
    const target = this.createTarget(part);
    const output = new Output({ format: new WebMOutputFormat(), target });
    const packetSource = new EncodedVideoPacketSource('vp9');
    output.addVideoTrack(packetSource, { frameRate: this.frameRate });
    this.outputs.push(output);
    return { output, target, packetSource };
  }

  /**
   * A WebM output with one Opus audio track and no video track at all: every
   * ARTIST read path and CRAFT's own converter are single-track by
   * construction, which is the whole reason an audio companion is its own file.
   */
  private createAudioOutput(part: TakePart): {
    output: Output;
    target: MuxTarget;
    packetSource: EncodedAudioPacketSource;
  } {
    const target = this.createTarget(part);
    const output = new Output({ format: new WebMOutputFormat(), target });
    const packetSource = new EncodedAudioPacketSource('opus');
    output.addAudioTrack(packetSource);
    this.outputs.push(output);
    return { output, target, packetSource };
  }

  /**
   * The target one part muxes into: its file in the take store when the take
   * is kept on disk, memory otherwise. Unchunked, so each Cluster reaches the
   * store as soon as Mediabunny has written it.
   */
  private createTarget(part: TakePart): MuxTarget {
    return this.durable ? new StreamTarget(this.takeStore!.writable(part)) : new BufferTarget();
  }

  /**
   * Tell Mediabunny that an output which will never be finalized is over,
   * releasing its encoders and closing its target.
   *
   * Swallowed into a warning on purpose: every caller is already on a path
   * where something was given up, and the primary blob — which may well be
   * finished and about to be delivered — must never be lost to a muxer that
   * would not let go. Safe on an output that was never started, and a no-op on
   * one that is finalizing or finalized, so `cleanup()`'s sweep cannot undo a
   * finished file.
   */
  private async cancelOutput(output: Output): Promise<void> {
    try {
      await output.cancel();
    } catch (e) {
      console.warn('An abandoned output could not be cancelled:', e);
    }
  }

  /**
   * Remember a codec so `cleanup()` can close it, and hand it straight back.
   *
   * Registered at *construction*, before its `configure()` is awaited, which is
   * what makes a `dispose()` landing inside that await safe: the field it will
   * be assigned to is cleared by `cleanup()` and then written again, but the
   * codec itself was already on this list and is already closed.
   */
  private registerCodec<T extends VideoEncoder | AudioEncoder>(codec: T): T {
    this.codecs.push(codec);
    return codec;
  }

  /** A source node on this stream, remembered so `cleanup()` can disconnect it. */
  private createSourceNode(
    context: AudioContext,
    stream: MediaStream
  ): MediaStreamAudioSourceNode {
    const node = context.createMediaStreamSource(stream);
    this.sourceNodes.push(node);
    return node;
  }

  /**
   * A configured VP9 encoder writing into `sourceOf()`'s packet source.
   *
   * The source is read through a function rather than captured, because
   * `cleanup()` nulls it: an encoder output that lands after a take has been
   * torn down must find nothing to add to rather than write into a finalized
   * muxer.
   *
   * `onEncoderError` is per pipeline and has no default, because what an
   * encoder failure *means* differs by pipeline: the primary's is the end of
   * the take, the companion's is the end of the companion. A shared handler
   * made a webcam hiccup throw away the screen recording.
   *
   * `canvasFrames` says the encoder is fed frames built from the capture
   * canvas (the `<video>` fallback), which in Firefox get their colour label
   * corrected (below).
   */
  private async createVideoEncoder(
    sourceOf: () => EncodedVideoPacketSource | null,
    width: number,
    height: number,
    onEncoderError: (error: DOMException) => void,
    canvasFrames: boolean
  ): Promise<VideoEncoder> {
    // VP9 encoders leave the key frame header's colour field "unknown" and
    // report the matrix only in the decoder configuration; Firefox's <video>
    // and ffmpeg read the header. Mediabunny's muxer copied the report into it
    // up to 1.65; from 1.66.0 this does.
    const stampColourSpace = createVp9ColourSpaceStamper();
    // Firefox's encoder converts a canvas-built frame with the BT.601 matrix
    // but reports BT.709 (ESCSUITE-284; measured on a CRAFT take, ESCSUITE-503).
    // Correcting that exact report before the stamper and the muxer read it
    // corrects both the key frame headers and the Colour element, as ARTIST's
    // WebM export does. Frames off a MediaStreamTrackProcessor were never
    // measured, so they keep the encoder's report.
    const relabel = canvasFrames && isFirefoxEngine(globalThis.navigator);
    const encoder = this.registerCodec(
      new VideoEncoder({
        output: async (chunk, meta) => {
          const source = sourceOf();
          if (source) {
            const labelled = relabel ? relabelFirefoxVpxMeta(meta) : meta;
            await source.add(stampColourSpace(EncodedPacket.fromEncodedChunk(chunk), labelled), labelled);
          }
        },
        error: onEncoderError,
      })
    );

    await encoder.configure({
      codec: 'vp09.00.10.08', // VP9 Profile 0
      width,
      height,
      bitrate: videoBitrateFor(width, height),
      framerate: this.frameRate,
    });

    return encoder;
  }

  /**
   * Capture the mix into the primary's audio encoder — through an AudioWorklet
   * where the browser has one, else through a ScriptProcessorNode
   * (`audioWorkletCapture.ts`, ESCSUITE-299).
   */
  private async setupAudioCapture(): Promise<void> {
    if (!this.audioContext || !this.mixedAudioStream) return;

    const source = this.createSourceNode(this.audioContext, this.mixedAudioStream);
    await this.createCapture(this.audioContext, source, {
      label: 'The recording',
      // Never null while a chunk can arrive: `stop()` waits for every capture
      // before it closes the encoder, and `cleanup()` closes the captures
      // before it nulls it.
      onChunk: (data) => this.audioEncoder!.encode(data),
    });
  }

  /**
   * Build one audio capture and put it on the registry `cleanup()` closes.
   *
   * Building it awaits (the AudioWorklet module loads once per take), and a
   * `dispose()` can land inside that await: `cleanup()` has then already swept
   * `captures`, so the capture it finishes building is closed here instead —
   * its node let go, nothing left running on a closed context — and setup
   * stops.
   */
  private async createCapture(
    context: AudioContext,
    source: AudioNode,
    options: AudioCaptureOptions
  ): Promise<AudioCapture> {
    const capture = await createAudioCapture(context, source, options);
    if (this.disposed) {
      capture.close();
    } else {
      this.captures.push(capture);
    }
    this.abortIfDisposed();
    return capture;
  }

  /**
   * Start recording.
   */
  start(): void {
    // Check initialization based on which capture method we're using
    const usingTrackProcessor = this.frameReader !== null;
    const usingVideoElement = this.videoElement !== null && this.canvas !== null && this.ctx !== null;

    if (!this.videoEncoder || (!usingTrackProcessor && !usingVideoElement)) {
      throw new Error('Recorder not initialized');
    }

    this.isRecordingActive = true;
    this.hasStarted = true;
    this.isPausedState = false;
    this.startTime = performance.now();
    this.pausedDuration = 0;
    this.frameCount = 0;
    this.screenTiming = newFrameTiming();
    for (const capture of this.captures) capture.start();

    // Non-null here: `setUpTake()` builds the context before the video encoder
    // this method has just checked for.
    const context = this.audioContext!;
    this.clockContext = this.readOutputTimestamp(context, this.startTime) ? context : null;
    // One line per take, so a field report can say which clock its file used.
    console.log(
      `Video stamped in ${this.clockContext ? 'audio-context time' : 'performance.now() time (no usable audio-context clock)'}`
    );
    this.contextStart = this.contextTimeAt(this.startTime);
    this.pausedContextSeconds = 0;

    const frameDurationUs = Math.round((1 / this.frameRate) * 1_000_000);

    if (usingTrackProcessor && this.frameReader) {
      // Use MediaStreamTrackProcessor for direct frame access
      this.frameReaderActive = true;
      this.startTrackProcessorCapture();
    } else if (usingVideoElement) {
      // Fallback to video element + canvas approach
      this.startVideoElementCapture(frameDurationUs);
    }

    for (const companion of this.companions) {
      companion.encodedCount = 0;
      if (companion.kind === 'video') {
        companion.timing = newFrameTiming();
        companion.readerActive = true;
      } else {
        companion.encodedEndUs = 0;
      }
    }
    this.startCompanionCaptures();

    this.callbacks.onStart?.();
  }

  /**
   * Decide the timestamp and keyframe flag for the frame being captured right
   * now. All three capture paths go through here, so they cannot drift apart.
   *
   * The timestamp is the **recording clock at capture** — elapsed since
   * `start()`, paused time excluded, in audio-context seconds where the
   * context's clock can be read (`clockContext`, ESCSUITE-296: the clock the
   * audio is counted in) and in `performance.now()` where it cannot — and
   * not the frame index times a nominal
   * frame duration. `getDisplayMedia` does not promise 30fps: a window or
   * screen capture routinely delivers 5-15 frames a second, and counting
   * frames made N of them span N x 33.3ms however long they really took. A
   * 60 s take at 15fps came out as a 30 s video track against 60 s of audio:
   * playback at 2x with the audio lagging.
   *
   * Two rules on top of the clock, both `stampFrame()`'s (`frameTiming.ts`):
   * - **One 30 fps slot per frame (ESCSUITE-417).** Mediabunny snaps every
   *   timestamp to the frame rate `createVideoOutput()` declares, so two
   *   frames inside one slot would share a WebM timecode, and a key frame on
   *   its delta's timecode is one Chromium cannot seek past. A frame captured
   *   inside the slot of the one before goes into the next slot; one with no
   *   slot left within one of its own is dropped (`null`), so a run of
   *   collisions cannot push the video ahead of the sound. This also keeps
   *   the timeline strictly increasing, as `VideoEncoder` needs.
   * - **A keyframe once per elapsed second**, not once per 30 frames. The
   *   count-based rule only meant one a second while the source really ran at
   *   30fps; at 10fps it was one every three seconds, and seeking suffered
   *   for it. Note a resume is not forced to be a keyframe: a pause consumes
   *   no recording clock, so the frame after it is keyed only if a second of
   *   *recording* has passed since the last one.
   *
   * `now` is the reading of the clock the caller has already taken, where it
   * has one: the track-processor path reads `performance.now()` for its
   * throttle a few lines earlier, and reading it twice per frame both costs
   * something per frame and lets the throttle and the stamp disagree.
   *
   * `timing` is the calling pipeline's own bookkeeping; the clock it is
   * measured against is the recorder's, which is what keeps two pipelines'
   * frames on one timeline.
   */
  private nextFrameTiming(
    timing: FrameTiming,
    now = performance.now()
  ): { timestamp: number; keyFrame: boolean } | null {
    const elapsedMs = this.clockContext
      ? (this.contextNow(now) - this.contextStart - this.pausedContextSeconds) * 1000
      : now - this.startTime - this.pausedDuration;
    return stampFrame(timing, elapsedMs * 1000, this.frameRate);
  }

  /**
   * Read the audio clock into the anchor (`getOutputTimestamp()`, or in
   * Firefox `currentTime` with `performance.now()`), and say whether it was
   * usable. An unusable reading — no such method, zeros from a context that
   * has not rendered yet, a non-finite value — leaves the previous anchor
   * where it was.
   */
  private readOutputTimestamp(context: AudioContext, now: number): boolean {
    this.anchorReadAt = now;
    // ESCSUITE-648: Firefox's getOutputTimestamp() asks the audio backend for
    // the output latency, synchronously on the main thread, and with a
    // PulseAudio output that call sometimes never returns: the tab froze at
    // "Recording starts in 1". Firefox takes that latency off both fields, so
    // its pair lies on the same line as `currentTime` read beside
    // `performance.now()`, which is what is read there instead.
    const stamp = isFirefoxEngine(globalThis.navigator)
      ? { contextTime: context.currentTime, performanceTime: performance.now() }
      : context.getOutputTimestamp?.();
    const contextTime = stamp?.contextTime as number;
    const performanceTime = stamp?.performanceTime as number;
    if (!Number.isFinite(contextTime) || !(contextTime > 0) || !Number.isFinite(performanceTime)) {
      return false;
    }
    this.anchorContextTime = contextTime;
    this.anchorPerformanceTime = performanceTime;
    return true;
  }

  /** The anchor extrapolated to `now` on `performance.now()`, in context seconds. */
  private contextTimeAt(now: number): number {
    return this.anchorContextTime + (now - this.anchorPerformanceTime) / 1000;
  }

  /**
   * Context time now, re-reading the anchor once `CONTEXT_CLOCK_REFRESH_MS`
   * have passed since it was last asked. Only called while `clockContext` is
   * set.
   */
  private contextNow(now: number): number {
    if (now - this.anchorReadAt >= CONTEXT_CLOCK_REFRESH_MS) {
      this.readOutputTimestamp(this.clockContext!, now);
    }
    return this.contextTimeAt(now);
  }

  /**
   * Start frame capture using MediaStreamTrackProcessor (preferred method)
   */
  private async startTrackProcessorCapture(): Promise<void> {
    if (!this.frameReader || !this.videoEncoder) return;

    await this.captureFromTrackProcessor(
      this.frameReader,
      this.screenTiming,
      () => this.frameReaderActive,
      () => this.videoEncoder,
      () => {
        this.frameCount++;
      },
      this.region
    );
  }

  /**
   * Read one track's frames, re-stamp each with the recording clock and hand it
   * to that track's encoder, until the pipeline is stopped or the track ends.
   *
   * Parameterised rather than written twice: a separate-tracks take runs this
   * loop once per video track, and the throttle (`lastFrameTime`) is a local so
   * each track is throttled against its own delivery rate rather than against
   * the other's.
   */
  private async captureFromTrackProcessor(
    reader: ReadableStreamDefaultReader<VideoFrame>,
    timing: FrameTiming,
    active: () => boolean,
    encoderOf: () => VideoEncoder | null,
    onFrameEncoded: () => void,
    region: RegionGuard | null = null
  ): Promise<void> {
    const targetFrameInterval = 1000 / this.frameRate;
    let lastFrameTime = 0;

    try {
      while (active() && this.isRecordingActive) {
        const { value: sourceFrame, done } = await reader.read();

        if (done) break;
        if (!sourceFrame) continue;

        // Throttle to target frame rate
        const now = performance.now();
        if (now - lastFrameTime < targetFrameInterval * 0.8) {
          sourceFrame.close();
          continue;
        }
        lastFrameTime = now;

        if (this.isPausedState) {
          sourceFrame.close();
          continue;
        }

        const encoder = encoderOf();
        if (encoder && encoder.state !== 'closed') {
          try {
            // Re-stamp the frame with the recording clock (see nextFrameTiming),
            // reusing the reading the throttle above already took. A frame
            // with no 30 fps slot left to it is dropped (ESCSUITE-417).
            const stamp = this.nextFrameTiming(timing, now);
            if (!stamp) {
              sourceFrame.close();
              continue;
            }
            const { timestamp, keyFrame } = stamp;
            // With a region, the copy shows only the region (ESCSUITE-566).
            const frame = region
              ? this.regionFrame(sourceFrame, region, timestamp)
              : new VideoFrame(sourceFrame, { timestamp });
            // Close source frame immediately - we've copied the data we need
            sourceFrame.close();

            encoder.encode(frame, { keyFrame });
            // Close frame after encoding - encoder copies the data it needs
            frame.close();

            onFrameEncoded();
          } catch (e) {
            console.error('Frame encoding error:', e);
            sourceFrame.close();
          }
        } else {
          sourceFrame.close();
        }
      }
    } catch (e) {
      // Reader was cancelled or track ended
      if (this.isRecordingActive) {
        console.warn('Track processor read error:', e);
      }
    }
  }

  /**
   * One track frame of a take with a region, as the region-sized frame the
   * encoder was configured for (ESCSUITE-566), read through the take's
   * `RegionGuard`:
   *
   * - a frame the guard reads is copied with the region as its `visibleRect`,
   *   which copies no pixels;
   * - any other frame (another size, another shared surface, or any frame
   *   after one of those) is a black frame, and nothing is read out of it. It
   *   is encoded rather than skipped: it keeps its slot on the recording clock
   *   and the key frame that slot may carry, and shows that the region is gone
   *   instead of freezing on the last picture of it.
   */
  private regionFrame(sourceFrame: VideoFrame, region: RegionGuard, timestamp: number): VideoFrame {
    const visible = sourceFrame.visibleRect;
    const plan = visible ? region.plan(visible.width, visible.height) : null;
    if (visible && plan) {
      const { source } = plan;
      return new VideoFrame(sourceFrame, {
        timestamp,
        visibleRect: { x: visible.x + source.x, y: visible.y + source.y, width: source.width, height: source.height },
      });
    }
    if (!this.regionCanvas) {
      this.regionCanvas = document.createElement('canvas');
      this.regionCanvas.width = this.width;
      this.regionCanvas.height = this.height;
      const ctx = this.regionCanvas.getContext('2d', { alpha: false })!;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, this.width, this.height);
    }
    return new VideoFrame(this.regionCanvas, { timestamp });
  }

  /**
   * Draw the capture `<video>` onto the fallback canvas: the whole frame, or
   * only the region of a take that has one (ESCSUITE-566), through the take's
   * `RegionGuard`, so a video of another size or surface is drawn black.
   */
  private drawCaptureFrame(ctx: CanvasRenderingContext2D, video: HTMLVideoElement): void {
    const region = this.region;
    if (region) {
      drawRegion(ctx, video, video.videoWidth, video.videoHeight, region, this.width, this.height);
    } else {
      ctx.drawImage(video, 0, 0, this.width, this.height);
    }
  }

  /**
   * Start frame capture using video element + canvas (fallback method)
   */
  private startVideoElementCapture(frameDurationUs: number): void {
    // Check if requestVideoFrameCallback is available (more reliable for video frame capture)
    const hasRequestVideoFrameCallback = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;

    if (hasRequestVideoFrameCallback && this.videoElement) {
      // Use requestVideoFrameCallback for more accurate frame capture
      const captureFrameRVFC = () => {
        if (!this.isRecordingActive) return;

        if (!this.isPausedState && this.videoElement && this.ctx && this.canvas && this.videoEncoder) {
          try {
            // Stamped with the recording clock (see nextFrameTiming); a frame
            // with no 30 fps slot left to it is not drawn or encoded at all
            // (ESCSUITE-417).
            const stamp = this.nextFrameTiming(this.screenTiming);
            if (stamp) {
              // Draw current video frame to canvas
              this.drawCaptureFrame(this.ctx, this.videoElement);

              // Create VideoFrame from canvas. `duration` stays nominal: the
              // muxer derives the real packet durations from the timestamps.
              const frame = new VideoFrame(this.canvas, {
                timestamp: stamp.timestamp,
                duration: frameDurationUs,
              });

              this.videoEncoder.encode(frame, { keyFrame: stamp.keyFrame });
              // Close frame after encoding - encoder copies data synchronously
              frame.close();

              this.frameCount++;
            }
          } catch (e) {
            console.error('Frame capture error:', e);
          }
        }

        // Request next frame callback
        if (this.isRecordingActive && this.videoElement) {
          (this.videoElement as HTMLVideoElement & { requestVideoFrameCallback: (cb: () => void) => number })
            .requestVideoFrameCallback(captureFrameRVFC);
        }
      };

      // Start the frame callback loop
      (this.videoElement as HTMLVideoElement & { requestVideoFrameCallback: (cb: () => void) => number })
        .requestVideoFrameCallback(captureFrameRVFC);
    } else {
      // Fallback to setTimeout-based frame capture
      const frameDurationMs = 1000 / this.frameRate;

      const captureFrame = () => {
        if (!this.isRecordingActive) return;

        if (!this.isPausedState && this.videoElement && this.ctx && this.canvas && this.videoEncoder) {
          try {
            // Stamped with the recording clock (see nextFrameTiming); a frame
            // with no 30 fps slot left to it is not drawn or encoded at all
            // (ESCSUITE-417).
            const stamp = this.nextFrameTiming(this.screenTiming);
            if (stamp) {
              // Draw current video frame to canvas
              this.drawCaptureFrame(this.ctx, this.videoElement);

              // Create VideoFrame from canvas. `duration` stays nominal: the
              // muxer derives the real packet durations from the timestamps.
              const frame = new VideoFrame(this.canvas, {
                timestamp: stamp.timestamp,
                duration: frameDurationUs,
              });

              this.videoEncoder.encode(frame, { keyFrame: stamp.keyFrame });
              // Close frame after encoding - encoder copies data synchronously
              frame.close();

              this.frameCount++;
            }
          } catch (e) {
            console.error('Frame capture error:', e);
          }
        }

        this.frameInterval = window.setTimeout(captureFrame, frameDurationMs);
      };

      captureFrame();
    }
  }

  /**
   * Pause recording.
   */
  pause(): void {
    if (this.isRecordingActive && !this.isPausedState) {
      this.pauseStartTime = performance.now();
      if (this.clockContext) this.pauseStartContext = this.contextNow(this.pauseStartTime);
      for (const capture of this.captures) capture.pause();
      this.isPausedState = true;
      this.callbacks.onPause?.();
    }
  }

  /**
   * Resume recording.
   */
  resume(): void {
    if (this.isRecordingActive && this.isPausedState) {
      const now = performance.now();
      this.pausedDuration += now - this.pauseStartTime;
      if (this.clockContext) {
        this.readOutputTimestamp(this.clockContext, now);
        this.pausedContextSeconds += this.contextTimeAt(now) - this.pauseStartContext;
      }
      // Every audio pipeline takes the pause out of its own stamps: the render
      // frames it spanned (AudioWorklet), or the callbacks it dropped
      // (ScriptProcessorNode, whose gap filler re-anchors here).
      for (const capture of this.captures) capture.resume();
      this.isPausedState = false;
      this.callbacks.onResume?.();
    }
  }

  /**
   * Stop recording and finalize.
   */
  async stop(): Promise<void> {
    if (!this.isRecordingActive) return;

    this.isRecordingActive = false;
    this.frameReaderActive = false;
    for (const companion of this.companions) {
      if (companion.kind === 'video') companion.readerActive = false;
    }
    // Asked now, with the rest of the capture, so nothing recorded after the
    // stop is taken: the fallback stops counting at once, and the AudioWorklet
    // closes its open span at the render position the take ended on — its
    // flushed tail is cut there.
    const audioStopped = Promise.all(this.captures.map((capture) => capture.stop()));

    // Stop frame capture (setTimeout-based)
    if (this.frameInterval) {
      clearTimeout(this.frameInterval);
      this.frameInterval = null;
    }

    // Cancel frame reader (MediaStreamTrackProcessor-based)
    await this.releaseFrameReader();

    for (const companion of this.companions) {
      if (companion.kind === 'video') await this.releaseCompanionReader(companion);
    }

    // Every audio capture's tail — and, on the AudioWorklet path, every chunk
    // still queued on its way to the page — reaches its encoder before that
    // encoder is flushed. Never rejects.
    await audioStopped;

    try {
      // Flush encoders
      if (this.videoEncoder && this.videoEncoder.state !== 'closed') {
        await this.videoEncoder.flush();
        this.videoEncoder.close();
      }

      await this.flushCompanions();

      if (this.audioEncoder && this.audioEncoder.state !== 'closed') {
        await this.audioEncoder.flush();
        this.audioEncoder.close();
      }

      // Finalize output
      if (this.output) {
        await this.output.finalize();
      }

      const finished = await this.finalizeCompanions();

      // Every output is finalized, so every byte has been handed to the store:
      // close its files and read them back. Null when the store failed, which
      // leaves no primary to deliver.
      const files = this.durable ? await this.takeStore!.finish() : null;
      const parts = await this.partsOf(finished, files);

      // Get the result blob
      const blob = this.target ? await this.blobOf(this.target, 'primary', 'video/webm', files) : null;
      if (blob) {
        // A list, because a take can have up to three companions — and `null`
        // rather than `[]` for none, because that is what an ordinary take has
        // always delivered on this callback.
        this.callbacks.onStop?.(blob, parts.length > 0 ? parts : null);
      } else if (this.durable && !files) {
        // The store failed or could not hand its files back: the take is not
        // lost, it is on disk for recovery, and the error says which.
        this.callbacks.onError?.(new TakeStorageError('its files could not be read back'));
      } else {
        this.callbacks.onError?.(new Error('Recording failed: no data was written'));
      }
    } catch (e) {
      console.error('Error finalizing recording:', e);
      this.callbacks.onError?.(e instanceof Error ? e : new Error(String(e)));
    } finally {
      this.cleanup();
    }
  }

  /**
   * Cancel the primary's frame reader and drop it.
   *
   * Dropping it is the point: `stop()` releases the reader and then `cleanup()`
   * runs from its `finally`, and a reader that is still on the field is
   * cancelled a second time for nothing. It also makes the field's `null`
   * honest — "released" rather than "never had one".
   */
  private async releaseFrameReader(): Promise<void> {
    const reader = this.frameReader;
    if (!reader) return;
    this.frameReader = null;
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel errors: the reader is being let go either way.
    }
  }

  /** The same for one video companion's reader — and the camera behind it. */
  private async releaseCompanionReader(companion: VideoCompanionPipeline): Promise<void> {
    const reader = companion.reader;
    if (!reader) return;
    companion.reader = null;
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel errors: the pipeline is being let go either way.
    }
  }

  /**
   * Stop setting up a take that no longer exists.
   *
   * `initialize()` awaits half a dozen times — the capture `<video>` starting,
   * the AudioContext resuming, `Output.start()`, each codec's `configure()`,
   * each companion — and `dispose()` lands inside one of those awaits for real:
   * `useRecordingController`'s unmount teardown calls `disposeRecorder()`
   * synchronously while `handleStartRecording` is still parked on the
   * `initialize()` it started (ESCSUITE-73). `cleanup()` has then already swept
   * the three registries and cleared them, so everything the *resolving* step
   * goes on to build is built into a recorder nothing will ever tear down
   * again: a second AudioContext with its own analysers and graph, up to four
   * Mediabunny `Output`s holding their encoders and their targets open, up to
   * five codecs each holding an encoder session, and an `ended` listener
   * `trackEndedHandlers` can no longer remove. Setup would then walk into one
   * of the fields `cleanup()` *nulled* — `videoTrack`, `audioContext` — and
   * throw a `TypeError` out of `initialize()`, which the controller's start
   * path reported as `START_FAILED` about a take the user never saw. The level
   * monitor's share of it was smaller and stranger than it looks: `cleanup()`
   * nulls both meters, so a monitor started after it took its no-meter branch
   * and pushed one `{ microphone: 0, system: 0 }` at the store — a re-render of
   * the whole app on behalf of a take that no longer existed.
   *
   * So every await in the setup path is followed by a call to this. It throws
   * rather than returning a flag, which is what keeps the guard to one
   * decision: the two companion builders already have a catch that releases
   * exactly what their half was holding, so the error is thrown *into* those
   * catches and re-raised by them, and `initialize()` swallows it.
   *
   * Most steps have nothing to release. A codec still configuring was
   * registered at construction, so `closeCodecs()` has already closed it
   * (ESCSUITE-66); the `<video>`, the AudioContext and the primary's reader are
   * all fields `cleanup()` reached. `startedOutput` is the one exception: an
   * `Output` whose `start()` resolves *after* the sweep sits at `'started'` and
   * is no longer on `this.outputs`, so nothing else would ever tell Mediabunny
   * the file is over. Cancelled without awaiting, exactly as `cleanup()`
   * cancels the others — there is no longer anything to wait for.
   */
  private abortIfDisposed(startedOutput?: Output): void {
    if (!this.disposed) return;
    if (startedOutput) void this.cancelOutput(startedOutput);
    throw new TakeDisposedDuringSetup();
  }

  /**
   * Close every codec this take constructed that is not closed already.
   *
   * `stop()` flushes and closes them itself on the way to a finished file, so
   * on that path this finds nothing to do. Every other way out of a take —
   * cancelled, a start that failed, a pipeline that gave up — reaches none of
   * those flushes, and each codec left open is a hardware encoder session held
   * until the page goes away. The `state` guard is not optional: `close()` on
   * an already-closed codec throws `InvalidStateError`.
   */
  private closeCodecs(): void {
    for (const codec of this.codecs) {
      if (codec.state !== 'closed') codec.close();
    }
    this.codecs.length = 0;
  }

  /**
   * Get the current recording duration in seconds.
   */
  getDuration(): number {
    // Not `!this.startTime`: `performance.now()` legitimately returns 0 at the
    // page's time origin, where `Date.now()` never could, and a take that
    // started on that reading would otherwise report 0 seconds forever.
    if (!this.hasStarted) return 0;

    let elapsed = performance.now() - this.startTime - this.pausedDuration;

    if (this.isPausedState) {
      elapsed -= performance.now() - this.pauseStartTime;
    }

    return Math.max(0, elapsed / 1000);
  }

  /**
   * Check if recording is active.
   */
  isRecording(): boolean {
    return this.isRecordingActive && !this.isPausedState;
  }

  /**
   * Check if recording is paused.
   */
  isPaused(): boolean {
    return this.isRecordingActive && this.isPausedState;
  }

  /**
   * Wire an analyser onto an audio source and give it the buffer it will read
   * into for the rest of the take.
   */
  private createLevelMeter(context: AudioContext, source: AudioNode): LevelMeter {
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    return { analyser, data: new Uint8Array(analyser.frequencyBinCount) };
  }

  /**
   * Start monitoring audio levels.
   */
  private startAudioLevelMonitoring(): void {
    // A take with no microphone and no system audio has nothing to measure, so
    // there is no loop to run: pushing a hard-coded { 0, 0 } into the store on
    // every animation frame is a re-render of the whole app for a meter that
    // cannot move. Send that value exactly once, though: SourceToggles draws a
    // meter whenever the *toggle* is on, and a toggle can be on with nothing
    // behind it — system audio asked for and refused, a microphone the
    // capability probe never found (ESCSUITE-70). Since ESCSUITE-114 this
    // send is redundant belt-and-braces rather than load-bearing:
    // `useRecordingController` now zeroes the store itself at the end of
    // every take (stop, cancel, or the app going away), so a take with a
    // toggle on and nothing behind it starts already reading zero rather
    // than whatever the take before it last measured. Kept anyway — it costs
    // one store write per take, not per frame, and removing it would only
    // trade a harmless write for a branch that has to prove it is safe to
    // skip.
    if (!this.micMeter && !this.systemMeter) {
      this.callbacks.onAudioLevels?.({ microphone: 0, system: 0 });
      return;
    }

    let lastUpdate = 0;

    const monitor = () => {
      const now = performance.now();
      if (now - lastUpdate >= AUDIO_LEVEL_INTERVAL_MS) {
        lastUpdate = now;
        const levels: AudioLevels = {
          microphone: this.getAudioLevel(this.micMeter),
          system: this.getAudioLevel(this.systemMeter),
        };
        this.callbacks.onAudioLevels?.(levels);
      }
      this.animationFrameId = requestAnimationFrame(monitor);
    };

    monitor();
  }

  /**
   * Get audio level from a meter (0-1). An absent source reads as silence.
   */
  private getAudioLevel(meter: LevelMeter | null): number {
    if (!meter) return 0;

    const { analyser, data } = meter;
    analyser.getByteFrequencyData(data);

    // Calculate RMS
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      sum += data[i] * data[i];
    }
    const rms = Math.sqrt(sum / data.length);

    // Normalize to 0-1 range
    return Math.min(1, rms / 128);
  }

  /**
   * Clean up resources.
   */
  private cleanup(): void {
    // First, and before any await could let setup resume: from here on
    // `abortIfDisposed()` stops an `initialize()` that is still parked on one
    // of its awaits from building the rest of a take nobody will ever tear
    // down (ESCSUITE-73).
    this.disposed = true;
    this.frameReaderActive = false;

    if (this.frameInterval) {
      clearTimeout(this.frameInterval);
      this.frameInterval = null;
    }

    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }

    // Clean up MediaStreamTrackProcessor resources
    void this.releaseFrameReader();
    this.trackProcessor = null;

    // Every codec and every started output, whichever way the take ended. On a
    // normal stop() both of these find their work already done — the encoders
    // are closed and the outputs finalized — and on a cancelled or failed take
    // they are the only thing that releases them.
    this.closeCodecs();
    for (const output of this.outputs) {
      // Exactly the ones still mid-file: 'finalized' and 'canceled' are done
      // with, and an output that never started holds nothing.
      if (output.state === 'started') void this.cancelOutput(output);
    }
    this.outputs.length = 0;

    for (const capture of this.captures) capture.close();
    this.captures.length = 0;

    // A source node is released only when the AudioContext closes, which is
    // late for the mix's taps and never for a companion's — its pipeline is
    // gone long before the take is.
    for (const node of this.sourceNodes) node.disconnect();
    this.sourceNodes.length = 0;

    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }

    // The element the take built goes; a preview it borrowed stays playing.
    if (this.frameCaptureVideo) {
      releaseFrameCaptureVideo(this.frameCaptureVideo);
      this.frameCaptureVideo = null;
    }
    this.videoElement = null;

    // Remove track ended event listeners
    for (const [track, handler] of this.trackEndedHandlers) {
      track.removeEventListener('ended', handler);
    }
    this.trackEndedHandlers.clear();

    for (const companion of this.companions) {
      // An audio companion's capture was closed with the rest, above.
      if (companion.kind === 'video') void this.releaseCompanionReader(companion);
      companion.encoder = null;
      companion.output = null;
      companion.target = null;
      companion.packetSource = null;
    }
    this.companions.length = 0;

    this.videoEncoder = null;
    this.audioEncoder = null;
    this.output = null;
    this.target = null;
    this.videoSource = null;
    this.audioSource = null;
    this.canvas = null;
    this.ctx = null;
    this.regionCanvas = null;
    this.region = null;
    this.micMeter = null;
    this.systemMeter = null;
    this.videoTrack = null;
    this.mixedAudioStream = null;
  }

  /**
   * Dispose of the recorder and all streams.
   */
  dispose(): void {
    if (this.isRecordingActive) {
      this.isRecordingActive = false;
      this.frameReaderActive = false;
      for (const companion of this.companions) {
        if (companion.kind === 'video') companion.readerActive = false;
      }
      if (this.frameInterval) {
        clearTimeout(this.frameInterval);
      }
    }
    this.cleanup();
  }
}
