import { create } from 'zustand';
import type {
  RecorderStore,
  RecordingState,
  RecordingConfig,
  EnvironmentCapabilities,
  DetailedCapabilities,
  Mp4Support,
  AudioLevels,
  Recording,
} from './types';
import { defaultConfig } from './types';
import {
  getRecordingsMetadata,
  getThumbnail,
  createBlobUrl,
  revokeBlobUrl,
  hasSpaceForRecording,
} from '../core/storage';
import { orderTakes } from '../utils/takeOrder';
import { readDevicePreferences, storeDevicePreferences } from '../core/captureDevices';
import { readSpeakerNotes, storeSpeakerNotes } from '../core/speakerNotes';

/**
 * What one take is assumed to cost, for the storage headroom check.
 *
 * There is no way to know before the fact, and `hasSpaceForRecording` applies
 * its own buffer and its own relative floor on top, so this is a working
 * figure rather than an estimate.
 */
const ESTIMATED_RECORDING_BYTES = 50 * 1024 * 1024;

/** The newest `refreshStorageSpace()` call; an older one's answer is dropped. */
let latestSpaceReading = 0;

/**
 * What a separate-tracks take is assumed to cost, as a multiple of a plain one.
 *
 * Two `VideoEncoder`s each carry their own bitrate — the webcam is fewer pixels
 * but VP9 is configured per encoder, not per take — so double is the honest
 * working figure for the two video parts, which dominate the total. The mode
 * can also write up to two audio companions (microphone, system audio), but
 * those are Opus at a fraction of a video bitrate — a rounding error next to
 * the two video parts, not worth a factor of their own. `hasSpaceForRecording`
 * applies its own buffer and relative floor on top of whatever this asks for.
 */
const SEPARATE_TRACKS_SIZE_FACTOR = 2;

/** Which `loadRecordings` call started last, and which one the library shows. */
let lastLoadStarted = 0;
let lastLoadShown = 0;

/**
 * A URL for a recording's stored thumbnail, or undefined when it has none or
 * it cannot be read. Never rejects (ESCSUITE-705): a thumbnail is decoration,
 * and one that failed used to hide every recording in the library.
 */
async function readThumbnailUrl(id: string): Promise<string | undefined> {
  try {
    const blob = await getThumbnail(id);
    return blob && createBlobUrl(blob);
  } catch (error) {
    console.warn("Could not read a recording's thumbnail:", id, error);
    return undefined;
  }
}

/**
 * Free the thumbnail URLs of rows that are going away. The prefix guard is
 * what a mint through `createBlobUrl` always produces — nothing else stored
 * here ever will be — so it does nothing on a recording with no thumbnail.
 */
function revokeThumbnails(recordings: Recording[]): void {
  for (const { thumbnailUrl } of recordings) {
    if (thumbnailUrl?.startsWith('blob:')) revokeBlobUrl(thumbnailUrl);
  }
}

export const useRecorderStore = create<RecorderStore>((set, get) => ({
  // Initial state
  state: 'idle',
  config: defaultConfig,
  capabilities: {
    screenCapture: false,
    webcam: false,
    microphone: false,
    systemAudio: false,
    mediaRecorder: false,
  },
  detailedCapabilities: {
    screenCapture: { available: false, reason: 'api_not_supported', message: 'Checking...' },
    webcam: { available: false, reason: 'api_not_supported', message: 'Checking...' },
    microphone: { available: false, reason: 'api_not_supported', message: 'Checking...' },
    systemAudio: { available: false, reason: 'api_not_supported', message: 'Checking...' },
    mediaRecorder: { available: false, reason: 'api_not_supported', message: 'Checking...' },
  },
  capabilitiesReady: false,
  // Nothing is claimed about MP4 until the codec probe has answered.
  mp4Support: { state: 'checking', supported: false, audio: false },
  recordings: [],
  savedTakeId: null,
  notice: null,
  systemAudioShared: true,
  hasStorageSpace: true,
  hasSeparateTracksSpace: true,

  // Current recording data
  currentDuration: 0,
  countdownValue: 0,
  audioLevels: { microphone: 0, system: 0 },

  devicePreferences: readDevicePreferences(),

  speakerNotes: readSpeakerNotes(),

  takeMarks: [],

  // Streams
  screenStream: null,
  webcamStream: null,

  captureRegion: null,
  framing: null,

  // Actions
  setConfig: (config: Partial<RecordingConfig>) =>
    set((state) => ({
      config: { ...state.config, ...config },
    })),

  setDevicePreferences: (preferences) => {
    const devicePreferences = { ...get().devicePreferences, ...preferences };
    storeDevicePreferences(devicePreferences);
    set({ devicePreferences });
  },

  setSpeakerNotes: (speakerNotes) => {
    storeSpeakerNotes(speakerNotes);
    set({ speakerNotes });
  },

  setTakeMarks: (takeMarks: number[]) => set({ takeMarks }),

  setCapabilities: (capabilities: EnvironmentCapabilities) =>
    set({ capabilities }),

  setDetailedCapabilities: (detailedCapabilities: DetailedCapabilities) =>
    set({ detailedCapabilities }),

  setCapabilitiesReady: (capabilitiesReady: boolean) =>
    set({ capabilitiesReady }),

  setMp4Support: (mp4Support: Mp4Support) =>
    set({ mp4Support }),

  setNotice: (notice: string | null) =>
    set({ notice }),

  setSystemAudioShared: (systemAudioShared: boolean) =>
    set({ systemAudioShared }),

  refreshStorageSpace: async () => {
    // Two readings can be in flight at once, and the browser may answer them in
    // either order. Only the one asked for last is written (ESCSUITE-703): an
    // earlier one measured the disk before whatever prompted the later one.
    const reading = ++latestSpaceReading;
    try {
      // Both answers from one call each, off the click path: the record button
      // reads the first and the separate-tracks toggle the second.
      const [hasStorageSpace, hasSeparateTracksSpace] = await Promise.all([
        hasSpaceForRecording(ESTIMATED_RECORDING_BYTES),
        hasSpaceForRecording(ESTIMATED_RECORDING_BYTES * SEPARATE_TRACKS_SIZE_FACTOR),
      ]);
      if (reading !== latestSpaceReading) return;
      set({ hasStorageSpace, hasSeparateTracksSpace });
    } catch {
      if (reading !== latestSpaceReading) return;
      // An estimate that threw is "unknown", and unknown is not full — the
      // same call this whole check errs toward everywhere else.
      set({ hasStorageSpace: true, hasSeparateTracksSpace: true });
    }
  },

  setState: (newState: RecordingState) =>
    // The next take, or the next save, makes the last one old news. Cleared
    // before that save adds its own, so two takes saved within the same second,
    // which share a name, are still announced one after the other.
    set(newState === 'idle' ? { state: newState } : { state: newState, savedTakeId: null }),

  setCountdown: (countdownValue: number) =>
    set({ countdownValue }),

  setCurrentDuration: (currentDuration: number) =>
    set({ currentDuration }),

  setAudioLevels: (audioLevels: AudioLevels) =>
    set({ audioLevels }),

  setStreams: (screenStream: MediaStream | null, webcamStream: MediaStream | null) =>
    set({ screenStream, webcamStream }),

  setCaptureRegion: (captureRegion) => set({ captureRegion }),

  setFraming: (framing) => set({ framing }),

  addRecording: (recording: Recording) =>
    set((state) => {
      const recordings = [recording, ...state.recordings];
      // A retried companion arrives after its primary, possibly days later.
      const rejoiningTake = recording.takeId && state.recordings.some(row => row.id === recording.takeId);
      // One take, one mark, on its primary. In a fresh save the companions
      // arrive first, with no primary to name yet, and mark nothing.
      const takeId = recording.takeId ?? recording.id;
      return {
        recordings: rejoiningTake ? orderTakes(recordings) : recordings,
        ...(recordings.some(row => row.id === takeId) ? { savedTakeId: takeId } : {}),
      };
    }),

  clearSavedTake: () => set({ savedTakeId: null }),

  removeRecording: (id: string) => {
    // `loadRecordings` mints one object URL per recording's thumbnail, and
    // nothing else was revoking them: a deleted recording's URL used to
    // outlive the recording it named, held by the browser for the life of the
    // tab.
    revokeThumbnails(get().recordings.filter((r) => r.id === id));
    set((state) => ({
      recordings: state.recordings.filter((r) => r.id !== id),
    }));
  },

  loadRecordings: async (signal?: AbortSignal) => {
    const load = ++lastLoadStarted;
    const metadata = await getRecordingsMetadata();

    const recordings: Recording[] = await Promise.all(
      metadata.map(async (m) => {
        const thumbnailUrl = await readThumbnailUrl(m.id);

        return {
          id: m.id,
          name: m.name,
          duration: m.duration,
          createdAt: m.recordedAt || 0,
          size: m.size,
          thumbnailUrl,
          // Written by `buildSourceVideo` since ESCSUITE-14. Before that
          // nothing stored said whether a take had a camera in it, which is
          // what the `hasWebcam: false // TODO` here used to admit; a record
          // saved then keeps the answer it used to get.
          hasWebcam: m.hasWebcam ?? false,
          // Written by `buildSourceVideo` since ESCSUITE-60. Recordings saved
          // before that have no field at all, and keep the answer they used
          // to get — a take that did have audio would otherwise lose its M4A
          // button for good, which is worse than the stale offer.
          hasAudio: m.hasAudio ?? true,
          mimeType: m.mimeType,
          ...(m.takeId !== undefined ? { takeId: m.takeId } : {}),
          ...(m.role !== undefined ? { role: m.role } : {}),
          // Written by `buildSourceVideo` since ESCSUITE-14 (companions) and
          // ESCSUITE-143 (a picture-less primary); absent on a recording saved
          // before either. Read back so the MP4 button stays disabled for an
          // audio-only take across a reload, not only for the life of the tab.
          ...(m.mediaType !== undefined ? { mediaType: m.mediaType } : {}),
        };
      })
    );

    // An abandoned load shows nothing, so nobody else would ever free its URLs
    // (ESCSUITE-705): the screen that asked has gone, or a load started after
    // this one is already on screen. A newer load that is still reading, or
    // that failed, does not count — this answer is then the best there is.
    if (signal?.aborted || load < lastLoadShown) {
      revokeThumbnails(recordings);
      return;
    }
    lastLoadShown = load;

    // The outgoing set's thumbnail URLs are revoked only now, once the read
    // has actually resolved and the new set exists to replace them — a
    // failing `getRecordingsMetadata()` must not leave the library's rendered
    // thumbnails pointing at URLs this call already threw away. Every call
    // mints a fresh URL per recording (above), so a second `loadRecordings`
    // (a reload, the CRAFT/ARTIST handoff) would otherwise leak the whole set
    // it is about to discard.
    revokeThumbnails(get().recordings);

    // Newest take first, each take's companion rows directly under its primary
    // — the grouping ESCSUITE-14's save path wrote, rebuilt for the panel.
    set({ recordings: orderTakes(recordings) });
  },
}));
