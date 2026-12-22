import { expect, test, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline, makeToneWav, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { saveProject } from '../../utils/timeline'

interface Writer {
  release?: () => void
  saved?: Blob
  reads: number
}

async function startSaveAndLoad(page: Page, bytes: Buffer) {
  await page.evaluate(() => {
    const writer = window as unknown as Writer
    writer.reads = 0
    // Catch the first header read even if parsing hasn't yet finished.
    const slice = File.prototype.slice
    File.prototype.slice = function (...args) {
      if (this.name === 'incoming.veditor') writer.reads++
      return slice.apply(this, args)
    }
    Object.assign(window, {
      showSaveFilePicker: async () => ({
        name: 'outgoing.veditor',
        async createWritable() {
          let pending: Blob
          return {
            async write(bytes: Blob) {
              pending = bytes
              await new Promise<void>((resolve) => { writer.release = resolve })
            },
            async close() { writer.saved = pending },
          }
        },
      }),
    })
  })
  await page.locator('input[type="file"]').setInputFiles({
    name: 'incoming.veditor', mimeType: 'application/octet-stream', buffer: bytes,
  })
  await page.getByTestId('project-load-save').click()
  await page.waitForFunction(() => !!(window as unknown as Writer).release)
}

for (const dismissal of ['Cancel', 'Escape']) {
  test(`${dismissal} during Save & Load keeps edits made before the write finishes`, async ({ page }) => {
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')
    await seedTextClip(page)
    const bytes = await saveProject(page)
    await startSaveAndLoad(page, bytes)
    if (dismissal === 'Cancel') await page.getByTestId('project-load-cancel').click()
    else await page.keyboard.press('Escape')
    await expect(page.getByTestId('project-load-dialog')).toBeHidden()
    await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
    const edited = page.getByText(/^2 clips ·/)
    await expect(edited).toBeVisible()
    const save = page.getByRole('button', { name: 'Save project', exact: true })
    const busy = await save.isDisabled()
    if (busy) await page.keyboard.press('Control+s')
    await page.evaluate(() => (window as unknown as Writer).release!())
    await page.waitForFunction(() => (window as unknown as Writer).saved?.size)
    const reads = await page.evaluate(() => (window as unknown as Writer).reads)
    if (reads) await expect(page.getByText('Project loaded successfully')).toBeVisible()
    await expect(edited).toBeVisible()
    expect(reads).toBe(0)
    expect(busy).toBe(true)
    await expect(save).toBeEnabled()
  })
}

test('Escape keeps the ordinary save warning when media was left out', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await importMediaAndAddToTimeline(page, { name: 'tone.wav', mimeType: 'audio/wav', buffer: makeToneWav(1) })
  // Clear only this disposable context's media, as if another tab removed it.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('video-editor-db')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => resolve(open.result)
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('videos', 'readwrite')
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
        tx.objectStore('videos').clear()
      })
    } finally {
      db.close()
    }
  })
  await startSaveAndLoad(page, Buffer.from('{}'))
  await expect(page.getByTestId('project-load-cancel')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('project-load-dialog')).toBeHidden()
  await page.evaluate(() => (window as unknown as Writer).release!())
  await page.waitForFunction(() => (window as unknown as Writer).saved?.size)
  await expect(page.getByText('Project saved without the media for "tone.wav", which is no longer stored in this browser.')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as Writer).reads)).toBe(0)
})

test('finishing a read leaves any newer unsaved-work question for the user', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await seedTextClip(page)
  const title = page.getByRole('textbox', { name: 'Project name' })
  await title.fill('A')
  const first = await saveProject(page)
  await title.fill('B')
  const second = await saveProject(page)
  await title.fill('Original')
  await title.blur()
  await page.evaluate(([a, b]) => {
    const state = window as unknown as Writer
    state.reads = 0
    const file = new File([new Uint8Array(a)], 'A.veditor')
    const slice = file.slice.bind(file)
    file.slice = (...args) => {
      const header = slice(...args)
      const read = header.arrayBuffer.bind(header)
      header.arrayBuffer = async () => {
        await new Promise<void>((resolve) => { state.release = resolve })
        return read()
      }
      return header
    }
    Object.assign(window, {
      showOpenFilePicker: async () => {
        const picked = ++state.reads === 1 ? file : new File([new Uint8Array(b)], 'B.veditor')
        return [{ name: picked.name, getFile: async () => picked }]
      },
    })
  }, [[...first], [...second]])
  const discard = page.getByTestId('project-load-discard')
  await page.keyboard.press('Control+o')
  await expect(discard).toBeVisible()
  await discard.click()
  await page.waitForFunction(() => !!(window as unknown as Writer).release)
  await page.keyboard.press('Control+o')
  // ESCSUITE-688 serializes reads. If Open declined to start another
  // picker, retry after A finishes. An accepted B must keep its question.
  const pickedB = await page.evaluate(() => (window as unknown as Writer).reads === 2)
  if (pickedB) await expect(discard).toBeVisible()
  await page.evaluate(() => (window as unknown as Writer).release!())
  await expect(title).toHaveValue('A')
  if (!pickedB) await page.keyboard.press('Control+o')
  await expect(discard).toBeVisible()
  await discard.click()
  await expect(title).toHaveValue('B')
})
