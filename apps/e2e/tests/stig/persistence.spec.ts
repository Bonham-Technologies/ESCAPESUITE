import { readFile } from 'node:fs/promises'
import { test, expect, type Page } from '@playwright/test'
import { seedTextClip } from '../../utils/artist'
import { recordATake } from '../../utils/craft'
import { grantMediaPermissions, mockSyntheticMedia } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'
import { ALLOWLISTED, PLACES, UNDER_POLICY, closeBrowser, openBrowser, report } from '../../utils/stig'
import { saveProject } from '../../utils/timeline'

/**
 * ESCSUITE-654: what is left after the browser closes and opens again.
 *
 * The STIG makes site data session-only (V-245539, DefaultCookiesSetting = 4).
 * Under it, the takes, the unsaved project and the settings are gone; in the
 * control run, on the same steps, they are all still there, so the loss is the
 * policy's doing. The files saved out of the browser first open again in both.
 *
 * With the suite's addresses in `CookiesAllowedForUrls` as well, everything is
 * there again, on the combined build and on the offline files (ESCSUITE-729).
 *
 * "Save recordings to a folder" is measured only as far as this: does
 * ESCAPECRAFT still remember the choice? Headless Chromium has no folder
 * dialog, so the folder is a stand-in in the browser's own storage, as in
 * `tests/regressions/ESCSUITE-530.spec.ts`. That says nothing about files in a
 * real folder on disk, nor about Chrome's own permission prompt. A page opened
 * from disk has no such storage, so there it is not measured.
 */

const FOLDER_SETTING = 'Save recordings to a folder'
const KEYS_SETTING = 'Single-key shortcuts'
const RESUME = 'Resume Previous Session?'
const survives = !UNDER_POLICY || ALLOWLISTED

async function installFolderPicker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }
    w.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('picked', { create: true })
    const proto = FileSystemHandle.prototype as unknown as Record<string, () => Promise<PermissionState>>
    proto.queryPermission = async () => 'granted'
    proto.requestPermission = async () => 'granted'
  })
}

async function openCraft(page: Page, url: string): Promise<void> {
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  await installFolderPicker(page)
  await page.goto(url)
  await waitForAppReady(page, 'craft')
}

/** Session slots ARTIST has saved: what its "Resume Previous Session?" prompt offers. */
function savedSessions(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const request = indexedDB.open('video-editor-db')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const keys = request.result.transaction('settings', 'readonly').objectStore('settings').getAllKeys()
          keys.onerror = () => reject(keys.error)
          keys.onsuccess = () => {
            request.result.close()
            resolve(keys.result.filter((key) => String(key).startsWith('session')).length)
          }
        }
      })
  )
}

for (const [place, urls] of Object.entries(PLACES)) {
  test(`takes, projects and settings after the browser closes: ${place}`, async ({ browserName }, testInfo) => {
    expect(browserName).toBe('chromium')
    test.setTimeout(240_000)
    const profile = testInfo.outputPath('profile')
    const folderMeasured = !urls.craft.startsWith('file:')

    let context = await openBrowser(profile)
    let craft = await context.newPage()
    await openCraft(craft, urls.craft)
    await recordATake(craft)
    // A setting kept in localStorage, on by default, in both places.
    await craft.getByRole('switch', { name: KEYS_SETTING }).click()
    await expect(craft.getByRole('switch', { name: KEYS_SETTING })).not.toBeChecked()
    if (folderMeasured) {
      const setting = craft.getByRole('checkbox', { name: FOLDER_SETTING })
      await setting.click()
      await expect(setting).toBeChecked()
    }
    const [download] = await Promise.all([
      craft.waitForEvent('download'),
      craft.getByRole('button', { name: /^Download (?!.* as )/ }).click(),
    ])
    const take = await readFile(await download.path())

    let artist = await context.newPage()
    await artist.goto(urls.artist)
    await waitForAppReady(artist, 'artist')
    await seedTextClip(artist)
    await expect(artist.getByText(/^1 clip · 1 track$/)).toBeVisible()
    await expect.poll(() => savedSessions(artist), { timeout: 15_000 }).toBeGreaterThan(0)
    const project = await saveProject(artist)

    // While the browser stays open, nothing is lost: not by a reload, nor by closing the tab.
    const stillThere = async () => {
      await expect(craft.getByRole('button', { name: /^Play / })).toHaveCount(1, { timeout: 15_000 })
      await expect(craft.getByRole('switch', { name: KEYS_SETTING })).not.toBeChecked()
      if (folderMeasured) await expect(craft.getByRole('checkbox', { name: FOLDER_SETTING })).toBeChecked()
      await expect(artist.getByRole('dialog', { name: RESUME })).toBeVisible({ timeout: 15_000 })
    }
    await craft.reload()
    await artist.reload()
    await stillThere()
    await craft.close()
    await artist.close()
    craft = await context.newPage()
    await openCraft(craft, urls.craft)
    artist = await context.newPage()
    await artist.goto(urls.artist)
    await waitForAppReady(artist, 'artist')
    await stillThere()
    await closeBrowser(context, profile)

    // Look at everything before judging any of it, so that a surprise is reported whole.
    context = await openBrowser(profile)
    craft = await context.newPage()
    await openCraft(craft, urls.craft)
    // The list can say "No recordings yet" for a moment while it loads, so give a take time to show.
    const play = craft.getByRole('button', { name: /^Play / })
    const kept: Record<string, boolean> = {
      take: await play.waitFor({ timeout: 10_000 }).then(() => true, () => false),
      setting: !(await craft.getByRole('switch', { name: KEYS_SETTING }).isChecked()),
    }
    if (folderMeasured) kept.folder = await craft.getByRole('checkbox', { name: FOLDER_SETTING }).isChecked()

    artist = await context.newPage()
    await artist.goto(urls.artist)
    await waitForAppReady(artist, 'artist')
    // The sample offer waits until the editor knows there is no session to resume (ESCSUITE-618).
    const resume = artist.getByRole('dialog', { name: RESUME })
    const sample = artist.getByRole('button', { name: 'Try a sample project' })
    const offered = () => sample.isEnabled({ timeout: 500 }).catch(() => false) // not found while the dialog is open
    await expect.poll(async () => (await resume.isVisible()) || (await offered()), { timeout: 15_000 }).toBe(true)
    kept.project = await resume.isVisible()
    if (!kept.take) await expect(craft.getByText('No recordings yet')).toBeVisible()
    report('after closing the browser', { place, kept })
    expect(kept).toEqual(Object.fromEntries(Object.keys(kept).map((what) => [what, survives])))

    if (survives) await artist.getByRole('button', { name: 'Start Fresh' }).click()
    else expect(await savedSessions(artist)).toBe(0)
    await expect(resume).toHaveCount(0)

    // The way round it: what was saved as a file opens again.
    await artist.locator('input[type="file"]').setInputFiles({ name: 'saved.veditor', mimeType: 'application/octet-stream', buffer: project })
    await expect(artist.getByText('Project loaded successfully')).toBeVisible({ timeout: 30_000 })
    await expect(artist.getByText(/^1 clip · 1 track$/)).toBeVisible()
    await artist.locator('input[type="file"]').setInputFiles({ name: 'take.webm', mimeType: 'video/webm', buffer: take })
    await artist.getByRole('button', { name: 'Add to timeline' }).click()
    await expect(artist.getByText(/^2 clips ·/)).toBeVisible({ timeout: 30_000 })
    await context.close()
  })
}
