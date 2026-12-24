// Who decides whether a recording can be handed to a host.
//
// `RecordingsList` is props-only and cannot ask — so the question is asked
// here, once per render, and the answer is the presence or absence of one
// prop. This file pins what follows from that: the button is there inside a
// frame, it is not there outside one, a posted upload says nothing, a second
// click during a read does not read twice, and what happens when the blob the
// host asked for is no longer in storage or cannot be read at all.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RecordingsListPanel } from './RecordingsListPanel'
import { useRecorderStore } from '../../store/recorderStore'
import { uploadToHost } from '../../utils/uploadToHost'
import { UPLOAD_UNAVAILABLE, UPLOAD_NO_HOST_ORIGIN } from '../../utils/notices'
import { converterModule, resetAppDoubles } from '../../test/appDoubles'
import type { ConversionProgressLike } from '../../test/appDoubles'
import { storeVideo } from '../../core/storage'
import { EDITOR_UNREACHABLE_REASON } from '../../utils/sendToEditor'
import { clearAllRecordings } from '../../test/recordingsDb'
import type { Recording } from '../../store/types'
import { ConfirmDialog } from '../ConfirmDialog/ConfirmDialog'

const { isEmbedded, isFileOrigin, isStandaloneMode, editorUrlIsRelative } = vi.hoisted(() => ({
  isEmbedded: vi.fn(() => false),
  isFileOrigin: vi.fn(() => false),
  isStandaloneMode: vi.fn(() => false),
  editorUrlIsRelative: vi.fn(() => false),
}))
vi.mock('@escapesuite/shared/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@escapesuite/shared/config')>()),
  isEmbedded,
  isFileOrigin,
  isStandaloneMode,
  editorUrlIsRelative,
}))

vi.mock('../../utils/uploadToHost', () => ({ uploadToHost: vi.fn() }))

// The converter is a boundary the browser owns (WebCodecs, Mediabunny); what
// is under test is which of its two entry points the panel reaches for.
vi.mock('../../core/converter', async () => (await import('../../test/appDoubles')).converterModule)

const uploadToHostMock = vi.mocked(uploadToHost)
const { convertToMP4, convertToM4A } = converterModule

const baseRecording: Recording = {
  id: 'r7',
  name: 'Take Seven',
  duration: 5,
  createdAt: 1_700_000_000_000,
  size: 2048,
  thumbnailUrl: undefined,
  hasWebcam: false,
  hasAudio: true,
}

function renderPanel(recordings: Recording[] = [baseRecording]) {
  return render(
    <RecordingsListPanel
      recordings={recordings}
      onPlay={vi.fn()}
      onDownload={vi.fn()}
      onSendToEditor={vi.fn()}
      onDelete={vi.fn()}
    />
  )
}

beforeEach(async () => {
  resetAppDoubles()
  isEmbedded.mockReturnValue(false)
  isFileOrigin.mockReturnValue(false)
  isStandaloneMode.mockReturnValue(false)
  editorUrlIsRelative.mockReturnValue(false)
  uploadToHostMock.mockResolvedValue('posted')
  useRecorderStore.setState({
    notice: null,
    mp4Support: { state: 'ready', supported: true, audio: true },
  })
  await clearAllRecordings()
  await storeVideo('r7', new Blob(['video-bytes'], { type: 'video/webm' }), {
    id: 'r7',
    name: 'Take Seven',
    duration: 5,
    width: 1920,
    height: 1080,
    frameRate: 30,
    mimeType: 'video/webm',
    size: 2048,
    mediaType: 'video',
    source: 'recording',
    recordedAt: 1_000,
  })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('RecordingsListPanel downloads', () => {
  it('wires the M4A button to an audio-only conversion of that recording', async () => {
    // The panel is where the format is chosen: `RecordingsList` has two
    // handlers and no idea what either converts to.
    const user = userEvent.setup()
    renderPanel()

    await user.click(screen.getByRole('button', { name: 'Download Take Seven as M4A audio' }))

    expect(convertToM4A).toHaveBeenCalledTimes(1)
    expect(convertToMP4).not.toHaveBeenCalled()
  })

  it('offers both downloads while the codec probe says the browser can encode them', () => {
    renderPanel()

    expect(screen.getByRole('button', { name: 'Download Take Seven as MP4' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Download Take Seven as M4A audio' })).toBeEnabled()
  })

  it('hands the M4A gate down, so a browser with no AAC encoder cannot start one', () => {
    useRecorderStore.setState({
      mp4Support: {
        state: 'ready',
        supported: true,
        audio: false,
        audioReason: 'MP4 will have no audio in this browser (no AAC encoder)',
      },
    })
    renderPanel()

    const m4a = screen.getByRole('button', { name: 'Download Take Seven as M4A audio' })
    expect(m4a).toBeDisabled()
    expect(m4a).toHaveAttribute(
      'title',
      'MP4 will have no audio in this browser (no AAC encoder)'
    )
    // …while the MP4 it can still write stays on offer.
    expect(screen.getByRole('button', { name: 'Download Take Seven as MP4' })).toBeEnabled()
  })
})

describe('RecordingsListPanel upload to host', () => {
  it('offers no upload outside a frame — there is no one to post to', () => {
    renderPanel()

    expect(screen.queryByRole('button', { name: 'Upload Take Seven to host' })).toBeNull()
  })

  it('offers the upload inside a frame, and posts the recording when it is clicked', async () => {
    const user = userEvent.setup()
    isEmbedded.mockReturnValue(true)
    renderPanel()

    await user.click(screen.getByRole('button', { name: 'Upload Take Seven to host' }))

    expect(uploadToHostMock).toHaveBeenCalledWith('r7', 'Take Seven')
    expect(useRecorderStore.getState().notice).toBeNull()
  })

  it('says the same thing when the read itself throws', async () => {
    // `getVideoBlob` reaches `getDB()`, which throws outright where IndexedDB
    // is blocked or unreadable — the one case where the user would otherwise
    // get an unhandled rejection and no feedback at all.
    const user = userEvent.setup()
    isEmbedded.mockReturnValue(true)
    uploadToHostMock.mockRejectedValue(new Error('storage blocked'))
    renderPanel()

    await user.click(screen.getByRole('button', { name: 'Upload Take Seven to host' }))

    expect(useRecorderStore.getState().notice).toBe(UPLOAD_UNAVAILABLE)
  })

  it('reads the recording once per click, however fast the clicks are', async () => {
    // A take can be a gigabyte. Two clicks before the first read comes back
    // would read it twice and post the host two copies of the same id.
    const user = userEvent.setup()
    isEmbedded.mockReturnValue(true)
    let release: (value: 'posted') => void = () => {}
    uploadToHostMock.mockReturnValue(
      new Promise<'posted'>((resolve) => {
        release = resolve
      })
    )
    renderPanel()

    const upload = screen.getByRole('button', { name: 'Upload Take Seven to host' })
    await user.click(upload)
    await user.click(upload)
    expect(uploadToHostMock).toHaveBeenCalledTimes(1)

    // …and the row is uploadable again once the first one is done.
    await act(async () => {
      release('posted')
    })
    await user.click(upload)
    expect(uploadToHostMock).toHaveBeenCalledTimes(2)
  })

  it('says so through the one notice channel when the blob is gone', async () => {
    // The row is drawn from metadata the store still holds; the bytes it names
    // may not be there any more. Silence would look like a successful upload.
    const user = userEvent.setup()
    isEmbedded.mockReturnValue(true)
    uploadToHostMock.mockResolvedValue('missing')
    renderPanel()

    await user.click(screen.getByRole('button', { name: 'Upload Take Seven to host' }))

    expect(useRecorderStore.getState().notice).toBe(UPLOAD_UNAVAILABLE)
  })

  // ESCSUITE-176. `uploadToHost` never broadcasts a recording's bytes to '*'
  // — without a hostOrigin it can parse, it posts nothing and says so with
  // 'refused', which is a different fact from the blob being gone.
  it('says so through the one notice channel when there is no valid hostOrigin to send to', async () => {
    const user = userEvent.setup()
    isEmbedded.mockReturnValue(true)
    uploadToHostMock.mockResolvedValue('refused')
    renderPanel()

    await user.click(screen.getByRole('button', { name: 'Upload Take Seven to host' }))

    expect(useRecorderStore.getState().notice).toBe(UPLOAD_NO_HOST_ORIGIN)
  })

  it('hands the host the part it clicked, named', async () => {
    const user = userEvent.setup()
    isEmbedded.mockReturnValue(true)
    const companion = { ...baseRecording, id: 'part-2', name: 'Take — webcam', takeId: 'take-1', role: 'webcam' as const }
    renderPanel([{ ...baseRecording, id: 'take-1', takeId: 'take-1', role: 'screen' as const }, companion])

    await user.click(screen.getByRole('button', { name: 'Upload Take — webcam to host' }))

    expect(uploadToHostMock).toHaveBeenCalledWith('part-2', 'Take — webcam', {
      role: 'webcam',
      takeId: 'take-1',
    })
  })

  it('names the take on the primary row, which is what carries every part', async () => {
    const user = userEvent.setup()
    isEmbedded.mockReturnValue(true)
    renderPanel([
      { ...baseRecording, id: 'take-1', name: 'Standup Demo', takeId: 'take-1', role: 'screen' as const },
      { ...baseRecording, id: 'part-2', name: 'Standup Demo — webcam', takeId: 'take-1', role: 'webcam' as const },
    ])

    await user.click(screen.getByRole('button', { name: 'Upload Standup Demo to host' }))

    // `takeId === id` on the primary row is the whole trigger for
    // `payload.parts` (see `utils/uploadToHost.ts`), so the panel passing the
    // row's own takeId through is load-bearing rather than incidental — it has
    // been true since slice 1 and this is what keeps it true.
    expect(uploadToHostMock).toHaveBeenCalledWith('take-1', 'Standup Demo', {
      role: 'screen',
      takeId: 'take-1',
    })
  })
})

describe('RecordingsListPanel deleting the row that is converting', () => {
  const secondRecording: Recording = { ...baseRecording, id: 'r8', name: 'Take Eight' }

  beforeEach(async () => {
    await storeVideo('r8', new Blob(['video-bytes'], { type: 'video/webm' }), {
      id: 'r8',
      name: 'Take Eight',
      duration: 5,
      width: 1920,
      height: 1080,
      frameRate: 30,
      mimeType: 'video/webm',
      size: 2048,
      mediaType: 'video',
      source: 'recording',
      recordedAt: 1_000,
    })
  })

  /** A conversion the test drives by hand and can watch for its abort signal. */
  function deferConversion() {
    let signal: AbortSignal | undefined
    const started = new Promise<void>((resolveStarted) => {
      convertToMP4.mockImplementation(
        (_blob: Blob, _onProgress: (progress: ConversionProgressLike) => void, abortSignal?: AbortSignal) =>
          new Promise<Blob>((_resolve, reject) => {
            signal = abortSignal
            abortSignal?.addEventListener('abort', () =>
              reject(new converterModule.ConversionAbortedError())
            )
            resolveStarted()
          })
      )
    })
    return { started, get signal() { return signal } }
  }

  /** The panel with the confirm dialog `App` draws beside it. */
  function renderWithConfirm(onDelete: (id: string) => void, recordings = [baseRecording, secondRecording]) {
    const panel = (rows: Recording[], handler: (id: string) => void) => (
      <>
        <RecordingsListPanel
          recordings={rows}
          onPlay={vi.fn()}
          onDownload={vi.fn()}
          onSendToEditor={vi.fn()}
          onDelete={handler}
        />
        <ConfirmDialog />
      </>
    )
    const view = render(panel(recordings, onDelete))
    return {
      rerender: (rows: Recording[], handler = onDelete) => view.rerender(panel(rows, handler)),
    }
  }

  const confirmDelete = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))

  it('aborts the conversion in flight, so deleting it frees the slot for other rows', async () => {
    // ESCSUITE-103: the row being deleted is the row holding the one
    // conversion slot. Its progress readout and its Cancel button unmount with
    // it, but `useMp4Download`'s `converting` and `abortRef` used to stay set
    // — every other row's MP4/M4A buttons stayed disabled for however long the
    // orphaned conversion still needed, with nothing left on screen to cancel
    // it.
    const user = userEvent.setup()
    const conversion = deferConversion()
    const onDelete = vi.fn()
    renderWithConfirm(onDelete)

    await user.click(screen.getByRole('button', { name: 'Download Take Seven as MP4' }))
    await act(async () => {
      await conversion.started
    })

    // The other row is blocked for as long as the conversion runs.
    expect(screen.getByRole('button', { name: 'Download Take Eight as MP4' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Delete Take Seven' }))
    // ESCSUITE-483: asking is not deleting — the conversion runs on until
    // the user says yes.
    expect(conversion.signal?.aborted).toBe(false)
    expect(onDelete).not.toHaveBeenCalled()

    await confirmDelete(user)

    // The conversion is aborted before the caller's own delete runs — "the
    // user asked for the take to go" is honoured before the row goes.
    expect(conversion.signal?.aborted).toBe(true)
    expect(onDelete).toHaveBeenCalledWith('r7')

    // The slot is freed: the other row's MP4 button re-enables without
    // waiting for the orphaned conversion, and there is no Cancel button left
    // pointing at a conversion nothing can reach any more.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Download Take Eight as MP4' })).toBeEnabled()
    })
    expect(screen.queryByRole('button', { name: /^Cancel .* conversion of/ })).toBeNull()
  })

  it('deletes a row that is not converting without touching the conversion running elsewhere', async () => {
    const user = userEvent.setup()
    const conversion = deferConversion()
    const onDelete = vi.fn()
    renderWithConfirm(onDelete)

    await user.click(screen.getByRole('button', { name: 'Download Take Seven as MP4' }))
    await act(async () => {
      await conversion.started
    })

    await user.click(screen.getByRole('button', { name: 'Delete Take Eight' }))
    await confirmDelete(user)

    expect(conversion.signal?.aborted).toBe(false)
    expect(onDelete).toHaveBeenCalledWith('r8')
    expect(
      screen.getByRole('button', { name: 'Cancel MP4 conversion of Take Seven' })
    ).toBeInTheDocument()
  })

  it('Cancel deletes nothing, keeps the conversion and puts focus back on the row', async () => {
    // ESCSUITE-483: a No must cost the user nothing — not the take, and not
    // the conversion of it that was running when they pressed Delete.
    const user = userEvent.setup()
    const conversion = deferConversion()
    const onDelete = vi.fn()
    renderWithConfirm(onDelete)

    await user.click(screen.getByRole('button', { name: 'Download Take Seven as MP4' }))
    await act(async () => {
      await conversion.started
    })
    const rowDelete = screen.getByRole('button', { name: 'Delete Take Seven' })

    await user.click(rowDelete)
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    await act(async () => {})

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(onDelete).not.toHaveBeenCalled()
    expect(conversion.signal?.aborted).toBe(false)
    expect(document.activeElement).toBe(rowDelete)
  })

  it('names the take and every file that goes with it', async () => {
    const user = userEvent.setup()
    const primary: Recording = { ...baseRecording, takeId: 'r7', role: 'screen' }
    const webcam: Recording = { ...baseRecording, id: 'r7-cam', name: 'Take Seven — webcam', takeId: 'r7', role: 'webcam' }
    const mic: Recording = { ...baseRecording, id: 'r7-mic', name: 'Take Seven — microphone', takeId: 'r7', role: 'mic' }
    renderWithConfirm(vi.fn(), [primary, webcam, mic])

    await user.click(screen.getByRole('button', { name: 'Delete Take Seven' }))

    const dialog = screen.getByRole('alertdialog', { name: 'Delete "Take Seven"?' })
    expect(dialog).toHaveAccessibleDescription(
      'This take is 3 files, and all of them will be deleted: the recording, the webcam track and the microphone track. This cannot be undone.'
    )
  })

  it('does nothing when the take is already gone by the time the user says yes', async () => {
    // Re-read after the answer, not at the click (the ESCSUITE-448 lesson):
    // the list can change while the question is up.
    const user = userEvent.setup()
    const onDelete = vi.fn()
    const view = renderWithConfirm(onDelete)

    await user.click(screen.getByRole('button', { name: 'Delete Take Eight' }))
    view.rerender([baseRecording])
    await confirmDelete(user)

    expect(onDelete).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('deletes through the handler current when the user says yes', async () => {
    // `onDelete`'s closure holds the list it cascades over; the one from the
    // render the click happened in may be out of date by the answer.
    const user = userEvent.setup()
    const stale = vi.fn()
    const current = vi.fn()
    const view = renderWithConfirm(stale)

    await user.click(screen.getByRole('button', { name: 'Delete Take Eight' }))
    view.rerender([baseRecording, secondRecording], current)
    await confirmDelete(user)

    expect(stale).not.toHaveBeenCalled()
    expect(current).toHaveBeenCalledWith('r8')
  })
})

describe('RecordingsListPanel editor gate under a file origin (ESCSUITE-221)', () => {
  const rowButton = () => screen.getByRole('button', { name: 'Open Take Seven in Editor' })

  it('disables "Open in Editor" with the reason when opened from disk', () => {
    isFileOrigin.mockReturnValue(true)
    renderPanel()

    expect(rowButton()).toBeDisabled()
    expect(rowButton()).toHaveAccessibleDescription(EDITOR_UNREACHABLE_REASON)
  })

  it('leaves it enabled on an http origin', () => {
    renderPanel()

    expect(rowButton()).toBeEnabled()
  })

  it('leaves it enabled when embedded, even from disk — the host receives SEND_TO_EDITOR', () => {
    isFileOrigin.mockReturnValue(true)
    isEmbedded.mockReturnValue(true)
    renderPanel()

    expect(rowButton()).toBeEnabled()
  })
})

describe('RecordingsListPanel editor gate in a standalone build over http (ESCSUITE-259)', () => {
  const rowButton = () => screen.getByRole('button', { name: 'Open Take Seven in Editor' })

  it('disables "Open in Editor" with the reason when the editor URL is relative', () => {
    isStandaloneMode.mockReturnValue(true)
    editorUrlIsRelative.mockReturnValue(true)
    renderPanel()

    expect(rowButton()).toBeDisabled()
    expect(rowButton()).toHaveAccessibleDescription(EDITOR_UNREACHABLE_REASON)
  })

  it('leaves it enabled when the build was given an absolute editor URL', () => {
    isStandaloneMode.mockReturnValue(true)
    renderPanel()

    expect(rowButton()).toBeEnabled()
  })

  it('leaves it enabled in a hosted build, whatever the editor URL', () => {
    editorUrlIsRelative.mockReturnValue(true)
    renderPanel()

    expect(rowButton()).toBeEnabled()
  })

  it('leaves it enabled when embedded, even in a standalone build with a relative URL', () => {
    isStandaloneMode.mockReturnValue(true)
    editorUrlIsRelative.mockReturnValue(true)
    isEmbedded.mockReturnValue(true)
    renderPanel()

    expect(rowButton()).toBeEnabled()
  })
})

// ESCSUITE-669: the hook, the store and the row's ref, joined up.
describe('RecordingsListPanel showing the take just saved', () => {
  function LivePanel() {
    const recordings = useRecorderStore((s) => s.recordings)
    return (
      <>
        <RecordingsListPanel
          recordings={recordings}
          onPlay={vi.fn()}
          onDownload={vi.fn()}
          onSendToEditor={vi.fn()}
          onDelete={(id) => useRecorderStore.getState().removeRecording(id)}
        />
        <ConfirmDialog />
      </>
    )
  }
  const newTake: Recording = { ...baseRecording, id: 'r8', name: 'Take Eight' }

  beforeEach(() => {
    useRecorderStore.setState({ recordings: [baseRecording], savedTakeId: null })
  })

  it('scrolls to the new row and leaves an open dialog, and its focus, alone', async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(<LivePanel />)
    await userEvent.click(screen.getByRole('button', { name: 'Delete Take Seven' }))
    const focused = document.activeElement
    expect(screen.getByRole('alertdialog')).toContainElement(focused as HTMLElement)
    expect(scrollIntoView).not.toHaveBeenCalled()

    act(() => useRecorderStore.getState().addRecording(newTake))

    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    const row = scrollIntoView.mock.contexts[0] as HTMLElement
    expect(within(row).getByRole('button', { name: 'Play Take Eight' })).toBeInTheDocument()
    expect(screen.getByText('Saved: Take Eight')).toBeInTheDocument()
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(document.activeElement).toBe(focused)
    scrollIntoView.mockRestore()
  })

  it('stops announcing a take that is deleted while it is still new', () => {
    render(<LivePanel />)
    act(() => useRecorderStore.getState().addRecording(newTake))
    act(() => useRecorderStore.getState().removeRecording('r8'))
    expect(screen.queryByText(/^Saved: /)).toBeNull()
    expect(screen.queryByText('New')).toBeNull()
  })
})
