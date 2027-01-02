// Pure builders for the two records a finished recording writes: the shared
// SourceVideo metadata stored beside the blob, and the recorder's own
// Recording list entry. Callers pass in whatever they already computed (the
// blob, the duration, the generated thumbnail URL) and get back a plain
// object — no store, no blob-URL creation (that stays at the call site).
//
// `resolveHasAudio` lives here too: it is the one expression that answers the
// question both records are given, and it is here rather than inside
// `useRecordingSave` so that the hook and the tests that pin the answer call
// the same function instead of two copies of the same `||`.
import type {
  SourceVideo,
  Recording,
  RecordingRole,
  OverlayPlacement,
} from '../store/types';
import { companionPartFor } from './companionParts';
import { CAPTURE_FRAME_RATE } from '../core/captureFrameRate';

/**
 * What the take was resolved to be, as opposed to what its config asked for.
 *
 * Resolved once by `useRecordingController` before the countdown — from the
 * streams it really acquired and the browser it is running in — and handed to
 * `saveRecording` with the blob, in `onStop`'s own closure. Every field is a
 * fact about *that* take rather than about the settings as they stand when it
 * ends, which is the whole point: the settings can move under a running take
 * (the sidebar is disabled for as long as the take is live, including while it
 * saves — see `sidebarLocked` in `App.tsx`), and a late `onStop` must not be
 * answered with the next take's configuration.
 *
 * `useRecordingSave` reads every one of these fields from here and none of
 * them from live `config` (ESCSUITE-104): a save awaits a container repair, a
 * metadata probe, a thumbnail decode and two IndexedDB writes, which is real
 * time for the sidebar's disabled state to lapse in a future change, and a
 * field read from `config` at that point would describe whatever the sidebar
 * shows *then* rather than the take that is actually being saved.
 */
export interface CapturedTake {
  /**
   * A microphone stream with a track in it was really acquired — the toggle
   * AND the device. That is the pair the recorder asks when it wires the mix
   * and the pair the controller counts the take's parts with, so the stored
   * `hasAudio` cannot disagree with either (ESCSUITE-70).
   */
  micAcquired: boolean;
  /**
   * The take was recorded as separate tracks: the toggle AND a PiP take AND a
   * browser that can serve two pipelines. Carried rather than re-derived
   * because the save path cannot ask any of the three — it sees the config as
   * it stands now, which is a different question — and because the companions
   * it is handed cannot answer it either: every way the recorder can lose all
   * of them delivers the same empty list an ordinary take delivers
   * (ESCSUITE-68).
   */
  separateTracks: boolean;
  /**
   * The System Audio toggle, as it stood when the take started — the *ask*,
   * not the answer: whether the browser's own share dialog actually handed
   * over a track is `systemAudioShared`, read at save time because it is the
   * browser's own answer and not something resolved before the countdown
   * (ESCSUITE-62). `resolveHasAudio` still takes both apart, unchanged; only
   * where this half comes from moves (ESCSUITE-104).
   */
  systemAudioEnabled: boolean;
  /**
   * The webcam toggle as it stood when the take started, AND a camera that
   * really arrived: a screen take whose camera could not be opened went ahead
   * without it (ESCSUITE-342) and is stored as having no webcam.
   */
  webcamEnabled: boolean;
  /**
   * Whether the take captured a picture at all — a stream AND its toggle, for
   * either the screen or the webcam. The same question `recorder-factory.ts`
   * is asked as `hasVideoSource` when it picks a recorder (an audio-only take
   * forces MediaRecorder, because WebCodecsRecorder is built around a video
   * track), computed once by the controller from the streams it really
   * acquired and carried here so the save path never has to re-derive it from
   * a role. `false` is the *only* thing that makes the primary an audio part
   * (ESCSUITE-143): screen and webcam off, microphone on is a take with no
   * companions and no role, so `companionPartFor` cannot see it either.
   */
  hasVideoSource: boolean;
  /**
   * Where the webcam overlay sat while the take was recorded — the same
   * values the compositor was built with, copied at the same moment
   * (ESCSUITE-104). Read by the save path only for a companion take; carried
   * unconditionally because it costs nothing to compute and a take that turns
   * out not to need it never looks at it.
   */
  overlayPlacement: OverlayPlacement;
}

/**
 * Whether a take captured any audio: the one answer its two records are given.
 *
 * Neither half is a toggle, because a toggle only *asks*. The microphone half
 * is the track the take really acquired (ESCSUITE-70) — a machine with no
 * microphone leaves the toggle on and hands back `mic: null`. The system half
 * is the toggle AND `systemAudioShared`, which is what the tick box in the
 * browser's own share dialog answered (ESCSUITE-62).
 *
 * A pure function of three booleans, called once per record-writing pass by
 * `useRecordingSave`, so nothing derives this expression twice. It asks for the
 * one field of the take it reads rather than the whole `CapturedTake`, so
 * growing that record cannot oblige a caller of *this* to answer a question
 * about audio that is not one.
 */
export function resolveHasAudio(
  captured: Pick<CapturedTake, 'micAcquired'>,
  systemAudioEnabled: boolean,
  systemAudioShared: boolean
): boolean {
  return captured.micAcquired || (systemAudioEnabled && systemAudioShared);
}

export interface BuildSourceVideoInput {
  id: string;
  now: number;
  blob: Blob;
  duration: number;
  width: number;
  height: number;
  /**
   * Whether the take captured any audio. Computed once by the caller and
   * handed to `buildRecordingEntry` as well, so the stored metadata and the
   * list entry cannot disagree — see `useRecordingSave`, which owns the one
   * expression.
   */
  hasAudio: boolean;
  /**
   * Whether the take captured the webcam. Required, like `hasAudio`: this is
   * the only record of it that survives a reload, and `loadRecordings` read a
   * hard-coded `false` until ESCSUITE-14.
   */
  hasWebcam: boolean;
  /** Set on both parts of a separate-tracks take; the primary's own id. */
  takeId?: string;
  /** Which half of the take this record is. Absent whenever `takeId` is. */
  role?: RecordingRole;
  /** Seconds after the take's start at which this part begins. */
  startOffset?: number;
  /** Primary only: the overlay geometry the take was recorded with. */
  overlayPlacement?: OverlayPlacement;
  /**
   * Whether this part has a picture in it at all. Defaults to `true` so every
   * caller that is not the primary — a companion, and every call site that
   * predates ESCSUITE-143 — keeps meaning what it always has; `role` already
   * answers the question for a companion (`part?.isAudio`), so only the
   * primary ever passes this explicitly, as `CapturedTake.hasVideoSource`.
   */
  capturedPicture?: boolean;
  /**
   * Primary only: the marks made while recording (ESCSUITE-567), seconds on
   * the take's recorded clock. Written only when there is at least one, so a
   * take without marks stores exactly what it stored before.
   */
  marks?: readonly number[];
}

/** The SourceVideo metadata written to storage alongside a finished recording's blob. */
export function buildSourceVideo({
  id,
  now,
  blob,
  duration,
  width,
  height,
  hasAudio,
  hasWebcam,
  takeId,
  role,
  startOffset,
  overlayPlacement,
  capturedPicture = true,
  marks,
}: BuildSourceVideoInput): SourceVideo {
  const takeName = `Recording ${new Date(now).toLocaleString()}`;
  // The role's own noun, from the one table that has it. Both parts of a take
  // are saved with the same `now`, so a companion's name is the take's name
  // with its half named — which is what its own WebM download is called and
  // what ARTIST shows as the source's name.
  const part = companionPartFor(role);
  // Sound only, either because the role says so (a mic/system companion) or
  // because the take never had a picture to begin with (ESCSUITE-143): screen
  // and webcam both off is a fact about the *take*, not about any role, and
  // `companionPartFor` cannot see it — there is no role at all on a take
  // recorded as one file.
  const isAudioOnly = part?.isAudio || !capturedPicture;
  return {
    id,
    name: part ? `${takeName} — ${part.label}` : takeName,
    duration,
    width,
    height,
    // An audio part has no frames to rate. 0 rather than 30 because that is
    // what ESCAPEARTIST's own audio importer writes (core/videoProcessor.ts),
    // and a part that arrived from a recording should be indistinguishable
    // from one that arrived from a file — down to the 'assumed' label. A
    // picture is stored at the rate every capture is configured at, and says
    // so (ESCSUITE-276), so ARTIST can tell it from a rate it measured.
    frameRate: isAudioOnly ? 0 : CAPTURE_FRAME_RATE,
    frameRateSource: isAudioOnly ? 'assumed' : 'configured',
    mimeType: blob.type,
    size: blob.size,
    // Everything in ARTIST that decides whether to draw a clip, decode a
    // frame or export a video track branches on this. A mic part written as
    // 'video' would be a black rectangle in the preview and a wasted encode
    // in the export.
    mediaType: isAudioOnly ? 'audio' : 'video',
    source: 'recording',
    recordedAt: now,
    // The list entry's `hasAudio` only lives as long as the tab. This is the
    // copy a reload reads back, and the M4A button is gated on it — see
    // `loadRecordings` in `store/recorderStore.ts`.
    hasAudio,
    hasWebcam,
    // Spread rather than assign: a take with no companion is stored with no
    // companion keys at all, so its record is what it was before ESCSUITE-14
    // and a reader cannot mistake a written `undefined` for a real absence.
    ...(takeId !== undefined ? { takeId } : {}),
    ...(role !== undefined ? { role } : {}),
    ...(startOffset !== undefined ? { startOffset } : {}),
    ...(overlayPlacement !== undefined ? { overlayPlacement } : {}),
    ...(marks !== undefined && marks.length > 0 ? { marks: [...marks] } : {}),
  };
}

export interface BuildRecordingEntryInput {
  sourceVideo: Pick<SourceVideo, 'id' | 'name' | 'duration' | 'takeId' | 'role' | 'mediaType'> & { mimeType?: string };
  now: number;
  size: number;
  /**
   * Absent for a part with no thumbnail — an audio companion, which has no
   * picture to decode one from. The list draws its own empty placeholder.
   */
  thumbnailUrl?: string;
  /**
   * Whether this part captured the webcam. Passed in rather than read off the
   * config, for the same reason `hasAudio` is: the config describes the
   * *take*, and the parts of one take do not all answer alike — the audio
   * halves of a webcam take have no camera in them.
   */
  hasWebcam: boolean;
  /**
   * Whether this part captured any audio — the same value `buildSourceVideo`
   * was given. The config cannot answer it, in either half: ticking "System
   * Audio" only *asks* for it and the browser's share dialog has the last word
   * (ESCSUITE-62), and the microphone toggle only asks too — a machine with no
   * microphone records none with the toggle still on (ESCSUITE-70). See
   * `resolveHasAudio` above, which is what the caller computes it with.
   */
  hasAudio: boolean;
}

/** The recorder's own Recording list entry for a finished recording. */
export function buildRecordingEntry({
  sourceVideo,
  now,
  size,
  thumbnailUrl,
  hasWebcam,
  hasAudio,
}: BuildRecordingEntryInput): Recording {
  return {
    id: sourceVideo.id,
    name: sourceVideo.name,
    duration: sourceVideo.duration,
    createdAt: now,
    size,
    hasWebcam,
    hasAudio,
    // Genuinely absent, not present-and-undefined — an audio part has no
    // picture to decode a thumbnail from, and the list's empty placeholder
    // is drawn from the key being missing, the same way `takeId` and `role`
    // are missing on a single-file take.
    ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
    // Same rule as the stored record: absent on a single-file take, so the
    // library's grouping sees nothing to group.
    ...(sourceVideo.takeId !== undefined ? { takeId: sourceVideo.takeId } : {}),
    ...(sourceVideo.role !== undefined ? { role: sourceVideo.role } : {}),
    // Absent rather than defaulted, the same rule as the two above — but this
    // one is in practice always present, since `buildSourceVideo` writes it
    // unconditionally (ESCSUITE-143: it is what lets the list disable MP4 for
    // a take with no picture, the same way `hasAudio` already disables M4A).
    ...(sourceVideo.mediaType !== undefined ? { mediaType: sourceVideo.mediaType } : {}),
    // What the row's own Download is labelled by (ESCSUITE-704).
    ...(sourceVideo.mimeType !== undefined ? { mimeType: sourceVideo.mimeType } : {}),
  };
}
