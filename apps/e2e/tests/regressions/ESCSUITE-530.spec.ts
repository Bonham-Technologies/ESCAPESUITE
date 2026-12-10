import { statSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { recordATake, startAndWaitForRecording } from '../../utils/craft'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-530: ESCAPECRAFT saves every finished take into a folder the user
 * chooses, as ordinary files, where the browser has `showDirectoryPicker`
 * (Chromium-based browsers; not Firefox or Safari). Before, a take lived only in the browser's storage
 * for the site until someone clicked Download.
 *
 * Headless Chromium has no dialog to show, and every e2e config launches it
 * without the local file pickers (`utils/filePickers.ts`), so the API is
 * missing there, as in Firefox and Safari. These cases put a stand-in picker
 * back, as ESCSUITE-470's spec does for the save picker: it answers a folder
 * in the origin-private file system, which has the same `getFileHandle` and
 * `createWritable` a picked folder has, and the files are read back from
 * there. The stand-in also answers the permission calls from a localStorage
 * flag, so a case can reload into a lapsed permission (Chromium's own answer
 * after a reload can be "prompt"), and can make a write fail as a full disk
 * does.
 *
 * The last case runs without the stand-in and holds the behaviour of every
 * browser without the API: no setting, and a take saved as before.
 */

const CRAFT_URL = 'http://localhost:5174'
const FOLDER = 'picked-folder'
const SETTING = 'Save recordings to a folder'

/** The stand-in picker and permission calls (see the file comment). */
async function installFolderPicker(page: Page): Promise<void> {
  await page.addInitScript((folderName: string) => {
    const w = window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle>; __picks: number }
    w.__picks = 0
    w.showDirectoryPicker = async () => {
      w.__picks += 1
      const root = await navigator.storage.getDirectory()
      return root.getDirectoryHandle(folderName, { create: true })
    }
    const proto = FileSystemHandle.prototype as unknown as {
      queryPermission: () => Promise<PermissionState>
      requestPermission: () => Promise<PermissionState>
    }
    proto.queryPermission = async () => (localStorage.getItem('__folderPermission') as PermissionState | null) ?? 'granted'
    proto.requestPermission = async () => {
      localStorage.setItem('__folderPermission', 'granted')
      return 'granted'
    }
    // A full disk, for the take's files only (CRAFT keeps its own crash-safe
    // copy in this file system too, from a worker this script never reaches).
    const createWritable = FileSystemFileHandle.prototype.createWritable
    FileSystemFileHandle.prototype.createWritable = async function (this: FileSystemFileHandle, options) {
      const stream = await createWritable.call(this, options)
      if (localStorage.getItem('__failFolderWrites') && this.name.startsWith('recording_')) {
        stream.write = async () => {
          throw new DOMException('The disk is full.', 'QuotaExceededError')
        }
      }
      return stream
    }
  }, FOLDER)
}

/** Name to size of every file in the picked folder. */
async function folderFiles(page: Page): Promise<Record<string, number>> {
  return page.evaluate(async (folderName) => {
    type Entries = { entries(): AsyncIterable<[string, FileSystemHandle]> }
    const root = await navigator.storage.getDirectory()
    let dir: FileSystemDirectoryHandle
    try {
      dir = await root.getDirectoryHandle(folderName)
    } catch {
      return {}
    }
    const files: Record<string, number> = {}
    for await (const [name, handle] of (dir as unknown as Entries).entries()) {
      // A write in progress can list a swap file that is gone a moment later.
      if (handle.kind !== 'file' || name.endsWith('.crswap')) continue
      try {
        files[name] = (await (handle as FileSystemFileHandle).getFile()).size
      } catch {
        // Gone between listing and reading: polled again.
      }
    }
    return files
  }, FOLDER)
}

/** Download every library row's WebM and answer each file's name and size. */
async function downloadEveryRow(page: Page): Promise<Record<string, number>> {
  const buttons = page.getByRole('button', { name: /^Download (?!.* as (MP4|M4A audio)$)/ })
  const files: Record<string, number> = {}
  for (let i = 0; i < (await buttons.count()); i++) {
    const downloadPromise = page.waitForEvent('download')
    await buttons.nth(i).click()
    const download = await downloadPromise
    files[download.suggestedFilename()] = statSync(await download.path()).size
  }
  return files
}

async function openCraft(page: Page): Promise<void> {
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  // Vercel Analytics' dev debug script: served empty, so a CDN hiccup is not a failure here.
  await page.route('https://va.vercel-scripts.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }),
  )
  await page.goto(CRAFT_URL)
  await waitForAppReady(page, 'craft')
}

async function chooseTheFolder(page: Page): Promise<void> {
  const setting = page.getByRole('checkbox', { name: SETTING })
  await expect(setting).not.toBeChecked()
  // A click, not check(): the box ticks once the picker has answered.
  await setting.click()
  await expect(setting).toBeChecked()
  expect(await page.evaluate(() => (window as unknown as { __picks: number }).__picks)).toBe(1)
  await expect(page.getByText(`Saving each recording to “${FOLDER}”.`)).toBeVisible()
}

test.describe('ESCSUITE-530: saving takes to a chosen folder', () => {
  test.describe('with a directory picker', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium is the browser with the File System Access API')

    test.beforeEach(async ({ page }) => {
      await installFolderPicker(page)
    })

    test('writes a take under the name Download uses, and remembers the folder across a reload', async ({ page }) => {
      test.setTimeout(90_000)
      await openCraft(page)
      await chooseTheFolder(page)

      await recordATake(page)

      // The folder holds what each row's own Download gives: the same names, the same sizes.
      const downloaded = await downloadEveryRow(page)
      expect(Object.keys(downloaded)).toHaveLength(1)
      await expect.poll(() => folderFiles(page), { timeout: 15_000 }).toEqual(downloaded)

      await page.reload()
      await waitForAppReady(page, 'craft')
      await expect(page.getByRole('checkbox', { name: SETTING })).toBeChecked()
      await expect(page.getByText(`Saving each recording to “${FOLDER}”.`)).toBeVisible()
    })

    // ESCSUITE-577: a take's marks reach the folder too, as a text file
    // beside it; the case above holds that a take without marks gets none.
    test('writes a take\'s marks beside it as a text file', async ({ page }) => {
      test.setTimeout(90_000)
      await openCraft(page)
      await chooseTheFolder(page)

      await startAndWaitForRecording(page)
      // The take's length before the mark, not a settle.
      await page.waitForTimeout(1200)
      await page.getByRole('button', { name: 'Mark this moment' }).click()
      await expect(page.getByRole('button', { name: 'Mark this moment' })).toContainText('1')
      await page.waitForTimeout(800)
      await page.getByRole('button', { name: 'Stop recording' }).click()
      await expect(page.getByRole('button', { name: /^Play / })).toBeVisible({ timeout: 30_000 })

      const [media] = Object.keys(await downloadEveryRow(page))
      const marksName = media.replace(/\.webm$/, '_marks.txt')
      await expect.poll(async () => Object.keys(await folderFiles(page)).sort(), { timeout: 15_000 }).toEqual(
        [media, marksName].sort(),
      )
      const text = await page.evaluate(
        async ({ folderName, name }) => {
          const root = await navigator.storage.getDirectory()
          const dir = await root.getDirectoryHandle(folderName)
          return (await (await dir.getFileHandle(name)).getFile()).text()
        },
        { folderName: FOLDER, name: marksName },
      )
      expect(text).toMatch(/^0:0[1-9] Mark 1\n$/)
    })

    test('writes every part of a separate-tracks take', async ({ page }) => {
      test.setTimeout(120_000)
      await openCraft(page)
      await chooseTheFolder(page)

      const sourceButton = (label: string) => page.getByRole('button', { name: label, exact: true })
      await expect(sourceButton('Screen')).toBeEnabled({ timeout: 30_000 })
      const webcam = sourceButton('Webcam')
      await expect(webcam).toBeEnabled({ timeout: 30_000 })
      await webcam.click()
      await expect(webcam).toHaveAttribute('aria-pressed', 'true')
      const separateTracks = page.getByRole('button', { name: 'Record webcam as a separate track' })
      await expect(separateTracks).toBeEnabled({ timeout: 30_000 })
      await separateTracks.click()
      await expect(separateTracks).toHaveAttribute('aria-pressed', 'true')
      await expect(sourceButton('Microphone')).toHaveAttribute('aria-pressed', 'true')

      await page.getByRole('button', { name: 'Start recording' }).click()
      await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
      await page.waitForTimeout(2000)
      await page.getByRole('button', { name: 'Stop recording' }).click()
      // Screen, webcam and microphone: three rows, three files.
      await expect(page.getByRole('button', { name: /^Play / })).toHaveCount(3, { timeout: 30_000 })

      const downloaded = await downloadEveryRow(page)
      expect(Object.keys(downloaded)).toHaveLength(3)
      await expect.poll(() => folderFiles(page), { timeout: 15_000 }).toEqual(downloaded)
      expect(Object.keys(downloaded).some((name) => name.endsWith('_webcam.webm'))).toBe(true)
      expect(Object.keys(downloaded).some((name) => name.endsWith('_microphone.webm'))).toBe(true)
    })

    test('a lapsed permission keeps the take in the library, says why, and can be given back', async ({ page }) => {
      test.setTimeout(90_000)
      await openCraft(page)
      await chooseTheFolder(page)

      // Reload into a permission the browser wants asked again.
      await page.evaluate(() => localStorage.setItem('__folderPermission', 'prompt'))
      await page.reload()
      await waitForAppReady(page, 'craft')
      await expect(page.getByText(`Not saving to “${FOLDER}” until you allow it again.`)).toBeVisible()

      await recordATake(page)

      await expect(
        page.getByText(
          `Saved in your library, but not copied to the folder “${FOLDER}”: permission to write there has lapsed. Press “Allow again” under “${SETTING}” to give it back.`,
        ),
      ).toBeVisible({ timeout: 15_000 })
      await expect(page.getByRole('button', { name: /^Play / })).toHaveCount(1)
      expect(await folderFiles(page)).toEqual({})

      await page.getByRole('button', { name: 'Allow again' }).click()
      await expect(page.getByText(`Saving each recording to “${FOLDER}”.`)).toBeVisible()
    })

    test('a failed write keeps the take in the library and says why', async ({ page }) => {
      test.setTimeout(90_000)
      await openCraft(page)
      await chooseTheFolder(page)
      await page.evaluate(() => localStorage.setItem('__failFolderWrites', '1'))

      await recordATake(page)

      await expect(
        page.getByText(`Saved in your library, but not copied to the folder “${FOLDER}”: the disk is full.`),
      ).toBeVisible({ timeout: 15_000 })
      await expect(page.getByRole('button', { name: /^Play / })).toHaveCount(1)
      // The aborted write left nothing behind, not even an empty file.
      expect(await folderFiles(page)).toEqual({})
    })
  })

  test('without a directory picker there is no setting, and a take saves as before', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'The take helper needs headless camera permission, which only Chromium grants')
    test.setTimeout(90_000)
    await openCraft(page)
    expect(await page.evaluate(() => 'showDirectoryPicker' in window)).toBe(false)
    await expect(page.getByRole('checkbox', { name: SETTING })).toHaveCount(0)

    await recordATake(page)

    await expect(page.getByRole('checkbox', { name: SETTING })).toHaveCount(0)
    await expect(page.getByText(/not copied to the folder/)).toHaveCount(0)
    expect(Object.keys(await downloadEveryRow(page))).toHaveLength(1)
  })
})
