import { expect, test, type Page } from '@playwright/test'
import { homeReady } from './homePage'
import { makeHowtoVideo, openBeside } from './recordHowto'

/**
 * ESCAPECRAFT's how-to video (ESCSUITE-643): choose the screen, start, mark a
 * moment, stop, and what to do with the recording, about twenty-seven seconds.
 * The demo is a second ESCAPECRAFT, really recording the ESCAPE Suite home page
 * in a third tab while the first one records it. Its share dialog is answered
 * by the config's one launch argument, so it never opens: a caption says what
 * it asks, and nothing stands in for it. The call-outs, highlights, zooms and
 * captions are `craft-record-your-screen/project.json`; the plan and the
 * controls they point at are `craft-record-your-screen/callouts.json`. Run with
 * `xvfb-run -a pnpm howto`.
 */
test('ESCAPECRAFT: record your screen', async ({ context }) => {
  const button = (demo: Page, name: string) => demo.getByRole('button', { name, exact: true })
  const start = (demo: Page) => button(demo, 'Start recording')
  const mark = (demo: Page) => button(demo, 'Mark this moment')
  const stop = (demo: Page) => button(demo, 'Stop recording')
  /** The recordings in the demo's own list: the library as it stood when the demo opened, and what the demo saved. */
  const recordings = (demo: Page) => demo.locator('[class*="recordingItem"]')

  let shown: Page | undefined
  const outcome = await makeHowtoVideo(context, {
    id: 'craft-record-your-screen',
    ready: async (demo) => {
      // Its sources have been checked, so the screen is known to be on.
      await expect(button(demo, 'Screen')).toBeEnabled({ timeout: 30_000 })
      await expect(button(demo, 'Screen')).toHaveAttribute('aria-pressed', 'true')
      await expect(demo.getByText('No recordings yet')).toBeVisible()
      await demo.evaluate(() => document.fonts.ready)
      // What the demo will record, opened now so that nothing covers the demo later.
      shown = await openBeside(context, demo, '/')
      await homeReady(shown)
    },
    actions: {
      'point-screen': (demo) => button(demo, 'Screen').hover(),
      'point-start': async (demo, capture) => {
        await start(demo).hover()
        await capture.handTitleTo(shown!, homeReady)
      },
      'press-start': async (demo, capture) => {
        await capture.checkOneTarget()
        await start(demo).click()
      },
      'point-mark': (demo) => mark(demo).hover({ timeout: 5_000 }),
      mark: async (demo) => {
        await mark(demo).click()
        await expect(demo.locator('[class*="markIndicator"]')).toBeVisible()
      },
      'point-stop': (demo) => stop(demo).hover(),
      // Done only once the demo has saved its own recording: from then on the
      // library holds it, and it cannot be taken for the one of the demo.
      stop: async (demo) => {
        await stop(demo).click()
        await expect(recordings(demo)).toHaveCount(1, { timeout: 30_000 })
      },
      'point-recording': (demo) => recordings(demo).locator('[class*="recordingInfo"]').hover(),
      'point-download': (demo) => demo.locator('button[title="Download WebM"]').hover(),
      'point-editor': (demo) => demo.locator('button[title="Open in Editor"]').hover(),
    },
  })
  test.info().annotations.push({ type: 'video', description: outcome.outputLocation })
})
