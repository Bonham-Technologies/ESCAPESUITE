// File > Export Frame... and Copy Frame (ESCSUITE-568): where the PNG goes.
//
// The drawing itself is `core/exportFrame.test.ts`'s; here it is a double, so
// each test can say what the frame came to and assert on the picker, the
// download, the clipboard and the words the user is shown.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useFrameExport } from './useFrameExport'
import { canCopyPng, copyPngToClipboard, renderFramePng } from '../core/exportFrame'
import { downloadBlob } from '../utils/downloadBlob'
import { domError, fakeFileHandle, installSavePicker } from '../test/doubles/fileHandle'
import { useEditorStore } from '../store/projectStore'
import { addClip, resetStoreForTest } from '../test/fixtures/projectStore'

vi.mock('../core/exportFrame', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/exportFrame')>()),
  renderFramePng: vi.fn(),
  canCopyPng: vi.fn(() => true),
  copyPngToClipboard: vi.fn(async () => {}),
}))
vi.mock('../utils/downloadBlob', () => ({ downloadBlob: vi.fn() }))

const PNG = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
const notify = vi.fn()
let uninstallPicker: (() => void) | null = null

const mount = () => renderHook(() => useFrameExport(notify))

beforeEach(() => {
  resetStoreForTest()
  vi.mocked(renderFramePng).mockResolvedValue(PNG)
  vi.mocked(canCopyPng).mockReturnValue(true)
  useEditorStore.setState((s) => ({ project: { ...s.project, name: 'Demo' } }))
  addClip('a', 0, 4)
  useEditorStore.setState({ currentTime: 1.5 })
})

afterEach(() => {
  uninstallPicker?.()
  uninstallPicker = null
  vi.clearAllMocks()
})

describe('Export Frame', () => {
  it('draws the playhead’s frame at the project resolution and downloads it where there is no picker', async () => {
    const { result } = mount()

    await act(() => result.current.exportFrame())

    const { project } = useEditorStore.getState()
    expect(renderFramePng).toHaveBeenCalledWith(
      expect.objectContaining({ time: 1.5, projectResolution: project.resolution, clips: project.timeline.clips, tracks: project.timeline.tracks })
    )
    expect(downloadBlob).toHaveBeenCalledWith(PNG, 'Demo-frame-0m01.500s.png')
    expect(notify).toHaveBeenCalledWith('Frame exported as Demo-frame-0m01.500s.png.', 'success')
    expect(result.current.isExportingFrame).toBe(false)
  })

  it('asks where to save before drawing, and writes the PNG there', async () => {
    const file = fakeFileHandle('shot.png')
    const order: string[] = []
    uninstallPicker = installSavePicker(async () => {
      order.push('picker')
      return file.handle
    })
    vi.mocked(renderFramePng).mockImplementation(async () => {
      order.push('render')
      return PNG
    })
    const { result } = mount()

    await act(() => result.current.exportFrame())

    expect(order).toEqual(['picker', 'render'])
    const picker = (window as unknown as { showSaveFilePicker: ReturnType<typeof vi.fn> }).showSaveFilePicker
    expect(picker).toHaveBeenCalledWith({
      suggestedName: 'Demo-frame-0m01.500s.png',
      types: [{ description: 'PNG image', accept: { 'image/png': ['.png'] } }],
    })
    expect(file.bytes()).toEqual([137, 80, 78, 71])
    expect(downloadBlob).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith('Frame saved to shot.png.', 'success')
  })

  it('does nothing when the picker is cancelled', async () => {
    uninstallPicker = installSavePicker(async () => {
      throw domError('AbortError')
    })
    const { result } = mount()

    await act(() => result.current.exportFrame())

    expect(renderFramePng).not.toHaveBeenCalled()
    expect(downloadBlob).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('downloads when the page may not open the picker', async () => {
    uninstallPicker = installSavePicker(async () => {
      throw domError('SecurityError')
    })
    const { result } = mount()

    await act(() => result.current.exportFrame())

    expect(downloadBlob).toHaveBeenCalledWith(PNG, 'Demo-frame-0m01.500s.png')
  })

  it('says why when the picker fails', async () => {
    uninstallPicker = installSavePicker(async () => {
      throw domError('InvalidStateError', 'File picker already active.')
    })
    const { result } = mount()

    await act(() => result.current.exportFrame())

    expect(renderFramePng).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith(
      'Frame not saved: could not choose where to save: File picker already active.',
      'error'
    )
  })

  it('says why when the frame cannot be drawn', async () => {
    vi.mocked(renderFramePng).mockRejectedValue(new Error('the browser could not encode the frame as a PNG'))
    const { result } = mount()

    await act(() => result.current.exportFrame())

    expect(downloadBlob).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith('Frame not saved: the browser could not encode the frame as a PNG', 'error')
    expect(result.current.isExportingFrame).toBe(false)
  })

  it('leaves no empty file behind when the frame cannot be drawn after the picker made one', async () => {
    const file = fakeFileHandle('shot.png')
    uninstallPicker = installSavePicker(async () => file.handle)
    vi.mocked(renderFramePng).mockRejectedValue(new Error('the browser could not encode the frame as a PNG'))
    const { result } = mount()

    await act(() => result.current.exportFrame())

    expect(file.streams).toHaveLength(0)
    expect(file.remove).toHaveBeenCalledTimes(1)
    expect(file.bytes()).toBeNull()
    expect(notify).toHaveBeenCalledWith('Frame not saved: the browser could not encode the frame as a PNG', 'error')
  })

  it('leaves a file that holds bytes in place when the frame cannot be drawn', async () => {
    const file = fakeFileHandle('shot.png', [1, 2, 3])
    uninstallPicker = installSavePicker(async () => file.handle)
    vi.mocked(renderFramePng).mockRejectedValue(new Error('boom'))
    const { result } = mount()

    await act(() => result.current.exportFrame())

    expect(file.remove).not.toHaveBeenCalled()
    expect(file.bytes()).toEqual([1, 2, 3])
  })

  it('removes the empty file and commits nothing when the write fails', async () => {
    const file = fakeFileHandle('shot.png')
    const failing = vi.fn(async () => ({
      write: vi.fn(async () => { throw domError('QuotaExceededError') }),
      close: vi.fn(),
      abort: vi.fn(async () => {}),
    }))
    ;(file.handle as unknown as { createWritable: unknown }).createWritable = failing
    uninstallPicker = installSavePicker(async () => file.handle)
    const { result } = mount()

    await act(() => result.current.exportFrame())

    expect((await failing.mock.results[0].value).abort).toHaveBeenCalled()
    expect(file.remove).toHaveBeenCalledTimes(1)
  })

  it('says why when the picked file will not take it', async () => {
    const file = fakeFileHandle('shot.png')
    ;(file.handle as unknown as { createWritable: () => Promise<never> }).createWritable = async () => {
      throw domError('QuotaExceededError')
    }
    uninstallPicker = installSavePicker(async () => file.handle)
    const { result } = mount()

    await act(() => result.current.exportFrame())

    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/^Frame not saved: Could not write "shot\.png": the disk is full/), 'error')
  })

  it('does nothing on an empty timeline', async () => {
    resetStoreForTest()
    const { result } = mount()

    await act(() => result.current.exportFrame())

    expect(renderFramePng).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('ignores a second press while the first runs', async () => {
    let finish!: (png: Blob) => void
    vi.mocked(renderFramePng).mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const { result } = mount()

    let first!: Promise<void>
    act(() => { first = result.current.exportFrame() })
    expect(result.current.isExportingFrame).toBe(true)
    await act(() => result.current.exportFrame())
    await act(async () => {
      finish(PNG)
      await first
    })

    expect(renderFramePng).toHaveBeenCalledTimes(1)
    expect(downloadBlob).toHaveBeenCalledTimes(1)
  })
})

describe('Copy Frame', () => {
  it('is offered only where the browser can put a PNG on the clipboard', () => {
    vi.mocked(canCopyPng).mockReturnValue(false)
    expect(mount().result.current.copyFrame).toBeUndefined()
  })

  it('hands the clipboard the frame being drawn, and says so', async () => {
    const { result } = mount()

    await act(() => result.current.copyFrame!())

    expect(renderFramePng).toHaveBeenCalledWith(expect.objectContaining({ time: 1.5 }))
    const [png] = vi.mocked(copyPngToClipboard).mock.calls[0]
    await expect(png).resolves.toBe(PNG)
    expect(notify).toHaveBeenCalledWith('Frame copied to the clipboard.', 'success')
  })

  it('says why when the clipboard refuses', async () => {
    vi.mocked(copyPngToClipboard).mockRejectedValueOnce(domError('NotAllowedError', 'Write permission denied.'))
    const { result } = mount()

    await act(() => result.current.copyFrame!())

    expect(notify).toHaveBeenCalledWith('Frame not copied: Write permission denied.', 'error')
  })

  it('does nothing on an empty timeline', async () => {
    resetStoreForTest()
    const { result } = mount()

    await act(() => result.current.copyFrame!())

    expect(copyPngToClipboard).not.toHaveBeenCalled()
  })
})
