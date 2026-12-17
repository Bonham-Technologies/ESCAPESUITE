import { expect, test } from '@playwright/test'
import { makeHowtoVideo } from './recordHowto'

/**
 * The proof how-to video (ESCSUITE-596): ESCAPEARTIST's Add Text, about eleven
 * seconds. The call-outs, highlight, zoom and captions are
 * `artist-add-text/project.json`; the plan and the controls they point at are
 * `artist-add-text/callouts.json`. Run with `xvfb-run -a pnpm howto`.
 */
test('ESCAPEARTIST: add text to a video', async ({ context }) => {
  const addText = (demo: import('@playwright/test').Page) => demo.getByRole('button', { name: 'Add Text', exact: true })

  const outcome = await makeHowtoVideo(context, {
    id: 'artist-add-text',
    ready: async (demo) => {
      await expect(addText(demo)).toBeVisible({ timeout: 30_000 })
    },
    actions: {
      point: (demo) => addText(demo).hover(),
      'add-text': (demo) => addText(demo).click(),
      'type-text': async (demo) => {
        const box = demo.getByRole('textbox', { name: 'Text', exact: true })
        await box.click()
        await box.press('ControlOrMeta+a')
        await box.pressSequentially('Welcome to my video', { delay: 70 })
      },
    },
  })
  test.info().annotations.push({ type: 'video', description: outcome.outputLocation })
})
