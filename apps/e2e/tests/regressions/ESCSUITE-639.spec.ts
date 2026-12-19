import { test, expect } from '@playwright/test'
import { ARTIST_URL } from '../../utils/artist'
import { mockStorageQuotaExceeded } from '../../utils/error-mocks'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-639: "Try a sample project" with a full storage quota said only
 * "Couldn't make the sample project.", so a first-time visitor had no hint
 * that space was the problem. It now says what the rest of ESCAPEARTIST says
 * about a full quota (`STORAGE_QUOTA_MESSAGE`, `core/storageErrors.ts`).
 *
 * `mockStorageQuotaExceeded` makes every IndexedDB write to the editor's
 * database throw the browser's `QuotaExceededError`, which is how a full
 * quota reaches the import that stores the sample clip.
 */
test('a full storage quota says storage is full, not only that the sample failed', async ({ page }) => {
  await mockStorageQuotaExceeded(page)
  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')

  await page.getByRole('button', { name: 'Try a sample project' }).click()

  await expect(page.getByText('Storage quota exceeded. Remove some media to free up space.')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText("Couldn't make the sample project.")).toHaveCount(0)
  await expect(page.getByText(/^3 clips · 3 tracks$/)).toHaveCount(0)
})
