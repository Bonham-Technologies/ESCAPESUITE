import { expect, test } from '@playwright/test'
import { seedTextClip } from '../../utils/artist'
import {
  markPage,
  openCraftWithTake,
  openEditorButton,
  openEditorFrom,
  openTakeButton,
  stillMarked,
  TAKE_NAME,
} from '../../utils/editorWindow'

/**
 * ESCSUITE-700, on the single origin that ships: ESCAPECRAFT brings the editor
 * it opened back as it was left, and hands it a take instead of reloading it.
 * The dev-server half, where the apps are two origins, is
 * `tests/regressions/ESCSUITE-700.spec.ts`.
 */

const CRAFT_URL = 'http://localhost:5190/craft/'

for (const [when, waitMs] of [
  ['before the autosave', 0],
  ['after the autosave', 3_000],
] as const) {
  test(`an open editor keeps its work and takes a recording in, ${when}`, async ({ page: craft, context }) => {
    await openCraftWithTake(craft, CRAFT_URL)
    const editor = await openEditorFrom(context, craft)
    await seedTextClip(editor)
    await markPage(editor)
    await editor.waitForTimeout(waitMs)

    await openEditorButton(craft).click()
    await editor.waitForTimeout(1_000)
    expect(await stillMarked(editor)).toBe(true)
    await expect(editor.getByText(/^1 clip · 1 track$/)).toBeVisible()

    await openTakeButton(craft).click()
    await expect(editor.getByText(/^2 clips · 2 tracks$/)).toBeVisible({ timeout: 15_000 })
    await expect(editor.locator('[data-clip-id]').filter({ hasText: TAKE_NAME })).toHaveCount(1)

    // Sent again, it is not added twice, and the editor says why.
    await openTakeButton(craft).click()
    await expect(editor.getByText(`"${TAKE_NAME}" is already in your media library`)).toBeVisible()
    await expect(editor.getByText(/^2 clips · 2 tracks$/)).toBeVisible()

    expect(await stillMarked(editor)).toBe(true)
    expect(context.pages()).toHaveLength(2)
  })
}

test('ESCAPECRAFT still finds its editor after a reload of its own', async ({ page: craft, context }) => {
  await openCraftWithTake(craft, CRAFT_URL)
  const editor = await openEditorFrom(context, craft)
  await seedTextClip(editor)
  await markPage(editor)

  await craft.reload()
  await openEditorButton(craft).click()
  await editor.waitForTimeout(1_000)

  expect(await stillMarked(editor)).toBe(true)
  expect(context.pages()).toHaveLength(2)
})
