// The export dialog's File size choice and size estimate (ESCSUITE-609): the
// expected size of a WebM or MP4 export before it runs, a target the bitrates
// are derived from, and the refusal of a target the chosen resolution cannot
// meet, with a smaller preset offered. Kept in its own file so the dialog's
// main suite is not touched. The arithmetic itself is `core/fitSize.ts`'s, and
// its own suite pins it; here the figures are read back through it, so these
// tests pin what the dialog does with them.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { ExportDialog } from './ExportDialog'
import { ExportError } from '../../core/exporter'
import { resetStoreForTest, store, addClip } from '../../test/fixtures/projectStore'
import {
  BYTES_PER_MB,
  estimateExportBytes,
  fitUnder,
  formatMegabytes,
  targetSizeExceededError,
} from '../../core/fitSize'
import { getQualitySettings } from '../../core/exportTypes'
import type { ExportFormatSupport } from '../../core/exportTypes'
import type { ExportOptions } from '../../store/types'

const { mockExportToWebM, mockExportToMP4, mockExportToGIF, mockIsMP4ExportSupported, mockIsWebMExportSupported } =
  vi.hoisted(() => ({
    mockExportToWebM: vi.fn(),
    mockExportToMP4: vi.fn(),
    mockExportToGIF: vi.fn(),
    mockIsMP4ExportSupported: vi.fn(
      (_w: number, _h: number, _fit?: { videoBitrate: number }): Promise<ExportFormatSupport> =>
        Promise.resolve({ video: true, audio: true })
    ),
    mockIsWebMExportSupported: vi.fn(
      (_w: number, _h: number, _fit?: { videoBitrate: number }): Promise<ExportFormatSupport> =>
        Promise.resolve({ video: true, audio: true })
    ),
  }))

vi.mock('../../core/exporter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../core/exporter')>()),
  exportToWebM: mockExportToWebM,
  exportToMP4: mockExportToMP4,
  exportToGIF: mockExportToGIF,
  isMP4ExportSupported: mockIsMP4ExportSupported,
  isWebMExportSupported: mockIsWebMExportSupported,
}))

const { mockGetSetting, mockSetSetting } = vi.hoisted(() => ({
  mockGetSetting: vi.fn((): Promise<unknown> => Promise.resolve(undefined)),
  mockSetSetting: vi.fn((_key: string, _value: unknown) => Promise.resolve()),
}))

vi.mock('../../core/storage', () => ({
  getSetting: mockGetSetting,
  setSetting: mockSetSetting,
  revokeSourceThumbnails: vi.fn(),
}))

vi.mock('../../utils/integration', () => ({ sendMessage: vi.fn() }))
vi.mock('../../utils/analytics', () => ({
  analytics: { exportStarted: vi.fn(), exportCompleted: vi.fn(), exportFailed: vi.fn() },
}))

const MB = BYTES_PER_MB
const exported = (blob: Blob, audio = true) => ({ blob, audio })
const optionsOf = (mock: typeof mockExportToWebM) => mock.mock.calls[0][2] as ExportOptions

const fileSize = () => screen.getByLabelText('File size') as HTMLSelectElement
const quality = () => screen.getByLabelText('Quality') as HTMLSelectElement
const resolution = () => screen.getByDisplayValue(/^Project — /) as HTMLSelectElement
const customField = () => screen.getByLabelText('Under (MB)') as HTMLInputElement
const estimate = () => screen.getByTestId('export-size-estimate')
const advancedExport = () => {
  const buttons = screen.getAllByRole('button', { name: /download (webm|mp4|gif)/i })
  return buttons[buttons.length - 1]
}

async function settle() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

/** Open the dialog with Advanced options showing. */
async function openAdvanced() {
  render(<ExportDialog isOpen={true} onClose={vi.fn()} />)
  await settle()
  fireEvent.click(screen.getByRole('button', { name: /advanced options/i }))
}

describe('ExportDialog — File size (ESCSUITE-609)', () => {
  let originalAnchorClick: () => void

  beforeEach(() => {
    vi.clearAllMocks()
    originalAnchorClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = () => {}
    mockExportToWebM.mockReset()
    mockExportToWebM.mockResolvedValue(exported(new Blob()))
    mockExportToMP4.mockReset()
    mockExportToMP4.mockResolvedValue(exported(new Blob()))
    mockExportToGIF.mockReset()
    mockExportToGIF.mockResolvedValue(exported(new Blob(), false))
    mockIsMP4ExportSupported.mockReset()
    mockIsMP4ExportSupported.mockResolvedValue({ video: true, audio: true })
    mockIsWebMExportSupported.mockReset()
    mockIsWebMExportSupported.mockResolvedValue({ video: true, audio: true })
    mockGetSetting.mockResolvedValue(undefined)

    // A 1920×1080 project (the default) with a 30 s media clip that may carry sound.
    resetStoreForTest()
    store().setProject({ ...store().project, name: 'Talk' })
    addClip('clip1', 0, 30)
  })

  afterEach(() => {
    HTMLAnchorElement.prototype.click = originalAnchorClick
  })

  it('shows the WebM estimate for the Quality preset before export', async () => {
    await openAdvanced()

    const expected = estimateExportBytes(
      { format: 'webm', seconds: 30, width: 1920, height: 1080, hasAudio: true },
      getQualitySettings('medium')
    )
    expect(estimate()).toHaveAttribute('data-bytes', String(expected))
    expect(estimate()).toHaveTextContent(`Estimated size: about ${formatMegabytes(expected)}.`)
    expect(fileSize().value).toBe('off')
    expect(quality()).toBeEnabled()
  })

  it('shows the MP4 estimate, without sound where this browser has no AAC', async () => {
    mockIsMP4ExportSupported.mockResolvedValue({ video: true, audio: false })
    await openAdvanced()
    fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))

    const expected = estimateExportBytes(
      { format: 'mp4', seconds: 30, width: 1920, height: 1080, hasAudio: false },
      getQualitySettings('medium')
    )
    expect(estimate()).toHaveAttribute('data-bytes', String(expected))
  })

  it('counts no sound for a timeline with nothing that could carry it', async () => {
    store().removeClipFromTimeline('clip1')
    store().addSourceVideo({
      id: 'image1', name: 'still.png', duration: 30, width: 640, height: 360,
      frameRate: 0, mimeType: 'image/png', size: 100, mediaType: 'image',
    })
    store().addClipToTimeline(
      { id: 'still', sourceVideoId: 'image1', name: 'still', startTime: 0, endTime: 30, duration: 30 },
      undefined,
      0
    )
    await openAdvanced()

    const expected = estimateExportBytes(
      { format: 'webm', seconds: 30, width: 1920, height: 1080, hasAudio: false },
      getQualitySettings('medium')
    )
    expect(estimate()).toHaveAttribute('data-bytes', String(expected))
  })

  it('offers no estimate or File size for GIF, which has its own', async () => {
    await openAdvanced()
    fireEvent.change(fileSize(), { target: { value: String(10 * MB) } })
    fireEvent.click(screen.getByRole('radio', { name: /gif/i }))

    expect(screen.queryByLabelText('File size')).toBeNull()
    expect(screen.queryByTestId('export-size-estimate')).toBeNull()
    fireEvent.click(advancedExport())
    await waitFor(() => expect(mockExportToGIF).toHaveBeenCalledTimes(1))
    expect(optionsOf(mockExportToGIF).fitUnderBytes).toBeUndefined()
  })

  it('derives the bitrates from a listed target and exports with it', async () => {
    await openAdvanced()
    fireEvent.change(fileSize(), { target: { value: String(25 * MB) } })

    const plan = fitUnder(25 * MB, { format: 'webm', seconds: 30, width: 1920, height: 1080, hasAudio: true })
    if (!plan.fits) throw new Error('fixture: 25 MB must fit 30 s at 1080p')
    expect(estimate()).toHaveAttribute('data-bytes', String(plan.estimatedBytes))
    expect(estimate()).toHaveTextContent(`about ${formatMegabytes(plan.estimatedBytes)}, under 25 MB`)
    expect(quality()).toBeDisabled()
    expect(screen.getByText('Set by the file size limit.')).toBeInTheDocument()

    fireEvent.click(advancedExport())
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
    expect(optionsOf(mockExportToWebM)).toMatchObject({ format: 'webm', fitUnderBytes: 25 * MB })
    expect(mockSetSetting).toHaveBeenCalledWith('lastExportSettings', expect.objectContaining({ fitUnderBytes: 25 * MB }))
  })

  it('probes support at the bitrate a target derives, and at the preset without one', async () => {
    await openAdvanced()
    expect(mockIsWebMExportSupported).toHaveBeenLastCalledWith(1920, 1080)
    expect(mockIsMP4ExportSupported).toHaveBeenLastCalledWith(1920, 1080)

    fireEvent.change(fileSize(), { target: { value: String(25 * MB) } })
    await settle()

    const input = { seconds: 30, width: 1920, height: 1080, hasAudio: true }
    const webm = fitUnder(25 * MB, { ...input, format: 'webm' })
    const mp4 = fitUnder(25 * MB, { ...input, format: 'mp4' })
    if (!webm.fits || !mp4.fits) throw new Error('fixture: 25 MB must fit 30 s at 1080p')
    expect(mockIsWebMExportSupported).toHaveBeenLastCalledWith(1920, 1080, { videoBitrate: webm.videoBitrate })
    expect(mockIsMP4ExportSupported).toHaveBeenLastCalledWith(1920, 1080, { videoBitrate: mp4.videoBitrate })
  })

  it('takes a custom size in MB and refuses one outside the range', async () => {
    await openAdvanced()
    fireEvent.change(fileSize(), { target: { value: 'custom' } })

    // An empty field is no size yet: nothing to export.
    expect(advancedExport()).toBeDisabled()
    fireEvent.change(customField(), { target: { value: '0.05' } })
    expect(screen.getByText('Enter a size from 0.1 to 4000 MB.')).toBeInTheDocument()
    expect(customField()).toHaveAttribute('aria-invalid', 'true')
    expect(advancedExport()).toBeDisabled()
    expect(advancedExport()).toHaveAttribute('title', 'Enter a size from 0.1 to 4000 MB.')

    fireEvent.change(customField(), { target: { value: '18.5' } })
    expect(customField()).toHaveAttribute('aria-invalid', 'false')
    expect(advancedExport()).toBeEnabled()
    expect(estimate()).toHaveTextContent('under 18.5 MB')

    fireEvent.click(advancedExport())
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
    expect(optionsOf(mockExportToWebM).fitUnderBytes).toBe(18_500_000)
  })

  it('keeps the custom text when switching to Custom from a listed size', async () => {
    await openAdvanced()
    fireEvent.change(fileSize(), { target: { value: String(10 * MB) } })
    fireEvent.change(fileSize(), { target: { value: 'custom' } })

    expect(customField().value).toBe('10')
    fireEvent.change(fileSize(), { target: { value: 'off' } })
    expect(quality()).toBeEnabled()
    expect(screen.queryByLabelText('Under (MB)')).toBeNull()
  })

  it('refuses a target the resolution cannot meet and offers the largest smaller preset that can', async () => {
    store().removeClipFromTimeline('clip1')
    addClip('clip1', 0, 30)
    addClip('clip2', 30, 30)
    const at = (width: number, height: number) =>
      fitUnder(10 * MB, { format: 'webm', seconds: 60, width, height, hasAudio: true })
    // The fixture's premise: 10 MB cannot hold a minute at 1080p, and can at 720p.
    expect(at(1920, 1080).fits).toBe(false)
    expect(at(1280, 720).fits).toBe(true)

    await openAdvanced()
    fireEvent.change(fileSize(), { target: { value: String(10 * MB) } })

    const refusal = screen.getByTestId('export-fit-refusal')
    expect(refusal).toHaveAttribute('role', 'alert')
    expect(refusal).toHaveTextContent(/^10 MB is too small for this export at 1920×1080: it needs at least [\d.]+ MB\./)
    expect(advancedExport()).toBeDisabled()
    expect(screen.queryByTestId('export-size-estimate')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Use 720p (1280×720)' }))

    expect(screen.queryByTestId('export-fit-refusal')).toBeNull()
    expect(screen.getByDisplayValue('720p — 1280×720')).toBeInTheDocument()
    expect(advancedExport()).toBeEnabled()
    fireEvent.click(advancedExport())
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
    expect(optionsOf(mockExportToWebM)).toMatchObject({ resolution: '720p', fitUnderBytes: 10 * MB })
  })

  // ESCSUITE-637: on a portrait project the presets scale the short side, so
  // the offer is 720×1280 (it used to be "Use 1080p (608×1080)").
  it('offers a portrait project the preset that scales its short side', async () => {
    store().setProject({ ...store().project, resolution: { width: 1080, height: 1920 } })
    store().removeClipFromTimeline('clip1')
    addClip('clip1', 0, 30)
    addClip('clip2', 30, 30)
    const at = (width: number, height: number) =>
      fitUnder(10 * MB, { format: 'webm', seconds: 60, width, height, hasAudio: true })
    expect(at(1080, 1920).fits).toBe(false)
    expect(at(720, 1280).fits).toBe(true)

    await openAdvanced()
    fireEvent.change(fileSize(), { target: { value: String(10 * MB) } })

    expect(screen.getByTestId('export-fit-refusal')).toHaveTextContent(/at 1080×1920:/)
    fireEvent.click(screen.getByRole('button', { name: 'Use 720p (720×1280)' }))

    expect(screen.queryByTestId('export-fit-refusal')).toBeNull()
    expect(screen.getByDisplayValue('720p — 720×1280')).toBeInTheDocument()
  })

  it('offers no resolution when even the smallest preset cannot meet the target', async () => {
    await openAdvanced()
    fireEvent.change(fileSize(), { target: { value: 'custom' } })
    fireEvent.change(customField(), { target: { value: '0.1' } })

    expect(screen.getByTestId('export-fit-refusal')).toHaveTextContent('Choose a larger size or a shorter section.')
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull()
    expect(advancedExport()).toBeDisabled()
  })

  it('never offers a preset at or above a small project’s own size', async () => {
    store().setProject({ ...store().project, resolution: { width: 640, height: 360 } })
    await openAdvanced()
    expect(resolution().value).toBe('project')
    fireEvent.change(fileSize(), { target: { value: 'custom' } })
    fireEvent.change(customField(), { target: { value: '0.2' } })

    // 480p, 720p and 1080p are all larger than 640×360: nothing smaller to offer.
    expect(screen.getByTestId('export-fit-refusal')).toHaveTextContent('Choose a larger size or a shorter section.')
  })

  it('holds the WebM fallback to the target after an MP4 export passes it, and says nothing was saved', async () => {
    const failure = targetSizeExceededError(25 * MB, 400, 900, [])
    expect(failure).toBeInstanceOf(ExportError)
    mockExportToMP4.mockRejectedValue(failure)
    await openAdvanced()
    fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))
    fireEvent.change(fileSize(), { target: { value: String(25 * MB) } })

    fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))
    await waitFor(() => expect(screen.getByText(/nothing was saved/)).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Try WebM Instead' }))
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
    expect(optionsOf(mockExportToWebM).fitUnderBytes).toBe(25 * MB)
  })

  it('holds the MP4 fallback to the target after a WebM export fails', async () => {
    mockExportToWebM.mockRejectedValue(targetSizeExceededError(10 * MB, 400, 900, []))
    await openAdvanced()
    fireEvent.change(fileSize(), { target: { value: String(10 * MB) } })

    fireEvent.click(advancedExport())
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('nothing was saved'))

    fireEvent.click(screen.getByRole('button', { name: 'Try MP4 Instead' }))
    await waitFor(() => expect(mockExportToMP4).toHaveBeenCalledTimes(1))
    expect(optionsOf(mockExportToMP4).fitUnderBytes).toBe(10 * MB)
  })

  it('restores a saved listed target', async () => {
    mockGetSetting.mockResolvedValue({ format: 'webm', quality: 'medium', resolution: 'project', fitUnderBytes: 25 * MB })
    render(<ExportDialog isOpen={true} onClose={vi.fn()} />)

    await waitFor(() => expect(fileSize().value).toBe(String(25 * MB)))
    expect(screen.queryByLabelText('Under (MB)')).toBeNull()
  })

  it('restores a saved custom target into the Custom field', async () => {
    mockGetSetting.mockResolvedValue({ format: 'mp4', quality: 'medium', resolution: 'project', fitUnderBytes: 18_500_000 })
    render(<ExportDialog isOpen={true} onClose={vi.fn()} />)

    await waitFor(() => expect(fileSize().value).toBe('custom'))
    expect(customField().value).toBe('18.5')
  })

  it('reads a setting saved before ESCSUITE-609, or one out of range, as no limit', async () => {
    mockGetSetting.mockResolvedValue({ format: 'webm', quality: 'high', resolution: 'project', fitUnderBytes: 5 })
    render(<ExportDialog isOpen={true} onClose={vi.fn()} />)

    await waitFor(() => expect(quality().value).toBe('high'))
    expect(fileSize().value).toBe('off')
    fireEvent.click(advancedExport())
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
    expect(optionsOf(mockExportToWebM).fitUnderBytes).toBeUndefined()
  })

})

// ESCSUITE-632: the quick export beside Advanced options exports WebM at
// Medium quality and the project's size with no size limit, whatever Advanced
// holds. Its name says so, so it never shares the advanced button's name, and
// while a File size limit is chosen it is off and says why: a click on it
// would ignore the limit.
describe('ExportDialog — the quick export and a File size limit (ESCSUITE-632)', () => {
  const QUICK = 'Download WebM, Medium, no size limit'
  const QUICK_SECTION = /^Export Section \(0:01 - 0:04\), WebM, Medium, no size limit$/
  const QUICK_FULL = 'Export Full Video, WebM, Medium, no size limit'
  const LIMIT_REASON =
    'File size is set, and the quick export has no size limit. Export with the button under Advanced options, which keeps to it, or set File size to No limit.'
  // With a section, the button under Advanced options exports the section, so
  // the line must not send Export Full Video there.
  const LIMIT_REASON_SECTION =
    'File size is set, and the quick export has no size limit. The button under Advanced options keeps to it and exports the section. To export the full video, set File size to No limit.'
  const quickExport = () => screen.getByRole('button', { name: QUICK })
  const advancedWebM = () => screen.getByRole('button', { name: 'Download WebM' })
  const describedBy = (element: HTMLElement) =>
    (element.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')

  let originalAnchorClick: () => void

  beforeEach(() => {
    vi.clearAllMocks()
    originalAnchorClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = () => {}
    mockExportToWebM.mockReset()
    mockExportToWebM.mockResolvedValue(exported(new Blob()))
    mockExportToMP4.mockReset()
    mockExportToMP4.mockResolvedValue(exported(new Blob()))
    mockIsMP4ExportSupported.mockReset()
    mockIsMP4ExportSupported.mockResolvedValue({ video: true, audio: true })
    mockIsWebMExportSupported.mockReset()
    mockIsWebMExportSupported.mockResolvedValue({ video: true, audio: true })
    mockGetSetting.mockResolvedValue(undefined)
    resetStoreForTest()
    store().setProject({ ...store().project, name: 'Talk' })
    addClip('clip1', 0, 30)
  })

  afterEach(() => {
    HTMLAnchorElement.prototype.click = originalAnchorClick
  })

  it('names the quick export by what it exports, apart from the advanced button', async () => {
    await openAdvanced()

    const names = screen
      .getAllByRole('button', { name: /^Download (WebM|MP4|GIF)/ })
      .map((button) => button.getAttribute('aria-label') ?? button.textContent)
    expect(names).toEqual([QUICK, 'Download WebM'])
    // The words on screen stay short; the name starts with them.
    expect(quickExport()).toHaveTextContent(/^Download WebM$/)
    expect(screen.getByText(/^Quick export: WebM at Medium quality and the project’s size, with no size limit\./)).toBeVisible()
  })

  it('passes the quick button its fixed options, whatever Advanced holds', async () => {
    await openAdvanced()
    fireEvent.change(quality(), { target: { value: 'high' } })
    fireEvent.change(resolution(), { target: { value: '720p' } })

    fireEvent.click(quickExport())
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
    const quick = optionsOf(mockExportToWebM)
    expect(quick).toMatchObject({ format: 'webm', quality: 'medium', resolution: 'project' })
    expect(quick.fitUnderBytes).toBeUndefined()
    expect(quick.loudnessTarget).toBeUndefined()
  })

  it('passes the advanced button Advanced’s own settings', async () => {
    await openAdvanced()
    fireEvent.change(quality(), { target: { value: 'high' } })
    fireEvent.change(resolution(), { target: { value: '720p' } })

    fireEvent.click(advancedWebM())
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
    expect(optionsOf(mockExportToWebM)).toMatchObject({ format: 'webm', quality: 'high', resolution: '720p' })
  })

  it('turns the quick export off while a size is chosen, says why, and the advanced button keeps to it', async () => {
    await openAdvanced()
    fireEvent.change(fileSize(), { target: { value: String(10 * MB) } })

    expect(quickExport()).toBeDisabled()
    expect(quickExport()).toHaveAttribute('title', LIMIT_REASON)
    expect(screen.getByText(LIMIT_REASON)).toBeVisible()
    expect(describedBy(quickExport())).toContain(LIMIT_REASON)

    // Back to No limit and on again: the quick export is on, with nothing to explain.
    fireEvent.change(fileSize(), { target: { value: 'off' } })
    expect(quickExport()).toBeEnabled()
    expect(screen.queryByText(LIMIT_REASON)).toBeNull()
    fireEvent.change(fileSize(), { target: { value: String(10 * MB) } })

    fireEvent.click(quickExport())
    expect(advancedWebM()).toBeEnabled()
    fireEvent.click(advancedWebM())
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
    expect(optionsOf(mockExportToWebM)).toMatchObject({ format: 'webm', fitUnderBytes: 10 * MB })
  })

  it('keeps it off for a Custom size not yet typed', async () => {
    await openAdvanced()
    fireEvent.change(fileSize(), { target: { value: 'custom' } })
    expect(quickExport()).toBeDisabled()
  })

  it('keeps it off for a limit restored from the last export', async () => {
    mockGetSetting.mockResolvedValue({ format: 'mp4', quality: 'medium', resolution: 'project', fitUnderBytes: 25 * MB })
    render(<ExportDialog isOpen={true} onClose={vi.fn()} />)

    await waitFor(() => expect(fileSize().value).toBe(String(25 * MB)))
    expect(quickExport()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Download MP4' })).toBeEnabled()
  })

  it('leaves no enabled button with the name of the one a refused size turned off', async () => {
    await openAdvanced()
    fireEvent.change(fileSize(), { target: { value: 'custom' } })
    fireEvent.change(customField(), { target: { value: '1' } })

    expect(screen.getByTestId('export-fit-refusal')).toHaveTextContent(/^1 MB is too small for this export at 1920×1080/)
    const refused = advancedWebM()
    expect(refused).toBeDisabled()
    const sameName = screen.getAllByRole('button', { name: 'Download WebM' })
    expect(sameName).toEqual([refused])
    expect(quickExport()).toBeDisabled()
  })

  it('leaves GIF’s quick export alone: GIF has no size limit to ignore', async () => {
    await openAdvanced()
    fireEvent.change(fileSize(), { target: { value: String(10 * MB) } })
    fireEvent.click(screen.getByRole('radio', { name: /gif/i }))

    expect(quickExport()).toBeEnabled()
    expect(screen.queryByText(LIMIT_REASON)).toBeNull()
  })

  it('does the same for the section and full-video buttons', async () => {
    render(<ExportDialog isOpen={true} onClose={vi.fn()} timeRange={{ start: 1, end: 4 }} />)
    await settle()
    const section = () => screen.getByRole('button', { name: QUICK_SECTION })
    const full = () => screen.getByRole('button', { name: QUICK_FULL })
    expect(section()).toHaveTextContent(/^Export Section \(0:01 - 0:04\)$/)
    expect(full()).toHaveTextContent(/^Export Full Video$/)
    expect(section()).toBeEnabled()
    expect(full()).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: /advanced options/i }))
    fireEvent.change(fileSize(), { target: { value: String(10 * MB) } })
    for (const button of [section(), full()]) {
      expect(button).toBeDisabled()
      expect(describedBy(button)).toContain(LIMIT_REASON_SECTION)
      expect(button).toHaveAttribute('title', LIMIT_REASON_SECTION)
    }
    expect(screen.getByText(LIMIT_REASON_SECTION)).toBeVisible()
    expect(screen.queryByText(LIMIT_REASON)).toBeNull()

    fireEvent.change(fileSize(), { target: { value: 'off' } })
    fireEvent.click(section())
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
    expect(optionsOf(mockExportToWebM)).toMatchObject({
      format: 'webm',
      quality: 'medium',
      resolution: 'project',
      timeRange: { start: 1, end: 4 },
    })
    expect(optionsOf(mockExportToWebM).fitUnderBytes).toBeUndefined()
  })
})

describe('ExportDialog — a saved File size limit and the quick export (ESCSUITE-646)', () => {
  let originalAnchorClick: () => void
  // The store behind getSetting/setSetting, so a reopen reads what was saved.
  let stored: Record<string, unknown>

  const quickButton = () => screen.getAllByRole('button', { name: /^(download|export) webm/i })[0]
  const reopen = async () => {
    const view = render(<ExportDialog isOpen={true} onClose={vi.fn()} />)
    await settle()
    return view
  }

  beforeEach(() => {
    vi.clearAllMocks()
    originalAnchorClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = () => {}
    mockExportToWebM.mockReset()
    mockExportToWebM.mockResolvedValue(exported(new Blob()))
    mockIsMP4ExportSupported.mockReset()
    mockIsMP4ExportSupported.mockResolvedValue({ video: true, audio: true })
    mockIsWebMExportSupported.mockReset()
    mockIsWebMExportSupported.mockResolvedValue({ video: true, audio: true })
    stored = {}
    mockGetSetting.mockImplementation((async (key: string) => stored[key]) as () => Promise<unknown>)
    mockSetSetting.mockImplementation(async (key: string, value: unknown) => {
      stored[key] = value
    })
    resetStoreForTest()
    store().setProject({ ...store().project, name: 'Talk' })
    addClip('clip1', 0, 30)
  })

  afterEach(() => {
    HTMLAnchorElement.prototype.click = originalAnchorClick
    mockGetSetting.mockReset()
    mockGetSetting.mockResolvedValue(undefined)
    mockSetSetting.mockReset()
    mockSetSetting.mockResolvedValue(undefined)
  })

  /** Export once with a 25 MB limit from Advanced options, then close the dialog. */
  async function exportWithLimit() {
    const first = render(<ExportDialog isOpen={true} onClose={vi.fn()} />)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /advanced options/i }))
    fireEvent.change(fileSize(), { target: { value: String(25 * MB) } })
    fireEvent.click(advancedExport())
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
    await settle()
    first.unmount()
  }

  it('restores No limit, with the quick button enabled, after a quick export with No limit', async () => {
    await exportWithLimit()
    expect(stored.lastExportSettings).toMatchObject({ fitUnderBytes: 25 * MB })

    const second = await reopen()
    expect(fileSize().value).toBe(String(25 * MB))
    expect(quickButton()).toBeDisabled()
    fireEvent.change(fileSize(), { target: { value: 'off' } })
    expect(quickButton()).toBeEnabled()
    fireEvent.click(quickButton())
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(2))
    await settle()
    second.unmount()

    // Only the limit is cleared; the rest of what the Advanced export saved stays.
    expect(stored.lastExportSettings).toMatchObject({ format: 'webm', quality: 'medium', resolution: 'project' })
    expect(stored.lastExportSettings).not.toHaveProperty('fitUnderBytes')

    await reopen()
    expect(fileSize().value).toBe('off')
    expect(quickButton()).toBeEnabled()
  })

  it('keeps the saved limit when No limit is picked and the dialog is closed without exporting', async () => {
    await exportWithLimit()
    const second = await reopen()
    fireEvent.change(fileSize(), { target: { value: 'off' } })
    second.unmount()

    expect(stored.lastExportSettings).toMatchObject({ fitUnderBytes: 25 * MB })
    await reopen()
    expect(fileSize().value).toBe(String(25 * MB))
    expect(quickButton()).toBeDisabled()
  })

  it('restores the limit an Advanced export saved on the next open', async () => {
    await exportWithLimit()
    await reopen()
    expect(fileSize().value).toBe(String(25 * MB))
    expect(quickButton()).toBeDisabled()
  })

  it('keeps a saved limit when the quick export runs with GIF chosen, the limit unchanged', async () => {
    // GIF has no File size target, so the quick button is on while a limit
    // carried over from a video format is still chosen; the user never picked
    // No limit, so the quick export leaves the saved limit as it was.
    stored.lastExportSettings = { format: 'gif', quality: 'medium', resolution: '480p', fitUnderBytes: 25 * MB }
    const view = await reopen()
    expect(quickButton()).toBeEnabled()
    fireEvent.click(quickButton())
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
    await settle()
    view.unmount()

    expect(stored.lastExportSettings).toMatchObject({ format: 'gif', fitUnderBytes: 25 * MB })
    expect(mockSetSetting).not.toHaveBeenCalledWith('lastExportSettings', expect.anything())
  })

  it('still exports when the saved settings cannot be read back to clear the limit', async () => {
    await exportWithLimit()
    const second = await reopen()
    fireEvent.change(fileSize(), { target: { value: 'off' } })
    // The dialog's open has read the settings; the quick export's read fails.
    mockGetSetting.mockImplementation((async (key: string) => {
      if (key === 'lastExportSettings') throw new Error('storage unavailable')
      return stored[key]
    }) as () => Promise<unknown>)
    fireEvent.click(quickButton())
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(2))
    await settle()
    second.unmount()

    // Nothing was cleared, and the failed read surfaced no error of its own.
    expect(stored.lastExportSettings).toMatchObject({ fitUnderBytes: 25 * MB })
  })
})
