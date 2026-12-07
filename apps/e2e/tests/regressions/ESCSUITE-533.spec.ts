import { test, expect, type Page } from '@playwright/test'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'
import { runAxeCheck } from '../../utils/accessibility'
import {
  recordFloatingWindowRequests,
  openFloatingControls,
  closeFloatingControls,
  startTake,
} from '../../utils/floatControls'

/**
 * ESCSUITE-533: speaker notes. People recording a walkthrough read from a
 * script; CRAFT now keeps one on the device and shows it in the Float controls
 * window (Document Picture-in-Picture), out of the recording.
 *
 * What "out of the recording" is asserted as, and why:
 *
 * 1. **Never part of a take.** A take is what CRAFT writes: the recorded file
 *    and its metadata in IndexedDB, plus the crash-safe journal in the origin
 *    private file system while it records. After a take recorded and stopped
 *    with notes on screen (and typed into mid-take), every record in every
 *    IndexedDB database (blobs read as bytes, everything else as JSON) and
 *    every OPFS file is scanned for a unique marker in the notes: it must be
 *    absent. The only place the marker may live is the one `localStorage` key
 *    the notes are kept under.
 *
 * 2. **Not on a captured tab's surface.** A tab or window capture records the
 *    pixels of that tab's own document. The Picture-in-Picture window is a
 *    separate top-level window with its own document, so it is in no tab's
 *    capture. With Float controls open the notes are drawn only there: the
 *    CRAFT tab's own document (its text and every form field's value) must
 *    not contain the marker, so even a capture of CRAFT's own tab could not
 *    show them, while the window's document must. This is asserted on the
 *    DOM rather than on decoded frames: headless Chromium composites no
 *    windows, so a frame check could not fail, and the DOM is what the
 *    browser paints a tab from. A whole-screen capture does show any window
 *    on screen; /limitations says so.
 *
 * Plus: the notes survive a reload, the window grows for them and they
 * scroll and resize there, typing shortcut letters in them starts, pauses or
 * stops nothing, and axe passes on the notes in both windows.
 *
 * Chromium only (the ticket's scope): the Float controls spec covers the
 * window in other engines.
 */

const CRAFT_URL = 'http://localhost:5174'
const NOTES_KEY = 'escapecraft-speaker-notes'

async function openCraft(page: Page): Promise<void> {
  await recordFloatingWindowRequests(page)
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  await page.goto(CRAFT_URL)
  await waitForAppReady(page, 'craft')
}

/** Every place on the CRAFT tab's own document that text could be drawn from. */
async function tabSurfaceText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const fields = [...document.querySelectorAll('textarea, input')].map(
      (field) => (field as HTMLTextAreaElement | HTMLInputElement).value
    )
    return [document.body.innerText, ...fields].join('\n')
  })
}

/** Every IndexedDB record and OPFS file this origin holds, as text. */
async function everythingStored(page: Page): Promise<{ indexedDb: string[]; opfs: string[] }> {
  return page.evaluate(async () => {
    const asText = async (blob: Blob) => new TextDecoder('latin1').decode(await blob.arrayBuffer())
    const flatten = async (value: unknown): Promise<string> => {
      if (value instanceof Blob) return asText(value)
      if (value instanceof ArrayBuffer) return new TextDecoder('latin1').decode(value)
      if (Array.isArray(value)) return (await Promise.all(value.map(flatten))).join('\n')
      if (value && typeof value === 'object') {
        const parts = await Promise.all(
          Object.entries(value as Record<string, unknown>).map(async ([key, inner]) => `${key}=${await flatten(inner)}`)
        )
        return parts.join('\n')
      }
      return String(value)
    }

    const indexedDb: string[] = []
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      for (const storeName of [...db.objectStoreNames]) {
        const records = await new Promise<unknown[]>((resolve, reject) => {
          const request = db.transaction(storeName, 'readonly').objectStore(storeName).getAll()
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
        for (const record of records) indexedDb.push(`${name}/${storeName}: ${await flatten(record)}`)
      }
      db.close()
    }

    const opfs: string[] = []
    const walk = async (dir: FileSystemDirectoryHandle, path: string) => {
      for await (const entry of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
        if (entry.kind === 'file') {
          opfs.push(`${path}${entry.name}: ${await asText(await (entry as FileSystemFileHandle).getFile())}`)
        } else {
          await walk(entry as FileSystemDirectoryHandle, `${path}${entry.name}/`)
        }
      }
    }
    await walk(await navigator.storage.getDirectory(), '/')
    return { indexedDb, opfs }
  })
}

test.describe('ESCAPECRAFT speaker notes (ESCSUITE-533)', () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== 'chromium', 'Chromium only; see the header comment')
  })

  test.afterEach(async ({ page, context }) => {
    for (const other of context.pages()) {
      if (other !== page && !other.isClosed()) await closeFloatingControls(other)
    }
  })

  test('notes persist across a reload and pass axe on the page', async ({ page }) => {
    await openCraft(page)
    const box = page.getByRole('textbox', { name: 'Speaker notes' })
    await expect(box).toHaveValue('')
    await expect(box).toHaveAccessibleDescription(/^Stays on this device and isn’t recorded\./)

    await box.fill('Welcome everyone\nFirst, open the settings')
    await page.reload()
    await waitForAppReady(page, 'craft')

    await expect(page.getByRole('textbox', { name: 'Speaker notes' })).toHaveValue(
      'Welcome everyone\nFirst, open the settings'
    )
    expect(await page.evaluate((key) => localStorage.getItem(key), NOTES_KEY)).toBe(
      'Welcome everyone\nFirst, open the settings'
    )

    const section = page.getByRole('region', { name: 'Speaker notes' })
    await expect(section).toBeVisible()
    await section.evaluate((el) => el.setAttribute('data-e2e-speaker-notes', ''))
    const results = await runAxeCheck(page, { includeSelector: '[data-e2e-speaker-notes]' })
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
  })

  test('notes show in the Float controls window, scroll and resize there, and are never part of the take', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const marker = `SCRIPT-MARKER-${Date.now().toString(36)}`
    const lines = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}: ${marker}`).join('\n')

    await openCraft(page)
    test.skip(!(await page.evaluate(() => 'documentPictureInPicture' in window)), 'No Document Picture-in-Picture')
    await page.getByRole('textbox', { name: 'Speaker notes' }).fill(lines)

    const floating = await openFloatingControls(page)
    // The window grows for the notes (360x160 is kept when there are none,
    // which the Float controls spec pins).
    expect(await page.evaluate(() => (window as unknown as { __floatRequests: unknown[] }).__floatRequests)).toEqual([
      { width: 360, height: 360 },
    ])
    await floating.setViewportSize({ width: 360, height: 360 })

    const notes = floating.getByRole('textbox', { name: 'Speaker notes' })
    await expect(notes).toHaveValue(lines)
    await expect(notes).toHaveAccessibleDescription('Stays on this device and isn’t recorded.')
    // The controls stay in view above the notes, and the notes fit the window
    // and scroll inside themselves.
    const controls = floating.getByRole('main', { name: 'Recorder controls' })
    await expect(controls.getByRole('button', { name: 'Start recording' })).toBeInViewport({ ratio: 1 })
    await expect(notes).toBeInViewport({ ratio: 1 })
    const box = await notes.evaluate((el) => ({
      scrollable: el.scrollHeight > el.clientHeight,
      overflowY: getComputedStyle(el).overflowY,
      resize: getComputedStyle(el).resize,
      documentHeight: document.documentElement.scrollHeight,
    }))
    expect(box).toEqual({ scrollable: true, overflowY: 'auto', resize: 'vertical', documentHeight: 360 })

    // While the window shows them, the CRAFT tab draws no notes at all.
    await expect(page.getByText('Your notes are in the Float controls window.')).toBeVisible()
    expect(await tabSurfaceText(page)).not.toContain(marker)
    expect(await floating.evaluate(() => document.body.innerText + (document.querySelector('textarea')?.value ?? ''))).toContain(marker)

    // Axe on the window's own document, notes included.
    const windowResults = await runAxeCheck(floating)
    expect(windowResults.violations, JSON.stringify(windowResults.violations, null, 2)).toEqual([])

    // Record a take, editing the notes mid-take: the letters typed are text,
    // not shortcuts (s stops, p pauses).
    await startTake(page)
    await notes.click()
    await notes.press('Control+End')
    await floating.keyboard.type(`\nps ${marker}`)
    await expect(notes).toHaveValue(`${lines}\nps ${marker}`)
    await expect(floating.getByRole('button', { name: 'Pause recording' })).toBeVisible()
    await page.waitForTimeout(1500)
    expect(await tabSurfaceText(page)).not.toContain(marker)
    await controls.getByRole('button', { name: 'Stop recording' }).click()
    await expect(page.getByRole('button', { name: /^Play / })).toHaveCount(1, { timeout: 30_000 })

    // Nothing CRAFT stored for the take mentions the notes.
    const stored = await everythingStored(page)
    expect(stored.indexedDb.length).toBeGreaterThan(0)
    expect(stored.indexedDb.some((record) => record.length > 1000)).toBe(true)
    expect(stored.indexedDb.filter((record) => record.includes(marker))).toEqual([])
    expect(stored.opfs.filter((file) => file.includes(marker))).toEqual([])
    const keysWithMarker = await page.evaluate(
      (needle) => Object.keys(localStorage).filter((key) => (localStorage.getItem(key) ?? '').includes(needle)),
      marker
    )
    expect(keysWithMarker).toEqual([NOTES_KEY])

    // Closing the window puts the box back on the page, edits included.
    await closeFloatingControls(floating)
    await expect(page.getByRole('textbox', { name: 'Speaker notes' })).toHaveValue(`${lines}\nps ${marker}`)
  })
})
