import { expect, test } from '@playwright/test'
import { ARTIST_URL, seedTextClip } from '../../utils/artist'
import {
  markPage,
  openCraftWithTake,
  openEditorButton,
  openEditorFrom,
  openTakeButton,
  serveOnOneOrigin,
  stillMarked,
  TAKE_NAME,
} from '../../utils/editorWindow'

/**
 * ESCSUITE-700: "Open Editor" and "Open in Editor" in ESCAPECRAFT navigated the
 * editor window that was already open, and the work in it was gone.
 *
 * The open editor is now brought back as it was left, and takes a recording in
 * beside the work that is there. `tests/production/open-editor-keeps-work.spec.ts`
 * runs the same against the combined build.
 */

const CRAFT_URL = 'http://localhost:5174'

test.describe('ESCSUITE-700: an open editor keeps its work', () => {
  test.skip(
    ({ browserName }) => browserName === 'webkit',
    'WebKit cannot store Blobs in IndexedDB under Playwright, so the take cannot be seeded'
  )

  let suite: Awaited<ReturnType<typeof serveOnOneOrigin>>
  test.beforeEach(async () => {
    suite = await serveOnOneOrigin(CRAFT_URL, ARTIST_URL)
  })
  test.afterEach(() => suite.close())

  // The editor saves for recovery two seconds after an edit.
  for (const [when, waitMs] of [
    ['before the autosave', 0],
    ['after the autosave', 3_000],
  ] as const) {
    test(`Open Editor goes back to it, ${when}`, async ({ page: craft, context }) => {
      await openCraftWithTake(craft, suite.url)
      const editor = await openEditorFrom(context, craft)
      await seedTextClip(editor)
      await markPage(editor)
      await editor.waitForTimeout(waitMs)

      await openEditorButton(craft).click()
      // Nothing is meant to happen, so give a navigation the time to show.
      await editor.waitForTimeout(1_000)

      expect(await stillMarked(editor)).toBe(true)
      await expect(editor.getByText(/^1 clip · 1 track$/)).toBeVisible()
      expect(context.pages()).toHaveLength(2)
    })

    test(`Open in Editor adds the take to it, ${when}`, async ({ page: craft, context }) => {
      await openCraftWithTake(craft, suite.url)
      const editor = await openEditorFrom(context, craft)
      await seedTextClip(editor)
      await markPage(editor)
      await editor.waitForTimeout(waitMs)

      await openTakeButton(craft).click()

      await expect(editor.getByText(/^2 clips · 2 tracks$/)).toBeVisible({ timeout: 15_000 })
      await expect(editor.locator('[data-clip-id]').filter({ hasText: TAKE_NAME })).toHaveCount(1)
      expect(await stillMarked(editor)).toBe(true)
      expect(context.pages()).toHaveLength(2)
    })
  }

  test('a double click on Open in Editor opens one editor', async ({ page: craft, context }) => {
    await openCraftWithTake(craft, suite.url)

    const opened = context.waitForEvent('page')
    await openTakeButton(craft).dblclick()
    const editor = await opened

    await expect(editor.getByText(/^1 clip · 1 track$/)).toBeVisible({ timeout: 15_000 })
    expect(context.pages()).toHaveLength(2)
  })

  test('a take sent while the editor asks about an earlier session opens in a second editor', async ({
    page: craft,
    context,
  }) => {
    await openCraftWithTake(craft, suite.url)
    const first = await openEditorFrom(context, craft)
    await seedTextClip(first)
    await first.waitForTimeout(3_000)
    await first.close()

    const editor = await openEditorFrom(context, craft)
    const question = editor.getByRole('heading', { name: 'Resume Previous Session?' })
    await expect(question).toBeVisible()
    await markPage(editor)

    const opened = context.waitForEvent('page')
    await openTakeButton(craft).click()
    const second = await opened

    await expect(second).toHaveURL(/\/artist\/\?loadVideo=e2e-700-take$/)
    expect(await stillMarked(editor)).toBe(true)
    await expect(question).toBeVisible()
  })
})
