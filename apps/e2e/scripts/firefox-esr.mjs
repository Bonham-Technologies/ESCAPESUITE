#!/usr/bin/env node

/**
 * ESCSUITE-736: does the suite record and export in the Firefox ESR that
 * Mozilla ships, the browser of a Red Hat Enterprise Linux desktop?
 *
 *   node scripts/firefox-esr.mjs install <folder>
 *   node scripts/firefox-esr.mjs run <folder> [results folder]
 *
 * `install` downloads the ESR pinned in `fixtures/firefox-esr.json` from
 * Mozilla's archive, refuses it unless its SHA-256 is the pinned one, and
 * unpacks it. `run` needs the builds (`pnpm build:intranet`, then
 * `pnpm build:standalone`: the first rebuilds `apps/*\/dist`), a display
 * (`xvfb-run`) and a sound output: without one Firefox never starts its audio
 * and ESCAPECRAFT refuses to record, by name.
 *
 * It does the same on the combined build and on the offline files from disk:
 * record the screen, a webcam and a microphone, take the recording to
 * ESCAPEARTIST, export WebM, GIF and MP4, and play each file back. The webcam
 * and the microphone are Firefox's own test devices, the screen is the
 * display it runs on, and Firefox's permission and sharing prompts are off, so
 * none of those three is tested. Firefox can reach nothing but this computer.
 *
 * Every step is reported by name in the log, `firefox-esr.json` and the job
 * summary. A place that fails gets one more try, and both are reported; failing
 * twice exits 1. GIF and MP4 are reported, not required: Firefox on Linux takes
 * its H.264 encoder from the system, so an MP4 says as much about the computer
 * as about the ESR. How to move the pin:
 * docs/reference/ci-cd-pipeline.md, "Moving the Firefox ESR pin".
 *
 * Node built-ins only. Tests: firefox-esr.test.mjs.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Firefox, waitFor } from './firefox-bidi.mjs'
import { createServer } from './serve-dist.mjs'

const APPS = fileURLToPath(new URL('../..', import.meta.url))
export const PIN = JSON.parse(readFileSync(new URL('../fixtures/firefox-esr.json', import.meta.url), 'utf8'))

const sha256Of = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** Download the pin, three attempts; refuse any other bytes, which no further attempt would mend. */
export async function download(pin = PIN, { get = fetch, pause = 20_000 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await get(pin.url, { signal: AbortSignal.timeout(90_000) })
      if (!response.ok) throw new Error(`${pin.url} answered ${response.status}`)
      const bytes = Buffer.from(await response.arrayBuffer())
      const sha256 = sha256Of(bytes)
      if (sha256 === pin.sha256) return bytes
      throw Object.assign(new Error(`${pin.url} has SHA-256 ${sha256}, not the pinned ${pin.sha256}`), { final: true })
    } catch (error) {
      if (error.final || attempt === 3) throw error
      console.warn(`${error.message} (attempt ${attempt}/3)`)
      await sleep(pause)
    }
  }
}

async function install(folder) {
  mkdirSync(folder, { recursive: true })
  // The Nightly caches the archive. A copy that is not the pin is downloaded again.
  const archive = path.join(folder, 'firefox.tar.xz')
  if (!existsSync(archive) || sha256Of(readFileSync(archive)) !== PIN.sha256) writeFileSync(archive, await download())
  execFileSync('tar', ['-xJf', archive, '-C', folder])
  console.log(`Firefox ${PIN.version} is in ${folder}`)
}

/** Firefox's own test devices, no prompts, downloads to `downloads`, and no network but this computer. */
export function preferences(downloads) {
  return {
    'media.navigator.streams.fake': true,
    'media.navigator.permission.disabled': true,
    'browser.download.folderList': 2,
    'browser.download.dir': downloads,
    'network.proxy.type': 1,
    'network.proxy.http': '127.0.0.1',
    'network.proxy.http_port': 9,
    'network.proxy.ssl': '127.0.0.1',
    'network.proxy.ssl_port': 9,
    'network.proxy.no_proxies_on': 'localhost',
    'datareporting.policy.dataSubmissionEnabled': false,
  }
}

/** The finished download in `folder` whose name ends in `extension`. Firefox keeps a `.part` beside one still arriving. */
function finished(folder, extension) {
  const names = readdirSync(folder)
  if (names.some((name) => name.endsWith('.part'))) return null
  const name = names.find((n) => n.endsWith(extension) && statSync(path.join(folder, n)).size > 0)
  return name ? path.join(folder, name) : null
}

/** In the page: what a media file shows and sounds like, `brightest` 0-255 and `loudest` 0-1. */
async function playBack(base64, type) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type }))
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 36
  const context = canvas.getContext('2d')
  const brightest = (picture) => {
    context.drawImage(picture, 0, 0, 64, 36)
    return context.getImageData(0, 0, 64, 36).data.reduce((most, value, i) => (i % 4 === 3 ? most : Math.max(most, value)), 0)
  }
  if (type === 'image/gif') {
    const image = new Image()
    image.src = url
    await image.decode()
    return { width: image.naturalWidth, height: image.naturalHeight, brightest: brightest(image), loudest: 0 }
  }
  const video = document.createElement('video')
  video.muted = true
  await new Promise((resolve, reject) => {
    video.onseeked = resolve
    video.onerror = () => reject(new Error(`the ${type} does not play`))
    video.onloadeddata = () => { video.currentTime = 1 }
    video.src = url
  })
  const sound = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes.buffer).catch(() => null)
  const loudest = sound ? sound.getChannelData(0).reduce((most, value) => Math.max(most, Math.abs(value)), 0) : 0
  return { width: video.videoWidth, height: video.videoHeight, seconds: video.duration, brightest: brightest(video), loudest }
}

/** What is wrong with a file that should have a picture and, if `sound`, sound; null when nothing is. */
export function problemWith(played, sound) {
  if (!played.width || !played.height) return 'it has no picture'
  if (played.brightest < 60) return `its picture is black (brightest value ${played.brightest} of 255)`
  if (sound && played.loudest < 0.01) return `it is silent (loudest sample ${played.loudest})`
  return null
}

/** Record, hand over, export and play back at one place. `report(step, detail, worked)` is called for each step. */
async function journey(firefox, urls, downloads, report, onPage) {
  const craft = onPage(await firefox.newPage())
  await craft.goto(urls.craft)
  await craft.click(/^Webcam$/)
  await craft.click(/^Start recording$/)
  await waitFor('the recording to start', () => craft.find(/^Pause recording$/))
  // The length of the take.
  await sleep(3000)
  await craft.click(/^Stop recording$/)
  await waitFor('the take in the library', () => craft.find(/^Play /))
  report('Record the screen, a webcam and a microphone')

  let artist
  if (urls.craft.startsWith('file:')) {
    await craft.click(/^Download (?!.* as )/)
    const take = await waitFor('the downloaded take', () => finished(downloads, '.webm'))
    artist = onPage(await firefox.newPage())
    await artist.goto(urls.artist)
    await artist.setFile('input[type="file"]', take)
    await artist.click(/^Add to timeline$/)
    await artist.text(/^1 clip · 1 track$/)
    rmSync(take)
    report('Download the take and import it into ESCAPEARTIST')
  } else {
    await craft.click(/^Open .+ in Editor$/)
    artist = onPage(await firefox.pageAt(/\/artist\/\?loadVideo=/))
    await artist.text(/^1 clip · 1 track$/)
    report('Open the take in ESCAPEARTIST')
  }

  const exportAs = async (format, type) => {
    await artist.click(/^Export video$/)
    if (!(await artist.find(new RegExp(`^${format}\\b`), 'label'))) await artist.click(/^Advanced options/)
    await artist.click(new RegExp(`^${format}\\b`), { kind: 'label' })
    await artist.click(new RegExp(`^Download ${format}$`))
    const file = await waitFor(`the ${format} export`, () => finished(downloads, `.${format.toLowerCase()}`), 60_000)
    const played = await artist.evaluate(playBack, readFileSync(file).toString('base64'), type)
    const problem = problemWith(played, format === 'WebM')
    if (problem) throw new Error(`The exported ${format} is wrong: ${problem}`)
    report(`Export ${format}`, `${played.width}x${played.height}, picture${played.loudest > 0 ? ' and sound' : ', no sound'}`)
    await artist.click(/^Done$/)
  }
  await exportAs('WebM', 'video/webm')
  for (const [format, type] of [['GIF', 'image/gif'], ['MP4', 'video/mp4']]) {
    try {
      await exportAs(format, type)
    } catch (error) {
      report(`Export ${format}`, error.message, false)
      // Its dialog is still open, before or after the export.
      if (await artist.find(/^(Cancel|Done)$/)) await artist.click(/^(Cancel|Done)$/)
    }
  }
}

const cell = (text) => text.replace(/[\\|]/g, '\\$&').replace(/\s+/g, ' ')

/** The job summary's table. */
export function summary({ pinned, version, places }) {
  const rows = places.flatMap(({ place, steps, failure }) => [
    ...steps.map(({ step, detail, worked }) => `| ${place} | ${step} | ${worked ? 'Works' : 'Does not work'}${detail ? `: ${cell(detail)}` : ''} |`),
    ...(failure ? [`| ${place} | After that | **Failed**: ${cell(failure)} |`] : []),
  ])
  return [`## Firefox ESR ${pinned} (the browser says ${version || 'nothing'})`, '', '| Build | Step | Result |', '|---|---|---|', ...rows, ''].join('\n')
}

/** Take the journey once at `place`, in a new Firefox with a new profile. */
async function visit(place, urls, folder, resultsFolder) {
  const outcome = { place, version: '', steps: [], failure: null }
  const scratch = mkdtempSync(path.join(tmpdir(), 'firefox-esr-'))
  const downloads = path.join(scratch, 'downloads')
  mkdirSync(downloads)
  let firefox
  let page
  try {
    firefox = await Firefox.launch(path.join(folder, 'firefox/firefox'), scratch, preferences(downloads))
    outcome.version = firefox.version
    if (`${firefox.version}esr` !== PIN.version) throw new Error(`This is Firefox ${firefox.version}, not the pinned ${PIN.version}`)
    await journey(firefox, urls, downloads, (step, detail = '', worked = true) => {
      outcome.steps.push({ step, detail, worked })
      console.log(`${place}: ${step}: ${worked ? 'works' : 'does not work'}${detail ? ` (${detail})` : ''}`)
    }, (opened) => (page = opened))
  } catch (error) {
    outcome.failure = error.message
    console.error(`${place}: FAILED: ${error.message}`)
  }
  if (outcome.failure || outcome.steps.some(({ worked }) => !worked)) {
    const shot = await page?.screenshot().catch(() => null)
    if (shot) writeFileSync(path.join(resultsFolder, `${place.replace(/\W+/g, '-').toLowerCase()}.png`), shot)
  }
  await firefox?.close()
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5 })
  return outcome
}

/** Visit a place, and once more if that failed. Returns every try, the last one deciding. */
export async function twice(place, take) {
  const first = await take(place)
  return first.failure ? [first, await take(`${place}, second try`)] : [first]
}

async function run(folder, resultsFolder) {
  mkdirSync(resultsFolder, { recursive: true })
  const server = createServer()
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, 'localhost', resolve))
  const served = `http://localhost:${server.address().port}`
  const onDisk = (app) => pathToFileURL(path.join(APPS, app, 'dist/index.html')).href
  const places = []
  let result
  for (const [place, urls] of [
    ['Combined build', { craft: `${served}/craft/`, artist: `${served}/artist/` }],
    ['Offline files, from disk', { craft: onDisk('craft'), artist: onDisk('artist') }],
  ]) {
    const tries = await twice(place, (name) => visit(name, urls, folder, resultsFolder))
    if (tries.at(-1).failure) process.exitCode = 1
    places.push(...tries)
    // Written after each place, so a run that is cut off keeps what it has.
    result = { pinned: PIN.version, version: places.at(-1).version, places }
    writeFileSync(path.join(resultsFolder, 'firefox-esr.json'), `${JSON.stringify(result, null, 2)}\n`)
  }
  server.close()
  server.closeAllConnections()
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(result))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, folder, results = 'test-results/firefox-esr'] = process.argv.slice(2)
  if (command === 'install' && folder) await install(folder)
  else if (command === 'run' && folder) await run(folder, results)
  else {
    console.error('Usage: node scripts/firefox-esr.mjs install <folder> | run <folder> [results folder]')
    process.exitCode = 2
  }
}
