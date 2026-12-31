import { test, expect, type Page } from '@playwright/test'
import { ARTIST_URL, importMediaAndAddToTimeline, makeToneWav, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { saveProject } from '../../utils/timeline'

/**
 * ESCSUITE-696: a project saved without some of its media was announced as
 * complete. A download said "Project saved successfully" whatever it left out,
 * and Save & Load, by download or to a picked file, replaced the project
 * without a word. Now every save names what it left out, and Save & Load asks
 * again before it loads the other project.
 */

const LEFT_OUT = 'Project saved without the media for "tone.wav", which is no longer stored in this browser.'
const PROJECT_FILE = 'Current.veditor'

const question = (page: Page) => page.getByRole('dialog', { name: 'Load Project' })
const title = (page: Page) => page.getByRole('textbox', { name: 'Project name' })

async function openEditor(page: Page, name: string): Promise<void> {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await title(page).fill(name)
  await title(page).blur()
}

/** The bytes of a saved project called Other, holding one text clip. */
async function otherProject(page: Page): Promise<Buffer> {
  await openEditor(page, 'Other')
  await seedTextClip(page)
  return saveProject(page)
}

/** A project called Current with one clip, whose media another tab then deleted. */
async function openProjectWithoutItsMedia(page: Page): Promise<void> {
  await openEditor(page, 'Current')
  await importMediaAndAddToTimeline(page, { name: 'tone.wav', mimeType: 'audio/wav', buffer: makeToneWav(1) })
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('video-editor-db')
        request.onerror = () => reject(new Error('open failed'))
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('videos', 'readwrite')
          tx.objectStore('videos').clear()
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => reject(new Error('clear failed'))
        }
      })
  )
}

async function openOther(page: Page, buffer: Buffer): Promise<void> {
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: 'other.veditor', mimeType: 'application/octet-stream', buffer })
  await expect(question(page)).toBeVisible()
}

/** The dialog is still up, names the source, and offers no second save. */
async function expectAskedAgain(page: Page): Promise<void> {
  await expect(question(page).getByRole('alert')).toContainText('The saved copy is incomplete.', { timeout: 30_000 })
  await expect(question(page).getByRole('alert')).toContainText(LEFT_OUT)
  await expect(question(page).getByRole('button')).toHaveText(['Cancel', 'Load Anyway'])
  await expect(question(page).getByRole('button', { name: 'Cancel' })).toBeFocused()
}

/** Cancel, and the project that was open still is, clip and all. */
async function cancelAndExpectCurrent(page: Page): Promise<void> {
  await question(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(question(page)).toBeHidden()
  await expect(title(page)).toHaveValue('Current')
  await expect(page.getByText(/^1 clip ·/)).toBeVisible()
  // The dialog said it; no toast waited behind it.
  await expect(page.getByText(/^Project saved/)).toHaveCount(0)
}

test('a downloaded project names the media it left out', async ({ page }) => {
  test.setTimeout(90_000)
  await openProjectWithoutItsMedia(page)
  await saveProject(page)
  await expect(page.getByText(LEFT_OUT)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Project saved successfully')).toHaveCount(0)
})

test('Save & Load asks again when the download left media out, and Load Anyway saves no second copy', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const other = await otherProject(page)
  await openProjectWithoutItsMedia(page)
  let downloads = 0
  page.on('download', () => downloads++)

  await openOther(page, other)
  await page.getByTestId('project-load-save').click()
  await expectAskedAgain(page)
  await cancelAndExpectCurrent(page)

  await openOther(page, other)
  await page.getByTestId('project-load-save').click()
  await expectAskedAgain(page)
  await question(page).getByRole('button', { name: 'Load Anyway' }).click()
  await expect(title(page)).toHaveValue('Other', { timeout: 30_000 })
  await expect(question(page)).toBeHidden()
  expect(downloads).toBe(2)
})

test.describe('with a save picker', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', "showSaveFilePicker is Chromium's alone")

  test('Save & Load asks again after a picked file left media out, and a save over that file still refuses', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const other = await otherProject(page)
    await openProjectWithoutItsMedia(page)
    // ESCSUITE-497's stand-in: a file in the origin-private file system.
    await page.evaluate(() => {
      Object.assign(window, {
        showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) =>
          (await navigator.storage.getDirectory()).getFileHandle(suggestedName, { create: true }),
      })
    })
    const savedBytes = () =>
      page.evaluate(async (name) => {
        const file = await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile()
        return [...new Uint8Array(await file.arrayBuffer())]
      }, PROJECT_FILE)

    await openOther(page, other)
    await page.getByTestId('project-load-save').click()
    await expectAskedAgain(page)
    const saved = await savedBytes()
    expect(saved.length).toBeGreaterThan(0)
    await cancelAndExpectCurrent(page)

    // That file is the project's now, so this save goes over it, and refuses.
    await openOther(page, other)
    await page.getByTestId('project-load-save').click()
    await expect(question(page).getByRole('alert')).toContainText('The file was left as it was.', { timeout: 30_000 })
    expect(await savedBytes()).toEqual(saved)
    await cancelAndExpectCurrent(page)
  })
})
