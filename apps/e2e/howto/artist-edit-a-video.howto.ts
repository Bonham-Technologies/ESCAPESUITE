import { expect, test, type Page } from '@playwright/test'
import { addToTimeline, editorReady, importMedia, recordHomePageClip } from './clipToEdit'
import { makeHowtoVideo } from './recordHowto'

/**
 * ESCAPEARTIST's first how-to video (ESCSUITE-644): bring in a video, put it on
 * the timeline, trim it and add text, twenty-seven seconds. The call-outs,
 * highlights, zooms and captions are `artist-edit-a-video/project.json`; the
 * plan and the controls they point at are `artist-edit-a-video/callouts.json`.
 * Run with `xvfb-run -a pnpm howto`.
 */
test('ESCAPEARTIST: edit a video', async ({ context }) => {
  const addText = (demo: Page) => demo.getByRole('button', { name: 'Add Text', exact: true })
  const clip = (demo: Page) => demo.locator('[data-clip-id]')
  const clipEnd = (demo: Page) => demo.locator('[data-clip-id] > [class*="trimHandle"][style*="right"]')
  /** The middle of an element, in page pixels. */
  const middle = async (locator: ReturnType<typeof clip>) => {
    const box = (await locator.boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }

  let file = ''
  const outcome = await makeHowtoVideo(context, {
    id: 'artist-edit-a-video',
    before: async (ctx, outDir) => {
      file = await recordHomePageClip(ctx, outDir)
    },
    ready: editorReady,
    actions: {
      'point-library': (demo) => demo.getByRole('button', { name: 'Drop media or click to browse' }).hover(),
      'add-media': (demo) => importMedia(demo, file),
      'point-add': (demo) => addToTimeline(demo).hover(),
      'add-to-timeline': async (demo) => {
        await addToTimeline(demo).click()
        await expect(clip(demo)).toHaveCount(1)
      },
      'point-end': (demo) => clipEnd(demo).hover(),
      trim: async (demo) => {
        // A slow drag to the left, as a hand does it: three seconds off the end.
        // The hand drops just below the clip as it goes. A clip changes colour
        // under the pointer, and its end crosses a pointer level with it again
        // and again, which showed as a flicker.
        const from = await middle(clipEnd(demo))
        const { width: wide, y, height } = (await clip(demo).boundingBox())!
        const below = y + height + 16
        await demo.mouse.move(from.x, from.y)
        await demo.mouse.down()
        const moves = 20
        for (let i = 1; i <= moves; i++) {
          await demo.mouse.move(from.x - (150 * i) / moves, below)
          await demo.waitForTimeout(20)
        }
        await demo.mouse.up()
        expect((await clip(demo).boundingBox())!.width).toBeLessThan(wide - 100)
      },
      // Empty timeline under the clip: moves the playhead there and leaves nothing selected.
      'place-playhead': async (demo) => {
        const box = (await clip(demo).boundingBox())!
        await demo.mouse.click(box.x + 75, box.y + box.height + 60)
        await expect(addText(demo)).toBeVisible()
      },
      'point-text': (demo) => addText(demo).hover(),
      'add-text': (demo) => addText(demo).click(),
      'type-text': async (demo) => {
        const box = demo.getByRole('textbox', { name: 'Text', exact: true })
        await box.click()
        await box.press('ControlOrMeta+a')
        await box.pressSequentially('My first video', { delay: 90 })
      },
      'point-export': (demo) => demo.getByRole('button', { name: 'Export video', exact: true }).hover(),
    },
  })
  test.info().annotations.push({ type: 'video', description: outcome.outputLocation })
})
