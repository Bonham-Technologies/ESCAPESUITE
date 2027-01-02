// Turning a finished take into a stored recording: repair the container if the
// recorder that produced it needs it, pull the metadata, settle on a thumbnail,
// write both records, and put the result at the top of the list.
//
// The recorder type and the thumbnail grabbed off the live preview arrive
// through refs rather than arguments, because the recorder's onStop fires from
// callbacks captured one render earlier: a value passed down then would be the
// one from before the take started.
import { useCallback, useRef, type RefObject } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { getAllVideoMetadata, getVideoBlob, storeVideo, storeThumbnail, createBlobUrl, requestStoragePersistence } from '../core/storage';
import { generateThumbnail, extractVideoMetadata } from '../core/thumbnailGenerator';
import { fixWebMMetadata } from '../core/converter';
import { useRecorderStore } from '../store/recorderStore';
import { createPlaceholderThumbnail } from '../utils/previewThumbnail';
import {
  buildSourceVideo,
  buildRecordingEntry,
  resolveHasAudio,
  type CapturedTake,
} from '../utils/recordingMetadata';
import { COMPANION_PARTS } from '../utils/companionParts';
import { marksWithin } from '../core/takeMarks';
import { copyTakeToFolder, loadFolder, type FolderCopyOutcome, type TakeFile } from '../core/recordingFolder';
import { trackFolderCopy } from '../core/folderCopyStatus';
import { recordedContainer, recordedFileName } from '../utils/recordingFormat';
import { NOT_SEEKABLE, partialSaveNotice, folderCopyFailed } from '../utils/notices';
import type { CompanionPart, CompanionRole, Recording, RecordingRole, RecordingState } from '../store/types';

export interface RecordingSaveDeps {
  /** Which recorder produced the blob — written by handleStartRecording. */
  recorderTypeRef: RefObject<'webcodecs' | 'mediarecorder'>;
  /** The frame grabbed from the live preview before the recorder stopped. */
  capturedThumbnailRef: RefObject<Blob | null>;
  setState: (state: RecordingState) => void;
  addRecording: (recording: Recording) => void;
  /** The one notice channel — see utils/notices.ts. */
  setNotice: (notice: string | null) => void;
}

// The argument type travels with the save signature, so it is re-exported
// here; it is declared beside `resolveHasAudio`, which is the only thing that
// reads its audio half.
export type { CapturedTake };

/**
 * What a caller that says nothing about a take is taken to have recorded: no
 * sources beyond a bare screen, one file, and the overlay geometry nobody set.
 * A default of `true` for any of these would be the bug ESCSUITE-70 deleted,
 * reached again by leaving an argument out; nothing in the app takes this
 * path, since the controller always says.
 *
 * `hasVideoSource` is the one field where `true` is the exception rather than
 * the bug, stated here on purpose: "a bare screen" above is a picture, so
 * `true` is what a caller saying nothing is taken to mean, and `false` would
 * silently store a screen recording as an audio file (ESCSUITE-143).
 */
const NOTHING_CAPTURED: CapturedTake = {
  micAcquired: false,
  separateTracks: false,
  systemAudioEnabled: false,
  webcamEnabled: false,
  overlayPlacement: { position: 'bottom-right', size: 0.2, shape: 'circle' },
  hasVideoSource: true,
};

/**
 * A take recovered from the device after its page died (ESCSUITE-466),
 * rather than one the recorder just finished. Its file is already repaired
 * (`core/takeRecovery.ts`), its date is when it was recorded, and the two
 * facts this hook would otherwise read from the live session — the preview's
 * thumbnail and the store's `systemAudioShared` — belong to whatever this tab
 * is doing now, so they come from the take's journal instead.
 */
export interface RecoveredSave {
  takeId?: string;
  createdAt: number;
  systemAudioShared: boolean;
  /** The marks read back from the take's copy on disk (ESCSUITE-567). */
  marks?: readonly number[];
}

// A rejected save means the primary failed. A resolved save can still
// have missing companions, so only an empty failed list permits cleanup.
export interface SaveResult {
  saved: (RecordingRole | 'primary')[];
  failed: CompanionRole[];
}

/** Save a finished take. `recordedDuration` is what the recorder timed. */
export type SaveRecording = (
  rawBlob: Blob,
  recordedDuration: number,
  /**
   * The take's other parts, when the recorder produced any. Only the
   * separate-tracks mode does — see `core/webcodecs-recorder.ts`.
   */
  companions?: CompanionPart[] | null,
  /**
   * What the take was resolved to be, read from nowhere else (ESCSUITE-104):
   * this hook has no `config` of its own to fall back on. Optional so the
   * three-argument call still reads — see `NOTHING_CAPTURED`.
   */
  captured?: CapturedTake,
  /** Set for a take recovered from the device — see `RecoveredSave`. */
  recovered?: RecoveredSave,
  /** The live take's ID, also stored in its journal for recovery. */
  liveTakeId?: string
) => Promise<SaveResult>;

export function useRecordingSave({
  recorderTypeRef,
  capturedThumbnailRef,
  setState,
  addRecording,
  setNotice,
}: RecordingSaveDeps): SaveRecording {
  // An immediate retry can succeed without a reload. Clear only the
  // warning this hook still owns, never a later notice for another take.
  const partialWarning = useRef<{ id: string; text: string } | null>(null);
  // Save recording to storage
  const saveRecording = useCallback(async (
    rawBlob: Blob,
    recordedDuration: number,
    companions?: CompanionPart[] | null,
    captured: CapturedTake = NOTHING_CAPTURED,
    recovered?: RecoveredSave,
    liveTakeId?: string
  ): Promise<SaveResult> => {
    setState('saving');

    // No catch: a save that failed is the caller's to report. Swallowing it
    // here left the controller setting 'idle' as if the take had been stored.
    let blob: Blob;
    if (recovered) {
      // Repaired by the recovery path, part by part, before it got here.
      blob = rawBlob;
    } else if (recorderTypeRef.current === 'webcodecs') {
      // WebCodecs output is already a proper WebM with Cues — no fix needed
      blob = rawBlob;
    } else if (recordedContainer(rawBlob.type) === 'mp4') {
      // The repair below reads only WebM. It refused every MP4, and the take
      // was then reported as perhaps not seekable when it was (ESCSUITE-704).
      blob = rawBlob;
    } else {
      // MediaRecorder's WebM needs duration/Cues metadata fix
      try {
        blob = await fixWebMMetadata(rawBlob);
      } catch (error) {
        // An unrepaired MediaRecorder WebM plays but does not seek: it has no
        // Duration and no Cues. Keeping it is still better than losing the
        // take — but saving it with no trace at all is how ESCSUITE-2 came
        // back as "my recording won't scrub".
        console.warn('WebM metadata repair failed:', error);
        setNotice(NOT_SEEKABLE);
        blob = rawBlob;
      }
    }

    // The journal already holds a UUID. Make it the primary's library ID
    // too, so a quota failure never needs a second write to record progress.
    // Recovery runs under the same take lock as Stop. Read committed roles
    // from IndexedDB, even if this tab's library is stale or still loading.
    const id = recovered?.takeId ?? liveTakeId ?? uuidv4();
    const prior = recovered?.takeId ? await getAllVideoMetadata() : [];
    const primary = prior.find(row => row.id === id);
    const isCompanionTake =
      captured.separateTracks || (companions != null && companions.length > 0);
    if (primary) {
      const matchingRole = isCompanionTake
        ? primary.takeId === id && primary.role === 'screen'
        : primary.takeId === undefined && primary.role === undefined;
      if (primary.source !== 'recording' || !matchingRole) {
        throw new Error('The recovery ID belongs to another library item');
      }
    }
    const storedParts = prior.filter(row => row.source === 'recording' && row.takeId === id);

    // A take with no picture (screen and webcam both off) is sound only, and
    // probing it would invent one: `extractVideoMetadata` reports
    // `videoWidth || 1920`, so an audio-only WebM comes back 1920x1080 exactly
    // the way a video did (ESCSUITE-143). Stored the way an audio companion
    // already is — 0x0, the recorder's own clock for the duration — with no
    // probe run at all.
    const metadata = primary ?? (captured.hasVideoSource
      ? await extractVideoMetadata(blob, recordedDuration) // Pass the known duration since WebM from MediaRecorder often has issues
      : { duration: recordedDuration, width: 0, height: 0 });
    const now = primary?.recordedAt ?? recovered?.createdAt ?? Date.now();

    // A take with no picture has nothing to decode a thumbnail from either —
    // same reasoning as the metadata probe above, and the same contract an
    // audio companion already follows: no thumbnail at all, so the library
    // draws its own empty placeholder instead of a generated blank frame.
    let thumbnail: Blob | null = null;
    if (!primary && captured.hasVideoSource) {
      // Use pre-captured thumbnail from live preview (more reliable than from blob)
      // Fall back to generating from blob if capture failed. A recovered take
      // has no preview: the frame in the ref, if any, is this tab's.
      thumbnail = recovered ? null : capturedThumbnailRef.current;
      if (!thumbnail) {
        try {
          thumbnail = await generateThumbnail(blob);
        } catch {
          // Create a simple placeholder thumbnail if all else fails
          thumbnail = await createPlaceholderThumbnail();
        }
      }
    }
    if (!recovered) capturedThumbnailRef.current = null; // Clear for next recording

    // Use recorded duration if metadata extraction failed. Both halves matter:
    // `> 0` rejects the zero a failed extraction reports, and `isFinite`
    // rejects the `Infinity` an unrepaired MediaRecorder WebM reports for its
    // duration — which `> 0` alone would accept and store as the take's length.
    // `extractVideoMetadata` already maps a non-finite duration to the timed
    // one, so nothing delivers that today; this is the hook's own contract, not
    // a dependence on the helper staying that way.
    const duration =
      Number.isFinite(metadata.duration) && metadata.duration > 0
        ? metadata.duration
        : recordedDuration;

    // Whether the take actually captured any audio — one answer, written to
    // both records below so the stored metadata and the list entry cannot
    // disagree (ESCSUITE-60), and the M4A button stays truthful after a reload.
    // The expression itself is `resolveHasAudio`, so the pins on it and this
    // call site cannot drift apart.
    //
    // Neither half is a toggle's live answer, because a toggle only *asks* —
    // but the two halves are not resolved at the same moment, and that is
    // worth being exact about:
    //
    // - `micAcquired` and `systemAudioEnabled` are the controller's answers,
    //   resolved when the take started and carried here on `captured`, in
    //   `onStop`'s own closure. They therefore always describe *this* take
    //   (ESCSUITE-70, ESCSUITE-104) — never the live `config` a later render
    //   could have moved while this save was still awaiting its container
    //   repair, its metadata probe, its thumbnail decode and its two IndexedDB
    //   writes.
    // - `systemAudioShared` is read from the store here, at save time. The
    //   controller writes it at take start and resets it only when the *next*
    //   take starts, so it describes this take for as long as no other take
    //   has begun (ESCSUITE-62). The limit that leaves: a recorder that
    //   flushed its last chunk so late that a new take is already running
    //   would pair this take's microphone answer with the new take's system
    //   answer. The cancelled flag drops a stop from a take the user threw
    //   away, but not this one; nothing observed it, and closing it would mean
    //   threading the flag through the save signature as well.
    //
    // Read through `getState()` rather than selected: this hook renders inside
    // `App`, and a subscription here would re-render the whole screen on a
    // field the save path reads once. Still the streams' answer rather than the
    // blob's — reading the file back would mean a decode on the save path.
    const systemAudioShared = recovered
      ? recovered.systemAudioShared
      : useRecorderStore.getState().systemAudioShared;
    // `resolveHasAudio` still takes `systemAudioEnabled` as its own argument
    // rather than reading it off `captured` itself — deliberately narrow
    // (`Pick<CapturedTake, 'micAcquired'>`, `utils/recordingMetadata.ts`)
    // so that a field added to `CapturedTake` later cannot oblige every
    // caller of this pure function to answer a question about audio that is
    // not one. Handing it `captured.systemAudioEnabled` here is this call
    // site's own business, not a widening of the function's contract.
    const hasAudio = resolveHasAudio(captured, captured.systemAudioEnabled, systemAudioShared);

    // A companion take is one take in several files: the primary names it (its
    // own id is the takeId), carries the mixed audio and the overlay geometry,
    // and the companions carry the camera and each audio source the take
    // recorded. The mix staying on the primary is slice 1's rule, and it is why
    // the `hasAudio` above is the *primary's* answer: each audio part carries
    // its own, and the camera's part carries `false`. Each part commits
    // independently, so a retry must preserve those already in the library.
    // Resolved by the controller before the countdown and carried here, rather
    // than inferred from the list that arrived (ESCSUITE-68): every way the
    // recorder can lose *all* of a take's companions delivers the same `null`
    // an ordinary take delivers, and such a take is still a separate-tracks
    // take — its primary is still named by its own `takeId`, still carries the
    // role, and still carries the geometry the camera was framed at, which is
    // the only record of it that survives. A live `config.separateTracks`
    // would be a different question: what the sidebar asks for now. The
    // companions are still enough on their own — the only caller today always
    // says so, and the arm is kept for a test that hands parts over without
    // the mode.
    // The take's marks (ESCSUITE-567): read from the store for a live take,
    // as `systemAudioShared` is — it is reset only when the next take starts —
    // and from the take's marks file for a recovered one, which
    // `repairUnfinishedTake` has already cut to what was recovered. A live
    // take's marks were all made while it recorded, so the bound is the longer
    // of the two lengths: a probe a frame short of the recorder's own timing
    // must not cost a mark made in the last moment before Stop.
    const marks = recovered
      ? marksWithin(recovered.marks ?? [], duration)
      : marksWithin(useRecorderStore.getState().takeMarks, Math.max(duration, recordedDuration));

    // The take's own geometry, copied by the controller at the same moment it
    // built the compositor — never the live config, which a companion take's
    // own settings panel is free to move once the take has stopped recording
    // and before its save has finished (ESCSUITE-104).
    const overlayPlacement = isCompanionTake ? captured.overlayPlacement : undefined;

    const sourceVideo = primary ?? buildSourceVideo({
      id,
      now,
      blob,
      duration,
      width: metadata.width,
      height: metadata.height,
      hasAudio,
      hasWebcam: captured.webcamEnabled,
      // Sound only, the same fact `captured.hasVideoSource` is everywhere else
      // in this pass (ESCSUITE-143) — `buildSourceVideo` turns it into
      // `mediaType`/`frameRate`, the same way a role already does for a
      // companion.
      capturedPicture: captured.hasVideoSource,
      marks,
      ...(isCompanionTake
        ? { takeId: id, role: 'screen' as const, startOffset: 0, overlayPlacement }
        : {}),
    });

    if (!primary) await storeVideo(id, blob, sourceVideo);

    // A thumbnail is cosmetic: by the time it is written, storeVideo above has
    // already committed the take's blob and metadata. Thumbnails are written
    // after the multi-MB blob, so a quota error is most likely to land here —
    // and rejecting the whole save over it left a take that was in fact
    // stored reported as "not saved": invisible until reload, present to
    // ARTIST immediately, and (for a separate-tracks take) its companions
    // never written at all (ESCSUITE-107). Warn once and carry on with no
    // thumbnail, the same posture the companions' own loop takes below.
    //
    // No thumbnail at all is also the take-with-no-picture's own answer
    // (ESCSUITE-143): `thumbnail` is `null` for such a take, exactly the way a
    // mic/system companion's is, so nothing is stored and `primaryThumbnailUrl`
    // stays unset.
    let primaryThumbnailUrl: string | undefined;
    if (thumbnail) {
      try {
        await storeThumbnail(id, thumbnail);
        primaryThumbnailUrl = createBlobUrl(thumbnail);
      } catch (error) {
        console.warn('Recording thumbnail could not be saved:', error);
      }
    }

    // A companion may never cost the take another part: the primary's own
    // storeVideo already ran above, and each companion is written inside its
    // own try/catch, so a bad decode or a storage write that throws costs
    // exactly the part it happened to and nothing else. One notice covers
    // all saved and failed roles on the single notice channel.
    const saved: SaveResult['saved'] = [isCompanionTake ? 'screen' : 'primary'];
    const failed: CompanionRole[] = [];

    // ESCSUITE-530: every file of the take that reached the library, under the
    // name its own Download would give it, for the chosen folder (if any).
    const folderFiles: TakeFile[] = [];
    const folderFile = (name: string, bytes: Blob): TakeFile => ({
      name: recordedFileName(name, now, bytes.type),
      blob: bytes,
      ...(recovered?.takeId ? { recoveryId: recovered.takeId } : {}),
    });

    // Reverse role order, because `addRecording` prepends: adding system,
    // then mic, then webcam, then the primary leaves the list as
    // [primary, webcam, mic, system] — the order `orderTakes` rebuilds after
    // a reload.
    for (const companion of [...(companions ?? [])].reverse()) {
      const stored = storedParts.find(row => row.role === companion.role);
      if (stored) {
        saved.push(companion.role);
        continue;
      }
      const part = COMPANION_PARTS[companion.role];
      try {
        const companionId = uuidv4();
        let companionSourceVideo;
        let companionThumbnail: Blob | null = null;

        if (part.isAudio) {
          // No metadata probe and no thumbnail. `extractVideoMetadata`
          // reports `videoWidth || 1920`, so probing an audio file would
          // store it as 1920x1080, and `generateThumbnail` would decode a
          // file with no picture and land on the placeholder. The length is
          // the recorder's own figure for this part, not the take's: a part
          // whose track ended early (a microphone unplugged, a system-audio
          // share stopped) is shorter than the take, and storing the take's
          // length had ESCAPEARTIST lay a clip of it over the shorter file
          // (ESCSUITE-318). The recorder reports one, always positive, for
          // every audio part it delivers; a caller that hands a part over
          // without one gets the take's length, which is close to the part's
          // own whenever its track ran to the end — every pipeline shares one
          // clock and one start.
          companionSourceVideo = buildSourceVideo({
            id: companionId,
            now,
            blob: companion.blob,
            duration: companion.duration ?? recordedDuration,
            width: 0,
            height: 0,
            hasAudio: true,
            hasWebcam: false,
            takeId: id,
            role: companion.role,
            startOffset: companion.startOffset,
          });
        } else {
          const companionMetadata = await extractVideoMetadata(companion.blob, recordedDuration);
          // The frame grabbed off the live preview is the *composited*
          // picture, so it is the primary's thumbnail and not this part's.
          // Decode one from the companion's own file, with the same
          // placeholder behind it as the primary's fallback chain.
          try {
            companionThumbnail = await generateThumbnail(companion.blob);
          } catch {
            companionThumbnail = await createPlaceholderThumbnail();
          }
          companionSourceVideo = buildSourceVideo({
            id: companionId,
            now,
            blob: companion.blob,
            duration:
              Number.isFinite(companionMetadata.duration) && companionMetadata.duration > 0
                ? companionMetadata.duration
                : recordedDuration,
            width: companionMetadata.width,
            height: companionMetadata.height,
            // The whole mix stays on the primary output, so the camera's own
            // file has no audio track at all.
            hasAudio: false,
            hasWebcam: true,
            takeId: id,
            role: companion.role,
            startOffset: companion.startOffset,
          });
        }

        await storeVideo(companionId, companion.blob, companionSourceVideo);

        // The thumbnail is cosmetic here as it is for the primary (ESCSUITE-107):
        // the bytes are already stored, so a rejected thumbnail write must not
        // hide the row, report the part as lost or orphan the file
        // (ESCSUITE-224). Listed with no thumbnail, as an audio part is.
        let companionThumbnailUrl: string | undefined;
        if (companionThumbnail) {
          try {
            await storeThumbnail(companionId, companionThumbnail);
            companionThumbnailUrl = createBlobUrl(companionThumbnail);
          } catch (error) {
            console.warn(`${part.trackLabel} thumbnail could not be saved:`, error);
          }
        }

        folderFiles.push(folderFile(companionSourceVideo.name, companion.blob));
        addRecording(buildRecordingEntry({
          sourceVideo: companionSourceVideo,
          now,
          size: companion.blob.size,
          ...(companionThumbnailUrl ? { thumbnailUrl: companionThumbnailUrl } : {}),
          hasWebcam: !part.isAudio,
          hasAudio: part.isAudio,
        }));
      } catch (error) {
        console.warn(`${part.trackLabel} track could not be saved:`, error);
        failed.push(companion.role);
        continue;
      }
      saved.push(companion.role);
    }

    const lostAPart = failed.length > 0;
    if (lostAPart) {
      const text = partialSaveNotice(saved, failed, !!recovered);
      partialWarning.current = { id, text };
      setNotice(text);
    } else if (partialWarning.current?.id === id) {
      if (useRecorderStore.getState().notice === partialWarning.current.text) setNotice(null);
      partialWarning.current = null;
    }

    if (!primary) addRecording(buildRecordingEntry({
      sourceVideo,
      now,
      size: blob.size,
      thumbnailUrl: primaryThumbnailUrl,
      hasWebcam: captured.webcamEnabled,
      hasAudio,
    }));

    // ESCSUITE-530: the take is in the library, so copy it to the folder the
    // user chose, primary first. Not awaited: writing a long take to disk can
    // take a while, and the library already has it. Only a failure says
    // anything (one notice, which also names the folder); with no folder
    // chosen this reads one setting and returns. A take that lost a part to
    // the library already says so (partialSaveNotice), and the copy
    // finishes later on the same single channel: a missing folder copy must
    // not replace the news that the library itself lost a track, so then its
    // failure goes to the console only.
    // A folder copy needs the entire group, including the primary and
    // marks. Skip it when this attempt added no files to the library.
    if (primary && !folderFiles.length) return { saved, failed };
    if (!primary) folderFiles.unshift(folderFile(sourceVideo.name, blob));
    const copy = async (): Promise<FolderCopyOutcome> => {
      // Recovery can trim the WebM and its marks. For an existing library
      // row the original bytes are authoritative. Keep these reads inside
      // the optional copy, independent of the library save and OPFS cleanup.
      if (storedParts.length) {
        const folder = await loadFolder();
        if (!folder) return { kind: 'off' };
        const count = folderFiles.length + storedParts.length + (sourceVideo.marks?.length ? 1 : 0);
        try {
          for (const row of storedParts) {
            const original = await getVideoBlob(row.id);
            if (!original) throw new Error('Missing library file');
            const file = folderFile(row.name, original);
            if (row.id === id) folderFiles.unshift(file);
            else folderFiles.push(file);
          }
        } catch (error) {
          console.warn('Could not read the saved recording for its folder copy:', error);
          return {
            kind: 'failed', folderName: folder.name, count, failedCount: count,
            reason: 'a saved track could not be read',
          };
        }
      }
      return copyTakeToFolder(folderFiles, sourceVideo.marks);
    };
    // ESCSUITE-579: the folder setting shows the copy running and landing off
    // `trackFolderCopy`, and asks before the tab closes on one still running.
    void trackFolderCopy(copy()).then((outcome) => {
      if (outcome.kind !== 'failed') return;
      if (lostAPart) console.warn(folderCopyFailed(outcome));
      else setNotice(folderCopyFailed(outcome));
    });

    // ESCSUITE-468: the take is stored, so ask the browser to keep the
    // library from its automatic clean-up. Only the session's first save
    // actually asks (Firefox prompts, and wants it to follow the user's own
    // action, here Stop); every save re-reads the answer the library shows.
    // It never rejects, and the save does not wait for the answer.
    void requestStoragePersistence();
    return { saved, failed };
  }, [setState, addRecording, setNotice, recorderTypeRef, capturedThumbnailRef]);

  return saveRecording;
}
