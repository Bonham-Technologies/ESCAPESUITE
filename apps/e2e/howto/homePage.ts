import { expect, type Page } from '@playwright/test'

/**
 * Resolves once the ESCAPE Suite home page works, for a how-to video's `ready`.
 * It is pre-rendered, so its controls show before they all work. `ESCAPE_THEME` is
 * set by the layout's mount effect, which runs after every effect inside it,
 * the page's own title included (lib/seo.ts).
 */
export async function homeReady(page: Page): Promise<void> {
  await expect(page.getByRole('link', { name: 'Open the editor', exact: true })).toBeVisible({ timeout: 30_000 })
  await page.waitForFunction(() => 'ESCAPE_THEME' in window)
  await page.evaluate(() => document.fonts.ready)
}
