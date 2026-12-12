// How the suite chooses a microphone: one implementation for ESCAPECRAFT's
// Sources panel (ESCSUITE-511) and ESCAPEARTIST's voice-over (ESCSUITE-515),
// so both apps list devices, ask for a chosen one and notice that it is gone in
// the same way. Plain functions over the browser's own objects; no React, no
// storage (each app remembers its own choice under its own key).

/** One entry in a device picker. */
export interface CaptureDevice {
  id: string
  label: string
}

/**
 * The devices of one kind that the browser names, as picker options.
 *
 * Before the site has camera or microphone permission the browser hides
 * names and ids, so nothing is listed and a picker offers only its own
 * "Default". The `default` and `communications` entries Chromium adds are left
 * out: they stand for whichever real device the system picks, which is what
 * the picker's own "Default" entry already means.
 */
export function namedCaptureDevices(
  devices: readonly MediaDeviceInfo[],
  kind: MediaDeviceKind
): CaptureDevice[] {
  return devices
    .filter(
      (d) =>
        d.kind === kind &&
        d.deviceId !== '' &&
        d.label !== '' &&
        d.deviceId !== 'default' &&
        d.deviceId !== 'communications'
    )
    .map((d) => ({ id: d.deviceId, label: d.label }))
}

/**
 * The microphone constraints for a choice. With no device chosen, no
 * `deviceId` at all. A chosen device is asked for **exactly**: an `ideal` id
 * lets the browser hand back a different microphone without saying so.
 * `voiceProcessing` is echo cancellation, noise suppression and automatic
 * gain, together.
 */
export function microphoneConstraints(
  deviceId: string | null,
  voiceProcessing: boolean
): MediaTrackConstraints {
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    echoCancellation: voiceProcessing,
    noiseSuppression: voiceProcessing,
    autoGainControl: voiceProcessing,
  }
}

/**
 * Whether a capture request failed because the exact device it asked for is
 * not there: `OverconstrainedError` (the device id matched nothing) or
 * `NotFoundError`. Reads through a wrapping error's `cause` to the browser's
 * own error.
 */
export function isMissingDeviceError(error: unknown): boolean {
  const err = error as { name?: unknown; cause?: unknown } | null | undefined
  if (typeof err !== 'object' || err === null) return false
  const name = ((err.cause ?? err) as { name?: unknown } | null)?.name
  return name === 'OverconstrainedError' || name === 'NotFoundError'
}
