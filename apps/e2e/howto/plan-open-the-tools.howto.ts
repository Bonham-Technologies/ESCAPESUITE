import { expect, test, type Page } from '@playwright/test'
import { makeHowtoVideo } from './recordHowto'

/**
 * ESCAPEPLAN's how-to video (ESCSUITE-642): finding and opening the tools from
 * the home page, about twenty seconds. The call-outs, highlights, zooms and
 * captions are `plan-open-the-tools/project.json`; the plan and the controls
 * they point at are `plan-open-the-tools/callouts.json`. Run with
 * `xvfb-run -a pnpm howto`.
 */
test('ESCAPEPLAN: open the tools', async ({ context }) => {
  const startRecording = (demo: Page) => demo.getByRole('button', { name: 'Start recording', exact: true })
  const openTheEditor = (demo: Page) => demo.getByRole('button', { name: 'Open the editor', exact: true })
  // CRAFT's own link. The browser's Back button is not in a recording of a tab.
  const backToSuite = (demo: Page) => demo.getByRole('link', { name: '← ESCAPE Suite', exact: true })

  // The home page is pre-rendered, so its buttons show before they work.
  // `ESCAPE_THEME` is set by the layout's mount effect, which runs after every
  // effect inside it, the page's own title included (lib/seo.ts).
  const homeReady = async (demo: Page) => {
    await expect(openTheEditor(demo)).toBeVisible({ timeout: 30_000 })
    await demo.waitForFunction(() => 'ESCAPE_THEME' in window)
    await demo.evaluate(() => document.fonts.ready)
  }
  const appOpen = (demo: Page, name: string) =>
    expect(demo.getByRole('heading', { level: 1, name, exact: true })).toBeVisible({ timeout: 30_000 })

  const outcome = await makeHowtoVideo(context, {
    id: 'plan-open-the-tools',
    ready: homeReady,
    actions: {
      'point-record': (demo) => startRecording(demo).hover(),
      'open-craft': async (demo) => {
        await startRecording(demo).click()
        await appOpen(demo, 'ESCAPECRAFT')
      },
      'point-home': (demo) => backToSuite(demo).hover(),
      'go-home': async (demo) => {
        await backToSuite(demo).click()
        await homeReady(demo)
      },
      'point-editor': (demo) => openTheEditor(demo).hover(),
      'open-artist': async (demo) => {
        await openTheEditor(demo).click()
        await appOpen(demo, 'ESCAPEARTIST')
      },
    },
  })
  test.info().annotations.push({ type: 'video', description: outcome.outputLocation })
})
