// Saving every finished take into a folder the user chose (ESCSUITE-530).
//
// A take otherwise lives only in the browser's storage for the site until
// someone clicks Download, and the browser may delete that storage (Safari's
// seven-day rule, clearing site data). Where the browser has the File System
// Access API's directory picker (`window.showDirectoryPicker`: Chromium-based
// browsers such as Chrome and Edge on a computer, and Chrome for Android 132+
// and Samsung Internet 29+, untested there; not Firefox or Safari), the user
// can choose a folder once; every take saved after that is also written there
// as ordinary files, numbered together if the Download names are taken. The library
// works exactly as before: the folder is a copy.
//
// The folder's handle is remembered in IndexedDB (a handle is
// structured-cloneable), so it survives a reload. Its write permission may not:
// Chromium can hand a reloaded page a handle whose permission is back to
// "prompt", and asking again (`requestPermission`) needs a click. The copy
// never asks; it only reads the permission, and a take saved without it stays
// in the library and says so. The setting offers the click that gives it back.
import { isEmbedded } from '@escapesuite/shared/config'
import { COMPANION_PARTS } from '../utils/companionParts'
import { safeFileName } from '../utils/recordingFormat'
import { getSetting, setSetting } from './storage'

/** Where the chosen folder's handle is kept, in the shared `settings` store. */
export const FOLDER_SETTING_KEY = 'craft:recordingFolder'

/** The picker, which the DOM lib does not declare (Chromium only). */
interface WindowWithDirectoryPicker {
  showDirectoryPicker(options?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: string }): Promise<FileSystemDirectoryHandle>
}

/** The permission calls the DOM lib leaves out (Chromium has them on every handle). */
interface PermissionCalls {
  queryPermission?: (descriptor: { mode: 'readwrite' }) => Promise<PermissionState>
  requestPermission?: (descriptor: { mode: 'readwrite' }) => Promise<PermissionState>
}

/**
 * Whether this page can offer a folder: the browser has the picker, and CRAFT
 * is not inside another page's frame. Chromium refuses the picker in a frame
 * from another origin (`SecurityError`), so an embedded CRAFT offers nothing,
 * as in a browser without the API (the same rule as Float controls).
 */
export function canSaveToFolder(): boolean {
  return (
    typeof (window as unknown as Partial<WindowWithDirectoryPicker>).showDirectoryPicker === 'function' &&
    !isEmbedded()
  )
}

const listeners = new Set<() => void>()

/** Be told when the folder, or what it may be written to, may have changed. */
export function subscribeFolder(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function folderChanged(): void {
  for (const listener of listeners) listener()
}

function isDirectoryHandle(value: unknown): value is FileSystemDirectoryHandle {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'directory' &&
    typeof (value as { getFileHandle?: unknown }).getFileHandle === 'function'
  )
}

/** The folder the user chose, or null when none was (or storage cannot be read). */
export async function loadFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const stored = await getSetting<unknown>(FOLDER_SETTING_KEY)
    return isDirectoryHandle(stored) ? stored : null
  } catch {
    return null
  }
}

/**
 * Ask for a folder and remember it. Call it from the click itself, before
 * anything is awaited: the picker needs the click's user activation. Answers
 * null when the user cancels (the folder, if any, stays as it was) or the
 * browser has no picker; any other failure is thrown.
 */
export async function chooseFolder(): Promise<FileSystemDirectoryHandle | null> {
  if (!canSaveToFolder()) return null
  let handle: FileSystemDirectoryHandle
  try {
    handle = await (window as unknown as WindowWithDirectoryPicker).showDirectoryPicker({
      // Chromium remembers the last folder per id and opens the next picker there.
      id: 'escapecraft-recordings',
      mode: 'readwrite',
      startIn: 'videos',
    })
  } catch (error) {
    if (errorName(error) === 'AbortError') return null
    throw error
  }
  await setSetting(FOLDER_SETTING_KEY, handle)
  folderChanged()
  return handle
}

/** Stop saving to the folder. The files already there stay. */
export async function forgetFolder(): Promise<void> {
  await setSetting(FOLDER_SETTING_KEY, undefined)
  folderChanged()
}

/**
 * Whether the folder may be written to now, without asking. A handle with no
 * permission calls is taken as writable; a query that throws as needing to be
 * asked again.
 */
export async function folderPermission(handle: FileSystemDirectoryHandle): Promise<PermissionState> {
  const { queryPermission } = handle as FileSystemDirectoryHandle & PermissionCalls
  if (typeof queryPermission !== 'function') return 'granted'
  try {
    return await queryPermission.call(handle, { mode: 'readwrite' })
  } catch {
    return 'prompt'
  }
}

/**
 * Ask the browser to let CRAFT write to the folder again. Like the picker, it
 * needs a click, so call it from one before anything is awaited; refused
 * outright (no activation left), it answers `denied`.
 */
export async function allowFolder(handle: FileSystemDirectoryHandle): Promise<PermissionState> {
  const { requestPermission } = handle as FileSystemDirectoryHandle & PermissionCalls
  if (typeof requestPermission !== 'function') return 'granted'
  let answer: PermissionState
  try {
    answer = await requestPermission.call(handle, { mode: 'readwrite' })
  } catch {
    answer = 'denied'
  }
  folderChanged()
  return answer
}

/** One file of a take: its bytes, and the name Download would give it. */
export interface TakeFile {
  name: string
  blob: Blob
  /** The stable journal ID when copying a recovered take. */
  recoveryId?: string
}

export type FolderCopyOutcome =
  | { kind: 'off' }
  | { kind: 'copied'; folderName: string; count: number }
  | { kind: 'failed'; folderName: string; reason: string; failedCount: number; count: number }

/** Said, in the notice, when the folder may no longer be written to. */
export const FOLDER_PERMISSION_LAPSED =
  'permission to write there has lapsed. Press “Allow again” under “Save recordings to a folder” to give it back'

function errorName(error: unknown): unknown {
  return typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined
}

/** A failed write, in words a user can act on. */
function folderWriteReason(error: unknown): string {
  switch (errorName(error)) {
    case 'NotAllowedError':
    case 'SecurityError':
      return FOLDER_PERMISSION_LAPSED
    case 'QuotaExceededError':
      return 'the disk is full'
    case 'NotFoundError':
      return 'the folder was moved or deleted'
    case 'NoModificationAllowedError':
    case 'InvalidStateError':
      return 'another program is using the file'
    default: {
      const message = typeof error === 'object' && error !== null ? (error as { message?: unknown }).message : undefined
      return typeof message === 'string' && message ? message : String(error)
    }
  }
}

/**
 * How long to wait before each further try at removing a file a failed write
 * made: about 1.3 s in all, after which the file is left (another program may
 * be holding it).
 */
const REMOVE_RETRY_DELAYS_MS = [20, 40, 80, 160, 320, 640]

/**
 * Remove the empty file we created, waiting out the lock of a stream just aborted on it.
 * Chromium lets go of a writable's lock a moment after `abort()` resolves, and
 * a `removeEntry` in that moment fails with NoModificationAllowedError, which
 * left the empty file behind (ESCSUITE-584). Any other failure is not retried.
 */
async function removeMadeFile(folder: FileSystemDirectoryHandle, made: FileSystemFileHandle): Promise<void> {
  const name = made.name
  for (let attempt = 0; ; attempt += 1) {
    try {
      // Another program may have filled the placeholder during a delay.
      const handle = await folder.getFileHandle(name)
      if (!(await made.isSameEntry(handle)) || (await handle.getFile()).size) return
      await folder.removeEntry(name)
      return
    } catch (error) {
      if (errorName(error) !== 'NoModificationAllowedError' || attempt >= REMOVE_RETRY_DELAYS_MS.length) return
      await new Promise((resolve) => setTimeout(resolve, REMOVE_RETRY_DELAYS_MS[attempt]))
    }
  }
}

/** Only NotFound means free. A directory of the same name also occupies the stem. */
async function occupied(folder: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await folder.getFileHandle(name)
    return true
  } catch (error) {
    if (errorName(error) === 'NotFoundError') return false
    if (errorName(error) === 'TypeMismatchError') return true
    throw error
  }
}

/** A recovery retry may reuse an intact copy. Compare in chunks even for long takes. */
async function sameBytes(a: Blob, b: Blob): Promise<boolean> {
  if (a.size !== b.size) return false
  const chunk = 1024 * 1024
  for (let start = 0; start < a.size; start += chunk) {
    const left = new Uint8Array(await a.slice(start, start + chunk).arrayBuffer())
    const right = new Uint8Array(await b.slice(start, start + chunk).arrayBuffer())
    if (left.some((byte, i) => byte !== right[i])) return false
  }
  return true
}

// Check even absent roles. A failed primary may have left just its camera or marks.
const takeSuffixes = [
  '.webm', '_marks.txt',
  ...Object.values(COMPANION_PARTS).map(part => `_${safeFileName(part.trackLabel)}.webm`),
]

// Only recent recoveries need a breadcrumb. Store neither handles nor media.
// A missing setting can cost an extra copy but never authorises an overwrite.
const RECOVERIES = 'craft:recoveredFolderStems'
type Recovery = { journalId: string; stem: string }

async function recentRecoveries(): Promise<Recovery[]> {
  return (await getSetting<Recovery[]>(RECOVERIES).catch(() => undefined)) ?? []
}

async function rememberRecovery(journalId: string, stem: string) {
  // Recoveries of different timestamps may finish at the same time.
  await navigator.locks.request(RECOVERIES, async () => {
    const others = (await recentRecoveries()).filter(entry => entry.journalId !== journalId)
    await setSetting(RECOVERIES, [{ journalId, stem }, ...others.slice(0, 63)])
  }).catch(() => {})
}

async function planCopy(folder: FileSystemDirectoryHandle, stem: string, files: TakeFile[], journalId?: string) {
  const named = (candidate: string) => files.map(({ name, blob }) => ({ name: name.replace(stem, candidate), blob }))
  const names = (candidate: string, parts: TakeFile[]) =>
    new Set([...takeSuffixes.map(suffix => candidate + suffix), ...parts.map(file => file.name)])

  // A journal stays the same across Recover attempts, unlike the new library
  // row id. A remembered name alone never authorises a write to an existing file.
  const previous = journalId && (await recentRecoveries()).find(entry => entry.journalId === journalId)?.stem
  if (previous) {
    const parts = named(previous)
    let intact = true
    for (const name of names(previous, parts)) {
      const part = parts.find(file => file.name === name)
      if (part) {
        const existing = await folder.getFileHandle(name).then(handle => handle.getFile()).catch(() => null)
        if (!existing || !(await sameBytes(existing, part.blob))) intact = false
      } else if (await occupied(folder, name)) intact = false
      if (!intact) break
    }
    if (intact) return null
  }

  for (let n = 1; n <= 1000; n++) {
    const candidate = n === 1 ? stem : `${stem}-${n}`
    const parts = named(candidate)
    const taken = await Promise.all([...names(candidate, parts)].map(name => occupied(folder, name)))
    if (!taken.some(Boolean)) return { candidate, parts }
  }
  throw new Error('no free recording name was found')
}

/** Write only to a fresh file. Recheck in case another program has put something there. */
async function writeFile(folder: FileSystemDirectoryHandle, file: TakeFile): Promise<void> {
  if (await occupied(folder, file.name)) throw new DOMException('File exists', 'NoModificationAllowedError')
  const handle = await folder.getFileHandle(file.name, { create: true })
  if ((await handle.getFile()).size) throw new DOMException('File exists', 'NoModificationAllowedError')
  let stream: FileSystemWritableFileStream | undefined
  try {
    stream = await handle.createWritable()
    await stream.write(file.blob)
    await stream.close()
  } catch (error) {
    await stream?.abort().catch(() => {})
    await removeMadeFile(folder, handle)
    throw error
  }
}

/**
 * The take's marks (ESCSUITE-567) as the text of its marks file: one
 * `m:ss Mark N` line per mark, in order, each time floored to the second (the
 * form a video chapter list takes; minutes run past 59 rather than adding hours).
 */
export function marksFileText(marks: readonly number[]): string {
  return marks
    .map((time, index) => {
      const whole = Math.floor(time)
      return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')} Mark ${index + 1}\n`
    })
    .join('')
}

/** A take's file name without its `.webm` or `.mp4`. */
function withoutExtension(name: string): string {
  return name.replace(/\.(webm|mp4)$/, '')
}

/**
 * The marks file for a take whose primary file is `primaryName`
 * (`recording_<stamp>.webm` gives `recording_<stamp>_marks.txt`), or null for a
 * take without marks, which gets no extra file (ESCSUITE-577).
 */
function marksFile(primaryName: string | undefined, marks: readonly number[]): TakeFile | null {
  if (primaryName === undefined || marks.length === 0) return null
  return { name: `${withoutExtension(primaryName)}_marks.txt`, blob: new Blob([marksFileText(marks)], { type: 'text/plain' }) }
}

/**
 * Copy a take that is already in the library into the chosen folder: its
 * files, primary first, and, when the take has `marks`, a text file listing
 * them after the media (ESCSUITE-577), so they survive outside the library as
 * the take does. Never rejects: the take is stored whatever happens here, and
 * the caller turns a failure into one notice (`folderCopyFailed`). Every file
 * is tried, so one that fails costs only itself.
 */
export async function copyTakeToFolder(takeFiles: TakeFile[], marks: readonly number[] = []): Promise<FolderCopyOutcome> {
  const folder = await loadFolder()
  if (!folder) return { kind: 'off' }
  const folderName = folder.name
  const marksText = marksFile(takeFiles[0]?.name, marks)
  const files = marksText ? [...takeFiles, marksText] : takeFiles
  const count = files.length

  if ((await folderPermission(folder)) !== 'granted') {
    // The setting reads the permission again and offers "Allow again".
    folderChanged()
    return { kind: 'failed', folderName, reason: FOLDER_PERMISSION_LAPSED, failedCount: count, count }
  }

  const journalId = takeFiles[0]?.recoveryId
  const stem = takeFiles[0] && withoutExtension(takeFiles[0].name)
  if (!stem) return { kind: 'copied', folderName, count }
  let firstError: unknown
  let failedCount = 0
  try {
    // ESCSUITE-686: a Web Lock spans the entire family, including delayed
    // cleanup, in every tab of this origin. A lock refusal must fail closed.
    await navigator.locks.request(`escapecraft-folder:${stem}`, async () => {
      const plan = await planCopy(folder, stem, files, journalId)
      if (!plan) return
      for (const file of plan.parts) {
        try {
          await writeFile(folder, file)
        } catch (error) {
          console.warn(`Could not copy ${file.name} to the folder:`, error)
          if (failedCount === 0) firstError = error
          failedCount += 1
        }
      }
      if (journalId && !failedCount) await rememberRecovery(journalId, plan.candidate)
    })
  } catch (error) {
    firstError = error
    failedCount = count
  }
  if (failedCount === 0) return { kind: 'copied', folderName, count }
  if (folderWriteReason(firstError) === FOLDER_PERMISSION_LAPSED) folderChanged()
  return { kind: 'failed', folderName, reason: folderWriteReason(firstError), failedCount, count }
}
