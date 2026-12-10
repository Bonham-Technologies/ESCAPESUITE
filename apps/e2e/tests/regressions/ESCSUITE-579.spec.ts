import { test, expect, type Page } from '@playwright/test'
import { recordATake } from '../../utils/craft'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-579: ESCAPECRAFT copies each finished take into the folder chosen
 * under "Save recordings to a folder" (ESCSUITE-530) without making the save
 * wait for it. Before, only a failure said anything: nothing said the file had
 * landed, and closing the tab during a long write lost the copy with no
 * warning. Now the setting's status line says "Saving to folder…" while the
 * copy runs, and the page asks before it unloads; then "Saved to" the folder.
 *
 * As in ESCSUITE-530's spec, a stand-in picker answers a folder in the
 * origin-private file system (headless Chromium has no picker of its own, and
 * the e2e configs turn the API off). Here the take's writes also wait on a
 * gate the test opens, so the copy is still running when the test looks.
 *
 * The unload prompt is read off a dispatched `beforeunload` event (whether the
 * page cancels it) rather than a real close, which would end the test's page.
 */

const CRAFT_URL = 'http://localhost:5174'
const FOLDER = 'picked-folder'

type GateWindow = { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle>; __openFolderWrites: () => void }

/** The stand-in picker, with the take's writes held until `__openFolderWrites()`. */
async function installSlowFolderPicker(page: Page): Promise<void> {
  await page.addInitScript((folderName: string) => {
    const w = window as unknown as GateWindow
    w.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory()
      return root.getDirectoryHandle(folderName, { create: true })
    }
    const proto = FileSystemHandle.prototype as unknown as {
      queryPermission: () => Promise<PermissionState>
      requestPermission: () => Promise<PermissionState>
    }
    proto.queryPermission = async () => 'granted'
    proto.requestPermission = async () => 'granted'
    let open!: () => void
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    w.__openFolderWrites = () => open()
    // The take's files only: CRAFT's own crash-safe copy is written from a
    // worker this script never reaches, and is not named like a take.
    const createWritable = FileSystemFileHandle.prototype.createWritable
    FileSystemFileHandle.prototype.createWritable = async function (this: FileSystemFileHandle, options) {
      const stream = await createWritable.call(this, options)
      if (this.name.startsWith('recording_')) {
        const write = stream.write.bind(stream)
        stream.write = async (data) => {
          await gate
          return write(data)
        }
      }
      return stream
    }
  }, FOLDER)
}

/** Whether closing the tab now would ask first. */
function leavingAsks(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  })
}

test.describe('ESCSUITE-579: the folder copy says when it is running and when it has landed', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium is the browser with the File System Access API')

  test('"Saving to folder…" and an unload prompt while the copy runs, then "Saved to" the folder', async ({ page }) => {
    test.setTimeout(90_000)
    await installSlowFolderPicker(page)
    await mockSyntheticMedia(page)
    await grantMediaPermissions(page)
    // Vercel Analytics' dev debug script: served empty, so a CDN hiccup is not a failure here.
    await page.route('https://va.vercel-scripts.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }),
    )
    await page.goto(CRAFT_URL)
    await waitForAppReady(page, 'craft')

    const setting = page.getByRole('region', { name: 'Save recordings to a folder' })
    await setting.getByRole('checkbox', { name: 'Save recordings to a folder' }).click()
    await expect(page.getByText(`Saving each recording to “${FOLDER}”.`)).toBeVisible()
    const status = setting.getByRole('status')
    await expect(status).toHaveAttribute('aria-live', 'polite')
    expect(await leavingAsks(page)).toBe(false)

    await recordATake(page)

    // The take is in the library while its copy is still held at the write.
    await expect(status).toHaveText('Saving to folder…')
    expect(await leavingAsks(page)).toBe(true)

    await page.evaluate(() => (window as unknown as GateWindow).__openFolderWrites())

    await expect(status).toHaveText(`Saved to “${FOLDER}”.`, { timeout: 15_000 })
    expect(await leavingAsks(page)).toBe(false)
    // No failure notice: the copy landed.
    await expect(page.getByText(/not copied to the folder/)).toHaveCount(0)
  })
})
