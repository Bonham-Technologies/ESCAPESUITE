import { expect, test } from '@playwright/test'
import { ARTIST_URL, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { reopenProject, saveProject } from '../../utils/timeline'

for (const keys of ['io', 'oi']) {
  test(`setting ${keys} without moving the playhead saves a readable project`, async ({ page, browser }) => {
    await page.goto(ARTIST_URL)
    await waitForAppReady(page, 'artist')
    await seedTextClip(page)
    await page.keyboard.press('m')
    for (const key of keys) await page.keyboard.press(key)
    const bytes = await saveProject(page)

    // Check the emitted v2 index too. A tolerant new reader could hide a
    // broken download that a previous release would still refuse.
    const index = JSON.parse(bytes.toString('utf8', 16, 16 + bytes.readUInt32LE(12)))
    expect(index.editor.markers).toHaveLength(1)
    expect(index.editor.inPoint).toBe(keys === 'oi' ? 0 : null)
    expect(index.editor.outPoint).toBe(keys === 'io' ? 0 : null)

    const reopened = await reopenProject(browser, bytes)
    try {
      await expect(reopened.page.getByText(/^1 clip · 1 track$/)).toBeVisible()
    } finally {
      await reopened.context.close()
    }
  })
}
