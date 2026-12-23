// Export Frame (ESCSUITE-568): the frame under the playhead as a PNG.
//
// A still for a bug report or a written procedure, at the project's own
// resolution rather than the preview's size. It is drawn by the export
// renderer, not read off the preview: `core/elementFrames.ts`'s media load and
// frame composer, the pipeline the WebM and GIF exporters draw every frame
// with, so the still is the frame an export would hold at that time — every
// visible track's clips, overlays and captions, and nothing from a hidden
// track. The raster is opaque (`alpha: false`), like every exported frame.
import type { Clip, SourceVideo, Track } from '../store/types';
import type { MediaDrawOptions } from './exportTypes';
import { VIDEO_EXPORT_FRAME_RATE, calculateTimelineDuration, getBaseDimensions } from './exportTypes';
import {
  createElementSourceRelease,
  createFrameComposer,
  loadElementSources,
  rewindElementSources,
} from './elementFrames';
import type { SaveFileType } from './saveFile';

/** The save picker's one type for a frame. */
export const PNG_FILE_TYPE: SaveFileType = {
  description: 'PNG image',
  accept: { 'image/png': ['.png'] },
};

/** What a frame is drawn from: the timeline, its media and the playhead. */
export interface FrameRequest {
  clips: Clip[];
  tracks: Track[];
  sourceVideos: SourceVideo[];
  /** The playhead, in timeline seconds. */
  time: number;
  /** The project's resolution: the PNG's size, pixel for pixel. */
  projectResolution?: { width: number; height: number };
}

/**
 * The still's size: the project's resolution exactly. A PNG has no even-size
 * rule, so an odd dimension is kept rather than rounded up the way the video
 * encoders need. A project with no resolution (none the editor makes) falls
 * back to the bottom media clip's source, as an export does.
 */
export function frameSize(
  clips: Clip[],
  tracks: Track[],
  sourceVideos: SourceVideo[],
  projectResolution?: { width: number; height: number }
): { width: number; height: number } {
  if (projectResolution && projectResolution.width > 0 && projectResolution.height > 0) {
    return { width: Math.round(projectResolution.width), height: Math.round(projectResolution.height) };
  }
  return getBaseDimensions(clips, tracks, sourceVideos);
}

/**
 * The time the export draws the frame that holds `time`: an export draws frame
 * `i` at `i / VIDEO_EXPORT_FRAME_RATE` and shows it until the next, so the
 * still is drawn at the start of the frame the playhead falls in, with the
 * export's own arithmetic. It stops at the export's last frame, so a playhead
 * parked at the very end of the timeline gives that frame rather than black.
 * A time a hair under a frame's start (float error) counts as that frame.
 */
export function exportFrameTime(time: number, clips: Clip[]): number {
  const rate = VIDEO_EXPORT_FRAME_RATE;
  const lastFrame = Math.max(0, Math.ceil(calculateTimelineDuration(clips) * rate) - 1);
  const safeTime = Number.isFinite(time) && time > 0 ? time : 0;
  return Math.min(Math.floor(safeTime * rate + 1e-6), lastFrame) / rate;
}

/** Encode a canvas as PNG, refusing in words when the browser hands back nothing. */
function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('the browser could not encode the frame as a PNG'));
    }, 'image/png');
  });
}

/**
 * Draw the export frame that holds `time` ({@link exportFrameTime}) with the
 * export renderer and encode it as a PNG of the project's resolution.
 *
 * A clip whose source has no stored bytes refuses by name, as an export does
 * (ESCSUITE-330). The media elements are freed whatever happens.
 */
export async function renderFramePng({
  clips,
  tracks,
  sourceVideos,
  time,
  projectResolution,
}: FrameRequest): Promise<Blob> {
  if (clips.length === 0) throw new Error('there is nothing on the timeline');

  const size = frameSize(clips, tracks, sourceVideos, projectResolution);
  if (!Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width < 1 || size.height < 1) {
    throw new Error(`cannot draw a frame of ${size.width}x${size.height}`);
  }

  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('the browser could not create a canvas to draw the frame on');

  const sourceMap = new Map(sourceVideos.map((v) => [v.id, v]));
  const frameTime = exportFrameTime(time, clips);
  const sources = await loadElementSources(clips, sourceMap, [], {
    tracks, start: frameTime, frameRate: VIDEO_EXPORT_FRAME_RATE, totalFrames: 1,
  });
  const release = createElementSourceRelease(sources);
  try {
    // The project's own size is both the space the draws are in and the
    // raster they land on, so nothing is scaled: filterScale is 1.
    const drawOptions: MediaDrawOptions = { filterScale: 1 };
    const composeFrame = createFrameComposer({
      ctx,
      canvas,
      clips,
      tracks,
      sources,
      playbackState: rewindElementSources(sources),
      projectSize: size,
      outputSize: size,
      drawOptions,
      // The export's own rate: it sets how close a seek has to land.
      frameRate: VIDEO_EXPORT_FRAME_RATE,
    });
    await composeFrame(frameTime);
  } finally {
    release();
  }
  return canvasToPng(canvas);
}

/**
 * The PNG's file name: the project's name and the playhead,
 * `<project>-frame-1m05.250s.png`. No colons, which Windows refuses.
 */
export function frameFileName(projectName: string, time: number): string {
  const safeTime = Number.isFinite(time) && time > 0 ? time : 0;
  const totalMs = Math.round(safeTime * 1000);
  const minutes = Math.floor(totalMs / 60000);
  const seconds = ((totalMs % 60000) / 1000).toFixed(3).padStart(6, '0');
  const base = projectName.trim() || 'frame';
  return `${base}-frame-${minutes}m${seconds}s.png`;
}

/** `ClipboardItem` with the static `supports`, which not every DOM lib declares. */
interface ClipboardItemStatic {
  new (items: Record<string, Blob | Promise<Blob>>): ClipboardItem;
  supports?: (type: string) => boolean;
}

/**
 * Whether this browser can put a PNG on the clipboard: it has
 * `navigator.clipboard.write` and `ClipboardItem`, and (where it can say)
 * `ClipboardItem.supports('image/png')`. Copy Frame is offered only then.
 */
export function canCopyPng(): boolean {
  const Item = (globalThis as { ClipboardItem?: ClipboardItemStatic }).ClipboardItem;
  if (typeof Item !== 'function') return false;
  if (typeof navigator === 'undefined' || typeof navigator.clipboard?.write !== 'function') return false;
  return typeof Item.supports === 'function' ? Item.supports('image/png') : true;
}

/**
 * Put a PNG on the clipboard. The item is handed the promise rather than the
 * finished blob, so `write` is called inside the click: Safari refuses a write
 * that starts after an `await`, and drawing the frame takes a moment.
 */
export function copyPngToClipboard(png: Promise<Blob>): Promise<void> {
  const Item = (globalThis as unknown as { ClipboardItem: ClipboardItemStatic }).ClipboardItem;
  return navigator.clipboard.write([new Item({ 'image/png': png })]);
}
