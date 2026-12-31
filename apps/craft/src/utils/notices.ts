// Everything ESCAPECRAFT has to tell the user that is not a state change.
//
// There is exactly ONE notice channel: `notice` in the recorder store, which
// `AppHeader` renders inside the header's `aria-live="polite"` region. A
// notice is raised by whichever path discovered the problem and cleared when
// the next take starts — see `useRecordingController.handleStartRecording`.
// Anything that needs a second channel needs a design discussion first, not a
// second store field.
import { docsUrl } from '@escapesuite/shared/config'
import { COMPANION_PARTS } from './companionParts'
import type { CompanionRole, RecordingRole } from '../store/types'
import type { CaptureSource } from '../core/permissions'
import type { CaptureDeviceKind } from '../core/captureDevices'
import type { FolderCopyOutcome } from '../core/recordingFolder'

export const SAVE_FAILED =
  'The recording could not be saved — it is not in your library.'

export const NOT_SEEKABLE =
  'Saved, but the recording may not be seekable — the container repair failed.'

/**
 * Said when a start failed with a refusal (`NotAllowedError`) that no capture
 * request tagged with a source. Every refusal from `core/permissions.ts`'s
 * requests now names its source through `captureFailed` below (ESCSUITE-341),
 * so this is the fallback for one that did not come through them.
 */
export const CAPTURE_REFUSED =
  'The browser refused the capture — nothing was recorded.'

export const START_FAILED = 'The recording could not be started.'

/**
 * Said when a take's AudioContext never started (ESCSUITE-390): a browser with
 * no working sound output device leaves it suspended, and every take's audio
 * runs through it.
 */
export const AUDIO_UNAVAILABLE =
  'Audio could not be started (no working sound output device was found) — nothing was recorded.'

/** The browser never played the screen or camera picture for the recorder to read (ESCSUITE-398). */
export const VIDEO_CAPTURE_UNAVAILABLE =
  'The picture could not be read for recording (the browser never started playing it) — nothing was recorded. Try again, or use Chrome or Edge.'

/** How a capture request failed, as far as the user can act on it. */
export type CaptureFailureReason = 'refused' | 'unavailable' | 'failed'

const CAPTURE_FAILED: Record<CaptureSource, Record<CaptureFailureReason, string>> = {
  screen: {
    refused:
      'The screen was not shared (the picker was cancelled or screen sharing is blocked) — nothing was recorded.',
    unavailable:
      'The screen could not be captured (none is available, or the system blocked it) — nothing was recorded.',
    failed: 'The screen could not be captured — nothing was recorded.',
  },
  webcam: {
    refused:
      'The camera could not be opened (permission refused or blocked in site settings) — nothing was recorded.',
    unavailable:
      'The camera could not be opened (not found, or in use by another app) — nothing was recorded.',
    failed: 'The camera could not be opened — nothing was recorded.',
  },
  microphone: {
    refused:
      'The microphone could not be opened (permission refused or blocked in site settings) — nothing was recorded.',
    unavailable:
      'The microphone could not be opened (not found, or in use by another app) — nothing was recorded.',
    failed: 'The microphone could not be opened — nothing was recorded.',
  },
}

/**
 * Said when a take never started because one of its capture requests failed,
 * naming the source and the kind of failure (ESCSUITE-341).
 *
 * The requests run screen, then camera, then microphone, so a camera refused
 * at Start fails *after* the user has answered the share picker — and the old
 * single sentence, "The browser refused the capture", read as if the share
 * they had just made was the thing that failed. A camera that was missing or
 * in use by another app was vaguer still: the generic `START_FAILED`. Naming
 * the source says which prompt or device to go and fix; the parenthetical
 * says whether that is a permission (`refused` — `NotAllowedError`: the
 * prompt was dismissed, the site setting blocks it, or for the screen the
 * picker was cancelled) or the device itself (`unavailable` —
 * `NotFoundError`, `NotReadableError`, `OverconstrainedError`: not there, held
 * by another app, or unable to deliver). Anything else names only the source;
 * the console carries the browser's own error.
 *
 * The microphone sentences are reached only by a microphone-only take: in any
 * take with a screen or camera, a closed microphone does not cost the take and
 * says `MIC_UNAVAILABLE` instead. The camera sentences, likewise, are reached
 * only by a take with no screen in it: in a screen take a closed camera says
 * `webcamUnavailable` instead (ESCSUITE-342). A function over a table rather than nine
 * exports, the way `mp4ConversionFailed` is a function — still one string
 * through the same `setNotice`, and every sentence is readable above.
 */
export const captureFailed = (source: CaptureSource, reason: CaptureFailureReason): string =>
  CAPTURE_FAILED[source][reason]

/**
 * Said when the browser refused the share by itself, with no picker
 * (`CaptureRequestError.withoutAsking`, ESCSUITE-737): what a computer whose
 * organisation turned screen capture off does. "May", because the page knows
 * only that no person refused, not why the browser did.
 */
export const SCREEN_BLOCKED =
  "The browser blocked screen sharing without asking. Your organisation's browser settings may turn recording off — nothing was recorded."

/** The guide's section on browsers whose organisation turns recording off. */
export const lockedDownGuideUrl = (): string => `${docsUrl('offline')}#on-a-cis-hardened-browser`

/** The link that stands beside a notice, for the one notice that has one. */
export const noticeGuideUrl = (notice: string): string | null =>
  notice === SCREEN_BLOCKED ? lockedDownGuideUrl() : null

/**
 * The words of every link to `lockedDownGuideUrl()`. They name the section, so
 * that a reader with no network can find it in the offline docs file.
 */
export const LOCKED_DOWN_GUIDE_LABEL = 'Guide: On a CIS-hardened browser'

/**
 * The line under Sources while the browser blocks the camera, the microphone or
 * both (ESCSUITE-737). It names both causes, because a page cannot tell them
 * apart: a person's earlier "Block" and an organisation's policy both read as
 * `denied`. Null when neither is blocked.
 */
export function blockedDevicesLine(webcam: boolean, microphone: boolean): string | null {
  if (!webcam && !microphone) return null
  const what = webcam && microphone ? 'camera and the microphone' : webcam ? 'camera' : 'microphone'
  const them = webcam && microphone ? 'them' : 'it'
  return `The browser is blocking the ${what}. Allow ${them} in its settings for this site; if you can't, your organisation's browser settings may turn ${them} off.`
}

/**
 * Said when a capture request was never answered: a share picker or a
 * permission prompt left on screen, or a camera or microphone driver wedged so
 * that `getUserMedia` never settles. `getDisplayMedia` and `getUserMedia` take
 * no `AbortController`, so nothing comes back — `handleStartRecording` parks in
 * `'preparing'` — and the only honest thing to do is stop waiting after a
 * generous while and say why the app went back to idle (ESCSUITE-109). The
 * request is still out there; whatever it hands over afterwards is released
 * rather than recorded, so "try again" is a real instruction and not a hope.
 */
export const CAPTURE_UNANSWERED =
  'The browser did not answer the capture request — try again.'

export const LIBRARY_UNREADABLE =
  'Your saved recordings could not be loaded — storage may be blocked in this browser.'

export const DETECTION_FAILED =
  'This browser would not say what it can capture — some sources may be unavailable.'

export const NO_SYSTEM_AUDIO =
  "System audio was not shared — tick 'Share system audio' in the browser dialog."

/**
 * Said when the microphone the take asked for could not be opened — the prompt
 * was refused, the device is in use, it was unplugged between the capability
 * check and the request — and the take went ahead without it (ESCSUITE-184).
 *
 * The microphone is the one source whose refusal does not cost the take: a
 * recording with no sound is still a recording, the ESCSUITE-14 companion
 * shape with the mic part simply absent, and a user who has already chosen the
 * window they wanted to share must not lose it to a prompt they said no to. A
 * refused screen capture still fails the take — there would be nothing to
 * record. A camera that cannot be opened in a screen take degrades the take
 * the same way, and says `webcamUnavailable` (ESCSUITE-342).
 *
 * One sentence for every way the request failed, because there is one channel
 * and the fact the user can act on is the same: the recording they are now
 * making has no microphone in it. The console carries which error it was.
 *
 * It wins the channel over `NO_SYSTEM_AUDIO` when both are true: that one is a
 * nudge about a tick box, and the greyed System meter carries its own weaker
 * wording for the rest of the take, while this names a source that is gone
 * from a take which went ahead regardless.
 */
export const MIC_UNAVAILABLE =
  'The microphone could not be opened — recording without it.'

const WEBCAM_UNAVAILABLE: Record<CaptureFailureReason, string> = {
  refused:
    'The camera could not be opened (permission refused or blocked in site settings) — recording the screen without it: the camera is not in this recording.',
  unavailable:
    'The camera could not be opened (not found, or in use by another app) — recording the screen without it: the camera is not in this recording.',
  failed:
    'The camera could not be opened — recording the screen without it: the camera is not in this recording.',
}

/**
 * Said when the camera a screen take asked for could not be opened and the
 * take went ahead as a screen take without it (ESCSUITE-342, owner decision
 * A1). The camera is asked for after the share picker has been answered, so
 * failing the take threw away the window the user had just chosen.
 *
 * It says outright that the camera is not in this recording — the user's
 * preview shows the screen with no overlay, but a user not looking at the
 * preview would otherwise find the missing picture-in-picture only at
 * playback. The parenthetical is the same one `captureFailed` gives, so the
 * user can tell a permission from a device in use.
 *
 * It wins the channel over `MIC_UNAVAILABLE` and `NO_SYSTEM_AUDIO`: a missing
 * picture is the larger loss. When the microphone is gone as well, the take
 * says `CAMERA_AND_MIC_UNAVAILABLE` instead, so neither loss goes unsaid.
 */
export const webcamUnavailable = (reason: CaptureFailureReason): string =>
  WEBCAM_UNAVAILABLE[reason]

/**
 * `webcamUnavailable` and `MIC_UNAVAILABLE` at once: one channel, so one
 * sentence naming both. The reasons are dropped — the two requests can fail
 * for different ones, and the console carries each.
 */
export const CAMERA_AND_MIC_UNAVAILABLE =
  'The camera and the microphone could not be opened — recording the screen without them: neither is in this recording.'

/**
 * A microphone or camera chosen in the Sources panel is not connected, so the
 * browser's default is used instead (ESCSUITE-511). Said when the panel finds
 * the remembered device missing from the browser's list, and again by a take
 * that asked for it and got the default. Unlike the sentences above, nothing
 * is missing from the recording, so a take raises it first and lets any of
 * them take the channel.
 */
export function chosenDeviceMissing(kinds: readonly CaptureDeviceKind[]): string {
  if (kinds.includes('webcam') && kinds.includes('microphone')) {
    return 'The chosen camera and microphone are not connected — recording with the defaults.'
  }
  return kinds.includes('webcam')
    ? 'The chosen camera is not connected — recording with the default camera.'
    : 'The chosen microphone is not connected — recording with the default microphone.'
}

/**
 * Said after a conversion that ran in a browser with no AAC encoder. The codec
 * probe says the same thing before it, under the library
 * (`MP4_NO_AUDIO_REASON` in `core/converter.ts`), so the user is told twice:
 * once while there is still a choice, once about the file they now have.
 */
export const MP4_SAVED_WITHOUT_AUDIO =
  'Saved as MP4 — without audio: this browser has no AAC encoder'

/**
 * The one notice that carries a detail: what a conversion said when it failed.
 * A function rather than a constant because the browser's own message ("No
 * H.264 encoder", a decode failure, "This recording has no audio track") is
 * the useful half — but it is still one string, raised through the same
 * `setNotice` channel as the rest. The wording names no format because both
 * conversions raise it: the MP4 download and the audio-only M4A, which have
 * one code path and one notice between them. Cancelling a conversion raises
 * nothing: see `useMp4Download`.
 */
export const mp4ConversionFailed = (message: string) => `Conversion failed: ${message}`

/**
 * Said when a separate-tracks take produced fewer parts than it asked for —
 * the camera, the microphone or the system audio did not make it.
 *
 * The recorder can report a missing track without knowing which one it
 * lost. The library knows exactly which writes succeeded and which failed.
 */
export const SEPARATE_TRACK_NOT_SAVED =
  'A separate track could not be saved — the screen recording was kept.'

export function partialSaveNotice(saved: readonly (RecordingRole | 'primary')[], failed: readonly CompanionRole[], recovering: boolean) {
  const kept = saved.map(role => role === 'screen' || role === 'primary' ? 'screen' : COMPANION_PARTS[role].label)
  const missing = failed.map(role => COMPANION_PARTS[role].label)
  const retry = recovering ? ' Free up space, then reload to retry.' : ''
  const list = new Intl.ListFormat('en')
  return `A separate track could not be saved. Your library has the ${list.format(kept)}. Still missing the ${list.format(missing)}.${retry}`
}

/**
 * Said when "Upload to host" found nothing to send: the row is drawn from
 * metadata the store still holds, and the bytes it names were not in storage.
 * Only an embedded CRAFT can raise it — see `utils/uploadToHost.ts`. Silence
 * would be indistinguishable from a successful hand-over, since the host, not
 * CRAFT, is what shows the result.
 */
export const UPLOAD_UNAVAILABLE =
  'That recording could not be read from your library — nothing was sent to the host.'

/**
 * Said when "Upload to host" has bytes to send but nowhere safe to send them:
 * `?hostOrigin=` is absent, or carries a value `parseHostOrigin()` cannot
 * read (ESCSUITE-176). The id-only `SEND_TO_EDITOR` message may still fall
 * back to `'*'` — an opaque id is useless to a framer that cannot read the
 * shared IndexedDB — but a recording's bytes are never broadcast to whoever
 * happens to be framing the page. Named in the user's terms rather than the
 * query parameter's: the reader who can act on the parenthetical is the
 * host's developer, reading the console warning `parseHostOrigin()` also
 * raises, not the live region. See `utils/uploadToHost.ts`.
 */
export const UPLOAD_NO_HOST_ORIGIN =
  'Nothing was sent — the page embedding ESCAPECRAFT has not identified itself (no ?hostOrigin), so there is nowhere safe to send the recording.'

/**
 * Said after a conversion that could not include the take's camera part.
 *
 * Two things reach it: the part was listed and its bytes were gone
 * (`utils/takeParts.ts` answers `'unavailable'`), or its container would not
 * decode (`convertToMP4` calls `onCompanionSkipped`). One sentence for both,
 * because the fact the user can act on is the same — the MP4 they now have is
 * the screen alone, and the camera is still downloadable as WebM from its own
 * row.
 *
 * It wins the channel over `MP4_SAVED_WITHOUT_AUDIO` when both are true: the
 * silent-MP4 warning is said *before* the conversion too, under the library,
 * where a camera loss cannot yet be known.
 */
export const MP4_SAVED_WITHOUT_WEBCAM =
  'Saved as MP4 — without the webcam: its own track could not be read'

/**
 * Said when a delete — a take's own, or one of its companions' — threw partway
 * through the cascade. One sentence for either: which file survives is a
 * console detail (`handleDeleteRecording` logs it), and the fact the user can
 * act on is the same either way — the library may still be showing something
 * that storage has already lost track of, so a reload is the honest next step.
 */
export const DELETE_FAILED =
  'That recording could not be fully deleted — reload the library to see what is left.'

/**
 * Said when Play, Download, or an MP4/M4A conversion found nothing to read:
 * the row is drawn from metadata the store still holds, but the bytes it
 * names are gone — typically because the recording was deleted from
 * ESCAPEARTIST's media library in another tab, which removes the shared
 * IndexedDB row without telling this one (ESCSUITE-146; the conversion raises
 * it too as of ESCSUITE-176). `UPLOAD_UNAVAILABLE` stays a separate sentence
 * for "Upload to host"'s own version of the same fact — reached through
 * `getVideoBlob` rather than `getVideo`, so it carries no metadata to probe a
 * duration or dimensions from — and `UPLOAD_NO_HOST_ORIGIN` is the host-
 * unreachable fact that sentence's own doc comment used to (wrongly) describe
 * as this one's job.
 */
export const RECORDING_UNAVAILABLE =
  'That recording could not be read from your library — its file is no longer in storage.'

// Crash-safe takes (ESCSUITE-466): see `core/takeStore.ts`.

/**
 * A take is starting and this browser will not let it be kept on the device
 * as it records (no OPFS sync access handle: Safari Private Browsing, some
 * `file://` pages; or a MediaRecorder that records MP4 rather than WebM,
 * which the recovery repair cannot read). The take records exactly as before, in memory. Raised
 * only when nothing else is being said: every other start notice names
 * something the take is missing, this one only what a crash would cost.
 */
export const TAKE_NOT_CRASH_PROTECTED =
  'This recording is kept in memory only: if the tab closes or crashes before you stop, it is lost.'

/**
 * Said the moment a region take loses its region (ESCSUITE-571): the shared
 * picture changed size or surface, so `RegionGuard` records black for the
 * rest of the take. Raised once per take, on every recording path.
 */
export const REGION_LOST =
  'The region was lost because the shared window changed size: the rest of this recording is black. Stop and start again to carry on.'

/**
 * A MediaRecorder take whose copy on the device stopped being written
 * mid-take (most likely the storage quota). It keeps recording in memory.
 */
export const TAKE_PROTECTION_LOST =
  'This recording is no longer being kept on your device as it records: if the tab closes or crashes before you stop, it is lost.'

/**
 * A WebCodecs take, which records straight to the device, could not write
 * any more (most likely the storage quota), or its files could not be read
 * back at Stop. The take is ended and what reached the disk is kept and
 * offered for recovery — which needs about the take's size free again to
 * store it in the library, so the notice says to free space first.
 */
export const TAKE_STORAGE_FAILED =
  'Recording stopped: it could no longer be written to this device, most likely because its storage is full. What was recorded until then is kept: free up some storage space before you recover it.'

/**
 * Recover was chosen and the take's files would not repair or store. The
 * copy is kept, but set aside for this visit (`useTakeRecovery`), so trying
 * again takes a reload.
 */
export const RECOVERY_FAILED =
  'The unfinished recording could not be recovered. It is still on this device: if storage is full, free up some space, then reload the page to try again or to discard it.'

/** Recover was chosen and the take held no whole frame or sound. */
export const NOTHING_TO_RECOVER =
  'The unfinished recording held nothing that could be played, so it was discarded.'

/**
 * Said when "Save recordings to a folder" could not open its picker for a
 * reason other than the user cancelling ("File picker already active.") or
 * could not remember the folder (ESCSUITE-530). Nothing changed.
 */
export const folderNotChosen = (error: unknown): string => `No folder was chosen: ${inOwnWords(error)}`

/**
 * Said when unticking "Save recordings to a folder" could not forget the
 * folder (the browser's storage refused the write, ESCSUITE-530): the setting
 * stays on, so recordings are still copied there.
 */
export const folderNotForgotten = (error: unknown): string =>
  `Still saving recordings to the folder — it could not be turned off: ${inOwnWords(error)}`

/** An error's own message, or the value itself when it has none. */
function inOwnWords(error: unknown): string {
  const message =
    typeof error === 'object' && error !== null ? (error as { message?: unknown }).message : undefined
  return typeof message === 'string' && message ? message : String(error)
}

/**
 * Said when a take saved while "Save recordings to a folder" is on could not
 * be copied there (ESCSUITE-530): the take is in the library, which folder,
 * and why (the reason is worded by `core/recordingFolder.ts`).
 */
export function folderCopyFailed(outcome: Extract<FolderCopyOutcome, { kind: 'failed' }>): string {
  const where = `the folder “${outcome.folderName}”: ${outcome.reason}.`
  if (outcome.failedCount >= outcome.count) return `Saved in your library, but not copied to ${where}`
  const verb = outcome.failedCount === 1 ? 'was' : 'were'
  return `Saved in your library, but ${outcome.failedCount} of its ${outcome.count} files ${verb} not copied to ${where}`
}
