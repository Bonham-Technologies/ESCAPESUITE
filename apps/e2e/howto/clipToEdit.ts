import { expect, type BrowserContext, type Page } from '@playwright/test'
import { homeReady } from './homePage'
import { recordClip } from './recordHowto'

/**
 * What ESCAPEARTIST's how-to videos edit on camera (ESCSUITE-644): eight
 * seconds of the ESCAPE Suite home page, a real CRAFT take made earlier in the
 * same run and cut to exactly that length by the headless kit (`recordClip`).
 */
export const recordHomePageClip = (context: BrowserContext, outDir: string): Promise<string> =>
  recordClip(context, outDir, {
    name: 'my-recording',
    path: '/',
    ready: homeReady,
    length: 8,
    size: { width: 1920, height: 1080 },
  })

/** The + button of the Media Library's one file. */
export const addToTimeline = (demo: Page) => demo.getByRole('button', { name: 'Add to timeline', exact: true })

/** The editor, open and empty, with no session to resume. */
export async function editorReady(demo: Page): Promise<void> {
  await expect(demo.getByRole('button', { name: 'Add Text', exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(demo.getByText('No media uploaded yet')).toBeVisible()
  await expect(demo.getByRole('dialog')).toHaveCount(0)
  await demo.evaluate(() => document.fonts.ready)
}

/** Gives a file to the page's own file input, as picking it in the browser's file dialog does. */
export const importMedia = (demo: Page, file: string) => demo.getByLabel('Add media files', { exact: true }).setInputFiles(file)
