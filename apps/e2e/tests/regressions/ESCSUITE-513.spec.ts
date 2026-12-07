import { test, expect } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-513: the claims on the hub's Known limitations page were spread
 * over the README, SECURITY.md, docs/VERIFY.md and the test files, with no one
 * page mapping each claim to the control that enforces it and the test that
 * holds it. docs/THREAT-MODEL.md is that page, and /limitations links to it.
 *
 * Reads the link's href only; the page behind it is never opened.
 */

const LIMITATIONS_URL = 'http://localhost:5173/limitations'
const THREAT_MODEL_URL = 'https://github.com/Bonham-Technologies/ESCAPESUITE/blob/main/docs/THREAT-MODEL.md'

test('the Known limitations page links to the threat model', async ({ page }) => {
  await page.goto(LIMITATIONS_URL)
  await waitForAppReady(page, 'plan')

  const link = page.getByRole('main').getByRole('link', { name: 'threat model' })
  await expect(link).toHaveAttribute('href', THREAT_MODEL_URL)
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
})
