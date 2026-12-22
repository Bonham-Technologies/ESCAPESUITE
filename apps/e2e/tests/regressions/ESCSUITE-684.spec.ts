import { expect, test, type Page } from '@playwright/test'
import { ARTIST_URL } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'

interface PickerWindow {
  showSaveFilePicker(options: { suggestedName: string }): Promise<{ name: string; createWritable(): Promise<unknown> }>
  files?: Map<string, Blob>
  picks: string[]
  release?: () => void
  commits: number
}

async function readProject(page: Page, name: string) {
  const bytes = await page.evaluate(async (name) => {
    const { files } = window as unknown as PickerWindow
    const file = files
      ? files.get(name)!
      : await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile()
    return [...new Uint8Array(await file.arrayBuffer())]
  }, name)
  // These text-only projects contain the v2 header, then the JSON index and no media.
  const { project } = JSON.parse(Buffer.from(bytes).subarray(16).toString())
  return { bytes, name: project.name }
}

test('ESCSUITE-684: a late save cannot redirect the next project to the old file', async ({ page, browserName }) => {
  // A stand-in picker over disposable origin-private files. Pause the first
  // real stream write, then observe commits independently of UI notices.
  await page.addInitScript((useMemory) => {
    const w = window as unknown as PickerWindow
    // Playwright WebKit refuses origin-private file access in ephemeral
    // contexts. Give it the same write-then-commit semantics in memory.
    if (useMemory) w.files = new Map()
    w.picks = []
    w.commits = 0
    w.showSaveFilePicker = async ({ suggestedName }) => {
      w.picks.push(suggestedName)
      const dir = useMemory ? null : await navigator.storage.getDirectory()
      const handle = await dir?.getFileHandle(suggestedName, { create: true })
      return {
        name: suggestedName,
        async createWritable() {
          const stream = await handle?.createWritable()
          let pending: Blob
          return {
            async write(data: Blob) {
              if (!w.commits) await new Promise<void>((resolve) => { w.release = resolve })
              if (stream) await stream.write(data)
              else pending = data
            },
            async close() {
              if (stream) await stream.close()
              else w.files!.set(suggestedName, pending)
              w.commits++
            },
            async abort() { await stream?.abort() },
          }
        },
      }
    }
  }, browserName === 'webkit')
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  const title = page.getByRole('textbox', { name: 'Project name' })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const commits = () => page.evaluate(() => (window as unknown as PickerWindow).commits)

  await title.fill('A')
  await button('Add Text').click()
  await button('Save project').click()
  await page.waitForFunction(() => !!(window as unknown as PickerWindow).release)
  await button('File menu').click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: /Open Project/ }).click()
  await (await chooser).setFiles({ name: 'pending.veditor', mimeType: 'application/octet-stream', buffer: Buffer.alloc(0) })
  await expect(page.getByTestId('project-load-save')).toBeDisabled()
  await page.getByTestId('project-load-cancel').click()

  await button('File menu').click()
  await page.getByRole('menuitem', { name: 'New Project' }).click()
  await button('Start new project').click()
  await expect(title).toHaveValue('Untitled Project')
  await title.fill('B')
  await button('Add Text').click()

  await page.evaluate(() => (window as unknown as PickerWindow).release!())
  await expect.poll(commits).toBe(1)
  const original = await readProject(page, 'A.veditor')
  expect(original.name).toBe('A')
  // The editor treats a non-empty timeline as unsaved work.
  await button('File menu').click()
  await page.getByRole('menuitem', { name: 'New Project' }).click()
  const warning = page.getByRole('alertdialog', { name: /Unsaved changes will be lost/ })
  await warning.getByRole('button', { name: 'Cancel' }).click()
  await expect(title).toHaveValue('B')
  await button('Save project').click()
  await expect.poll(commits).toBe(2)
  expect(await page.evaluate(() => (window as unknown as PickerWindow).picks)).toEqual(['A.veditor', 'B.veditor'])
  expect(await readProject(page, 'A.veditor')).toEqual(original)
  expect((await readProject(page, 'B.veditor')).name).toBe('B')
})

test('ESCSUITE-684: a disk failure after New still names the earlier file', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as PickerWindow
    w.showSaveFilePicker = async () => ({
      name: 'earlier.veditor',
      async createWritable() {
        return {
          async write() {
            await new Promise<void>(resolve => { w.release = resolve })
            throw new DOMException('Failed write', 'QuotaExceededError')
          },
          async close() {},
          async abort() {},
        }
      },
    })
  })
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  const title = page.getByRole('textbox', { name: 'Project name' })
  await title.fill('A')
  await page.getByRole('button', { name: 'Add Text', exact: true }).click()
  await page.getByRole('button', { name: 'Save project', exact: true }).click()
  await page.waitForFunction(() => !!(window as unknown as PickerWindow).release)
  await page.getByRole('button', { name: 'File menu' }).click()
  await page.getByRole('menuitem', { name: 'New Project' }).click()
  await page.getByRole('button', { name: 'Start new project' }).click()
  await expect(title).toHaveValue('Untitled Project')
  await title.fill('B')
  await page.evaluate(() => (window as unknown as PickerWindow).release!())
  await expect(page.getByText(/"A".*earlier\.veditor.*disk is full/).first()).toBeVisible()
  await expect(title).toHaveValue('B')
  await expect(page.getByRole('button', { name: 'Save project', exact: true })).toBeEnabled()
})
