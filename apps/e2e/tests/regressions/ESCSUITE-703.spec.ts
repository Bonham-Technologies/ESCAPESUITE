import { test, expect, type Page } from '@playwright/test'
import { mockSyntheticMedia, grantMediaPermissions } from '../../utils/media-mocks'
import { recordATake, startAndWaitForRecording } from '../../utils/craft'
import { keptTakes, syncAccessHandlesAvailable, TAKES_DIRECTORY } from '../../utils/craftTakes'
import { waitForAppReady } from '../../utils/ready'

/**
 * ESCSUITE-703: while a recording runs, CRAFT keeps a copy of it on the device,
 * and deletes that copy once the recording is saved. The free space was
 * measured before the delete had finished, and never again, so on a nearly
 * full device Record stayed disabled with room to spare.
 *
 * The init script makes the delete wait for the test, and answers the storage
 * estimate from what is really on disk: too little room while a copy is there,
 * enough once it is gone.
 */
const NO_SPACE = /Not enough storage space left/

async function openCraft(page: Page): Promise<void> {
  await page.addInitScript((takesDirectory) => {
    const MB = 1024 * 1024
    const held: Array<() => void> = []
    const control = {
      // What is free with no copy on disk, for the test to lower.
      freeMB: 500,
      holdDeletes: true,
      waiting: () => held.length,
      letDeletesGo: () => {
        control.holdDeletes = false
        held.splice(0).forEach((go) => go())
      },
    }
    Object.assign(window, { __space: control })

    const remove = FileSystemDirectoryHandle.prototype.removeEntry
    FileSystemDirectoryHandle.prototype.removeEntry = async function (name, options) {
      if (this.name === takesDirectory && control.holdDeletes) {
        await new Promise<void>((resolve) => held.push(resolve))
      }
      return remove.call(this, name, options)
    }

    navigator.storage.estimate = async () => {
      const root = await navigator.storage.getDirectory()
      const copies: string[] = []
      try {
        const dir = await root.getDirectoryHandle(takesDirectory)
        for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) copies.push(name)
      } catch {
        // No recording has been kept yet.
      }
      const quota = 2000 * MB
      return { quota, usage: quota - (copies.length > 0 ? 10 : control.freeMB) * MB }
    }
  }, TAKES_DIRECTORY)
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  await page.goto('http://localhost:5174')
  await waitForAppReady(page, 'craft')
}

type Control = { freeMB: number; waiting: () => number; letDeletesGo: () => void }

/** The delete has been asked for and is waiting. Let it finish. */
async function finishTheDelete(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __space: Control }).__space.waiting()))
    .toBe(1)
  expect(await keptTakes(page)).toHaveLength(1)
  await page.evaluate(() => (window as unknown as { __space: Control }).__space.letDeletesGo())
  await expect.poll(() => keptTakes(page)).toHaveLength(0)
}

const record = (page: Page) => page.getByRole('button', { name: 'Start recording' })

test.describe('the free space after a recording is cleaned up', () => {
  test.skip(
    ({ browserName }) => browserName === 'webkit',
    "Playwright's Linux WebKit has no MediaRecorder, and cannot store the last take's Blob in IndexedDB"
  )

  test.beforeEach(async ({ page }) => {
    await openCraft(page)
    test.skip(!(await syncAccessHandlesAvailable(page)), 'This browser keeps no copy of a recording')
  })

  test('Record works again once the saved recording’s copy is deleted', async ({ page }) => {
    await recordATake(page)
    await finishTheDelete(page)

    await expect(page.getByText(NO_SPACE)).toHaveCount(0)
    await expect(record(page)).toBeEnabled()
    await startAndWaitForRecording(page)
  })

  test('Record is still refused when deleting the copy leaves too little room', async ({ page }) => {
    await page.evaluate(() => {
      ;(window as unknown as { __space: Control }).__space.freeMB = 20
    })
    await recordATake(page)
    await finishTheDelete(page)

    await expect(page.getByText(NO_SPACE).first()).toBeVisible()
    await expect(record(page)).toBeDisabled()
  })
})
