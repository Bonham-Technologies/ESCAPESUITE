import { test, expect } from '@playwright/test'
import { ARTIST_URL } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-586: the hub's docs are the one full guide, and each app's help
 * links to its page there and keeps its own short text. CRAFT's Recording Tips
 * link to /docs/recording; ARTIST's shortcut sheet links to /docs/editing,
 * which links on to captions, Remove silences and export. Each link opens in a
 * new tab, so a take or an edit is not navigated away from.
 */
test.describe('ESCSUITE-586: the apps\' help links to the docs', () => {
  test('CRAFT\'s Recording Tips link to the recording guide', async ({ page }) => {
    await page.goto('http://localhost:5174')
    await waitForAppReady(page, 'craft')

    await page.getByRole('button', { name: 'Help - Recording Tips' }).click()
    const help = page.getByRole('dialog', { name: 'Recording Tips' })
    await expect(help).toBeVisible()
    // The short tips are still there.
    await expect(help.getByRole('heading', { name: 'Choosing What to Record' })).toBeVisible()

    const link = help.getByRole('link', { name: 'Full guide: Recording with ESCAPECRAFT' })
    await expect(link).toHaveAttribute('href', '/docs/recording')
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  test('ARTIST\'s shortcut sheet links to the editing guide', async ({ page }) => {
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')

    await page.keyboard.press('Shift+Slash')
    const sheet = page.getByRole('dialog', { name: 'Keyboard Shortcuts' })
    await expect(sheet).toBeVisible()
    await expect(sheet.getByRole('heading', { name: 'Tools', level: 3 })).toBeVisible()

    const link = sheet.getByRole('link', { name: 'Full guide: Editing with ESCAPEARTIST' })
    await expect(link).toHaveAttribute('href', '/docs/editing')
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })
})
