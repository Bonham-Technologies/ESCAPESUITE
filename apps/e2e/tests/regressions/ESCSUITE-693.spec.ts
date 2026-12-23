import { test, expect } from '@playwright/test'
import { clipSpansOf, clipsLabelled, openSilenceTake, SILENCE_PPS } from '../../utils/silenceTake'
import { razorSplit, timelineClips } from '../../utils/timeline'

test('ESCSUITE-693: ripple delete keeps the picture and late microphone together', async ({ page }) => {
  await openSilenceTake(page, 'e2e-693', undefined, 0.5)
  const screen = clipsLabelled(page, /^Talk(?! —)/)
  const mic = clipsLabelled(page, /microphone/)
  const starts = async () => [
    (await clipSpansOf(page, screen)).map((span) => span.start),
    (await clipSpansOf(page, mic)).map((span) => span.start),
  ]
  expect(await starts()).toEqual([[0], [0.5]])
  await razorSplit(page, screen, 3, SILENCE_PPS)
  await expect(timelineClips(page)).toHaveCount(4)
  const split = await starts()
  expect(split[0][1]).toBeCloseTo(3, 1)
  expect(split[1][1]).toBe(split[0][1])

  await clipsLabelled(page, /microphone \(1\)/).click()
  await page.getByTitle(/^Ripple Edit/).click()
  await page.keyboard.press('Delete')
  await expect(timelineClips(page)).toHaveCount(2)
  expect(await starts()).toEqual([[0], [0]])

  await page.keyboard.press('ControlOrMeta+z')
  await expect(timelineClips(page)).toHaveCount(4)
  expect(await starts()).toEqual(split)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(timelineClips(page)).toHaveCount(2)
  expect(await starts()).toEqual([[0], [0]])
})
