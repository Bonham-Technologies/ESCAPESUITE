// Canvas-based compositor for Picture-in-Picture mode
// Combines screen capture with webcam overlay

import { CAPTURE_FRAME_RATE } from './captureFrameRate';
import { drawRegion, RegionGuard, type TakeCrop } from './captureRegion';
import { startHiddenTabTicker, type HiddenTabTicker } from './hiddenTabTicker';
import {
  COMPOSITOR_MAX_WIDTH,
  DEFAULT_OVERLAY_PADDING,
  drawOverlay,
  OVERLAY_BORDER_WIDTH,
  OVERLAY_CORNER_RADIUS,
  type OverlayGeometry,
} from './overlayGeometry';

/**
 * How the compositor is configured — which is, exactly, where the webcam
 * overlay goes. The geometry and the function that draws it live in
 * `overlayGeometry.ts`, shared with the offline composite in
 * `core/converter.ts` so the two cannot draw the camera in different places;
 * this alias keeps the name every caller here already uses.
 */
export type CompositorConfig = OverlayGeometry;

export class Compositor {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private screenVideo: HTMLVideoElement | null = null;
  private webcamVideo: HTMLVideoElement | null = null;
  private animationFrameId: number | null = null;
  private config: CompositorConfig;
  private outputStream: MediaStream | null = null;
  private targetFrameRate: number = CAPTURE_FRAME_RATE;
  /** `performance.now()` at which the next composited frame is due. */
  private nextFrameDue: number = 0;
  /**
   * How early a tick may run a frame that is due on the next tick.
   *
   * `1000 / 30` is bit-for-bit `2 * (1000 / 60)`, so without a tolerance two
   * 60 Hz animation frames clear a 30 fps deadline with *zero* margin and any
   * dispatch jitter below the ideal pushes the draw out to a third frame
   * (50 ms instead of 33 ms). 4 ms absorbs that jitter and stays well under one
   * 60 Hz tick, so two consecutive *evenly spaced* ticks still cannot both draw
   * — under non-uniform jitter two adjacent ticks occasionally can, which is a
   * cadence wobble and not a rate breach: the deadline advances a full interval
   * per draw, so the mean rate can never exceed the target whatever the
   * spacing. Both ends of the 4 are red in `compositor.test.ts`; see
   * `apps/craft/CLAUDE.md`, "The PiP frame gate".
   */
  private static readonly FRAME_TOLERANCE_MS = 4;
  /** The part of the screen drawn, or null for all of it (ESCSUITE-566). */
  private readonly screenRect: TakeCrop | null;
  /** The guard the screen is read through, for a region: made with the screen stream. */
  private region: RegionGuard | null = null;
  /** Told once when the region is lost (ESCSUITE-571): see `setRegionLostHandler`. */
  private regionLostHandler: (() => void) | null = null;
  /**
   * The canvas is recorded (`start()`, not `startPreviewOnly()`), so it keeps
   * being drawn while the tab is hidden (ESCSUITE-566).
   */
  private drawsWhileHidden = false;
  /** What draws in place of animation frames while the tab is hidden. */
  private hiddenTicker: HiddenTabTicker | null = null;

  constructor(
    width: number,
    height: number,
    config: Partial<Omit<CompositorConfig, 'borderWidth' | 'cornerRadius'>> = {},
    /**
     * The part of the screen to draw (ESCSUITE-566), in the screen's own
     * pixels; the canvas is then the region's size, and the overlay is
     * placed inside it. Omitted, the whole screen is drawn, as before.
     */
    screenRect: TakeCrop | null = null,
    /**
     * The widest the canvas may be. Only a screen-only region take that
     * MediaRecorder records passes `Infinity` (ESCSUITE-566): with no overlay
     * there is no draw cost to save, and the file must be the region's size.
     */
    maxWidth: number = COMPOSITOR_MAX_WIDTH
  ) {
    this.screenRect = screenRect;
    this.canvas = document.createElement('canvas');
    // Cap compositor resolution to 720p — reduces draw cost by ~55% vs 1080p
    // MediaRecorder re-encodes anyway so full resolution isn't needed here
    const maxDim = maxWidth;
    if (width > maxDim) {
      const scale = maxDim / width;
      this.canvas.width = maxDim;
      // A region's frame stays even-sized for the encoder (ESCSUITE-566).
      this.canvas.height = screenRect
        ? Math.max(2, Math.round((height * scale) / 2) * 2)
        : Math.round(height * scale);
    } else {
      this.canvas.width = width;
      this.canvas.height = height;
    }

    // Opaque (ESCSUITE-507): every frame starts with a black fill, so an alpha
    // channel carries nothing, but Chromium's MediaRecorder encodes one as a VP9
    // alpha layer, and Firefox converts every frame of an alpha VP9 file as
    // limited-range BT.601, whatever the file says (up to 35/255 off).
    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Failed to get 2D context');
    }
    this.ctx = ctx;

    this.config = {
      webcamPosition: config.webcamPosition || 'bottom-right',
      webcamSize: config.webcamSize || 0.2,
      webcamShape: config.webcamShape || 'circle',
      // ?? not || — a zero padding is a real choice (overlay flush against the
      // canvas edge), whereas a zero webcam size is nonsense input.
      padding: config.padding ?? DEFAULT_OVERLAY_PADDING,
      // Unscaled, and not a caller's choice at all — see the constructor's
      // parameter type (ESCSUITE-144): this canvas is capped at
      // COMPOSITOR_MAX_WIDTH just above, so `scaleToFrame` would be the
      // identity here anyway, and the live preview draws the border and the
      // corner exactly as it always has.
      borderWidth: OVERLAY_BORDER_WIDTH,
      cornerRadius: OVERLAY_CORNER_RADIUS,
    };
  }

  /**
   * Set the screen capture stream.
   */
  setScreenStream(stream: MediaStream): void {
    if (this.screenVideo) {
      this.screenVideo.srcObject = null;
      this.screenVideo.remove();
    }

    // A region is read only through its guard, held to this stream's track
    // and surface (ESCSUITE-566).
    this.region = this.screenRect
      ? new RegionGuard(this.screenRect, stream, () => this.regionLostHandler?.())
      : null;
    this.screenVideo = document.createElement('video');
    this.screenVideo.srcObject = stream;
    this.screenVideo.muted = true;
    // IMPORTANT: Attach to DOM to force browser to decode frames
    // Browsers optimize away frame decoding for non-visible elements
    this.screenVideo.style.cssText = 'position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;pointer-events:none;';
    document.body.appendChild(this.screenVideo);
    this.screenVideo.play();
  }

  /**
   * What to call, once, when the region is lost: the first frame of another
   * size or shared surface, from which the region is drawn black for the rest
   * of the take (ESCSUITE-571, see `RegionGuard`). Null to call nothing.
   */
  setRegionLostHandler(handler: (() => void) | null): void {
    this.regionLostHandler = handler;
  }

  /**
   * Set the webcam stream.
   */
  setWebcamStream(stream: MediaStream | null): void {
    if (this.webcamVideo) {
      this.webcamVideo.srcObject = null;
      this.webcamVideo.remove();
      this.webcamVideo = null;
    }

    if (stream) {
      this.webcamVideo = document.createElement('video');
      this.webcamVideo.srcObject = stream;
      this.webcamVideo.muted = true;
      // IMPORTANT: Attach to DOM to force browser to decode frames
      this.webcamVideo.style.cssText = 'position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;pointer-events:none;';
      document.body.appendChild(this.webcamVideo);
      this.webcamVideo.play();
    }
  }

  /**
   * Start compositing and return the output stream.
   */
  start(frameRate: number = CAPTURE_FRAME_RATE): MediaStream {
    this.drawsWhileHidden = true;
    this.beginRender(frameRate);
    this.outputStream = this.canvas.captureStream(frameRate);
    return this.outputStream;
  }

  /**
   * Start compositing for the preview alone — no `captureStream`.
   *
   * A separate-tracks take (ESCSUITE-14) records the raw screen and webcam
   * tracks, and the preview is already the canvas itself (`useMediaStreams`
   * appends it to the preview container). Capturing a stream nothing records
   * would sample the canvas 30 times a second for no reader.
   */
  startPreviewOnly(frameRate: number = CAPTURE_FRAME_RATE): void {
    this.drawsWhileHidden = false;
    this.beginRender(frameRate);
  }

  /** The draw loop both entry points share. */
  private beginRender(frameRate: number): void {
    // A start() on a running compositor replaces its loop. Without this the
    // new chain's handle overwrote the old one's, so stop() cancelled only the
    // newer chain and the first kept drawing until the page went away
    // (ESCSUITE-58). Nothing calls start() twice today; this is the contract.
    // Only the loop is replaced — a second start() still leaves any earlier
    // captureStream() unstopped, same as before ESCSUITE-137, because nothing
    // calls start() twice today and so nothing depends on that case.
    this.cancelLoop();
    this.targetFrameRate = frameRate;
    // 0 is always in the past, so the first render draws immediately.
    this.nextFrameDue = 0;
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    if (this.drawsWhileHidden) document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.schedule();
  }

  /**
   * Draw on animation frames, or — for a recorded canvas in a hidden tab,
   * where animation frames stop — on the hidden-tab ticker (ESCSUITE-566).
   * Without it a region take on MediaRecorder, or a composited picture-in-
   * picture take, would record a frozen picture for as long as the CRAFT tab
   * is hidden, where a take with neither keeps recording.
   */
  private schedule(): void {
    if (this.drawsWhileHidden && document.hidden) {
      if (this.animationFrameId !== null) {
        cancelAnimationFrame(this.animationFrameId);
        this.animationFrameId = null;
      }
      this.hiddenTicker ??= startHiddenTabTicker(1000 / this.targetFrameRate, this.tick);
    } else {
      this.hiddenTicker?.stop();
      this.hiddenTicker = null;
      if (this.animationFrameId === null) this.render();
    }
  }

  // Listened to only between a recorded start and `stop()`.
  private onVisibilityChange = (): void => {
    this.schedule();
  };

  /** End whichever loop is running: animation frames or the hidden-tab ticker. */
  private cancelLoop(): void {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    this.hiddenTicker?.stop();
    this.hiddenTicker = null;
  }

  /**
   * Stop compositing.
   *
   * Also stops the output stream's own tracks (ESCSUITE-137): `start()`
   * mints a `canvas.captureStream()` and hands it out for recording, but
   * nothing downstream ever called `.stop()` on it — the raw screen/webcam/
   * mic streams get released, the compositor is disposed, and the canvas
   * capture track was left `live` for the life of the page, keeping its
   * (up to 1280-wide) canvas reachable too. One per composited PiP take.
   */
  stop(): void {
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.cancelLoop();

    if (this.screenVideo) {
      this.screenVideo.srcObject = null;
      this.screenVideo.remove(); // Remove from DOM
      this.screenVideo = null;
    }

    if (this.webcamVideo) {
      this.webcamVideo.srcObject = null;
      this.webcamVideo.remove(); // Remove from DOM
      this.webcamVideo = null;
    }

    this.outputStream?.getTracks().forEach((track) => track.stop());
    this.outputStream = null;
  }

  /**
   * Get the canvas element for preview.
   */
  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  /**
   * Get the output stream created by start().
   * Returns null if the compositor hasn't been started yet.
   */
  getOutputStream(): MediaStream | null {
    return this.outputStream;
  }

  /**
   * Render loop — throttled to target frame rate to save CPU.
   * No need to draw at 60fps when captureStream only captures at 30fps.
   *
   * The gate is a deadline with a tolerance, not an elapsed-time comparison
   * against the last draw. See FRAME_TOLERANCE_MS for why the elapsed-time
   * form held ~23 fps against a 30 fps target (ESCSUITE-54).
   */
  private render = (): void => {
    this.animationFrameId = requestAnimationFrame(this.render);
    this.tick();
  };

  /** One beat of the loop: draw a frame if one is due. */
  private tick = (): void => {
    const now = performance.now();
    if (now < this.nextFrameDue - Compositor.FRAME_TOLERANCE_MS) return;

    const frameInterval = 1000 / this.targetFrameRate;
    // Advance on the schedule, not from `now`, so jitter does not accumulate.
    // But a stall longer than a frame — a hidden tab, a GC pause — resyncs to
    // now rather than drawing a burst to pay back frames nobody will see.
    this.nextFrameDue =
      now - this.nextFrameDue > frameInterval ? now + frameInterval : this.nextFrameDue + frameInterval;

    this.drawFrame();
  };

  /**
   * Draw a single frame to the canvas.
   */
  private drawFrame(): void {
    const { width, height } = this.canvas;

    // Clear canvas
    this.ctx.fillStyle = '#000';
    this.ctx.fillRect(0, 0, width, height);

    // Draw screen capture
    if (this.screenVideo && this.screenVideo.readyState >= 2) {
      const region = this.region;
      if (region) {
        // Only the region reaches the canvas: nothing outside it is ever
        // drawn, so nothing outside it can be captured (ESCSUITE-566). From
        // the first frame of another size or shared surface on, the region
        // is black (see `RegionGuard`).
        drawRegion(this.ctx, this.screenVideo, this.screenVideo.videoWidth, this.screenVideo.videoHeight, region, width, height);
      } else {
        this.ctx.drawImage(this.screenVideo, 0, 0, width, height);
      }
    }

    // Draw webcam overlay — through the geometry `convertToMP4` also draws
    // through, so the offline composite of a separate-tracks take puts the
    // camera exactly where the preview had it.
    if (this.webcamVideo && this.webcamVideo.readyState >= 2) {
      drawOverlay(this.ctx, this.webcamVideo, this.canvas, this.config);
    }
  }

  /**
   * Dispose of all resources.
   */
  dispose(): void {
    this.stop();
  }
}
