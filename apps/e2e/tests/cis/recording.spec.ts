import { test, expect, type Page } from '@playwright/test'
import { recordATake } from '../../utils/craft'
import { RUN, openCaptureBrowser, report } from '../../utils/cis'
import { waitForAppReady } from '../../utils/ready'
import { PLACES, policiesInForce } from '../../utils/stig'
import { CAPTURE_POLICIES, cisPolicy } from '../../scripts/cis-policy.mjs'

/**
 * ESCSUITE-737: what ESCAPECRAFT shows and records in a browser whose
 * organisation turned capture off, and in one that lets the suite's addresses
 * through. Nothing in the page is replaced: the screen is the machine's own, and
 * the camera and microphone are Chromium's test devices.
 */

const BLOCKED =
  "The browser blocked screen sharing without asking. Your organisation's browser settings may turn recording off — nothing was recorded."

test('chrome://policy shows the three capture settings as this run set them', async ({ browserName }, testInfo) => {
  expect(browserName).toBe('chromium')
  const context = await openCaptureBrowser(testInfo.outputPath('profile'))
  const inForce = await policiesInForce(await context.newPage())
  await context.close()
  const names = Object.entries(CAPTURE_POLICIES).flat()
  const seen = Object.fromEntries(names.filter((name) => inForce[name]).map((name) => [name, inForce[name]]))
  const expected = RUN === 'control' ? {} : cisPolicy(RUN === 'allowlist')
  expect(seen).toEqual(
    Object.fromEntries(
      Object.entries(expected).map(([name, value]) => [
        name,
        { value: Array.isArray(value) ? JSON.stringify(value) : String(value), status: 'OK' },
      ])
    )
  )
})

/** What the browser itself answers, for the log and the guide. */
const browserAnswers = (page: Page) =>
  page.evaluate(async () => {
    const state = async (name: string) => (await navigator.permissions.query({ name: name as PermissionName })).state
    return { camera: await state('camera'), microphone: await state('microphone') }
  })

for (const [place, urls] of Object.entries(PLACES)) {
  test(`screen, camera and microphone: ${place}`, async ({ browserName }, testInfo) => {
    expect(browserName).toBe('chromium')
    test.setTimeout(120_000)
    const context = await openCaptureBrowser(testInfo.outputPath('profile'))
    const page = await context.newPage()
    await page.goto(urls.craft)
    await waitForAppReady(page, 'craft')
    const source = (name: string) => page.getByRole('button', { name, exact: true })
    await expect(source('Screen')).toBeEnabled({ timeout: 30_000 })
    const answers = await browserAnswers(page)

    if (RUN === 'policy') {
      expect(answers).toEqual({ camera: 'denied', microphone: 'denied' })
      await expect(source('Webcam')).toBeDisabled()
      await expect(source('Microphone')).toBeDisabled()
      const line = page.getByText(/^The browser is blocking the camera and the microphone\./)
      await expect(line).toBeVisible()

      await page.getByRole('button', { name: 'Start recording' }).click()
      await expect(page.getByText(BLOCKED)).toBeVisible()
      // Beside the notice and after the line: a link, or in the offline file the docs file's name.
      await expect(page.getByText(/Guide: On a CIS-hardened browser/)).toHaveCount(2)
      const links = page.getByRole('link', { name: 'Guide: On a CIS-hardened browser' })
      await expect(links).toHaveCount(urls.craft.startsWith('file:') ? 0 : 2)
      for (const link of await links.all()) await expect(link).toHaveAttribute('href', '/docs/offline#on-a-cis-hardened-browser')
      await expect(page.getByRole('button', { name: /^Play / })).toHaveCount(0)
      report('recording', { place, ...answers, notice: BLOCKED, sources: await line.textContent() })
    } else {
      // The screen and the microphone are on by default.
      await expect(source('Microphone')).toHaveAttribute('aria-pressed', 'true')
      await source('Webcam').click()
      await expect(source('Webcam')).toHaveAttribute('aria-pressed', 'true')
      await recordATake(page)
      // A source that could not be opened is named in a notice; there is none.
      await expect(page.getByText(/could not be opened|browser is blocking/)).toHaveCount(0)
      report('recording', { place, ...answers, recorded: true })
    }
    await context.close()
  })
}
