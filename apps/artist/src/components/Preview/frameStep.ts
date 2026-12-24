// Where one press of ← or → puts the playhead (ESCSUITE-670).
//
// A project has no frame rate of its own: its frames are the ones a video
// export writes, `VIDEO_EXPORT_FRAME_RATE` a second, frame n starting at
// n / rate. That is also the frame Alt+← → moves a clip by.
import { VIDEO_EXPORT_FRAME_RATE } from '../../core/exportTypes';

/**
 * How far from a frame's start a time still counts as on it: half a
 * millisecond, less than the timecode shows. It absorbs floating-point
 * rounding and a time rounded to the millisecond (1.033 for frame 31), either
 * of which would otherwise cost a press that moves nothing anyone can see.
 */
const ON_FRAME_SECONDS = 5e-4;

/** `time` in frames: a whole number when it is on a frame's start. */
function framesAt(time: number, frameRate: number): number {
  const frames = time * frameRate;
  const nearest = Math.round(frames);
  return Math.abs(nearest - frames) < ON_FRAME_SECONDS * frameRate ? nearest : frames;
}

/**
 * The start of the first frame after `time` (`direction` 1) or of the last one
 * before it (-1). Worked out from the frame's number each time, so any count
 * of steps lands exactly on a frame, at 29.97 as at 30, and as many steps back
 * return to where they began. Not clamped: the caller knows the ends.
 */
export function stepFrame(time: number, direction: -1 | 1, frameRate: number = VIDEO_EXPORT_FRAME_RATE): number {
  const frames = framesAt(time, frameRate);
  return ((direction > 0 ? Math.floor(frames) : Math.ceil(frames)) + direction) / frameRate;
}

/** One second from `time`, exactly on a frame when that is where it lands. */
export function stepSecond(time: number, direction: -1 | 1, frameRate: number = VIDEO_EXPORT_FRAME_RATE): number {
  const target = time + direction;
  const frames = framesAt(target, frameRate);
  return Number.isInteger(frames) ? frames / frameRate : target;
}
