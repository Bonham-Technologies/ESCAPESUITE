import { test, expect, type Locator, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline, openExportDialog, seedTextClip } from '../../utils/artist'
import { previewCanvas } from '../../utils/mediaHealth'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-662: what still showed the old blue after the tools took the hub's
 * teal (ESCSUITE-544). A ticked checkbox was the browser's own blue, the fit
 * button's hover border named a token that does not exist, and the frame drawn
 * round the selected clip in the preview was a hard-coded #2196F3.
 */
const CRAFT_URL = 'http://localhost:5174'

type Rgb = [number, number, number]

const ACCENT = { dark: 'rgb(108, 199, 201)', light: 'rgb(15, 107, 112)' } as const
/** The frame over the picture is one teal in both themes: the picture has no theme. */
const PREVIEW_FRAME: Rgb = [15, 107, 112]

async function open(page: Page, app: 'craft' | 'artist', theme: 'dark' | 'light') {
  // Vercel Analytics' dev script is a third-party host: never reached from a test.
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
  )
  await page.goto(`${app === 'craft' ? CRAFT_URL : ARTIST_URL}/?suppressRestore=1&theme=${theme}`)
  await waitForAppReady(page, app)
  await expect(page.locator('html')).toHaveCSS('color-scheme', theme)
}

/**
 * The contrast between a ticked box and its tick, as the browser drew them. The
 * browser picks the tick's colour itself, from the accent, and no style says
 * which it took. The fill is the commonest colour in the box; the tick is the
 * colour furthest from it inside the middle half, where no page shows.
 */
async function tickContrast(page: Page, checkbox: Locator): Promise<{ fill: Rgb; ratio: number }> {
  const png = (await checkbox.screenshot()).toString('base64')
  return page.evaluate(async (data) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(image, 0, 0)
    const [x, y] = [Math.round(image.width / 4), Math.round(image.height / 4)]
    const { data: px } = ctx.getImageData(x, y, image.width - 2 * x, image.height - 2 * y)

    const luminance = (rgb: number[]) =>
      rgb
        .map((c) => c / 255)
        .map((s) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
    const ratio = (a: number[], b: number[]) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p)
      return (hi + 0.05) / (lo + 0.05)
    }
    const counts = new Map<string, number>()
    for (let i = 0; i < px.length; i += 4) {
      const key = `${px[i]},${px[i + 1]},${px[i + 2]}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const colours = [...counts].sort((a, b) => b[1] - a[1]).map(([key]) => key.split(',').map(Number))
    const fill = colours[0] as [number, number, number]
    return { fill, ratio: Math.max(...colours.map((c) => ratio(c, fill))) }
  }, png)
}

const rgb = ([r, g, b]: Rgb) => `rgb(${r}, ${g}, ${b})`

for (const theme of ['dark', 'light'] as const) {
  test.describe(`ESCSUITE-662: the tools' last blue is teal (${theme} theme)`, () => {
    async function expectTealTick(page: Page, checkbox: Locator, browserName: string) {
      await checkbox.check()
      await expect(checkbox).toHaveCSS('accent-color', ACCENT[theme])
      if (browserName !== 'chromium') return // each browser draws its own box; measured in Chromium
      await page.mouse.move(0, 0)
      await expect.poll(async () => rgb((await tickContrast(page, checkbox)).fill)).toBe(ACCENT[theme])
      expect((await tickContrast(page, checkbox)).ratio, 'the tick on its box').toBeGreaterThanOrEqual(3)
    }

    test('a ticked checkbox in ESCAPECRAFT', async ({ page, browserName }) => {
      await open(page, 'craft', theme)
      await expectTealTick(
        page,
        page.getByRole('checkbox', { name: 'Record only a region of the screen' }),
        browserName
      )
    })

    test('a ticked checkbox in ESCAPEARTIST', async ({ page, browserName }) => {
      await open(page, 'artist', theme)
      await seedTextClip(page)
      await openExportDialog(page)
      await expectTealTick(page, page.getByRole('checkbox', { name: 'Player page' }), browserName)
    })

    test("the fit button's hover border and the selected clip's frame in ESCAPEARTIST", async ({ page }) => {
      await open(page, 'artist', theme)
      // Any picture will do, so the page's own screenshot is the image.
      await importMediaAndAddToTimeline(page, {
        name: 'picture.png',
        mimeType: 'image/png',
        buffer: await page.screenshot(),
      })

      await page.locator('[data-clip-id]').click()
      const fit = page.getByRole('button', { name: 'Fit to Canvas' })
      await fit.hover()
      await expect(fit).toHaveCSS('border-top-color', ACCENT[theme])

      // The clip fills the frame, so the selection's box runs along the canvas' edge.
      await expect
        .poll(() =>
          previewCanvas(page).evaluate((element) => {
            const canvas = element as HTMLCanvasElement
            const y = Math.round(canvas.height * 0.25)
            return [...canvas.getContext('2d')!.getImageData(0, y, 1, 1).data].slice(0, 3)
          })
        )
        .toEqual(PREVIEW_FRAME)
    })
  })
}
