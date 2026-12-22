import { expect, test } from '@playwright/test'
import { ARTIST_URL, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { saveProject } from '../../utils/timeline'

interface Writer {
  release?: () => void
  saved?: Blob
  reads: number
}

for (const dismissal of ['Cancel', 'Escape']) {
  test(`${dismissal} during Save & Load keeps edits made before the write finishes`, async ({ page }) => {
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')
    await seedTextClip(page)
    const bytes = await saveProject(page)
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
    if (dismissal === 'Cancel') await page.getByTestId('project-load-cancel').click()
    else await page.keyboard.press('Escape')
    await expect(page.getByTestId('project-load-dialog')).toBeHidden()
    await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
    const edited = page.getByText(/^2 clips ·/)
    await expect(edited).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save project', exact: true })).toBeDisabled()
    await page.keyboard.press('Control+s')
    await page.evaluate(() => (window as unknown as Writer).release!())
    await page.waitForFunction(() => (window as unknown as Writer).saved?.size)
    await expect(page.getByRole('button', { name: 'Save project', exact: true })).toBeEnabled()
    await expect(edited).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as Writer).reads)).toBe(0)
  })
}
