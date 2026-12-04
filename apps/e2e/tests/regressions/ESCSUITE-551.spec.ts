import { test, expect } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-551: the hub footer's "Support & sponsorship" link pointed at
 * `https://bonham.tech/#sponsors`, but bonham.tech dropped its Sponsors section,
 * so the link landed on the top of that site's home page. It now opens the
 * GitHub Sponsors page (the same one `.github/FUNDING.yml` names).
 *
 * Reads the link's href only; the page behind it is never opened.
 */

const PLAN_URL = 'http://localhost:5173'

test('the footer\'s "Support & sponsorship" link opens GitHub Sponsors', async ({ page }) => {
  const external: string[] = []
  page.on('request', (request) => {
    const host = new URL(request.url()).hostname
    if (host === 'github.com' || host.endsWith('.github.com')) external.push(request.url())
  })

  await page.goto(PLAN_URL)
  await waitForAppReady(page, 'plan')

  const link = page.locator('footer').getByRole('link', { name: 'Support & sponsorship' })
  await expect(link).toHaveAttribute('href', 'https://github.com/sponsors/Bonham-Technologies')
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')

  expect(external).toEqual([])
})
