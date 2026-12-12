// Which microphone and camera a take records, and whether the browser's voice
// processing is on (ESCSUITE-511).
//
// CRAFT used to record whatever the browser's default devices were, with echo
// cancellation, noise suppression and automatic gain always on. The Sources
// panel now offers a device picker under the Webcam and Microphone rows and a
// "Voice processing" switch; this module is everything about those choices
// that is not React: the constraints a choice becomes, how it is remembered on
// this device (in `localStorage`, like ESCAPEARTIST's own preferences, and
// quietly forgotten where storage is blocked), and how the browser's device
// list becomes the pickers' options.
//
// A chosen device is asked for **exactly** (`deviceId: { exact }`): an `ideal`
// device id lets the browser hand back a different microphone without saying
// so, which is the problem this was built to fix. When the exact device is
// gone the request fails, and `useMediaStreams` asks again for the default
// (`isMissingDeviceError` below) and the take says so.
//
// The parts ESCAPEARTIST's voice-over chooses a microphone with too
// (ESCSUITE-515) live in `@escapesuite/shared/media`: listing the named
// devices, the microphone constraints and the missing-device test.
import {
  isMissingDeviceError,
  microphoneConstraints,
  namedCaptureDevices,
  type CaptureDevice,
} from '@escapesuite/shared/media';
import { CAPTURE_FRAME_RATE } from './captureFrameRate';

export { isMissingDeviceError, microphoneConstraints, type CaptureDevice };

/** The `localStorage` keys the choices are remembered under. */
export const MICROPHONE_DEVICE_KEY = 'escapecraft-microphone-device';
export const CAMERA_DEVICE_KEY = 'escapecraft-camera-device';
export const VOICE_PROCESSING_KEY = 'escapecraft-voice-processing';

/** The two sources a device can be chosen for, named as `CaptureSource` names them. */
export type CaptureDeviceKind = 'webcam' | 'microphone';

/** What the user chose. `null` is "the browser's default", which is also the start. */
export interface DevicePreferences {
  microphoneId: string | null;
  cameraId: string | null;
  /** Echo cancellation, noise suppression and automatic gain, together. On by default. */
  voiceProcessing: boolean;
}

export const defaultDevicePreferences: DevicePreferences = {
  microphoneId: null,
  cameraId: null,
  voiceProcessing: true,
};

/** The pickers' options, apart from "Default", which is always first. */
export interface CaptureDeviceLists {
  microphones: CaptureDevice[];
  cameras: CaptureDevice[];
}

export const emptyDeviceLists: CaptureDeviceLists = { microphones: [], cameras: [] };

/** The camera constraints for a choice: the size and rate it always asked for, plus the device. */
export function webcamConstraints(deviceId: string | null): MediaTrackConstraints {
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: CAPTURE_FRAME_RATE },
  };
}

function readItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeItem(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Blocked storage (a sandboxed frame, some private windows): the choice
    // lasts until the page closes.
  }
}

/** The remembered choices, or the defaults where none are (or storage cannot be read). */
export function readDevicePreferences(): DevicePreferences {
  return {
    microphoneId: readItem(MICROPHONE_DEVICE_KEY) || null,
    cameraId: readItem(CAMERA_DEVICE_KEY) || null,
    voiceProcessing: readItem(VOICE_PROCESSING_KEY) !== 'off',
  };
}

/** Remember the choices on this device. Choosing the default forgets the device. */
export function storeDevicePreferences(preferences: DevicePreferences): void {
  writeItem(MICROPHONE_DEVICE_KEY, preferences.microphoneId);
  writeItem(CAMERA_DEVICE_KEY, preferences.cameraId);
  writeItem(VOICE_PROCESSING_KEY, preferences.voiceProcessing ? null : 'off');
}

/**
 * The browser's `enumerateDevices()` answer as the pickers' options.
 *
 * Before the site has camera or microphone permission the browser hides
 * names and ids, so nothing is listed and the pickers offer only "Default".
 * The `default` and `communications` entries Chromium adds are left out: they
 * stand for whichever real device the system picks, which is what the
 * picker's own "Default" entry already means.
 */
export function listCaptureDevices(devices: readonly MediaDeviceInfo[]): CaptureDeviceLists {
  return {
    microphones: namedCaptureDevices(devices, 'audioinput'),
    cameras: namedCaptureDevices(devices, 'videoinput'),
  };
}

/**
 * The remembered devices that are not connected now, webcam first. A list
 * with nothing in it means the browser is not showing devices yet (no
 * permission), so nothing can be said to be missing.
 */
export function missingDevices(
  preferences: DevicePreferences,
  lists: CaptureDeviceLists
): CaptureDeviceKind[] {
  const gone = (id: string | null, list: CaptureDevice[]) =>
    id !== null && list.length > 0 && !list.some((d) => d.id === id);
  const missing: CaptureDeviceKind[] = [];
  if (gone(preferences.cameraId, lists.cameras)) missing.push('webcam');
  if (gone(preferences.microphoneId, lists.microphones)) missing.push('microphone');
  return missing;
}
