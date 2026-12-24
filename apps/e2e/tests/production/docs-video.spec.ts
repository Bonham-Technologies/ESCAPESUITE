import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http'
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https'
import { connect, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect, chromium, type Browser, type Page } from '@playwright/test'
import { createServer } from '../../scripts/serve-dist.mjs'
import { AV_FIXTURE_WEBM } from '../../utils/mediaHealth'
import { runAxeCheck } from '../../utils/accessibility'
import { distFlavour } from '../../utils/distFlavour'
import { waitForAppReady } from '../../utils/ready'

/**
 * A /docs page with a how-to video (ESCSUITE-641), in the hosted layout.
 *
 * The player is tested on one page built from a fixture manifest
 * (`fixtures/docs-video/`), so these tests hold whatever videos the site
 * declares: the hub's own renderer (`loadUserDocs`, run by Node from
 * `apps/plan`) renders `docs/user/faq.md`, a page the site gives no video, with
 * and without the fixture, and the built page in a copy of `dist/` (from
 * `pnpm build:deploy`) has its doc swapped for the one with the video, exactly
 * where the build puts it.
 * `serve-dist.mjs` serves that copy and derives the hosted policy from its
 * pages as the build does, so the hub's `media-src` gains the two release
 * sources because a page now carries a video.
 *
 * The network never leaves the machine. `page.route` cannot stand in for
 * GitHub here: it answers a request, but Chromium sends the request a fulfilled
 * redirect leads to straight to the network (measured with Chromium 158). So
 * the browser's proxy is a local one that tunnels github.com, GitHub's asset
 * host and a third host to a local HTTPS server (with a throwaway self-signed
 * certificate the context is told to accept) and refuses every other host.
 * The page's own address (localhost) bypasses the proxy.
 * The HTTPS server answers the release download with a redirect, as GitHub
 * does, and the asset host with a fixture WebM. The addresses the page asks
 * for stay the real ones, so the policy is checked against them, on the first
 * request and again on the redirect.
 *
 * The videos `docs/user/videos.json` really declares are checked at the end, on
 * their own built pages: each page shows its player, with its poster and
 * captions served, and asks no other host for anything.
 *
 * ESCSUITE-728: the intranet build (`pnpm build:intranet`), which never reaches
 * GitHub, shows a declared video's transcript alone. On it those checks assert
 * that: no player, poster or link to the video on the page, the transcript
 * there. The Nightly runs this suite on that build, PR CI on the hosted one
 * (`utils/distFlavour.ts`).
 */

const here = dirname(fileURLToPath(import.meta.url))
const INTRANET = distFlavour() === 'intranet'
const REPO = resolve(here, '../../../..')
const DIST = join(REPO, 'dist')
const FIXTURE = resolve(here, '../../fixtures/docs-video')
interface DeclaredVideo {
  page: string
  id: string
  title: string
  src: string
  width: number
  height: number
  poster: string
  captions: string
  transcript: string[]
}
/** The videos the site itself declares. */
const DECLARED = (JSON.parse(readFileSync(join(REPO, 'docs/user/videos.json'), 'utf8')) as { videos: DeclaredVideo[] }).videos
const DOC = 'docs/user/faq.md'
const PAGE = '/docs/faq'
const DOWNLOAD_SOURCE = 'https://github.com/Bonham-Technologies/ESCAPESUITE/releases/download/'
const VIDEO_URL = `${DOWNLOAD_SOURCE}docs-videos-v1/fixture-clip.webm`
const ASSET_HOST = 'https://release-assets.githubusercontent.com'
const ASSET_URL = `${ASSET_HOST}/github-production-release-asset/fixture-clip`
const THIRD_URL = 'https://cdn.example.com/fixture-clip.webm'
const FAKE_HOSTS = ['github.com', 'release-assets.githubusercontent.com', 'cdn.example.com']
/** `MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED`, which the test process (Node) has no global for. */
const MEDIA_ERR_SRC_NOT_SUPPORTED = 4

/** `DOC` rendered by the hub, without and with the fixture's video. */
function renderFixturePage(): { plain: string; video: string } {
  const plan = join(REPO, 'apps/plan')
  const script = `
    import { existsSync, readFileSync } from 'node:fs'
    import { join } from 'node:path'
    import { loadUserDocs } from ${JSON.stringify(join(plan, 'src/lib/userDocs.ts'))}
    import { userDocsSource } from ${JSON.stringify(join(plan, 'vite.user-docs.ts'))}
    const fixture = process.env.DOCS_VIDEO_FIXTURE
    const MANIFEST = 'docs/user/videos.json'
    const MEDIA = 'apps/plan/public/docs-media/fixture-clip/'
    const real = userDocsSource()
    const fixtureFile = (path) => (path === MANIFEST ? join(fixture, 'videos.json') : join(fixture, path.slice(MEDIA.length)))
    const isFixture = (path) => path === MANIFEST || path.startsWith(MEDIA)
    const withVideo = {
      ...real,
      exists: (path) => (isFixture(path) ? existsSync(fixtureFile(path)) : real.exists(path)),
      read: (path) => (isFixture(path) ? readFileSync(fixtureFile(path), 'utf8') : real.read(path)),
    }
    const plain = { ...real, exists: (path) => path !== MANIFEST && real.exists(path) }
    const page = (docs) => docs.find((doc) => doc.file === ${JSON.stringify(DOC)}).html
    console.log(JSON.stringify({ plain: page(loadUserDocs(plain)), video: page(loadUserDocs(withVideo)) }))
  `
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: plan,
    env: { ...process.env, DOCS_VIDEO_FIXTURE: FIXTURE },
    encoding: 'utf8',
  })
  return JSON.parse(out)
}

/** A throwaway self-signed certificate for the stand-in hosts (the context accepts any certificate). */
function throwawayCertificate(dir: string): { key: Buffer; cert: Buffer } {
  const san = FAKE_HOSTS.map((host) => `DNS:${host}`).join(',')
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=github.com', '-addext', `subjectAltName=${san}`,
      '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')],
    { stdio: 'ignore' }
  )
  return { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) }
}

let site: string
let base: string
let hub: ReturnType<typeof createServer>
let github: HttpsServer
let proxy: HttpServer
let browser: Browser
let page: Page
/** Where the release download redirects: GitHub's asset host, or a third host. */
let redirectTo = ASSET_URL
/** Every request the stand-in for the three hosts received, as `https://host/path`. */
const received: string[] = []
/** Every host the proxy refused to tunnel: none of the page's requests should go anywhere else. */
const refused: string[] = []

test.beforeAll(async () => {
  expect(existsSync(join(DIST, 'docs/faq/index.html')), 'run pnpm build:deploy first').toBe(true)
  // Its own video would be overwritten by the fixture's, and never checked.
  expect(DECLARED.map((declared) => declared.page)).not.toContain(DOC)
  const { plain, video } = renderFixturePage()
  expect(video.endsWith(plain)).toBe(true)
  expect(video).toContain(`src="${VIDEO_URL}"`)

  site = mkdtempSync(join(tmpdir(), 'escsuite-641-site-'))
  // The hub's files only: CRAFT and ARTIST play no part here.
  cpSync(DIST, site, { recursive: true, filter: (src) => !/[/\\]dist[/\\](craft|artist)(?:[/\\]|$)/.test(src) })
  const pageFile = join(site, 'docs/faq/index.html')
  const html = readFileSync(pageFile, 'utf8')
  expect(html.split(plain).length, 'the built page holds the rendered doc exactly once').toBe(2)
  writeFileSync(pageFile, html.replace(plain, () => video))
  mkdirSync(join(site, 'docs-media/fixture-clip'), { recursive: true })
  for (const file of ['poster.png', 'captions.vtt']) cpSync(join(FIXTURE, file), join(site, 'docs-media/fixture-clip', file))

  hub = createServer(site)
  await new Promise<void>((done) => hub.listen(0, '127.0.0.1', done))
  base = `http://localhost:${(hub.address() as AddressInfo).port}`

  const certDir = mkdtempSync(join(tmpdir(), 'escsuite-641-cert-'))
  const certificate = throwawayCertificate(certDir)
  rmSync(certDir, { recursive: true, force: true })
  const webm = readFileSync(AV_FIXTURE_WEBM)
  github = createHttpsServer(certificate, (req, res) => {
    const url = `https://${req.headers.host}${req.url}`
    received.push(url)
    if (url === VIDEO_URL) {
      res.writeHead(302, { location: redirectTo })
      res.end()
    } else if (url === ASSET_URL || url === THIRD_URL) {
      res.writeHead(200, { 'content-type': 'video/webm', 'content-length': webm.length })
      res.end(webm)
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((done) => github.listen(0, '127.0.0.1', done))
  const githubPort = (github.address() as AddressInfo).port
  // The browser's proxy: a tunnel to the stand-in for the three hosts, and nothing else.
  proxy = createHttpServer((req, res) => {
    refused.push(String(req.headers.host))
    res.writeHead(403)
    res.end()
  })
  proxy.on('connect', (req, client, head) => {
    const host = String(req.url).replace(/:\d+$/, '')
    if (!FAKE_HOSTS.includes(host)) {
      refused.push(host)
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n')
      return
    }
    const upstream = connect(githubPort, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      upstream.write(head)
      upstream.pipe(client)
      client.pipe(upstream)
    })
    upstream.on('error', () => client.destroy())
    client.on('error', () => upstream.destroy())
  })
  await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done))
  browser = await chromium.launch({
    // The page's own address goes direct (Playwright otherwise proxies loopback too).
    proxy: { server: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, bypass: 'localhost' },
  })
})

test.afterAll(async () => {
  await browser?.close()
  for (const server of [hub, github, proxy]) await new Promise<void>((done) => (server ? server.close(() => done()) : done()))
  if (site) rmSync(site, { recursive: true, force: true })
})

test.beforeEach(async () => {
  received.length = 0
  refused.length = 0
  redirectTo = ASSET_URL
  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  page = await context.newPage()
  await page.addInitScript(() => {
    const w = window as unknown as { __violations: { directive: string; blocked: string }[] }
    w.__violations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      w.__violations.push({ directive: event.effectiveDirective, blocked: event.blockedURI })
    })
  })
})

test.afterEach(async () => {
  await page.context().close()
})

/**
 * What the player's play button does: `play()` on the video, which starts
 * loading it (`preload="none"` loaded nothing until now). The button itself
 * is in the browser's own controls, out of a test's reach. Returns `playing`,
 * or the name of the error `play()` rejected with.
 */
async function pressPlay(): Promise<string> {
  return page.locator('main video').evaluate((v: HTMLVideoElement) => v.play().then(() => 'playing', (error: Error) => error.name))
}

async function cspViolations(): Promise<{ directive: string; blocked: string }[]> {
  return page.evaluate(() => (window as unknown as { __violations: { directive: string; blocked: string }[] }).__violations)
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

test.describe('a docs page with a how-to video (ESCSUITE-641)', () => {
  test('the hub policy admits the two release sources, in media-src alone', async () => {
    const response = await page.request.get(`${base}${PAGE}`)
    const policy = response.headers()['content-security-policy']
    expect(policy).toMatch(new RegExp(`media-src 'self' blob: ${escapeRegex(DOWNLOAD_SOURCE)} ${escapeRegex(ASSET_HOST)};`))
    expect(policy.split(DOWNLOAD_SOURCE)).toHaveLength(2)
    expect(policy.split(ASSET_HOST)).toHaveLength(2)
    expect(policy).toMatch(/connect-src 'self';/)
  })

  test('shows the player with poster, captions and transcript, and fetches the video only on play', async () => {
    test.setTimeout(60_000)
    await page.goto(`${base}${PAGE}`)
    await waitForAppReady(page, 'plan')
    const video = page.locator('main video')
    await expect(video).toHaveCount(1)
    await expect(video).toHaveAttribute('preload', 'none')
    await expect(video).toHaveAttribute('controls', '')
    await expect(video).not.toHaveAttribute('autoplay', /.*/)
    await expect(video).toHaveAttribute('poster', '/docs-media/fixture-clip/poster.png')
    await expect(video.locator('track[kind="captions"][default]')).toHaveAttribute('src', '/docs-media/fixture-clip/captions.vtt')
    await expect(page.locator('main details summary')).toHaveText('Transcript: Test pattern with a tone')
    await expect(page.locator('main details p')).toHaveText(/^A test pattern plays with a tone/)
    await expect(page.locator('main figcaption a')).toHaveAttribute('href', VIDEO_URL)

    // The page settles, hydrated, with nothing fetched from any other host.
    await page.waitForLoadState('networkidle')
    expect(received).toEqual([])
    expect(await video.evaluate((v: HTMLVideoElement) => v.networkState === v.NETWORK_LOADING)).toBe(false)
    await expect(video, 'the player survives hydration').toHaveCount(1)

    expect(await pressPlay()).toBe('playing')
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 20_000 }).toBeGreaterThan(0)
    expect(received.filter((url) => url === VIDEO_URL)).toHaveLength(1)
    expect(received.filter((url) => url === ASSET_URL).length).toBeGreaterThanOrEqual(1)
    expect(received.every((url) => url === VIDEO_URL || url === ASSET_URL)).toBe(true)
    expect(refused).toEqual([])
    // The captions come from the page's own address and are the showing track.
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => (v.textTracks[0]?.mode === 'showing' ? (v.textTracks[0].cues?.length ?? 0) : -1)))
      .toBe(2)
    expect(await cspViolations()).toEqual([])
  })

  for (const theme of ['dark', 'light'] as const) {
    test(`the page with a video passes axe-core (${theme} theme)`, async () => {
      await page.goto(`${base}${PAGE}?theme=${theme}`)
      await waitForAppReady(page, 'plan')
      await expect(page.locator('main video')).toHaveCount(1)
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      const results = await runAxeCheck(page, {})
      expect(results.violations).toEqual([])
    })
  }

  test('a redirect to any other host is refused by the policy, and never reaches it', async () => {
    test.setTimeout(60_000)
    redirectTo = THIRD_URL
    await page.goto(`${base}${PAGE}`)
    await waitForAppReady(page, 'plan')
    expect(await pressPlay()).toBe('NotSupportedError')
    expect(await page.locator('main video').evaluate((v: HTMLVideoElement) => v.error?.code)).toBe(MEDIA_ERR_SRC_NOT_SUPPORTED)
    expect(received).toEqual([VIDEO_URL])
    expect(refused).toEqual([])
    // Chromium names the request's first address in a redirect's violation, never where it was sent on to.
    expect(await cspViolations()).toEqual([{ directive: 'media-src', blocked: VIDEO_URL }])
  })
})

test.describe('the how-to videos the site declares (ESCSUITE-642)', () => {
  const pathOf = (declared: DeclaredVideo) => declared.page.replace(/^docs\/user\//, '/docs/').replace(/\.md$/, '')

  /** The hosted build: the page's player, with its poster and captions served. */
  async function expectPlayer(declared: DeclaredVideo): Promise<void> {
    const video = page.locator('main video')
    await expect(video).toHaveCount(1)
    await expect(video).toHaveAttribute('src', declared.src)
    await expect(video).toHaveAttribute('preload', 'none')
    await expect(video).not.toHaveAttribute('autoplay', /.*/)
    await expect(video).toHaveAccessibleName(declared.title)

    // The poster is served, as an image of the video's own shape.
    const poster = await page.evaluate(async (src) => {
      const image = new Image()
      image.src = src
      await image.decode()
      return image.naturalWidth / image.naturalHeight
    }, declared.poster)
    expect(poster).toBeCloseTo(declared.width / declared.height, 2)

    // The browser reads the caption file: every cue has words, a length, and its turn.
    const cues = await video.evaluate(
      (v: HTMLVideoElement) =>
        new Promise<{ start: number; end: number; text: string }[]>((done, fail) => {
          const element = v.querySelector('track')!
          const read = () =>
            done([...(element.track.cues ?? [])].map((cue) => ({ start: cue.startTime, end: cue.endTime, text: (cue as VTTCue).text })))
          if (element.readyState === HTMLTrackElement.LOADED) return read()
          element.addEventListener('load', read)
          element.addEventListener('error', () => fail(new Error('the caption file did not load')))
          // A default track may wait for the video to load; showing it loads the file now.
          element.track.mode = 'hidden'
        })
    )
    expect(cues.length).toBeGreaterThan(0)
    cues.forEach((cue, i) => {
      expect(cue.text.trim()).not.toBe('')
      expect(cue.end).toBeGreaterThan(cue.start)
      if (i > 0) expect(cue.start).toBeGreaterThanOrEqual(cues[i - 1].end)
    })
  }

  /** The intranet build: the transcript, and nothing else of the video on the page. */
  async function expectNoPlayer(declared: DeclaredVideo): Promise<void> {
    await expect(page.locator('main details summary')).toHaveText(`Transcript: ${declared.title}`)
    await expect(page.locator('main video')).toHaveCount(0)
    const html = await page.content()
    for (const address of [declared.src, declared.poster, declared.captions]) expect(html).not.toContain(address)
  }

  /** Every declaring page: what this build shows of the video, its transcript by keyboard, and no request to another host. */
  async function checkDeclaredPages(expectVideo: (declared: DeclaredVideo) => Promise<void>): Promise<void> {
    for (const declared of DECLARED) {
      await page.goto(`${base}${pathOf(declared)}`)
      await waitForAppReady(page, 'plan')
      await expectVideo(declared)

      // The transcript opens from the keyboard.
      const summary = page.locator('main details summary')
      await summary.focus()
      await page.keyboard.press('Enter')
      await expect(page.locator('main details p')).toHaveText(declared.transcript)
      await expect(page.locator('main details p').first()).toBeVisible()

      await page.waitForLoadState('networkidle')
      expect(received).toEqual([])
      expect(refused).toEqual([])
      expect(await cspViolations()).toEqual([])
    }
  }

  // `docs/accessibility/hub.openacr.yaml` cites the hosted build's test by this title.
  if (INTRANET) {
    test('each declared video is its transcript alone on its page, and nothing is fetched', () => checkDeclaredPages(expectNoPlayer))
  } else {
    test('each declared video shows its poster, captions and transcript on its page, and nothing is fetched before play', () =>
      checkDeclaredPages(expectPlayer))
  }

  for (const declared of DECLARED) {
    const path = pathOf(declared)
    for (const theme of ['dark', 'light'] as const) {
      test(`${path} passes axe-core with its transcript open (${theme} theme)`, async () => {
        await page.goto(`${base}${path}?theme=${theme}`)
        await waitForAppReady(page, 'plan')
        await page.locator('main details summary').click()
        await expect(page.locator('main details p').first()).toBeVisible()
        const results = await runAxeCheck(page, {})
        expect(results.violations).toEqual([])
      })
    }
  }
})
