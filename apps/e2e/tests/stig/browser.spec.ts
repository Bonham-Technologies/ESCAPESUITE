import { test, expect, type Page } from '@playwright/test'
import { makeToneWav } from '../../utils/artist'
import { STIG_FINDINGS, UNDER_POLICY, openBrowser, policiesInForce } from '../../utils/stig'

/**
 * ESCSUITE-654: is the STIG in force in this browser, and what do its pop-up
 * and autoplay settings change? The control run asks the same without it.
 */

test('chrome://policy shows every applied STIG setting in force', async ({ browserName }, testInfo) => {
  expect(browserName).toBe('chromium')
  const context = await openBrowser(testInfo.outputPath('profile'))
  const inForce = await policiesInForce(await context.newPage())
  await context.close()

  if (!UNDER_POLICY) {
    // The setting the persistence spec measures must be off, or the control proves nothing.
    expect(inForce, 'the STIG is installed in the control run').not.toHaveProperty('DefaultCookiesSetting')
    return
  }
  const applied = STIG_FINDINGS.filter(({ state }) => state !== 'not-applied')
  const problems = applied.flatMap(({ finding, policy, value }) => {
    const shown = inForce[policy!]
    if (!shown) return [`${finding} ${policy} is not in force`]
    const expected = Array.isArray(value) ? JSON.stringify(value) : String(value)
    if (shown.value !== expected) return [`${finding} ${policy} is ${shown.value}, not ${expected}`]
    // "Deprecated" still applies; anything else (an unknown policy, a wrong type) does not.
    return ['OK', 'Deprecated'].includes(shown.status) ? [] : [`${finding} ${policy}: ${shown.status}`]
  })
  expect(problems).toEqual([])
})

/**
 * A page that tries to open a tab and to play a sound, first by itself and
 * then from a click. It acts from its own script: Playwright runs `evaluate`
 * as if a person had just clicked.
 */
async function openTryingPage(page: Page): Promise<void> {
  const sound = `data:audio/wav;base64,${makeToneWav(1).toString('base64')}`
  await page.route('https://localhost:5191/trying', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<button>Try</button><output id="alone"></output><output id="clicked"></output><script>
        const attempt = async (output) => {
          const popup = window.open('about:blank') ? 'pop-up opened' : 'pop-up blocked'
          const sound = await new Audio(${JSON.stringify(sound)}).play().then(() => 'sound played', (error) => error.name)
          document.getElementById(output).textContent = popup + ', ' + sound
        }
        attempt('alone')
        document.querySelector('button').onclick = () => attempt('clicked')
      </script>`,
    })
  )
  await page.goto('https://localhost:5191/trying')
}

// Chrome's own default already blocks both, so the two runs expect the same.
// What the STIG adds is that a person cannot allow a site to do either.
test('a pop-up and a sound are blocked until a click, and work from one', async ({ browserName }, testInfo) => {
  expect(browserName).toBe('chromium')
  const context = await openBrowser(testInfo.outputPath('profile'))
  const page = await context.newPage()
  await openTryingPage(page)
  await expect(page.locator('#alone')).toHaveText('pop-up blocked, NotAllowedError')
  await page.getByRole('button', { name: 'Try' }).click()
  await expect(page.locator('#clicked')).toHaveText('pop-up opened, sound played')
  await context.close()
})
