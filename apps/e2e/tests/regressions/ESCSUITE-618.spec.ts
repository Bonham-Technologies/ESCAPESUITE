import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-618: "Try a sample project" (ESCSUITE-611) was on offer before the
 * startup session question was answered, behind the "Resume Previous
 * Session?" prompt (and before it mounted). Pressed then, followed by "Restore
 * Session", it left the sample's file as an extra in the media library, and its
 * placement was refused or written over by the restore.
 *
 * The offer now waits for the question to be settled, as the ESCAPECRAFT
 * hand-off already does: absent while the prompt is up, there after "Start
 * Fresh", and never there after a restore that brings work back. The window
 * before the prompt mounts (the session read still in flight) is pinned in
 * `apps/artist/src/App.sampleOffer.test.tsx`, where the read can be held open.
 */

const OFFER = 'Try a sample project'
const PROMPT = 'Resume Previous Session?'

/** How many saved session slots the editor's database holds. */
function sessionSlots(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const request = indexedDB.open('video-editor-db')
        request.onsuccess = () => {
          const db = request.result
          const keys = db.transaction('settings', 'readonly').objectStore('settings').getAllKeys()
          keys.onsuccess = () => {
            db.close()
            resolve((keys.result as string[]).filter((k) => String(k).startsWith('session')).length)
          }
        }
        request.onerror = () => resolve(0)
      })
  )
}

/**
 * Leave a saved session with one imported clip (a slot without media is never
 * offered), then reload so the editor offers it. Under the prompt the library
 * is still empty, which is exactly where the offer used to show.
 */
async function reloadToRestorePrompt(page: Page): Promise<void> {
  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')
  await importMediaAndAddToTimeline(page)
  await expect.poll(() => sessionSlots(page), { timeout: 15_000 }).toBeGreaterThan(0)

  await page.reload()
  await waitForAppReady(page, 'artist')
  await expect(page.getByRole('dialog', { name: PROMPT })).toBeVisible()
}

test.describe('ESCSUITE-618: the sample offer waits for the session question', () => {
  test('is not offered behind the restore prompt, and not after the restore', async ({ page }) => {
    await reloadToRestorePrompt(page)

    // Behind the prompt the library is empty, but the question is open.
    await expect(page.getByText('No media uploaded yet')).toBeVisible()
    await expect(page.getByRole('button', { name: OFFER })).toHaveCount(0)

    await page.getByRole('button', { name: 'Restore Session' }).click()
    await expect(page.getByRole('dialog', { name: PROMPT })).toHaveCount(0)
    await expect(page.getByText(/^1 clip/).first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('button', { name: OFFER })).toHaveCount(0)
  })

  test('is offered once the user chooses Start Fresh', async ({ page }) => {
    await reloadToRestorePrompt(page)
    await expect(page.getByRole('button', { name: OFFER })).toHaveCount(0)

    await page.getByRole('button', { name: 'Start Fresh' }).click()
    await expect(page.getByRole('dialog', { name: PROMPT })).toHaveCount(0)
    await expect(page.getByRole('button', { name: OFFER })).toBeEnabled()
  })
})
