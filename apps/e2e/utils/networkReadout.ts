import { expect, type Locator, type Page } from '@playwright/test'

/**
 * The network readout in ESCAPECRAFT's Recording Tips and ESCAPEARTIST's
 * keyboard shortcuts sheet (ESCSUITE-529): the page's own count of its network
 * requests (`packages/shared/src/components/NetworkReadout.tsx`).
 */

/** Open the app's help sheet and answer it. */
export async function openNetworkReadout(page: Page, app: 'craft' | 'artist'): Promise<Locator> {
  if (app === 'craft') {
    await page.getByRole('button', { name: /help - recording tips/i }).click()
    const dialog = page.getByRole('dialog', { name: 'Recording Tips' })
    await expect(dialog).toBeVisible()
    return dialog
  }
  // The toolbar's Shortcuts button rather than `?`, which a focused text field
  // (a selected text clip's inspector) keeps for itself.
  await page.getByRole('button', { name: 'Shortcuts', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Keyboard Shortcuts' })
  await expect(dialog).toBeVisible()
  return dialog
}

/** The readout's headline, the `<summary>` that opens the list by site. */
export function requestSummary(dialog: Locator): Locator {
  return dialog.locator('summary', { hasText: /^This session: / })
}

/** The number in "This session: N requests…". */
export async function requestCount(dialog: Locator): Promise<number> {
  const text = await requestSummary(dialog).innerText()
  const match = /^This session: (\d+) requests?/.exec(text)
  if (!match) throw new Error(`Unexpected readout: ${text}`)
  return Number(match[1])
}

/** Open the list by site (a native `<details>`, opened from the keyboard) and answer it. */
export async function openSiteList(dialog: Locator): Promise<Locator> {
  const summary = requestSummary(dialog)
  await summary.focus()
  await summary.press('Enter')
  const list = dialog.getByRole('list', { name: 'Requests by site' })
  await expect(list).toBeVisible()
  return list
}
