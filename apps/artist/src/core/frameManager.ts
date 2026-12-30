// Frame manager for WebCodecs-based export
// Handles frame fetching and cleanup via FrameSource abstraction

import type { DrawableMediaSource } from './exportTypes';
import {
  FrameSourceFactory,
  type FallbackCallback,
  type IFrameSource,
} from './frameSource';
import { SourceNotSeekableError } from './seekWedge';
import { ExportAbortedError, SourceUnreadableError } from './exportTypes';

/**
 * Frame manager for WebCodecs-based export
 * Handles frame fetching and cleanup
 */
export interface FrameManager {
  factory: FrameSourceFactory;
  sources: Map<string, IFrameSource>;
  // A Set, not a Map keyed by `${sourceId}:${timestamp}` (ESCSUITE-123): that
  // key is not unique — two clips can request the same source at the
  // same time, and the decode worker hands back a
  // distinct `frame.clone()` each time. A Map silently drops the first,
  // leaking it; nothing reads currentFrames by key, so a Set costs nothing.
  currentFrames: Set<VideoFrame>;
  useWebCodecs: boolean;
}

/**
 * Create a frame manager for WebCodecs-based export
 *
 * `signal`, when given, lets a cancelled export interrupt the decode worker's
 * startup wait instead of sitting through its full timeout (ESCSUITE-29
 * Mechanism 2) — forwarded to FrameSourceFactory.initialize().
 */
export async function createFrameManager(useWebCodecs: boolean, signal?: AbortSignal): Promise<FrameManager> {
  const factory = new FrameSourceFactory(useWebCodecs);
  await factory.initialize(signal);

  return {
    factory,
    sources: new Map(),
    currentFrames: new Set(),
    useWebCodecs: factory.isWebCodecsEnabled(),
  };
}

/**
 * Load a video source into the frame manager.
 *
 * `onFallback` is told when a source decodes on the HTMLVideoElement path while
 * the decode worker is running: an MP4 refused on load or given up on
 * mid-export, or a source that is not an MP4 at all (ESCSUITE-261).
 */
export async function loadFrameSource(
  manager: FrameManager,
  sourceId: string,
  blob: Blob,
  mimeType: string,
  onFallback?: FallbackCallback,
  frameRate?: number,
  sourceName?: string
): Promise<IFrameSource> {
  const source = await manager.factory.createSource(
    sourceId,
    blob,
    mimeType,
    undefined,
    onFallback,
    frameRate,
    sourceName
  );
  manager.sources.set(sourceId, source);
  return source;
}

/**
 * Get a frame from a source at the specified timestamp
 * Returns the frame without auto-cleanup - caller must manage frame lifecycle
 *
 * `slot` is which live clip of this source the frame is for, this export frame
 * (`core/elementSlots.ts`): on the `<video>` path each slot has its own
 * element, so two clips of one source in one frame each hold their own frame
 * until the draw (ESCSUITE-313).
 */
export async function getFrameAtTime(
  manager: FrameManager,
  sourceId: string,
  timestamp: number,
  slot = 0
): Promise<DrawableMediaSource | null> {
  const source = manager.sources.get(sourceId);
  if (!source) return null;

  try {
    const frame = await source.getFrame(timestamp, slot);

    // Track VideoFrame objects for cleanup at end of frame iteration. Add
    // rather than key-and-overwrite: the same (sourceId, timestamp) can be
    // fetched for two clips in a single export frame, and each fetch is
    // a distinct decoded frame that owns its own close().
    if (frame instanceof VideoFrame) {
      manager.currentFrames.add(frame);
    }

    return frame;
  } catch (error) {
    // A source whose seeks never complete is not a frame to skip: skipping it
    // every frame is how a WebM exported black on Firefox (ESCSUITE-305). Nor
    // is the export's own Cancel arriving through the decode worker
    // (ESCSUITE-314): a skipped frame would still be drawn and encoded. Nor is
    // a picture no decoder is left to supply (ESCSUITE-719).
    if (
      error instanceof SourceNotSeekableError ||
      error instanceof SourceUnreadableError ||
      error instanceof ExportAbortedError
    ) throw error;
    console.warn(`Failed to get frame for ${sourceId} at ${timestamp}:`, error);
    return null;
  }
}

/**
 * Clean up all frames fetched during current iteration
 * Call this after drawing and encoding each frame
 */
export function cleanupIterationFrames(manager: FrameManager): void {
  for (const frame of manager.currentFrames.values()) {
    try {
      frame.close();
    } catch {
      // Frame may already be closed
    }
  }
  manager.currentFrames.clear();
}

/**
 * Clean up all frames from the frame manager
 */
function cleanupCurrentFrames(manager: FrameManager): void {
  for (const frame of manager.currentFrames.values()) {
    try {
      frame.close();
    } catch {
      // Frame may already be closed
    }
  }
  manager.currentFrames.clear();
}

/**
 * Dispose of all sources and clean up the frame manager
 */
export async function disposeFrameManager(manager: FrameManager): Promise<void> {
  cleanupCurrentFrames(manager);

  // One source failing to let go must not keep the rest, or the worker, alive
  // (ESCSUITE-254).
  for (const [sourceId, source] of manager.sources) {
    try {
      await source.dispose();
    } catch (error) {
      console.warn(`Failed to dispose frame source ${sourceId}:`, error);
    }
  }
  manager.sources.clear();

  manager.factory.dispose();

  // One source refusing its frame ends the export while another's is still
  // being decoded: that frame arrives during the awaits above (ESCSUITE-719).
  cleanupCurrentFrames(manager);
}
