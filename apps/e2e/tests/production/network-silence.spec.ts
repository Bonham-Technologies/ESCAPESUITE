import { statSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { openExportAdvancedOptions, openExportDialog, exportButtonName } from '../../utils/artist'
import { canConvertToMp4 } from '../../utils/webcodecs'
import { waitForAppReady } from '../../utils/ready'
import { importMediaAndAddToTimeline } from '../../utils/artist'
import { JFK_PHRASE, captionText, speechWav, transcribeWithModel, useSpeechModel } from '../../utils/speechModel'
import { distFlavour } from '../../utils/distFlavour'
import { onlyThisSiteSummary, openNetworkReadout, openSiteList, requestSummary } from '../../utils/networkReadout'
import { waitForWorker } from '../../utils/serviceWorker'
import {
  ANALYTICS_ALLOWED_HOSTS,
  assertNetworkSilence,
  assertOnlySameOriginStaticFiles,
  classifyUrl,
  trackNetworkSilence,
  type NetworkSilenceTracker,
  type TrackedRequest,
} from '../../utils/networkSilence'

/**
 * ESCSUITE-402: the hosted build's record, edit and export path talks to
 * nothing but its own origin (and the analytics allow-list).
 *
 * Runs on the combined `dist/` that `pnpm build:deploy` assembles, served by
 * `scripts/serve-dist.mjs` with `vercel.json`'s rewrites and headers — the
 * hosted layout, with the hosted build's analytics compiled in and the hosted
 * Content-Security-Policy enforced. The standalone suites prove the same of
 * the offline file, where nothing at all is allowed.
 *
 * The hub's "Known limitations" page (`/limitations`) links here as the
 * check anyone can run.
 *
 * ESCSUITE-608: on the intranet build (`pnpm build:intranet`, no analytics)
 * the same path is held to more: no allow-list at all, no `/_vercel/` request,
 * and every request a same-origin GET of a static file the server answered
 * with 200 or 304. PR CI runs the suite on the hosted build; the Nightly
 * workflow also builds `pnpm build:intranet` and runs it there (ESCSUITE-631,
 * `utils/distFlavour.ts`). Before each verdict the test waits for the
 * service workers to activate and for every request to finish, so a precache
 * still in flight is not mistaken for an offender (ESCSUITE-631).
 */

const ORIGIN = 'http://localhost:5190'
const FLAVOUR = distFlavour()
/** The intranet build has no analytics, so no host but its own is allowed. */
const ALLOW_HOSTS = FLAVOUR === 'intranet' ? [] : undefined

/** The intranet build's stricter verdict, on everything the tracker saw. */
function assertIntranetVerdict(tracker: NetworkSilenceTracker): void {
  assertOnlySameOriginStaticFiles(tracker.details(), ORIGIN)
}

/** Wait for an export to download, failing on the dialog's own error the moment it shows. */
async function downloadExport(page: Page, buttonName: RegExp): Promise<string> {
  const downloadPromise = page.waitForEvent('download', { timeout: 120_000 })
  const exportFailed = page.getByRole('alert').filter({ hasText: 'Export failed' })
  const failurePromise = exportFailed
    .waitFor({ state: 'visible', timeout: 120_000 })
    .then(() => exportFailed.innerText())
  downloadPromise.catch(() => {})
  failurePromise.catch(() => {})

  await page.getByRole('button', { name: buttonName }).first().click()
  const outcome = await Promise.race([
    downloadPromise.then((download) => ({ download, failure: null })),
    failurePromise.then((failure) => ({ download: null, failure })),
  ])
  expect(outcome.failure, 'the export failed instead of downloading').toBeNull()
  const path = await outcome.download!.path()
  expect(statSync(path).size).toBeGreaterThan(1000)
  return outcome.download!.suggestedFilename()
}

test.describe('Hosted build network silence (ESCSUITE-402)', () => {
  test('record in CRAFT, edit and export in ARTIST: every request stays on this origin', async ({
    browser,
  }) => {
    // A real take, a hand-off, an edit and up to two real encodes.
    test.setTimeout(240_000)

    const context = await browser.newContext()
    const tracker = await trackNetworkSilence(context, { origin: ORIGIN, allowHosts: ALLOW_HOSTS })
    const page = await context.newPage()
    await mockSyntheticMedia(page)
    await grantMediaPermissions(page)

    await test.step('the hub launches ESCAPECRAFT', async () => {
      await page.goto(`${ORIGIN}/`)
      await waitForAppReady(page, 'plan')
      // The hero CTA fires the hub's "Tool Launched" event before navigating.
      await page.getByRole('button', { name: /start recording/i }).first().click()
      await page.waitForURL(`${ORIGIN}/craft/`)
      await waitForAppReady(page, 'craft')
    })

    await test.step('record a take', async () => {
      const screenSource = page
        .locator('[class*="sourceToggle"]')
        .filter({ hasText: 'Screen' })
        .last()
      await expect(screenSource.getByRole('button')).toBeEnabled({ timeout: 30_000 })
      await page.getByRole('button', { name: 'Start recording' }).click()
      await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({
        timeout: 30_000,
      })
      await page.waitForTimeout(2500)
      await page.getByRole('button', { name: 'Stop recording' }).click()
      await expect(page.getByRole('button', { name: /Open .+ in Editor/ })).toBeVisible({
        timeout: 30_000,
      })
    })

    const artist = await test.step('"Open in Editor" hands the take to ESCAPEARTIST', async () => {
      const popupPromise = context.waitForEvent('page')
      await page.getByRole('button', { name: /Open .+ in Editor/ }).click()
      const popup = await popupPromise
      await waitForAppReady(popup, 'artist')
      expect(popup.url()).toMatch(/\/artist\/\?loadVideo=[0-9a-f-]+$/)
      return popup
    })

    await test.step('edit: add a text overlay over the take', async () => {
      // On one origin the hand-off reads the take out of the shared database
      // and places it on the timeline itself (`app/takeImport.ts`).
      await expect(artist.getByText(/^1 clip · 1 track$/)).toBeVisible({ timeout: 30_000 })
      await artist.getByRole('button', { name: 'Add Text' }).click()
      await expect(artist.getByText(/^2 clips ·/)).toBeVisible({ timeout: 15_000 })
    })

    await test.step('export WebM', async () => {
      await openExportDialog(artist)
      expect(await downloadExport(artist, exportButtonName('webm'))).toMatch(/\.webm$/)
      // The dialog closes itself two seconds after "Export complete!".
      await expect(artist.getByRole('heading', { name: 'Export Video' })).toBeHidden({
        timeout: 10_000,
      })
    })

    await test.step('export MP4 (starts the hosted decode worker, a same-origin chunk)', async () => {
      // Not `test.skip`: that would skip the whole test, verdict included.
      if (!(await canConvertToMp4(artist))) {
        test.info().annotations.push({ type: 'note', description: 'No H.264 encoder: MP4 export not exercised' })
        return
      }
      await openExportDialog(artist)
      await openExportAdvancedOptions(artist)
      await artist.getByRole('radio', { name: /MP4/ }).check()
      expect(await downloadExport(artist, exportButtonName('mp4'))).toMatch(/\.mp4$/)
      // The hosted build keeps the worker as its own chunk beside index.html.
      expect(tracker.requests().some((url) => url.startsWith(`${ORIGIN}/artist/decodeWorker-`))).toBe(true)
    })

    // Anything still in flight from the last step (an analytics event, a late
    // chunk, a service worker's precache) has a moment to show up and to
    // finish before the verdict (ESCSUITE-631).
    await waitForWorker(page, ORIGIN, '/craft/')
    await waitForWorker(artist, ORIGIN, '/artist/')
    await tracker.settled({ quietMs: 1000 })

    // Not a pure negative: the tracker saw the whole path, all three apps and,
    // on the hosted build, its analytics runtime, each from this origin. The
    // intranet build has none to see (ESCSUITE-608).
    const seen = tracker.requests()
    expect(seen.some((url) => url.startsWith(`${ORIGIN}/craft/`))).toBe(true)
    expect(seen.some((url) => url.startsWith(`${ORIGIN}/artist/`))).toBe(true)
    expect(seen.some((url) => url.startsWith(`${ORIGIN}/_vercel/insights/`))).toBe(FLAVOUR === 'hosted')

    assertNetworkSilence(tracker)
    if (FLAVOUR === 'intranet') assertIntranetVerdict(tracker)

    // ESCSUITE-529: each app's own readout agrees, and opening it sent nothing.
    await test.step('both apps report every request went to this site', async () => {
      const before = tracker.requests().length
      // On the intranet build CRAFT's page, its code inline, made no request at
      // all, so its readout says "0 requests" and has no list to open.
      const craftReadout = await openNetworkReadout(page, 'craft')
      await expect(requestSummary(craftReadout)).toHaveText(
        FLAVOUR === 'intranet' ? /^This session: 0 requests$/ : onlyThisSiteSummary()
      )
      if (FLAVOUR === 'hosted') await openSiteList(craftReadout)
      const artistReadout = await openNetworkReadout(artist, 'artist')
      await expect(requestSummary(artistReadout)).toHaveText(onlyThisSiteSummary())
      await expect(artistReadout.getByText(/^Blocked attempts: /)).toHaveText('Blocked attempts: 0')
      await openSiteList(artistReadout)
      await tracker.settled({ quietMs: 500 })
      assertNetworkSilence(tracker)
      if (FLAVOUR === 'intranet') assertIntranetVerdict(tracker)
      // Not even a same-origin one: showing the readout and its list by site
      // sent no request at all.
      expect(tracker.requests().slice(before)).toEqual([])
    })

    await context.close()
  })

  test('the Known limitations page loads without leaving the origin, and links here', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    const tracker = await trackNetworkSilence(context, { origin: ORIGIN, allowHosts: ALLOW_HOSTS })
    const page = await context.newPage()

    await page.goto(`${ORIGIN}/limitations`)
    await waitForAppReady(page, 'plan')
    await expect(page.getByRole('heading', { level: 1, name: /known limitations/i })).toBeVisible()
    await expect(
      page.getByRole('link', { name: /network-silence\.spec\.ts/ })
    ).toHaveAttribute(
      'href',
      'https://github.com/Bonham-Technologies/ESCAPESUITE/blob/main/apps/e2e/tests/production/network-silence.spec.ts'
    )

    // The hub's service worker precaches its files right after the page loads
    // (ESCSUITE-631): judge once it has activated and they have all finished.
    await waitForWorker(page, ORIGIN, '/')
    await tracker.settled({ quietMs: 500 })
    expect(tracker.requests().some((url) => url.startsWith(`${ORIGIN}/assets/`))).toBe(true)
    assertNetworkSilence(tracker)
    if (FLAVOUR === 'intranet') assertIntranetVerdict(tracker)

    await context.close()
  })
})

/**
 * ESCSUITE-607: transcribing with a speech model folder fetches nothing. The
 * model and its WebAssembly runtime come only from the files the user picks:
 * from the moment the folder is chosen until the captions are on the
 * timeline, the context requests nothing but the app's own speech worker
 * script from this origin (the editor's code, started on first use) and
 * analytics beacons, which never carry a model. No `.onnx`, `.wasm` or model
 * file is ever requested, from anywhere.
 *
 * Needs the model folder (`scripts/speech-model-fixture.mjs`), so only
 * `playwright.speech-model.config.ts` runs it; the production config skips it.
 */
test.describe('Transcribing with a speech model folder is network-silent (ESCSUITE-607)', () => {
  test('choosing the folder, starting the model and transcribing request nothing', { tag: '@speech-model' }, async ({ browser }) => {
    test.setTimeout(300_000)
    const context = await browser.newContext()
    const tracker = await trackNetworkSilence(context, { origin: ORIGIN })
    const page = await context.newPage()
    await page.goto(`${ORIGIN}/artist/?suppressRestore=1`)
    await waitForAppReady(page, 'artist')
    await importMediaAndAddToTimeline(page, { name: 'jfk.wav', mimeType: 'audio/wav', buffer: speechWav() })
    await page.waitForTimeout(500)

    const before = tracker.requests().length
    await useSpeechModel(page)
    await transcribeWithModel(page)
    expect(await captionText(page)).toMatch(JFK_PHRASE)
    await page.waitForTimeout(500)

    const during = tracker.requests().slice(before).filter((url) => !/^(data|blob):/.test(url))
    const appCode = (url: string) => {
      const { origin, pathname } = new URL(url)
      return origin === ORIGIN && (/^\/artist\/speechWorker-[\w-]+\.js$/.test(pathname) || pathname.startsWith('/_vercel/insights/'))
    }
    expect(during.filter((url) => !appCode(url)), 'requests while transcribing').toEqual([])
    expect(tracker.requests().filter((url) => /\.(onnx|wasm)(\?|$)|whisper|onnxruntime|huggingface|jsdelivr/i.test(url))).toEqual([])
    assertNetworkSilence(tracker)

    await context.close()
  })
})

test.describe('The network-silence check itself (ESCSUITE-402 negative cases)', () => {
  test('classifies addresses by origin and allow-list', () => {
    expect(classifyUrl(`${ORIGIN}/craft/`, ORIGIN)).toBe('same-origin')
    expect(classifyUrl('blob:http://localhost:5190/1234', ORIGIN)).toBe('not-network')
    expect(classifyUrl('data:text/plain,hi', ORIGIN)).toBe('not-network')
    expect(classifyUrl('inline', ORIGIN)).toBe('not-network')
    expect(classifyUrl(`https://${ANALYTICS_ALLOWED_HOSTS[0]}/v1/script.debug.js`, ORIGIN)).toBe(
      'allow-listed'
    )
    expect(classifyUrl('https://example.com/collect', ORIGIN)).toBe('off-origin')
    // Same host, another port, is another origin.
    expect(classifyUrl('http://localhost:5191/', ORIGIN)).toBe('off-origin')
  })

  test('fails when the page sends a request to another host', async ({ browser }) => {
    const context = await browser.newContext()
    const tracker = await trackNetworkSilence(context, { origin: ORIGIN })
    const page = await context.newPage()
    // The hub, not CRAFT: CRAFT's and ARTIST's Connection-Allowlist (ESCSUITE-512)
    // refuses a window to another site before it becomes a request at all
    // (`connection-allowlist.spec.ts`), so only a page without it can show
    // the tracker catching one.
    await page.goto(`${ORIGIN}/`)
    await waitForAppReady(page, 'plan')

    assertNetworkSilence(tracker)

    // The hosted CSP lets no other host through `connect-src` (ESCSUITE-459),
    // but it doesn't govern a window the page opens, so this becomes a real
    // request — which the tracker records and then aborts, so nothing
    // actually leaves the machine.
    await page.evaluate(() => {
      window.open('https://example.com/escsuite-402-probe')
    })
    await expect
      .poll(() => tracker.violations().map((v) => v.via + ' ' + v.url))
      .toContain('request https://example.com/escsuite-402-probe')

    expect(() => assertNetworkSilence(tracker)).toThrow(/example\.com\/escsuite-402-probe/)

    await context.close()
  })

  test('fails when the page tries a host the CSP blocks, but not an allow-listed one', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    const tracker = await trackNetworkSilence(context, { origin: ORIGIN })
    const page = await context.newPage()
    await page.goto(`${ORIGIN}/artist/`)
    await waitForAppReady(page, 'artist')

    // The allow-listed analytics host first: `connect-src` blocks it too, and
    // the tracker must let it pass.
    await page.evaluate(async () => {
      await fetch('https://va.vercel-scripts.com/escsuite-402-probe').catch(() => {})
      await fetch('https://example.com/escsuite-402-probe').catch(() => {})
    })
    await expect.poll(() => tracker.violations().length).toBeGreaterThan(0)

    const offenders = tracker.violations().map((v) => new URL(v.url).hostname)
    expect(offenders).toContain('example.com')
    expect(offenders).not.toContain('va.vercel-scripts.com')
    expect(() => assertNetworkSilence(tracker)).toThrow(/example\.com/)

    await context.close()
  })

  test('the intranet verdict fails anything but a finished same-origin GET answered 200 or 304 (ESCSUITE-631)', () => {
    const ok = (url: string, status = 200): TrackedRequest => ({
      url: `${ORIGIN}${url}`,
      method: 'GET',
      status,
      pending: false,
      failure: null,
    })
    const clean = [ok('/'), ok('/assets/index.js', 304), ok('/sw.js'), { ...ok('/'), url: 'data:text/plain,hi' }]
    expect(() => assertOnlySameOriginStaticFiles(clean, ORIGIN)).not.toThrow()

    const offenders: [string, TrackedRequest, RegExp][] = [
      ['failed', { ...ok('/index.html'), status: null, failure: 'net::ERR_ABORTED' }, /index\.html -> failed \(net::ERR_ABORTED\)/],
      ['failed after its status', { ...ok('/icon.svg'), failure: 'net::ERR_FAILED' }, /icon\.svg -> failed/],
      ['not found', ok('/missing.txt', 404), /missing\.txt -> 404/],
      ['still pending', { ...ok('/licenses/OFL-archivo.txt'), status: null, pending: true }, /OFL-archivo\.txt -> still pending/],
      ['pending after its headers', { ...ok('/big.js'), pending: true }, /big\.js -> still pending after 200/],
      ['never answered', { ...ok('/quiet.txt'), status: null }, /quiet\.txt -> no response/],
      ['cross-origin', { ...ok('/'), url: 'https://example.com/collect' }, /example\.com\/collect/],
      ['allow-listed analytics host', { ...ok('/'), url: `https://${ANALYTICS_ALLOWED_HOSTS[0]}/v1/script.js` }, /vercel-scripts/],
      ['Vercel analytics path', ok('/_vercel/insights/view'), /_vercel\/insights/],
      ['a POST', { ...ok('/'), method: 'POST' }, /POST http:\/\/localhost:5190\//],
    ]
    for (const [name, offender, message] of offenders) {
      expect(() => assertOnlySameOriginStaticFiles([...clean, offender], ORIGIN), name).toThrow(message)
    }
  })

  test('settled() waits for a slow same-origin request, and the verdict names one still in flight or failed (ESCSUITE-631)', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    const tracker = await trackNetworkSilence(context, { origin: ORIGIN, allowHosts: [] })
    const probe = (name: string) => `${ORIGIN}/escsuite-631-${name}`
    // A bare page of our own, so no app or service worker adds requests.
    await context.route(probe('page'), (route) => route.fulfill({ contentType: 'text/html', body: '<p>probe</p>' }))
    await context.route(probe('slow'), async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2000))
      await route.fulfill({ contentType: 'text/plain', body: 'late' })
    })
    await context.route(probe('aborted'), (route) => route.abort('failed'))
    const page = await context.newPage()
    await page.goto(probe('page'))
    const ours = () => tracker.details().filter(({ url }) => url.startsWith(probe('')))

    await page.evaluate((url) => void fetch(url).catch(() => {}), probe('slow'))
    expect(await tracker.settled({ timeoutMs: 300 }), 'gave up while the request was in flight').toBe(false)
    expect(() => assertOnlySameOriginStaticFiles(ours(), ORIGIN)).toThrow(/escsuite-631-slow -> still pending/)
    expect(await tracker.settled(), 'settled once the response finished').toBe(true)
    expect(() => assertOnlySameOriginStaticFiles(ours(), ORIGIN)).not.toThrow()

    await page.evaluate((url) => fetch(url).catch(() => {}), probe('aborted'))
    expect(await tracker.settled()).toBe(true)
    expect(() => assertOnlySameOriginStaticFiles(ours(), ORIGIN)).toThrow(/escsuite-631-aborted -> failed/)

    await context.close()
  })

  test('the CSP refuses the Vercel preview-toolbar hosts (ESCSUITE-459)', async ({ browser }) => {
    const context = await browser.newContext()
    const tracker = await trackNetworkSilence(context, { origin: ORIGIN })
    const page = await context.newPage()
    await page.goto(`${ORIGIN}/craft/`)
    await waitForAppReady(page, 'craft')

    await page.evaluate(async () => {
      await fetch('https://api.vercel.com/escsuite-459-probe').catch(() => {})
      await fetch('https://vercel.live/escsuite-459-probe').catch(() => {})
    })
    await expect
      .poll(() => tracker.violations().map((v) => v.via + ' ' + new URL(v.url).hostname))
      .toEqual(['csp-blocked api.vercel.com', 'csp-blocked vercel.live'])
    // Refused by the policy, so neither ever became a request.
    expect(tracker.requests().filter((url) => /vercel\.(com|live)\//.test(url))).toEqual([])

    await context.close()
  })
})
