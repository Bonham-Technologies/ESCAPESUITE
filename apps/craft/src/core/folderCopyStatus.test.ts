// ESCSUITE-579: where a take's folder copy stands, for the folder setting.
// The setting's own behaviour is in RecordingFolderSetting.test.tsx; this
// holds the counting on its own.
import { describe, it, expect } from 'vitest'
import { folderCopyStatus, trackFolderCopy } from './folderCopyStatus'
import type { FolderCopyOutcome } from './recordingFolder'

function deferred() {
  let resolve!: (outcome: FolderCopyOutcome) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<FolderCopyOutcome>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('trackFolderCopy', () => {
  it('counts each copy until it settles, and keeps the last one’s folder', async () => {
    const first = deferred()
    const second = deferred()
    const a = trackFolderCopy(first.promise)
    const b = trackFolderCopy(second.promise)
    expect(folderCopyStatus()).toEqual({ inFlight: 2, savedTo: null })

    first.resolve({ kind: 'copied', folderName: 'Takes', count: 1 })
    await a
    expect(folderCopyStatus()).toEqual({ inFlight: 1, savedTo: 'Takes' })

    second.resolve({ kind: 'copied', folderName: 'Takes', count: 1 })
    await b
    expect(folderCopyStatus()).toEqual({ inFlight: 0, savedTo: 'Takes' })
  })

  it('claims no save for a failed copy, and hands its outcome on', async () => {
    const outcome: FolderCopyOutcome = { kind: 'failed', folderName: 'Takes', reason: 'the disk is full', failedCount: 1, count: 1 }
    await expect(trackFolderCopy(Promise.resolve(outcome))).resolves.toBe(outcome)
    expect(folderCopyStatus()).toEqual({ inFlight: 0, savedTo: null })
  })

  it('stops counting a copy that rejects, and passes the rejection on', async () => {
    const copy = deferred()
    const tracked = trackFolderCopy(copy.promise)
    expect(folderCopyStatus().inFlight).toBe(1)
    copy.reject(new Error('gone'))
    await expect(tracked).rejects.toThrow('gone')
    expect(folderCopyStatus()).toEqual({ inFlight: 0, savedTo: null })
  })

  it('says nothing either way when no folder was chosen', async () => {
    await trackFolderCopy(Promise.resolve({ kind: 'off' }))
    expect(folderCopyStatus()).toEqual({ inFlight: 0, savedTo: null })
  })
})
