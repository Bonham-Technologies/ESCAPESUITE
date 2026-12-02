import { test, expect, type Page } from '@playwright/test'
import { seedTextClip, openExportDialog } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-537: below about 580 px wide, ESCAPEARTIST's header pushed the File
 * menu, Save and Export buttons past the right edge. The project-name field kept
 * its ~215 px intrinsic width and the header's parent hides overflow, so on a
 * phone the user could neither scroll to them nor tap them: no way to open,
 * save or export. At 360 px the "← ESCAPE Suite" link also wrapped onto three
 * lines and spilled out of the 48 px header.
 *
 * `toBeVisible()` passes for an element outside the viewport, which is how the
 * responsive spec missed it; these checks use `toBeInViewport()` and measure
 * the header itself.
 */

const ARTIST_URL = 'http://localhost:5175'

const headerButtons = (page: Page) => [
  page.getByRole('button', { name: 'File menu' }),
  page.getByRole('button', { name: 'Save project' }),
  page.getByRole('button', { name: 'Export video' }),
]

for (const width of [360, 393, 480]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`the header's File, Save and Export fit at ${width} px (${theme} theme)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 740 })
      await page.goto(`${ARTIST_URL}/?theme=${theme}`)
      await waitForAppReady(page, 'artist')

      for (const button of headerButtons(page)) {
        await expect(button).toBeInViewport({ ratio: 1 })
      }

      const header = page.locator('header').first()
      const overflow = await header.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }))
      expect(overflow.scroll).toBeLessThanOrEqual(overflow.client)

      // The back link stays inside the header, on one line, and keeps a name.
      const back = page.getByRole('link', { name: /ESCAPE Suite/ })
      await expect(back).toBeInViewport({ ratio: 1 })
      const headerBox = (await header.boundingBox())!
      const backBox = (await back.boundingBox())!
      expect(backBox.y).toBeGreaterThanOrEqual(headerBox.y)
      expect(backBox.y + backBox.height).toBeLessThanOrEqual(headerBox.y + headerBox.height)
      const lineHeight = await back.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || 0)
      if (lineHeight > 0) {
        const contentHeight = await back.evaluate((el) => {
          const style = getComputedStyle(el)
          return el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
        })
        expect(contentHeight).toBeLessThan(lineHeight * 1.5)
      }

      // The project name field is still there, and stays inside the header.
      const name = page.getByRole('textbox', { name: 'Project name' })
      await expect(name).toBeInViewport({ ratio: 1 })
    })
  }
}

test('File, Save and Export can be used at 360 px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')

  // File opens its menu, and Escape shuts it.
  const fileMenu = page.getByRole('button', { name: 'File menu' })
  await fileMenu.click()
  await expect(fileMenu).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(fileMenu).toHaveAttribute('aria-expanded', 'false')

  // Export opens the export dialog once there is something to export.
  await seedTextClip(page)
  await expect(page.getByRole('button', { name: 'Export video' })).toBeInViewport({ ratio: 1 })
  await openExportDialog(page)
})

test('the header is unchanged at 1280 px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')

  for (const button of headerButtons(page)) {
    await expect(button).toBeInViewport({ ratio: 1 })
  }
  // Wide screens keep the full back-link text and the 200 px name field.
  await expect(page.getByRole('link', { name: /ESCAPE Suite/ })).toHaveText('← ESCAPE Suite')
  const name = page.getByRole('textbox', { name: 'Project name' })
  expect((await name.boundingBox())!.width).toBeGreaterThanOrEqual(200)
})
