import { expect, test, type Page } from '@playwright/test'
import { ARTIST_URL, makeToneWav, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

interface Picker {
  reads?: number
  saved?: boolean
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

async function storedProject(page: Page) {
  return page.evaluate(async () => {
    function read<T>(request: IDBRequest<T>): Promise<T> {
      return new Promise((resolve, reject) => {
        request.onerror = () => reject(request.error)
        request.onsuccess = () => resolve(request.result)
      })
    }

    const db = await read(indexedDB.open('video-editor-db'))
    try {
      const row = await read(db.transaction('videos').objectStore('videos').get('shared'))
      const key = 'session:' + sessionStorage.getItem('escapeartist-tab-id')
      const session = await read(db.transaction('settings').objectStore('settings').get(key))
      const clips = session?.project.timeline.clips.length ?? 0
      if (row === undefined) return { clips, tone: null }
      // WebKit's ephemeral contexts store raw bytes instead of a Blob.
      const bytes = 'blob' in row ? await row.blob.arrayBuffer() : row.bytes
      if (!(bytes instanceof ArrayBuffer)) throw new Error('Missing media bytes for shared')
      return { clips, tone: btoa(String.fromCharCode(...new Uint8Array(bytes))) }
    } finally {
      db.close()
    }
  })
}

test('Open waits for a failed import to roll back before another project can use the same source ID', async ({ page }) => {
  // Two imports, a debounced autosave, a reload and session restoration.
  test.setTimeout(90_000)
  await page.goto(ARTIST_URL)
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
  expect((await storedProject(page)).tone).toBeNull()

  await page.keyboard.press('Control+o')
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('B')
  await page.getByRole('button', { name: 'Add Text' }).click()
  await expect(page.getByText(/^2 clips ·/)).toBeVisible()
  await expect.poll(() => storedProject(page), { timeout: 15_000 }).toEqual({ clips: 2, tone: tone.toString('base64') })
  await page.reload()
  const prompt = page.getByRole('dialog', { name: 'Resume Previous Session?' })
  await prompt.getByRole('button', { name: 'Restore Session' }).click()
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('B')
  await expect(page.getByText(/^2 clips ·/)).toBeVisible()
  expect((await storedProject(page)).tone).toBe(tone.toString('base64'))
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

test('a dismissed input that never reports cancel does not trap the next Open', async ({ page }) => {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await page.evaluate((data) => {
    Reflect.deleteProperty(window, 'showOpenFilePicker')
    Object.defineProperty(navigator, 'userActivation', { value: undefined })
    const picker = window as unknown as Picker
    picker.picks = 0
    HTMLInputElement.prototype.click = function () {
      if (++picker.picks === 1) return // No cancel or change on dismissal.
      Object.defineProperty(this, 'files', { value: [new File([data], 'B.veditor')] })
      this.dispatchEvent(new Event('change'))
    }
  }, project('B', makeToneWav(1)))
  await page.keyboard.press('Control+o')
  await page.keyboard.press('Control+o')
  expect(await page.evaluate(() => (window as unknown as Picker).picks)).toBe(2)
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('B')
})

test('a cancelled Save & Load cannot replace the next accepted project', async ({ page }) => {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await seedTextClip(page)
  await page.evaluate(() => {
    const picker = window as unknown as Picker
    picker.reads = 0
    const slice = File.prototype.slice
    File.prototype.slice = function (...args) {
      if (this.name === 'A.veditor') picker.reads = (picker.reads ?? 0) + 1
      return slice.apply(this, args)
    }
    Object.assign(window, {
      showSaveFilePicker: async () => ({
        name: 'outgoing.veditor',
        createWritable: async () => ({
          write: () => new Promise<void>((resolve) => { picker.resume = resolve }),
          close: async () => { picker.saved = true },
        }),
      }),
    })
  })
  const offer = (name: string) => page.locator('input[type="file"]').setInputFiles({
    name: name + '.veditor', mimeType: 'application/json', buffer: Buffer.from(project(name, makeToneWav(1))),
  })
  await offer('A')
  await page.getByTestId('project-load-save').click()
  await page.waitForFunction(() => !!(window as unknown as Picker).resume)
  await page.getByTestId('project-load-cancel').click()
  await offer('B')
  const discard = page.getByTestId('project-load-discard')
  await expect(discard).toBeVisible()
  const title = page.getByRole('textbox', { name: 'Project name' })
  const canDiscard = await discard.isEnabled()
  if (canDiscard) {
    await discard.click()
    await expect(title).toHaveValue('B')
  }
  await page.evaluate(() => (window as unknown as Picker).resume())
  await page.waitForFunction(() => (window as unknown as Picker).saved)
  if (!canDiscard) await discard.click()
  await expect(title).toHaveValue('B')
  expect(await page.evaluate(() => (window as unknown as Picker).reads)).toBe(0)
})
