// Where a take's copy into the chosen folder stands (ESCSUITE-579).
//
// The save does not wait for the copy (`hooks/useRecordingSave.ts`): the take
// is already in the library, and writing a long one to disk can take a while.
// So the copy reports here instead, and the folder setting reads it: a copy
// running says so, and closing the tab asks first; a finished one says where
// it landed. A failure is not this module's to say: it stays the one notice it
// has always been (`folderCopyFailed`), and this only stops claiming a save.
//
// A count rather than a flag, because a second take can stop while the first
// is still being written: the page must keep asking until the last one ends.
import { subscribeFolder, type FolderCopyOutcome } from './recordingFolder'

export interface FolderCopyStatus {
  /** Copies started and not yet finished. */
  inFlight: number
  /**
   * The folder the last finished copy was written to, until another copy
   * starts, a copy fails, or the folder setting changes.
   */
  savedTo: string | null
}

let status: FolderCopyStatus = { inFlight: 0, savedTo: null }
const listeners = new Set<() => void>()
let stopWatchingFolder: (() => void) | null = null

function update(next: FolderCopyStatus): void {
  status = next
  for (const listener of listeners) listener()
}

/** Where the copies stand now. The same object until something changes. */
export function folderCopyStatus(): FolderCopyStatus {
  return status
}

/**
 * Be told when the copies' status changes. While anyone listens, a folder
 * chosen, forgotten or allowed again drops "saved to", which named the folder
 * as it was.
 */
export function subscribeFolderCopyStatus(listener: () => void): () => void {
  listeners.add(listener)
  stopWatchingFolder ??= subscribeFolder(() => {
    if (status.savedTo !== null) update({ ...status, savedTo: null })
  })
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && stopWatchingFolder) {
      stopWatchingFolder()
      stopWatchingFolder = null
    }
  }
}

/** Count a copy as running until it settles, and keep its outcome. Answers the copy itself. */
export function trackFolderCopy(copy: Promise<FolderCopyOutcome>): Promise<FolderCopyOutcome> {
  update({ inFlight: status.inFlight + 1, savedTo: null })
  const settle = (savedTo: string | null) =>
    update({ inFlight: Math.max(0, status.inFlight - 1), savedTo })
  return copy.then(
    (outcome) => {
      // `off`: no folder was chosen, so there is nothing to say either way.
      settle(outcome.kind === 'copied' ? outcome.folderName : outcome.kind === 'off' ? status.savedTo : null)
      return outcome
    },
    (error: unknown) => {
      settle(null)
      throw error
    },
  )
}
