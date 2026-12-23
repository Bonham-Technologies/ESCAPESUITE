import { test, expect } from '@playwright/test'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-664: the empty preview is black in both themes, but its prompt was
 * drawn in the theme's secondary text colour, which the light theme makes a
 * dark grey: "Click record to start capturing" was 2.79:1 on black.
 */
const CRAFT_URL = 'http://localhost:5174'

for (const theme of ['light', 'dark'] as const) {
  test(`ESCSUITE-664: the empty preview's prompt is readable (${theme} theme)`, async ({ page }) => {
    // Vercel Analytics' dev script is a third-party host: never reached from a test.
    await page.route('https://va.vercel-scripts.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: '' })
    )
    await page.goto(`${CRAFT_URL}/?theme=${theme}`)
    await waitForAppReady(page, 'craft')

    const prompt = page.getByText('Click record to start capturing')
    await expect(prompt).toBeVisible()

    // The colour as drawn: the element's own colour, thinned by every opacity
    // between it and the first opaque background behind it.
    const contrast = await prompt.evaluate((el) => {
      const rgba = (value: string) => (value.match(/[\d.]+/g) ?? []).map(Number)
      const luminance = (rgb: number[]) => {
        const [r, g, b] = rgb.map((c) => {
          const s = c / 255
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const onBackground = (start: Element) => {
        const [r, g, b, a = 1] = rgba(getComputedStyle(start).color)
        let alpha = a
        let node: Element | null = start
        while (node) {
          const style = getComputedStyle(node)
          const [br, bg, bb, ba = 1] = rgba(style.backgroundColor)
          if (ba === 1) {
            const drawn = [r, g, b].map((c, i) => c * alpha + [br, bg, bb][i] * (1 - alpha))
            const [hi, lo] = [luminance(drawn), luminance([br, bg, bb])].sort((x, y) => y - x)
            return { ratio: (hi + 0.05) / (lo + 0.05), background: [br, bg, bb] }
          }
          alpha *= Number(style.opacity)
          node = node.parentElement
        }
        throw new Error('no opaque background')
      }
      return { text: onBackground(el), icon: onBackground(el.parentElement!.querySelector('svg')!) }
    })

    expect(contrast.text.background).toEqual([0, 0, 0])
    expect(contrast.text.ratio).toBeGreaterThanOrEqual(4.5)
    expect(contrast.icon.ratio).toBeGreaterThanOrEqual(3)
  })
}
