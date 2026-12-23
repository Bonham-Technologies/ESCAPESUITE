// An in-memory folder the user picked with `showDirectoryPicker` (ESCSUITE-530),
// with the parts of `FileSystemDirectoryHandle` the folder copy uses: the
// permission calls and `getFileHandle(name, { create: true })`, whose
// writable commits on `close()` the way Chromium's does (writes land in a
// swap copy, and `abort()` leaves the file as it was). An aborted writable's
// lock can outlive `abort()` for a moment, as Chromium's does (ESCSUITE-584):
// see `lockedAfterAbort`.

import { LocksDouble } from './opfs'

// These suites use the same cross-tab locking semantics as crash recovery.
Object.defineProperty(navigator, 'locks', { configurable: true, value: new LocksDouble() })

export class PickedFileDouble {
  readonly kind = 'file'
  /** What the last committed write left in the file. */
  committed: Blob | null = null
  readonly name: string
  private readonly folder: PickedFolderDouble
  constructor(name: string, folder: PickedFolderDouble) {
    this.name = name
    this.folder = folder
  }

  async isSameEntry(other: PickedFileDouble) {
    return other === this
  }

  async getFile() {
    return this.committed ?? new Blob()
  }

  async createWritable() {
    const folder = this.folder
    if (folder.createWritableError) throw folder.createWritableError
    let pending: Blob[] = []
    let open = true
    return {
      write: async (data: Blob) => {
        if (!open) throw new DOMException('closed', 'InvalidStateError')
        if (folder.writeGate) await folder.writeGate
        folder.writes += 1
        if (folder.writeErrorAt === folder.writes && folder.writeError) throw folder.writeError
        pending.push(data)
      },
      close: async () => {
        open = false
        this.committed = new Blob(pending)
      },
      abort: async () => {
        open = false
        pending = []
        folder.aborts += 1
        folder.lockedRemoves = folder.lockedAfterAbort
        if (folder.abortError) throw folder.abortError
      },
    }
  }
}

export class PickedFolderDouble {
  readonly kind = 'directory'
  readonly files = new Map<string, PickedFileDouble>()
  /** What `queryPermission({ mode: 'readwrite' })` answers. */
  permission: PermissionState = 'granted'
  /** What `requestPermission({ mode: 'readwrite' })` answers, and leaves `permission` at. */
  requestAnswer: PermissionState = 'granted'
  requests = 0
  /** Names `removeEntry` took away. */
  removed: string[] = []
  writes = 0
  aborts = 0
  /** Fail the Nth write (1-based) with `writeError`. */
  writeErrorAt = 0
  writeError: DOMException | null = null
  createWritableError: DOMException | null = null
  /** While set, every write waits for it: a slow disk (ESCSUITE-579). */
  writeGate: Promise<unknown> | null = null
  /** What `abort()` throws after discarding the write, if anything. */
  abortError: DOMException | null = null
  getFileHandleError: DOMException | null = null
  /**
   * How many `removeEntry` calls after an abort still find the writable's
   * lock and fail with NoModificationAllowedError, as Chromium's do for a
   * moment after `abort()` resolves (ESCSUITE-584). `Infinity` is a lock that
   * never lets go (another program holding the file).
   */
  lockedAfterAbort = 0
  /** Calls left that find the lock (set from `lockedAfterAbort` by an abort). */
  lockedRemoves = 0
  /** Every `removeEntry` call, the locked ones included. */
  removeAttempts = 0

  readonly name: string
  constructor(name = 'Recordings') {
    this.name = name
  }

  async queryPermission(descriptor: { mode: string }): Promise<PermissionState> {
    if (descriptor.mode !== 'readwrite') throw new Error('the folder copy only ever asks for readwrite')
    return this.permission
  }

  async requestPermission(descriptor: { mode: string }): Promise<PermissionState> {
    if (descriptor.mode !== 'readwrite') throw new Error('the folder copy only ever asks for readwrite')
    this.requests += 1
    this.permission = this.requestAnswer
    return this.permission
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<PickedFileDouble> {
    if (this.getFileHandleError) throw this.getFileHandleError
    let file = this.files.get(name)
    if (!file) {
      if (!options?.create) throw new DOMException(`${name} not found`, 'NotFoundError')
      file = new PickedFileDouble(name, this)
      this.files.set(name, file)
    }
    return file
  }

  async removeEntry(name: string): Promise<void> {
    this.removeAttempts += 1
    if (this.lockedRemoves > 0) {
      this.lockedRemoves -= 1
      throw new DOMException('An attempt was made to modify an object where modifications are not allowed.', 'NoModificationAllowedError')
    }
    if (!this.files.delete(name)) throw new DOMException(`${name} not found`, 'NotFoundError')
    this.removed.push(name)
  }

  /** The committed text of `name`, or null when nothing was committed there. */
  async text(name: string): Promise<string | null> {
    const committed = this.files.get(name)?.committed
    return committed ? committed.text() : null
  }

  /** Names of the files that hold committed bytes. */
  committedNames(): string[] {
    return [...this.files.values()].filter((f) => f.committed).map((f) => f.name).sort()
  }
}

/** The double, typed as the handle the app code takes. */
export const asDirectoryHandle = (folder: PickedFolderDouble): FileSystemDirectoryHandle =>
  folder as unknown as FileSystemDirectoryHandle
