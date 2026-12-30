import { expect, test, type Page } from '@playwright/test'
import { ARTIST_URL, seedTextClip } from '../../utils/artist'
import { waitForAppReady } from '../../utils/ready'
import { saveProject } from '../../utils/timeline'

// ESCSUITE-718: once "Discard & Load" was accepted, the editor behind the loading
// overlay still took shortcuts. Ctrl+D made a second clip in the outgoing project, and
// the finished load then threw it away.

interface Picker {
  /** Lets the picked file's first header read go on. */
  resume?: () => void
}

/** Open `bytes` through a synthetic picker whose first header read waits for `resume`. */
async function openHeldProject(page: Page, bytes: Buffer) {
  await page.evaluate((data) => {
    const picker = window as unknown as Picker
    const file = new File([new Uint8Array(data)], 'incoming.veditor')
    const slice = file.slice.bind(file)
    let held = false
    file.slice = (...args) => {
      const header = slice(...args)
      if (held) return header
      held = true
      const read = header.arrayBuffer.bind(header)
      header.arrayBuffer = async () => {
        await new Promise<void>((resolve) => { picker.resume = resolve })
        return read()
      }
      return header
    }
    Object.assign(window, {
      showOpenFilePicker: async () => [{ name: file.name, getFile: async () => file }],
    })
  }, [...bytes])
  await page.keyboard.press('Control+o')
}

const resume = (page: Page) => page.evaluate(() => (window as unknown as Picker).resume!())

/** Every edit a keyboard can reach from the overlay; none may touch the outgoing project. */
async function pressEditingKeys(page: Page) {
  const loading = page.getByRole('dialog', { name: 'Loading project...' })
  await expect(loading).toBeVisible()
  await page.keyboard.press('Control+d')
  await expect(page.getByText(/^1 clip ·/)).toBeVisible()
  await page.keyboard.press('Delete')
  await expect(page.getByText(/^1 clip ·/)).toBeVisible()
  // Nor can Tab reach a button behind the overlay, for Enter to press it.
  await page.keyboard.press('Tab')
  await expect(loading).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(loading).toBeVisible()
  await expect(page.getByText(/^1 clip ·/)).toBeVisible()
}

async function duplicateWorksAgain(page: Page) {
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await expect(page.getByText(/^2 clips ·/)).toBeVisible()
  await page.keyboard.press('Control+d')
  await expect(page.getByText(/^3 clips ·/)).toBeVisible()
}

async function startWithOneClip(page: Page) {
  await page.goto(`${ARTIST_URL}/?suppressRestore=1`)
  await waitForAppReady(page, 'artist')
  await seedTextClip(page)
}

test('no key edits the project while its replacement loads', async ({ page }) => {
  await startWithOneClip(page)
  const title = page.getByRole('textbox', { name: 'Project name' })
  await title.fill('Incoming')
  const bytes = await saveProject(page)
  await title.fill('Outgoing')
  await title.blur()

  await openHeldProject(page, bytes)
  await page.getByTestId('project-load-discard').click()
  await page.waitForFunction(() => !!(window as unknown as Picker).resume)
  await pressEditingKeys(page)

  await resume(page)
  await expect(title).toHaveValue('Incoming')
  await expect(page.getByText('Project loaded successfully')).toBeVisible()
  await expect(page.getByText(/^1 clip ·/)).toBeVisible()
  // Opening a project selects nothing.
  await page.locator('[data-clip-id]').click()
  await duplicateWorksAgain(page)
})

test('a load that fails leaves the project as it was, and editable', async ({ page }) => {
  await startWithOneClip(page)
  await openHeldProject(page, Buffer.from('not a project'))
  await page.getByTestId('project-load-discard').click()
  await page.waitForFunction(() => !!(window as unknown as Picker).resume)
  await pressEditingKeys(page)

  await resume(page)
  await expect(page.getByText(/Failed to load project/)).toBeVisible()
  await expect(page.getByText(/^1 clip ·/)).toBeVisible()
  await duplicateWorksAgain(page)
})

test('cancelling the question starts no load and leaves the editor usable', async ({ page }) => {
  await startWithOneClip(page)
  await openHeldProject(page, Buffer.from('not a project'))
  await page.getByTestId('project-load-cancel').click()
  await expect(page.getByTestId('project-load-dialog')).toBeHidden()
  await duplicateWorksAgain(page)
  expect(await page.evaluate(() => (window as unknown as Picker).resume)).toBeUndefined()
})
