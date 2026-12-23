import { test, expect, type Page } from '@playwright/test'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'
import { keptTakes } from '../../utils/craftTakes'
import { readWebmLayout } from '../../utils/webmLayout'

const origin = 'http://localhost:5174'
const recover = (page: Page) => page.getByRole('button', { name: 'Recover', exact: true })
const partial = (page: Page) => page.getByText(/a separate track could not be saved/i)

async function openCraft(page: Page) {
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  await page.route('https://va.vercel-scripts.com/**', route => route.abort())
  await page.goto(origin)
  await waitForAppReady(page, 'craft')
}

// Capture the actual input to each write. Only the webcam write fails and
// only on this page, so reopening exercises the real storage and repair paths.
async function failWebcam(page: Page) {
  await page.evaluate(() => {
    const inputs: Record<string, Blob> = {}
    Object.assign(window, { inputs })
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (this.name === 'videos') {
        const role = value.metadata.role
        inputs[role] = value.blob
        if (role === 'webcam') throw new DOMException('Webcam full', 'QuotaExceededError')
      }
      return put.call(this, value, ...args)
    }
  })
}

async function media(page: Page, source: 'inputs' | 'library') {
  return page.evaluate(async (source) => {
    function read<T>(request: IDBRequest<T>): Promise<T> {
      return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    }
    const db = await read(indexedDB.open('video-editor-db'))
    const rows = await read(db.transaction('videos').objectStore('videos').getAll())
    db.close()
    const inputs = (window as unknown as { inputs: Record<string, Blob> }).inputs
    const files: [string, Blob][] = source === 'inputs'
      ? Object.entries(inputs)
      : rows.map(row => [row.metadata.role, row.blob])
    const bytes: Record<string, string> = {}
    for (const [role, blob] of files) {
      bytes[role] = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(blob)
      })
    }
    return { bytes, rows: rows.map(row => ({ role: row.metadata.role, id: row.id, take: row.metadata.takeId })) }
  }, source)
}

test.describe('ESCSUITE-685: retry only the missing separate track', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Separate tracks need WebCodecs and MediaStreamTrackProcessor')

  for (const action of ['Stop', 'Recover']) {
    test(action + ' keeps the journal and media through a partial save', async ({ page }) => {
      test.setTimeout(180_000)
      await openCraft(page)
      await page.getByRole('button', { name: 'Webcam', exact: true }).click()
      await page.getByRole('button', { name: 'Record webcam as a separate track' }).click()
      await page.getByRole('button', { name: 'Start recording' }).click()
      await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
      await expect.poll(async () => {
        const files = (await keptTakes(page))[0]?.files
        return ['primary', 'webcam', 'mic'].every(role => files?.[role + '.webm'] > 4_000)
      }, { timeout: 30_000 }).toBe(true)
      if (action === 'Recover') {
        await page.reload()
        await expect(recover(page)).toBeVisible()
      }
      await failWebcam(page)
      await (action === 'Stop' ? page.getByRole('button', { name: 'Stop recording' }) : recover(page)).click()
      await expect(partial(page)).toBeVisible({ timeout: 30_000 })
      const before = await media(page, 'inputs')
      expect(before.rows.map(r => r.role).sort()).toEqual(['mic', 'screen'])

      const context = page.context()
      await page.close()
      page = await context.newPage()
      await openCraft(page)
      await expect(recover(page)).toBeVisible({ timeout: 15_000 })
      const kept = await keptTakes(page)
      expect(kept).toHaveLength(1)
      for (const name of ['take.json', 'primary.webm', 'webcam.webm', 'mic.webm']) {
        expect(kept[0].files[name]).toBeGreaterThan(0)
      }

      if (action === 'Stop') {
        // The injected fault is gone. Force a real IndexedDB quota failure
        // on a retry by limiting just this disposable Chromium origin.
        const cdp = await page.context().newCDPSession(page)
        await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1 })
        try {
          // Chromium caches a previous quota grant. Wait for a real
          // transaction abort instead of timing the grant's expiry.
          await expect.poll(() => page.evaluate(() => new Promise<string>((resolve, reject) => {
            const open = indexedDB.open('video-editor-db')
            open.onerror = () => reject(open.error)
            open.onsuccess = () => {
              const tx = open.result.transaction('settings', 'readwrite')
              tx.oncomplete = () => resolve('committed')
              tx.onabort = () => resolve(tx.error?.name ?? 'aborted')
              tx.objectStore('settings').put('probe', 'escsuite-685-probe')
              open.result.close()
            }
          })), { intervals: [1000, 3000, 5000], timeout: 60_000 }).toBe('QuotaExceededError')
          await recover(page).click()
          await expect(partial(page)).toBeVisible({ timeout: 30_000 })
          await expect(partial(page)).toHaveText(/screen.*microphone.*missing.*webcam.*reload/i)
          expect((await media(page, 'library')).rows).toEqual(before.rows)
          expect(await keptTakes(page)).toEqual(kept)
        } finally {
          await cdp.send('Storage.overrideQuotaForOrigin', { origin })
          await cdp.detach()
        }
        await page.reload()
      }
      await recover(page).click()
      // Cleanup can remove a file between listing the directory and
      // reading its contents. Require a complete scan that finds no takes.
      await expect(async () => {
        expect(await keptTakes(page)).toEqual([])
      }).toPass({ timeout: 30_000 })
      await page.reload()
      await expect(page.getByRole('button', { name: /Open .+ in Editor/ })).toHaveCount(3)
      const after = await media(page, 'library')
      expect(after.rows.map(r => r.role).sort()).toEqual(['mic', 'screen', 'webcam'])
      expect(after.rows).toEqual(expect.arrayContaining(before.rows))
      const primary = after.rows.find(r => r.role === 'screen')!
      expect(primary.id).toBe(kept[0].takeId)
      expect(after.rows.every(r => r.take === primary.id)).toBe(true)
      for (const role of ['screen', 'mic']) expect(after.bytes[role] === before.bytes[role], role).toBe(true)
      // Repair rewrites the container, so compare the encoded frames themselves.
      const frames = (base64: string) => readWebmLayout(Buffer.from(base64, 'base64')).videoBlocks
      const input = frames(before.bytes.webcam)
      const output = frames(after.bytes.webcam)
      expect(input.length).toBeGreaterThan(0)
      expect(output).toHaveLength(input.length)
      for (const [index, frame] of input.entries()) {
        expect(Buffer.compare(frame.data, output[index].data)).toBe(0)
      }
    })
  }
})
