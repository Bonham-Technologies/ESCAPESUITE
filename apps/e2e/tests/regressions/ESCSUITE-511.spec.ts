import { test, expect, type Page } from '@playwright/test'
import { mockSyntheticMedia } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'
import { runAxeCheck } from '../../utils/accessibility'

/**
 * ESCSUITE-511: CRAFT lets you choose which microphone and camera to record,
 * and remembers the choice.
 *
 * It used to record the browser's default devices, always, with echo
 * cancellation, noise suppression and automatic gain always on. The Webcam and
 * Microphone rows now carry a device picker, and a "Voice processing" switch
 * turns the three processing constraints off together. The choice is asked for
 * as an exact `deviceId` and kept in this browser's storage.
 *
 * The browser's devices are stood in for by an init script, so the spec
 * controls the list, whether the site "has permission" (before it, the
 * browser hides names and ids), and what each request asked for:
 * `window.__gumCalls` records every `getUserMedia` constraint, and a request
 * for an exact device id that is not plugged in rejects the way a browser does
 * (`OverconstrainedError`). Only "Headset Microphone" makes a sound, so the
 * level meter can show which microphone it is listening to.
 */

const CRAFT_URL = 'http://localhost:5174'

const MIC_MISSING = 'The chosen microphone is not connected — recording with the default microphone.'

interface FakeDevice {
  id: string
  label: string
}

interface DeviceRig {
  granted: boolean
  mics: FakeDevice[]
  cams: FakeDevice[]
}

const MICS: FakeDevice[] = [
  { id: 'mic-usb', label: 'USB Microphone' },
  { id: 'mic-headset', label: 'Headset Microphone' },
]
const CAMS: FakeDevice[] = [
  { id: 'cam-hd', label: 'HD Webcam' },
  { id: 'cam-laptop', label: 'Laptop Camera' },
]

type Constraints = { audio?: Record<string, unknown> | boolean; video?: Record<string, unknown> | boolean }

async function installDevices(page: Page, rig: DeviceRig): Promise<void> {
  await mockSyntheticMedia(page)
  await page.addInitScript((initial: DeviceRig) => {
    const w = window as unknown as {
      __devices: DeviceRig
      __gumCalls: Constraints[]
      __layerMediaDevices: (o: Record<string, unknown>) => void
    }
    // Survives a reload of the same page only through what the app stored;
    // the rig itself starts again from `initial`.
    w.__devices = JSON.parse(JSON.stringify(initial))
    w.__gumCalls = []
    const synthetic = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)

    const enumerateDevices = async () => {
      const d = w.__devices
      const entries = [
        // Chromium lists a "default" entry first; the picker leaves it out.
        ...(d.mics.length ? [{ deviceId: 'default', kind: 'audioinput', label: `Default - ${d.mics[0].label}` }] : []),
        ...d.mics.map((m) => ({ deviceId: m.id, kind: 'audioinput', label: m.label })),
        ...d.cams.map((c) => ({ deviceId: c.id, kind: 'videoinput', label: c.label })),
      ].map((e) => (d.granted ? e : { ...e, deviceId: '', label: '' }))
      return entries.map((e) => ({ ...e, groupId: 'rig', toJSON: () => e }))
    }

    const exactId = (c: unknown): string | undefined => {
      const id = (c as { deviceId?: { exact?: string } } | undefined)?.deviceId
      return typeof id === 'object' ? id?.exact : undefined
    }

    const getUserMedia = async (constraints: MediaStreamConstraints) => {
      w.__gumCalls.push(JSON.parse(JSON.stringify(constraints)))
      const d = w.__devices
      const mic = exactId(constraints.audio)
      const cam = exactId(constraints.video)
      if ((mic && !d.mics.some((m) => m.id === mic)) || (cam && !d.cams.some((c) => c.id === cam))) {
        throw new DOMException('No device matches the requested deviceId', 'OverconstrainedError')
      }
      d.granted = true
      if (!constraints.audio) return synthetic(constraints)
      // The default microphone is the first one plugged in. Only the headset
      // is audible, so the meter tells the two apart.
      const opened = mic ?? d.mics[0]?.id
      const context = new AudioContext()
      void context.resume()
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      gain.gain.value = opened === 'mic-headset' ? 1 : 0
      const destination = context.createMediaStreamDestination()
      oscillator.connect(gain)
      gain.connect(destination)
      oscillator.start()
      return new MediaStream(destination.stream.getAudioTracks())
    }

    w.__layerMediaDevices({ enumerateDevices, getUserMedia })
  }, rig)
}

/** Plug in or unplug devices: the list changes and the browser fires `devicechange`. */
async function setDevices(page: Page, mics: FakeDevice[], cams: FakeDevice[]): Promise<void> {
  await page.evaluate(
    ({ mics, cams }) => {
      const w = window as unknown as { __devices: DeviceRig }
      w.__devices.mics = mics
      w.__devices.cams = cams
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
    },
    { mics, cams }
  )
}

async function gumCalls(page: Page): Promise<Constraints[]> {
  return page.evaluate(() => (window as unknown as { __gumCalls: Constraints[] }).__gumCalls)
}

const micPicker = (page: Page) => page.getByRole('combobox', { name: 'Microphone device', exact: true })
const camPicker = (page: Page) => page.getByRole('combobox', { name: 'Webcam device', exact: true })
const voiceSwitch = (page: Page) => page.getByRole('button', { name: 'Voice processing', exact: true })
const sourceSwitch = (page: Page, name: string) =>
  page.locator('[class*="sourceToggle"]').filter({ hasText: name }).last().getByRole('button')

async function openCraft(page: Page, query = ''): Promise<void> {
  await page.goto(`${CRAFT_URL}/${query}`)
  await waitForAppReady(page, 'craft')
  await expect(sourceSwitch(page, 'Screen')).toBeEnabled({ timeout: 30_000 })
}

async function optionTexts(page: Page, picker: ReturnType<typeof micPicker>): Promise<string[]> {
  return picker.locator('option').allTextContents()
}

test.describe('ESCSUITE-511: choosing the microphone and camera', () => {
  test('before permission each picker offers only the default; a take reveals the names', async ({ page }) => {
    await installDevices(page, { granted: false, mics: MICS, cams: CAMS })
    await openCraft(page)

    await expect(micPicker(page)).toBeVisible()
    expect(await optionTexts(page, micPicker(page))).toEqual(['Default microphone'])
    expect(await optionTexts(page, camPicker(page))).toEqual(['Default camera'])

    // The take's own request is what grants permission; the list is read
    // again once it is under way.
    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
    await expect(micPicker(page).locator('option')).toHaveText([
      'Default microphone',
      'USB Microphone',
      'Headset Microphone',
    ])
    await expect(camPicker(page).locator('option')).toHaveText(['Default camera', 'HD Webcam', 'Laptop Camera'])
    // Frozen for the length of the take.
    await expect(micPicker(page)).toBeDisabled()
    await expect(camPicker(page)).toBeDisabled()
    await page.getByRole('button', { name: 'Stop recording' }).click()
    await expect(page.getByRole('button', { name: /^Play / })).toBeVisible({ timeout: 30_000 })
  })

  test('the chosen devices are asked for exactly, the meter follows the microphone, and the choice is remembered', async ({ page }) => {
    await installDevices(page, { granted: true, mics: MICS, cams: CAMS })
    await openCraft(page)

    await expect(micPicker(page).locator('option')).toHaveText([
      'Default microphone',
      'USB Microphone',
      'Headset Microphone',
    ])
    await micPicker(page).selectOption({ label: 'Headset Microphone' })
    await camPicker(page).selectOption({ label: 'Laptop Camera' })
    // A webcam-only take, recorded by the WebCodecs recorder in every engine.
    // With the screen on too the take would be composited picture-in-picture,
    // which MediaRecorder records, and Playwright's Linux WebKit build has no
    // MediaRecorder (Safari does): the take could not start there at all.
    await sourceSwitch(page, 'Screen').click()
    await expect(sourceSwitch(page, 'Screen')).toHaveAttribute('aria-pressed', 'false')
    await sourceSwitch(page, 'Webcam').click()
    await expect(sourceSwitch(page, 'Webcam')).toHaveAttribute('aria-pressed', 'true')

    await page.getByRole('button', { name: 'Start recording' }).click()
    // The level meter, during the countdown — before anything is recorded —
    // is reading the headset, the only microphone that makes a sound.
    await expect(page.getByRole('button', { name: 'Cancel countdown' })).toBeVisible({ timeout: 30_000 })
    const micFill = page.locator('[class*="audioMeter"]').filter({ hasText: 'Mic' }).locator('[class*="meterFill"]').first()
    await expect
      .poll(async () => parseFloat((await micFill.getAttribute('style'))?.match(/width:\s*([\d.]+)%/)?.[1] ?? '0'), {
        timeout: 10_000,
      })
      .toBeGreaterThan(0)
    await page.getByRole('button', { name: 'Cancel countdown' }).click()
    await expect(page.getByRole('button', { name: 'Start recording' })).toBeVisible()

    const calls = await gumCalls(page)
    const video = calls.find((c) => c.video)?.video
    const audio = calls.find((c) => c.audio)?.audio
    expect(video).toMatchObject({ deviceId: { exact: 'cam-laptop' } })
    expect(audio).toEqual({
      deviceId: { exact: 'mic-headset' },
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    })

    // Remembered on this device, across a reload.
    await openCraft(page)
    await expect(micPicker(page)).toHaveValue('mic-headset')
    await expect(camPicker(page)).toHaveValue('cam-laptop')
  })

  test('"Voice processing" off turns all three constraints off, and is remembered', async ({ page }) => {
    await installDevices(page, { granted: true, mics: MICS, cams: CAMS })
    await openCraft(page)

    await expect(voiceSwitch(page)).toHaveAttribute('aria-pressed', 'true')
    await voiceSwitch(page).click()
    await expect(voiceSwitch(page)).toHaveAttribute('aria-pressed', 'false')

    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Cancel countdown' })).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Cancel countdown' }).click()

    const audio = (await gumCalls(page)).find((c) => c.audio)?.audio
    // The default microphone: no device id at all.
    expect(audio).toEqual({ echoCancellation: false, noiseSuppression: false, autoGainControl: false })

    await openCraft(page)
    await expect(voiceSwitch(page)).toHaveAttribute('aria-pressed', 'false')
  })

  test('a remembered microphone that is gone falls back to the default, and says so', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('escapecraft-microphone-device', 'mic-gone'))
    await installDevices(page, { granted: true, mics: MICS, cams: CAMS })
    await openCraft(page)

    await expect(page.getByText(MIC_MISSING)).toBeVisible()
    await expect(micPicker(page)).toHaveValue('')

    // A take asks for it, is refused, and records the default instead —
    // and says so again for the take.
    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(MIC_MISSING)).toBeVisible()
    const audio = (await gumCalls(page)).filter((c) => c.audio).map((c) => c.audio)
    expect(audio).toEqual([
      { deviceId: { exact: 'mic-gone' }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    ])
    await page.getByRole('button', { name: 'Stop recording' }).click()
    await expect(page.getByRole('button', { name: /^Play / })).toBeVisible({ timeout: 30_000 })
  })

  test('plugging and unplugging updates the list, and never touches a running take', async ({ page, browserName }) => {
    await installDevices(page, { granted: true, mics: MICS.slice(0, 1), cams: CAMS })
    await openCraft(page)

    await expect(micPicker(page).locator('option')).toHaveText(['Default microphone', 'USB Microphone'])
    await setDevices(page, MICS, CAMS)
    await expect(micPicker(page).locator('option')).toHaveText([
      'Default microphone',
      'USB Microphone',
      'Headset Microphone',
    ])
    await micPicker(page).selectOption({ label: 'USB Microphone' })

    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
    const before = (await gumCalls(page)).length

    // Unplug the microphone being recorded, and plug in another.
    await setDevices(page, [MICS[1], { id: 'mic-new', label: 'New Microphone' }], CAMS)
    await expect(micPicker(page).locator('option')).toHaveText([
      'Default microphone',
      'Headset Microphone',
      'New Microphone',
    ])
    // The take carries on with what it opened: nothing is asked for again,
    // nothing is said mid-take, and it can still be stopped and saved.
    expect((await gumCalls(page)).length).toBe(before)
    await expect(page.getByText(MIC_MISSING)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible()
    await page.getByRole('button', { name: 'Stop recording' }).click()
    await expect(page.getByRole('button', { name: /^Play / })).toBeVisible({ timeout: 30_000 })

    // Once the take is over, the missing choice is said, when the one notice
    // channel is free. Playwright's Linux WebKit cannot keep a take on the
    // device as it records, so its take ends still saying "kept in memory
    // only", which holds the channel until the next take; there the next take
    // says it instead, below.
    if (browserName === 'webkit') {
      await expect(page.getByText(/kept in memory only/)).toBeVisible()
    } else {
      await expect(page.getByText(MIC_MISSING)).toBeVisible()
    }

    // The next take, in every engine, asks for the unplugged microphone
    // exactly, is refused, records the default instead and says so.
    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(MIC_MISSING)).toBeVisible()
    const audio = (await gumCalls(page)).slice(before).filter((c) => c.audio).map((c) => c.audio)
    expect(audio).toEqual([
      { deviceId: { exact: 'mic-usb' }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    ])
    await page.getByRole('button', { name: 'Stop recording' }).click()
    await expect(page.getByRole('button', { name: /^Play / })).toHaveCount(2, { timeout: 30_000 })
  })

  for (const theme of ['dark', 'light'] as const) {
    test(`the pickers and the switch pass axe (${theme} theme)`, async ({ page }) => {
      await installDevices(page, { granted: true, mics: MICS, cams: CAMS })
      await openCraft(page, `?theme=${theme}`)
      await expect(micPicker(page).locator('option')).toHaveCount(3)

      const results = await runAxeCheck(page, {
        includeTags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
        includeSelector: '[class*="devicePicker"], [class*="voiceProcessingToggle"]',
      })
      expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
      expect(results.passes).toBeGreaterThan(0)
    })
  }
})
