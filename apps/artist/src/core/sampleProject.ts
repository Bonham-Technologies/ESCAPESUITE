// The built-in sample project (ESCSUITE-611): a short clip made in the page, so
// someone with no recording to hand can try the timeline, captions, Redact and
// export in a minute.
//
// Nothing is downloaded and nothing is embedded: every frame is drawn on a
// canvas here. Where the browser can encode WebM (WebCodecs `VideoEncoder`, VP9
// or VP8 — the same probe and the same muxer the WebM export uses), the frames
// become a five-second WebM clip. Where it cannot (Linux WebKit, say), the
// first frame becomes a PNG still instead, which the timeline takes as an image
// clip of the same length. Either way the file is imported exactly like one the
// user dropped (`processMediaFile`), and `store/sampleProject.ts` places it with
// its caption, its Redact box and its marker in one undo step.
//
// The frame has a made-up account number in a yellow card; the Redact box the
// store places covers that card, so the sample shows what Redact is for. The
// card's place in the frame (`SAMPLE_SECRET`) and the box's (`SAMPLE_REDACT`)
// are both here so the two cannot drift apart.

import { BufferTarget, EncodedPacket, EncodedVideoPacketSource, Output, WebMOutputFormat } from 'mediabunny';
import {
  findSupportedVideoConfig,
  hasWebMEncodeGlobals,
  waitForEncoderBackpressure,
  webMVideoCodecConfigs,
} from './exportTypes';
import { createWebMVideoLabeller } from './vpxColorLabel';
import { isFirefoxEngine } from './workerDecodeEngine';

/** The sample's picture size: 16:9, so it fills the default 1920x1080 canvas at exactly 2x. */
export const SAMPLE_WIDTH = 960;
export const SAMPLE_HEIGHT = 540;
/** How long the sample clip runs, in seconds. The image fallback is placed at this length too. */
export const SAMPLE_SECONDS = 5;
/** The sample clip's frame rate. */
export const SAMPLE_FPS = 30;
/** A key frame every second, so seeking anywhere in the sample is quick. */
const KEY_FRAME_INTERVAL = SAMPLE_FPS;
/** Small, because the picture is flat colour and text. */
const SAMPLE_BITRATE = 1_500_000;
/** Frames queued in the encoder before the loop waits for it. */
const ENCODE_QUEUE_LIMIT = 4;
/** How long the loop waits for an encoder that has stopped taking frames before giving up on the clip. */
const ENCODER_STALL_MS = 10_000;

/** What the library calls the two forms of the sample. */
export const SAMPLE_VIDEO_NAME = 'Sample clip.webm';
export const SAMPLE_STILL_NAME = 'Sample picture.png';

/** A box in the sample's own frame: centre and size, each a fraction of the frame (the shape overlay's convention). */
export interface SampleBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The yellow card with the made-up account number. */
export const SAMPLE_SECRET: SampleBox = { x: 0.7, y: 0.42, width: 0.38, height: 0.14 };

/** The Redact box: the card with a margin all round, so a codec's soft edge cannot show it. */
export const SAMPLE_REDACT: SampleBox = { x: 0.7, y: 0.42, width: 0.44, height: 0.22 };

/** The sample's one caption, seconds from the clip's start. */
export const SAMPLE_CAPTION = {
  start: 0.5,
  end: 4.5,
  text: 'This is a caption. Select it on the timeline to change the words.',
} as const;

/** The sample's one marker. */
export const SAMPLE_MARKER = { time: 2.5, label: 'Sample marker' } as const;

/** What the project is called once the sample is in it, unless the user named it already. */
export const SAMPLE_PROJECT_NAME = 'Sample project';

/** Everything `drawSampleFrame` calls: the 2D context's drawing surface, nothing more. */
type SampleContext = Pick<
  CanvasRenderingContext2D,
  'fillStyle' | 'font' | 'textAlign' | 'textBaseline' | 'fillRect' | 'fillText' | 'beginPath' | 'arc' | 'fill'
>;

/** `t` seconds as the sample's on-screen clock shows it, `0:02.5`. */
export function sampleClockText(t: number): string {
  return `0:${t.toFixed(1).padStart(4, '0')}`;
}

/** A sample box in the frame's pixels: left, top, width, height. */
function boxPixels(box: SampleBox): [number, number, number, number] {
  const width = box.width * SAMPLE_WIDTH;
  const height = box.height * SAMPLE_HEIGHT;
  return [box.x * SAMPLE_WIDTH - width / 2, box.y * SAMPLE_HEIGHT - height / 2, width, height];
}

/**
 * Draw the sample's frame at `t` seconds: a title, a running clock, a dot that
 * crosses the frame once over the clip, and the card the Redact box covers.
 * The bottom fifth is left plain for the caption.
 */
export function drawSampleFrame(ctx: SampleContext, t: number): void {
  ctx.fillStyle = '#14213d';
  ctx.fillRect(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 48px system-ui, sans-serif';
  ctx.fillText('ESCAPE Suite sample', 60, 100);
  ctx.fillStyle = '#b8c4d9';
  ctx.font = '24px system-ui, sans-serif';
  ctx.fillText('Made in this browser. Nothing was downloaded.', 60, 144);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = '32px ui-monospace, monospace';
  ctx.fillText(sampleClockText(t), SAMPLE_WIDTH - 60, 100);

  // The card, and the made-up number on it.
  const [left, top, width, height] = boxPixels(SAMPLE_SECRET);
  ctx.fillStyle = '#f4d35e';
  ctx.fillRect(left, top, width, height);
  ctx.fillStyle = '#14213d';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 26px ui-monospace, monospace';
  ctx.fillText('Account 1234 5678 9012', left + width / 2, top + height / 2);

  // The track and the dot that runs along it, once over the clip.
  const trackY = 0.68 * SAMPLE_HEIGHT;
  ctx.fillStyle = '#33415c';
  ctx.fillRect(60, trackY - 3, SAMPLE_WIDTH - 120, 6);
  const progress = Math.min(1, Math.max(0, t / SAMPLE_SECONDS));
  ctx.fillStyle = '#4cc9f0';
  ctx.beginPath();
  ctx.arc(60 + progress * (SAMPLE_WIDTH - 120), trackY, 18, 0, Math.PI * 2);
  ctx.fill();
}

/** A canvas the sample's size, with its 2D context. */
function sampleCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_WIDTH;
  canvas.height = SAMPLE_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser could not draw the sample.');
  return { canvas, ctx };
}

/**
 * `promise`, or a rejection with `message` once `ENCODER_STALL_MS` passes
 * first: an encoder whose `flush()`, or a muxer whose write or `finalize()`,
 * never settles would otherwise leave the offer busy for good, with no still
 * to fall back to.
 */
function withinStallLimit<T>(promise: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stalled = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ENCODER_STALL_MS);
  });
  return Promise.race([promise, stalled]).finally(() => clearTimeout(timer));
}

/**
 * The sample as a WebM clip, or `null` where this browser has no VP9 or VP8
 * encoder. Throws if encoding starts and then fails; `createSampleMedia` falls
 * back to the still then.
 */
export async function encodeSampleVideo(): Promise<File | null> {
  if (!hasWebMEncodeGlobals()) return null;
  const found = await findSupportedVideoConfig(
    webMVideoCodecConfigs(SAMPLE_WIDTH, SAMPLE_HEIGHT, SAMPLE_BITRATE, SAMPLE_FPS)
  );
  if (!found) return null;
  const codec = found.candidate.codec === 'vp8' ? 'vp8' : 'vp9';

  const { canvas, ctx } = sampleCanvas();
  const target = new BufferTarget();
  const output = new Output({ format: new WebMOutputFormat(), target });
  const source = new EncodedVideoPacketSource(codec);
  output.addVideoTrack(source, { frameRate: SAMPLE_FPS });
  await output.start();

  // The same colour labelling the WebM export gives its packets.
  const label = createWebMVideoLabeller(codec, isFirefoxEngine(globalThis.navigator));
  let failure: Error | null = null;
  // Packets reach the muxer in the order the encoder handed them over, and a
  // write that fails becomes the encode's failure rather than a rejection
  // nobody awaits.
  let muxed: Promise<void> = Promise.resolve();
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const labelled = label(EncodedPacket.fromEncodedChunk(chunk), meta);
      muxed = muxed
        .then(() => source.add(labelled.packet, labelled.meta))
        .catch((error: unknown) => {
          failure ??= error instanceof Error ? error : new Error(String(error));
        });
    },
    error: (error) => {
      failure ??= error;
    },
  });

  try {
    encoder.configure(found.config);
    const frames = SAMPLE_SECONDS * SAMPLE_FPS;
    const frameDuration = 1_000_000 / SAMPLE_FPS;
    for (let i = 0; i < frames; i++) {
      // Ends on the encoder's own event, not a timer: a hidden tab's timers run
      // about once a second, which made the sample take 14 s instead of under
      // one (ESCSUITE-725).
      await waitForEncoderBackpressure({
        encoder,
        threshold: ENCODE_QUEUE_LIMIT,
        getError: () => failure,
        log: () => {},
        exportLog: [],
        frameIndex: i,
        totalFrames: frames,
        timeoutMs: ENCODER_STALL_MS,
      });
      if (failure) throw failure;
      drawSampleFrame(ctx, i / SAMPLE_FPS);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * frameDuration), duration: Math.round(frameDuration) });
      try {
        encoder.encode(frame, { keyFrame: i % KEY_FRAME_INTERVAL === 0 });
      } finally {
        frame.close();
      }
    }
    await withinStallLimit(encoder.flush(), 'The video encoder did not finish the clip.');
    // The muxer gets the same limit (ESCSUITE-618): a write or a finalize that
    // never settles would leave the offer on "Making the sample…" for good.
    await withinStallLimit(muxed, 'The sample clip was not written.');
    if (failure) throw failure;
    await withinStallLimit(output.finalize(), 'The sample clip was not finished.');
  } catch (error) {
    // The encoder first, so no packet it still holds lands on a cancelled muxer.
    if (encoder.state !== 'closed') encoder.close();
    // Only a started muxer is cancelled: a finalize that failed has cancelled
    // itself, and mediabunny's cancel of one still finalizing waits for that
    // finalize, which may be the very promise that never settles. The cancel
    // is bounded too, for a write that holds the muxer.
    if (output.state === 'started') {
      await withinStallLimit(output.cancel(), 'The sample clip could not be cancelled.').catch(() => undefined);
    }
    throw error;
  }
  encoder.close();

  if (!target.buffer) throw new Error('The sample clip came out empty.');
  return new File([target.buffer], SAMPLE_VIDEO_NAME, { type: 'video/webm' });
}

/** The sample's first frame as a PNG still. */
export async function renderSampleStill(): Promise<File> {
  const { canvas, ctx } = sampleCanvas();
  drawSampleFrame(ctx, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('This browser could not draw the sample.');
  return new File([blob], SAMPLE_STILL_NAME, { type: 'image/png' });
}

/**
 * The sample's media file: the WebM clip where this browser can encode one,
 * the PNG still where it cannot or where encoding failed part way.
 */
export async function createSampleMedia(): Promise<File> {
  try {
    const video = await encodeSampleVideo();
    if (video) return video;
  } catch (error) {
    console.warn('Could not encode the sample clip; using a still picture instead:', error);
  }
  return renderSampleStill();
}
