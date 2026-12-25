import { applyEditorBlock } from '../../app/editorBlock'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import { setSingleKeyShortcuts } from '@escapesuite/shared/utils'
import { ExportDialog } from './ExportDialog'
import { ExportAbortedError, ExportError } from '../../core/exporter'
import {
  EXPORT_NO_VIDEO_CODEC_REASON,
  MP4_NO_CODEC_REASON,
  exportedWithoutSoundReason,
  mp4OutputSizeReason,
  noAudioNote,
} from '../../core/exportTypes'
import type { ExportFormatSupport } from '../../core/exportTypes'
import { installWebCodecsDoubles } from '../../test/doubles/webcodecs'
import { pretendElementsAreVisible } from '../../test/doubles/layout'
import { useEditorStore } from '../../store/projectStore'
import { resetStoreForTest, store, addClip } from '../../test/fixtures/projectStore'
import type { ExportProgress } from '../../store/types'
import styles from './ExportDialog.module.css'
import { lastObjectUrl } from '../../test/objectUrls'
import { disposeLiveExport } from './liveExport'
import { ANNOUNCE_INTERVAL_MS } from './progressAnnouncement'
import { ErrorBoundary } from '@escapesuite/shared/components'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The exporter itself is driven by its own suite; here it is a scripted
// collaborator. The real error classes come through importOriginal so the
// dialog's instanceof checks are the ones production runs.
const { mockExportToWebM, mockExportToMP4, mockExportToGIF, mockIsMP4ExportSupported, mockIsWebMExportSupported } = vi.hoisted(() => ({
  mockExportToWebM: vi.fn(),
  mockExportToMP4: vi.fn(),
  mockExportToGIF: vi.fn(),
  // ESCSUITE-175: a real asynchronous probe answering two questions, the shape
  // WebM's has had since ESCSUITE-22/29.
  mockIsMP4ExportSupported: vi.fn((): Promise<ExportFormatSupport> => Promise.resolve({ video: true, audio: true })),
  mockIsWebMExportSupported: vi.fn(() => Promise.resolve({ video: true, audio: true })),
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
  mockSetSetting: vi.fn(() => Promise.resolve()),
}))

vi.mock('../../core/storage', () => ({
  getSetting: mockGetSetting,
  setSetting: mockSetSetting,
  // resetStoreForTest() below drives the real store's resetProject(), which
  // calls this to free a torn-down source's thumbnailUrl (ESCSUITE-113) —
  // nothing here exercises it directly, so a quiet no-op is enough.
  revokeSourceThumbnails: vi.fn(),
}))

const { mockSendMessage } = vi.hoisted(() => ({ mockSendMessage: vi.fn() }))
vi.mock('../../utils/integration', () => ({ sendMessage: mockSendMessage }))

const { mockAnalytics } = vi.hoisted(() => ({
  mockAnalytics: {
    exportStarted: vi.fn(),
    exportCompleted: vi.fn(),
    exportFailed: vi.fn(),
  },
}))
vi.mock('../../utils/analytics', () => ({ analytics: mockAnalytics }))

type ExportArgs = [
  unknown, // clips
  unknown, // sourceVideos
  { format: string; quality: string; resolution: string; fps?: number; timeRange?: { start: number; end: number }; loudnessTarget?: number },
  (p: ExportProgress) => void,
  unknown, // tracks
  AbortSignal,
  { width: number; height: number },
]

/** What the three exporters resolve with since ESCSUITE-175. */
const exported = (blob: Blob, audio = true) => ({ blob, audio })

const webmArgs = () => mockExportToWebM.mock.calls[0] as unknown as ExportArgs
const mp4Args = () => mockExportToMP4.mock.calls[0] as unknown as ExportArgs
const gifArgs = () => mockExportToGIF.mock.calls[0] as unknown as ExportArgs

const advancedToggle = () => screen.getByRole('button', { name: /advanced options/i })
const primaryExport = () => screen.getByRole('button', { name: /download webm/i })
const advancedExport = () => {
  const buttons = screen.getAllByRole('button', { name: /download (webm|mp4|gif)/i })
  return buttons[buttons.length - 1]
}
const gifRadio = () => screen.getByRole('radio', { name: /gif/i })
/**
 * The dialog's one announcement channel (ESCSUITE-215). Visually hidden, and
 * deliberately not the only place its text appears, so it is found by its
 * class rather than by what it says.
 */
const liveRegion = () => document.querySelector<HTMLElement>(`.${styles.srOnly}`)
const fpsSelect = () => screen.getByLabelText(/frames per second/i)
const resolutionSelect = () => screen.getByLabelText('Resolution') as HTMLSelectElement
const resolutionOptions = () => Array.from(resolutionSelect().options, (option) => option.textContent)
// ESCSUITE-632: each quick export's accessible name says what it exports after its words.
const QUICK_DOWNLOAD_WEBM = 'Download WebM, Medium, no size limit'
const QUICK_FULL_VIDEO = 'Export Full Video, WebM, Medium, no size limit'
const quickSection = (range: string) => `Export Section (${range}), WebM, Medium, no size limit`
/**
 * Replace the default media clip with one whose source is an image, so the
 * timeline has nothing that could carry sound.
 */
const useImageOnlyTimeline = () => {
  store().removeClipFromTimeline('clip1')
  store().addSourceVideo({
    id: 'image1',
    name: 'still.png',
    duration: 5,
    width: 640,
    height: 360,
    frameRate: 0,
    mimeType: 'image/png',
    size: 100,
    mediaType: 'image',
  })
  store().addClipToTimeline(
    { id: 'imageClip', sourceVideoId: 'image1', name: 'imageClip', startTime: 0, endTime: 5, duration: 5 },
    undefined,
    0
  )
}

/** Open Advanced options and choose GIF. */
const chooseGif = () => {
  fireEvent.click(advancedToggle())
  fireEvent.click(gifRadio())
}

/** Let the export promise chain settle without waiting on a real timer. */
async function settle() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('ExportDialog', () => {
  // A completed export schedules its own close two seconds later. Those timers
  // outlive the test that started them, so every test gets a fresh spy rather
  // than sharing one a stale timer could fire.
  let onClose: () => void
  // Every successful export clicks a download anchor, which jsdom answers with
  // a "Not implemented: navigation" warning. Record the clicks instead.
  let clickedLinks: HTMLAnchorElement[]
  let originalAnchorClick: () => void

  beforeEach(() => {
    vi.clearAllMocks()
    onClose = vi.fn()
    clickedLinks = []
    originalAnchorClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clickedLinks.push(this)
    }
    mockExportToWebM.mockReset()
    mockExportToWebM.mockResolvedValue(exported(new Blob()))
    mockExportToMP4.mockReset()
    mockExportToMP4.mockResolvedValue(exported(new Blob()))
    mockExportToGIF.mockReset()
    mockExportToGIF.mockResolvedValue(
      exported(new Blob([new Uint8Array(1234)], { type: 'image/gif' }), false)
    )
    mockSendMessage.mockReset()
    mockIsMP4ExportSupported.mockReset()
    mockIsMP4ExportSupported.mockResolvedValue({ video: true, audio: true })
    mockIsWebMExportSupported.mockReset()
    mockIsWebMExportSupported.mockResolvedValue({ video: true, audio: true })
    mockGetSetting.mockResolvedValue(undefined)

    resetStoreForTest()
    store().setProject({ ...store().project, name: 'Test Project' })
    addClip('clip1', 0, 5)
  })

  afterEach(() => {
    HTMLAnchorElement.prototype.click = originalAnchorClick
    vi.useRealTimers()
  })

  describe('rendering', () => {
    it('does not render when isOpen is false', () => {
      render(<ExportDialog isOpen={false} onClose={onClose} />)

      expect(screen.queryByText('Export Video')).not.toBeInTheDocument()
    })

    it('renders a modal dialog when isOpen is true', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
      expect(screen.getByText('Export Video')).toBeInTheDocument()
      expect(primaryExport()).toBeEnabled()
    })

    it('keeps the format, quality and resolution controls behind the advanced toggle', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      expect(advancedToggle()).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByText('WebM (VP9 + Opus)')).not.toBeInTheDocument()
      expect(screen.queryByText('MP4 (H.264 + AAC)')).not.toBeInTheDocument()
      expect(screen.queryByText('GIF (256 colours, no audio)')).not.toBeInTheDocument()

      fireEvent.click(advancedToggle())

      expect(advancedToggle()).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByText('WebM (VP9 + Opus)')).toBeInTheDocument()
      expect(screen.getByText('MP4 (H.264 + AAC)')).toBeInTheDocument()
      expect(screen.getByText('GIF (256 colours, no audio)')).toBeInTheDocument()
      expect(screen.getByText('Low (faster export)')).toBeInTheDocument()
      expect(screen.getByText('Medium')).toBeInTheDocument()
      expect(screen.getByText('High (slower export)')).toBeInTheDocument()
      expect(screen.getByText('1080p — 1920×1080')).toBeInTheDocument()
      expect(screen.getByText('720p — 1280×720')).toBeInTheDocument()
      expect(screen.getByText('480p — 854×480')).toBeInTheDocument()
    })

    it('offers the project resolution from the store', () => {
      store().setProjectResolution(1280, 720)
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(advancedToggle())

      expect(screen.getByText('Project — 1280×720')).toBeInTheDocument()
    })

    it('prints every preset\'s dimensions against the project\'s own aspect, ESCSUITE-111', () => {
      // A preset follows the *project's* aspect (ESCSUITE-94), so its
      // dimensions are printed beside its name: "4:3 720p" is 960×720.
      store().setProjectResolution(1440, 1080)
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(advancedToggle())

      expect(resolutionOptions()).toEqual([
        'Project — 1440×1080',
        '1080p — 1440×1080',
        '720p — 960×720',
        '480p — 640×480',
      ])
    })

    // ESCSUITE-637: on a project taller than wide a preset is the short side,
    // so "720p" of a 9:16 project is 720×1280, and "1080p" (1080×1920, the
    // project itself) is not listed twice. It used to read 1080p — 608×1080,
    // 720p — 406×720 and 480p — 270×480.
    it('scales the presets\' short side on a portrait project and lists the project size once', () => {
      store().setProjectResolution(1080, 1920)
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(advancedToggle())

      expect(resolutionOptions()).toEqual([
        'Project — 1080×1920',
        '720p — 720×1280',
        '480p — 480×854',
      ])
    })

    it('keeps every preset on a square project', () => {
      store().setProjectResolution(1080, 1080)
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(advancedToggle())

      expect(resolutionOptions()).toEqual([
        'Project — 1080×1080',
        '1080p — 1080×1080',
        '720p — 720×720',
        '480p — 480×480',
      ])
    })

    it('shows a saved preset equal to a portrait project as Project, and keeps it saved', async () => {
      // "1080p" saved on a landscape project means 1080×1920 here, the project
      // itself, which the list shows as Project. The saved value is left as it
      // is, so the next landscape project still opens at 1080p.
      store().setProjectResolution(1080, 1920)
      mockGetSetting.mockResolvedValue({ format: 'webm', quality: 'high', resolution: '1080p' })
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      expect(await screen.findByDisplayValue('High (slower export)')).toBeInTheDocument()
      expect(resolutionSelect()).toHaveValue('project')
      expect(screen.getByDisplayValue('Project — 1080×1920')).toBeInTheDocument()

      fireEvent.click(advancedExport())

      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
      expect(webmArgs()[2].resolution).toBe('1080p')
      expect(mockSetSetting).toHaveBeenCalledWith('lastExportSettings', expect.objectContaining({ resolution: '1080p' }))
    })

    it('shows a GIF 720p carried to MP4 on a 720×1280 project as Project', async () => {
      store().setProjectResolution(720, 1280)
      mockGetSetting.mockResolvedValue({ format: 'gif', quality: 'high', resolution: '720p' })
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      // GIF keeps its own list, 720p included: it has no Project entry.
      await waitFor(() => expect(gifRadio()).toBeChecked())
      expect(resolutionSelect()).toHaveValue('720p')
      expect(resolutionOptions()).toEqual(['720p — 720×1280', '480p — 480×854', '360p — 360×640'])

      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))

      // 720p is the project itself, so it is not listed; 1080p is larger and stays.
      expect(resolutionOptions()).toEqual(['Project — 720×1280', '1080p — 1080×1920', '480p — 480×854'])
      expect(resolutionSelect()).toHaveValue('project')
    })

    it('mentions background-tab encoding only where MP4 is available', async () => {
      const { unmount } = render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()
      // Softened (ESCSUITE-153/29 review, MINOR-4): this is a hedge, not a
      // guarantee — a decode worker that fails to start falls back to the
      // same throttled-in-background element path WebM always uses.
      expect(
        screen.getByText(/MP4 exports keep encoding in a background tab when the decoder is available/)
      ).toBeInTheDocument()
      unmount()

      mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(screen.queryByText(/MP4 exports keep encoding/)).not.toBeInTheDocument()
    })

    it('disables the MP4 choice in a browser that cannot encode it', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      fireEvent.click(advancedToggle())

      expect(screen.getByRole('radio', { name: /mp4/i })).toBeDisabled()
      expect(screen.getByText('Not supported in this browser')).toBeInTheDocument()
    })

    // ESCSUITE-237: a refusal at this output size, from a browser that encodes
    // H.264 at 1280x720, is the size's fault — said as such, in the main body
    // and on the radio, instead of claiming the browser has no H.264.
    it('names the output size, not the browser, when MP4 is refused at this size only', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({
        video: false,
        audio: true,
        outputSizeReason: mp4OutputSizeReason(64, 8),
      })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(screen.getByText(mp4OutputSizeReason(64, 8))).toBeInTheDocument()
      expect(screen.queryByText(MP4_NO_CODEC_REASON)).not.toBeInTheDocument()
      // WebM still works, which is what the sentence promises.
      expect(primaryExport()).toBeEnabled()

      fireEvent.click(advancedToggle())
      expect(screen.getByRole('radio', { name: /mp4/i })).toBeDisabled()
      expect(screen.getByText('Not supported at this output size')).toBeInTheDocument()
      expect(screen.queryByText('Not supported in this browser')).not.toBeInTheDocument()
    })

    it('names the output size as too large when MP4 is refused at a size with no side under 16', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({
        video: false,
        audio: true,
        outputSizeReason: mp4OutputSizeReason(7680, 4320),
      })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(
        screen.getByText('The output size 7680×4320 is too large for H.264 in this browser; WebM and GIF are unaffected.')
      ).toBeInTheDocument()
      expect(screen.queryByText(MP4_NO_CODEC_REASON)).not.toBeInTheDocument()
      fireEvent.click(advancedToggle())
      expect(screen.getByText('Not supported at this output size')).toBeInTheDocument()
    })

    it('switches the advanced button label with the chosen format', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())

      expect(screen.getAllByRole('button', { name: /download webm/i })).toHaveLength(2)

      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))

      expect(screen.getByRole('button', { name: /download mp4/i })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /download webm/i })).toBeInTheDocument()
    })

    // ESCSUITE-635: the three radios used to sit in an unnamed div.
    it('puts the format radios in a radio group named Format', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())

      const group = screen.getByRole('radiogroup', { name: 'Format' })
      expect(within(group).getAllByRole('radio')).toHaveLength(3)
      expect(within(group).getByRole('radio', { name: /webm/i })).toBeInTheDocument()
      expect(within(group).getByRole('radio', { name: /mp4/i })).toBeInTheDocument()
      expect(within(group).getByRole('radio', { name: /gif/i })).toBeInTheDocument()
    })

    it('moves the selection between the format radios', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())

      const webm = screen.getByRole('radio', { name: /webm/i })
      const mp4 = screen.getByRole('radio', { name: /mp4/i })
      expect(webm).toBeChecked()

      fireEvent.click(mp4)
      expect(mp4).toBeChecked()
      expect(webm).not.toBeChecked()
    })

    // Coverage round: the test above only ever fires the MP4 radio's own
    // onChange (webm is already selected by default, so switching away from
    // it never exercises webm's). Switching to MP4 and back exercises both,
    // and the Advanced export (effective format, and the setting persisted
    // for next time) confirms the switch actually took, not just the radio's
    // own `checked` state.
    it('switches back to WebM after MP4, and the Advanced export reflects it', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())

      const webm = screen.getByRole('radio', { name: /webm/i })
      const mp4 = screen.getByRole('radio', { name: /mp4/i })

      fireEvent.click(mp4)
      expect(mp4).toBeChecked()

      fireEvent.click(webm)
      expect(webm).toBeChecked()
      expect(mp4).not.toBeChecked()

      fireEvent.click(advancedExport())

      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
      expect(mockExportToMP4).not.toHaveBeenCalled()
      expect(mockSetSetting).toHaveBeenCalledWith(
        'lastExportSettings',
        expect.objectContaining({ format: 'webm' })
      )
    })
  })

  // ESCSUITE-22/29: isWebMExportSupported() is a real codec probe now, so the
  // dialog has three states — both formats possible (the `rendering` suite
  // above exercises this one throughout), only one, or neither — and each
  // says so before the user can click into a dead end.
  describe('browser support', () => {
    it('offers both formats when both can be exported', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(primaryExport()).toBeEnabled()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('disables WebM with its own reason when only MP4 can be exported, leaving MP4 reachable', async () => {
      mockIsWebMExportSupported.mockResolvedValue({ video: false, audio: true })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(primaryExport()).toBeDisabled()
      expect(primaryExport()).toHaveAttribute('title', 'This browser cannot encode WebM video — Chrome or Edge can.')
      expect(
        screen.getByText(/This browser cannot encode WebM video.*Choose MP4 under Advanced options to export anyway\./)
      ).toBeInTheDocument()
      // Not the "neither" sentence — MP4 is still available.
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()

      fireEvent.click(advancedToggle())
      expect(screen.getByRole('radio', { name: /webm/i })).toBeDisabled()
      expect(screen.getByRole('radio', { name: /mp4/i })).toBeEnabled()

      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))
      fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))

      await waitFor(() => expect(mockExportToMP4).toHaveBeenCalledTimes(1))
    })

    it('disables both formats with one sentence, in the main body, when neither can be exported', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
      mockIsWebMExportSupported.mockResolvedValue({ video: false, audio: true })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(screen.getByRole('alert')).toHaveTextContent(
        'Exporting needs WebCodecs, which this browser does not provide. Chrome or Edge can export this project.'
      )
      expect(primaryExport()).toBeDisabled()

      // Not hidden behind the collapsed Advanced panel.
      expect(advancedToggle()).toHaveAttribute('aria-expanded', 'false')
    })

    // Review round 1, MAJOR 1: the primary buttons were disabled, but the
    // Advanced "Download {format}" button was gated on `clips.length === 0`
    // alone — one click into the panel the dialog itself points you at
    // ("Advanced options") reached a button that still ran the failing
    // export.
    it('disables the Advanced download button too, with the same sentence, when neither format can be exported', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
      mockIsWebMExportSupported.mockResolvedValue({ video: false, audio: true })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()
      fireEvent.click(advancedToggle())

      const advanced = advancedExport()
      expect(advanced).toBeDisabled()
      expect(advanced).toHaveAttribute(
        'title',
        'Exporting needs WebCodecs, which this browser does not provide. Chrome or Edge can export this project.'
      )
      fireEvent.click(advanced)
      expect(mockExportToWebM).not.toHaveBeenCalled()
    })

    // Review round 2: `effectiveAdvancedFormat`'s `&& mp4Supported` operand is
    // only reached when `advancedOptions.format === 'mp4'` — the test above
    // never selects MP4, so it always short-circuits before touching this
    // operand. A restored `{format:'mp4'}` setting does select it, and in a
    // browser with neither format is exactly the dangerous case: without this
    // operand, `effectiveAdvancedFormat` would read 'mp4' regardless of
    // `mp4Supported`, `advancedBlockedReason` would resolve to `null` (it is
    // only ever `webmBlockedReason`, and only when the effective format is
    // 'webm'), and the dialog would open straight onto an enabled
    // "Download MP4" that `handleExport` itself would still run as WebM
    // (its own, separate fallback) — into `exportWebM.ts`'s
    // "requires WebCodecs API" throw, in the one browser this ticket exists
    // to warn before any click.
    it('disables the Advanced button for a restored MP4 setting when neither format can be exported', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
      mockIsWebMExportSupported.mockResolvedValue({ video: false, audio: true })
      mockGetSetting.mockResolvedValue({ format: 'mp4', quality: 'medium', resolution: 'project' })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      // Labelled from the effective format, 'webm' — the primary button
      // reads "Download WebM" too, so `advancedExport()` picks this one
      // specifically (ESCSUITE-182).
      await waitFor(() => expect(advancedExport()).toHaveTextContent('Download WebM'))
      const advanced = advancedExport()
      expect(advanced).toBeDisabled()
      expect(advanced).toHaveAttribute(
        'title',
        'Exporting needs WebCodecs, which this browser does not provide. Chrome or Edge can export this project.'
      )
      fireEvent.click(advanced)
      expect(mockExportToWebM).not.toHaveBeenCalled()
      expect(mockExportToMP4).not.toHaveBeenCalled()
    })

    it('probes at the resolution the selected preset will actually export, not the raw project size', async () => {
      store().setProjectResolution(1920, 1080)
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(mockIsWebMExportSupported).toHaveBeenCalledWith(1920, 1080)
      mockIsWebMExportSupported.mockClear()

      // Switching to the 720p preset re-probes at 720p's own dimensions —
      // the ones `exportToWebM` will actually configure the encoder at —
      // rather than leaving the stale 1080p answer in place.
      fireEvent.click(advancedToggle())
      fireEvent.change(screen.getByDisplayValue('Project — 1920×1080'), { target: { value: '720p' } })
      await settle()

      expect(mockIsWebMExportSupported).toHaveBeenCalledWith(1280, 720)
    })

    it('probes once per dialog open, not once per render', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()
      expect(mockIsWebMExportSupported).toHaveBeenCalledTimes(1)

      // Neither toggling the disclosure nor changing quality/format touches
      // the probe's own dependencies (isOpen, project size, resolution
      // preset), so re-rendering for these must not re-probe.
      fireEvent.click(advancedToggle())
      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))
      fireEvent.change(screen.getByDisplayValue('Medium'), { target: { value: 'high' } })
      await settle()

      expect(mockIsWebMExportSupported).toHaveBeenCalledTimes(1)
    })

    // ESCSUITE-175: MP4's own probe. Everything below is the MP4 half of the
    // three states above — before this ticket `isMP4ExportSupported()` was a
    // synchronous globals read, so a browser with WebCodecs and no H.264
    // encoder was offered MP4 and discovered the truth mid-export, and a
    // browser with no AAC encoder (Firefox 155) exported a silent file with
    // nothing but a console.warn to show for it.
    it('refuses MP4 with its own reason when this browser cannot encode H.264', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      // Said in the main body, before the Advanced disclosure is opened — the
      // ESCSUITE-22 shape, now for MP4 too.
      expect(screen.getByText(MP4_NO_CODEC_REASON)).toBeInTheDocument()
      expect(advancedToggle()).toHaveAttribute('aria-expanded', 'false')
      // WebM still works, which is what the sentence promises.
      expect(primaryExport()).toBeEnabled()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()

      fireEvent.click(advancedToggle())
      expect(screen.getByRole('radio', { name: /mp4/i })).toBeDisabled()
      expect(screen.getByRole('radio', { name: /webm/i })).toBeEnabled()
    })

    it('says MP4 will have no sound, up front, when this browser has no AAC encoder', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({ video: true, audio: false })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(screen.getByText(noAudioNote('mp4'))).toBeInTheDocument()
      // Still offered: a silent MP4 is a legitimate thing to want, and the
      // note says what the trade is.
      expect(screen.queryByText(MP4_NO_CODEC_REASON)).not.toBeInTheDocument()
      fireEvent.click(advancedToggle())
      expect(screen.getByRole('radio', { name: /mp4/i })).toBeEnabled()
      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))
      expect(screen.getByRole('button', { name: /download mp4/i })).toBeEnabled()
    })

    it('drops the no-sound note while GIF is selected — GIF has its own', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({ video: true, audio: false })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()
      expect(screen.getByText(noAudioNote('mp4'))).toBeInTheDocument()

      chooseGif()

      // Two sentences about sound, one of which is about a format that is not
      // being exported, is one too many.
      expect(screen.queryByText(noAudioNote('mp4'))).not.toBeInTheDocument()
      expect(
        screen.getByText(/GIF export needs this tab visible and has no sound/)
      ).toBeInTheDocument()
    })

    it('says nothing about sound when this browser can encode AAC', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(screen.queryByText(noAudioNote('mp4'))).not.toBeInTheDocument()
    })

    // ESCSUITE-175 fix round: WebM gets the same up-front note MP4 does, for the
    // same reason — a browser with VP9 and no Opus encoder exports a silent
    // WebM, and WebM is the dialog's *default* format.
    it('says WebM will have no sound, up front, when this browser has no Opus encoder', async () => {
      mockIsWebMExportSupported.mockResolvedValue({ video: true, audio: false })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(screen.getByText(noAudioNote('webm'))).toBeInTheDocument()
      expect(screen.queryByText(noAudioNote('mp4'))).not.toBeInTheDocument()
      // Still offered — it is the primary button.
      expect(primaryExport()).toBeEnabled()
    })

    it('says nothing about WebM sound when this browser can encode Opus', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(screen.queryByText(noAudioNote('webm'))).not.toBeInTheDocument()
    })

    // A browser with no AudioEncoder at all: both notes appear, and neither
    // claims the other format keeps the sound, because neither does.
    it('drops the way-out clause from both notes when no format has sound', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({ video: true, audio: false })
      mockIsWebMExportSupported.mockResolvedValue({ video: true, audio: false })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(screen.getByText(noAudioNote('mp4', false))).toBeInTheDocument()
      expect(screen.getByText(noAudioNote('webm', false))).toBeInTheDocument()
      expect(screen.queryByText(noAudioNote('mp4'))).not.toBeInTheDocument()
      expect(screen.queryByText(noAudioNote('webm'))).not.toBeInTheDocument()
    })

    it('keeps no silent-format note at all while GIF is selected', async () => {
      mockIsWebMExportSupported.mockResolvedValue({ video: true, audio: false })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()
      expect(screen.getByText(noAudioNote('webm'))).toBeInTheDocument()

      chooseGif()

      expect(screen.queryByText(noAudioNote('webm'))).not.toBeInTheDocument()
    })

    it('says neither video format can be encoded when WebCodecs is present but its codecs are not', async () => {
      // Distinct from the "no WebCodecs at all" alert above: the globals are
      // here, so that sentence would be a lie. The e2e `Codec Not Supported`
      // fixture is exactly this browser.
      const codecs = installWebCodecsDoubles()
      try {
        mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
        mockIsWebMExportSupported.mockResolvedValue({ video: false, audio: true })
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        await settle()

        expect(screen.getByRole('alert')).toHaveTextContent(EXPORT_NO_VIDEO_CODEC_REASON)
        expect(screen.getByRole('alert')).not.toHaveTextContent(
          'Exporting needs WebCodecs, which this browser does not provide'
        )
        // One sentence, not two per-format ones.
        expect(screen.queryByText(MP4_NO_CODEC_REASON)).not.toBeInTheDocument()
        expect(primaryExport()).toBeDisabled()
      } finally {
        codecs.uninstall()
      }
    })

    it('probes MP4 at the resolution the selected preset will actually export', async () => {
      store().setProjectResolution(1920, 1080)
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(mockIsMP4ExportSupported).toHaveBeenCalledWith(1920, 1080)
      expect(mockIsMP4ExportSupported).toHaveBeenCalledTimes(1)
      mockIsMP4ExportSupported.mockClear()

      fireEvent.click(advancedToggle())
      fireEvent.change(screen.getByDisplayValue('Project — 1920×1080'), { target: { value: '720p' } })
      await settle()

      expect(mockIsMP4ExportSupported).toHaveBeenCalledWith(1280, 720)
    })

    it('does not let a stale MP4 probe from an earlier open overwrite a later one', async () => {
      let resolveStale!: (support: { video: boolean; audio: boolean }) => void
      mockIsMP4ExportSupported.mockReturnValueOnce(
        new Promise<{ video: boolean; audio: boolean }>((resolve) => {
          resolveStale = resolve
        })
      )
      const { rerender } = render(<ExportDialog isOpen={true} onClose={onClose} />)

      rerender(<ExportDialog isOpen={false} onClose={onClose} />)
      rerender(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()
      expect(screen.queryByText(noAudioNote('mp4'))).not.toBeInTheDocument()

      resolveStale({ video: false, audio: false })
      await settle()

      expect(screen.queryByText(noAudioNote('mp4'))).not.toBeInTheDocument()
      expect(screen.queryByText(MP4_NO_CODEC_REASON)).not.toBeInTheDocument()
    })

    // Review round 1, MAJOR 2(a): the `cancelled` guard in the probe's effect
    // cleanup is the ESCSUITE-98 run-identity shape — without it, a probe
    // started by an earlier open can still overwrite a later one's answer
    // once it finally resolves.
    it('does not let a stale probe from an earlier open overwrite a later one', async () => {
      let resolveStale!: (support: { video: boolean; audio: boolean }) => void
      mockIsWebMExportSupported.mockReturnValueOnce(
        new Promise<{ video: boolean; audio: boolean }>((resolve) => {
          resolveStale = resolve
        })
      )
      const { rerender } = render(<ExportDialog isOpen={true} onClose={onClose} />)

      // Close before the first probe ever resolves.
      rerender(<ExportDialog isOpen={false} onClose={onClose} />)

      // Reopen; the second probe (the default mock) resolves true.
      rerender(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()
      expect(primaryExport()).toBeEnabled()

      // The stale first probe now resolves false. It must not undo the
      // current (correct) answer.
      resolveStale({ video: false, audio: true })
      await settle()

      expect(primaryExport()).toBeEnabled()
    })
  })

  describe('closing', () => {
    it('closes from the Cancel button', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))

      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('closes from the × button', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(screen.getByRole('button', { name: '×' }))

      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('closes when the backdrop is clicked but not the dialog itself', () => {
      const { container } = render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(screen.getByRole('dialog'))
      expect(onClose).not.toHaveBeenCalled()

      fireEvent.click(container.querySelector(`.${styles.overlay}`)!)
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('closes on Escape without letting the editor shortcuts see the key', () => {
      const editorShortcuts = vi.fn()
      document.addEventListener('keydown', editorShortcuts)
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)

        fireEvent.keyDown(document, { key: 'Escape' })

        expect(onClose).toHaveBeenCalledTimes(1)
        expect(editorShortcuts).not.toHaveBeenCalled()
      } finally {
        document.removeEventListener('keydown', editorShortcuts)
      }
    })
  })

  describe('focus handling', () => {
    let restoreVisibility: () => void

    beforeEach(() => {
      restoreVisibility = pretendElementsAreVisible()
    })

    afterEach(() => {
      restoreVisibility()
    })

    it('moves focus into the dialog when it opens and back out when it closes', () => {
      const opener = document.createElement('button')
      document.body.appendChild(opener)
      opener.focus()

      const { rerender } = render(<ExportDialog isOpen={true} onClose={onClose} />)
      expect(screen.getByRole('button', { name: '×' })).toHaveFocus()

      rerender(<ExportDialog isOpen={false} onClose={onClose} />)
      expect(opener).toHaveFocus()

      opener.remove()
    })

    it('cycles focus forwards at the end of the dialog', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      const cancel = screen.getByRole('button', { name: /cancel/i })
      cancel.focus()

      fireEvent.keyDown(document, { key: 'Tab' })

      expect(screen.getByRole('button', { name: '×' })).toHaveFocus()
    })

    it('cycles focus backwards at the start of the dialog', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      screen.getByRole('button', { name: '×' }).focus()

      fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })

      expect(screen.getByRole('button', { name: /cancel/i })).toHaveFocus()
    })

    it('cycles focus backwards from the dialog container itself', () => {
      // The container is `tabIndex={-1}`: not in the tab order, but a click on
      // the dialog's own padding — or on any of the non-focusable content
      // inside it — parks focus here. Shift+Tab from that position used to fall
      // through every arm of the trap (`active` is neither the first control
      // nor outside the dialog), so the browser walked focus backwards *out* of
      // an `aria-modal` dialog and onto the editor behind it.
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      const dialog = screen.getByRole('dialog')
      dialog.focus()
      expect(dialog).toHaveFocus()

      fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })

      expect(screen.getByRole('button', { name: /cancel/i })).toHaveFocus()
    })

    it('leaves Tab alone in the middle of the dialog', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      const middle = primaryExport()
      middle.focus()

      fireEvent.keyDown(document, { key: 'Tab' })

      expect(middle).toHaveFocus()
    })

    it('ignores keys other than Tab and Escape', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      const middle = primaryExport()
      middle.focus()

      fireEvent.keyDown(document, { key: 'a' })

      expect(middle).toHaveFocus()
      expect(onClose).not.toHaveBeenCalled()
    })
  })

  describe('running an export', () => {
    it('exports the timeline with the default settings from the primary button', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())

      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
      const [clips, sourceVideos, options, , tracks, signal, resolution] = webmArgs()
      expect(clips).toBe(store().project.timeline.clips)
      expect(sourceVideos).toBe(store().sourceVideos)
      expect(tracks).toBe(store().project.timeline.tracks)
      expect(resolution).toEqual({ width: 1920, height: 1080 })
      expect(options).toEqual({
        format: 'webm',
        quality: 'medium',
        resolution: 'project',
        timeRange: undefined,
      })
      expect(signal).toBeInstanceOf(AbortSignal)
      expect(mockSetSetting).not.toHaveBeenCalled()
    })

    it('exports with the configured settings from the advanced button', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())
      fireEvent.change(screen.getByDisplayValue('Medium'), { target: { value: 'high' } })
      fireEvent.change(screen.getByDisplayValue('Project — 1920×1080'), { target: { value: '720p' } })

      fireEvent.click(advancedExport())

      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
      // `fps` rides along on every advanced export and every saved setting
      // since ESCSUITE-34 — the two video formats ignore it, GIF reads it.
      expect(webmArgs()[2]).toEqual({
        format: 'webm',
        quality: 'high',
        resolution: '720p',
        fps: 15,
        timeRange: undefined,
      })
      expect(mockSetSetting).toHaveBeenCalledWith('lastExportSettings', {
        format: 'webm',
        quality: 'high',
        resolution: '720p',
        fps: 15,
      })
    })

    it('runs the MP4 encoder when MP4 is chosen', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())
      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))

      fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))

      await waitFor(() => expect(mockExportToMP4).toHaveBeenCalledTimes(1))
      expect(mockExportToWebM).not.toHaveBeenCalled()
      expect(mp4Args()[2].format).toBe('mp4')
      expect(mockAnalytics.exportStarted).toHaveBeenCalledWith('mp4')
    })

    it('falls back to WebM when MP4 is chosen in a browser without MP4 support', async () => {
      // The radio is disabled here, but a restored setting still asks for mp4.
      mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
      mockGetSetting.mockResolvedValue({ format: 'mp4', quality: 'medium', resolution: 'project' })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()
      await waitFor(() => expect(screen.getByRole('radio', { name: /mp4/i })).toBeChecked())

      // The button is labelled from the EFFECTIVE format — the one the click
      // will actually run — not the selected radio (ESCSUITE-182): a restored
      // `{ format: 'mp4' }` in a browser whose H.264 probe says no must read
      // "Download WebM", not an enabled "Download MP4" that silently writes
      // a .webm. `advancedExport()` picks the Advanced button specifically;
      // the primary button reads "Download WebM" too, by construction.
      const button = advancedExport()
      expect(button).toHaveTextContent('Download WebM')

      fireEvent.click(button)

      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
      expect(mockExportToMP4).not.toHaveBeenCalled()
      expect(webmArgs()[2].format).toBe('mp4')
      expect(mockAnalytics.exportStarted).toHaveBeenCalledWith('webm')
    })

    it('restores the last used settings and opens the advanced section', async () => {
      mockGetSetting.mockResolvedValue({ format: 'webm', quality: 'high', resolution: '720p' })

      render(<ExportDialog isOpen={true} onClose={onClose} />)

      expect(await screen.findByDisplayValue('High (slower export)')).toBeInTheDocument()
      expect(screen.getByDisplayValue('720p — 1280×720')).toBeInTheDocument()
      expect(mockGetSetting).toHaveBeenCalledWith('lastExportSettings')
    })

    it('downloads the finished file and tells the host about it', async () => {
      const bytes = new Blob(['video-bytes'], { type: 'video/webm' })
      mockExportToWebM.mockResolvedValue(exported(bytes))
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())

      await waitFor(() => expect(screen.getByText('Export complete!')).toBeInTheDocument())
      expect(clickedLinks).toHaveLength(1)
      expect(clickedLinks[0].download).toBe('Test Project.webm')
      expect(clickedLinks[0].href).toBe(lastObjectUrl())
      expect(URL.createObjectURL).toHaveBeenCalledWith(bytes)
      expect(URL.revokeObjectURL).toHaveBeenCalled()
      expect(document.querySelector('a[download]')).toBeNull()
      expect(mockSendMessage).toHaveBeenCalledWith({
        type: 'EXPORT_COMPLETE',
        payload: { blob: bytes, format: 'webm', name: 'Test Project.webm', audio: true },
      })
      expect(mockAnalytics.exportCompleted).toHaveBeenCalledWith('webm', 5)
    })

    it('names the file after the mp4 extension when exporting MP4', async () => {
      const bytes = new Blob(['mp4-bytes'], { type: 'video/mp4' })
      mockExportToMP4.mockResolvedValue(exported(bytes))
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())
      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))

      fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))

      await waitFor(() => expect(mockSendMessage).toHaveBeenCalledTimes(1))
      expect(mockSendMessage).toHaveBeenCalledWith({
        type: 'EXPORT_COMPLETE',
        payload: { blob: bytes, format: 'mp4', name: 'Test Project.mp4', audio: true },
      })
    })

    // ESCSUITE-175: the after-the-fact half. The exporter's result says whether
    // the project's sound was dropped; the dialog says so on the completion
    // screen and passes it on to an embedding host.
    it('says the MP4 came out silent when the exporter dropped its sound', async () => {
      const bytes = new Blob(['mp4-bytes'], { type: 'video/mp4' })
      mockExportToMP4.mockResolvedValue(exported(bytes, false))
      mockIsMP4ExportSupported.mockResolvedValue({ video: true, audio: false })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()
      fireEvent.click(advancedToggle())
      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))

      fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))

      await waitFor(() => expect(screen.getByText('Export complete!')).toBeInTheDocument())
      expect(screen.getByText(exportedWithoutSoundReason('mp4'))).toBeInTheDocument()
      expect(mockSendMessage).toHaveBeenCalledWith({
        type: 'EXPORT_COMPLETE',
        payload: { blob: bytes, format: 'mp4', name: 'Test Project.mp4', audio: false },
      })
    })

    // ESCSUITE-175 fix round, MAJOR 1: the sentence asserts a *loss*, so a
    // project that had no sound to lose must not see it. The predicate is the
    // audio mixer's own skip clause minus the per-blob decode, so a timeline of
    // images (or one whose every track is muted) is known to be silent without
    // the dialog decoding anything.
    it('says nothing when the project had no sound to lose', async () => {
      mockExportToMP4.mockResolvedValue(exported(new Blob(['mp4'], { type: 'video/mp4' }), false))
      mockIsMP4ExportSupported.mockResolvedValue({ video: true, audio: false })
      useImageOnlyTimeline()
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()
      fireEvent.click(advancedToggle())
      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))

      fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))

      await waitFor(() => expect(screen.getByText('Export complete!')).toBeInTheDocument())
      expect(screen.queryByText(exportedWithoutSoundReason('mp4'))).not.toBeInTheDocument()
    })

    it('says nothing when every track that could carry sound is muted', async () => {
      mockExportToMP4.mockResolvedValue(exported(new Blob(['mp4'], { type: 'video/mp4' }), false))
      mockIsMP4ExportSupported.mockResolvedValue({ video: true, audio: false })
      for (const track of store().project.timeline.tracks) {
        store().updateTrack(track.id, { muted: true })
      }
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()
      fireEvent.click(advancedToggle())
      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))

      fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))

      await waitFor(() => expect(screen.getByText('Export complete!')).toBeInTheDocument())
      expect(screen.queryByText(exportedWithoutSoundReason('mp4'))).not.toBeInTheDocument()
    })

    // The up-front note is *not* gated the same way (ruling 2): "will have no
    // sound" is a true and harmless thing to say about a silent project, and
    // the note is rendered before the dialog knows which range will be exported.
    it('still shows the up-front note for a project with no sound in it', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({ video: true, audio: false })
      useImageOnlyTimeline()
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      expect(screen.getByText(noAudioNote('mp4'))).toBeInTheDocument()
    })

    // ESCSUITE-175 fix round: the WebM half, with the codec its own sentence names.
    it('says the WebM came out silent, naming Opus', async () => {
      const bytes = new Blob(['webm'], { type: 'video/webm' })
      mockExportToWebM.mockResolvedValue(exported(bytes, false))
      mockIsWebMExportSupported.mockResolvedValue({ video: true, audio: false })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()

      fireEvent.click(primaryExport())

      await waitFor(() => expect(screen.getByText('Export complete!')).toBeInTheDocument())
      expect(screen.getByText(exportedWithoutSoundReason('webm'))).toBeInTheDocument()
      expect(screen.queryByText(exportedWithoutSoundReason('mp4'))).not.toBeInTheDocument()
      expect(mockSendMessage).toHaveBeenCalledWith({
        type: 'EXPORT_COMPLETE',
        payload: { blob: bytes, format: 'webm', name: 'Test Project.webm', audio: false },
      })
    })

    it('says nothing of the kind when the MP4 kept its sound', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()
      fireEvent.click(advancedToggle())
      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))

      fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))

      await waitFor(() => expect(screen.getByText('Export complete!')).toBeInTheDocument())
      expect(screen.queryByText(exportedWithoutSoundReason('mp4'))).not.toBeInTheDocument()
    })

    // A GIF result always carries `audio: false` — the container has nowhere to
    // put sound — and the dialog already says so before the export. Blaming the
    // browser's AAC encoder for it would be wrong, so the sentence is MP4's
    // alone.
    it('does not blame AAC for a GIF having no sound', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await settle()
      chooseGif()

      fireEvent.click(advancedExport())

      await waitFor(() => expect(screen.getByText('Export complete!')).toBeInTheDocument())
      expect(screen.queryByText(exportedWithoutSoundReason('mp4'))).not.toBeInTheDocument()
      expect(mockSendMessage.mock.calls[0][0].payload.audio).toBe(false)
    })

    it('falls back to a generic file name for an unnamed project', async () => {
      store().setProject({ ...store().project, name: '' })
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())

      await waitFor(() => expect(mockSendMessage).toHaveBeenCalledTimes(1))
      expect(mockSendMessage.mock.calls[0][0].payload.name).toBe('export.webm')
    })

    it('still completes the export when the host channel throws', async () => {
      mockExportToWebM.mockResolvedValue(exported(new Blob(['video-bytes'], { type: 'video/webm' })))
      mockSendMessage.mockImplementation(() => {
        throw new Error('host channel is gone')
      })
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)

        fireEvent.click(primaryExport())

        await waitFor(() => expect(screen.getByText('Export complete!')).toBeInTheDocument())
        expect(screen.queryByText(/host channel is gone/i)).not.toBeInTheDocument()
        expect(errorLog).toHaveBeenCalledWith(
          'Failed to notify host of completed export:',
          expect.any(Error)
        )
      } finally {
        errorLog.mockRestore()
      }
    })

    // ESCSUITE-674: the finished screen stays until it is closed.
    it('stays open after finishing, with Done focused, until Done is pressed', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())
      await settle()
      const done = screen.getByRole('button', { name: 'Done' })
      expect(done).toHaveFocus()

      act(() => {
        vi.advanceTimersByTime(60_000)
      })

      expect(screen.getByText('Export complete!')).toBeInTheDocument()
      expect(onClose).not.toHaveBeenCalled()
      fireEvent.click(done)
      expect(onClose).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('button', { name: 'Done' })).not.toBeInTheDocument()
    })

    it('shows the file name and size, with no limit line when none was set', async () => {
      const bytes = new Blob([new Uint8Array(1_234_000)], { type: 'video/webm' })
      mockExportToWebM.mockResolvedValue(exported(bytes))
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())

      await screen.findByRole('button', { name: 'Done' })
      expect(screen.getByText('File').nextElementSibling).toHaveTextContent('Test Project.webm')
      expect(screen.getByText('Size').nextElementSibling?.textContent).toBe('1.2 MB')
      expect(screen.queryByText(/limit/)).not.toBeInTheDocument()
    })

    it('shows the size beside the File size limit, and announces both once', async () => {
      const bytes = new Blob([new Uint8Array(900_000)], { type: 'video/webm' })
      mockExportToWebM.mockImplementation(async (...args: unknown[]) => {
        const onProgress = args[3] as (p: unknown) => void
        // The real exporters report 'complete' themselves first.
        onProgress({ phase: 'complete', progress: 100, message: 'Export complete!' })
        return exported(bytes)
      })
      mockGetSetting.mockResolvedValue({ format: 'webm', quality: 'medium', resolution: 'project', fitUnderBytes: 10_000_000 })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await screen.findByDisplayValue('Under 10 MB')

      fireEvent.click(advancedExport())

      await screen.findByRole('button', { name: 'Done' })
      expect(screen.getByText('Size').nextElementSibling?.textContent).toBe('0.9 MB of the 10 MB limit')
      expect(liveRegion()?.textContent).toBe(
        'Export complete! File Test Project.webm. Size 0.9 MB of the 10 MB limit. (100%)'
      )
    })

    it('gives a file under 100 KB its size in KB', async () => {
      mockExportToWebM.mockResolvedValue(exported(new Blob([new Uint8Array(3_200)], { type: 'video/webm' })))
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())

      await screen.findByRole('button', { name: 'Done' })
      expect(screen.getByText('Size').nextElementSibling?.textContent).toBe('3 KB')
    })

    // ESCSUITE-502 / ESCSUITE-674: no timer is left to close a dialog that is gone.
    it('does not auto-close after it has been unmounted', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const { unmount } = render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())
      await settle()
      expect(screen.getByText('Export complete!')).toBeInTheDocument()

      unmount()
      // Running well past the old 2 s must neither throw nor call onClose.
      expect(() => vi.advanceTimersByTime(2000)).not.toThrow()

      expect(onClose).not.toHaveBeenCalled()
    })

    it('disables both export buttons for an empty timeline', () => {
      store().removeClipFromTimeline('clip1')
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      expect(screen.getByRole('button', { name: /download webm/i })).toBeDisabled()
      fireEvent.click(advancedToggle())
      expect(advancedExport()).toBeDisabled()
    })

    it('refuses to export once the timeline has been emptied underneath it', async () => {
      // The buttons disable themselves, but the WebM fallback offered after an
      // MP4 failure does not, so it is the one route back into handleExport.
      mockExportToMP4.mockRejectedValue(new Error('Encoder unavailable'))
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        fireEvent.click(advancedToggle())
        fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))
        fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))
        await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())

        act(() => {
          store().removeClipFromTimeline('clip1')
        })
        fireEvent.click(screen.getByRole('button', { name: 'Try WebM Instead' }))
        await settle()

        expect(mockExportToWebM).not.toHaveBeenCalled()
      } finally {
        errorLog.mockRestore()
      }
    })
  })

  describe('progress and cancellation', () => {
    function scriptedExport() {
      let report: (p: ExportProgress) => void = () => {}
      let rejectExport: (e: unknown) => void = () => {}
      mockExportToWebM.mockImplementation(
        (...args: unknown[]) =>
          new Promise((_resolve, reject) => {
            report = args[3] as (p: ExportProgress) => void
            rejectExport = reject
          })
      )
      return {
        report: (p: ExportProgress) => act(() => report(p)),
        rejectExport: (e: unknown) => rejectExport(e),
      }
    }

    /**
     * Like scriptedExport, but the run can also be *finished* — the
     * completion report is the one the throttle must never swallow
     * (ESCSUITE-215).
     */
    function scriptedRun() {
      let report: (p: ExportProgress) => void = () => {}
      let finishExport: () => void = () => {}
      mockExportToWebM.mockImplementation(
        (...args: unknown[]) =>
          new Promise((resolve) => {
            report = args[3] as (p: ExportProgress) => void
            finishExport = () => resolve(exported(new Blob()))
          })
      )
      return {
        report: (p: ExportProgress) => act(() => report(p)),
        finish: async () => {
          finishExport()
          await settle()
        },
      }
    }

    it('shows the phase, message and percentage the exporter reports', async () => {
      const scripted = scriptedExport()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())
      expect(screen.getByText('preparing')).toBeInTheDocument()
      expect(screen.getByText('Preparing export...')).toBeInTheDocument()

      await scripted.report({ phase: 'encoding', progress: 42.4, message: 'Encoding frames' })

      expect(screen.getByText('encoding')).toBeInTheDocument()
      expect(screen.getByText('Encoding frames')).toBeInTheDocument()
      expect(screen.getByText('42%')).toBeInTheDocument()
      expect(
        document.querySelector<HTMLElement>(`.${styles.progressFill}`)!.style.width
      ).toBe('42.4%')
      // The export controls give way to a single Cancel button.
      expect(screen.queryByRole('button', { name: /download webm/i })).not.toBeInTheDocument()

      scripted.rejectExport(new ExportAbortedError())
      await settle()
    })

    // ESCSUITE-153 / ESCSUITE-29 Mechanism 2 review (MINOR-4): the exporter's
    // own fallback notice (exportMP4.test.ts pins that it is sent) has to
    // actually reach the user through this same generic progress-message
    // rendering — this pins the dialog side of that contract.
    it("shows the exporter's own notice when MP4 has fallen back to in-page decoding", async () => {
      let report: (p: ExportProgress) => void = () => {}
      let rejectExport: (e: unknown) => void = () => {}
      mockExportToMP4.mockImplementation(
        (...args: unknown[]) =>
          new Promise((_resolve, reject) => {
            report = args[3] as (p: ExportProgress) => void
            rejectExport = reject
          })
      )

      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())
      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))
      fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))

      await waitFor(() => expect(mockExportToMP4).toHaveBeenCalledTimes(1))
      await act(async () => report({
        phase: 'preparing',
        progress: 12,
        message: 'Decoding in the page; keep this tab in the foreground',
      }))

      expect(screen.getByText('Decoding in the page; keep this tab in the foreground')).toBeInTheDocument()

      rejectExport(new ExportAbortedError())
      await settle()
    })

    it('aborts the running export when cancelled and reports no error', async () => {
      const scripted = scriptedExport()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())
      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalled())
      const signal = webmArgs()[5]
      expect(signal.aborted).toBe(false)

      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))

      expect(signal.aborted).toBe(true)
      expect(onClose).toHaveBeenCalledTimes(1)

      // A late progress report from the run Cancel just stopped must not
      // resurrect it: handleCancel clears latestExportRef too, so this
      // solo run's own onProgress is now inert, not just a later run's.
      await scripted.report({ phase: 'encoding', progress: 77, message: 'Should not appear' })
      expect(screen.queryByText('Should not appear')).not.toBeInTheDocument()
      expect(primaryExport()).toBeInTheDocument()

      scripted.rejectExport(new ExportAbortedError())
      await settle()

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(mockSendMessage).not.toHaveBeenCalled()
    })

    /** Like scriptedExport, but tracks every call so two overlapping exports
     * can be driven independently — export A cancelled, then export B
     * started before A's promise actually settles. */
    function scriptedExports() {
      const calls: Array<{
        report: (p: ExportProgress) => void
        resolve: (blob: Blob) => void
        reject: (e: unknown) => void
      }> = []
      mockExportToWebM.mockImplementation(
        (...args: unknown[]) =>
          new Promise((resolve, reject) => {
            calls.push({ report: args[3] as (p: ExportProgress) => void, resolve, reject })
          })
      )
      return calls
    }

    it("does not let export A's late rejection clear export B's abort controller (ESCSUITE-98)", async () => {
      const calls = scriptedExports()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      // Export A starts, then is cancelled. The dialog stays mounted between
      // opens (as it does in the real app), so its abort controller ref
      // survives past the Cancel click.
      fireEvent.click(primaryExport())
      await waitFor(() => expect(calls).toHaveLength(1))
      const signalA = webmArgs()[5]
      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
      expect(signalA.aborted).toBe(true)

      // Export B starts before A's promise has actually settled.
      fireEvent.click(primaryExport())
      await waitFor(() => expect(calls).toHaveLength(2))
      const signalB = mockExportToWebM.mock.calls[1][5] as AbortSignal
      expect(signalB.aborted).toBe(false)

      // A's aborted promise rejects late — its own `finally` runs after B's
      // controller is already sitting in the ref.
      calls[0].reject(new ExportAbortedError())
      await settle()

      // Cancelling now must abort B: the button on screen is for B's export.
      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
      expect(signalB.aborted).toBe(true)
    })

    it("keeps export B's progress showing while export A's cancelled promise reports late and then rejects (ESCSUITE-98)", async () => {
      const calls = scriptedExports()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())
      await waitFor(() => expect(calls).toHaveLength(1))
      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))

      fireEvent.click(primaryExport())
      await waitFor(() => expect(calls).toHaveLength(2))
      await act(async () => calls[1].report({ phase: 'encoding', progress: 55, message: 'Encoding frames' }))
      expect(screen.getByText('55%')).toBeInTheDocument()

      // A keeps reporting progress after being superseded — its own onProgress
      // callback must be inert now, not overwrite B's.
      await act(async () => calls[0].report({ phase: 'encoding', progress: 10, message: 'Stale report' }))
      expect(screen.getByText('55%')).toBeInTheDocument()
      expect(screen.queryByText('Stale report')).not.toBeInTheDocument()

      calls[0].reject(new ExportAbortedError())
      await settle()

      // B is still exporting: its progress is still on screen and Cancel
      // still targets a live export rather than a no-op on a finished dialog.
      expect(screen.getByText('55%')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument()
    })

    it("does not let export A's late (non-abort) success flip export B's dialog to complete, download A's file, or notify a host about it (ESCSUITE-98)", async () => {
      const calls = scriptedExports()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())
      await waitFor(() => expect(calls).toHaveLength(1))
      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))

      fireEvent.click(primaryExport())
      await waitFor(() => expect(calls).toHaveLength(2))
      await act(async () => calls[1].report({ phase: 'encoding', progress: 40, message: 'Encoding frames' }))
      expect(screen.getByText('40%')).toBeInTheDocument()

      // A actually finishes successfully despite being cancelled — a
      // defensive edge case the exporter's own abort re-check is meant to
      // prevent, but the dialog must not trust it blindly either.
      const staleBlob = new Blob(['stale-a-bytes'])
      await act(async () => {
        calls[0].resolve(staleBlob)
        await Promise.resolve()
        await Promise.resolve()
      })
      await settle()

      // B's progress must still be on screen — A's stale success must not
      // have flipped the dialog to "complete" or scheduled its own close.
      expect(screen.getByText('40%')).toBeInTheDocument()
      expect(screen.queryByText('Export complete!')).not.toBeInTheDocument()

      // Nor must A's stale success have downloaded its file or told an
      // embedding host about it — that side effect belongs only to the
      // export the user is actually looking at.
      expect(clickedLinks).toHaveLength(0)
      expect(URL.createObjectURL).not.toHaveBeenCalledWith(staleBlob)
      expect(mockSendMessage).not.toHaveBeenCalled()
    })

    it("does not let export A's late (non-abort) failure reset export B's progress or show an error (ESCSUITE-98)", async () => {
      const calls = scriptedExports()
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)

        fireEvent.click(primaryExport())
        await waitFor(() => expect(calls).toHaveLength(1))
        fireEvent.click(screen.getByRole('button', { name: /cancel/i }))

        fireEvent.click(primaryExport())
        await waitFor(() => expect(calls).toHaveLength(2))
        await act(async () => calls[1].report({ phase: 'encoding', progress: 60, message: 'Encoding frames' }))
        expect(screen.getByText('60%')).toBeInTheDocument()

        calls[0].reject(new Error('Stale encoder failure'))
        await settle()

        // B's progress must still be on screen and no error banner from A's
        // stale failure should appear over it.
        expect(screen.getByText('60%')).toBeInTheDocument()
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      } finally {
        errorLog.mockRestore()
      }
    })

    it("leaves export B alone after export A's finished screen is closed (ESCSUITE-98)", async () => {
      // Close A's finished screen, start B, and let time pass: nothing left
      // over from A may close or reset B.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      // A finishes normally.
      fireEvent.click(primaryExport())
      await settle()
      expect(screen.getByText('Export complete!')).toBeInTheDocument()

      // The user closes it via ×...
      fireEvent.click(screen.getByTitle('Close'))
      expect(onClose).toHaveBeenCalledTimes(1)

      // ...and starts a second export.
      // (waitFor's own polling relies on real timers, so with fake ones
      // active the mock's synchronous call — it pushes onto `calls` the
      // instant `exportToWebM` runs, before its promise ever resolves — is
      // asserted directly instead.)
      const calls = scriptedExports()
      fireEvent.click(primaryExport())
      expect(calls).toHaveLength(1)
      await act(async () => calls[0].report({ phase: 'encoding', progress: 65, message: 'Encoding frames' }))
      expect(screen.getByText('65%')).toBeInTheDocument()

      // No second onClose call, and B's progress is untouched.
      act(() => {
        vi.advanceTimersByTime(2000)
      })

      expect(screen.getByText('65%')).toBeInTheDocument()
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('hides the Cancel button once the export is complete', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())

      await waitFor(() => expect(screen.getByText('Export complete!')).toBeInTheDocument())
      expect(screen.queryByRole('button', { name: /cancel/i })).not.toBeInTheDocument()
    })

    // ESCSUITE-215: the bar was a styled <div> with a width on it and nothing
    // else — no role, no value — so an export that can run for minutes was
    // visual only.
    it('gives the bar a progressbar role whose value follows the exporter', async () => {
      const scripted = scriptedExport()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())

      const bar = screen.getByRole('progressbar')
      expect(bar).toHaveAttribute('aria-label', 'Export progress')
      expect(bar).toHaveAttribute('aria-valuemin', '0')
      expect(bar).toHaveAttribute('aria-valuemax', '100')
      expect(bar).toHaveAttribute('aria-valuenow', '0')

      await scripted.report({ phase: 'encoding', progress: 42.4, message: 'Encoding frame 42/100' })

      // Rounded, like the percentage printed beside it: a fractional
      // aria-valuenow is read out digit by digit.
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '42')

      await scripted.report({ phase: 'encoding', progress: 80, message: 'Encoding frame 80/100' })

      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '80')

      scripted.rejectExport(new ExportAbortedError())
      await settle()
    })

    // ESCSUITE-301: the loudness measurement used to run as one synchronous
    // call, seconds long on a long mix, with nothing on screen moving. It is
    // now a phase of its own, reported per slice through the same channel and
    // the same ESCSUITE-215 throttle as every other report. This passes on
    // main too, by design: the dialog shows whatever phase and message it is
    // handed, and the throttle is not the measurement's to change. It pins the
    // real sequence — the measurement follows the extraction inside the same
    // ten-point band, so the live region only speaks it on the 5 s floor.
    it('shows the loudness measurement as it follows the extraction, and speaks it on the throttle', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      const scripted = scriptedExport()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())
      await scripted.report({ phase: 'preparing', progress: 0, message: 'Preparing MP4 export...' })
      await scripted.report({ phase: 'preparing', progress: 10, message: 'Extracting audio...' })
      expect(liveRegion()?.textContent).toBe('Extracting audio... (10%)')

      await scripted.report({ phase: 'measuring-loudness', progress: 10.8, message: 'Measuring loudness…' })

      // The visible line and the bar follow every report…
      expect(screen.getByText('Measuring loudness…')).toBeInTheDocument()
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '11')
      // …the live region does not: same band, under five seconds.
      expect(liveRegion()?.textContent).toBe('Extracting audio... (10%)')

      act(() => {
        vi.advanceTimersByTime(ANNOUNCE_INTERVAL_MS)
      })
      await scripted.report({ phase: 'measuring-loudness', progress: 11.6, message: 'Measuring loudness…' })

      expect(liveRegion()?.textContent).toBe('Measuring loudness… (12%)')
      expect(document.querySelectorAll('[role="status"]')).toHaveLength(1)

      scripted.rejectExport(new ExportAbortedError())
      await settle()
    })

    // The phase is shown in capitals; the raw identifier read
    // "MEASURING-LOUDNESS". Every other phase is its own label.
    it('labels the measuring phase in words', async () => {
      const scripted = scriptedExport()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())
      await scripted.report({ phase: 'measuring-loudness', progress: 10.8, message: 'Measuring loudness…' })

      expect(document.querySelector(`.${styles.progressPhase}`)?.textContent).toBe('Measuring loudness')

      await scripted.report({ phase: 'encoding', progress: 18, message: 'Encoding frames...' })

      expect(document.querySelector(`.${styles.progressPhase}`)?.textContent).toBe('encoding')

      scripted.rejectExport(new ExportAbortedError())
      await settle()
    })

    it('cancels during the loudness measurement the way it cancels during encoding', async () => {
      const scripted = scriptedExport()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())
      await scripted.report({ phase: 'measuring-loudness', progress: 11.6, message: 'Measuring loudness…' })
      const signal = webmArgs()[5]

      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))

      expect(signal.aborted).toBe(true)
      expect(onClose).toHaveBeenCalledTimes(1)

      // The exporter rejects at its next slice boundary.
      scripted.rejectExport(new ExportAbortedError())
      await settle()

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(mockSendMessage).not.toHaveBeenCalled()
    })

    // ESCSUITE-215. The per-frame message was visual only; this is the one
    // channel that speaks it, and the visual copy leaves the accessibility
    // tree so the same sentence is not met twice.
    it('announces the first report through one polite live region', async () => {
      const scripted = scriptedExport()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())

      // Present before it has anything to say: a live region a screen reader
      // meets already populated is not a change, and is not announced.
      expect(liveRegion()).toHaveAttribute('role', 'status')
      expect(liveRegion()).toHaveAttribute('aria-live', 'polite')
      expect(liveRegion()).toHaveAttribute('aria-atomic', 'true')
      expect(liveRegion()?.textContent).toBe('')

      await scripted.report({ phase: 'encoding', progress: 1, message: 'Encoding frame 3/300' })

      expect(liveRegion()?.textContent).toBe('Encoding frame 3/300 (1%)')
      // The visual line still updates per frame, and is out of the
      // accessibility tree because the region above carries its words.
      expect(screen.getByText('Encoding frame 3/300')).toBeInTheDocument()
      expect(document.querySelector(`.${styles.progressMessage}`)).toHaveAttribute('aria-hidden', 'true')

      scripted.rejectExport(new ExportAbortedError())
      await settle()
    })

    it('says nothing more until the next ten-point band', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      const scripted = scriptedExport()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())
      await scripted.report({ phase: 'encoding', progress: 1, message: 'Encoding frame 3/300' })

      act(() => {
        vi.advanceTimersByTime(1000)
      })
      await scripted.report({ phase: 'encoding', progress: 5, message: 'Encoding frame 15/300' })

      // The frame count on screen has moved; the announcement has not.
      expect(screen.getByText('Encoding frame 15/300')).toBeInTheDocument()
      expect(liveRegion()?.textContent).toBe('Encoding frame 3/300 (1%)')

      await scripted.report({ phase: 'encoding', progress: 10.2, message: 'Encoding frame 31/300' })

      expect(liveRegion()?.textContent).toBe('Encoding frame 31/300 (10%)')

      scripted.rejectExport(new ExportAbortedError())
      await settle()
    })

    it('speaks anyway once five seconds have passed inside one band', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      const scripted = scriptedExport()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())
      await scripted.report({ phase: 'encoding', progress: 1, message: 'Encoding frame 3/300' })

      act(() => {
        vi.advanceTimersByTime(5000)
      })
      await scripted.report({ phase: 'encoding', progress: 2, message: 'Encoding frame 6/300' })

      expect(liveRegion()?.textContent).toBe('Encoding frame 6/300 (2%)')

      scripted.rejectExport(new ExportAbortedError())
      await settle()
    })

    // The end of the run is the one report the throttle must never swallow:
    // here the last frame and the completion share a band and a second, so
    // only the phase can be what lets it through.
    it('announces the completion sentence through the same region', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      const scripted = scriptedRun()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())
      await scripted.report({ phase: 'encoding', progress: 100, message: 'Encoding frame 300/300' })
      expect(liveRegion()?.textContent).toBe('Encoding frame 300/300 (100%)')

      await scripted.finish()

      expect(screen.getByText('Export complete!')).toBeInTheDocument()
      expect(liveRegion()?.textContent).toBe('Export complete! File Test Project.webm. Size 1 KB. (100%)')
    })

    // A second export must not open with the first one's last words still in
    // the region — and must announce its own first report, band or no band.
    it("starts each run's announcements over", async () => {
      const first = scriptedExport()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())
      await first.report({ phase: 'encoding', progress: 55, message: 'Encoding frame 165/300' })
      expect(liveRegion()?.textContent).toBe('Encoding frame 165/300 (55%)')

      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
      first.rejectExport(new ExportAbortedError())
      await settle()

      const second = scriptedExport()
      fireEvent.click(primaryExport())
      expect(liveRegion()?.textContent).toBe('')

      // 51% is the same band the first run left off in, and would be refused
      // if the bookkeeping had survived the run that wrote it.
      await second.report({ phase: 'encoding', progress: 51, message: 'Encoding frame 153/300' })

      expect(liveRegion()?.textContent).toBe('Encoding frame 153/300 (51%)')

      second.rejectExport(new ExportAbortedError())
      await settle()
    })
  })

  describe('screen wake lock (ESCSUITE-474)', () => {
    const STATUS = 'Keeping the screen on until the export finishes.'
    let request: ReturnType<typeof vi.fn>
    let releases: ReturnType<typeof vi.fn>[]

    beforeEach(() => {
      releases = []
      request = vi.fn(async () => {
        const release = vi.fn(async () => {})
        releases.push(release)
        return Object.assign(new EventTarget(), { release })
      })
      Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } })
    })

    afterEach(() => {
      Reflect.deleteProperty(navigator, 'wakeLock')
    })

    const report = (p: ExportProgress) => {
      const send = (mockExportToWebM.mock.calls[0] as unknown as ExportArgs)[3]
      return act(async () => send(p))
    }

    it('holds a lock for the run, says so, and releases it when the export finishes', async () => {
      let finish: () => void = () => {}
      mockExportToWebM.mockImplementation(
        () => new Promise((resolve) => { finish = () => resolve(exported(new Blob())) })
      )
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(primaryExport())
      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalled())
      await report({ phase: 'encoding', progress: 10, message: 'Encoding' })

      expect(request).toHaveBeenCalledExactlyOnceWith('screen')
      expect(await screen.findByText(STATUS)).toBeInTheDocument()
      expect(releases[0]).not.toHaveBeenCalled()

      await act(async () => finish())
      await settle()
      expect(releases[0]).toHaveBeenCalledTimes(1)
    })

    it('requests a lock for MP4 and GIF exports too', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())
      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))
      fireEvent.click(advancedExport())
      await waitFor(() => expect(mockExportToMP4).toHaveBeenCalledTimes(1))
      await settle()
      expect(request).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(releases[0]).toHaveBeenCalledTimes(1))
    })

    it('releases the lock and drops the line when the export fails', async () => {
      mockExportToWebM.mockRejectedValue(new Error('boom'))
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(primaryExport())
      await waitFor(() => expect(releases[0]).toHaveBeenCalledTimes(1))
      expect(screen.queryByText(STATUS)).not.toBeInTheDocument()
    })

    it('releases the lock at once when the export is cancelled', async () => {
      mockExportToWebM.mockImplementation(() => new Promise(() => {}))
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(primaryExport())
      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalled())
      await report({ phase: 'encoding', progress: 10, message: 'Encoding' })
      expect(await screen.findByText(STATUS)).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
      await settle()
      expect(releases[0]).toHaveBeenCalledTimes(1)
      expect(screen.queryByText(STATUS)).not.toBeInTheDocument()
    })

    it('exports as before and shows no line where the API is missing', async () => {
      Reflect.deleteProperty(navigator, 'wakeLock')
      let finish: () => void = () => {}
      mockExportToWebM.mockImplementation(
        () => new Promise((resolve) => { finish = () => resolve(exported(new Blob())) })
      )
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(primaryExport())
      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalled())
      await report({ phase: 'encoding', progress: 10, message: 'Encoding' })
      expect(screen.queryByText(STATUS)).not.toBeInTheDocument()
      await act(async () => finish())
      await settle()
      expect(clickedLinks).toHaveLength(1)
    })

    it('shows no line when the request is refused', async () => {
      request.mockRejectedValue(new DOMException('no', 'NotAllowedError'))
      let finish: () => void = () => {}
      mockExportToWebM.mockImplementation(
        () => new Promise((resolve) => { finish = () => resolve(exported(new Blob())) })
      )
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(primaryExport())
      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalled())
      await report({ phase: 'encoding', progress: 10, message: 'Encoding' })
      expect(screen.queryByText(STATUS)).not.toBeInTheDocument()
      await act(async () => finish())
      await settle()
    })
  })

  describe('failures', () => {
    it('reports a WebM failure and keeps the export controls available', async () => {
      mockExportToWebM.mockRejectedValue(new Error('Encoding failed'))
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)

        fireEvent.click(primaryExport())

        await waitFor(() =>
          expect(screen.getByRole('alert')).toHaveTextContent('Export failed: Encoding failed')
        )
        expect(primaryExport()).toBeInTheDocument()
        expect(mockSendMessage).not.toHaveBeenCalled()
        expect(mockAnalytics.exportFailed).toHaveBeenCalledWith('webm', 'Error', 0)
      } finally {
        errorLog.mockRestore()
      }
    })

    it('reports the progress the export had reached when it failed (ESCSUITE-420)', async () => {
      // The figure exists to tell a failure at the start from one near the
      // end, so it must be the run's last report, not the progress captured
      // in the callback's closure before the run began (always 0 here).
      let report: (p: ExportProgress) => void = () => {}
      let rejectExport: (e: unknown) => void = () => {}
      mockExportToWebM.mockImplementation(
        (...args: unknown[]) =>
          new Promise((_resolve, reject) => {
            report = args[3] as (p: ExportProgress) => void
            rejectExport = reject
          })
      )
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)

        fireEvent.click(primaryExport())
        await waitFor(() => expect(mockExportToWebM).toHaveBeenCalled())
        act(() => report({ phase: 'encoding', progress: 40, message: 'Encoding frame 120/300' }))
        act(() => report({ phase: 'encoding', progress: 73, message: 'Encoding frame 219/300' }))

        rejectExport(new Error('Encoder crashed'))

        await waitFor(() =>
          expect(screen.getByRole('alert')).toHaveTextContent('Export failed: Encoder crashed')
        )
        expect(mockAnalytics.exportFailed).toHaveBeenCalledTimes(1)
        expect(mockAnalytics.exportFailed).toHaveBeenCalledWith('webm', 'Error', 0.73)
      } finally {
        errorLog.mockRestore()
      }
    })

    it('describes a thrown non-Error as a plain export failure', async () => {
      mockExportToWebM.mockRejectedValue('kaboom')
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)

        fireEvent.click(primaryExport())

        await waitFor(() =>
          expect(screen.getByRole('alert')).toHaveTextContent('Export failed: Export failed')
        )
        expect(mockAnalytics.exportFailed).toHaveBeenCalledWith('webm', 'unknown', 0)
      } finally {
        errorLog.mockRestore()
      }
    })

    // ESCSUITE-29 Mechanism 1: a WebM ExportError is a diagnosed codec
    // problem (the probe found nothing, or the encoder failed mid-export)
    // rather than a generic crash — mirroring MP4's own "Try WebM Instead",
    // offer MP4 as a one-click alternative when it is actually available.
    it('offers an MP4 retry after a WebM ExportError, with the codec\'s own words', async () => {
      const log = [{ phase: 'codec', detail: 'no supported video codec', timestamp: 1 }]
      mockExportToWebM.mockRejectedValue(
        new ExportError('No supported video codec found. WebM export requires VP9 or VP8 support.', log)
      )
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      const debugLog = vi.spyOn(console, 'debug').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        fireEvent.click(primaryExport())

        await waitFor(() =>
          expect(screen.getByRole('alert')).toHaveTextContent(
            'Export failed: No supported video codec found. WebM export requires VP9 or VP8 support.'
          )
        )
        expect(debugLog).toHaveBeenCalledWith('[WebM Export] Diagnostic log:', log)
        // And as text, which a console read from a CI trace can show (ESCSUITE-412).
        expect(debugLog).toHaveBeenCalledWith('[WebM Export] Diagnostic log (text):\n+0 ms codec: no supported video codec')

        const retry = screen.getByRole('button', { name: 'Try MP4 Instead' })
        fireEvent.click(retry)

        await waitFor(() => expect(mockExportToMP4).toHaveBeenCalledTimes(1))
        expect(mp4Args()[2]).toEqual({
          format: 'webm',
          quality: 'medium',
          resolution: 'project',
          fps: 15,
          timeRange: undefined,
        })
      } finally {
        errorLog.mockRestore()
        debugLog.mockRestore()
      }
    })

    it('does not offer an MP4 retry for a plain WebM failure', async () => {
      mockExportToWebM.mockRejectedValue(new Error('Encoding failed'))
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        fireEvent.click(primaryExport())

        await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
        expect(screen.queryByRole('button', { name: 'Try MP4 Instead' })).not.toBeInTheDocument()
      } finally {
        errorLog.mockRestore()
      }
    })

    // Review round 1, MAJOR 2(b): `setOfferMp4Fallback` checks
    // `err instanceof ExportError && mp4Supported` — this is the
    // `&& mp4Supported` half, which the test above never exercised (it used
    // a plain Error, not an ExportError).
    it('does not offer an MP4 retry for a WebM ExportError when MP4 is unsupported', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
      const log = [{ phase: 'codec', detail: 'no supported video codec', timestamp: 1 }]
      mockExportToWebM.mockRejectedValue(
        new ExportError('No supported video codec found. WebM export requires VP9 or VP8 support.', log)
      )
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      const debugLog = vi.spyOn(console, 'debug').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        await settle()
        fireEvent.click(primaryExport())

        await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
        expect(screen.queryByRole('button', { name: 'Try MP4 Instead' })).not.toBeInTheDocument()
      } finally {
        errorLog.mockRestore()
        debugLog.mockRestore()
      }
    })

    // ESCSUITE-305 review round 1, MAJOR 1: a source Firefox cannot seek wedges
    // the other video format exactly the same way — both draw from the same
    // <video> — and the refusal itself says to use Chrome or Edge, so neither
    // failure screen offers the other format for it.
    const UNSEEKABLE =
      'This browser cannot read "take.webm" frame by frame (its seeks never completed). Re-save the recording in ESCAPECRAFT, or export in Chrome or Edge.'

    it('does not offer an MP4 retry when the WebM export refused a source it cannot seek', async () => {
      mockExportToWebM.mockRejectedValue(new ExportError(UNSEEKABLE, [], 3, 6, 'SOURCE_NOT_SEEKABLE'))
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      const debugLog = vi.spyOn(console, 'debug').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        await settle()
        fireEvent.click(primaryExport())

        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(`Export failed: ${UNSEEKABLE}`))
        expect(screen.queryByRole('button', { name: 'Try MP4 Instead' })).not.toBeInTheDocument()
      } finally {
        errorLog.mockRestore()
        debugLog.mockRestore()
      }
    })

    it('does not offer a WebM retry when the MP4 export refused a source it cannot seek', async () => {
      mockExportToMP4.mockRejectedValue(new ExportError(UNSEEKABLE, [], 3, 6, 'SOURCE_NOT_SEEKABLE'))
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      const debugLog = vi.spyOn(console, 'debug').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        fireEvent.click(advancedToggle())
        fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))
        fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))

        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(UNSEEKABLE))
        expect(screen.queryByRole('button', { name: 'Try WebM Instead' })).not.toBeInTheDocument()
        expect(screen.queryByText(/You can try exporting as WebM instead/)).not.toBeInTheDocument()
      } finally {
        errorLog.mockRestore()
        debugLog.mockRestore()
      }
    })

    // ESCSUITE-330 review: a clip whose source has no stored bytes fails every
    // exporter the same way — the bytes are gone for all of them — so, like the
    // unseekable source above, neither failure screen offers the other format.
    const MISSING =
      'The media for "Probe 311 take" is no longer in storage (it was removed in another window or by Clear All); remove the clip or re-import the file'

    it('does not offer an MP4 retry when the WebM export refused a source with no stored bytes', async () => {
      mockExportToWebM.mockRejectedValue(new ExportError(MISSING, [], undefined, undefined, 'SOURCE_MISSING'))
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      const debugLog = vi.spyOn(console, 'debug').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        await settle()
        fireEvent.click(primaryExport())

        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(`Export failed: ${MISSING}`))
        expect(screen.queryByRole('button', { name: 'Try MP4 Instead' })).not.toBeInTheDocument()
      } finally {
        errorLog.mockRestore()
        debugLog.mockRestore()
      }
    })

    it('does not offer a WebM retry when the MP4 export refused a source with no stored bytes', async () => {
      mockExportToMP4.mockRejectedValue(new ExportError(MISSING, [], undefined, undefined, 'SOURCE_MISSING'))
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      const debugLog = vi.spyOn(console, 'debug').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        fireEvent.click(advancedToggle())
        fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))
        fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))

        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(MISSING))
        expect(screen.queryByRole('button', { name: 'Try WebM Instead' })).not.toBeInTheDocument()
        expect(screen.queryByText(/You can try exporting as WebM instead/)).not.toBeInTheDocument()
      } finally {
        errorLog.mockRestore()
        debugLog.mockRestore()
      }
    })

    it('offers a WebM retry after an MP4 failure and logs the diagnostic trail', async () => {
      const log = [{ phase: 'encode', detail: 'encoder died', timestamp: 1 }]
      mockExportToMP4.mockRejectedValue(new ExportError('Encoder unavailable', log))
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      const debugLog = vi.spyOn(console, 'debug').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        fireEvent.click(advancedToggle())
        fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))
        fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))

        await waitFor(() =>
          expect(screen.getByRole('alert')).toHaveTextContent(
            'MP4 export failed: Encoder unavailable'
          )
        )
        expect(debugLog).toHaveBeenCalledWith('[MP4 Export] Diagnostic log:', log)
        expect(mockAnalytics.exportFailed).toHaveBeenCalledWith('mp4', 'ExportError', 0)

        // The retry runs the WebM encoder with the same advanced settings.
        fireEvent.click(screen.getByRole('button', { name: 'Try WebM Instead' }))

        await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
        expect(webmArgs()[2]).toEqual({
          format: 'mp4',
          quality: 'medium',
          resolution: 'project',
          fps: 15,
          timeRange: undefined,
        })
      } finally {
        errorLog.mockRestore()
        debugLog.mockRestore()
      }
    })

    it('closes from the MP4 failure screen', async () => {
      mockExportToMP4.mockRejectedValue(new Error('Encoder unavailable'))
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        fireEvent.click(advancedToggle())
        fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))
        fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))

        await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
        fireEvent.click(screen.getByRole('button', { name: 'Close' }))

        expect(onClose).toHaveBeenCalledTimes(1)
      } finally {
        errorLog.mockRestore()
      }
    })

    // Review round 1, MINOR 5: the MP4 failure screen's "Try WebM Instead"
    // was gated only on `mp4FailedError` — exactly the browser the WebM
    // probe exists to catch (WebCodecs present, no usable codec) reaches MP4
    // failing with WebM also unsupported, and used to still hand back a
    // recovery button that could not work either.
    it('disables the WebM retry on the MP4 failure screen when WebM is also unsupported', async () => {
      mockIsWebMExportSupported.mockResolvedValue({ video: false, audio: true })
      mockExportToMP4.mockRejectedValue(new Error('Encoder unavailable'))
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        await settle()
        fireEvent.click(advancedToggle())
        fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))
        fireEvent.click(screen.getByRole('button', { name: /download mp4/i }))

        await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
        const retry = screen.getByRole('button', { name: 'Try WebM Instead' })
        expect(retry).toBeDisabled()
        expect(retry).toHaveAttribute('title', 'This browser cannot encode WebM video — Chrome or Edge can.')
      } finally {
        errorLog.mockRestore()
      }
    })

    it('drops a stale error when the dialog is closed and reopened', async () => {
      mockExportToWebM.mockRejectedValue(new Error('Encoding failed'))
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const { rerender } = render(<ExportDialog isOpen={true} onClose={onClose} />)
        fireEvent.click(primaryExport())
        await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())

        fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
        rerender(<ExportDialog isOpen={false} onClose={onClose} />)
        rerender(<ExportDialog isOpen={true} onClose={onClose} />)

        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      } finally {
        errorLog.mockRestore()
      }
    })
  })

  describe('a timeline with no length (ESCSUITE-257)', () => {
    const SENTENCE = 'Cannot export: the timeline is empty'
    // Written straight into the store: the editor's own actions would never
    // make a zero-length clip, but a file or host payload once could.
    const emptyTimeline = () => {
      useEditorStore.setState((state) => ({
        project: {
          ...state.project,
          timeline: {
            ...state.project.timeline,
            clips: state.project.timeline.clips.map((c) => ({ ...c, duration: 0 })),
          },
        },
      }))
    }

    it('disables the download with the sentence when the clips end at or before 0', () => {
      emptyTimeline()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      const button = screen.getByRole('button', { name: QUICK_DOWNLOAD_WEBM })
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('title', SENTENCE)
    })

    it('enables the download for a timeline with length', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      const button = screen.getByRole('button', { name: QUICK_DOWNLOAD_WEBM })
      expect(button).toBeEnabled()
      expect(button).not.toHaveAttribute('title', SENTENCE)
    })

    it('says so in visible text tied to the download, without the in/out key hint (ESCSUITE-385)', () => {
      emptyTimeline()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      expect(screen.getByText(`${SENTENCE}.`)).toBeVisible()
      const button = screen.getByRole('button', { name: QUICK_DOWNLOAD_WEBM })
      const id = button.getAttribute('aria-describedby')
      expect(id).toBeTruthy()
      expect(document.getElementById(id!)).toHaveTextContent(`${SENTENCE}.`)
    })

    it('also disables the Advanced download', () => {
      emptyTimeline()
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())

      // The quick export and the Advanced one (ESCSUITE-632: the quick one's
      // name goes on to say what it exports).
      const downloads = screen.getAllByRole('button', { name: /^Download (WebM|MP4|GIF)(, Medium, no size limit)?$/ })
      expect(downloads).toHaveLength(2)
      for (const button of downloads) {
        expect(button).toBeDisabled()
        expect(button).toHaveAttribute('title', SENTENCE)
      }
    })

    it('disables the section button when the range is fine but the timeline is empty', () => {
      emptyTimeline()
      render(<ExportDialog isOpen={true} onClose={onClose} timeRange={{ start: 1, end: 3 }} />)

      const section = screen.getByRole('button', { name: /Export Section/ })
      expect(section).toBeDisabled()
      expect(section).toHaveAttribute('title', SENTENCE)
    })

    it('keeps the section button enabled for a positive range over a timeline with length', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} timeRange={{ start: 1, end: 3 }} />)

      expect(screen.getByRole('button', { name: /Export Section/ })).toBeEnabled()
    })

    it('judges a selected section by its own length', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} timeRange={{ start: 3, end: 3 }} />)

      const section = screen.getByRole('button', { name: /Export Section/ })
      expect(section).toBeDisabled()
      expect(section).toHaveAttribute('title', SENTENCE)
      // The whole timeline still has length, so exporting it all stays possible.
      expect(screen.getByRole('button', { name: QUICK_FULL_VIDEO })).toBeEnabled()
    })
  })

  // ESCSUITE-367: an export's audio is mixed one array per channel, and three
  // hours is as long as one array Chromium allocates holds. Only the stretch
  // encoded counts, so a section of a longer timeline still exports.
  describe('a timeline longer than three hours (ESCSUITE-367)', () => {
    const SENTENCE = 'Cannot export more than 3 hours at once: set in and out points and export it in sections'
    const longTimeline = () => {
      useEditorStore.setState((state) => ({
        project: {
          ...state.project,
          timeline: {
            ...state.project.timeline,
            clips: state.project.timeline.clips.map((c) => ({ ...c, duration: 3 * 3600 + 1, endTime: 3 * 3600 + 1 })),
          },
        },
      }))
    }

    it('disables the download with the sentence', () => {
      longTimeline()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      const button = screen.getByRole('button', { name: QUICK_DOWNLOAD_WEBM })
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('title', SENTENCE)
    })

    it('keeps a section enabled and disables only the full video', () => {
      longTimeline()
      render(<ExportDialog isOpen={true} onClose={onClose} timeRange={{ start: 1, end: 3 }} />)

      expect(screen.getByRole('button', { name: /Export Section/ })).toBeEnabled()
      const full = screen.getByRole('button', { name: QUICK_FULL_VIDEO })
      expect(full).toBeDisabled()
      expect(full).toHaveAttribute('title', SENTENCE)
    })

    // ESCSUITE-385: the reason lived only in `title`, a hover tooltip that a
    // keyboard or touch user never sees, and it told them to set in and out
    // points without saying how.
    const describedBy = (element: HTMLElement) =>
      (element.getAttribute('aria-describedby') ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ')

    it('says why in visible text naming the I and O keys, tied to both disabled downloads (ESCSUITE-385)', () => {
      longTimeline()
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      const notice = screen.getByText(SENTENCE, { exact: false })
      expect(notice).toBeVisible()
      expect(notice).toHaveTextContent(/press I\b.*\bO\b/i)

      const primary = screen.getByRole('button', { name: QUICK_DOWNLOAD_WEBM })
      fireEvent.click(advancedToggle())
      // The quick export's name goes on past its words (ESCSUITE-632), so
      // this finds the Advanced button alone.
      const advanced = screen.getAllByRole('button', { name: /^Download (WebM|MP4|GIF)$/ })
      expect(advanced).toHaveLength(1)
      for (const button of [primary, ...advanced]) {
        expect(button).toBeDisabled()
        expect(describedBy(button)).toContain(SENTENCE)
        expect(describedBy(button)).toMatch(/press I\b/i)
      }
    })

    it('names the toolbar buttons instead while single-key shortcuts are off (ESCSUITE-663)', () => {
      longTimeline()
      setSingleKeyShortcuts('escapeartist', false)
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        const notice = screen.getByText(SENTENCE, { exact: false })
        expect(notice).toHaveTextContent(/use the Set in point and Set out point buttons/)
        expect(notice).not.toHaveTextContent(/press I\b/i)
      } finally {
        act(() => setSingleKeyShortcuts('escapeartist', true))
      }
    })

    it('ties the reason to the full-video button alone when a section is set (ESCSUITE-385)', () => {
      longTimeline()
      render(<ExportDialog isOpen={true} onClose={onClose} timeRange={{ start: 1, end: 3 }} />)

      expect(screen.getByText(SENTENCE, { exact: false })).toBeVisible()
      expect(describedBy(screen.getByRole('button', { name: QUICK_FULL_VIDEO }))).toContain(SENTENCE)
      expect(screen.getByRole('button', { name: /Export Section/ })).not.toHaveAttribute('aria-describedby')
    })

    it('gives a zero-length section and the too-long full video a line each (ESCSUITE-385)', () => {
      longTimeline()
      render(<ExportDialog isOpen={true} onClose={onClose} timeRange={{ start: 3, end: 3 }} />)

      const section = describedBy(screen.getByRole('button', { name: /Export Section/ }))
      expect(section).toContain('Cannot export: the timeline is empty')
      expect(section).not.toContain(SENTENCE)
      const full = describedBy(screen.getByRole('button', { name: QUICK_FULL_VIDEO }))
      expect(full).toContain(SENTENCE)
      expect(full).toMatch(/press I\b/i)
    })

    it('shows no length notice for a timeline that exports (ESCSUITE-385)', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      expect(screen.queryByText(SENTENCE, { exact: false })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: QUICK_DOWNLOAD_WEBM })).not.toHaveAttribute('aria-describedby')
    })
  })

  describe('exporting a section', () => {
    it('offers section and full-video buttons once in and out points are set', async () => {
      store().setInPoint(1)
      store().setOutPoint(4)
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(screen.getByRole('button', { name: /Export Section \(0:01 - 0:04\)/ }))

      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
      expect(webmArgs()[2].timeRange).toEqual({ start: 1, end: 4 })
    })

    it('a range restored from a session or a project file is the section the dialog offers (ESCSUITE-245)', async () => {
      applyEditorBlock({ inPoint: 1, outPoint: 4, markers: [] })
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(screen.getByRole('button', { name: /Export Section \(0:01 - 0:04\)/ }))

      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
      expect(webmArgs()[2].timeRange).toEqual({ start: 1, end: 4 })
    })

    it('exports the whole timeline from the full-video button', async () => {
      store().setInPoint(1)
      store().setOutPoint(4)
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(screen.getByRole('button', { name: QUICK_FULL_VIDEO }))

      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
      expect(webmArgs()[2].timeRange).toBeUndefined()
    })

    it('orders a reversed in/out pair', () => {
      // The store's own setters swap a reversed pair, so drive the reversed
      // state in directly to prove the dialog orders it too.
      useEditorStore.setState({ inPoint: 4, outPoint: 1 })
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      expect(
        screen.getByRole('button', { name: /Export Section \(0:01 - 0:04\)/ })
      ).toBeInTheDocument()
    })

    it('prefers an explicit time range prop over the in/out points', async () => {
      store().setInPoint(1)
      store().setOutPoint(4)
      render(
        <ExportDialog isOpen={true} onClose={onClose} timeRange={{ start: 2, end: 3 }} />
      )

      fireEvent.click(screen.getByRole('button', { name: /Export Section \(0:02 - 0:03\)/ }))

      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
      expect(webmArgs()[2].timeRange).toEqual({ start: 2, end: 3 })
    })

    it('keeps the single download button when only one point is set', () => {
      store().setInPoint(1)
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      expect(screen.getByRole('button', { name: /download webm/i })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Export Section/ })).not.toBeInTheDocument()
    })

    // ESCSUITE-519: an edit that shortens the timeline (a clip sped up, one
    // removed) leaves the in and out points where they were. The section
    // offered was the raw pair, so a click exported seconds of black and
    // silence and still said "Export complete!".
    describe('a section past the end of the timeline (ESCSUITE-519)', () => {
      const PAST_END =
        'Cannot export the section: it starts at 0:06 and the timeline ends at 0:05. Set the in point before the end, or export the full video'
      const describedBy = (element: HTMLElement) =>
        (element.getAttribute('aria-describedby') ?? '')
          .split(/\s+/)
          .filter(Boolean)
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' ')

      it('cannot export a section wholly past the end, and says why in text tied to the button', async () => {
        // The store's setters are what a shortened timeline leaves behind:
        // the points stay where they were set.
        useEditorStore.setState({ inPoint: 6, outPoint: 8 })
        render(<ExportDialog isOpen={true} onClose={onClose} />)

        const section = screen.getByRole('button', { name: /Export Section/ })
        expect(section).toBeDisabled()
        expect(section).toHaveAttribute('title', PAST_END)
        expect(describedBy(section)).toContain(PAST_END)
        expect(screen.getByText(`${PAST_END}.`)).toBeVisible()

        // The whole timeline still exports, and with no line of its own.
        const full = screen.getByRole('button', { name: QUICK_FULL_VIDEO })
        expect(full).toBeEnabled()
        expect(full).not.toHaveAttribute('aria-describedby')

        // The Advanced download exports the section too, so it is off as well.
        fireEvent.click(advancedToggle())
        const advanced = advancedExport()
        expect(advanced).toBeDisabled()
        expect(describedBy(advanced)).toContain(PAST_END)
        fireEvent.click(advanced)
        fireEvent.click(section)
        await Promise.resolve()
        expect(mockExportToWebM).not.toHaveBeenCalled()
      })

      it('refuses a section that starts exactly at the end', () => {
        useEditorStore.setState({ inPoint: 5, outPoint: 8 })
        render(<ExportDialog isOpen={true} onClose={onClose} />)

        expect(screen.getByRole('button', { name: /Export Section/ })).toBeDisabled()
      })

      it('clamps a section that straddles the end, and the button says the clamped range', async () => {
        useEditorStore.setState({ inPoint: 1, outPoint: 8 })
        render(<ExportDialog isOpen={true} onClose={onClose} />)

        const section = screen.getByRole('button', { name: quickSection('0:01 - 0:05') })
        expect(section).toBeEnabled()
        expect(section).not.toHaveAttribute('aria-describedby')
        fireEvent.click(section)

        await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
        expect(webmArgs()[2].timeRange).toEqual({ start: 1, end: 5 })
      })

      it('clamps an explicit time range prop the same way', async () => {
        render(<ExportDialog isOpen={true} onClose={onClose} timeRange={{ start: 2, end: 9 }} />)

        fireEvent.click(screen.getByRole('button', { name: quickSection('0:02 - 0:05') }))

        await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
        expect(webmArgs()[2].timeRange).toEqual({ start: 2, end: 5 })
      })
    })

    // ESCSUITE-526: at 1.5x the 5 s clip ends at 3.333... s, no whole number
    // of frames. An in point a rounding error before that end left less than a
    // frame on the timeline, and "Export Section (0:03 - 0:03)" was enabled.
    describe('a section less than one frame before a fractional end (ESCSUITE-526)', () => {
      const AT_END =
        'Cannot export the section: it starts at 0:03, where the timeline ends. Set the in point before the end, or export the full video'
      const HAIR_BEFORE_END = 3.333333333333333

      it('refuses it like a section past the end, with the same reason line', () => {
        act(() => {
          store().setClipSpeed('clip1', 1.5)
        })
        useEditorStore.setState({ inPoint: HAIR_BEFORE_END, outPoint: 5 })
        render(<ExportDialog isOpen={true} onClose={onClose} />)

        // Before the fix this was "Export Section (0:03 - 0:03)", enabled. Now
        // it reads like any section past the end: the range the user chose.
        const section = screen.getByRole('button', { name: /Export Section/ })
        expect(section).toBeDisabled()
        expect(section).toHaveAttribute('title', AT_END)
        expect(screen.getByText(`${AT_END}.`)).toBeVisible()
        expect(screen.getByRole('button', { name: QUICK_FULL_VIDEO })).toBeEnabled()
      })

      // The section buttons disable themselves, so a click on them never
      // reaches handleExport. The MP4 retry offered after a WebM ExportError
      // has no disabled state: it is the route that drives handleExport's own
      // refusal, after the section has slipped to within a frame of the end.
      it('refuses it in handleExport too, reached through the MP4 retry', async () => {
        useEditorStore.setState({ inPoint: HAIR_BEFORE_END, outPoint: 5 })
        mockExportToWebM.mockRejectedValue(new ExportError('No supported video codec found.', []))
        const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
        const debugLog = vi.spyOn(console, 'debug').mockImplementation(() => {})
        try {
          render(<ExportDialog isOpen={true} onClose={onClose} />)
          fireEvent.click(screen.getByRole('button', { name: quickSection('0:03 - 0:05') }))
          await waitFor(() => expect(screen.getByRole('button', { name: 'Try MP4 Instead' })).toBeInTheDocument())

          // The clip is sped up underneath the open dialog: its end is now
          // a rounding error past the in point.
          act(() => {
            store().setClipSpeed('clip1', 1.5)
          })
          fireEvent.click(screen.getByRole('button', { name: 'Try MP4 Instead' }))
          await settle()

          // Neither the sliver of a section nor, in its place, the whole timeline.
          expect(mockExportToMP4).not.toHaveBeenCalled()
        } finally {
          errorLog.mockRestore()
          debugLog.mockRestore()
        }
      })
    })
  })

  describe('GIF export', () => {
    it('offers GIF as a third format under Advanced options', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())

      expect(gifRadio()).toBeEnabled()
      expect(screen.getByText('GIF (256 colours, no audio)')).toBeInTheDocument()
      // The other two radios must still be findable by name — the GIF label and
      // hint deliberately contain neither "WebM" nor "MP4".
      expect(screen.getByRole('radio', { name: /webm/i })).toBeInTheDocument()
      expect(screen.getByRole('radio', { name: /mp4/i })).toBeInTheDocument()
    })

    it('keeps the frame-rate control hidden until GIF is chosen', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())

      expect(screen.queryByLabelText(/frames per second/i)).not.toBeInTheDocument()

      fireEvent.click(gifRadio())

      expect(fpsSelect()).toHaveValue('15')
      expect(screen.getByText('10 fps (smallest file)')).toBeInTheDocument()
      expect(screen.getByText('15 fps')).toBeInTheDocument()
      expect(screen.getByText('20 fps (smoothest)')).toBeInTheDocument()
    })

    it('hides the Quality control for GIF, which cannot act on it', () => {
      // `exportGIF.ts` never reads `options.quality` — it is a video/audio
      // bitrate knob — so offering a select whose own labels promise "faster
      // export" / "slower export" would promise a trade-off that does not
      // exist. Hidden the same way the frame-rate select is shown: on the
      // selected format, with the value left in `advancedOptions` and in
      // `lastExportSettings` so switching back restores it.
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())

      expect(screen.getByText('Quality')).toBeInTheDocument()
      expect(screen.getByText('Low (faster export)')).toBeInTheDocument()

      fireEvent.click(gifRadio())

      expect(screen.queryByText('Quality')).not.toBeInTheDocument()
      expect(screen.queryByText('Low (faster export)')).not.toBeInTheDocument()
      expect(screen.queryByText('Medium')).not.toBeInTheDocument()
      expect(screen.queryByText('High (slower export)')).not.toBeInTheDocument()

      // And back: MP4 is a video format, so the control returns.
      fireEvent.click(screen.getByRole('radio', { name: /mp4/i }))

      expect(screen.getByText('Quality')).toBeInTheDocument()
      expect(screen.getByDisplayValue('Medium')).toBeInTheDocument()
    })

    it('offers only 720p, 480p and 360p for GIF, defaulting to 480p', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      chooseGif()

      // The project is 1920x1080 (the store's default), so the three widths
      // follow its 16:9 aspect — the same `getResolution` rule every format uses.
      expect(screen.getByText('720p — 1280×720')).toBeInTheDocument()
      expect(screen.getByText('480p — 854×480')).toBeInTheDocument()
      expect(screen.getByText('360p — 640×360')).toBeInTheDocument()
      expect(screen.queryByText(/^Project —/)).not.toBeInTheDocument()
      expect(screen.queryByText(/^1080p —/)).not.toBeInTheDocument()
      // A GIF at the project's own resolution is unpredictable and one at 1080p
      // is enormous, so neither is offered — and choosing GIF while 1080p was
      // selected lands on the spec's default rather than leaving the select on a
      // value it no longer lists.
      expect(screen.getByDisplayValue('480p — 854×480')).toBeInTheDocument()
    })

    it('moves a 1080p selection to 480p on the way into GIF', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())
      fireEvent.change(screen.getByDisplayValue(/^Project —/), { target: { value: '1080p' } })
      fireEvent.click(gifRadio())

      expect(screen.getByDisplayValue('480p — 854×480')).toBeInTheDocument()
    })

    it('moves a 360p selection to 480p on the way back to WebM', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      chooseGif()
      fireEvent.change(screen.getByDisplayValue('480p — 854×480'), { target: { value: '360p' } })
      expect(screen.getByDisplayValue('360p — 640×360')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('radio', { name: /webm/i }))

      // 360p is GIF-only; no video preset is 360p, so the selection has to move.
      expect(screen.getByDisplayValue('480p — 854×480')).toBeInTheDocument()
      expect(screen.queryByText('360p — 640×360')).not.toBeInTheDocument()
    })

    it('runs exportToGIF with the chosen fps, preset and range', async () => {
      store().setInPoint(1)
      store().setOutPoint(3)
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      chooseGif()
      fireEvent.change(fpsSelect(), { target: { value: '20' } })
      fireEvent.click(advancedExport())
      await settle()

      expect(mockExportToGIF).toHaveBeenCalledTimes(1)
      expect(mockExportToWebM).not.toHaveBeenCalled()
      expect(mockExportToMP4).not.toHaveBeenCalled()
      expect(gifArgs()[2]).toMatchObject({
        format: 'gif',
        resolution: '480p',
        fps: 20,
        timeRange: { start: 1, end: 3 },
      })
    })

    it('downloads the GIF as <project name>.gif and tells the host so', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      chooseGif()
      fireEvent.click(advancedExport())
      await settle()

      expect(clickedLinks[0].download).toBe('Test Project.gif')
      expect(mockSendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'EXPORT_COMPLETE',
          payload: expect.objectContaining({ format: 'gif', name: 'Test Project.gif' }),
        })
      )
      expect(mockAnalytics.exportStarted).toHaveBeenCalledWith('gif')
      expect(mockAnalytics.exportCompleted).toHaveBeenCalledWith('gif', expect.any(Number))
    })

    it('labels the Advanced button for GIF', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      chooseGif()

      expect(screen.getByRole('button', { name: /download gif/i })).toBeEnabled()
    })

    it('estimates the size before the export starts', () => {
      // 5 seconds of clip (the suite's own fixture), 480p of a 16:9 project is
      // 854x480, 15 fps -> 75 frames, at the pixels x frames x 0.3 heuristic.
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      chooseGif()

      expect(screen.getByText(/Estimated size/)).toBeInTheDocument()
      expect(screen.getByText(/75 frames/)).toBeInTheDocument()
    })

    it('re-estimates when the frame rate changes', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      chooseGif()
      const before = screen.getByText(/Estimated size/).textContent

      fireEvent.change(fpsSelect(), { target: { value: '10' } })

      expect(screen.getByText(/50 frames/)).toBeInTheDocument()
      expect(screen.getByText(/Estimated size/).textContent).not.toBe(before)
    })

    it('shows the live estimate the exporter reports while it runs', async () => {
      let report: ((p: ExportProgress) => void) | undefined
      mockExportToGIF.mockImplementation((...args: unknown[]) => {
        report = args[3] as (p: ExportProgress) => void
        return new Promise(() => {}) // never settles: the dialog stays on the progress view
      })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      chooseGif()
      fireEvent.click(advancedExport())
      await settle()

      act(() => {
        report!({ phase: 'encoding', progress: 40, message: 'Encoding frame 30/75...', estimatedBytes: 2_621_440 })
      })

      // Rendered through the same formatFileSize the media library uses, so one
      // formatter covers the whole app.
      expect(screen.getByText(/2\.5 MB/)).toBeInTheDocument()
    })

    it('warns past 30 seconds without refusing the export', () => {
      resetStoreForTest()
      store().setProject({ ...store().project, name: 'Test Project' })
      addClip('long', 0, 45)
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      chooseGif()

      expect(screen.getByText(/GIFs above 30 seconds get large/)).toBeInTheDocument()
      // A warning, not a gate.
      expect(screen.getByRole('button', { name: /download gif/i })).toBeEnabled()
    })

    it('does not warn for an export inside 30 seconds', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      chooseGif()

      expect(screen.queryByText(/GIFs above 30 seconds get large/)).not.toBeInTheDocument()
    })

    it('warns on the range, not the timeline, when in/out points are set', () => {
      resetStoreForTest()
      store().setProject({ ...store().project, name: 'Test Project' })
      addClip('long', 0, 45)
      store().setInPoint(0)
      store().setOutPoint(5)
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      chooseGif()

      // 45 seconds of timeline but a 5-second section: the warning is about what
      // will actually be encoded.
      expect(screen.queryByText(/GIFs above 30 seconds get large/)).not.toBeInTheDocument()
    })

    it('hides the background-tab note for GIF and says what GIF needs instead', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())
      expect(
        screen.getByText(/MP4 exports keep encoding in a background tab/)
      ).toBeInTheDocument()

      fireEvent.click(gifRadio())

      // That note is about the two video formats' decoders; GIF has none.
      expect(
        screen.queryByText(/MP4 exports keep encoding in a background tab/)
      ).not.toBeInTheDocument()
      expect(screen.getByText(/GIF export needs this tab visible and has no sound/)).toBeInTheDocument()
    })

    it('still says WebM needs the tab visible when the browser has no MP4 support (ESCSUITE-173)', async () => {
      // WebM drives the same `elementFrames.ts` rAF readiness poll GIF does —
      // the browser throttles it once the tab is hidden — but the note used to
      // be bundled with MP4's own "keeps encoding in a background tab"
      // sentence and hidden entirely whenever `mp4Supported` was false, taking
      // the equally-true WebM fact down with it.
      //
      // Both probes are async since ESCSUITE-175 and `mp4Supported` starts
      // optimistically `true`, so the note is not there until the probe
      // actually resolves `video: false` — `waitFor` rather than a bare
      // `getByText` right after render.
      mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      await waitFor(() => expect(screen.getByText(/WebM needs this tab visible/)).toBeInTheDocument())

      // The third operand's false side (rereview MINOR a / ESCSUITE-173):
      // `effectiveAdvancedFormat === 'webm'` must actually gate the note off
      // when GIF is selected instead, with MP4 unsupported but WebM itself
      // still fine — the old gate's only reacher for this side selected
      // 'mp4' (the fallback case below), whose effective format is now
      // 'webm' too, so nothing was left covering a GIF selection here.
      chooseGif()
      expect(screen.queryByText(/WebM needs this tab visible/)).not.toBeInTheDocument()
    })

    it('still says it for a restored MP4 preference the browser cannot honour (MEDIUM 3 / ESCSUITE-173)', async () => {
      // `advancedOptions.format` stays the SAVED 'mp4' here (ESCSUITE-22's own
      // "falls back to WebM when MP4 is chosen" case) — the dialog's own
      // `effectiveAdvancedFormat` is what actually exports, and is 'webm'.
      // Gating the note on the selected format rather than the effective one
      // missed exactly this case.
      mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
      mockGetSetting.mockResolvedValue({ format: 'mp4', quality: 'medium', resolution: 'project' })
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      // Wait for the restored setting to actually land — `advancedOptions`
      // starts at the default 'webm', so checking the note right away would
      // pass before the race this test is about even runs.
      await waitFor(() => expect(screen.getByRole('radio', { name: /mp4/i })).toBeChecked())

      // And wait for the (also async, ESCSUITE-175) MP4 probe to actually
      // resolve `video: false`, same reasoning as the case above.
      await waitFor(() => expect(screen.getByText(/WebM needs this tab visible/)).toBeInTheDocument())
    })

    it('says nothing about WebM when neither video format is supported (MEDIUM 3 / ESCSUITE-173)', async () => {
      // `advancedOptions.format` defaults to 'webm', so gating on the selected
      // format alone showed the WebM tab-visibility note right beside the
      // "Exporting needs WebCodecs" alert — advertising a requirement of a
      // format the dialog has just disabled.
      mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
      mockIsWebMExportSupported.mockResolvedValue({ video: false, audio: true })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await waitFor(() => expect(primaryExport()).toBeDisabled())

      expect(screen.queryByText(/WebM needs this tab visible/)).not.toBeInTheDocument()
    })

    it('leaves GIF enabled, and says so, when the browser has no WebCodecs', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
      mockIsWebMExportSupported.mockResolvedValue({ video: false, audio: true })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await waitFor(() => expect(primaryExport()).toBeDisabled())
      await settle()

      // The ESCSUITE-22 alert is still there, and now carries the sentence that
      // stops it being a dead end.
      expect(
        screen.getByText(/Exporting needs WebCodecs, which this browser does not provide/)
      ).toBeInTheDocument()
      expect(screen.getByText(/GIF export needs no WebCodecs/)).toBeInTheDocument()

      fireEvent.click(advancedToggle())
      expect(gifRadio()).toBeEnabled()
      expect(screen.getByRole('radio', { name: /webm/i })).toBeDisabled()
      expect(screen.getByRole('radio', { name: /mp4/i })).toBeDisabled()

      fireEvent.click(gifRadio())
      const button = screen.getByRole('button', { name: /download gif/i })
      expect(button).toBeEnabled()
      expect(button).not.toHaveAttribute('title')
    })

    it('exports GIF in a browser with no WebCodecs', async () => {
      mockIsMP4ExportSupported.mockResolvedValue({ video: false, audio: true })
      mockIsWebMExportSupported.mockResolvedValue({ video: false, audio: true })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await waitFor(() => expect(primaryExport()).toBeDisabled())
      await settle()
      chooseGif()
      fireEvent.click(screen.getByRole('button', { name: /download gif/i }))
      await settle()

      expect(mockExportToGIF).toHaveBeenCalledTimes(1)
    })

    it('remembers the frame rate with the rest of the advanced settings', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      chooseGif()
      fireEvent.change(fpsSelect(), { target: { value: '10' } })
      fireEvent.click(advancedExport())
      await settle()

      expect(mockSetSetting).toHaveBeenCalledWith('lastExportSettings', {
        format: 'gif',
        quality: 'medium',
        resolution: '480p',
        fps: 10,
      })
    })

    it('restores a saved setting that predates the frame rate at the default', async () => {
      mockGetSetting.mockResolvedValue({ format: 'gif', quality: 'high', resolution: '480p' })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await waitFor(() => expect(gifRadio()).toBeChecked())

      // A setting saved before this ticket carries no fps at all.
      expect(fpsSelect()).toHaveValue('15')
    })

    it('surfaces a failed GIF export inline, with no format fallback offered', async () => {
      mockExportToGIF.mockRejectedValue(new ExportError('quantiser gave up', []))
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      const debugLog = vi.spyOn(console, 'debug').mockImplementation(() => {})
      try {
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        chooseGif()
        fireEvent.click(advancedExport())
        await settle()

        expect(screen.getByRole('alert')).toHaveTextContent('Export failed: quantiser gave up')
        // "Try MP4 Instead" is WebM's own recovery (ESCSUITE-29 Mechanism 1): a
        // GIF failure is not a codec problem another codec would solve.
        expect(screen.queryByRole('button', { name: /try mp4 instead/i })).not.toBeInTheDocument()
        expect(mockAnalytics.exportFailed).toHaveBeenCalledWith('gif', 'ExportError', expect.any(Number))
        // The diagnostic trail is labelled for the format that actually ran.
        expect(debugLog).toHaveBeenCalledWith('[GIF Export] Diagnostic log:', [])
      } finally {
        errorLog.mockRestore()
        debugLog.mockRestore()
      }
    })

    it('stops a GIF export when Cancel is clicked', async () => {
      let signal: AbortSignal | undefined
      mockExportToGIF.mockImplementation((...args: unknown[]) => {
        signal = args[5] as AbortSignal
        return new Promise(() => {})
      })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      chooseGif()
      fireEvent.click(advancedExport())
      await settle()

      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))

      expect(signal!.aborted).toBe(true)
      expect(onClose).toHaveBeenCalled()
    })
  })

  // ESCSUITE-292 fix round 3: jsdom has no layout, so the guarantee is pinned
  // on the stylesheet itself. The overlay centres the dialog; without a
  // max-height a dialog taller than the window overflowed both edges with no
  // way to scroll to its ends. With Advanced options open, the Audio loudness
  // choice and a no-AAC browser's silent-MP4 note, it measured 1,020 px in
  // Firefox at 1280x720 and put "Download MP4" below the window — every MP4
  // export in the e2e suite (Firefox, Linux Chromium) waited on that click
  // until its test timed out.
  describe('fits the window', () => {
    // The module's own stylesheet, read as text: vitest does not process CSS.
    const css = readFileSync(join(__dirname, 'ExportDialog.module.css'), 'utf8')
    const rule = (selector: string) => css.match(new RegExp(`\\${selector} \\{([^}]*)\\}`))?.[1] ?? ''

    it('caps the dialog at the window height and lets the body scroll', () => {
      expect(rule('.dialog')).toMatch(/max-height:\s*calc\(100vh/)
      expect(rule('.dialog')).toMatch(/flex-direction:\s*column/)
      expect(rule('.body')).toMatch(/overflow-y:\s*auto/)
      expect(rule('.body')).toMatch(/min-height:\s*0/)
    })
  })

  // ESCSUITE-292: every video export measures its mix (ITU-R BS.1770-4) and,
  // when a target is chosen here, normalises it under a −1 dBTP limiter. The
  // choice lives beside Quality and is remembered with it; the measurement is
  // reported on the completion line, which the one live region announces.
  describe('audio loudness (ESCSUITE-292)', () => {
    const loudnessSelect = () => screen.getByLabelText(/audio loudness/i)

    it('offers off and the three targets beside Quality, off by default, and hides them for GIF', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())

      const select = loudnessSelect()
      expect(select).toHaveValue('off')
      expect(Array.from((select as HTMLSelectElement).options).map((o) => o.textContent)).toEqual([
        'Off',
        '\u221214 LUFS (streaming)',
        '\u221216 LUFS (podcast/mobile)',
        '\u221223 LUFS (broadcast)',
      ])

      expect(select).toHaveAccessibleDescription('Every export is measured. A target also holds peaks under \u22121 dBTP.')

      fireEvent.click(gifRadio())
      expect(screen.queryByLabelText(/audio loudness/i)).not.toBeInTheDocument()
    })

    it('exports with the chosen target from the advanced button and remembers it', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())
      fireEvent.change(loudnessSelect(), { target: { value: '-16' } })

      fireEvent.click(advancedExport())

      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
      expect(webmArgs()[2]).toMatchObject({ format: 'webm', loudnessTarget: -16 })
      expect(mockSetSetting).toHaveBeenCalledWith('lastExportSettings', {
        format: 'webm',
        quality: 'medium',
        resolution: 'project',
        fps: 15,
        loudnessTarget: -16,
      })
    })

    it('goes back to off when Off is chosen again', async () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(advancedToggle())
      fireEvent.change(loudnessSelect(), { target: { value: '-23' } })
      fireEvent.change(loudnessSelect(), { target: { value: 'off' } })
      expect(loudnessSelect()).toHaveValue('off')

      fireEvent.click(advancedExport())

      await waitFor(() => expect(mockExportToWebM).toHaveBeenCalledTimes(1))
      expect(webmArgs()[2].loudnessTarget).toBeUndefined()
    })

    it('restores a saved target, and treats a stale one as off', async () => {
      mockGetSetting.mockResolvedValue({ format: 'mp4', quality: 'medium', resolution: 'project', loudnessTarget: -23 })
      const { unmount } = render(<ExportDialog isOpen={true} onClose={onClose} />)
      await waitFor(() => expect(loudnessSelect()).toHaveValue('-23'))
      unmount()

      mockGetSetting.mockResolvedValue({ format: 'mp4', quality: 'medium', resolution: 'project', loudnessTarget: -20 })
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      await waitFor(() => expect(screen.getByRole('radio', { name: /mp4/i })).toBeChecked())
      expect(loudnessSelect()).toHaveValue('off')
    })

    it('reports the measurement, the gain and the limiter on the completion line, announced once', async () => {
      mockExportToWebM.mockResolvedValue({
        ...exported(new Blob()),
        loudness: { measuredLufs: -18.34, truePeakDbtp: -2, gainDb: 4.34, targetLufs: -14, limited: true },
      })
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())

      const line =
        'Export complete! Measured \u221218.3 LUFS \u00b7 gain +4.3 dB \u00b7 the limiter held the peaks, so the mix lands below the target'
      await waitFor(() => expect(screen.getByText(line)).toBeInTheDocument())
      expect(liveRegion()?.textContent).toBe(`${line}. File Test Project.webm. Size 1 KB. (100%)`)
      expect(document.querySelectorAll('[role="status"]')).toHaveLength(1)
    })

    it('reports the measurement alone when normalising was off', async () => {
      mockExportToWebM.mockResolvedValue({
        ...exported(new Blob()),
        loudness: { measuredLufs: -20.04, truePeakDbtp: -6, gainDb: 0, targetLufs: null, limited: false },
      })
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      fireEvent.click(primaryExport())

      await waitFor(() =>
        expect(screen.getByText('Export complete! Measured \u221220.0 LUFS')).toBeInTheDocument()
      )
    })
  })

  // ESCSUITE-220: a render-time throw elsewhere in the editor unmounts this
  // dialog through the app's ErrorBoundary, and nothing else would stop the
  // export it started — its decodeWorker, encoders and muxer would run on
  // behind the error panel until Reload. `main.tsx` hands the boundary
  // `disposeLiveExport()` as `onError`; these pin the dialog's half of that
  // contract: a run registers itself in the slot when it starts and clears
  // itself when it settles or is cancelled.
  describe('disposeLiveExport (ESCSUITE-220)', () => {
    interface AbortableRun {
      signal: AbortSignal
      /**
       * How many times the run's abort handling has run — the scripted
       * stand-in for the real exporter's own release (its catch closes the
       * encoders and disposes the VideoDecodeManager on an
       * ExportAbortedError; that release is pinned in the exporters' suites).
       */
      releases: number
      promise: Promise<unknown>
      finish: () => void
      fail: (e: unknown) => void
    }

    /**
     * WebM runs that stay in flight until finished, failed or aborted. With
     * `rejectOnAbort` false an aborted run still counts its release but only
     * rejects when its test says so, for a run whose rejection lands late.
     */
    function abortableRuns({ rejectOnAbort = true } = {}) {
      const runs: AbortableRun[] = []
      mockExportToWebM.mockImplementation((...args: unknown[]) => {
        const signal = args[5] as AbortSignal
        const run = { signal, releases: 0 } as AbortableRun
        run.promise = new Promise((resolve, reject) => {
          run.finish = () => resolve(exported(new Blob()))
          run.fail = reject
          signal.addEventListener('abort', () => {
            run.releases++
            if (rejectOnAbort) reject(new ExportAbortedError())
          })
        })
        runs.push(run)
        return run.promise
      })
      return runs
    }

    let abortCalls: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
      // The slot is module state. Earlier tests in this file leave runs that
      // never settle and are never cancelled, so empty it before counting.
      disposeLiveExport()
      abortCalls = vi.spyOn(AbortController.prototype, 'abort')
    })

    afterEach(() => {
      abortCalls.mockRestore()
    })

    it('aborts the export in flight, which rejects with the abort and releases once', async () => {
      const runs = abortableRuns()
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(primaryExport())
      await waitFor(() => expect(runs).toHaveLength(1))
      expect(runs[0].signal.aborted).toBe(false)

      disposeLiveExport()

      expect(runs[0].signal.aborted).toBe(true)
      await expect(runs[0].promise).rejects.toBeInstanceOf(ExportAbortedError)
      expect(runs[0].releases).toBe(1)

      // A second call — the boundary's, after anything else already did it —
      // finds the slot empty: no second abort, no second release.
      disposeLiveExport()
      await settle()
      expect(abortCalls).toHaveBeenCalledTimes(1)
      expect(runs[0].releases).toBe(1)
      // An abort is not a failure, here as on the Cancel path.
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('is a no-op when no export has started', () => {
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      expect(() => disposeLiveExport()).not.toThrow()
      expect(abortCalls).not.toHaveBeenCalled()
    })

    it('is a no-op once the export has finished', async () => {
      const runs = abortableRuns()
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(primaryExport())
      await waitFor(() => expect(runs).toHaveLength(1))

      runs[0].finish()
      await settle()
      expect(clickedLinks).toHaveLength(1)

      disposeLiveExport()

      expect(abortCalls).not.toHaveBeenCalled()
      expect(runs[0].signal.aborted).toBe(false)
      expect(runs[0].releases).toBe(0)
    })

    it('holds the second export once the first has failed', async () => {
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const runs = abortableRuns()
        render(<ExportDialog isOpen={true} onClose={onClose} />)
        fireEvent.click(primaryExport())
        await waitFor(() => expect(runs).toHaveLength(1))
        runs[0].fail(new Error('Encoding failed'))
        await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())

        fireEvent.click(primaryExport())
        await waitFor(() => expect(runs).toHaveLength(2))

        disposeLiveExport()

        expect(runs[1].signal.aborted).toBe(true)
        expect(runs[1].releases).toBe(1)
        expect(runs[0].signal.aborted).toBe(false)
        expect(abortCalls).toHaveBeenCalledTimes(1)
        await settle()
      } finally {
        errorLog.mockRestore()
      }
    })

    it('finds nothing to abort after Cancel has stopped the export', async () => {
      const runs = abortableRuns()
      render(<ExportDialog isOpen={true} onClose={onClose} />)
      fireEvent.click(primaryExport())
      await waitFor(() => expect(runs).toHaveLength(1))

      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
      expect(abortCalls).toHaveBeenCalledTimes(1)
      expect(runs[0].releases).toBe(1)

      disposeLiveExport()
      await settle()

      expect(abortCalls).toHaveBeenCalledTimes(1)
      expect(runs[0].releases).toBe(1)
    })

    it("does not let a cancelled export's late rejection drop the export started after it", async () => {
      const runs = abortableRuns({ rejectOnAbort: false })
      render(<ExportDialog isOpen={true} onClose={onClose} />)

      // A starts and is cancelled; its promise has not rejected yet.
      fireEvent.click(primaryExport())
      await waitFor(() => expect(runs).toHaveLength(1))
      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))

      // B starts while A is still unsettled.
      fireEvent.click(primaryExport())
      await waitFor(() => expect(runs).toHaveLength(2))

      // A's rejection lands now, so its `finally` runs with B registered.
      runs[0].fail(new ExportAbortedError())
      await settle()

      disposeLiveExport()

      expect(runs[1].signal.aborted).toBe(true)
      expect(runs[1].releases).toBe(1)
    })

    // The ordering pin, mirroring ESCAPECRAFT's (useRecordingController.test.ts,
    // ESCSUITE-212 R2): the fix rests on the slot still holding the run when
    // the real ErrorBoundary's componentDidCatch calls onError, i.e. on nothing
    // the crashed subtree's teardown does clearing it first. This mounts the
    // real dialog beside a throwing sibling under the real shared boundary and
    // asserts — synchronously, inside onError — that the call onError makes is
    // what aborts the export.
    it('is still holding the run when the real ErrorBoundary calls onError (ordering pin)', async () => {
      const runs = abortableRuns()
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      let onErrorRan = false

      function Boom({ shouldThrow }: { shouldThrow: boolean }) {
        if (shouldThrow) {
          throw new Error('boom')
        }
        return null
      }

      function tree(shouldThrow: boolean) {
        return (
          <ErrorBoundary
            onError={() => {
              onErrorRan = true
              // Not aborted by anything before this call...
              expect(runs[0].signal.aborted).toBe(false)
              disposeLiveExport()
              // ...and aborted by it, synchronously, before onError returns.
              expect(runs[0].signal.aborted).toBe(true)
              expect(runs[0].releases).toBe(1)
            }}
          >
            <ExportDialog isOpen={true} onClose={onClose} />
            <Boom shouldThrow={shouldThrow} />
          </ErrorBoundary>
        )
      }

      try {
        const { rerender } = render(tree(false))
        fireEvent.click(primaryExport())
        await waitFor(() => expect(runs).toHaveLength(1))

        rerender(tree(true))
        await settle()

        // Not vacuous: onError genuinely ran, the dialog is gone, and the run
        // it aborted is the one the dialog started — released exactly once.
        expect(onErrorRan).toBe(true)
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(runs[0].releases).toBe(1)
        expect(abortCalls).toHaveBeenCalledTimes(1)
      } finally {
        errorLog.mockRestore()
      }
    })
  })
})
