import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

const words = 'Opening title without footage'
const textField = (page: Page) => page.getByRole('textbox', { name: 'Text', exact: true })
const prompt = (page: Page) => page.getByRole('dialog', { name: 'Resume Previous Session?' })

// Wait for this tab's real autosave, including the text edit, before leaving.
async function savedText(page: Page): Promise<string | undefined> {
  return page.evaluate(() => new Promise<string | undefined>((resolve, reject) => {
    const request = indexedDB.open('video-editor-db')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const key = 'session:' + sessionStorage.getItem('escapeartist-tab-id')
      const read = db.transaction('settings').objectStore('settings').get(key)
      read.onerror = () => reject(read.error)
      read.onsuccess = () => resolve(read.result?.project.timeline.clips[0]?.textData?.text)
      db.close()
    }
  }))
}

async function restoreTitle(page: Page) {
  await expect(prompt(page)).toContainText('0 video(s), 1 clip(s) on timeline')
  await prompt(page).getByRole('button', { name: 'Restore Session' }).click()
  await expect(textField(page)).toHaveValue(words)
  await expect(page.getByText('1 clip · 1 track')).toBeVisible()
}

test.describe('ESCSUITE-689: recovery without imported media', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')
    await seedTextClip(page)
    await textField(page).fill(words)
    await expect.poll(() => savedText(page), { timeout: 15_000 }).toBe(words)
  })

  test('reloading offers the text again until the user answers', async ({ page }) => {
    await page.reload()
    await expect(prompt(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(prompt(page)).toBeVisible()
    await page.reload()
    await restoreTitle(page)
  })

  test('another tab can recover the text only once the owner closes', async ({ page, context }) => {
    const other = await context.newPage()
    await other.goto(ARTIST_URL)
    // The sample appears only after the session lookup has settled.
    await expect(other.getByRole('button', { name: 'Try a sample project' })).toBeEnabled()
    await expect(prompt(other)).toHaveCount(0)
    await page.close()
    await other.reload()
    await restoreTitle(other)
    await expect.poll(() => savedText(other)).toBe(words)
  })

  test('Start Fresh discards this tab’s own text and keeps the editor empty', async ({ page }) => {
    await page.reload()
    await prompt(page).getByRole('button', { name: 'Start Fresh' }).click({ timeout: 10_000 })
    await expect.poll(() => savedText(page)).toBeUndefined()
    await page.reload()
    await expect(page.getByRole('button', { name: 'Try a sample project' })).toBeEnabled()
    await expect(prompt(page)).toHaveCount(0)
  })
})
