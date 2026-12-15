// "Record voice-over" (ESCSUITE-515), the parts that are not React: what the
// control says when the microphone cannot be used, which microphone it opens
// and how that choice is remembered, what the recording is called and typed as,
// and the level meter's reading. The hook that runs a recording is
// `components/Preview/useVoiceOver.ts`.
//
// A microphone is chosen the way ESCAPECRAFT chooses one (ESCSUITE-511): the
// same device list, the same exact-device constraints with voice processing
// on, and the same fall-back to the default when the remembered device is
// gone — those three come from `@escapesuite/shared/media`. Each app remembers
// its own choice, under its own key.
import { isMissingDeviceError, microphoneConstraints } from '@escapesuite/shared/media';

/** How long the countdown before a voice-over lasts: ESCAPECRAFT's default, 3-2-1. */
export const VOICE_OVER_COUNTDOWN_SECONDS = 3;

/** The `localStorage` key the chosen microphone is remembered under. */
export const VOICE_OVER_DEVICE_KEY = 'escapeartist-microphone-device';

export const MICROPHONE_UNSUPPORTED =
  'This browser cannot record from a microphone here. Open ESCAPEARTIST over https in a current browser to record a voice-over.';
export const MICROPHONE_REFUSED =
  'Microphone access was refused. Allow the microphone for this site in your browser, then try again.';
export const MICROPHONE_REFUSED_EMBEDDED =
  'Microphone access was refused. This editor is embedded in another page, which must allow the microphone too (allow="microphone"); or open ESCAPEARTIST in its own tab.';
export const MICROPHONE_BLOCKED_EMBEDDED =
  'The page this editor is embedded in does not let it use the microphone. Open ESCAPEARTIST in its own tab to record a voice-over.';
export const MICROPHONE_BLOCKED_BY_PAGE =
  'This page does not allow the microphone, so a voice-over cannot be recorded here.';
export const NO_MICROPHONE = 'No microphone was found. Connect one, then try again.';
export const MICROPHONE_BUSY =
  'The microphone could not be opened. Another app may be using it.';
export const NOTHING_RECORDED = 'Nothing was recorded, so no clip was added.';
export const VOICE_OVER_NOT_SAVED = 'The voice-over could not be saved.';
export const VOICE_OVER_PROJECT_CHANGED =
  'The project changed while recording, so the voice-over was added to the media library but not to the timeline.';
/**
 * Shown while recording (ESCSUITE-600): a pause or a seek ends the recording
 * as Stop does, so what is said is never placed out of step with the picture.
 */
export const VOICE_OVER_TRANSPORT_NOTE =
  'Pausing playback or moving the playhead stops the recording and keeps it.';

/** The visible reason a microphone request failed. */
export function voiceOverRefusal(error: unknown, embedded: boolean): string {
  const name = (error as { name?: unknown } | null | undefined)?.name;
  if (name === 'NotAllowedError') return embedded ? MICROPHONE_REFUSED_EMBEDDED : MICROPHONE_REFUSED;
  if (isMissingDeviceError(error)) return NO_MICROPHONE;
  return MICROPHONE_BUSY;
}

interface PolicyLike {
  allowsFeature(feature: string): boolean;
}

/**
 * Whether the page's Permissions Policy says no to the microphone, before
 * anything is asked. That is the case a host page that embeds the editor
 * without `allow="microphone"` creates (the hosted deployment allows
 * `microphone=(self)`, so a same-origin host frame passes). A browser with
 * neither API (Firefox, Safari) cannot say, and the request itself answers.
 */
export function microphonePolicyBlocks(doc: Document): boolean {
  const policy = (doc as Document & { permissionsPolicy?: PolicyLike; featurePolicy?: PolicyLike })
    .permissionsPolicy ?? (doc as Document & { featurePolicy?: PolicyLike }).featurePolicy;
  if (!policy) return false;
  try {
    return !policy.allowsFeature('microphone');
  } catch {
    return false;
  }
}

/** The recording types to ask `MediaRecorder` for, best first. */
const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];

/** The first type the browser records, or undefined to let it choose. */
export function recorderMimeType(isTypeSupported: (type: string) => boolean): string | undefined {
  return RECORDING_TYPES.find((type) => isTypeSupported(type));
}

/** "Voice-over N.<ext>", numbered after the voice-overs already in the library. */
export function voiceOverName(existing: readonly { name: string }[], mimeType: string): string {
  const numbers = existing
    .map((item) => /^Voice-over (\d+)\./.exec(item.name))
    .map((match) => (match ? Number(match[1]) : 0));
  const next = Math.max(0, ...numbers) + 1;
  const base = mimeType.split(';')[0];
  const ext = base === 'audio/ogg' ? 'ogg' : base === 'audio/mp4' ? 'm4a' : 'webm';
  return `Voice-over ${next}.${ext}`;
}

/**
 * The microphone's level, 0–1: the RMS of the analyser's frequency bins over
 * 128, as ESCAPECRAFT's Mic meter reads it.
 */
export function microphoneLevel(analyser: AnalyserNode): number {
  const data = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(data);
  let sum = 0;
  for (const value of data) sum += value * value;
  return Math.min(1, Math.sqrt(sum / data.length) / 128);
}

/** The remembered microphone, or null for the default (and where storage cannot be read). */
export function readVoiceOverDevice(): string | null {
  try {
    return localStorage.getItem(VOICE_OVER_DEVICE_KEY) || null;
  } catch {
    return null;
  }
}

/** Remember the microphone on this device. Choosing the default forgets it. */
export function storeVoiceOverDevice(deviceId: string | null): void {
  try {
    if (deviceId === null) localStorage.removeItem(VOICE_OVER_DEVICE_KEY);
    else localStorage.setItem(VOICE_OVER_DEVICE_KEY, deviceId);
  } catch {
    // Blocked storage: the choice lasts until the page closes.
  }
}

/**
 * Open the chosen microphone, or the default for no choice. A chosen device
 * that is gone is asked for again as the default, as an ESCAPECRAFT take does.
 */
export async function openMicrophone(
  mediaDevices: MediaDevices,
  deviceId: string | null
): Promise<MediaStream> {
  try {
    return await mediaDevices.getUserMedia({ audio: microphoneConstraints(deviceId, true), video: false });
  } catch (error) {
    if (deviceId === null || !isMissingDeviceError(error)) throw error;
    return mediaDevices.getUserMedia({ audio: microphoneConstraints(null, true), video: false });
  }
}
