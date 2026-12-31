import { test, expect, type Page } from '@playwright/test'
import { mockScreenShareDenied } from '../../utils/error-mocks'
import { mockMediaDevices } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-737: a browser whose organisation turned recording off refuses the
 * share at once, with no picker. ESCAPECRAFT said "the picker was cancelled",
 * and a blocked camera or microphone was only a tooltip. The real policies are
 * exercised by the Nightly (`tests/cis/`); here the browser's answers are
 * stand-ins, so that every engine runs it on each pull request.
 */

const BLOCKED =
  "The browser blocked screen sharing without asking. Your organisation's browser settings may turn recording off — nothing was recorded."
const CANCELLED =
  'The screen was not shared (the picker was cancelled or screen sharing is blocked) — nothing was recorded.'

const GUIDE = '/docs/offline#on-a-cis-hardened-browser'

async function openCraft(page: Page): Promise<void> {
  await page.goto('http://localhost:5174')
  await waitForAppReady(page, 'craft')
  await expect(page.getByRole('button', { name: 'Screen', exact: true })).toBeEnabled({ timeout: 30_000 })
}

test('a share refused without a picker says the organisation may have turned recording off', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chrome and Edge have the policy; Firefox refuses at once after a cancelled picker too')
  await mockMediaDevices(page)
  await mockScreenShareDenied(page, { afterMs: 0 })
  await openCraft(page)
  await page.getByRole('button', { name: 'Start recording' }).click()

  await expect(page.getByText(BLOCKED)).toBeVisible({ timeout: 10_000 })
  const guide = page.getByRole('link', { name: 'Guide: On a CIS-hardened browser' })
  await expect(guide).toHaveAttribute('href', GUIDE)
  await expect(page.getByRole('button', { name: 'Start recording' })).toBeEnabled()

  // The notice wraps in a small window; the header has to hold all of it.
  await page.setViewportSize({ width: 1024, height: 768 })
  const header = (await page.locator('header').boundingBox())!
  for (const part of [page.getByText(BLOCKED), guide]) {
    const box = (await part.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(header.y)
    expect(box.y + box.height).toBeLessThanOrEqual(header.y + header.height)
  }
})

test('a picker that a person cancelled keeps its own notice', async ({ page }) => {
  await mockMediaDevices(page)
  await mockScreenShareDenied(page)
  await openCraft(page)
  await page.getByRole('button', { name: 'Start recording' }).click()

  await expect(page.getByText(CANCELLED)).toBeVisible({ timeout: 10_000 })
  await expect(page.getByRole('link', { name: 'Guide: On a CIS-hardened browser' })).toHaveCount(0)
})

test('a blocked camera and microphone are said on the page, not only in a tooltip', async ({ page }) => {
  await mockMediaDevices(page)
  await page.addInitScript(() => {
    navigator.permissions.query = async () => ({ state: 'denied' }) as PermissionStatus
  })
  await openCraft(page)

  await expect(page.getByText(/^The browser is blocking the camera and the microphone\./)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Guide: On a CIS-hardened browser' })).toHaveAttribute('href', GUIDE)
  for (const name of ['Webcam', 'Microphone']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeDisabled()
  }
})
