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

  it('leaves the primary download without a target', async () => {
    await openAdvanced()
    fireEvent.change(fileSize(), { target: { value: String(10 * MB) } })

    fireEvent.click(screen.getAllByRole('button', { name: /download webm/i })[0])
    await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
    expect(optionsOf(mockExportToWebM).fitUnderBytes).toBeUndefined()
  })
})
