import { test, expect, type Page } from '@playwright/test'
import { measureTabStops, expectFocusVisible } from '../../utils/focusIndicator'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { recordATake } from '../../utils/craft'
import {
  ARTIST_URL,
  importMediaAndAddToTimeline,
  keyframePanel,
  openExportAdvancedOptions,
  openExportDialog,
  seedTextClip,
} from '../../utils/artist'
import { timelineClips } from '../../utils/timeline'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-676: keyboard focus can be seen on every control Tab reaches, in both
 * themes (WCAG 2.4.7). No test looked, and ARTIST's project name, its selects and
 * its number fields showed focus only as a 1 px change of border colour, and its
 * teal buttons as the browser's white ring lying on the teal. CRAFT's webcam size
 * slider showed nothing.
 *
 * `utils/focusIndicator.ts` measures pixels, not styles. Each case first checks a
 * few of the stops it must have reached, so a walk that ends early can't pass.
 */
test.skip(
  ({ browserName }) => browserName !== 'chromium',
  'measured in Chromium only: Tab skips links in WebKit, and Firefox draws rings of its own'
)

async function open(page: Page, url: string, app: 'plan' | 'craft' | 'artist', theme: 'dark' | 'light') {
  await page.goto(`${url}/?theme=${theme}`)
  await waitForAppReady(page, app)
  // applyTheme sets data-theme for light and removes it for dark.
  if (theme === 'light') await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  else await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/)
  await page.evaluate(() => document.fonts.ready)
}

/** Walks the page, or `within`, and checks it went through `through` (how each name starts) and saw the focus everywhere. */
async function checkStops(page: Page, where: string, through: string[], within?: Parameters<typeof measureTabStops>[1]) {
  const stops = await measureTabStops(page, within)
  const names = stops.map(({ name }) => name)
  for (const name of through) {
    expect(names.some((reached) => reached.startsWith(name)), `${where}: Tab reaches ${name}, among ${names.join(', ')}`).toBe(true)
  }
  expectFocusVisible(stops, where)
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`every Tab stop shows the focus (${theme} theme)`, () => {
    test('the hub', async ({ page }) => {
      await open(page, 'http://localhost:5173', 'plan', theme)
      await checkStops(page, 'the hub', ['a "Skip to main content"', 'button "Light mode"', 'a "Download ESCAPEARTIST"', 'a "Privacy Policy"'])
    })

    test('ESCAPECRAFT, before and after a recording', async ({ page }) => {
      test.setTimeout(90_000)
      await mockSyntheticMedia(page)
      await grantMediaPermissions(page)
      await open(page, 'http://localhost:5174', 'craft', theme)
      await expect(page.getByRole('button', { name: 'Start recording' })).toBeEnabled()
      await checkStops(page, 'ESCAPECRAFT', ['textarea "Speaker notes"', 'button "Start recording"', 'switch "Single-key shortcuts"'])
      await page.getByRole('button', { name: 'Help - Recording Tips' }).click()
      const help = page.getByRole('dialog', { name: 'Recording Tips' })
      await checkStops(page, "ESCAPECRAFT's help", ['button "Close help"', 'div "Choosing What to Record'], help)
      await help.getByRole('button', { name: 'Close help' }).click()
      const webcam = page.getByRole('button', { name: 'Webcam', exact: true })
      await webcam.click()
      await checkStops(page, 'ESCAPECRAFT with the webcam on', ['range input "Webcam overlay size"'])
      await webcam.click()
      await recordATake(page)
      await checkStops(page, 'ESCAPECRAFT with a recording', ['button "Play Recording', 'button "Delete Recording', 'button "Start recording"'])
    })

    test('ESCAPEARTIST with a video clip', async ({ page }) => {
      test.setTimeout(90_000)
      await open(page, ARTIST_URL, 'artist', theme)
      await importMediaAndAddToTimeline(page)
      await timelineClips(page).first().click()
      await checkStops(page, 'ESCAPEARTIST with a video clip', [
        'text input "Project name"',
        'button "Remove media"',
        'button "Play (Space)"',
        'select "Voice-over microphone"',
        'group "Timeline ruler"',
        'listbox "Clips on the timeline"',
      ])
    })

    test('ESCAPEARTIST with a text clip, and its keyframe editor', async ({ page }) => {
      test.setTimeout(90_000)
      await open(page, ARTIST_URL, 'artist', theme)
      await seedTextClip(page)
      await checkStops(page, 'ESCAPEARTIST with a text clip', ['select "Text alignment"', 'listbox "Clips on the timeline"'])
      await page.getByRole('button', { name: 'Open Keyframe Editor' }).click()
      await checkStops(page, 'the keyframe editor', ['button "Close keyframe panel"', 'button "Play clip preview"', 'button "Position X"'], keyframePanel(page))
    })

    test("ESCAPEARTIST's export dialog and shortcuts sheet", async ({ page }) => {
      test.setTimeout(90_000)
      await open(page, ARTIST_URL, 'artist', theme)
      await seedTextClip(page)
      await openExportDialog(page)
      await openExportAdvancedOptions(page)
      const dialog = page.getByRole('dialog', { name: 'Export Video' })
      await checkStops(page, 'the export dialog', ['select "Quality"', 'select "File size"', 'button "Cancel"'], dialog)
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await page.getByRole('button', { name: 'Shortcuts' }).click()
      await checkStops(page, 'the shortcuts sheet', ['button "Close (Escape)"', 'switch "Single-key shortcuts"', 'a "Check for yourself"'], page.getByRole('dialog'))
    })
  })
}
