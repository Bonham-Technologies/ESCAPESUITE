import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { startAndWaitForRecording } from '../../utils/craft'
import { grantMediaPermissions, mockSyntheticMedia } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'

test.use({ timezoneId: 'America/Denver' })

const stem = 'recording_2026-11-01_01-25-12'
const markedAt = Date.parse('2026-11-01T07:25:12.341Z')
const plainAt = Date.parse('2026-11-01T08:25:12.845Z')

async function openCraft(page: Page) {
  await mockSyntheticMedia(page)
  await grantMediaPermissions(page)
  await page.route('https://va.vercel-scripts.com/**', route => route.fulfill({ body: '' }))
  await page.goto('http://localhost:5174')
  await waitForAppReady(page, 'craft')
}

async function stopAt(page: Page, time: number) {
  // Playwright's clock is shared across tabs. Pin the save timestamp only in this page.
  await page.evaluate(now => { Date.now = () => now }, time)
  await page.getByRole('button', { name: 'Stop recording' }).click()
  await expect(page.getByText('Saved to “Takes”.')).toBeVisible({ timeout: 30_000 })
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download (?!.* as (MP4|M4A audio)$)/ }).first().click()
  const file = await downloaded
  expect(file.suggestedFilename()).toBe(`${stem}.webm`)
  return createHash('sha256').update(readFileSync(await file.path())).digest('hex')
}

test('ESCSUITE-686: two tabs saving in the repeated hour keep both takes and the right marks', async ({
  page, context, browserName,
}) => {
  test.skip(browserName !== 'chromium', 'The directory picker is Chromium-only')
  test.setTimeout(120_000)
  // Only the native dialog is replaced. The persisted handle, writes and reads use OPFS.
  await context.addInitScript(() => {
    Object.assign(window, {
      showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Takes', { create: true }),
    })
  })
  await openCraft(page)
  await page.getByRole('checkbox', { name: 'Save recordings to a folder' }).click()
  await expect(page.getByText('Saving each recording to “Takes”.')).toBeVisible()
  const other = await context.newPage()
  await openCraft(other)
  await expect(other.getByText('Saving each recording to “Takes”.')).toBeVisible()
  await Promise.all([startAndWaitForRecording(page), startAndWaitForRecording(other)])
  await page.waitForTimeout(1200) // Record frames on both sides of the mark.
  await page.getByRole('button', { name: 'Mark this moment' }).click()
  await page.waitForTimeout(800)
  const [marked, plain] = await Promise.all([
    stopAt(page, markedAt),
    stopAt(other, plainAt),
  ])
  expect(marked).not.toBe(plain)
  const saved = await page.evaluate(() => new Promise<{ recordedAt: number; marks: number }[]>((resolve, reject) => {
    const open = indexedDB.open('video-editor-db')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const rows = open.result.transaction('videos').objectStore('videos').getAll()
      open.result.close()
      rows.onerror = () => reject(rows.error)
      rows.onsuccess = () => resolve(rows.result.map(({ metadata }) => ({
        recordedAt: metadata.recordedAt,
        marks: metadata.marks?.length ?? 0,
      })))
    }
  }))
  expect(saved.sort((a, b) => a.recordedAt - b.recordedAt)).toEqual([
    { recordedAt: markedAt, marks: 1 },
    { recordedAt: plainAt, marks: 0 },
  ])
  const files = await page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('Takes')
    const files: Record<string, string> = {}
    type Entries = { values(): AsyncIterable<FileSystemFileHandle> }
    for await (const handle of (folder as unknown as Entries).values()) {
      const file = await handle.getFile()
      if (file.name.endsWith('.txt')) files[file.name] = await file.text()
      else {
        const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
        files[file.name] = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
      }
    }
    return files
  })
  expect([files[`${stem}.webm`], files[`${stem}-2.webm`]].sort()).toEqual([marked, plain].sort())
  const markedStem = files[`${stem}.webm`] === marked ? stem : `${stem}-2`
  expect(files[`${markedStem}_marks.txt`]).toMatch(/^0:\d\d Mark 1\n$/)
  expect(Object.keys(files)).toHaveLength(3)
})
