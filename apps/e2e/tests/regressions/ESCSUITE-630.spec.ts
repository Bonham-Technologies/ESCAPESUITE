import { test, expect } from '@playwright/test'
import { mediaLibraryToggle } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-630: at 900px wide or less the media library could not be opened.
 *
 * The stylesheet shrank the library to a 40px strip below the 900px breakpoint
 * whatever its state, so the toggle said "Collapse media library sidebar" with
 * aria-expanded="true" over a library nobody could see, and the uploader and
 * "Try a sample project" had a 0x0 box. Half of a desktop screen (800px) had no
 * click path to any media. Below the breakpoint the library now starts shut and
 * its toggle opens it as an overlay. The full set of widths is covered in
 * tests/responsive/artist.spec.ts; this is the half-screen desktop case.
 */
test('at 800x800 the library toggle opens the library and its sample project', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 800 })
  await page.goto('http://localhost:5175')
  await waitForAppReady(page, 'artist')
  await expect(page.getByRole('button', { name: 'Export video' })).toBeInViewport()

  const toggle = mediaLibraryToggle(page)
  const offer = page.getByRole('button', { name: 'Try a sample project' })

  // Shut, and the toggle says so.
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(offer).not.toBeVisible()

  // Open: the uploader and the offer are on screen, and the toggle says so.
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByText('Drop media or click to browse')).toBeInViewport()
  await expect(offer).toBeInViewport()

  // The click path works end to end.
  await offer.click()
  await expect(page.getByText(/^3 clips · 3 tracks$/)).toBeVisible({ timeout: 60_000 })
})
