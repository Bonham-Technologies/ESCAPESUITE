import { expect, test, type Page } from '@playwright/test'
import { ARTIST_URL, makeToneWav } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

interface Picker {
  picks: number
  resume: () => void
}

function project(name: string, tone: Buffer, broken = false) {
  const source = { id: 'shared', name: 'tone.wav', mimeType: 'audio/wav', data: tone.toString('base64') }
  return JSON.stringify({
    version: 1,
    project: {
      id: name, name, created: 1700000000000, modified: 1700000000000, resolution: { width: 640, height: 360 },
      timeline: {
        tracks: [{ id: 't', name: 'Track 1', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 60 }],
        clips: [{
          id: 'clip', sourceVideoId: source.id, name: source.name, startTime: 0, endTime: 1, duration: 1,
          trackId: 't', timelinePosition: 0, blendMode: 'normal', effects: { blur: 0 },
          transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
          transition: { type: 'none', duration: 0.5 },
        }],
        textOverlays: [], shapeOverlays: [], duration: 1,
      },
    },
    // The second source fails *after* the first was stored.
    videos: broken ? [source, { ...source, id: 'bad', data: '!' }] : [source],
  })
}

async function storedTone(page: Page) {
  return page.evaluate(() => new Promise<string | null>((resolve, reject) => {
    const open = indexedDB.open('video-editor-db')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const row = db.transaction('videos').objectStore('videos').get('shared')
      db.close()
      row.onerror = () => reject(row.error)
      row.onsuccess = async () => {
        if (!row.result) return resolve(null)
        const bytes = await (row.result.blob as Blob).arrayBuffer()
        resolve(btoa(String.fromCharCode(...new Uint8Array(bytes))))
      }
    }
  }))
}

test('Open waits for a failed import to roll back before another project can use the same source ID', async ({ page }) => {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  const tone = makeToneWav(1, 8000, 660)
  const next = project('B', tone)
  await page.evaluate(([first, second]) => {
    const picker = window as unknown as Picker
    picker.picks = 0
    const slow = new File([first], 'A.veditor')
    const fast = new File([second], 'B.veditor')
    const slice = slow.slice.bind(slow)
    slow.slice = (...args) => {
      const header = slice(...args)
      const read = header.arrayBuffer.bind(header)
      header.arrayBuffer = async () => {
        await new Promise<void>((resolve) => { picker.resume = resolve })
        return read()
      }
      return header
    }
    Object.assign(window, {
      showOpenFilePicker: async () => {
        const file = picker.picks++ === 0 ? slow : fast
        return [{ name: file.name, getFile: async () => file }]
      },
    })
  }, [project('A', makeToneWav(1), true), next])
  await page.keyboard.press('Control+o')
  await page.waitForFunction(() => !!(window as unknown as Picker).resume)
  await page.keyboard.press('Control+o')
  await page.locator('input[type="file"]').setInputFiles({
    name: 'B.veditor', mimeType: 'application/json', buffer: Buffer.from(next),
  })
  expect(await page.evaluate(() => (window as unknown as Picker).picks)).toBe(1)
  await page.evaluate(() => (window as unknown as Picker).resume())
  await expect(page.getByText(/Failed to load project: .*not base64/)).toBeVisible({ timeout: 15000 })
  expect(await storedTone(page)).toBeNull()

  await page.keyboard.press('Control+o')
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('B')
  await page.getByRole('button', { name: 'Add Text' }).click()
  await expect(page.getByText(/^2 clips ·/)).toBeVisible()
  expect(await storedTone(page)).toBe(tone.toString('base64'))
  await page.reload()
  await waitForAppReady(page, 'artist')
  expect(await storedTone(page)).toBe(tone.toString('base64'))
})

test('cancelling the native picker leaves the next Open available without a fallback dialog', async ({ page }) => {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await page.evaluate((data) => {
    const picker = window as unknown as Picker
    picker.picks = 0
    Object.assign(window, {
      showOpenFilePicker: async () => {
        if (++picker.picks === 1) throw new DOMException('Cancelled', 'AbortError')
        return [{ name: 'B.veditor', getFile: async () => new File([data], 'B.veditor') }]
      },
    })
    // No user activation is left after a native picker in the affected
    // browsers. A fallback click then produces neither change nor cancel.
    HTMLInputElement.prototype.click = () => {}
  }, project('B', makeToneWav(1)))
  await page.keyboard.press('Control+o')
  await page.keyboard.press('Control+o')
  expect(await page.evaluate(() => (window as unknown as Picker).picks)).toBe(2)
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('B')
})
