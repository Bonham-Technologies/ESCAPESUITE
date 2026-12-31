// The Sources panel, driven by props only.
//
// Four near-identical rows means four chances to wire the wrong capability
// slice to the wrong toggle, so every row is asserted on its own: which config
// flag it reflects, which capability disables it, which message it shows when
// the browser cannot offer it, and which source name it reports when clicked.
// The audio meters underneath have their own visibility rule — an audio source
// *and* a take in progress — and each of its combinations is covered.
import { afterEach, describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SourceToggles, type RecordingSource } from './SourceToggles'
import { defaultConfig, type RecordingConfig } from '../../store/types'
import type {
  AudioLevels,
  DetailedCapabilities,
  EnvironmentCapabilities,
} from '../../store/types'
import styles from '../../App.module.css'
import {
  defaultDevicePreferences,
  emptyDeviceLists,
  type CaptureDeviceLists,
  type DevicePreferences,
} from '../../core/captureDevices'
import type { MicrophoneTestStatus } from '../../hooks/useMicrophoneTest'

function allCapabilities(): EnvironmentCapabilities {
  return {
    screenCapture: true,
    webcam: true,
    microphone: true,
    systemAudio: true,
    mediaRecorder: true,
  }
}

function allDetailed(): DetailedCapabilities {
  return {
    screenCapture: { available: true },
    webcam: { available: true },
    microphone: { available: true },
    systemAudio: { available: true },
    mediaRecorder: { available: true },
  }
}

interface Options {
  config?: Partial<RecordingConfig>
  capabilities?: Partial<EnvironmentCapabilities>
  detailedCapabilities?: Partial<DetailedCapabilities>
  audioLevels?: AudioLevels
  disabled?: boolean
  /**
   * Kept apart from `disabled` (ESCSUITE-104 review): `disabled` is now true
   * while a take is saving too, and the meters must not sit on screen —
   * frozen at their last level — for that whole window. Defaults to `false`,
   * same as `disabled`, so a case that does not mention it renders idle on
   * both counts; a "mid-take" case says so explicitly rather than inheriting
   * it from `disabled`.
   */
  showMeters?: boolean
  systemAudioShared?: boolean
  /** Whether capability detection has finished. Defaults to `true`. */
  capabilitiesReady?: boolean
  /** The pickers' options (ESCSUITE-511). Defaults to none: before permission. */
  devices?: CaptureDeviceLists
  devicePreferences?: Partial<DevicePreferences>
  /** "Test microphone" (ESCSUITE-554). Defaults to off. */
  microphoneTest?: { status: MicrophoneTestStatus; level: number; message: string }
}

function renderToggles(options: Options = {}) {
  const onToggleSource = vi.fn<(source: RecordingSource) => void>()
  const onChangeDevicePreferences = vi.fn<(preferences: Partial<DevicePreferences>) => void>()
  const onToggleMicrophoneTest = vi.fn<() => void>()
  const { container } = render(
    <SourceToggles
      config={{ ...defaultConfig, ...options.config }}
      capabilities={{ ...allCapabilities(), ...options.capabilities }}
      detailedCapabilities={{ ...allDetailed(), ...options.detailedCapabilities }}
      audioLevels={options.audioLevels ?? { microphone: 0, system: 0 }}
      disabled={options.disabled ?? false}
      showMeters={options.showMeters ?? false}
      systemAudioShared={options.systemAudioShared ?? true}
      capabilitiesReady={options.capabilitiesReady ?? true}
      onToggleSource={onToggleSource}
      devices={options.devices ?? emptyDeviceLists}
      devicePreferences={{ ...defaultDevicePreferences, ...options.devicePreferences }}
      onChangeDevicePreferences={onChangeDevicePreferences}
      microphoneTest={options.microphoneTest ?? { status: 'off', level: 0, message: '' }}
      onToggleMicrophoneTest={onToggleMicrophoneTest}
    />
  )
  return { onToggleSource, onChangeDevicePreferences, onToggleMicrophoneTest, container }
}

function toggle(name: string): HTMLButtonElement {
  return screen.getByRole('button', { name }) as HTMLButtonElement
}

/** The row element wrapping a toggle — the part that greys out. */
function row(name: string): HTMLElement {
  return toggle(name).parentElement as HTMLElement
}

const rows: Array<[string, RecordingSource, keyof RecordingConfig, keyof EnvironmentCapabilities]> = [
  ['Screen', 'screen', 'screenEnabled', 'screenCapture'],
  ['Webcam', 'webcam', 'webcamEnabled', 'webcam'],
  ['Microphone', 'microphone', 'microphoneEnabled', 'microphone'],
  ['System Audio', 'systemAudio', 'systemAudioEnabled', 'systemAudio'],
]

describe('SourceToggles rows', () => {
  it('lists the four sources under a Sources heading', () => {
    renderToggles()

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Sources')
    for (const [label] of rows) expect(toggle(label)).toBeInTheDocument()
  })

  it.each(rows)('%s reports its config flag as aria-pressed', (label, _source, flag) => {
    renderToggles({ config: { [flag]: true } as Partial<RecordingConfig> })
    expect(toggle(label)).toHaveAttribute('aria-pressed', 'true')
    expect(toggle(label)).toHaveClass(styles.active)
  })

  it.each(rows)('%s is unpressed and inactive when its flag is off', (label, _source, flag) => {
    renderToggles({ config: { [flag]: false } as Partial<RecordingConfig> })
    expect(toggle(label)).toHaveAttribute('aria-pressed', 'false')
    expect(toggle(label)).not.toHaveClass(styles.active)
  })

  it.each(rows)('%s reports itself to the caller when clicked', async (label, source) => {
    const user = userEvent.setup()
    const { onToggleSource } = renderToggles()

    await user.click(toggle(label))

    expect(onToggleSource).toHaveBeenCalledTimes(1)
    expect(onToggleSource).toHaveBeenCalledWith(source)
  })
})

describe('SourceToggles availability', () => {
  it.each(rows)('%s is disabled when the browser cannot capture it', (label, _source, _flag, capability) => {
    renderToggles({ capabilities: { [capability]: false } })
    expect(toggle(label)).toBeDisabled()
  })

  it.each(rows)('%s is disabled mid-take even though it is available', (label) => {
    renderToggles({ disabled: true })
    expect(toggle(label)).toBeDisabled()
  })

  it.each(rows)('%s is enabled when it is available and nothing is recording', (label) => {
    renderToggles()
    expect(toggle(label)).toBeEnabled()
  })

  // ESCSUITE-343. The default config has the mic on, so with no mic (or a
  // denied one) the greyed toggle used to stay drawn ON and announced
  // "pressed" while the take silently recorded no mic. An unavailable source
  // shows as off, whatever the stored preference says.
  it.each(rows)('%s shows as off when unavailable, even with its flag on', (label, _source, flag, capability) => {
    renderToggles({
      config: { [flag]: true } as Partial<RecordingConfig>,
      capabilities: { [capability]: false },
      detailedCapabilities: { [capability]: { available: false, message: `No ${label} here` } },
    })

    expect(toggle(label)).toHaveAttribute('aria-pressed', 'false')
    expect(toggle(label)).not.toHaveClass(styles.active)
  })

  it.each(rows)('%s gives assistive tech the reason it is unavailable', (label, _source, flag, capability) => {
    renderToggles({
      config: { [flag]: true } as Partial<RecordingConfig>,
      capabilities: { [capability]: false },
      detailedCapabilities: { [capability]: { available: false, message: `No ${label} here` } },
    })

    expect(toggle(label)).toHaveAccessibleDescription(`No ${label} here`)
  })

  it.each(rows)('%s carries no description while it is available', (label) => {
    renderToggles()
    expect(toggle(label)).not.toHaveAttribute('aria-describedby')
  })

  it('leaves the other rows pressed when only the mic is unavailable', () => {
    renderToggles({
      config: { screenEnabled: true, webcamEnabled: true, microphoneEnabled: true, systemAudioEnabled: true },
      capabilities: { microphone: false },
      detailedCapabilities: { microphone: { available: false, message: 'No microphone found' } },
    })

    expect(toggle('Microphone')).toHaveAttribute('aria-pressed', 'false')
    for (const label of ['Screen', 'Webcam', 'System Audio']) {
      expect(toggle(label)).toHaveAttribute('aria-pressed', 'true')
      expect(toggle(label)).toHaveClass(styles.active)
    }
  })

  // ESCSUITE-343 review. Before detection resolves the store holds every
  // capability false with a "Checking..." message. That is "not known yet",
  // not "unavailable": the toggles keep the stored preference instead of
  // sliding from off to on at every load, and announce no reason.
  it.each(rows)('%s keeps its preference and says nothing while detection is pending', (label, _source, flag, capability) => {
    renderToggles({
      config: { [flag]: true } as Partial<RecordingConfig>,
      capabilities: { [capability]: false },
      detailedCapabilities: { [capability]: { available: false, message: 'Checking...' } },
      capabilitiesReady: false,
    })

    expect(toggle(label)).toHaveAttribute('aria-pressed', 'true')
    expect(toggle(label)).toHaveClass(styles.active)
    expect(toggle(label)).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByText('Checking...', { selector: `.${styles.srOnly}` })).not.toBeInTheDocument()
  })

  it.each(rows)('%s comes back on when its source appears, its preference untouched', (label, _source, flag, capability) => {
    const props = {
      config: { ...defaultConfig, [flag]: true },
      detailedCapabilities: allDetailed(),
      audioLevels: { microphone: 0, system: 0 },
      disabled: false,
      showMeters: false,
      systemAudioShared: true,
      capabilitiesReady: true,
      onToggleSource: vi.fn<(source: RecordingSource) => void>(),
      devices: emptyDeviceLists,
      devicePreferences: defaultDevicePreferences,
      onChangeDevicePreferences: vi.fn(),
      microphoneTest: { status: 'off' as const, level: 0, message: '' },
      onToggleMicrophoneTest: vi.fn(),
    }
    const { rerender } = render(
      <SourceToggles
        {...props}
        capabilities={{ ...allCapabilities(), [capability]: false }}
        detailedCapabilities={{ ...allDetailed(), [capability]: { available: false, message: 'Gone' } }}
      />
    )
    expect(toggle(label)).toHaveAttribute('aria-pressed', 'false')

    rerender(<SourceToggles {...props} capabilities={allCapabilities()} />)

    expect(toggle(label)).toHaveAttribute('aria-pressed', 'true')
    expect(toggle(label)).toHaveClass(styles.active)
    expect(toggle(label)).not.toHaveAttribute('aria-describedby')
  })

  it('greys a row out and explains why, with a struck-through icon', () => {
    const { container } = renderToggles({
      detailedCapabilities: {
        webcam: { available: false, reason: 'no_device', message: 'No camera found' },
      },
    })

    expect(row('Webcam')).toHaveClass(styles.sourceUnavailable)
    expect(row('Webcam')).toHaveAttribute('title', 'No camera found')
    expect(container.querySelectorAll(`.${styles.unavailableIcon}`)).toHaveLength(1)
  })

  it('leaves an available row plain, with no tooltip and no icon', () => {
    const { container } = renderToggles()

    for (const [label] of rows) {
      expect(row(label)).not.toHaveClass(styles.sourceUnavailable)
      expect(row(label)).not.toHaveAttribute('title')
    }
    expect(container.querySelectorAll(`.${styles.unavailableIcon}`)).toHaveLength(0)
  })

  it('marks every row unavailable when nothing at all is supported', () => {
    const { container } = renderToggles({
      detailedCapabilities: {
        screenCapture: { available: false, message: 'No screen capture' },
        webcam: { available: false, message: 'No webcam' },
        microphone: { available: false, message: 'No microphone' },
        systemAudio: { available: false, message: 'No system audio' },
      },
    })

    expect(row('Screen')).toHaveAttribute('title', 'No screen capture')
    expect(row('Microphone')).toHaveAttribute('title', 'No microphone')
    expect(row('System Audio')).toHaveAttribute('title', 'No system audio')
    expect(container.querySelectorAll(`.${styles.unavailableIcon}`)).toHaveLength(4)
  })
})

describe('SourceToggles audio meters', () => {
  function fills(container: HTMLElement): HTMLElement[] {
    return [...container.querySelectorAll<HTMLElement>(`.${styles.meterFill}`)]
  }

  it('hides the meters while idle, even with both audio sources on', () => {
    const { container } = renderToggles({
      config: { microphoneEnabled: true, systemAudioEnabled: true },
      disabled: false,
      showMeters: false,
    })

    expect(fills(container)).toHaveLength(0)
  })

  it('hides the meters mid-take when no audio source is on', () => {
    const { container } = renderToggles({
      config: { microphoneEnabled: false, systemAudioEnabled: false },
      disabled: true,
      showMeters: true,
    })

    expect(fills(container)).toHaveLength(0)
  })

  it('shows only the mic meter when only the mic is on', () => {
    const { container } = renderToggles({
      config: { microphoneEnabled: true, systemAudioEnabled: false },
      disabled: true,
      showMeters: true,
      audioLevels: { microphone: 0.42, system: 0.9 },
    })

    expect(screen.getByText('Mic')).toBeInTheDocument()
    expect(screen.queryByText('System')).not.toBeInTheDocument()
    expect(fills(container)).toHaveLength(1)
    expect(fills(container)[0]).toHaveStyle({ width: '42%' })
  })

  it('shows only the system meter when only system audio is on', () => {
    const { container } = renderToggles({
      config: { microphoneEnabled: false, systemAudioEnabled: true },
      disabled: true,
      showMeters: true,
      audioLevels: { microphone: 0.9, system: 0.25 },
    })

    expect(screen.queryByText('Mic')).not.toBeInTheDocument()
    expect(screen.getByText('System')).toBeInTheDocument()
    expect(fills(container)).toHaveLength(1)
    expect(fills(container)[0]).toHaveStyle({ width: '25%' })
  })

  it('shows both meters, each at its own level', () => {
    const { container } = renderToggles({
      config: { microphoneEnabled: true, systemAudioEnabled: true },
      disabled: true,
      showMeters: true,
      audioLevels: { microphone: 0.1, system: 1 },
    })

    const [mic, system] = fills(container)
    expect(mic).toHaveStyle({ width: '10%' })
    expect(system).toHaveStyle({ width: '100%' })
  })

  it('draws no mic meter for a take that cannot have a mic (ESCSUITE-343)', () => {
    renderToggles({
      config: { microphoneEnabled: true, systemAudioEnabled: false },
      capabilities: { microphone: false },
      detailedCapabilities: { microphone: { available: false, message: 'No microphone found' } },
      disabled: true,
      showMeters: true,
    })

    expect(screen.queryByText('Mic')).not.toBeInTheDocument()
  })

  // ESCSUITE-104 review. `disabled` covers a take that is being saved as well
  // as one still recording, but the meters draw *live* levels the store never
  // resets between takes — leaving them on screen through the whole save
  // would show the last level the finished take pushed, for a take that no
  // longer exists to meter. `showMeters` is `App`'s narrower
  // `isRecordingActive`, so it drops the instant recording stops while
  // `disabled` is still keeping the toggles frozen underneath.
  it('hides the meters once a take is saving, even though the toggles stay disabled', () => {
    const { container } = renderToggles({
      config: { microphoneEnabled: true, systemAudioEnabled: true },
      disabled: true,
      showMeters: false,
      audioLevels: { microphone: 0.5, system: 0.5 },
    })

    expect(fills(container)).toHaveLength(0)
  })
})

describe('SourceToggles system audio that never arrived', () => {
  it('greys the System meter and says why when the browser shared no audio', () => {
    const { container } = renderToggles({
      config: { systemAudioEnabled: true },
      disabled: true,
      showMeters: true,
      systemAudioShared: false,
    })

    const meter = screen.getByText('System').closest(`.${styles.audioMeter}`) as HTMLElement
    expect(meter).toHaveClass(styles.meterUnavailable)
    // Not the notice's wording: the meter greys for a webcam-only take too,
    // where there was no share dialog to miss a tick box in.
    expect(meter).toHaveAttribute('title', 'No system audio arrived for this take.')
    // The microphone meter beside it is untouched.
    const mic = screen.getByText('Mic').closest(`.${styles.audioMeter}`) as HTMLElement
    expect(mic).not.toHaveClass(styles.meterUnavailable)
    expect(container.querySelectorAll(`.${styles.meterUnavailable}`)).toHaveLength(1)
  })

  it('leaves the System meter alone when the audio did arrive', () => {
    renderToggles({
      config: { systemAudioEnabled: true },
      disabled: true,
      showMeters: true,
      systemAudioShared: true,
    })

    const meter = screen.getByText('System').closest(`.${styles.audioMeter}`) as HTMLElement
    expect(meter).not.toHaveClass(styles.meterUnavailable)
    expect(meter).not.toHaveAttribute('title')
  })
})

// ESCSUITE-511: which microphone and camera a take records, and the "Voice
// processing" switch.
describe('SourceToggles device pickers', () => {
  const devices: CaptureDeviceLists = {
    microphones: [
      { id: 'mic-usb', label: 'USB Microphone' },
      { id: 'mic-headset', label: 'Headset Microphone' },
    ],
    cameras: [
      { id: 'cam-hd', label: 'HD Webcam' },
      { id: 'cam-laptop', label: 'Laptop Camera' },
    ],
  }
  const picker = (name: 'Microphone device' | 'Webcam device') =>
    screen.getByRole('combobox', { name }) as HTMLSelectElement
  const optionTexts = (select: HTMLSelectElement) => Array.from(select.options, (o) => o.text)

  it('offers only the default before permission', () => {
    renderToggles()
    expect(optionTexts(picker('Microphone device'))).toEqual(['Default microphone'])
    expect(optionTexts(picker('Webcam device'))).toEqual(['Default camera'])
    expect(picker('Microphone device').value).toBe('')
  })

  it('lists the devices by name once the browser shows them', () => {
    renderToggles({ devices })
    expect(optionTexts(picker('Microphone device'))).toEqual([
      'Default microphone',
      'USB Microphone',
      'Headset Microphone',
    ])
    expect(optionTexts(picker('Webcam device'))).toEqual(['Default camera', 'HD Webcam', 'Laptop Camera'])
  })

  it('shows the remembered devices as chosen', () => {
    renderToggles({ devices, devicePreferences: { microphoneId: 'mic-headset', cameraId: 'cam-laptop' } })
    expect(picker('Microphone device').value).toBe('mic-headset')
    expect(picker('Webcam device').value).toBe('cam-laptop')
  })

  it('reports a choice, and the default as null', async () => {
    const user = userEvent.setup()
    const { onChangeDevicePreferences } = renderToggles({
      devices,
      devicePreferences: { cameraId: 'cam-hd' },
    })

    await user.selectOptions(picker('Microphone device'), 'Headset Microphone')
    expect(onChangeDevicePreferences).toHaveBeenLastCalledWith({ microphoneId: 'mic-headset' })

    await user.selectOptions(picker('Webcam device'), 'Default camera')
    expect(onChangeDevicePreferences).toHaveBeenLastCalledWith({ cameraId: null })
  })

  it('shows a remembered device the browser does not name yet as the last chosen one', () => {
    renderToggles({ devicePreferences: { microphoneId: 'mic-usb' } })
    expect(optionTexts(picker('Microphone device'))).toEqual(['Default microphone', 'Last chosen microphone'])
    expect(picker('Microphone device').value).toBe('mic-usb')
  })

  it('shows the default for a remembered device that is not connected', () => {
    renderToggles({ devices, devicePreferences: { microphoneId: 'mic-gone', cameraId: 'cam-gone' } })
    expect(picker('Microphone device').value).toBe('')
    expect(picker('Webcam device').value).toBe('')
  })

  it('freezes both pickers and the switch while a take is live', () => {
    renderToggles({ devices, disabled: true })
    expect(picker('Microphone device')).toBeDisabled()
    expect(picker('Webcam device')).toBeDisabled()
    expect(toggle('Voice processing')).toBeDisabled()
  })

  it('disables a picker whose source the browser cannot capture', () => {
    renderToggles({ devices, capabilities: { microphone: false, webcam: false } })
    expect(picker('Microphone device')).toBeDisabled()
    expect(picker('Webcam device')).toBeDisabled()
    expect(toggle('Voice processing')).toBeDisabled()
  })

  it('draws "Voice processing" on by default and reports turning it off', async () => {
    const user = userEvent.setup()
    const { onChangeDevicePreferences } = renderToggles()
    const voice = toggle('Voice processing')

    expect(voice).toHaveAttribute('aria-pressed', 'true')
    expect(voice).toHaveAccessibleDescription(/echo cancellation, noise suppression and automatic gain/i)
    await user.click(voice)
    expect(onChangeDevicePreferences).toHaveBeenCalledWith({ voiceProcessing: false })
  })

  it('draws "Voice processing" off when it was turned off', () => {
    renderToggles({ devicePreferences: { voiceProcessing: false } })
    expect(toggle('Voice processing')).toHaveAttribute('aria-pressed', 'false')
  })

  it('keeps the four source switches the only pressed buttons in the source rows', () => {
    const { container } = renderToggles({ devices })
    expect(container.querySelectorAll('[class*="sourceToggle"] button[aria-pressed]')).toHaveLength(4)
  })
})

// ESCSUITE-554: the opt-in "Test microphone" under the microphone picker.
describe('SourceToggles "Test microphone"', () => {
  const testButton = () => screen.queryByRole('button', { name: /^(Test microphone|Stop test)$/ })

  it('is offered while the Microphone source is on, and reports a click', async () => {
    const user = userEvent.setup()
    const { onToggleMicrophoneTest } = renderToggles()
    const button = screen.getByRole('button', { name: 'Test microphone' })
    expect(button).toBeEnabled()
    await user.click(button)
    expect(onToggleMicrophoneTest).toHaveBeenCalledTimes(1)
  })

  it('is not offered when the Microphone source is off', () => {
    renderToggles({ config: { microphoneEnabled: false } })
    expect(testButton()).toBeNull()
  })

  it('is not offered when the browser cannot capture a microphone', () => {
    renderToggles({ capabilities: { microphone: false } })
    expect(testButton()).toBeNull()
  })

  it('is offered before detection has answered, like the switch it sits under', () => {
    renderToggles({ capabilities: { microphone: false }, capabilitiesReady: false })
    expect(testButton()).toBeEnabled()
  })

  it('is frozen while a take is live', () => {
    renderToggles({ disabled: true })
    expect(screen.getByRole('button', { name: 'Test microphone' })).toBeDisabled()
  })

  it('offers to stop, shows the level and says so while listening', () => {
    renderToggles({
      microphoneTest: { status: 'listening', level: 0.5, message: 'Testing the microphone.' },
    })
    const button = screen.getByRole('button', { name: 'Stop test' })
    expect(button).toHaveAccessibleDescription('Testing the microphone.')
    // A polite live region, not role="status": that role is the app's one
    // recording-state announcer.
    const live = document.getElementById(button.getAttribute('aria-describedby')!)
    expect(live).toHaveAttribute('aria-live', 'polite')
    expect(live).toHaveTextContent('Testing the microphone.')
    const meter = screen.getByText('Mic').closest(`.${styles.audioMeter}`) as HTMLElement
    expect(meter.querySelector(`.${styles.meterFill}`)).toHaveStyle({ width: '50%' })
    expect(screen.queryByText('System')).toBeNull()
  })

  it('offers to stop while the browser is still opening it, with no meter yet', () => {
    renderToggles({ microphoneTest: { status: 'opening', level: 0, message: 'Opening the microphone…' } })
    expect(screen.getByRole('button', { name: 'Stop test' })).toBeEnabled()
    expect(screen.queryByText('Mic')).toBeNull()
  })

  it('keeps the four source switches the only pressed buttons in the source rows', () => {
    const { container } = renderToggles({
      microphoneTest: { status: 'listening', level: 0.2, message: '' },
    })
    expect(container.querySelectorAll('[class*="sourceToggle"] button[aria-pressed]')).toHaveLength(4)
  })
})

// ESCSUITE-737: the rows' reasons are tooltips, so a blocked device also says so on the page.
describe('SourceToggles blocked devices line', () => {
  afterEach(() => vi.restoreAllMocks())

  const denied = { available: false, reason: 'permission_denied', message: 'blocked' } as const

  it('names the blocked devices and links to the guide', () => {
    renderToggles({ detailedCapabilities: { webcam: denied, microphone: denied } })
    expect(screen.getByText(/^The browser is blocking the camera and the microphone\./)).toBeVisible()
    expect(screen.getByRole('link', { name: 'Guide: On a CIS-hardened browser' })).toHaveAttribute(
      'href',
      '/docs/offline#on-a-cis-hardened-browser'
    )
  })

  it('is absent for a missing device, and before detection has answered', () => {
    const { container } = renderToggles({
      detailedCapabilities: { webcam: { available: false, reason: 'no_device', message: 'No camera' } },
    })
    expect(container).not.toHaveTextContent('The browser is blocking')
    const checking = renderToggles({ detailedCapabilities: { webcam: denied }, capabilitiesReady: false })
    expect(checking.container).not.toHaveTextContent('The browser is blocking')
  })

  it('is absent in an embedded page, where the host page has to allow the devices', () => {
    vi.spyOn(window, 'parent', 'get').mockReturnValue({} as Window)
    const { container } = renderToggles({ detailedCapabilities: { webcam: denied } })
    expect(container).not.toHaveTextContent('The browser is blocking')
  })
})
