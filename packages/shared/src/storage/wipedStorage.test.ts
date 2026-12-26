import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import artistPage from '../../../../apps/artist/index.html?raw'
import craftPage from '../../../../apps/craft/index.html?raw'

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

function workerInCharge(path: string | null): void {
  const controller = path === null ? null : { scriptURL: location.origin + path }
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { controller } })
}

/** Another tab leaves this note, and the browser tells this one. */
function otherTabLeaves(newValue: string, key = NOTE_KEY): void {
  window.dispatchEvent(new StorageEvent('storage', { key, newValue }))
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

/** The script at the top of an app's page, which leaves the note. */
function headScript(page: string): string {
  const scripts = new DOMParser().parseFromString(page, 'text/html').querySelectorAll('script')
  const plain = [...scripts].find((script) => script.attributes.length === 0)
  return plain?.textContent ?? 'throw new Error("no script")'
}

/** The page starts to arrive, and gets no further. */
function pageStarts(): void {
  delete window.escapesuiteStorageNote
  new Function(headScript(craftPage))()
}

/** A fresh page: the module starts over, the browser's storage does not. */
async function startPage() {
  pageStarts()
  vi.resetModules()
  const page = await import('./wipedStorage')
  page.checkForWipedStorage()
  return page
}

/** The same, once it has had the time to make up its mind. */
async function loadPage() {
  const page = await startPage()
  vi.runAllTimers()
  return page
}

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(performance, 'getEntriesByType')
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('the script that leaves the note', () => {
  it('is the same in both apps, and comes before anything that can hold the page up', () => {
    expect(headScript(craftPage)).toContain(NOTE_KEY)
    expect(headScript(artistPage)).toBe(headScript(craftPage))
    for (const page of [craftPage, artistPage]) {
      expect(page.slice(0, page.indexOf('<script>'))).not.toMatch(/<(script|link|style)\b/)
    }
  })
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
    expect(localStorage.getItem(NOTE_KEY)).toBe('fresh')
  })

  it('waits before it warns, and then tells the page', async () => {
    pageLoad(NOT_CHANGED)
    const page = await startPage()
    const heard = vi.fn()
    page.subscribeStorageWiped(heard)
    expect(page.getStorageWiped()).toBe(false)
    expect(localStorage.getItem(NOTE_KEY)).toBe('kept')
    vi.runAllTimers()
    expect(page.getStorageWiped()).toBe(true)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(NOTE_KEY)).toBe('wiped')
  })

  it('stays quiet when it hears that another tab is on its first visit', async () => {
    pageLoad(NOT_CHANGED)
    const page = await startPage()
    otherTabLeaves('fresh')
    vi.runAllTimers()
    expect(page.getStorageWiped()).toBe(false)
    expect(localStorage.getItem(NOTE_KEY)).toBe('kept')
  })

  it.each([
    ['another tab that had the page too, as when a browser opens its last tabs again', 'kept', NOTE_KEY],
    ['something else in storage', 'fresh', 'another-key'],
  ])('is not talked out of it by %s', async (_, value, key) => {
    pageLoad(NOT_CHANGED)
    const page = await startPage()
    otherTabLeaves(value, key)
    vi.runAllTimers()
    expect(page.getStorageWiped()).toBe(true)
  })

  it.each([
    ['another tab', () => otherTabLeaves('fresh')],
    ['this tab', (page: Awaited<ReturnType<typeof startPage>>) => page.dismissStorageWiped()],
  ])('does not bring back, once it has waited, a warning dismissed in %s', async (_, dismiss) => {
    pageLoad(NOT_CHANGED)
    const page = await startPage()
    // Another tab that found no note got to its warning first.
    otherTabLeaves('wiped')
    expect(page.getStorageWiped()).toBe(true)
    dismiss(page)
    vi.runAllTimers()
    expect(page.getStorageWiped()).toBe(false)
    expect(localStorage.getItem(NOTE_KEY)).not.toBe('wiped')
  })

  it('follows the other tabs: warns when one does, and stops when it is dismissed there', async () => {
    pageLoad(NOT_CHANGED)
    localStorage.setItem(NOTE_KEY, 'kept')
    const page = await loadPage()
    const heard = vi.fn()
    page.subscribeStorageWiped(heard)
    otherTabLeaves('wiped')
    expect(page.getStorageWiped()).toBe(true)
    otherTabLeaves('fresh')
    expect(page.getStorageWiped()).toBe(false)
    expect(heard).toHaveBeenCalledTimes(2)
    otherTabLeaves('wiped', 'another-key')
    expect(page.getStorageWiped()).toBe(false)
  })

  it('stays quiet on a first visit where storage filled up while the page loaded', async () => {
    pageLoad(FROM_NETWORK)
    pageStarts()
    storageThatRefuses()
    vi.resetModules()
    const page = await import('./wipedStorage')
    page.checkForWipedStorage()
    vi.runAllTimers()
    expect(page.getStorageWiped()).toBe(false)
  })

  it('stays quiet on an ordinary return visit', async () => {
    pageLoad(NOT_CHANGED)
    localStorage.setItem(NOTE_KEY, 'kept')
    expect((await loadPage()).getStorageWiped()).toBe(false)
  })

  it('does not take a first visit that was cut short, or a second tab opened with it, for a wipe', async () => {
    pageStarts()
    pageLoad(NOT_CHANGED)
    expect((await loadPage()).getStorageWiped()).toBe(false)
  })

  it('does not guess when the script that leaves the note did not run', async () => {
    pageLoad(NOT_CHANGED)
    delete window.escapesuiteStorageNote
    vi.resetModules()
    const page = await import('./wipedStorage')
    page.checkForWipedStorage()
    vi.runAllTimers()
    expect(page.getStorageWiped()).toBe(false)
    expect(localStorage.getItem(NOTE_KEY)).toBeNull()
  })

  it('still warns on this page when the note cannot be kept', async () => {
    pageLoad(NOT_CHANGED)
    pageStarts()
    storageThatRefuses()
    vi.resetModules()
    const page = await import('./wipedStorage')
    page.checkForWipedStorage()
    vi.runAllTimers()
    expect(page.getStorageWiped()).toBe(true)
  })

  it.each([
    ['the browser reports no sizes', { transferSize: 0, encodedBodySize: 0 }],
    ['the browser reports nothing', undefined],
  ])('does not guess when %s', async (_, timing) => {
    pageLoad(timing)
    expect((await loadPage()).getStorageWiped()).toBe(false)
  })

  it('does not take an update fetched by the offline worker for a wipe', async () => {
    pageLoad(NOT_CHANGED)
    workerInCharge('/sw.js')
    expect((await loadPage()).getStorageWiped()).toBe(false)
  })

  it("still sees a wipe when only the hub's worker is in charge: a visit to the hub brought it back", async () => {
    const before = location.pathname
    history.replaceState(null, '', '/craft/')
    pageLoad(NOT_CHANGED)
    workerInCharge('/sw.js')
    expect((await loadPage()).getStorageWiped()).toBe(true)
    localStorage.clear()
    workerInCharge('/craft/sw.js')
    expect((await loadPage()).getStorageWiped()).toBe(false)
    history.replaceState(null, '', before)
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
