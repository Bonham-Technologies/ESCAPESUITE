import { test, expect, type Page } from '@playwright/test'
import { mockSyntheticMedia } from '../../utils/media-mocks'
import { waitForAppReady } from '../../utils/ready'
import { runAxeCheck } from '../../utils/accessibility'

/**
 * ESCSUITE-554: "Test microphone" in ESCAPECRAFT's Sources panel.
 *
 * CRAFT opens no camera or microphone before Start (owner decision B2), so the
 * level meter could only show the chosen microphone from a take's countdown
 * on. "Test microphone" is the opt-in exception: a click opens exactly the
 * chosen microphone, shows its level, and closes it again — after ten
 * seconds, on a second click, when the picker changes or when a take starts.
 * A granted test is also permission arriving before any take, so both
 * pickers fill in with the devices' names.
 *
 * Two rigs:
 * - Chromium's own fake devices (`--use-fake-device-for-media-stream`,
 *   `--use-fake-ui-for-media-stream`), with `getUserMedia` only wrapped, so
 *   the tracks are the browser's real ones and "closed" is the browser's own
 *   `readyState === 'ended'`. Chromium names fake devices before any
 *   permission, so this rig cannot show the pickers filling in.
 * - The stubbed devices of `regressions/ESCSUITE-511.spec.ts`, which hide
 *   names until a request is granted and where only "Headset Microphone"
 *   makes a sound, so the meter can tell which microphone it hears.
 */

const CRAFT_URL = 'http://localhost:5174'

interface Recorded {
  constraints: MediaStreamConstraints
  tracks: MediaStreamTrack[]
}

const micPicker = (page: Page) => page.getByRole('combobox', { name: 'Microphone device', exact: true })
const camPicker = (page: Page) => page.getByRole('combobox', { name: 'Webcam device', exact: true })
const testButton = (page: Page) => page.getByRole('button', { name: 'Test microphone', exact: true })
const stopButton = (page: Page) => page.getByRole('button', { name: 'Stop test', exact: true })
const sourceSwitch = (page: Page, name: string) =>
  page.locator('[class*="sourceToggle"]').filter({ hasText: name }).last().getByRole('button')
const testMeterFill = (page: Page) =>
  page.locator('[class*="microphoneTest"] [class*="meterFill"]').first()

async function openCraft(page: Page, query = ''): Promise<void> {
  await page.goto(`${CRAFT_URL}/${query}`)
  await waitForAppReady(page, 'craft')
  await expect(sourceSwitch(page, 'Screen')).toBeEnabled({ timeout: 30_000 })
}

/** The test meter's width, 0–100. */
async function meterWidth(page: Page): Promise<number> {
  const style = (await testMeterFill(page).getAttribute('style')) ?? ''
  return parseFloat(style.match(/width:\s*([\d.]+)%/)?.[1] ?? '0')
}

/** Every `getUserMedia` request the page made, and the tracks each one handed back. */
async function requests(page: Page): Promise<{ audio: unknown; states: string[]; labels: string[] }[]> {
  return page.evaluate(() =>
    (window as unknown as { __gum: Recorded[] }).__gum.map((r) => ({
      audio: JSON.parse(JSON.stringify(r.constraints.audio ?? null)),
      states: r.tracks.map((t) => t.readyState),
      labels: r.tracks.map((t) => t.label),
    }))
  )
}

/** Keep every `getUserMedia` request and the tracks it returned, on top of whatever answers it. */
async function recordRequests(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __gum: Recorded[] }
    w.__gum = []
    const media = navigator.mediaDevices
    const answer = media.getUserMedia.bind(media)
    media.getUserMedia = async (constraints?: MediaStreamConstraints) => {
      const record: Recorded = { constraints: constraints ?? {}, tracks: [] }
      w.__gum.push(record)
      const stream = await answer(constraints)
      record.tracks = stream.getTracks()
      return stream
    }
  })
}

// Chromium launches with its fake devices for the whole file (a launch option
// forces a worker of its own, so it cannot be set per group). The stubbed rig
// below replaces `enumerateDevices` and `getUserMedia` outright, so they do not
// reach it there. Other engines launch as configured.
test.use({
  launchOptions: [
    async ({ browserName, launchOptions }, use) => {
      await use(
        browserName === 'chromium'
          ? {
              ...launchOptions,
              args: [
                ...(launchOptions.args ?? []),
                '--use-fake-device-for-media-stream',
                '--use-fake-ui-for-media-stream',
              ],
            }
          : launchOptions
      )
    },
    { scope: 'worker' },
  ],
})

test.describe('ESCSUITE-554: "Test microphone" with the browser\'s fake devices', () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== 'chromium', 'fake media devices are a Chromium switch')
  })

  test('opens only the chosen microphone, shows its level, and closes it on a second click and after ten seconds', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    await recordRequests(page)
    await openCraft(page)

    // Nothing is opened until the click (owner decision B2).
    await expect(testButton(page)).toBeVisible()
    expect(await requests(page)).toEqual([])

    await micPicker(page).selectOption({ label: 'Fake Audio Input 1' })
    const chosen = await micPicker(page).inputValue()
    expect(chosen).not.toBe('')

    await testButton(page).click()
    await expect(stopButton(page)).toBeVisible()
    await expect(page.getByText(/Testing the microphone/)).toBeVisible()
    // The meter moves: the fake device beeps.
    await expect.poll(() => meterWidth(page), { timeout: 10_000 }).toBeGreaterThan(0)

    let made = await requests(page)
    expect(made).toHaveLength(1)
    expect(made[0].audio).toMatchObject({ deviceId: { exact: chosen } })
    expect(made[0].labels).toEqual(['Fake Audio Input 1'])
    expect(made[0].states).toEqual(['live'])

    // A second click closes it: every track stopped, so the browser's
    // recording indicator goes off.
    await stopButton(page).click()
    await expect(testButton(page)).toBeVisible()
    await expect(testMeterFill(page)).toHaveCount(0)
    await expect(page.getByText('Microphone test over. The microphone is closed.')).toBeVisible()
    made = await requests(page)
    expect(made[0].states).toEqual(['ended'])

    // Left alone, it closes itself after ten seconds.
    await testButton(page).click()
    await expect(stopButton(page)).toBeVisible()
    await expect.poll(async () => (await requests(page))[1]?.states, { timeout: 5_000 }).toEqual(['live'])
    await expect(testButton(page)).toBeVisible({ timeout: 13_000 })
    made = await requests(page)
    expect(made).toHaveLength(2)
    expect(made[1].states).toEqual(['ended'])
  })
})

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

/** The ESCSUITE-511 rig: names hidden until a request is granted; only the headset is audible. */
async function installDevices(page: Page, rig: DeviceRig): Promise<void> {
  await mockSyntheticMedia(page)
  await page.addInitScript((initial: DeviceRig) => {
    const w = window as unknown as {
      __devices: DeviceRig
      __layerMediaDevices: (o: Record<string, unknown>) => void
    }
    w.__devices = JSON.parse(JSON.stringify(initial))
    const synthetic = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)

    const enumerateDevices = async () => {
      const d = w.__devices
      const entries = [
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
      const d = w.__devices
      const mic = exactId(constraints.audio)
      if (mic && !d.mics.some((m) => m.id === mic)) {
        throw new DOMException('No device matches the requested deviceId', 'OverconstrainedError')
      }
      d.granted = true
      if (!constraints.audio) return synthetic(constraints)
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
  // Installed after the rig, so it wraps the rig's answer.
  await recordRequests(page)
}

test.describe('ESCSUITE-554: "Test microphone" with stubbed devices', () => {
  test('before any take the pickers offer only the default; a granted test names every device', async ({ page }) => {
    await installDevices(page, { granted: false, mics: MICS, cams: CAMS })
    await openCraft(page)

    await expect(micPicker(page).locator('option')).toHaveText(['Default microphone'])
    await expect(camPicker(page).locator('option')).toHaveText(['Default camera'])

    await testButton(page).click()
    await expect(stopButton(page)).toBeVisible()
    await expect(micPicker(page).locator('option')).toHaveText([
      'Default microphone',
      'USB Microphone',
      'Headset Microphone',
    ])
    await expect(camPicker(page).locator('option')).toHaveText(['Default camera', 'HD Webcam', 'Laptop Camera'])
    // The test opened the microphone only: no camera.
    const made = await requests(page)
    expect(made).toHaveLength(1)
    expect(made[0].audio).not.toHaveProperty('deviceId')
    await stopButton(page).click()
    await expect(testButton(page)).toBeVisible()
  })

  test('the meter follows the chosen microphone, and changing the picker closes the test', async ({ page }) => {
    await installDevices(page, { granted: true, mics: MICS, cams: CAMS })
    await openCraft(page)
    await expect(micPicker(page).locator('option')).toHaveCount(3)

    await micPicker(page).selectOption({ label: 'Headset Microphone' })
    await testButton(page).click()
    await expect(stopButton(page)).toBeVisible()
    await expect.poll(() => meterWidth(page), { timeout: 10_000 }).toBeGreaterThan(0)
    let made = await requests(page)
    expect(made[0].audio).toMatchObject({ deviceId: { exact: 'mic-headset' } })
    expect(made[0].states).toEqual(['live'])

    // Choosing another microphone closes the test.
    await micPicker(page).selectOption({ label: 'USB Microphone' })
    await expect(testButton(page)).toBeVisible()
    made = await requests(page)
    expect(made[0].states).toEqual(['ended'])

    // The USB microphone is silent, and the meter says so.
    await testButton(page).click()
    await expect(stopButton(page)).toBeVisible()
    // Drawn, at zero width (so "hidden" to Playwright).
    await expect(testMeterFill(page)).toHaveCount(1)
    await page.waitForTimeout(500)
    expect(await meterWidth(page)).toBe(0)
    made = await requests(page)
    expect(made[1].audio).toMatchObject({ deviceId: { exact: 'mic-usb' } })
    await stopButton(page).click()
    expect((await requests(page))[1].states).toEqual(['ended'])
  })

  test('starting a take closes the test before the take opens its own microphone', async ({ page }) => {
    await installDevices(page, { granted: true, mics: MICS, cams: CAMS })
    await openCraft(page)

    await testButton(page).click()
    await expect(stopButton(page)).toBeVisible()
    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Pause recording' })).toBeVisible({ timeout: 30_000 })

    const made = await requests(page)
    const audio = made.filter((r) => r.audio)
    // The test's microphone, closed; then the take's own, still open.
    expect(audio).toHaveLength(2)
    expect(audio[0].states).toEqual(['ended'])
    expect(audio[1].states).toEqual(['live'])
    // Frozen with the pickers for the length of the take.
    await expect(testButton(page)).toBeDisabled()

    await page.getByRole('button', { name: 'Stop recording' }).click()
    await expect(page.getByRole('button', { name: /^Play / })).toBeVisible({ timeout: 30_000 })
  })

  test('is not offered while the Microphone source is off', async ({ page }) => {
    await installDevices(page, { granted: true, mics: MICS, cams: CAMS })
    await openCraft(page)
    await expect(testButton(page)).toBeVisible()

    await sourceSwitch(page, 'Microphone').click()
    await expect(sourceSwitch(page, 'Microphone')).toHaveAttribute('aria-pressed', 'false')
    await expect(testButton(page)).toHaveCount(0)
    expect(await requests(page)).toEqual([])
  })

  for (const theme of ['dark', 'light'] as const) {
    test(`the control passes axe, idle and listening (${theme} theme)`, async ({ page }) => {
      await installDevices(page, { granted: true, mics: MICS, cams: CAMS })
      await openCraft(page, `?theme=${theme}`)

      const audit = async () => {
        const results = await runAxeCheck(page, {
          includeTags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
          includeSelector: '[class*="microphoneTest"]',
        })
        expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([])
        expect(results.passes).toBeGreaterThan(0)
      }

      await expect(testButton(page)).toBeVisible()
      await audit()

      await micPicker(page).selectOption({ label: 'Headset Microphone' })
      await testButton(page).click()
      await expect(page.getByText(/Testing the microphone/)).toBeVisible()
      await audit()
      await stopButton(page).click()
    })
  }
})
