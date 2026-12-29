import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-733: a dialog that stays open to say why an answer did not go
 * through was repeated by a toast under it. A screen reader heard the sentence
 * twice, and the toast outlasted the dialog: after Start Fresh it still said
 * "here is the newer one".
 */

/** Everything on the page a screen reader announces that has `text` in it. */
const announced = (page: Page, text: string) =>
  page.locator('[role="alert"], [role="status"], [aria-live="polite"], [aria-live="assertive"]').filter({ hasText: text })

const NEWER = 'here is the newer one'

/**
 * Reads the one saved session, or saves it again a second later under `name`,
 * as the tab it belongs to would if it came back and closed again.
 */
const savedSession = (page: Page, name: string | null) =>
  page.evaluate(
    (rename) =>
      new Promise<string | null>((resolve, reject) => {
        const open = indexedDB.open('video-editor-db')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('settings', 'readwrite')
          let found: string | null = null
          tx.objectStore('settings').openCursor(IDBKeyRange.bound('session:', 'session:\uffff')).onsuccess = (event) => {
            const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result
            if (!cursor) return
            const session = cursor.value
            found = session.project.timeline.clips.length ? session.project.name : null
            if (rename) cursor.update({ ...session, timestamp: session.timestamp + 1000, project: { ...session.project, name: rename } })
          }
          tx.oncomplete = () => {
            db.close()
            resolve(found)
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    name
  )

test('a session saved again elsewhere is announced once, and not after Start Fresh', async ({ page, context }) => {
  await page.goto(`${ARTIST_URL}/?title=Older`)
  await waitForAppReady(page, 'artist')
  await seedTextClip(page)
  await expect.poll(() => savedSession(page, null), { timeout: 15_000 }).toBe('Older')

  const fresh = await context.newPage()
  await page.close()
  await fresh.goto(ARTIST_URL)
  const prompt = fresh.getByRole('dialog', { name: 'Resume Previous Session?' })
  await expect(prompt).toContainText('Older')
  await savedSession(fresh, 'Newer')

  await prompt.getByRole('button', { name: 'Restore Session' }).click()
  await expect(prompt).toContainText('Newer')
  await expect(prompt.getByRole('alert')).toContainText(NEWER)
  await expect(announced(fresh, NEWER)).toHaveCount(1)

  await prompt.getByRole('button', { name: 'Start Fresh' }).click()
  await expect(prompt).toBeHidden()
  await expect(announced(fresh, NEWER)).toHaveCount(0, { timeout: 1000 })
})

test('why Save & Load did not save is announced once, and not after Cancel', async ({ page }) => {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await seedTextClip(page)
  // Every browser saves to this stand-in file, whose disk is full.
  await page.evaluate(() => {
    Object.assign(window, {
      showSaveFilePicker: async () => ({
        name: 'full.veditor',
        createWritable: async () => {
          throw new DOMException('No space left.', 'QuotaExceededError')
        },
      }),
    })
  })
  await page.locator('input[type="file"]').setInputFiles({
    name: 'incoming.veditor',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('{}'),
  })
  await page.getByTestId('project-load-save').click()
  const question = page.getByRole('dialog', { name: 'Load Project' })
  await expect(question.getByRole('alert')).toContainText('the disk is full')
  await expect(announced(page, 'the disk is full')).toHaveCount(1)

  await page.getByTestId('project-load-cancel').click()
  await expect(question).toBeHidden()
  await expect(announced(page, 'the disk is full')).toHaveCount(0, { timeout: 1000 })
})
