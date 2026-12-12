import { test, expect } from './cspGuard'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  mockGetUserMedia,
  mockMediaRecorder,
  mockSyntheticMedia,
  grantMediaPermissions,
} from '../../utils/media-mocks'
import { canConvertToMp4 } from '../../utils/webcodecs'
import { waitForAppReady } from '../../utils/ready'
import { assertNetworkSilence, trackNetworkSilence } from '../../utils/networkSilence'
import { openFloatingControls, startTake } from '../../utils/floatControls'

/**
 * Smoke tests for the ESCAPECRAFT offline build.
 *
 * These tests verify that the single-file build:
 * 1. Opens straight into the recorder — no gate, no modal, no sign-in
 * 2. Renders the main UI components
 * 3. Has a functional recording interface
 * 4. Talks to nothing outside itself
 */

const CRAFT_URL = 'http://localhost:5184'

test.describe('ESCAPECRAFT Standalone - App Loading', () => {
  test('opens straight into the recorder', async ({ page }) => {
    await page.goto(CRAFT_URL)
    await waitForAppReady(page, 'craft')

    // The recorder itself is on screen — nothing gates it
    await expect(page.getByRole('button', { name: 'Start recording' })).toBeVisible()

    // No blocking modal (activation / sign-in / upgrade prompts are all gone)
    expect(await page.getByRole('dialog').count()).toBe(0)
  })

  test('does not show the ESCAPEPLAN hub link', async ({ page }) => {
    await page.goto(CRAFT_URL)
    await waitForAppReady(page, 'craft')

    // Prove the page actually rendered the recorder before trusting the
    // absence below — a gutted build would also show zero hub links, which
    // is the pure-negative shape ESCSUITE-201 (hunt K-U1) flagged here.
    await expect(page.getByRole('button', { name: 'Start recording' })).toBeVisible()

    // The hub link only renders in hosted mode (isStandaloneMode() gates it)
    expect(await page.getByRole('link', { name: '← ESCAPE Suite' }).count()).toBe(0)
  })

  test('has page title', async ({ page }) => {
    await page.goto(CRAFT_URL)
    await expect(page).toHaveTitle(/ESCAPECRAFT/)
  })

  test('app content is visible', async ({ page }) => {
    await page.goto(CRAFT_URL)
    await waitForAppReady(page, 'craft')

    // A distinct real element from "opens straight into the recorder"
    // above: the app's header, always rendered.
    await expect(page.locator('header')).toBeVisible()
  })
})

test.describe('ESCAPECRAFT Standalone - Recording Interface', () => {
  test.beforeEach(async ({ page }) => {
    await mockGetUserMedia(page)
    await mockMediaRecorder(page)
    await grantMediaPermissions(page)
    await page.goto(CRAFT_URL)
    await waitForAppReady(page, 'craft')
  })

  test('shows recording UI elements', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Start recording' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Screen' })).toBeVisible()
  })

  test('has source selection options', async ({ page }) => {
    // The real source-selection UI is the Screen toggle (`SourceToggles.tsx`).
    await expect(page.getByRole('button', { name: 'Screen' })).toBeVisible()
  })

  test('has webcam toggle', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Webcam' })).toBeVisible()
  })

  test('has microphone toggle', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Microphone', exact: true })).toBeVisible()
  })
})

test.describe('ESCAPECRAFT Standalone - Theme Support', () => {
  // ESCSUITE-201: there is no theme-toggle button anywhere in ESCAPECRAFT —
  // `packages/shared/src/theme`'s `ThemeToggle` component exists but CRAFT
  // never renders it; the app only reads a stored preference or
  // `?theme=` (see `accessibility/core.spec.ts`'s theme audits). "has theme
  // toggle" had no feature to find and is deleted rather than kept as a
  // placeholder for a control that does not exist.

  test('defaults to dark on a fresh load regardless of system color scheme', async ({
    page,
  }) => {
    // `theme.ts`'s `DEFAULT_THEME` is 'dark', not 'system' — so a fresh
    // load with no stored preference stays dark even when the OS prefers
    // light. `applyTheme` sets `data-theme="light"` for light and removes
    // the attribute for dark, the same convention the live-theme audits in
    // `accessibility/core.spec.ts` use.
    await page.emulateMedia({ colorScheme: 'light' })
    await page.goto(CRAFT_URL)
    await waitForAppReady(page, 'craft')

    // Prove the page actually rendered the recorder before trusting the
    // absence below — a page that never applied any theme at all would
    // show the same missing attribute.
    await expect(page.getByRole('button', { name: 'Start recording' })).toBeVisible()

    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/)
  })
})

test.describe('ESCAPECRAFT Standalone - No External Dependencies', () => {
  test('makes no requests off the local origin', async ({ page, browserName }) => {
    // ESCSUITE-177 review MEDIUM 4: this test records a real take, which
    // `useRecordingSave` stores as a Blob in IndexedDB — and Playwright's
    // WebKit cannot store a Blob there at all on this platform
    // (`UnknownError: Error preparing Blob/File data to be stored in object
    // store`, the same gap `escapecraft/mp4-download.spec.ts` and the other
    // specs listed in report-177.md were skipped for). Test-level, not
    // describe-level: the other tests in this file do not record and are
    // unaffected.
    test.skip(
      browserName === 'webkit',
      'WebKit cannot store a Blob in IndexedDB in Playwright (UnknownError: Error preparing Blob/File data to be stored in object store)'
    )

    // The offline build may reach nothing at all: no allow-listed hosts.
    const network = await trackNetworkSilence(page.context(), { origin: CRAFT_URL, allowHosts: [] })

    // Real synthetic capture, so a take actually starts and the app runs its
    // own `analytics.recordingStarted()` — an idle page proves only that
    // nothing fires on load, not that a tracked action stays silent.
    await mockSyntheticMedia(page)
    await grantMediaPermissions(page)

    await page.goto(CRAFT_URL)
    await waitForAppReady(page, 'craft')

    // Capability detection is async; the toggles stay disabled until it lands
    // and a take started before then acquires no stream.
    const screenSource = page
      .locator('[class*="sourceToggle"]')
      .filter({ hasText: 'Screen' })
      .last()
    await expect(screenSource.getByRole('button')).toBeEnabled({ timeout: 30_000 })

    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({
      timeout: 30_000,
    })
    await page.getByRole('button', { name: 'Stop recording' }).click()
    // The saved take: `Recording Started` and `Recording Completed` have both
    // been through trackEvent by now.
    await expect(page.getByRole('button', { name: /Open .+ in Editor/ })).toBeVisible({
      timeout: 30_000,
    })

    await page.waitForTimeout(2000)

    // The offline build is air-gapped: no auth, no analytics, no phoning home
    assertNetworkSilence(network)

    // And the reason is stronger than "the call was made and went nowhere":
    // the analytics runtime is not in the bundle at all, so there is no queue
    // for an event to sit in and no injected script to drain it.
    const analyticsRuntime = await page.evaluate(() => ({
      va: typeof (window as unknown as { va?: unknown }).va,
      queue: typeof (window as unknown as { vaq?: unknown }).vaq,
      scripts: document.querySelectorAll('script[src*="vercel"]').length,
    }))
    expect(analyticsRuntime).toEqual({ va: 'undefined', queue: 'undefined', scripts: 0 })
  })

  test('converts a recording to MP4 without leaving the page', async ({ page, browserName }) => {
    test.setTimeout(180_000)
    // ESCSUITE-177 review MEDIUM 4: same WebKit Blob-in-IndexedDB gap as
    // "makes no requests off the local origin" above — this test needs the
    // recorded take saved too, before it ever gets to the MP4 conversion.
    test.skip(
      browserName === 'webkit',
      'WebKit cannot store a Blob in IndexedDB in Playwright (UnknownError: Error preparing Blob/File data to be stored in object store)'
    )

    const network = await trackNetworkSilence(page.context(), { origin: CRAFT_URL, allowHosts: [] })

    await mockSyntheticMedia(page)
    await grantMediaPermissions(page)
    await page.goto(CRAFT_URL)
    await waitForAppReady(page, 'craft')

    // MP4 conversion needs an H.264 encoder behind WebCodecs; a browser
    // without one shows the button disabled with its reason, which
    // `tests/escapecraft/mp4-download.spec.ts` covers. What is being asserted
    // here is that converting needs no network.
    test.skip(!(await canConvertToMp4(page)), 'This browser cannot encode H.264')

    const screenSource = page
      .locator('[class*="sourceToggle"]')
      .filter({ hasText: 'Screen' })
      .last()
    await expect(screenSource.getByRole('button')).toBeEnabled({ timeout: 30_000 })

    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({
      timeout: 30_000,
    })
    await page.waitForTimeout(2000)
    await page.getByRole('button', { name: 'Stop recording' }).click()
    await expect(page.getByRole('button', { name: /Open .+ in Editor/ })).toBeVisible({
      timeout: 30_000,
    })

    // MP4 conversion is WebCodecs + Mediabunny, both inlined in this one file.
    // The download proves it produced a file; the empty request list proves it
    // did so without a server.
    const downloadPromise = page.waitForEvent('download', { timeout: 150_000 })
    await page.getByRole('button', { name: /Download .+ as MP4/ }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/\.mp4$/)

    assertNetworkSilence(network)
  })

  // ESCSUITE-400: the "Float controls" window is a second document, and its
  // styles are copied in from this one. Requests are tracked on the context,
  // not the page, so anything the floating window itself fetched is counted.
  test('floats the controls in a Picture-in-Picture window with no request off the origin', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Runs in Chromium; see tests/escapecraft/float-controls.spec.ts for the other browsers')

    const externalCalls: string[] = []
    context.on('request', (request) => {
      const url = request.url()
      if (!url.startsWith('data:') && !url.startsWith('blob:') && !url.includes('localhost:5184')) {
        externalCalls.push(url)
      }
    })

    await mockSyntheticMedia(page)
    await grantMediaPermissions(page)
    await page.goto(CRAFT_URL)
    await waitForAppReady(page, 'craft')

    await startTake(page)
    const floating = await openFloatingControls(page)
    await expect(floating.getByRole('button', { name: 'Pause recording' })).toBeVisible()
    await expect(floating.getByText('Mic')).toBeVisible()
    await page.waitForTimeout(2000)
    await floating.getByRole('button', { name: 'Stop recording' }).click()
    await expect(page.getByRole('button', { name: /^Play / })).toBeVisible({ timeout: 30_000 })

    expect(externalCalls).toHaveLength(0)
  })

  test('single HTML file contains all assets', async ({ page }) => {
    const requests: string[] = []

    page.on('request', (request) => {
      const url = request.url()
      // Ignore data URLs and the initial page load
      if (!url.startsWith('data:') && !url.includes('localhost:5184')) {
        requests.push(url)
      }
    })

    await page.goto(CRAFT_URL)
    await waitForAppReady(page, 'craft')

    // Single-file build should not request external JS/CSS
    const externalAssets = requests.filter(
      (url) => url.endsWith('.js') || url.endsWith('.css')
    )
    expect(externalAssets).toHaveLength(0)
  })
})

/**
 * ESCSUITE-259: the same file served from a plain web server (this project's
 * `vite preview` on 5184) has no ESCAPEARTIST at `/artist/` either, and the offline
 * build is not given an absolute editor address, so the header button is
 * disabled with the same reason rather than opening a 404.
 */
test.describe('ESCAPECRAFT Standalone - served over http', () => {
  test('the header "Open Editor" is disabled with its reason, and a click opens nothing', async ({ page, context }) => {
    const REASON = "Download this recording's WebM and import it into the offline ESCAPEARTIST file."
    const opened: string[] = []
    context.on('page', (popup) => opened.push(popup.url()))

    await page.goto(CRAFT_URL)
    await waitForAppReady(page, 'craft')

    const header = page.getByRole('button', { name: 'Open Editor in new window' })
    await expect(header).toBeDisabled()
    await expect(header).toHaveAttribute('title', REASON)
    await expect(header).toHaveAccessibleDescription(REASON)

    await header.click({ force: true }).catch(() => {})
    await page.waitForTimeout(500)
    expect(opened).toEqual([])
  })

  // ESCSUITE-467: a worklet module the offline policy refuses raises no
  // securitypolicyviolation event in Chromium, so the cspGuard fixture cannot
  // see it; the app's own log line can. Served over http the module loads as
  // a blob: URL (the file:// case below takes the data: retry), and script-src
  // must admit it.
  test('a take records its audio through the AudioWorklet\'s blob module under the offline policy', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'The module kind per engine over http is measured in Chromium only')
    const lines: string[] = []
    page.on('console', (message) => {
      const text = message.text()
      if (/Recording audio through/.test(text)) lines.push(text)
    })

    await mockSyntheticMedia(page)
    await grantMediaPermissions(page)
    await page.goto(CRAFT_URL)
    await waitForAppReady(page, 'craft')

    const screenSource = page.locator('[class*="sourceToggle"]').filter({ hasText: 'Screen' }).last()
    await expect(screenSource.getByRole('button')).toBeEnabled({ timeout: 30_000 })

    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1000)
    await page.getByRole('button', { name: 'Stop recording' }).click()
    await expect.poll(() => lines.length, { timeout: 10_000 }).toBeGreaterThan(0)

    expect(lines.filter((line) => /through an AudioWorklet \(blob module\)/.test(line))).toHaveLength(1)
    expect(lines.filter((line) => /ScriptProcessorNode/.test(line))).toHaveLength(0)
  })
})

/**
 * ESCSUITE-221: the released file is run from disk. `/artist/` there is
 * `file:///artist/`, a browser error page, so both editor buttons are disabled
 * with a reason instead. This is the one case that needs a real `file://`
 * document — the other tests in this file run against the served build.
 */
test.describe('ESCAPECRAFT Standalone - opened from file://', () => {
  const REASON = "Download this recording's WebM and import it into the offline ESCAPEARTIST file."
  const CRAFT_FILE = pathToFileURL(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../craft/dist/index.html')
  ).href

  const expectBlockedWithReason = async (button: import('@playwright/test').Locator) => {
    await expect(button).toBeDisabled()
    await expect(button).toHaveAttribute('title', REASON)
    await expect(button).toHaveAccessibleDescription(REASON)
  }

  // Two cases rather than one: the header button needs no recording, so it is
  // pinned on every standalone browser, while the row button needs a seeded
  // take — a Blob in IndexedDB, which Playwright's WebKit cannot store.
  test('the header "Open Editor" is disabled with its reason, and a click opens nothing', async ({ page, context }) => {
    const opened: string[] = []
    context.on('page', (popup) => opened.push(popup.url()))

    await page.goto(CRAFT_FILE)
    expect(page.url().startsWith('file://')).toBe(true)
    await waitForAppReady(page, 'craft')

    const header = page.getByRole('button', { name: 'Open Editor in new window' })
    await expectBlockedWithReason(header)
    await expect(page.getByText(REASON).first()).toBeVisible()

    // The hunter's probe, inverted: a click goes nowhere — no popup, no error page.
    await header.click({ force: true }).catch(() => {})
    await page.waitForTimeout(500)
    expect(opened).toEqual([])
  })

  test('a recording\'s "Open in Editor" is disabled with the same reason, and a click opens nothing', async ({ page, context, browserName }) => {
    // The seed below stores a Blob in IndexedDB, which Playwright's WebKit
    // cannot do on this platform (`UnknownError: Error preparing Blob/File
    // data to be stored in object store`) — the same gap the two cases above
    // skip for. Whether shipping Safari has it under file:// is ESCSUITE-258.
    test.skip(
      browserName === 'webkit',
      'WebKit cannot store a Blob in IndexedDB in Playwright (UnknownError: Error preparing Blob/File data to be stored in object store)'
    )

    const opened: string[] = []
    context.on('page', (popup) => opened.push(popup.url()))

    await page.goto(CRAFT_FILE)
    expect(page.url().startsWith('file://')).toBe(true)
    await waitForAppReady(page, 'craft')

    // Seed one recording straight into the shared DB — but only once the app's
    // own `getDB()` has created it. Opening it first would create an empty v1
    // database with no stores and break the app.
    await page.waitForFunction(async () => {
      const dbs = await indexedDB.databases()
      if (!dbs.some((d) => d.name === 'video-editor-db')) return false
      const db: IDBDatabase = await new Promise((res, rej) => {
        const r = indexedDB.open('video-editor-db')
        r.onsuccess = () => res(r.result)
        r.onerror = () => rej(r.error)
      })
      const ready = db.objectStoreNames.contains('videos')
      db.close()
      return ready
    })
    await page.evaluate(async () => {
      const db: IDBDatabase = await new Promise((res, rej) => {
        const r = indexedDB.open('video-editor-db', 1)
        r.onsuccess = () => res(r.result)
        r.onerror = () => rej(r.error)
      })
      await new Promise<void>((res, rej) => {
        const tx = db.transaction('videos', 'readwrite')
        tx.objectStore('videos').put({
          id: 'take-1',
          blob: new Blob(['x'], { type: 'video/webm' }),
          metadata: {
            id: 'take-1', name: 'Seeded take', source: 'recording', duration: 1,
            width: 640, height: 360, size: 1, recordedAt: Date.now(), hasAudio: false,
          },
        })
        tx.oncomplete = () => res()
        tx.onerror = () => rej(tx.error)
      })
      db.close()
    })
    await page.reload()

    const row = page.getByRole('button', { name: 'Open Seeded take in Editor' })
    await expect(row).toBeVisible()
    await expectBlockedWithReason(row)
    // The row's note is the second copy of the sentence; the header's is the first.
    await expect(page.getByText(REASON)).toHaveCount(2)

    await row.click({ force: true }).catch(() => {})
    await page.waitForTimeout(500)
    expect(opened).toEqual([])
  })

  // ESCSUITE-317: Chromium mints `blob:null/…` from a file:// page and refuses
  // it as a worklet module, so the offline build used to fall back to the
  // ScriptProcessorNode path on every take. The module is retried as a data: URL.
  test('a take records its audio through the AudioWorklet, not the fallback', async ({ page, browserName }) => {
    const lines: string[] = []
    page.on('console', (message) => {
      const text = message.text()
      if (/Recording audio through/.test(text)) lines.push(text)
    })

    await mockSyntheticMedia(page)
    await grantMediaPermissions(page)
    await page.goto(CRAFT_FILE)
    expect(page.url().startsWith('file://')).toBe(true)
    await waitForAppReady(page, 'craft')

    const screenSource = page.locator('[class*="sourceToggle"]').filter({ hasText: 'Screen' }).last()
    await expect(screenSource.getByRole('button')).toBeEnabled({ timeout: 30_000 })

    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1000)
    await page.getByRole('button', { name: 'Stop recording' }).click()
    // The path is logged when the take starts; give the line a moment to land.
    await expect.poll(() => lines.length, { timeout: 10_000 }).toBeGreaterThan(0)

    // Measured over file:// (ESCSUITE-317, ESCSUITE-321): Chromium and WebKit refuse the
    // `blob:null/…` module and load the `data:` retry; Firefox accepts the `blob:` one.
    const moduleKind = browserName === 'firefox' ? 'blob module' : 'data module'
    expect(lines.filter((line) => new RegExp(`through an AudioWorklet \\(${moduleKind}\\)`).test(line))).toHaveLength(1)
    expect(lines.filter((line) => /ScriptProcessorNode/.test(line))).toHaveLength(0)
  })

  // ESCSUITE-400: the released file floats its controls too — `file:` is a
  // secure context, so Chromium offers the API there — and the window needs
  // nothing from the network: every request it or the page makes stays on disk.
  test('floats the controls from file://, and Stop there saves the take', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Runs in Chromium; see tests/escapecraft/float-controls.spec.ts for the other browsers')

    const offDisk: string[] = []
    context.on('request', (request) => {
      const url = request.url()
      if (!/^(file|data|blob):/.test(url)) offDisk.push(url)
    })

    await mockSyntheticMedia(page)
    await grantMediaPermissions(page)
    await page.goto(CRAFT_FILE)
    expect(page.url().startsWith('file://')).toBe(true)
    await waitForAppReady(page, 'craft')

    await startTake(page)
    const floating = await openFloatingControls(page)
    // Styled from the copied stylesheets: the record button is the round one.
    const stop = floating.getByRole('button', { name: 'Stop recording' })
    await expect(stop).toHaveCSS('border-radius', '50%')
    await page.waitForTimeout(1000)
    await stop.click()
    await expect(page.getByRole('button', { name: /^Play / })).toBeVisible({ timeout: 30_000 })

    expect(offDisk).toEqual([])
  })
})

// ESCSUITE-369: the offline file names its version and says it is the offline
// build, so a stale download is visible as one.
test('ESCAPECRAFT Standalone - names its version as the offline file', async ({ page }) => {
  const { version } = JSON.parse(readFileSync(new URL('../../../craft/package.json', import.meta.url), 'utf8'))
  await page.goto(CRAFT_URL)
  await waitForAppReady(page, 'craft')

  await page.getByRole('button', { name: /help - recording tips/i }).click()
  const dialog = page.getByRole('dialog', { name: 'Recording Tips' })

  await expect(dialog.getByText(`ESCAPECRAFT v${version} · offline file`, { exact: true })).toBeVisible()
})
