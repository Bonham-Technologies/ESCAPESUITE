import { expect, test, type Page } from '@playwright/test'
import { addToTimeline, editorReady, importMedia, recordHomePageClip } from './clipToEdit'
import { makeHowtoVideo } from './recordHowto'

/**
 * ESCAPEARTIST's export how-to video (ESCSUITE-644): the Export button, the
 * Export Video dialog and its File size choice, about fifteen seconds. It stops
 * at Export WebM…, which would open the browser's own save dialog: that is not
 * in a recording of a tab, so a caption says it. File size is a native select,
 * whose list is not in one either, so a caption names its choices and nothing
 * is chosen. The call-outs, highlights, zooms and captions are
 * `artist-export-a-video/project.json`; the plan and the controls they point at
 * are `artist-export-a-video/callouts.json`. Run with `xvfb-run -a pnpm howto`.
 */
test('ESCAPEARTIST: export a video', async ({ context }) => {
  const exportButton = (demo: Page) => demo.getByRole('button', { name: 'Export video', exact: true })
  const dialog = (demo: Page) => demo.getByRole('dialog', { name: 'Export Video' })
  const advanced = (demo: Page) => dialog(demo).getByRole('button', { name: 'Advanced options', exact: true })
  const fileSize = (demo: Page) => dialog(demo).getByRole('combobox', { name: 'File size', exact: true })

  let file = ''
  const outcome = await makeHowtoVideo(context, {
    id: 'artist-export-a-video',
    before: async (ctx, outDir) => {
      file = await recordHomePageClip(ctx, outDir)
    },
    // The clip goes on the timeline before the take starts, in the same tab.
    ready: async (demo) => {
      await editorReady(demo)
      await importMedia(demo, file)
      await addToTimeline(demo).click({ timeout: 30_000 })
      await expect(demo.locator('[data-clip-id]')).toHaveCount(1)
      await expect(exportButton(demo)).toBeEnabled()
    },
    actions: {
      'point-export': (demo) => exportButton(demo).hover(),
      'open-dialog': async (demo) => {
        await exportButton(demo).click()
        await expect(dialog(demo)).toBeVisible()
      },
      'point-advanced': (demo) => advanced(demo).hover(),
      'open-advanced': async (demo) => {
        await advanced(demo).click()
        await expect(fileSize(demo)).toBeAttached()
        // Long enough to see it open, then down to the end of the dialog.
        await demo.waitForTimeout(400)
        for (let i = 0; i < 12; i++) {
          await demo.mouse.wheel(0, 40)
          await demo.waitForTimeout(30)
        }
        await expect(fileSize(demo)).toBeInViewport({ ratio: 1 })
      },
      'point-size': (demo) => fileSize(demo).hover(),
      'point-save': (demo) => dialog(demo).getByRole('button', { name: 'Export WebM…', exact: true }).hover(),
    },
  })
  test.info().annotations.push({ type: 'video', description: outcome.outputLocation })
})
