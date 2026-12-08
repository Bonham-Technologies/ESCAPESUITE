// Bringing a handed-over take into the media library (ESCSUITE-14).
//
// `?loadVideo=<id>` names a take's **primary** part. Since ESCAPECRAFT can
// record the webcam as its own track, a take can be several `SourceVideo`s
// sharing a `takeId` — so the id is resolved to its parts here, each part is
// added to the library, and what comes back is the list the store places.
//
// It lives beside the hook rather than inside it for two reasons: the hook's
// effect is already the app's longest, and this is the half with the storage
// reads and the failure arms worth testing on their own.
//
// Two rules about storage failing, both deliberate, because how a part was lost
// is not the take's business — only that it was:
//
//   * a companion whose `getVideo` **rejects** is treated exactly as one that
//     resolves `undefined`: skipped and counted, never fatal. The alternative
//     is a half-imported take — the primary already in the media library,
//     nothing on the timeline and a failure toast — which is worse than a take
//     that arrived a track short and said so;
//   * a `getThumbnail` that rejects, for any part including the primary, costs
//     that part its picture and nothing else. A thumbnail is cosmetic, and so
//     is the waveform read beside it;
//   * a `getAllVideoMetadata` that rejects costs the take its *companions*,
//     not the take: the scan is only how siblings are found, so a take whose
//     library cannot be read degrades to the single file every
//     pre-ESCSUITE-14 recording already is.
//
// The primary's own path is untouched by both: its blob is already in hand, and
// a primary whose length cannot be resolved still throws, because that is the
// take failing rather than a part of it.
//
// One more rule, and the reason the library is a *parameter* here: a take any
// part of which the library already holds is refused whole, before the first
// write. `isInLibrary` is how the caller lends this module that question.
import { getAllVideoMetadata, getThumbnail, getVideo, storeVideo } from '../core/storage';
import { resolveStoredDuration } from '../core/videoProcessor';
import { withSeekIndex } from '../core/webmSeekIndex';
import { isPlaceableRole, orderTakeParts } from '../utils/takeParts';
import { extractWaveformData, type WaveformExtraction } from '../utils/waveform';
import type { SourceVideo, TakeClipPart } from '../store/types';

/** What the handoff produced: what to place, what was lost. */
export interface ImportedTake {
  /** Every part that can be placed, primary first. */
  clipParts: TakeClipPart[];
  /** Parts the take names whose blob is no longer in storage. */
  missingParts: number;
  /**
   * The library already held one of the take's parts, so **nothing** was
   * imported: no part added, no clip to place, no thumbnail made. The caller
   * says nothing about it either — see `importTake`.
   */
  alreadyInLibrary: boolean;
  /**
   * The moments the presenter marked while recording (ESCSUITE-567), seconds
   * from the take's start, ascending: the primary's stored `marks`, with
   * anything that is not a time dropped. Empty for a take without marks, and
   * whenever nothing was imported.
   */
  marks: number[];
}

/**
 * The take's marks as stored on its primary; IndexedDB is not type-checked.
 * A mark past `duration` (when that is a usable length) is placed at the
 * take's last moment rather than dropped: ESCAPECRAFT keeps a mark made in the
 * last moment before Stop even when the probed length came out a frame short,
 * and a marker past the take would point at nothing of it.
 */
function takeMarks(primary: SourceVideo, duration: number): number[] {
  const stored: unknown = primary.marks;
  if (!Array.isArray(stored)) return [];
  const bounded = Number.isFinite(duration) && duration > 0;
  return stored
    .filter((time): time is number => typeof time === 'number' && Number.isFinite(time) && time >= 0)
    .map((time) => (bounded ? Math.min(time, duration) : time))
    .sort((a, b) => a - b);
}

/**
 * The length to give a companion.
 *
 * Its stored length when that is usable: ESCAPECRAFT stores each part at the
 * length its own file holds, so an audio part whose track ended early (a
 * microphone unplugged) is shorter than the take (ESCSUITE-318). A companion
 * whose length cannot be read borrows the take's instead of being left off the
 * timeline — the right figure for every part that ran to the end, and a
 * placeable one for the rest.
 */
async function resolvePartDuration(
  blob: Blob,
  part: SourceVideo,
  takeDuration: number
): Promise<number> {
  try {
    const duration = await resolveStoredDuration(blob, part);
    return Number.isFinite(duration) && duration > 0 ? duration : takeDuration;
  } catch {
    return takeDuration;
  }
}

/** The two library fields a part's waveform decides, or nothing to change. */
type PartWaveform = Pick<SourceVideo, 'waveformData' | 'waveformSecondsPerPeak' | 'hasAudio'> | undefined;

/**
 * The waveform to give a part, and what it says about `hasAudio`.
 *
 * The media library computes one for every file it imports — `processVideoFile`
 * and `processAudioFile` both call `extractWaveformData` before the entry
 * reaches the store (`core/videoProcessor.ts`) — so the handoff has to as well
 * (ESCSUITE-71). Nothing recomputes one: those two import paths are the only
 * writers of `waveformData`, so a part that arrived without one never got one,
 * and a take's audio sat on the timeline as a bare rectangle for good. The same
 * function, so there is one waveform implementation; at the same point in the
 * sequence, so the peaks arrive with the library entry rather than after the
 * clip.
 *
 * Three rules:
 *
 *   * a part ESCAPECRAFT recorded with **no audio** is not decoded at all. Its
 *     `hasAudio: false` is the capture's own answer (ESCSUITE-60/62) — the
 *     webcam half of a separate-tracks take has no audio track by construction,
 *     the whole mix staying on the primary — and decoding a video file to be
 *     told that is the one cost worth refusing;
 *   * **`hasAudio` is the flag ESCAPECRAFT persisted where there is one, and
 *     the peaks otherwise.** The flag says whether audio was *captured*, which
 *     is what the field means; the extractor's own `hasAudio` is a silence
 *     heuristic (peaks over 0.001) and is deliberately not consulted here — it
 *     would have a take recorded in a quiet room lose the flag slice 3 went to
 *     the trouble of persisting, and leave a *pre*-ESCSUITE-60 quiet part with
 *     no flag at all, which is peaks `TimelineTrack` would never draw (it needs
 *     the flag **and** the peaks). Peaks that decoded at all mean the file has
 *     an audio track, silent or not, so they are the better answer where the
 *     flag is missing;
 *   * a waveform that cannot be read costs the part its waveform and nothing
 *     else, exactly like a thumbnail. `extractWaveformData` already answers a
 *     file with no decodable audio with no peaks rather than throwing, so this
 *     arm is for the caller's side of the boundary — a blob whose bytes cannot
 *     be read into memory at all.
 */
async function resolvePartWaveform(
  blob: Blob,
  part: SourceVideo
): Promise<PartWaveform> {
  if (part.hasAudio === false) return undefined;

  const { peaks, secondsPerPeak } = await extractWaveformData(blob).catch((error): Pick<WaveformExtraction, 'peaks' | 'secondsPerPeak'> => {
    console.warn('Could not read the waveform for a take part:', error);
    return { peaks: [] };
  });
  // No peaks rather than an empty array: nothing downstream has to tell a
  // waveform that could not be read from one that is zero samples long.
  if (peaks.length === 0) return undefined;

  return {
    waveformData: peaks,
    ...(secondsPerPeak !== undefined ? { waveformSecondsPerPeak: secondsPerPeak } : {}),
    hasAudio: part.hasAudio ?? peaks.length > 0,
  };
}

/**
 * Add every part of a take to the media library and describe what to place.
 *
 * The primary's blob is already in hand (the caller fetched it to know the take
 * exists at all); each companion is fetched here. A companion whose blob is
 * gone is **skipped and counted** — it never costs the take its screen
 * recording — while a primary that cannot be measured throws, because that is
 * the take failing and the caller already reports it.
 *
 * `isInLibrary` answers "does the media library already hold this id?". If it
 * says yes to **any** of the take's parts the take is refused whole and
 * `alreadyInLibrary` comes back true, with nothing added and nothing to place —
 * which is the caller's cue to say nothing at all. It defaults to "no", so a
 * caller with no library to consult imports unconditionally.
 */
export async function importTake(
  primary: { blob: Blob; metadata: SourceVideo },
  addSourceVideo: (video: SourceVideo) => void,
  isInLibrary: (id: string) => boolean = () => false
): Promise<ImportedTake> {
  const { metadata } = primary;
  // Only a take that says it has parts costs a second storage read: a plain
  // take is every recording made before ESCSUITE-14 and every composited PiP
  // take after it.
  //
  // `orderTakeParts` groups on `part.takeId === primary.id` — it does not
  // check that `primary` really is one. This is its only caller, and what it
  // passes is the `?loadVideo=` record: ordinarily the take's primary, but
  // since ESCSUITE-145 CRAFT can hand over an orphaned *companion's* own id
  // instead (its primary was deleted elsewhere, and its `takeId` names no
  // row in CRAFT's library any more). Grouping on that companion's own id
  // finds no siblings — a row whose `takeId` equalled it would have to be a
  // primary in its own right — so `parts` comes back holding just the one
  // record, which is exactly the degradation this module already gives any
  // non-primary id: imported and placed alone.
  //
  // A scan that fails is answered the same way a missing companion is: the
  // primary's blob is already in hand, so refusing the whole take over a
  // *metadata* read would be the half-state this module exists to avoid.
  const parts =
    metadata.takeId === undefined
      ? [metadata]
      : orderTakeParts(
          metadata,
          await getAllVideoMetadata().catch((error) => {
            console.warn('Could not scan the library for the take companions:', error);
            return [];
          })
        );

  // A take already in the library is skipped **whole**: no re-add, no second
  // placement, no notice. Every part is checked, not only the primary, because
  // the two can be held separately — delete the primary from the library and
  // re-send the take from ESCAPECRAFT and the companion is the only part still
  // there. Re-adding a part is idempotent by id, but *placing* one is not: the
  // companion would arrive on the timeline a second time, on a second new
  // track. The check is here rather than in the caller because here is the
  // first place the take's parts are known, and it has to land before the
  // first write.
  if (parts.some((part) => isInLibrary(part.id))) {
    return { clipParts: [], missingParts: 0, alreadyInLibrary: true, marks: [] };
  }

  // Every composited-PiP take ESCAPECRAFT has stored carries an empty Cues
  // index, which Firefox cannot seek: its export came out black (ESCSUITE-305).
  // Such a primary is remuxed with a real index here, once, and ESCAPECRAFT's
  // own row is rewritten in place under the same id — the same packets, so the
  // same recording, and the only cure for a wedged seek. A primary that already
  // has an index (or is not a WebM) is the very same blob back, and nothing is
  // written. A rewrite that cannot be stored costs only the rewrite: this import
  // carries on with the repaired bytes, and the stored row stays as it was.
  const primaryBlob = await withSeekIndex(primary.blob, metadata.name);
  if (primaryBlob !== primary.blob) {
    await storeVideo(metadata.id, primaryBlob, { ...metadata, size: primaryBlob.size }).catch((error) => {
      console.warn(`Could not store the re-indexed copy of "${metadata.name}":`, error);
    });
  }

  // The stored duration is trusted unless it is unusable — a CRAFT take whose
  // WebM lost its Duration element is stored as Infinity — in which case the
  // length is recovered from the blob.
  const takeDuration = await resolveStoredDuration(primaryBlob, metadata);

  const clipParts: TakeClipPart[] = [];
  // Kept only to revoke on a part-way failure below (ESCSUITE-117): every URL
  // that reaches `addSourceVideo` is the store's to free from there on, so this
  // list is never returned — it is not the caller's business once the import
  // succeeds.
  const thumbnailUrls: string[] = [];
  let missingParts = 0;

  try {
    // Read the take in two passes, because the waveforms are the one expensive
    // thing here and they do not depend on each other (ESCSUITE-71). The first
    // pass reads storage part by part — as it always did — and *starts* each
    // part's waveform without waiting for it; the second writes the library
    // once every waveform has landed. So a four-part take costs one decode's
    // wait rather than four, and the peaks still arrive **with** the library
    // entry: one `addSourceVideo` per part, no second write, no extra undo step,
    // and the take is placed complete.
    const resolved: {
      part: SourceVideo;
      duration: number;
      thumbnailUrl: string | undefined;
      waveform: Promise<PartWaveform>;
    }[] = [];

    for (const part of parts) {
      const isPrimary = part.id === metadata.id;
      // The primary's bytes are already in hand; a companion's are the ones
      // storage hands back below. Both are needed twice over — for the length
      // and for the waveform — so the blob is carried rather than re-read.
      let blob = primaryBlob;
      let duration = takeDuration;

      if (!isPrimary) {
        // A rejection here is a storage error — an aborted transaction, a
        // corrupt row — and is answered the same way as a row that is simply
        // gone, because the take cannot tell the difference and neither can
        // the user.
        const stored = await getVideo(part.id).catch(() => undefined);
        if (!stored) {
          // The take names a part storage no longer holds — cleared between the
          // two writes, or deleted by hand. Say so, and carry on: the screen
          // recording is the take's point.
          missingParts += 1;
          continue;
        }
        blob = stored.blob;
        duration = await resolvePartDuration(stored.blob, part, takeDuration);
      }

      // Cosmetic, so never fatal: a part with no picture is still a part.
      const thumbnailBlob = await getThumbnail(part.id).catch(() => undefined);
      const thumbnailUrl = thumbnailBlob ? URL.createObjectURL(thumbnailBlob) : undefined;
      if (thumbnailUrl) thumbnailUrls.push(thumbnailUrl);

      // Not awaited: `resolvePartWaveform` swallows its own failures, so this
      // promise never rejects and the parts' decodes overlap instead of queuing.
      resolved.push({ part, duration, thumbnailUrl, waveform: resolvePartWaveform(blob, part) });
    }

    const waveforms = await Promise.all(resolved.map((entry) => entry.waveform));

    for (const [index, { part, duration, thumbnailUrl }] of resolved.entries()) {
      addSourceVideo({ ...part, duration, thumbnailUrl, ...waveforms[index] });

      // A companion with a role this build does not know is in the library, where
      // it can be seen and deleted, and nowhere else: where it belongs on the
      // timeline is not a question this build can answer.
      if (part.id !== metadata.id && !isPlaceableRole(part.role)) continue;

      clipParts.push({
        sourceVideoId: part.id,
        name: part.name,
        duration,
        startOffset: part.startOffset ?? 0,
        width: part.width,
        height: part.height,
        // "This part has no picture", which is what the store needs to give an
        // audio clip no picture transform and to keep one out of the rectangle
        // the webcam corner is measured against (ESCSUITE-71). Carried as the
        // stored `mediaType` rather than as the role, so the store stays free of
        // roles, and absent on a part that *has* a picture, the way `role` and
        // `takeId` are absent on a single-file take.
        ...(part.mediaType === 'audio' ? { mediaType: 'audio' as const } : {}),
        // The overlay geometry is stored on the take's primary and applies to its
        // camera, so it travels onto that part here — which is what lets the
        // store place a take without knowing what a role is.
        ...(part.role === 'webcam' && metadata.overlayPlacement !== undefined
          ? { overlayPlacement: metadata.overlayPlacement }
          : {}),
      });
    }
  } catch (error) {
    // A rejected import returns nothing at all, so this frees what THIS
    // function minted — not the caller's handles, which by definition it was
    // never given. Every realistic throw is in the first loop, before any
    // addSourceVideo; a throw from the second would also free a handle the
    // library already holds, which is the design call ESCSUITE-117 left open.
    for (const url of thumbnailUrls) URL.revokeObjectURL(url);
    throw error;
  }

  return { clipParts, missingParts, alreadyInLibrary: false, marks: takeMarks(metadata, takeDuration) };
}
