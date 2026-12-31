// Project save/load functionality

import type { Project, SourceVideo, Clip, EditorBlock } from '../store/types';
import {
  deleteVideo,
  getStorageEstimate,
  getVideo,
  storeVideo,
  storeRebuiltWaveform,
  storeThumbnail,
  getThumbnail,
  resolveThumbnailUrl,
  revokeSourceThumbnails,
} from './storage';
import { loadMediaDuration, loadVideoDurationAndSize, resolveStoredDuration } from './videoProcessor';
import { STORAGE_BLOCKED_MESSAGE, STORAGE_QUOTA_MESSAGE, isQuotaExceeded, isStorageUnavailable } from './storageErrors';
import { parseProject, recoverSavedRange } from '../store/projectMigration';
import { extractWaveformData } from '../utils/waveform';
import {
  ProjectFileError,
  assertRangesTile,
  missingSourcesRefusal,
  encodeProjectFile,
  formatSize,
  readOrRefuse,
  readProjectFileIndex,
  sliceRange,
  type ProjectFileIndex,
  type ProjectFileSource,
} from './projectFileFormat';
import { rememberFileHandle, writeBlobToFile } from './saveFile';

/**
 * The `SourceVideo` fields a saved project persists alongside each video's
 * bytes — everything `extractMetadataFromBlob` cannot recover from the blob
 * alone (ESCSUITE-97): waveform peaks, take identity, and the flags a
 * consumer like `TimelineTrack` reads without re-deriving them. `id`/`name`/
 * `mimeType` are not repeated here — the file already carries them at the top
 * level of each `videos[i]` entry — and `size`/`thumbnailUrl` are excluded
 * because they are restored values, never trusted from the file: `size` is
 * always the restored blob's own `size`, and `thumbnailUrl` is always
 * rebuilt through `resolveThumbnailUrl` (ESCSUITE-96) or left unset, never
 * read from a saved string (review round 1: a `meta` object built by hand
 * could otherwise carry a stale or spoofed `blob:` handle straight through).
 * `Omit` rather than a hand-copied field list, so a future required
 * `SourceVideo` field fails to compile at the `meta` literal in `saveProject`
 * instead of silently never being persisted.
 *
 * Every field left is optional so an old save (or a video whose live
 * metadata never set one) still round-trips: `undefined` values are dropped
 * by `JSON.stringify` rather than written as `null`.
 */
export type SourceVideoMeta = Omit<
  SourceVideo,
  'id' | 'name' | 'mimeType' | 'size' | 'thumbnailUrl' | 'duration' | 'width' | 'height'
> &
  // Optional on disk: a value that is not usable is left out by `saveProject` (ESCSUITE-326).
  Partial<Pick<SourceVideo, 'duration' | 'width' | 'height'>>;

/**
 * A v1 `.veditor`: one JSON document with every source base64-encoded inside
 * it. Only read now: `saveProject` writes the v2 container
 * (`projectFileFormat.ts`, ESCSUITE-260), and `loadProject` still opens every
 * v1 file an older build wrote.
 */
export interface ProjectFile {
  version: number;
  project: Project;
  /**
   * The in/out points and markers (ESCSUITE-245). Beside `project`, not inside
   * it. Additive: absent on a file saved before the ticket, which loads with
   * no range and no markers. Validated by `parseProject` on the way in.
   */
  editor?: EditorBlock;
  videos: {
    id: string;
    name: string;
    mimeType: string;
    data: string; // Base64 encoded video data
    thumbnail?: string; // Base64 encoded thumbnail
    /**
     * The live `SourceVideo`'s own fields, written on save (ESCSUITE-97).
     * Additive: absent on a file saved before this ticket, or one written by
     * an older ESCAPEARTIST build, and `loadProject` falls back to
     * `extractMetadataFromBlob` exactly as it always has when it is missing.
     */
    meta?: SourceVideoMeta;
  }[];
}

/**
 * The version a v1 (JSON) `.veditor` declares. The writer produces v2
 * (`projectFileFormat.ts`); this is what the v1 loader accepts and what
 * `exportProjectMetadata`'s metadata-only JSON still says.
 */
const JSON_FILE_VERSION = 1;

/**
 * Decode one of a v1 file's base64 fields to a Blob. `where` names the field
 * (`videos[1].data`): text `atob` cannot decode is a damaged file, refused by
 * name like every other v1 refusal (ESCSUITE-298), not its `DOMException`.
 */
function base64ToBlob(base64: string, mimeType: string, where: string): Blob {
  let binaryString: string;
  try {
    binaryString = atob(base64);
  } catch {
    throw new ProjectFileError(`${where} is not base64`);
  }
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

/**
 * Save the project and the sources its timeline uses as a v2 `.veditor`
 * (ESCSUITE-260). The stored blobs are IndexedDB handles: they go into the
 * file by reference, so no source byte is read, and the only bytes built here
 * are the header and the index. There is no size budget. The file is limited
 * by the browser's download size, not by the format. Answers the quoted names
 * of the sources it left out because their media is no longer stored, as
 * `saveProjectToFile` does (ESCSUITE-696).
 */
export async function saveProject(
  project: Project,
  sourceVideos: SourceVideo[],
  onProgress?: (progress: number, message: string) => void,
  /** Handed in, as `sourceVideos` is, rather than read from the store here. */
  editor?: EditorBlock
): Promise<string[]> {
  const { blob, missing } = await buildProjectFile(project, sourceVideos, onProgress, editor);

  // Download file
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${project.name || 'project'}.veditor`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  onProgress?.(100, 'Project saved!');
  return missing;
}

/**
 * Save the project over the file `handle` names (ESCSUITE-470): the one it was
 * opened from, or one the save picker chose. The same bytes `saveProject`
 * downloads, written whole or not at all. Answers the quoted names of the
 * sources it left out, which only `leaveOutMissing` allows.
 */
export async function saveProjectToFile(
  handle: FileSystemFileHandle,
  project: Project,
  sourceVideos: SourceVideo[],
  onProgress?: (progress: number, message: string) => void,
  editor?: EditorBlock,
  /**
   * Leave out a used source with no stored bytes, as the download does, rather
   * than refuse (ESCSUITE-497). Only for a file the save picker just made:
   * Chromium's picker empties the chosen file as it is picked, so nothing in
   * it can be lost. A save over an existing project file never passes it.
   */
  { leaveOutMissing = false }: { leaveOutMissing?: boolean } = {}
): Promise<string[]> {
  // Every source's bytes, or nothing written: the download this replaces made
  // a new file and left the old one alone, but this writes over the file the
  // project came from, which may hold the only copy of a source this browser
  // no longer has (ESCSUITE-330, ESCSUITE-151).
  const { blob, missing } = await buildProjectFile(project, sourceVideos, onProgress, editor, {
    requireEverySource: !leaveOutMissing,
  });
  await writeBlobToFile(handle, blob);
  onProgress?.(100, 'Project saved!');
  return missing;
}

/**
 * The quoted names of the sources the timeline uses that a project file would
 * have no bytes for: one whose stored bytes are gone (by its name), or one the
 * library no longer lists (by its id). An overlay clip's empty id uses none.
 * An in-place Save asks this before it asks for anything else (ESCSUITE-497).
 */
export async function findMissingSources(project: Project, sourceVideos: SourceVideo[]): Promise<string[]> {
  const { usedVideos, missing } = usedSources(project, sourceVideos);
  for (const video of usedVideos) {
    if (!(await getVideo(video.id))) missing.push(`"${video.name}"`);
  }
  return missing;
}

/** The library entries the timeline uses, and the quoted ids of used sources it does not list. */
function usedSources(project: Project, sourceVideos: SourceVideo[]): { usedVideos: SourceVideo[]; missing: string[] } {
  const usedVideoIds = new Set(project.timeline.clips.map((c) => c.sourceVideoId));
  const usedVideos = sourceVideos.filter((v) => usedVideoIds.has(v.id));
  const listed = new Set(usedVideos.map((v) => v.id));
  const missing: string[] = [];
  for (const id of usedVideoIds) if (id && !listed.has(id)) missing.push(`"${id}"`);
  return { usedVideos, missing };
}

/** The `.veditor` both saves write, and the quoted names of the used sources it left out. */
async function buildProjectFile(
  project: Project,
  sourceVideos: SourceVideo[],
  onProgress: ((progress: number, message: string) => void) | undefined,
  editor: EditorBlock | undefined,
  /**
   * Refuse, naming them, when a source a clip uses has no stored bytes,
   * rather than leave it out of the file as the download always has.
   */
  { requireEverySource = false }: { requireEverySource?: boolean } = {}
): Promise<{ blob: Blob; missing: string[] }> {
  onProgress?.(0, 'Preparing project data...');

  // Used sources with no bytes to write: one the library no longer lists, or
  // one whose stored bytes are gone.
  const { usedVideos, missing } = usedSources(project, sourceVideos);

  const sources: ProjectFileSource[] = [];
  for (const video of usedVideos) {
    const videoData = await getVideo(video.id);
    if (!videoData) {
      missing.push(`"${video.name}"`);
      continue;
    }
    const thumbnail = await getThumbnail(video.id);

    // A value JSON cannot carry (Infinity and NaN become null) or the kit would refuse is left
    // out: absent means "probe it", which the loader and the kit both already do (ESCSUITE-326).
    const meta: SourceVideoMeta = {
      ...(isWritableDuration(video.duration) ? { duration: video.duration } : {}),
      ...(isUsableDimension(video.width) ? { width: video.width } : {}),
      ...(isUsableDimension(video.height) ? { height: video.height } : {}),
      frameRate: video.frameRate,
      frameRateSource: video.frameRateSource,
      mediaType: video.mediaType,
      source: video.source,
      recordedAt: video.recordedAt,
      waveformData: video.waveformData,
      // ESCSUITE-403, additive: an older build loads the file and ignores it.
      waveformSecondsPerPeak: video.waveformSecondsPerPeak,
      hasAudio: video.hasAudio,
      takeId: video.takeId,
      role: video.role,
      startOffset: video.startOffset,
      overlayPlacement: video.overlayPlacement,
      hasWebcam: video.hasWebcam,
    };

    sources.push({
      id: video.id,
      name: video.name,
      mimeType: video.mimeType,
      meta,
      blob: videoData.blob,
      thumbnail,
    });
  }

  if (requireEverySource && missing.length > 0) throw missingSourcesRefusal(missing);

  onProgress?.(90, 'Creating project file...');

  return { blob: new Blob(encodeProjectFile(project, editor, sources), { type: 'application/octet-stream' }), missing };
}

/**
 * A width or height a saved `meta` can be trusted for: a real, non-negative
 * finite number. Zero is valid — it is how an audio-only `SourceVideo` has
 * always recorded "no picture" (`extractAudioMetadata`) — so this only
 * catches what `JSON.parse` lets through that a live `SourceVideo` never
 * would: `null`, `NaN`, a negative number, or `Infinity` (review round 1).
 */
function isUsableDimension(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** A duration `saveProject` can write: a real, positive number of seconds (ESCSUITE-326). */
function isWritableDuration(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/**
 * Width/height from a saved `meta`, recovered from the blob when either is
 * not a usable number — the same "trust it unless it's broken" treatment
 * `resolveStoredDuration` gives `duration`. There is no dedicated probe for
 * dimensions alone, so recovery reuses the full blob probe and keeps only
 * the two fields that needed it.
 */
async function resolveMetaDimensions(
  blob: Blob,
  meta: SourceVideoMeta,
  savedData: { id: string; name: string; mimeType: string }
): Promise<{ width: number; height: number }> {
  if (isUsableDimension(meta.width) && isUsableDimension(meta.height)) {
    return { width: meta.width, height: meta.height };
  }
  const probed = await extractMetadataFromBlob(blob, savedData);
  return { width: probed.width, height: probed.height };
}

/** What either file version says about one source, beside its bytes. */
interface SourceEntry {
  id: string;
  name: string;
  mimeType: string;
  meta?: SourceVideoMeta;
}

/** The row already in the shared DB under a source's id, if there is one. */
type StoredSource = Awaited<ReturnType<typeof getVideo>>;

/** A file's contents once its sources are restored, before `loadProject` stamps `modified`. */
interface LoadedFile {
  project: Project;
  editor?: unknown;
  sourceVideos: SourceVideo[];
}

/**
 * A source's metadata, by the rules `restoreSource` explains: the file's own
 * `meta` when it has one, else the row already stored under this id, each
 * with its duration and dimensions recovered from the blob only when unusable;
 * else a full probe of the blob. Rejects when a probe it needed rejects.
 */
async function probeMetadata(entry: SourceEntry, blob: Blob, existing: StoredSource): Promise<SourceVideo> {
  if (entry.meta) {
    const duration = await resolveStoredDuration(blob, {
      ...entry.meta,
      name: entry.name,
    } as SourceVideo);
    const { width, height } = await resolveMetaDimensions(blob, entry.meta, entry);
    return {
      ...entry.meta,
      id: entry.id,
      name: entry.name,
      mimeType: entry.mimeType,
      size: blob.size,
      duration,
      width,
      height,
    };
  }
  if (existing) {
    const duration = await resolveStoredDuration(blob, existing.metadata);
    const { width, height } = await resolveMetaDimensions(blob, existing.metadata, existing.metadata);
    return { ...existing.metadata, duration, width, height };
  }
  return extractMetadataFromBlob(blob, entry);
}

/**
 * Give a restored source a waveform when neither the file nor the stored row
 * carried one (ESCSUITE-347). Only the importers ever computed one, so a
 * source from a file saved before ESCSUITE-97 (no `meta`), or one whose
 * import-time decode failed (`waveformData: []`), reopened without a waveform
 * for good, and was stored that way. A waveform already in hand is never
 * decoded again: the file's own first, then the stored row's. An image has no
 * audio to decode. A decode that rejects leaves `metadata` as it was: the
 * source loads, as it always did, just without a waveform.
 *
 * Each source is decoded once per browser (ESCSUITE-361). A decode that finds
 * no audio sets `waveformUnavailable`, and a stored row carrying it is not
 * decoded again. A source new to this browser is stored with whatever this
 * finds by the caller. A row already stored gets it written back here, into
 * its metadata only (`storeRebuiltWaveform`); a write-back that fails is
 * logged and the load goes on. A decode that rejects records nothing, so the
 * next load tries again. `extractWaveformData`'s whole-file fallback answers
 * no peaks, rather than rejecting, for a decode it could not run (no
 * AudioContext, out of memory), so such a failure is also marked; re-importing
 * the file clears the marker.
 */
async function restoreWaveform(metadata: SourceVideo, blob: Blob, existing: StoredSource): Promise<void> {
  // The marker is this browser's own record, never a file's: a `meta` that
  // carries one (hand-edited, since `saveProject` never writes it) must not
  // stop a source new to this browser from being decoded.
  delete metadata.waveformUnavailable;
  if (metadata.waveformData?.length) return;
  if (metadata.mediaType === 'image' || metadata.mimeType.startsWith('image/')) return;
  const stored = existing?.metadata;
  if (stored?.waveformData?.length) {
    metadata.waveformData = stored.waveformData;
    // The timing goes with the peaks it describes, or not at all.
    if (stored.waveformSecondsPerPeak !== undefined) metadata.waveformSecondsPerPeak = stored.waveformSecondsPerPeak;
    else delete metadata.waveformSecondsPerPeak;
    metadata.hasAudio = metadata.hasAudio === true || stored.hasAudio;
    return;
  }
  if (stored?.waveformUnavailable) {
    metadata.waveformUnavailable = true;
    return;
  }
  let decoded: Awaited<ReturnType<typeof extractWaveformData>>;
  try {
    // A present row is decoded from its own bytes, which are what playback and
    // export read, so the waveform written back describes the row it lands in.
    decoded = await extractWaveformData(existing?.blob ?? blob);
  } catch (error) {
    console.warn(`Could not rebuild the waveform for "${metadata.name}":`, error);
    return;
  }
  const { peaks, hasAudio, secondsPerPeak } = decoded;
  if (peaks.length === 0) {
    metadata.waveformUnavailable = true;
  } else {
    metadata.waveformData = peaks;
    if (secondsPerPeak !== undefined) metadata.waveformSecondsPerPeak = secondsPerPeak;
    else delete metadata.waveformSecondsPerPeak;
    // A rebuilt waveform never downgrades a `true` already recorded: a decode's
    // `hasAudio` is only a silence check (a quiet take still has audio; see takeImport.ts).
    metadata.hasAudio = metadata.hasAudio === true || hasAudio;
  }
  if (!existing) return;
  const writeBack =
    peaks.length === 0
      ? { waveformUnavailable: true }
      : {
          waveformData: peaks,
          ...(secondsPerPeak !== undefined ? { waveformSecondsPerPeak: secondsPerPeak } : {}),
          hasAudio: stored?.hasAudio === true || hasAudio,
        };
  await storeRebuiltWaveform(metadata.id, writeBack).catch((error) => {
    console.warn(`Could not store the rebuilt waveform for "${metadata.name}":`, error);
  });
}

/**
 * Restore one source from either file version (ESCSUITE-260): `blob` is the
 * source's bytes, decoded from v1 base64 or sliced out of a v2 payload, and
 * `thumbnail` likewise. One helper for both versions, so the metadata
 * recovery and the identity rules below cannot drift between them.
 *
 * `existing` is the row already stored under this id, looked up by the
 * caller. A `.veditor` load restores the bytes ARTIST needs; it is not
 * authority over metadata it does not own (ESCSUITE-151). It decides two
 * things below: which five fields describe CRAFT's take identity, and whether
 * this source's bytes and thumbnail are written to the DB at all.
 */
async function restoreSource(
  /** The entry's place in the file's `videos`, for naming it in a refusal. */
  i: number,
  entry: SourceEntry,
  blob: Blob,
  thumbnail: Blob | undefined,
  existing: StoredSource,
  /** Every id this load has stored so far; `restoreSources` deletes them if the load fails. */
  written: string[]
): Promise<SourceVideo> {
  // A file saved since ESCSUITE-97 carries the live SourceVideo's own
  // fields in `meta`: waveform peaks, take identity, the real frame rate.
  // Those are trusted in preference to a blob probe. But `meta` came out of
  // `JSON.parse`, not the type checker: a hand-edited or corrupted file can
  // still carry a `duration`/`width`/`height` that is not a usable number
  // (review round 1), so each is validated and, only when it fails, recovered
  // from the blob rather than stored unquestioned. The common case, a `meta`
  // written by this same `saveProject`, never touches the blob at all. This
  // runs the same way whether or not `existing` is set: a present source's
  // own duration, dimensions and waveform are still worth restoring from the
  // file being reopened. Review round 1 tried reusing `existing.metadata`
  // wholesale instead, which silently dropped a reopened CRAFT take's
  // waveform (CRAFT never computes one) and let a stored non-finite duration
  // bypass this same recovery.
  //
  // An older file has no `meta` at all. If this id is already in the shared
  // DB, the stored record is still strictly more than a blob probe can ever
  // recover (waveform peaks, `hasAudio`, `recordedAt`), so it is trusted over
  // re-probing (review round 2). "Trusted" still means run through the same
  // `resolveStoredDuration`/`resolveMetaDimensions` recovery the `meta`
  // branch uses, not copied unquestioned: the stored record can itself carry
  // a `duration: Infinity` or an unusable dimension (review round 3). Only a
  // source this DB has never heard of falls back to reconstructing
  // everything from the blob, through `extractMetadataFromBlob`.
  //
  // A probe that rejects (a source the browser cannot decode, or ESCSUITE-249's
  // metadata deadline) is refused by name, with the probe's own sentence as
  // its cause (ESCSUITE-302), inside `restoreSources`' rollback.
  const at = `videos[${i}] ("${entry.name}")`;
  let metadata: SourceVideo;
  try {
    metadata = await probeMetadata(entry, blob, existing);
  } catch (error) {
    throw new ProjectFileError(`${at} could not be decoded`, { cause: error });
  }
  // Before the row is written below, so a source new to this browser is stored
  // with the rebuilt waveform and the next reopen does not decode it again.
  await restoreWaveform(metadata, blob, existing);

  // A stored thumbnail (below) is the only legitimate source of a live
  // `thumbnailUrl`, never a value that arrived in the file itself. `meta` is
  // typed to exclude `thumbnailUrl`, but nothing stops a hand-edited file
  // from smuggling one in through the spread above, and it must not reach
  // IndexedDB via `storeVideo` (ESCSUITE-96 is exactly the failure a stale
  // `blob:` handle in storage causes) or survive into the returned
  // `SourceVideo` when the file has no real thumbnail (review round 1).
  delete metadata.thumbnailUrl;

  if (existing) {
    // CRAFT's take identity belongs to whatever is already stored under this
    // id, never to the file: these five fields are the only ones
    // `source: 'recording'` means anything for (apps/craft/src/core/storage.ts),
    // and a `.veditor` carrying an identical-looking `meta` must not be able
    // to assert them over what CRAFT, or an earlier load, actually wrote
    // (ESCSUITE-151).
    metadata.source = existing.metadata.source;
    metadata.takeId = existing.metadata.takeId;
    metadata.role = existing.metadata.role;
    metadata.startOffset = existing.metadata.startOffset;
    metadata.overlayPlacement = existing.metadata.overlayPlacement;
    // A `blob:` handle never survives a reload on its own (ESCSUITE-96), so
    // it is refreshed from what is actually stored. The file's own thumbnail
    // is not written for an id already present.
    metadata.thumbnailUrl = await resolveThumbnailUrl(entry.id);
  } else {
    // Not in the shared DB, so restoring it resurrects a copy under an
    // identity CRAFT no longer recognises as live. `source: 'recording'`
    // would put a take the user deleted in CRAFT back into CRAFT's library,
    // and `takeId`/`role`/`startOffset`/`overlayPlacement` describe a take
    // group this copy is not part of (ESCSUITE-151). Cleared outright, not
    // set to `'import'`: ARTIST's own importers never write a `source`.
    delete metadata.source;
    delete metadata.takeId;
    delete metadata.role;
    delete metadata.startOffset;
    delete metadata.overlayPlacement;

    // A write that rejects is refused by name (ESCSUITE-302): a quota error,
    // read through `error.cause ?? error`, in the media library's own quota
    // sentence; storage the browser will not open as "Storage is blocked in
    // this browser." (ESCSUITE-414); anything else as "could not be stored".
    // The write's own error is the cause, and `restoreSources` still rolls
    // back what was written.
    try {
      await storeVideo(entry.id, blob, metadata);
      // Recorded as soon as the row exists, so a thumbnail write that fails
      // next still rolls this video back.
      written.push(entry.id);
      if (thumbnail) {
        await storeThumbnail(entry.id, thumbnail);
        metadata.thumbnailUrl = await resolveThumbnailUrl(entry.id);
      }
    } catch (error) {
      const reason = isQuotaExceeded(error)
        ? `: ${STORAGE_QUOTA_MESSAGE}`
        : isStorageUnavailable(error)
          ? `: ${STORAGE_BLOCKED_MESSAGE}`
          : '';
      throw new ProjectFileError(`${at} could not be stored${reason}`, { cause: error });
    }
  }

  return metadata;
}

/**
 * Delete every source this load stored, best-effort, each on its own: one that
 * cannot be deleted is warned about and left. It is unreferenced, and
 * ESCSUITE-268's "files from earlier sessions" list offers it for removal.
 * Only ids this call stored are ever here, so a source that was present before
 * the load is never touched.
 */
async function rollBack(written: string[]): Promise<void> {
  for (const id of written) {
    try {
      await deleteVideo(id);
    } catch (error) {
      console.warn(`Could not remove source ${id} after a project load failed:`, error);
    }
  }
}

/**
 * Refuses, before any source is written, a project `parseProject` refuses: a
 * hand-edited file, or one a newer editor wrote. Both loaders call it ahead of
 * `restoreSources`, so a refused project leaves nothing in the shared DB and
 * has nothing to roll back; it used to be judged by the hook only after every
 * new source had been stored. The reason is the one `parseProject` gives, shown
 * as "Failed to load project: <reason>". The project is still handed back
 * unmigrated: `useProjectActions` runs `parseProject` again on what this
 * returns, as the host's `LOAD_PROJECT` path does, and takes the migrated
 * project from there.
 */
function assertProjectParses(project: unknown, editor: unknown): void {
  const parsed = parseProject(project, editor);
  if (!parsed.ok) throw new ProjectFileError(parsed.reason);
}

/**
 * The restore loop both file versions share, with its progress reports. A
 * throw anywhere in it (a write, a thumbnail write, a metadata probe, a v1
 * source's base64) rolls back what this load stored, revokes the thumbnail
 * URLs it minted, then rethrows the original error (ESCSUITE-260).
 */
async function restoreSources(
  count: number,
  restoreOne: (i: number, written: string[]) => Promise<SourceVideo>,
  onProgress?: (progress: number, message: string) => void
): Promise<SourceVideo[]> {
  onProgress?.(10, 'Restoring videos...');
  const restored: SourceVideo[] = [];
  const written: string[] = [];
  try {
    for (let i = 0; i < count; i++) {
      onProgress?.(10 + ((i + 1) / count) * 80, `Restoring video ${i + 1}/${count}...`);
      restored.push(await restoreOne(i, written));
    }
  } catch (error) {
    await rollBack(written);
    // Nothing will own the handles minted so far: a rolled-back source's
    // points at a deleted row, and a present source's is never handed on.
    revokeSourceThumbnails(restored);
    throw error;
  }
  return restored;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function refuse(reason: string): never {
  throw new ProjectFileError(reason);
}

/**
 * A v1 file's text, read into the shape `loadJsonFile` walks, or refused by
 * name (ESCSUITE-298): every refusal is a `ProjectFileError`, shown as
 * "Failed to load project: <reason>", as the v2 reader's are. It used to throw
 * whatever `JSON.parse` or a property read on a malformed value threw. Only
 * what the loader reads is checked, before anything is written: the top level,
 * `project` being an object (`parseProject` then judges it), `videos` being a
 * list of entries with a string `id`, `name`, `mimeType` and `data`, a
 * `thumbnail` that is a string and a `meta` that is an object when present,
 * and no id listed twice, which v2 refuses too. A `null` thumbnail or meta is
 * absent, as it always was; whether `data` and `thumbnail` decode is checked
 * as each source is restored (`base64ToBlob`), inside the rollback.
 */
function readJsonFile(text: string): ProjectFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    refuse('the file is not valid JSON');
  }
  if (!isRecord(parsed)) refuse('the file is not a project file');
  if ((parsed.version as number) > JSON_FILE_VERSION) {
    refuse(`the file names format version ${String(parsed.version)}, and a JSON project file is version ${JSON_FILE_VERSION}`);
  }
  if (!isRecord(parsed.project)) refuse('project must be an object');
  if (!Array.isArray(parsed.videos)) refuse('videos must be a list');
  const ids = new Set<string>();
  parsed.videos.forEach((video: unknown, i) => {
    const at = `videos[${i}]`;
    if (!isRecord(video)) refuse(`${at} must be an object`);
    for (const field of ['id', 'name', 'mimeType', 'data']) {
      if (typeof video[field] !== 'string') refuse(`${at}.${field} must be a string`);
    }
    if (video.thumbnail != null && typeof video.thumbnail !== 'string') refuse(`${at}.thumbnail must be a string`);
    if (video.meta != null && !isRecord(video.meta)) refuse(`${at}.meta must be an object`);
    const id = video.id as string;
    if (ids.has(id)) refuse(`the file lists source "${id}" twice`);
    ids.add(id);
  });
  return parsed as unknown as ProjectFile;
}

/**
 * A v1 file: one JSON document with every source base64-encoded inside it.
 * Unchanged since before ESCSUITE-260 except that each source now goes
 * through the shared `restoreSource`, the project is validated before any of
 * them is stored, and a damaged file is refused by name (`readJsonFile`,
 * ESCSUITE-298).
 */
async function loadJsonFile(
  file: File,
  onProgress?: (progress: number, message: string) => void
): Promise<LoadedFile> {
  const projectFile = readJsonFile(await readOrRefuse(() => file.text()));
  const editor = recoverSavedRange(projectFile.editor);
  assertProjectParses(projectFile.project, editor);

  const sourceVideos = await restoreSources(
    projectFile.videos.length,
    async (i, written) => {
      const videoData = projectFile.videos[i];
      const blob = base64ToBlob(videoData.data, videoData.mimeType, `videos[${i}].data`);
      // v1 never recorded a thumbnail's type; every one ESCAPEARTIST wrote was a JPEG.
      const thumbnail = videoData.thumbnail
        ? base64ToBlob(videoData.thumbnail, 'image/jpeg', `videos[${i}].thumbnail`)
        : undefined;
      return restoreSource(i, videoData, blob, thumbnail, await getVideo(videoData.id), written);
    },
    onProgress
  );
  return { project: projectFile.project, editor, sourceVideos };
}

/**
 * Refuses, before anything is written, a v2 load whose new media will not fit
 * in what the browser says is free (ESCSUITE-260). A source already stored
 * writes nothing (ESCSUITE-151) and is not counted. The sum is exact, so no
 * margin is added. The estimate is approximate and per-browser, so a load
 * that passes can still fail while writing; `restoreSources`' rollback covers
 * that. With no `navigator.storage.estimate`, the shared helper answers all
 * zeros. A quota of 0 means nothing was measured, and the check is skipped
 * rather than refusing every load; so is an estimate that rejects. A negative
 * `available` (usage already over quota) counts as nothing free.
 */
async function assertRoomFor(index: ProjectFileIndex, existing: StoredSource[]): Promise<void> {
  const needed = index.videos.reduce(
    (sum, video, i) => (existing[i] ? sum : sum + video.data.length + (video.thumbnail?.length ?? 0)),
    0
  );
  let estimate: Awaited<ReturnType<typeof getStorageEstimate>>;
  try {
    estimate = await getStorageEstimate();
  } catch (error) {
    console.warn('Could not read the storage estimate; loading without the free-space check:', error);
    return;
  }
  const { quota, available } = estimate;
  const free = Math.max(0, available);
  if (quota > 0 && needed > free) {
    throw new ProjectFileError(
      `This project needs ${formatSize(needed)} of storage and this browser has ${formatSize(free, { round: 'down' })} free.`
    );
  }
}

/**
 * A v2 container (ESCSUITE-260). The ranges, the project and the free space
 * are checked before anything is written, and each part is a lazy slice of `file`, handed straight to
 * storage and to the metadata probes. A source never enters the JS heap.
 */
async function loadContainer(
  file: File,
  index: ProjectFileIndex,
  payloadStart: number,
  onProgress?: (progress: number, message: string) => void
): Promise<LoadedFile> {
  assertRangesTile(index, payloadStart, file.size);
  const editor = recoverSavedRange(index.editor);
  assertProjectParses(index.project, editor);
  const existing = await Promise.all(index.videos.map((video) => getVideo(video.id)));
  await assertRoomFor(index, existing);

  const sourceVideos = await restoreSources(
    index.videos.length,
    async (i, written) => {
      const video = index.videos[i];
      const blob = sliceRange(file, payloadStart, video.data, video.mimeType);
      const thumbnail = video.thumbnail
        ? sliceRange(file, payloadStart, video.thumbnail, video.thumbnail.mimeType)
        : undefined;
      return restoreSource(i, video, blob, thumbnail, existing[i], written);
    },
    onProgress
  );
  return { project: index.project, editor, sourceVideos };
}

/**
 * Load a project from a `.veditor` file of either version. The first 16 bytes
 * decide: a v2 header goes through the index and slices, and anything else
 * takes the v1 path. A file of either version this refuses throws
 * `ProjectFileError` (ESCSUITE-260, ESCSUITE-298).
 */
export async function loadProject(
  file: File,
  onProgress?: (progress: number, message: string) => void
): Promise<{ project: Project; sourceVideos: SourceVideo[]; editor?: unknown }> {
  onProgress?.(0, 'Reading project file...');

  const container = await readProjectFileIndex(file);
  const loaded = container
    ? await loadContainer(file, container.index, container.payloadStart, onProgress)
    : await loadJsonFile(file, onProgress);

  onProgress?.(95, 'Finalizing...');

  const project: Project = {
    ...loaded.project,
    modified: Date.now(),
  };

  onProgress?.(100, 'Project loaded!');

  // The empty range from older saves has been cleared. The hook's own
  // `parseProject` still migrates the project and clamps the editor block.
  return { project, sourceVideos: loaded.sourceVideos, editor: loaded.editor };
}

/**
 * Extract metadata from a blob (handles video, image, and audio)
 */
export async function extractMetadataFromBlob(
  blob: Blob,
  savedData: { id: string; name: string; mimeType: string }
): Promise<SourceVideo> {
  const mimeType = savedData.mimeType;

  if (mimeType.startsWith('image/')) {
    return new Promise((resolve, reject) => {
      const img = document.createElement('img');
      const url = URL.createObjectURL(blob);
      img.src = url;

      img.onload = () => {
        const metadata: SourceVideo = {
          id: savedData.id,
          name: savedData.name,
          duration: 5, // Default image duration
          width: img.naturalWidth,
          height: img.naturalHeight,
          frameRate: 1,
          frameRateSource: 'assumed',
          mimeType,
          size: blob.size,
          mediaType: 'image',
        };
        URL.revokeObjectURL(url);
        resolve(metadata);
      };

      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(`Failed to load image: ${savedData.name}`));
      };
    });
  }

  if (mimeType.startsWith('audio/')) {
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    const url = URL.createObjectURL(blob);
    audio.src = url;

    // Routed through the same probe `extractAudioMetadata` uses (ESCSUITE-97):
    // a headerless ESCAPECRAFT WebM reports `Infinity` on `loadedmetadata`,
    // and a save/reopen round trip through this fallback must not
    // reintroduce that after the duration-probe work removed it elsewhere.
    const duration = await loadMediaDuration(audio, url, savedData.name, 'audio');

    return {
      id: savedData.id,
      name: savedData.name,
      duration,
      width: 0,
      height: 0,
      frameRate: 0,
      frameRateSource: 'assumed',
      mimeType,
      size: blob.size,
      mediaType: 'audio',
    };
  }

  // Default: treat as video
  const video = document.createElement('video');
  video.preload = 'metadata';

  const url = URL.createObjectURL(blob);
  video.src = url;

  const { duration, width, height } = await loadVideoDurationAndSize(video, url, savedData.name);

  return {
    id: savedData.id,
    name: savedData.name,
    duration,
    width,
    height,
    frameRate: 30,
    frameRateSource: 'assumed',
    mimeType,
    size: blob.size,
  };
}

/** A `.veditor` in the open and save pickers' type lists. */
export const PROJECT_FILE_TYPE = {
  description: 'Video Editor Project',
  accept: { 'application/octet-stream': ['.veditor'] },
};

/**
 * The part of the File System Access API `showOpenProjectDialog` uses. The DOM
 * lib does not declare `showOpenFilePicker` (Chromium only), so it is typed here.
 */
interface WindowWithOpenFilePicker extends Window {
  showOpenFilePicker(options: {
    types: { description: string; accept: Record<string, string[]> }[];
  }): Promise<FileSystemFileHandle[]>;
}

/**
 * Show native file picker for loading project
 */
export async function showOpenProjectDialog(): Promise<File | null> {
  // Try File System Access API first (modern browsers)
  if ('showOpenFilePicker' in window) {
    try {
      const [handle] = await (window as WindowWithOpenFilePicker).showOpenFilePicker({
        types: [PROJECT_FILE_TYPE],
      });
      const file = await handle.getFile();
      // So Save can write back over it (ESCSUITE-470).
      rememberFileHandle(file, handle);
      return file;
    } catch (e) {
      // Cancel is a complete answer. A second picker could consume the
      // next Open, or never answer if the first one used up activation.
      if ((e as Error)?.name === 'AbortError') return null;
      console.warn(navigator.userActivation?.isActive === false
        ? 'File picker failed without activation for a fallback'
        : 'File picker failed, falling back to input element');
    }
  }

  // A blocked click dispatches neither change nor cancel. Older browsers
  // without userActivation keep their fallback and can retry a silent pick.
  if (navigator.userActivation?.isActive === false) return null;
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    // The extension is what filters: a v2 file is binary (ESCSUITE-260), and a
    // v1 file an older build wrote carries the same extension.
    input.accept = '.veditor';

    input.onchange = () => {
      const file = input.files?.[0] || null;
      resolve(file);
    };

    input.oncancel = () => {
      resolve(null);
    };

    input.click();
  });
}

/**
 * Export just the project metadata (without video data) for lightweight sharing
 */
export function exportProjectMetadata(project: Project): string {
  const metadata = {
    version: JSON_FILE_VERSION,
    project,
    exportedAt: Date.now(),
  };

  return JSON.stringify(metadata, null, 2);
}

/**
 * Import project metadata (requires videos to already be loaded)
 */
export function importProjectMetadata(
  json: string,
  sourceVideos: SourceVideo[]
): Project {
  const data = JSON.parse(json);

  // Validate that all referenced videos exist
  const videoIds = new Set(sourceVideos.map((v) => v.id));
  const missingVideos = data.project.timeline.clips.filter(
    (c: Clip) => !videoIds.has(c.sourceVideoId)
  );

  if (missingVideos.length > 0) {
    throw new Error(
      `Missing videos for ${missingVideos.length} clip(s). Please load the source videos first.`
    );
  }

  return {
    ...data.project,
    modified: Date.now(),
  };
}
