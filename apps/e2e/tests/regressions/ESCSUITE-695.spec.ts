import { expect, test } from '@playwright/test'
import {
  ARTIST_URL,
  exportButtonName,
  importMediaAndAddToTimeline,
  openExportAdvancedOptions,
  openExportDialog,
} from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

for (const format of ['webm', 'gif'] as const) {
  test(`ESCSUITE-695: ${format} names a damaged picture and delivers no partial file`, async ({ page }) => {
    await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
    await waitForAppReady(page, 'artist')
    if (format === 'webm') {
      const supportsWebM = await page.evaluate(async () => {
        if (typeof VideoEncoder === 'undefined') return false
        for (const codec of ['vp09.00.10.08', 'vp8']) {
          const config = { codec, width: 1920, height: 1080, bitrate: 5_000_000, framerate: 30 }
          if ((await VideoEncoder.isConfigSupported(config)).supported) return true
        }
        return false
      })
      test.skip(!supportsWebM, 'This browser cannot encode WebM')
    }

    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.getContext('2d')!.fillRect(0, 0, 100, 100)
      return canvas.toDataURL().split(',')[1]
    })
    const name = 'insert.png'
    await importMediaAndAddToTimeline(page, { name, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })

    // Damage only this context's imported picture. Keep a real storage row
    // with bytes so the missing-source guard cannot produce a false positive.
    await page.evaluate(() => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('video-editor-db')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction('videos', 'readwrite')
        const store = tx.objectStore('videos')
        const read = store.getAll()
        read.onsuccess = () => {
          if (read.result.length !== 1) return tx.abort()
          const { id, metadata } = read.result[0]
          store.put({ id, metadata, type: 'image/png', bytes: new Uint8Array([137, 80, 78, 71]).buffer })
        }
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Expected one video row')) }
      }
    }))
    const downloads: string[] = []
    page.on('download', file => downloads.push(file.suggestedFilename()))
    await openExportDialog(page)
    await openExportAdvancedOptions(page)
    const dialog = page.getByRole('dialog', { name: 'Export Video' })
    await dialog.getByRole('radio', { name: format === 'gif' ? /^GIF/ : /^WebM/ }).check()
    await dialog.getByRole('button', { name: exportButtonName(format) }).last().click()
    await expect(dialog.getByText(/could not read.*insert\.png/i).first()).toBeVisible({ timeout: 15_000 })
    await expect(dialog.getByText('Export complete!')).toHaveCount(0)
    expect(downloads).toEqual([])
  })
}
