// The recordings already in storage: playing one back, downloading it, sending
// it to the editor, deleting it.
//
// The five handlers are plain functions, recreated on every render, exactly as
// they were inline. Memoising them now would change how often the sidebar and
// the playback dialog re-render, which is a behaviour change dressed as a
// cleanup — so they stay as they are. The hook's one effect is the unmount
// cleanup that revokes the live playback URL (ESCSUITE-229).
import { useEffect, useRef, useState } from 'react';
import { deleteVideo, getVideoBlob, createBlobUrl, revokeBlobUrl } from '../core/storage';
import { analytics } from '../utils/analytics';
import { downloadBlob } from '../utils/downloadBlob';
import { sendToEditor } from '../utils/sendToEditor';
import { recordedFileName } from '../utils/recordingFormat';
import { DELETE_FAILED, RECORDING_UNAVAILABLE } from '../utils/notices';
import type { Recording } from '../store/types';

export interface RecordingLibraryDeps {
  /** The list as the store holds it — read for the played recording's duration. */
  recordings: Recording[];
  removeRecording: (id: string) => void;
  /**
   * Re-read the storage headroom. Deleting is the remedy a storage-blocked
   * Record button recommends, so it has to be re-measured here or the button
   * stays disabled after the user has done what it asked.
   */
  refreshStorageSpace: () => Promise<void>;
  /** The app's one notice channel — see "Errors and notices" in CLAUDE.md. */
  setNotice: (notice: string | null) => void;
}

export interface RecordingLibrary {
  /** Object URL of the recording being played back, or null when the dialog is closed. */
  playbackUrl: string | null;
  playbackName: string;
  playbackDuration: number;
  playbackMediaType: 'video' | 'audio';
  handleDeleteRecording: (id: string) => Promise<void>;
  handleSendToEditor: (id: string) => void;
  handlePlayRecording: (id: string, name: string) => Promise<void>;
  handleClosePlayback: () => void;
  handleDownload: (id: string, name: string, createdAt: number) => Promise<void>;
}

export function useRecordingLibrary({
  recordings,
  removeRecording,
  refreshStorageSpace,
  setNotice,
}: RecordingLibraryDeps): RecordingLibrary {
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [playbackName, setPlaybackName] = useState<string>('');
  const [playbackDuration, setPlaybackDuration] = useState<number>(0);
  const [playbackMediaType, setPlaybackMediaType] = useState<'video' | 'audio'>('video');

  // The one live playback handle, written synchronously where it is minted and
  // nulled where it is revoked (ESCSUITE-229). The `playbackUrl` state is a
  // closure value: two clicks before a re-render both read `null`, both mint,
  // and the first would never be revoked. Every revoke goes through this ref.
  const liveUrlRef = useRef<string | null>(null);
  // Which Play owns the dialog: the latest click wins, an earlier read landing
  // afterwards revokes what it minted instead of showing it.
  const playTokenRef = useRef(0);

  const revokeLiveUrl = () => {
    if (liveUrlRef.current) {
      revokeBlobUrl(liveUrlRef.current);
      liveUrlRef.current = null;
    }
  };

  // The dialog can be open when the app unmounts (the ESCSUITE-212 crash path).
  // Bumping the token first makes a read still parked at unmount land stale.
  useEffect(
    () => () => {
      playTokenRef.current++;
      revokeLiveUrl();
    },
    [],
  );

  // Delete a recording, and the companions that belong to it
  const handleDeleteRecording = async (id: string) => {
    // A take is one thing to delete even when it is several files: deleting the
    // screen part takes its companion parts — webcam, microphone, system audio,
    // whichever this take has — with it, cascading on takeId. Deleting a
    // companion alone deletes only that companion — the primary keeps its
    // takeId and renders as a plain take (see `utils/takeOrder.ts`), so
    // nothing is rewritten.
    //
    // Companions go first and the primary last, each in its own try/catch: a
    // `deleteVideo` that throws partway through used to leave whatever came
    // after it undeleted, and doing the primary first could leave a
    // primary-less companion behind it — a webcam file with no take, taking
    // room the user thought they had freed. One throw costs one file rather
    // than the rest of the cascade, and is worth one notice rather than an
    // unhandled rejection at this call site.
    const companions = recordings.filter((r) => r.takeId === id && r.id !== id);

    let failed = false;
    for (const companion of companions) {
      try {
        await deleteVideo(companion.id);
        removeRecording(companion.id);
      } catch (error) {
        failed = true;
        console.error(`Could not delete companion recording ${companion.id}:`, error);
      }
    }
    try {
      await deleteVideo(id);
      removeRecording(id);
      // Reports the row the user actually asked to delete — once, regardless
      // of how many companions the cascade above took with it.
      analytics.recordingDeleted();
    } catch (error) {
      failed = true;
      console.error(`Could not delete recording ${id}:`, error);
    }

    if (failed) {
      setNotice(DELETE_FAILED);
    }
    // Never rejects — see the store action.
    void refreshStorageSpace();
  };

  // Send recording to ESCAPEARTIST (or the host, when embedded)
  const handleSendToEditor = (id: string) => {
    sendToEditor(id);
  };

  // Play a recording
  const handlePlayRecording = async (id: string, name: string) => {
    // Clean up any existing playback
    revokeLiveUrl();
    const token = ++playTokenRef.current;

    const blob = await getVideoBlob(id);
    if (token !== playTokenRef.current) {
      // A later click owns the dialog. Mint-and-revoke keeps this call's
      // accounting trivially balanced: nothing it made outlives it.
      if (blob) revokeBlobUrl(createBlobUrl(blob));
      return;
    }
    if (blob) {
      const url = createBlobUrl(blob);
      liveUrlRef.current = url;
      setPlaybackUrl(url);
      setPlaybackName(name);
      // Pass known duration so the player doesn't depend on WebM metadata
      const recording = recordings.find(r => r.id === id);
      setPlaybackDuration(recording?.duration || 0);
      setPlaybackMediaType(recording?.mediaType === 'audio' ? 'audio' : 'video');
    } else {
      // The row is drawn from metadata the store still holds, but the bytes
      // it names are gone — most commonly a delete from ARTIST's media
      // library in another tab, which removes the shared IndexedDB row
      // without telling this one. Silence here was indistinguishable from a
      // dialog that just never opened (ESCSUITE-146); the same missing blob
      // already raises a notice from "Upload to host".
      //
      // The three fields are cleared rather than left standing: the URL
      // above was just revoked, so a stale value here would be a dead
      // `blob:` handle behind whatever dialog was already open.
      setPlaybackUrl(null);
      setPlaybackName('');
      setPlaybackDuration(0);
      setPlaybackMediaType('video');
      setNotice(RECORDING_UNAVAILABLE);
      void refreshStorageSpace();
    }
  };

  // Close playback
  const handleClosePlayback = () => {
    // A Play still reading must not reopen the dialog the user just closed.
    playTokenRef.current++;
    revokeLiveUrl();
    setPlaybackUrl(null);
    setPlaybackName('');
    // The duration goes with the other two. Left standing, it was handed to
    // the *next* recording opened whose own duration could not be found.
    setPlaybackDuration(0);
    setPlaybackMediaType('video');
  };

  // Download a recording as it is stored (instant — a WebM is already fixed during save)
  const handleDownload = async (id: string, name: string, createdAt: number) => {
    const blob = await getVideoBlob(id);
    if (!blob) {
      // Same missing-blob fact as handlePlayRecording's else — see there.
      setNotice(RECORDING_UNAVAILABLE);
      void refreshStorageSpace();
      return;
    }

    analytics.recordingDownloaded();
    // The same anchor the MP4 path uses, deferred revoke included.
    downloadBlob(blob, recordedFileName(name, createdAt, blob.type));
  };

  return {
    playbackUrl,
    playbackName,
    playbackDuration,
    playbackMediaType,
    handleDeleteRecording,
    handleSendToEditor,
    handlePlayRecording,
    handleClosePlayback,
    handleDownload,
  };
}
