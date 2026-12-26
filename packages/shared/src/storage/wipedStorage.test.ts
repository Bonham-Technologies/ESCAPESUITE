import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const NOTE_KEY = 'escapesuite-storage-note'

/** What the browser says about loading this page. */
function pageLoad(timing?: Partial<PerformanceNavigationTiming>): void {
  Object.defineProperty(performance, 'getEntriesByType', {
    configurable: true,
    value: (type: string) => (type === 'navigation' && timing ? [timing] : []),
  })
}

const NOT_CHANGED = { transferSize: 300, encodedBodySize: 200_000 }
const FROM_NETWORK = { transferSize: 200_300, encodedBodySize: 200_000 }

function workerInCharge(controller: unknown): void {
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { controller } })
}

/** Storage that can be read, is empty, and takes nothing. */
function storageThatRefuses(): void {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {
      throw new DOMException('full', 'QuotaExceededError')
    },
  })
}

/** A fresh page: the module starts over, the browser's storage does not. */
async function loadPage() {
  vi.resetModules()
  const page = await import('./wipedStorage')
  page.checkForWipedStorage()
  return page
}

beforeEach(() => localStorage.clear())

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(performance, 'getEntriesByType')
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('checkForWipedStorage', () => {
  it.each([
    ['the server says its copy is current', NOT_CHANGED],
    ['it used its copy without asking', { transferSize: 0, encodedBodySize: 200_000 }],
  ])('sees a wipe: the browser had the page, %s, but the note is gone', async (_, timing) => {
    pageLoad(timing)
    expect((await loadPage()).getStorageWiped()).toBe(true)
  })

  it('knows a first visit: the whole page came from the network', async () => {
    pageLoad(FROM_NETWORK)
    expect((await loadPage()).getStorageWiped()).toBe(false)
    expect(localStorage.getItem(NOTE_KEY)).toBe('kept')
  })

  it('stays quiet on an ordinary return visit', async () => {
    pageLoad(NOT_CHANGED)
    localStorage.setItem(NOTE_KEY, 'kept')
    expect((await loadPage()).getStorageWiped()).toBe(false)
  })

  it.each([
    ['the browser reports no sizes, as for a page opened from disk', { transferSize: 0, encodedBodySize: 0 }],
    ['the browser reports nothing', undefined],
  ])('does not guess when %s', async (_, timing) => {
    pageLoad(timing)
    expect((await loadPage()).getStorageWiped()).toBe(false)
  })

  it('does not take an update fetched by the offline worker for a wipe', async () => {
    pageLoad(NOT_CHANGED)
    workerInCharge({})
    expect((await loadPage()).getStorageWiped()).toBe(false)
  })

  it('still sees a wipe where a worker could run but none is in charge', async () => {
    pageLoad(NOT_CHANGED)
    workerInCharge(null)
    expect((await loadPage()).getStorageWiped()).toBe(true)
  })

  describe('inside a frame', () => {
    beforeEach(() => {
      pageLoad(NOT_CHANGED)
      Object.defineProperty(window, 'parent', { configurable: true, value: {} })
    })
    afterEach(() => {
      Object.defineProperty(window, 'parent', { configurable: true, value: window })
    })

    it('stays quiet, and leaves a note for the page on its own', async () => {
      expect((await loadPage()).getStorageWiped()).toBe(false)
      expect(localStorage.getItem(NOTE_KEY)).toBe('kept')
    })

    it('leaves a warning nobody has read for the page on its own', async () => {
      localStorage.setItem(NOTE_KEY, 'wiped')
      expect((await loadPage()).getStorageWiped()).toBe(false)
      expect(localStorage.getItem(NOTE_KEY)).toBe('wiped')
    })
  })

  it('stays quiet where the note cannot be written, or every visit would look like a wipe', async () => {
    pageLoad(NOT_CHANGED)
    storageThatRefuses()
    expect((await loadPage()).getStorageWiped()).toBe(false)
  })

  it('keeps warning on the next page until it is dismissed', async () => {
    pageLoad(NOT_CHANGED)
    await loadPage()
    const next = await loadPage()
    expect(next.getStorageWiped()).toBe(true)

    next.dismissStorageWiped()
    expect(next.getStorageWiped()).toBe(false)
    expect((await loadPage()).getStorageWiped()).toBe(false)
  })
})

describe('dismissStorageWiped', () => {
  it('tells whoever listens, until they stop listening', async () => {
    pageLoad(NOT_CHANGED)
    const page = await loadPage()
    const heard = vi.fn()
    const stop = page.subscribeStorageWiped(heard)
    page.dismissStorageWiped()
    expect(heard).toHaveBeenCalledTimes(1)
    stop()
    page.dismissStorageWiped()
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('works on this page even when the note cannot be written', async () => {
    pageLoad(NOT_CHANGED)
    const page = await loadPage()
    storageThatRefuses()
    page.dismissStorageWiped()
    expect(page.getStorageWiped()).toBe(false)
  })
})
