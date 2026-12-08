import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { test, expect } from './cspGuard'
import { importMediaAndAddToTimeline } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-568: File > Export Frame... works in the offline single-file
 * ESCAPEARTIST, under its own Content-Security-Policy (the `cspGuard` fixture
 * fails the test on anything the policy refused), served over http and opened
 * from `file://`. A real video with a title over it, so the frame is drawn
 * from a decoded `<video>` as well as an overlay.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ARTIST_FILE = pathToFileURL(path.resolve(HERE, '../../../artist/dist/index.html')).href

for (const [how, url] of [
  ['served over http', 'http://localhost:5185/?suppressRestore=1'],
  ['opened from file://', `${ARTIST_FILE}?suppressRestore=1`],
] as const) {
  test(`ESCAPEARTIST Standalone ${how} - Export Frame downloads a PNG of the project resolution`, async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'WebKit cannot store an imported Blob in IndexedDB under Playwright (ESCSUITE-258)')
    test.setTimeout(120_000)

    await page.goto(url)
    await waitForAppReady(page, 'artist')
    await importMediaAndAddToTimeline(page)
    await page.getByRole('button', { name: 'Add Text' }).click()
    await expect(page.getByText(/^2 clips · 2 tracks$/)).toBeVisible({ timeout: 15_000 })

    await page.getByRole('button', { name: 'File menu' }).click()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: /^Export Frame\.\.\./ }).click(),
    ])
    const bytes = await readFile((await download.path())!)

    expect(download.suggestedFilename()).toMatch(/-frame-\d+m\d\d\.\d{3}s\.png$/)
    expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    // The new project's resolution, 1920x1080, from the PNG's IHDR.
    expect({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }).toEqual({ width: 1920, height: 1080 })
    await expect(page.getByText(/^Frame exported as .+\.png\.$/)).toBeVisible()
  })
}
