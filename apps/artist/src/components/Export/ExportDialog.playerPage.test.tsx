// The export dialog's "Player page" option (ESCSUITE-564): `<name>.html`
// beside an exported WebM or MP4, as a second download, or written with the
// video into a folder the user picks where the browser has a folder picker.
// The page itself is `core/playerPage.ts`'s, tested there and in
// apps/e2e/tests/export/player-page.spec.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ExportDialog } from './ExportDialog'
import type { ExportSink } from '../../core/saveFile'
import { captionStyleFor } from '../../core/captions'
import { resetStoreForTest, store, addClip } from '../../test/fixtures/projectStore'
import {
  domError,
  fakeFolderHandle,
  installFolderPicker,
  installSavePicker,
  type FakeFolderHandle,
} from '../../test/doubles/fileHandle'

const { mockExportToWebM, mockExportToGIF } = vi.hoisted(() => ({
  mockExportToWebM: vi.fn(),
  mockExportToGIF: vi.fn(),
}))

vi.mock('../../core/exporter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../core/exporter')>()),
  exportToWebM: mockExportToWebM,
  exportToMP4: vi.fn(),
  exportToGIF: mockExportToGIF,
  isMP4ExportSupported: () => Promise.resolve({ video: true, audio: true }),
  isWebMExportSupported: () => Promise.resolve({ video: true, audio: true }),
}))
vi.mock('../../core/storage', () => ({
  getSetting: () => Promise.resolve(undefined),
  setSetting: () => Promise.resolve(),
  revokeSourceThumbnails: vi.fn(),
}))
vi.mock('../../utils/integration', () => ({ sendMessage: vi.fn() }))
vi.mock('../../utils/analytics', () => ({
  analytics: { exportStarted: vi.fn(), exportCompleted: vi.fn(), exportFailed: vi.fn() },
}))

const style = captionStyleFor({ width: 1920, height: 1080 })
const playerPage = () => screen.getByRole('checkbox', { name: 'Player page' })
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')
// ESCSUITE-632: the quick export's accessible name says what it exports after its words.
const QUICK_DOWNLOAD_WEBM = 'Download WebM, Medium, no size limit'
const QUICK_EXPORT_WEBM = 'Export WebM…, Medium, no size limit'

/** An exporter that writes `bytes` through the sink it is handed, or returns them as a Blob without one. */
const exportsBytes = (bytes: number[]) => async (...args: unknown[]) => {
  const sink = args[7] as ExportSink | undefined
  if (!sink) return { blob: new Blob([new Uint8Array(bytes)]), audio: true }
  const writer = sink.writable.getWriter()
  await writer.write({ type: 'write', data: new Uint8Array(bytes), position: 0 })
  await writer.close()
  return { blob: await sink.finish('video/webm'), audio: true }
}

describe('ExportDialog: the player page (ESCSUITE-564)', () => {
  let clicked: { name: string; blob: Blob }[]
  let originalClick: () => void
  let uninstall: (() => void)[]

  beforeEach(() => {
    vi.clearAllMocks()
    uninstall = []
    clicked = []
    originalClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      const calls = vi.mocked(URL.createObjectURL).mock.calls
      clicked.push({ name: this.download, blob: calls[calls.length - 1][0] as Blob })
    }
    mockExportToWebM.mockReset()
    mockExportToWebM.mockImplementation(exportsBytes([1, 2, 3]))
    mockExportToGIF.mockReset()
    resetStoreForTest()
    store().setProject({ ...store().project, name: 'Talk' })
    addClip('clip1', 0, 10)
    store().addCaptionCues(
      [
        { start: 1, end: 3, text: 'Before the section' },
        { start: 5, end: 7, text: 'In <the> section' },
      ],
      style,
      { language: 'en' }
    )
    store().addMarker(6, 'Demo')
  })

  afterEach(() => {
    HTMLAnchorElement.prototype.click = originalClick
    uninstall.forEach((remove) => remove())
  })

  it('is off by default, so an export downloads the video alone', async () => {
    render(<ExportDialog isOpen={true} onClose={vi.fn()} />)
    expect(playerPage()).not.toBeChecked()
    expect(screen.getByText(/Also writes Talk\.html beside the video/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: QUICK_DOWNLOAD_WEBM }))

    await waitFor(() => expect(clicked).toHaveLength(1))
    expect(clicked[0].name).toBe('Talk.webm')
  })

  it('downloads the page after the video, with the captions and chapters of the section exported', async () => {
    render(<ExportDialog isOpen={true} onClose={vi.fn()} timeRange={{ start: 4, end: 10 }} />)
    fireEvent.click(playerPage())

    fireEvent.click(screen.getByRole('button', { name: /Export Section/ }))

    await waitFor(() => expect(clicked).toHaveLength(2))
    expect(clicked.map((c) => c.name)).toEqual(['Talk.webm', 'Talk.html'])
    expect(clicked[1].blob.type).toBe('text/html')
    const doc = parse(await clicked[1].blob.text())
    expect(doc.querySelector('video')!.getAttribute('src')).toBe('Talk.webm')
    expect(doc.title).toBe('Talk')
    // Timed from the section's start: the cue before it is gone.
    const lines = [...doc.querySelectorAll('ol.transcript button')]
    expect(lines.map((b) => [b.getAttribute('data-start'), b.querySelector('.cue')!.textContent])).toEqual([
      ['1', 'In <the> section'],
    ])
    expect(doc.querySelector('ol.transcript')!.getAttribute('lang')).toBe('en')
    expect([...doc.querySelectorAll('ol.chapters button')].map((b) => b.textContent)).toEqual(['0:00 Intro', '0:02 Demo'])
  })

  it('leaves out of the transcript the captions a silenced range removed (ESCSUITE-612)', async () => {
    store().addCaptionCues([{ start: 8, end: 9, text: 'my password is hunter2' }], style)
    expect(store().silenceRange(7.5, 9.5)).toMatchObject({ kind: 'silenced', removedCaptions: 1 })
    render(<ExportDialog isOpen={true} onClose={vi.fn()} />)
    fireEvent.click(playerPage())

    fireEvent.click(screen.getByRole('button', { name: QUICK_DOWNLOAD_WEBM }))

    await waitFor(() => expect(clicked).toHaveLength(2))
    const html = await clicked[1].blob.text()
    expect(html).not.toContain('hunter2')
    const lines = [...parse(html).querySelectorAll('ol.transcript .cue')].map((cue) => cue.textContent)
    expect(lines).toEqual(['Before the section', 'In <the> section'])
  })

  it('names both files so the browser keeps the names the page points at', async () => {
    // A download or a folder takes no `/`, `:`, `"`… in a name: the browser
    // would rename the video, and the page would look for a file not there.
    store().setProject({ ...store().project, name: ' Q1/Q2: "Review" ' })
    render(<ExportDialog isOpen={true} onClose={vi.fn()} />)
    fireEvent.click(playerPage())

    fireEvent.click(screen.getByRole('button', { name: QUICK_DOWNLOAD_WEBM }))

    await waitFor(() => expect(clicked).toHaveLength(2))
    expect(clicked.map((c) => c.name)).toEqual(['Q1_Q2_ _Review_.webm', 'Q1_Q2_ _Review_.html'])
    const doc = parse(await clicked[1].blob.text())
    expect(decodeURIComponent(doc.querySelector('video')!.getAttribute('src')!)).toBe('Q1_Q2_ _Review_.webm')
    // The title is the project's own.
    expect(doc.title).toBe('Q1/Q2: "Review"')
  })

  it('writes no page beside a GIF', async () => {
    mockExportToGIF.mockResolvedValue({ blob: new Blob([new Uint8Array([7])]), audio: false })
    render(<ExportDialog isOpen={true} onClose={vi.fn()} />)
    fireEvent.click(playerPage())
    fireEvent.click(screen.getByRole('button', { name: 'Advanced options' }))
    fireEvent.click(screen.getByRole('radio', { name: /GIF/ }))

    fireEvent.click(screen.getByRole('button', { name: 'Download GIF' }))

    await waitFor(() => expect(clicked).toHaveLength(1))
    expect(clicked[0].name).toBe('Talk.gif')
  })

  describe('where the browser has a folder picker', () => {
    let folder: FakeFolderHandle

    beforeEach(() => {
      folder = fakeFolderHandle('Videos', ['Talk.html'])
      uninstall.push(installSavePicker(() => Promise.reject(domError('AbortError'))))
      uninstall.push(installFolderPicker(async () => folder.handle))
    })

    it('writes both files into the folder picked, under free names, and downloads nothing', async () => {
      render(<ExportDialog isOpen={true} onClose={vi.fn()} />)
      fireEvent.click(playerPage())
      expect(screen.getAllByRole('button', { name: QUICK_EXPORT_WEBM }).length).toBeGreaterThan(0)

      fireEvent.click(screen.getAllByRole('button', { name: QUICK_EXPORT_WEBM })[0])

      await waitFor(() =>
        expect(screen.getAllByText('Export complete! Saved Talk-2.webm and Talk-2.html.').length).toBeGreaterThan(0)
      )
      expect(clicked).toHaveLength(0)
      expect(folder.files.get('Talk-2.webm')!.bytes()).toEqual([1, 2, 3])
      const page = new TextDecoder().decode(new Uint8Array(folder.files.get('Talk-2.html')!.bytes()!))
      expect(parse(page).querySelector('video')!.getAttribute('src')).toBe('Talk-2.webm')
      // The file that was there is left as it was.
      expect(folder.files.get('Talk.html')!.bytes()).toEqual([0])
    })

    it('keeps the GIF on the save picker', () => {
      render(<ExportDialog isOpen={true} onClose={vi.fn()} />)
      fireEvent.click(playerPage())
      fireEvent.click(screen.getByRole('button', { name: 'Advanced options' }))
      fireEvent.click(screen.getByRole('radio', { name: /GIF/ }))
      expect(screen.getByRole('button', { name: 'Export GIF…' })).toBeInTheDocument()
    })

    it('starts nothing when the folder picker is cancelled', async () => {
      uninstall.push(installFolderPicker(() => Promise.reject(domError('AbortError'))))
      render(<ExportDialog isOpen={true} onClose={vi.fn()} />)
      fireEvent.click(playerPage())

      fireEvent.click(screen.getAllByRole('button', { name: QUICK_EXPORT_WEBM })[0])

      await waitFor(() =>
        expect((window as unknown as { showDirectoryPicker: ReturnType<typeof vi.fn> }).showDirectoryPicker).toHaveBeenCalled()
      )
      await Promise.resolve()
      expect(mockExportToWebM).not.toHaveBeenCalled()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('downloads both where the page may not open it', async () => {
      uninstall.push(installFolderPicker(() => Promise.reject(domError('SecurityError'))))
      render(<ExportDialog isOpen={true} onClose={vi.fn()} />)
      fireEvent.click(playerPage())

      fireEvent.click(screen.getAllByRole('button', { name: QUICK_EXPORT_WEBM })[0])

      await waitFor(() => expect(clicked.map((c) => c.name)).toEqual(['Talk.webm', 'Talk.html']))
    })

    it('says so when the folder cannot be read, and starts nothing', async () => {
      vi.mocked(folder.handle.getFileHandle).mockRejectedValueOnce(domError('NotAllowedError', 'No access.'))
      render(<ExportDialog isOpen={true} onClose={vi.fn()} />)
      fireEvent.click(playerPage())

      fireEvent.click(screen.getAllByRole('button', { name: QUICK_EXPORT_WEBM })[0])

      expect(await screen.findByRole('alert')).toHaveTextContent('Export failed: Could not choose where to save: No access.')
      expect(mockExportToWebM).not.toHaveBeenCalled()
    })

    it('says which file could not be written when the page is refused', async () => {
      render(<ExportDialog isOpen={true} onClose={vi.fn()} />)
      fireEvent.click(playerPage())
      // Two lookups name the free names and one makes the video; the page's is next.
      const getFileHandle = vi.mocked(folder.handle.getFileHandle)
      const real = getFileHandle.getMockImplementation()!
      getFileHandle.mockImplementation(async (name: string, options?: FileSystemGetFileOptions) => {
        if (name === 'Talk-2.html' && options?.create) throw domError('NotAllowedError')
        return real(name, options)
      })

      fireEvent.click(screen.getAllByRole('button', { name: QUICK_EXPORT_WEBM })[0])

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Export failed: Could not write "Talk-2.html": permission to write to it was taken away.'
      )
      // The video is in the folder all the same.
      expect(folder.files.get('Talk-2.webm')!.bytes()).toEqual([1, 2, 3])
    })
  })
})
