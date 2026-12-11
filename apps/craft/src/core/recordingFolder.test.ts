// ESCSUITE-530: saving every finished take into a folder the user chose.
//
// The folder is an in-memory double (`test/doubles/pickedFolder.ts`); the
// remembered handle goes through `getSetting`/`setSetting`, replaced here by a
// Map, because fake-indexeddb cannot structured-clone a double with methods
// (a real `FileSystemDirectoryHandle` clones in Chromium).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { PickedFolderDouble, asDirectoryHandle } from '../test/doubles/pickedFolder'

const { isEmbedded } = vi.hoisted(() => ({ isEmbedded: vi.fn(() => false) }))
vi.mock('@escapesuite/shared/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@escapesuite/shared/config')>()),
  isEmbedded,
}))

const settings = new Map<string, unknown>()
vi.mock('./storage', () => ({
  getSetting: vi.fn(async (key: string) => settings.get(key)),
  setSetting: vi.fn(async (key: string, value: unknown) => {
    settings.set(key, value)
  }),
}))

import {
  FOLDER_SETTING_KEY,
  allowFolder,
  canSaveToFolder,
  chooseFolder,
  copyTakeToFolder,
  folderPermission,
  forgetFolder,
  loadFolder,
  marksFileText,
  subscribeFolder,
} from './recordingFolder'
import { getSetting } from './storage'
import { folderCopyFailed } from '../utils/notices'

type PickerWindow = { showDirectoryPicker?: (options?: unknown) => Promise<unknown> }

let folder: PickedFolderDouble
let pickerCalls: unknown[]

function installPicker(answer: () => Promise<unknown> = async () => folder): void {
  ;(window as unknown as PickerWindow).showDirectoryPicker = vi.fn(async (options?: unknown) => {
    pickerCalls.push(options)
    return answer()
  })
}

beforeEach(() => {
  settings.clear()
  folder = new PickedFolderDouble('Takes')
  pickerCalls = []
})

afterEach(() => {
  delete (window as unknown as PickerWindow).showDirectoryPicker
  vi.clearAllMocks()
})

const take = (...names: string[]) => names.map((name) => ({ name, blob: new Blob([`bytes of ${name}`]) }))

describe('canSaveToFolder', () => {
  it('is false where the browser has no directory picker', () => {
    expect(canSaveToFolder()).toBe(false)
  })

  it('is true where it has one, on the top-level page', () => {
    installPicker()
    expect(canSaveToFolder()).toBe(true)
  })

  it('is false inside another page (an embed), where the picker may be refused', () => {
    installPicker()
    isEmbedded.mockReturnValueOnce(true)
    expect(canSaveToFolder()).toBe(false)
  })
})

describe('chooseFolder', () => {
  it('asks for a folder it may write to, and remembers it', async () => {
    installPicker()
    const chosen = await chooseFolder()
    expect(chosen).toBe(folder)
    expect(pickerCalls[0]).toMatchObject({ mode: 'readwrite' })
    expect(settings.get(FOLDER_SETTING_KEY)).toBe(folder)
    expect(await loadFolder()).toBe(folder)
  })

  it('changes nothing when the picker is cancelled', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    installPicker(async () => {
      throw new DOMException('The user aborted a request.', 'AbortError')
    })
    expect(await chooseFolder()).toBeNull()
    expect(settings.get(FOLDER_SETTING_KEY)).toBe(folder)
  })

  it('throws any other failure', async () => {
    installPicker(async () => {
      throw new DOMException('File picker already active.', 'NotAllowedError')
    })
    await expect(chooseFolder()).rejects.toThrow('File picker already active.')
  })

  it('returns null without a picker', async () => {
    expect(await chooseFolder()).toBeNull()
  })

  it('tells subscribers, and stops when they unsubscribe', async () => {
    installPicker()
    const listener = vi.fn()
    const unsubscribe = subscribeFolder(listener)
    await chooseFolder()
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    await forgetFolder()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('loadFolder and forgetFolder', () => {
  it('answers null when nothing was chosen, or storage cannot be read', async () => {
    expect(await loadFolder()).toBeNull()
    vi.mocked(getSetting).mockRejectedValueOnce(new Error('blocked'))
    expect(await loadFolder()).toBeNull()
  })

  it('ignores a stored value that is not a folder', async () => {
    settings.set(FOLDER_SETTING_KEY, { kind: 'file' })
    expect(await loadFolder()).toBeNull()
  })

  it('forgets the folder', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    await forgetFolder()
    expect(await loadFolder()).toBeNull()
  })
})

describe('folder permission', () => {
  it('reads it without asking', async () => {
    folder.permission = 'prompt'
    expect(await folderPermission(asDirectoryHandle(folder))).toBe('prompt')
    expect(folder.requests).toBe(0)
  })

  it('takes a handle with no permission calls as writable', async () => {
    const bare = { kind: 'directory', name: 'x' } as unknown as FileSystemDirectoryHandle
    expect(await folderPermission(bare)).toBe('granted')
    expect(await allowFolder(bare)).toBe('granted')
  })

  it('takes a query that throws as needing to be asked again', async () => {
    folder.queryPermission = async () => {
      throw new Error('gone')
    }
    expect(await folderPermission(asDirectoryHandle(folder))).toBe('prompt')
  })

  it('asks again on request, and tells subscribers', async () => {
    folder.permission = 'prompt'
    const listener = vi.fn()
    const unsubscribe = subscribeFolder(listener)
    expect(await allowFolder(asDirectoryHandle(folder))).toBe('granted')
    expect(folder.requests).toBe(1)
    expect(listener).toHaveBeenCalled()
    unsubscribe()
  })

  it('answers denied when the request itself is refused (no user activation)', async () => {
    folder.requestPermission = async () => {
      throw new DOMException('User activation is required to request permissions.', 'SecurityError')
    }
    expect(await allowFolder(asDirectoryHandle(folder))).toBe('denied')
  })
})

describe('copyTakeToFolder', () => {
  it('does nothing when no folder was chosen', async () => {
    expect(await copyTakeToFolder(take('recording_a.webm'))).toEqual({ kind: 'off' })
  })

  it('writes every file of the take under the name given', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    const outcome = await copyTakeToFolder(
      take('recording_2026-12-06_10-00-00.webm', 'recording_2026-12-06_10-00-00_webcam.webm'),
    )
    expect(outcome).toEqual({ kind: 'copied', folderName: 'Takes', count: 2 })
    expect(folder.committedNames()).toEqual([
      'recording_2026-12-06_10-00-00.webm',
      'recording_2026-12-06_10-00-00_webcam.webm',
    ])
    expect(await folder.text('recording_2026-12-06_10-00-00_webcam.webm')).toBe(
      'bytes of recording_2026-12-06_10-00-00_webcam.webm',
    )
  })

  // ESCSUITE-577: the marks travel with the take, as a text file beside it.
  it('writes the take\'s marks beside it, one "m:ss Mark N" line each', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    const outcome = await copyTakeToFolder(
      take('recording_2026-12-06_10-00-00.webm', 'recording_2026-12-06_10-00-00_webcam.webm'),
      [1.25, 65.9, 3600.4],
    )
    expect(outcome).toEqual({ kind: 'copied', folderName: 'Takes', count: 3 })
    expect(folder.committedNames()).toEqual([
      'recording_2026-12-06_10-00-00.webm',
      'recording_2026-12-06_10-00-00_marks.txt',
      'recording_2026-12-06_10-00-00_webcam.webm',
    ])
    expect(await folder.text('recording_2026-12-06_10-00-00_marks.txt')).toBe(
      '0:01 Mark 1\n1:05 Mark 2\n60:00 Mark 3\n',
    )
  })

  it('writes no marks file for a take without marks', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    expect(await copyTakeToFolder(take('recording_2026-12-06_10-00-00.webm'), [])).toEqual({
      kind: 'copied',
      folderName: 'Takes',
      count: 1,
    })
    expect(await copyTakeToFolder(take('recording_2026-12-06_10-00-00.webm'))).toEqual({
      kind: 'copied',
      folderName: 'Takes',
      count: 1,
    })
    expect(folder.committedNames()).toEqual(['recording_2026-12-06_10-00-00.webm'])
  })

  it('counts a marks file that fails like any other file of the take', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    // The marks file is written last, after the take's media.
    folder.writeErrorAt = 2
    folder.writeError = new DOMException('full', 'QuotaExceededError')
    expect(await copyTakeToFolder(take('recording_2026-12-06_10-00-00.webm'), [2])).toEqual({
      kind: 'failed',
      folderName: 'Takes',
      reason: 'the disk is full',
      failedCount: 1,
      count: 2,
    })
    expect(folder.committedNames()).toEqual(['recording_2026-12-06_10-00-00.webm'])
  })

  it('writes nothing, and says permission lapsed, when the folder is no longer writable', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    folder.permission = 'prompt'
    const listener = vi.fn()
    const unsubscribe = subscribeFolder(listener)
    const outcome = await copyTakeToFolder(take('a.webm'))
    unsubscribe()
    expect(outcome).toMatchObject({ kind: 'failed', folderName: 'Takes', reason: expect.stringMatching(/permission/) })
    expect(folder.committedNames()).toEqual([])
    // It never asks itself: there is no click to ask from.
    expect(folder.requests).toBe(0)
    // The setting re-reads, so it can offer to give permission back.
    expect(listener).toHaveBeenCalled()
  })

  it('keeps going past a file that fails, aborting only that one, and reports why', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    folder.writeErrorAt = 1
    folder.writeError = new DOMException('full', 'QuotaExceededError')
    const outcome = await copyTakeToFolder(take('a.webm', 'b.webm'))
    expect(outcome).toEqual({ kind: 'failed', folderName: 'Takes', reason: 'the disk is full', failedCount: 1, count: 2 })
    expect(folder.aborts).toBe(1)
    expect(folder.committedNames()).toEqual(['b.webm'])
    // The file the failed write made is not left behind empty.
    expect(folder.removed).toEqual(['a.webm'])
    expect([...folder.files.keys()]).toEqual(['b.webm'])
  })

  // ESCSUITE-584: Chromium lets go of an aborted writable's lock a moment
  // after abort() resolves, and a removeEntry in that moment fails. The file
  // the write made must still go, not stay behind empty.
  it('removes the file a failed write made even while the aborted stream still holds it', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    folder.writeErrorAt = 1
    folder.writeError = new DOMException('full', 'QuotaExceededError')
    folder.lockedAfterAbort = 2
    const outcome = await copyTakeToFolder(take('a.webm'))
    expect(outcome).toMatchObject({ kind: 'failed', reason: 'the disk is full' })
    expect(folder.removed).toEqual(['a.webm'])
    expect([...folder.files.keys()]).toEqual([])
    expect(folder.removeAttempts).toBe(3)
  })

  it('gives up on a file that stays locked, after a bounded wait, and still says why', async () => {
    vi.useFakeTimers()
    try {
      settings.set(FOLDER_SETTING_KEY, folder)
      folder.writeErrorAt = 1
      folder.writeError = new DOMException('full', 'QuotaExceededError')
      folder.lockedAfterAbort = Infinity
      const copying = copyTakeToFolder(take('a.webm'))
      await vi.advanceTimersByTimeAsync(5_000)
      expect(await copying).toMatchObject({ kind: 'failed', reason: 'the disk is full' })
      expect(folder.removed).toEqual([])
      expect(folder.removeAttempts).toBeGreaterThan(1)
      expect(folder.removeAttempts).toBeLessThan(10)
    } finally {
      vi.useRealTimers()
    }
  })

  it('tries a removal only once when it fails for a reason other than the lock', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    folder.writeErrorAt = 1
    folder.writeError = new DOMException('full', 'QuotaExceededError')
    folder.removeEntry = async () => {
      folder.removeAttempts += 1
      throw new DOMException('gone', 'NotFoundError')
    }
    expect(await copyTakeToFolder(take('a.webm'))).toMatchObject({ kind: 'failed', reason: 'the disk is full' })
    expect(folder.removeAttempts).toBe(1)
  })

  it('reports the first failure when several files fail, and an abort that throws changes nothing', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    folder.writeErrorAt = 1
    folder.writeError = new DOMException('full', 'QuotaExceededError')
    folder.abortError = new DOMException('closed', 'InvalidStateError')
    const outcome = await copyTakeToFolder(take('a.webm'))
    expect(outcome).toMatchObject({ reason: 'the disk is full' })

    folder.writeErrorAt = 0
    folder.abortError = null
    let n = 0
    folder.getFileHandleError = null
    const getFileHandle = folder.getFileHandle.bind(folder)
    folder.getFileHandle = async (name: string, options?: { create?: boolean }) => {
      if (options?.create) {
        n += 1
        throw new DOMException('x', n === 1 ? 'NotFoundError' : 'QuotaExceededError')
      }
      return getFileHandle(name, options)
    }
    expect(await copyTakeToFolder(take('a.webm', 'b.webm'))).toEqual({
      kind: 'failed',
      folderName: 'Takes',
      reason: 'the folder was moved or deleted',
      failedCount: 2,
      count: 2,
    })
  })

  it('leaves a file that was already there when writing over it fails', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    await folder.getFileHandle('a.webm', { create: true })
    folder.writeErrorAt = 1
    folder.writeError = new DOMException('full', 'QuotaExceededError')
    await copyTakeToFolder(take('a.webm'))
    expect(folder.removed).toEqual([])
    expect(folder.files.has('a.webm')).toBe(true)
  })

  it('never removes an entry it could not read, only one it is sure it made', async () => {
    // The existence check fails for a reason other than "not found" (a
    // directory of that name, a transient error); the entry may be the user's.
    settings.set(FOLDER_SETTING_KEY, folder)
    await folder.getFileHandle('a.webm', { create: true })
    const realGetFileHandle = folder.getFileHandle.bind(folder)
    let checks = 0
    folder.getFileHandle = async (name, options) => {
      checks += 1
      if (checks === 1) throw new DOMException('busy', 'InvalidStateError')
      return realGetFileHandle(name, options)
    }
    folder.writeErrorAt = 1
    folder.writeError = new DOMException('full', 'QuotaExceededError')
    expect(await copyTakeToFolder(take('a.webm'))).toMatchObject({ kind: 'failed' })
    expect(folder.removed).toEqual([])
    expect(folder.files.has('a.webm')).toBe(true)
  })

  it('removes the file it made when the stream cannot be opened', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    folder.createWritableError = new DOMException('busy', 'NoModificationAllowedError')
    await copyTakeToFolder(take('a.webm'))
    expect(folder.removed).toEqual(['a.webm'])
  })

  it.each([
    ['NotAllowedError', /permission/],
    ['SecurityError', /permission/],
    ['NotFoundError', /moved or deleted/],
    ['NoModificationAllowedError', /another program/],
    ['InvalidStateError', /another program/],
  ])('words a %s for the user', async (name, reason) => {
    settings.set(FOLDER_SETTING_KEY, folder)
    folder.getFileHandleError = new DOMException('x', name)
    const outcome = await copyTakeToFolder(take('a.webm'))
    expect(outcome).toMatchObject({ kind: 'failed', reason: expect.stringMatching(reason) })
  })

  it('passes any other error on in its own words', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    folder.createWritableError = new DOMException('Something odd happened.', 'UnknownError')
    expect(await copyTakeToFolder(take('a.webm'))).toMatchObject({ reason: 'Something odd happened.' })
    folder.createWritableError = 'odd' as unknown as DOMException
    expect(await copyTakeToFolder(take('a.webm'))).toMatchObject({ reason: 'odd' })
  })
})

describe('marksFileText', () => {
  it('numbers the marks in order and floors each time to the second', () => {
    expect(marksFileText([0, 9.999, 59.5, 61])).toBe('0:00 Mark 1\n0:09 Mark 2\n0:59 Mark 3\n1:01 Mark 4\n')
  })
})

describe('folderCopyFailed', () => {
  it('says the take is still in the library, which folder, and why', () => {
    expect(folderCopyFailed({ kind: 'failed', folderName: 'Takes', reason: 'the disk is full', failedCount: 1, count: 1 })).toBe(
      'Saved in your library, but not copied to the folder “Takes”: the disk is full.',
    )
  })

  it('says how many files were left out when only some were', () => {
    expect(folderCopyFailed({ kind: 'failed', folderName: 'Takes', reason: 'the disk is full', failedCount: 1, count: 4 })).toBe(
      'Saved in your library, but 1 of its 4 files was not copied to the folder “Takes”: the disk is full.',
    )
    expect(folderCopyFailed({ kind: 'failed', folderName: 'Takes', reason: 'the disk is full', failedCount: 2, count: 4 })).toBe(
      'Saved in your library, but 2 of its 4 files were not copied to the folder “Takes”: the disk is full.',
    )
  })
})
