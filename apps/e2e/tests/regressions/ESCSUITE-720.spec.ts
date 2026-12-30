import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline } from '../../utils/artist'
import { brightestAt, skipIfDetachedVideoIsBlack } from '../../utils/brightest'
import { AV_FIXTURE_WEBM } from '../../utils/mediaHealth'
import { analyseAudio, exportWebM, levelBetween } from '../../utils/timeline'
import { waitForAppReady } from '../../utils/ready'

// A browser loads a movie whose picture codec it cannot decode for its sound
// alone. The importer took that for a microphone recording, stored it as audio
// and exported it as black video with "Export complete!".

const REFUSAL =
  'Could not read phone.mp4 — this browser cannot decode its picture. Convert it to an H.264 MP4 or a WebM, then import it again.'

const FAILURE = /^(Could not read phone\.mp4 —|Failed to load video: phone\.mp4)/

function unreadableMovie(browserName: string): Buffer {
  const bytes = readFileSync(new URL('../../fixtures/av/unsupported-picture.mp4', import.meta.url))
  if (browserName === 'webkit') {
    // macOS WebKit decodes MPEG-4 Part 2. Give just the video sample entry an
    // unknown codec, leaving the video track and its sound intact.
    const codec = bytes.indexOf('mp4v')
    expect(codec).toBeGreaterThan(0)
    bytes.write('zzzz', codec)
  }
  return bytes
}

async function storedMedia(page: Page) {
  return page.evaluate(() => new Promise<Array<{ name: string; mediaType: string }>>((resolve, reject) => {
    const open = indexedDB.open('video-editor-db')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const read = db.transaction('videos').objectStore('videos').getAll()
      read.onsuccess = () => {
        db.close()
        resolve(read.result.map(({ metadata }) => ({ name: metadata.name, mediaType: metadata.mediaType })))
      }
      read.onerror = () => { db.close(); reject(read.error) }
    }
  }))
}

async function canEncodeWebM(page: Page) {
  return page.evaluate(async () => {
    if (typeof VideoEncoder === 'undefined') return false
    for (const codec of ['vp09.00.10.08', 'vp8']) {
      const config = { codec, width: 1920, height: 1080, bitrate: 5_000_000, framerate: 30 }
      if ((await VideoEncoder.isConfigSupported(config)).supported) return true
    }
    return false
  })
}

test('ESCSUITE-720: importing a movie whose picture cannot be decoded is refused by name', async ({ page, browserName }) => {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')

  await page.locator('input[type="file"]').setInputFiles({
    name: 'phone.mp4', mimeType: 'video/mp4', buffer: unreadableMovie(browserName),
  })

  await expect(page.getByRole('button', { name: 'Dismiss' })).toBeVisible({ timeout: 20_000 })
  // Another browser may fail the load outright, in the words it always had.
  await expect(page.getByText(browserName === 'chromium' ? REFUSAL : FAILURE).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add to timeline' })).toHaveCount(0)
  expect(await storedMedia(page)).toEqual([])
})

// The extension alone labels it: Chromium calls every .ogg audio, Firefox calls it video.
test('ESCSUITE-720: an Ogg movie labelled as sound is never taken for sound', async ({ page, browserName }) => {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')

  await page.locator('input[type="file"]').setInputFiles({
    name: 'old.ogg',
    mimeType: 'audio/ogg',
    buffer: readFileSync(new URL('../../fixtures/av/unsupported-picture.ogg', import.meta.url)),
  })

  const refused = page.getByRole('button', { name: 'Dismiss' })
  const imported = page.getByRole('button', { name: 'Add to timeline' })
  await expect(refused.or(imported)).toBeVisible({ timeout: 20_000 })
  // WebKit on Linux decodes Theora, so there it is a movie like any other.
  if (browserName === 'webkit' && await imported.isVisible()) {
    expect(await storedMedia(page)).toEqual([{ name: 'old.ogg', mediaType: 'video' }])
    return
  }
  await expect(page.getByText(/^(Could not read old\.ogg —|Failed to load (video|audio): old\.ogg)/).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add to timeline' })).toHaveCount(0)
  expect(await storedMedia(page)).toEqual([])
})

test('ESCSUITE-720: a movie loaded from a URL is refused by name too', async ({ page, browserName }) => {
  const url = `${ARTIST_URL}/host-media/phone.mp4`
  await page.route(url, route => route.fulfill({ contentType: 'video/mp4', body: unreadableMovie(browserName) }))
  await page.goto(`${ARTIST_URL}/?suppressRestore=1&video=${encodeURIComponent(url)}`)
  await waitForAppReady(page, 'artist')

  await expect(page.getByText(browserName === 'chromium' ? REFUSAL : FAILURE).first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('button', { name: 'Add to timeline' })).toHaveCount(0)
  expect(await storedMedia(page)).toEqual([])
})

test('ESCSUITE-720: a microphone take labelled as video still imports as sound and exports', async ({ page }) => {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await importMediaAndAddToTimeline(page, {
    name: 'narration.webm', mimeType: 'video/webm',
    buffer: readFileSync(new URL('../../fixtures/av/narration.webm', import.meta.url)),
  })
  expect(await storedMedia(page)).toEqual([{ name: 'narration.webm', mediaType: 'audio' }])

  test.skip(!(await canEncodeWebM(page)), 'This browser cannot encode WebM')
  const bytes = await exportWebM(page)
  expect(levelBetween(await analyseAudio(page, bytes), 0.1, 0.8)).toBeGreaterThan(0.01)
})

test('ESCSUITE-720: a movie the browser can decode still imports with its picture', async ({ page, browserName }) => {
  test.setTimeout(90_000)
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await importMediaAndAddToTimeline(page, {
    name: 'interview.webm', mimeType: 'video/webm', buffer: readFileSync(AV_FIXTURE_WEBM),
  })
  expect(await storedMedia(page)).toEqual([{ name: 'interview.webm', mediaType: 'video' }])

  test.skip(!(await canEncodeWebM(page)), 'This browser cannot encode WebM')
  await skipIfDetachedVideoIsBlack(page, browserName, AV_FIXTURE_WEBM)
  expect(await brightestAt(page, await exportWebM(page), 0.5, 'video/webm')).toBeGreaterThan(60)
})
